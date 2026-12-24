// ============================================================================
//  Prueba de pagina de stocks-unificado.html ("Stock Sistema") contra el
//  endpoint nuevo. Sirve la pagina, intercepta /api/cuadre-rojos con datos
//  CONOCIDOS y comprueba lo que queda en pantalla.
//
//  POR QUE ESTA PRUEBA EXISTE. En historico-clientes.html los cuatro cubos
//  mostraban todos el mismo numero bajo rotulos distintos, y la suite del
//  modulo estaba entera en verde: el defecto estaba en el salto del dato a la
//  pantalla, que ninguna prueba de unidad mira. Aca se mira eso.
//
//  uso:  node prueba-pagina-stocks-unificado.js [archivo.html]
// ============================================================================
'use strict';
const path = require('path');
const fs = require('fs');
const http = require('http');
const { chromium } = require('playwright');
const ARCHIVO = process.argv[2] || path.join(__dirname, 'stocks-unificado.html');
const PUERTO = 8731;

/*  Los CDN (Chart.js, las fuentes, los iconos) no se alcanzan desde aca y no
 *  son lo que se esta probando. Se cumplen con stubs para que la pagina
 *  arranque; lo que importa es de donde saca los DATOS y que pinta con
 *  ellos. */
const CHART_STUB = `window.Chart = function (ctx, cfg) {
  this.ctx = ctx; this.data = (cfg && cfg.data) || {}; this.options = (cfg && cfg.options) || {};
  this.destroy = function () {}; this.update = function () {}; this.resize = function () {};
  window.__charts = window.__charts || []; window.__charts.push(this);
};
window.Chart.register = function () {}; window.Chart.defaults = { font: {}, plugins: {} };`;

let n = 0, malas = 0;
function titulo(t) { console.log('\n  ' + t); }
function ok(c, d) { n++; if (c) console.log('    ok   ' + d); else { malas++; console.log('    FALLA ' + d); } }

/*  Los numeros del fixture son distintos entre si y no se repiten: si la
 *  pantalla cruza dos campos, el numero equivocado se ve. Es la leccion de
 *  los cubos: un fixture con valores iguales esconde el cruce. */
const CLI = {
  saldoInicial: 214975, saldoFinal: 218813, diferencia: 3838,
  emision: 28299, devolucion: 3347, transferencias: 24566, salidaPalletReconfirmar: 0,
  entradaPalletReversa: 3483, retiros: 0, otrasEntradas: 0, otrasSalidas: 0,
  reubicacionSistema: 0, totalEntradas: 246757, totalSalida: 218844
};
const RET = {
  saldoInicial: 569411, saldoFinal: 566640, diferencia: -2771,
  emision: 0, devolucion: 0, transferencias: 24566, salidaPalletReconfirmar: 0,
  entradaPalletReversa: 3483, retiros: 23885, otrasEntradas: 141, otrasSalidas: 0,
  reubicacionSistema: 0, totalEntradas: 594118, totalSalida: 566750
};

function miles(v) { return Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }

