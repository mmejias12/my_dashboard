/**
 * prueba-pagina-pagos-flota.js — verifica en un navegador real que Pagos SPOT
 * quedó acotado a la flota spot, SIN tocar lo que se paga.
 *
 * POR QUÉ EXISTE. El 10-dic el selector mostraba 753 patentes para una semana:
 * "01", "BACKHAUL", "CESARMONTES". Vienen de la cascada de patente de
 * shared/redlink-fetch.js, escrita para el monitor de andén, donde la patente
 * del CLIENTE es la que importa. Acá es al revés. El recorte va en la página.
 *
 * La prueba 5 es la que no se puede saltar: acotar la VISTA no puede cambiar
 * la PREFACTURA. Una patente compuesta (tracto+rampla) se muestra porque el
 * camión es de la flota, pero sigue sin tarifa igual que antes.
 *
 * USO (desde la raíz del repo):
 *   node scripts/prueba-pagina-pagos-flota.js
 *
 * Levanta su propio servidor estático: la página se niega a cargar desde
 * file:// y con Playwright hay que servirla por http.
 */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PUERTO = 8099;

function servidor() {
  return http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '');
    const f = path.join(RAIZ, rel);
    if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      res.writeHead(404); return res.end('no');
    }
    const tipo = f.endsWith('.html') ? 'text/html; charset=utf-8'
               : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': tipo });
    res.end(fs.readFileSync(f));
  }).listen(PUERTO, '127.0.0.1');
}

const FILAS = [
  // patente, confirmada, etapa  → lo que esperamos
  { patente: 'RW5303',        cantidadConfirmada: 540, nota: 'flota' },
  { patente: 'BJCL13',        cantidadConfirmada: 252, nota: 'flota' },
  { patente: 'RW5303-JE9129', cantidadConfirmada: 540, nota: 'flota, compuesta' },
  { patente: 'CESARMONTES',   cantidadConfirmada: 30,  nota: 'fuera' },
  { patente: '01',            cantidadConfirmada: 12,  nota: 'fuera' },
  { patente: '',              cantidadConfirmada: 100, nota: 'sin patente' }
].map((f, i) => ({
  nroPedido: '90000' + i,
  dteNro: 0, nroDocumento: '8070000' + i,
  operacion: 'Retiro', etapaOperacion: 'Cerrado',
  cantidadSolicitada: f.cantidadConfirmada, cantidadDespachada: f.cantidadConfirmada,
  cantidadConfirmada: f.cantidadConfirmada,
  fechaRequerida: '2026-11-10', fechaDespacho: '2026-11-10',
  fechaConfirmacion: '2026-11-10', horaIngreso: '2026-11-09T08:00:00',
  patente: f.patente, chofer: 'CHOFER ' + i, observacion: '',
  clienteOrigenStr: 'WALMART', clienteDestinoStr: 'REDTEC SANTIAGO',
  bodegaOrigenStr: 'ZWM01 CD WM LO AGUIRRE SECO', bodegaDestinoStr: 'REDTEC SANTIAGO'
}));

let ok = 0, malo = 0;
const af = (c, n, extra) => c ? (ok++, console.log('  ok   ' + n))
                              : (malo++, console.log('  FALLA ' + n + (extra ? '  -> ' + extra : '')));
const igual = (a, b, n) => af(a === b, n, 'esperaba ' + JSON.stringify(b) + ', vino ' + JSON.stringify(a));