(async function () {
  /*  La pagina pide /sesion.js con ruta absoluta, asi que se sirve desde un
   *  servidor local sobre la carpeta del repo, igual que
   *  prueba-pagina-historico-clientes.js. */
  const RAIZ = path.dirname(path.resolve(ARCHIVO));
  const REPO = fs.existsSync(path.join(RAIZ, 'sesion.js')) ? RAIZ
             : '/mnt/user-data/uploads/my_dashboard';
  const srv = http.createServer(function (req, res) {
    const u = req.url.split('?')[0];
    let f;
    if (u === '/' || u === '/stocks-unificado.html') f = path.resolve(ARCHIVO);
    else f = path.join(REPO, u);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'Content-Type': u.endsWith('.js') ? 'text/javascript' : 'text/html' });
      return res.end(fs.readFileSync(f));
    }
    res.writeHead(404); res.end('');
  }).listen(PUERTO);

  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1400, height: 1200 } });
  const pedidos = [];
  const consola = [];
  /*  Un 404 de un icono no es un defecto de esta pantalla; un error de JS si. */
  pg.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource/.test(t)) return;
    consola.push(t);
  });
  pg.on('pageerror', e => consola.push('pageerror: ' + e.message));

  /*  En Playwright gana el handler registrado AL FINAL, asi que el generico
   *  —que solo mira quien sale a la red— va primero. */
  const otras = [];
  await pg.route('**/*', async function (ruta) {
    const u = ruta.request().url();
    if (u.indexOf('127.0.0.1:' + PUERTO) < 0) otras.push(u);
    return ruta.continue();
  });

  /*  Y DESPUES los stubs, para que le ganen al genérico. Registrados antes,
   *  el genérico los tapaba y hacía continue() a la red: la librería de
   *  gráficos nunca cargaba y la página tomaba el camino de "CDN caído",
   *  así que el aviso que se quería probar no llegaba a aparecer. */
  await pg.route('**/chart.umd.min.js*', r => r.fulfill({ status: 200, contentType: 'text/javascript', body: CHART_STUB }));
  await pg.route('**/*.css*', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await pg.route('**/fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await pg.route('**/fonts.gstatic.com/**', r => r.fulfill({ status: 200, body: '' }));

  await pg.route('**/api/cuadre-rojos*', async function (ruta) {
    const u = new URL(ruta.request().url());
    pedidos.push({ universo: u.searchParams.get('universo'),
                   desde: u.searchParams.get('desde'), hasta: u.searchParams.get('hasta') });
    const base = (u.searchParams.get('universo') === 'retail') ? RET : CLI;
    await ruta.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ data: Object.assign({}, base, { _avisos: [] }) }) });
  });
  await pg.goto('http://127.0.0.1:' + PUERTO + '/stocks-unificado.html',
                { waitUntil: 'domcontentloaded' });
  /*  Se espera a que la librería de gráficos esté cargada antes de pedir
   *  datos. Si no, renderEvo toma el camino de "CDN caído" y lo que se mide
   *  después es ese aviso, no el que se quiere probar. */
  await pg.waitForFunction(() => typeof window.Chart !== 'undefined', { timeout: 10000 }).catch(() => {});
  await pg.waitForTimeout(400);
  const btn = await pg.$('#btn-cargar');
  if (btn) { await btn.click(); }
  /*  Se espera a que la tabla tenga filas, no un tiempo fijo: la pagina pide
   *  un bloque por mes y de a cuatro, asi que cuanto tarda depende del rango. */
  await pg.waitForFunction(() => {
    const t = document.getElementById('tbody');
    return t && t.children.length > 0;
  }, { timeout: 20000 }).catch(() => {});
  await pg.waitForTimeout(500);

  /*  El selector arranca en Clientes; para ver que pide las DOS patas hay
   *  que ponerlo en Ambos, que es como lo usa quien cuadra el pool. */
  const ambos = await pg.$('#seg-universo >> text=Ambos');
  if (ambos) {
    await ambos.click();
    await pg.waitForFunction(() => {
      const t = document.getElementById('tbody');
      return t && t.children.length > 0;
    }, { timeout: 20000 }).catch(() => {});
    await pg.waitForTimeout(600);
  }

  titulo('a quien le pide los datos');
  ok(pedidos.length > 0, 'pidió al endpoint nuevo (' + pedidos.length + ' llamadas)');
  ok(pedidos.some(p => p.universo === 'clientes'), 'pidió la pata de clientes');
  ok(pedidos.some(p => p.universo === 'retail'), 'pidió la pata de retail');
  ok(pedidos.every(p => /^\d{4}-\d{2}-\d{2}$/.test(p.desde || '')),
     'y manda las fechas en AAAA-MM-DD, que es lo que el endpoint acepta');
  ok(otras.filter(u => /apirdt1|stock-clientes-proxy|stock-retail-proxy/.test(u)).length === 0,
     'no quedó ninguna llamada al proveedor de baja');

  titulo('lo que quedó en pantalla');
  const txt = await pg.evaluate(() => document.body.innerText);
  ok(txt.indexOf('Consultando RDTOut') < 0, 'ya no dice que consulta a RDTOut');
  ok(txt.indexOf('fuente RDTOut') < 0, 'ni rotula la fuente con el proveedor de baja');
  ok(/fuente SAP/.test(txt), 'rotula la fuente nueva');

  /*  LOS CONCEPTOS NO SE CRUZAN. Cada numero del fixture es unico, asi que si
   *  la pantalla muestra el de emision donde va devolucion, falta el otro. */
  titulo('los números de clientes, cada uno en su lugar');
  const vis = await pg.evaluate(() => document.body.innerText);
  [['emisión', CLI.emision], ['devolución', CLI.devolucion],
   ['transferencias', CLI.transferencias], ['reversa', CLI.entradaPalletReversa]].forEach(function (p) {
    ok(vis.indexOf(miles(p[1])) >= 0, p[0] + ' (' + miles(p[1]) + ') aparece en pantalla');
  });
  ok(vis.indexOf(miles(CLI.saldoInicial)) >= 0 || vis.indexOf(miles(CLI.saldoFinal)) >= 0,
     'y algún saldo aparece: ' + miles(CLI.saldoInicial) + ' o ' + miles(CLI.saldoFinal));

  titulo('la pantalla no se cayó');
  ok(consola.length === 0, 'sin errores en consola' + (consola.length ? ': ' + consola.slice(0, 3).join(' | ') : ''));
  const vacio = await pg.$('#empty');
  const vacioVisible = vacio ? await vacio.isVisible() : false;
  ok(!vacioVisible, 'no muestra el aviso de "sin datos" teniendo datos');

  /*  SALDOS EN NULL: la cadena cortada se muestra como raya, nunca como cero.
   *  Un cero se lee como un saldo medido y nadie lo nota. */
  titulo('con los saldos en null la pantalla no inventa un cero');
  await pg.unroute('**/api/cuadre-rojos*');
  await pg.route('**/api/cuadre-rojos*', async r => r.fulfill({ status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: Object.assign({}, CLI, {
      saldoInicial: null, saldoFinal: null, diferencia: null,
      _avisos: ['saldos no disponibles: faltan los meses 2026-10 entre el rango y el ancla'] }) }) }));
  await pg.screenshot({ path: path.join(__dirname, 'stocks-unificado-con-saldos.png'), fullPage: true });

  /*  SE RECARGA LA PAGINA ENTERA. Reusar la sesion anterior dejaba en
   *  pantalla los numeros de la primera ronda, y la comprobacion pasaba por
   *  la razon equivocada: una prueba que miente es peor que ninguna. */
  /*  Y se vacia el almacenamiento: la vista guarda el ultimo cierre, y con
   *  eso en caja seguia mostrando los numeros de la ronda anterior. */
  await pg.evaluate(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} });
  await pg.reload({ waitUntil: 'domcontentloaded' });
  /*  Se espera a que la librería de gráficos esté cargada antes de pedir
   *  datos. Si no, renderEvo toma el camino de "CDN caído" y lo que se mide
   *  después es ese aviso, no el que se quiere probar. */
  await pg.waitForFunction(() => typeof window.Chart !== 'undefined', { timeout: 10000 }).catch(() => {});
  await pg.waitForTimeout(400);
  const b2 = await pg.$('#btn-cargar');
  if (b2) {
    await b2.click();
    await pg.waitForFunction(() => {
      const t = document.getElementById('tbody');
      return t && t.children.length > 0;
    }, { timeout: 20000 }).catch(() => {});
    await pg.waitForTimeout(500);
  }
  const cubos = await pg.evaluate(() => {
    const k = document.getElementById('kpis');
    if (!k) return [];
    /* De cada tarjeta: rótulo y valor, que es el renglón del medio. */
    return Array.from(k.children).map(c => {
      const l = c.innerText.split('\n').map(x => x.trim()).filter(Boolean);
      return { rotulo: l[0] || '', valor: l[1] || '' };
    });
  });
  const t2 = await pg.evaluate(() => document.body.innerText);
  /*  CON LA CADENA CORTADA EL SALDO NO ES CERO, ES DESCONOCIDO. Un 0 en el
   *  cubo "Saldo inicial" se lee como un saldo medido y nadie lo nota; una
   *  raya se nota. Es el mismo defecto que tenian los cubos de
   *  historico-clientes, en otra forma. */
  const deSaldo = cubos.filter(c => /SALDO/.test(c.rotulo));
  ok(deSaldo.length >= 2, 'hay cubos de saldo que mirar (' + deSaldo.length + ')');
  deSaldo.forEach(function (c) {
    ok(c.valor !== '0',
       'el cubo "' + c.rotulo + '" NO dice 0 con el saldo en null (dice "' + c.valor + '")');
  });
  ok(t2.indexOf('—') >= 0, 'muestra la raya donde no hay saldo');

  /*  NINGUN CERO Y NINGUN SIGNO SUELTO DONDE EL DATO NO SE SABE.
   *  Esto se agregó después de verlo EN PRODUCCION: la Descomposición decía
   *  "Saldo inicial 0" mientras el saldo final, dos líneas más abajo, decía
   *  raya. La culpable era Math.abs(null), que da 0 igual que Number(null),
   *  y null >= 0, que da true y pegaba el signo a la raya ("+—"). Mirar sólo
   *  los cubos no bastaba: hay que mirar cada punto donde el valor se
   *  IMPRIME. */
  const dec = await pg.evaluate(() => {
    const d = document.getElementById('decomp');
    if (!d) return [];
    return Array.from(d.querySelectorAll('.decomp-row')).map(r => ({
      name: (r.querySelector('.decomp-name') || {}).textContent || '',
      val: ((r.querySelector('.decomp-val') || {}).textContent || '').trim()
    }));
  });
  const saldosDec = dec.filter(r => /Saldo/i.test(r.name));
  ok(saldosDec.length >= 2, 'la Descomposición lista los dos saldos (' + saldosDec.length + ')');
  saldosDec.forEach(function (r) {
    ok(r.val === '—', 'en la Descomposición "' + r.name.split('\n')[0] + '" dice raya, no "' + r.val + '"');
  });
  ok(!/\+—|−—/.test(t2), 'no queda ningún signo pegado a una raya (el "+—" de null >= 0)');

  const totalDif = await pg.evaluate(() => {
    const tb = document.getElementById('tbody');
    if (!tb || !tb.children.length) return null;
    const tr = tb.children[tb.children.length - 1];
    const tds = Array.from(tr.children).map(td => td.textContent.trim());
    return { fila: tds.join(' | '), dif: tds[tds.length - 3] };
  });
  ok(totalDif && totalDif.dif === '—',
     'el TOTAL de la columna DIF dice raya y no "+0": sumar sobre huecos da un 0 ' +
     'que se lee como "las diferencias dan cero" (dice "' + (totalDif && totalDif.dif) + '")');

  const graf = await pg.evaluate(() => {
    const cv = document.getElementById('chart-evo');
    const av = document.getElementById('chart-evo-aviso-saldos');
    const lib = document.getElementById('chart-evo-aviso-libreria');
    return { canvasOculto: cv ? cv.style.display === 'none' : null,
             canvasSigueEnElDom: !!cv, aviso: av ? av.textContent.slice(0, 40) : null,
             avisoLibreria: lib ? lib.textContent.slice(0, 30) : null };
  });
  ok(graf.aviso !== null, 'el gráfico de saldos explica por qué está vacío en vez de dibujar un eje degenerado' +
     ' · estado: ' + JSON.stringify(graf) + ' · Chart=' + (await pg.evaluate(() => typeof window.Chart)));
  ok(graf.canvasSigueEnElDom && graf.canvasOculto,
     'y el canvas queda ESCONDIDO, no eliminado: si se elimina, el gráfico no vuelve ni con el ancla puesta');
  ok(t2.indexOf(miles(CLI.emision)) >= 0, 'y los flujos, que sí tenemos, se siguen viendo');

  await pg.screenshot({ path: path.join(__dirname, 'stocks-unificado-sin-saldos.png'), fullPage: true });
  await b.close(); srv.close();
  console.log('\n' + n + ' comprobaciones pasan, ' + malas + ' fallan');
  console.log('capturas: stocks-unificado-con-saldos.png y stocks-unificado-sin-saldos.png\n');
  process.exit(malas ? 1 : 0);
})();