(async () => {
  const srv = servidor();
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errores = [];
  page.on('pageerror', e => errores.push(e.message));

  await page.route('**/api/m3link-viajes-proxy*', r =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FILAS) }));
  await page.route('**/api/historial-proxy*', r =>
    r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));

  await page.goto('http://127.0.0.1:' + PUERTO + '/transportes-pagos.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  console.log('\n1. La pagina carga sin errores de JS');
  igual(errores.length, 0, 'sin excepciones en consola' + (errores.length ? ': ' + errores[0] : ''));
  igual(await page.evaluate(() => typeof patenteFlota), 'function', 'patenteFlota existe');
  igual(await page.evaluate(() => FLOTA_SPOT.length), 11, 'el catalogo tiene 11 camiones');
  igual(await page.evaluate(() => SOLO_FLOTA), true, 'arranca acotado a la flota');

  console.log('\n2. patenteFlota resuelve bien');
  const casos = await page.evaluate(() => ({
    exacta:    patenteFlota('RW5303'),
    minuscula: patenteFlota('rw5303'),
    compuesta: patenteFlota('RW5303-JE9129'),
    pegada:    patenteFlota('GTWZ43RW5303'),
    ajena:     patenteFlota('CESARMONTES'),
    numero:    patenteFlota('01'),
    vacia:     patenteFlota(''),
    nula:      patenteFlota(null)
  }));
  igual(casos.exacta, 'RW5303', 'patente exacta');
  igual(casos.minuscula, 'RW5303', 'en minuscula');
  igual(casos.compuesta, 'RW5303', 'tracto+rampla con guion');
  igual(casos.pegada, 'RW5303', 'tracto+rampla pegados');
  igual(casos.ajena, null, 'nombre de persona no es patente de flota');
  igual(casos.numero, null, '"01" no es patente de flota');
  igual(casos.vacia, null, 'vacia');
  igual(casos.nula, null, 'nula');

  console.log('\n3. La carga queda acotada');
  await page.evaluate(() => {
    document.getElementById('fi').value = '2026-11-01';
    document.getElementById('ff').value = '2026-11-30';
    return cargarViajes(true);
  });
  await page.waitForTimeout(800);

  const r = await page.evaluate(() => ({
    base: viajesBase().length,
    proc: VIAJES_PROC.length,
    patentes: [...new Set(viajesBase().map(v => v.patente))].sort(),
    diag: { fueraFlota: DIAG.fueraFlota, compuestas: DIAG.compuestas, sinPatente: DIAG.sinPatente },
    pallets: viajesBase().reduce((s, v) => s + v.cantidadConfirmada, 0)
  }));
  igual(r.proc, 5, 'VIAJES_PROC conserva las 5 con patente (universo completo)');
  igual(r.base, 3, 'la vista muestra solo las 3 de la flota');
  igual(r.patentes.join(','), 'BJCL13,RW5303,RW5303-JE9129', 'y son las correctas');
  igual(r.diag.fueraFlota, 2, 'el chip cuenta 2 fuera de la flota');
  igual(r.diag.compuestas, 1, 'y 1 con patente compuesta');
  igual(r.diag.sinPatente, 1, 'la fila sin patente se sigue contando aparte');
  igual(r.pallets, 1332, 'los pallets suman solo los de la flota (540+252+540)');

  console.log('\n4. El chip abre y cierra la vista');
  const antes = await page.evaluate(() => document.getElementById('diag').innerText);
  af(/fuera de la flota spot/.test(antes), 'el chip aparece');
  af(/ocultos/.test(antes), 'y dice que estan ocultos');
  const abierto = await page.evaluate(() => { toggleFlota(); return {
    base: viajesBase().length, texto: document.getElementById('diag').innerText }; });
  igual(abierto.base, 5, 'al abrir se ven las 5');
  af(/a la vista/.test(abierto.texto), 'y el chip lo dice');
  const cerrado = await page.evaluate(() => { toggleFlota(); return viajesBase().length; });
  igual(cerrado, 3, 'al cerrar vuelve a 3');

  console.log('\n5. Lo que se paga NO cambio');
  const pago = await page.evaluate(() => viajesBase().map(v => ({
    p: v.patente, total: v.total, sinTarifa: v.sinTarifa, cap: v.capacidad })));
  const rw = pago.find(x => x.p === 'RW5303');
  const comp = pago.find(x => x.p === 'RW5303-JE9129');
  af(rw && rw.total > 0, 'un camion de la flota sigue tarifando (total ' + (rw && rw.total) + ')');
  af(comp && comp.sinTarifa === true, 'la compuesta sigue SIN tarifa, como antes');
  af(comp && comp.cap === null, 'y sin capacidad: no se empezo a pagar nada nuevo');

  console.log('\n' + ok + ' ok, ' + malo + ' falla(s)\n');
  await browser.close();
  srv.close();
  process.exit(malo ? 1 : 0);
})();
