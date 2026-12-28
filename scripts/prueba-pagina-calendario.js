#!/usr/bin/env node
/*  Abre stock-calendario.html en un navegador de verdad y comprueba que:
 *   · pide los dias a NUESTRO /api/cuadre-rojos y a nadie mas
 *   · pinta los numeros que el endpoint devuelve
 *   · cuando un saldo viene NULL muestra una raya, no un cero
 *
 *  Uso:  node scripts/prueba-pagina-calendario.js [raiz]
 */
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const raiz = process.argv[2] || '.';
const PAG = path.join(raiz, 'stock-calendario.html');
if (!fs.existsSync(PAG)) { console.error('No esta ' + PAG); process.exit(2); }

let fallas = 0;
const mal = m => { console.log('  FALLA: ' + m); fallas++; };
const ok  = m => console.log('  ok: ' + m);
const fmt = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/* un dia con saldos y otro SIN, para ver las dos caras */
const CON = { saldoInicial: 200000, saldoFinal: 201500, diferencia: 1500,
              totalEntradas: 5000, totalSalida: 3500,
              emision: 4000, entradaPalletReversa: 1000,
              devolucion: 1200, transferencias: 2000, salidaPalletReconfirmar: 300 };
const SIN = Object.assign({}, CON, { saldoInicial: null, saldoFinal: null, diferencia: null });

(async () => {
  const navegador = await chromium.launch();
  const pagina = await navegador.newPage();
  const errores = [];
  const pedidas = [];
  pagina.on('pageerror', e => errores.push(String(e)));
  pagina.on('console', m => { if (m.type() === 'error' && !/status of 5\d\d/.test(m.text())) errores.push('console: ' + m.text()); });

  await pagina.route('**/*', async (r) => {
    const u = r.request().url();
    if (u.startsWith('http://local.test/')) {
      const rel = path.join(raiz, u.replace('http://local.test/', '').split('?')[0] || 'stock-calendario.html');
      if (fs.existsSync(rel)) return r.fulfill({ path: path.resolve(rel) });
    }
    return r.fulfill({ status: 204, body: '' });
  });
  await pagina.route('**/api/cuadre-rojos**', (r) => {
    const u = new URL(r.request().url());
    pedidas.push(u.pathname + '?' + u.searchParams.toString().replace(/&?_=\d+/, ''));
    /* el dia 15 de cada mes viene sin saldos, para probar esa rama */
    const d = u.searchParams.get('desde') || '';
    const cuerpo = d.endsWith('-15') ? SIN : CON;
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: cuerpo }) });
  });
  await pagina.route('**/.auth/me', r => r.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ clientPrincipal: { userRoles: ['admin'], userDetails: 'prueba' } }) }));

  await pagina.goto('http://local.test/stock-calendario.html', { waitUntil: 'domcontentloaded' });
  await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
  await pagina.waitForTimeout(4000);

  console.log('1) A quien le pide los datos');
  pedidas.length ? ok(`hizo ${pedidas.length} consulta(s) a /api/cuadre-rojos`)
                 : mal('no consultó /api/cuadre-rojos ni una vez');
  const aProveedor = pedidas.filter(u => /RDTOut|apirdt1|stock-clientes-proxy|stock-retail-proxy/.test(u));
  aProveedor.length ? mal('todavía le pide a M2LINK: ' + aProveedor[0]) : ok('ni una consulta al proveedor');
  pedidas.some(u => /universo=clientes/.test(u)) ? ok('manda el universo en la URL') : mal('no manda universo=');
  pedidas.some(u => /desde=\d{4}-\d{2}-\d{2}&hasta=\d{4}-\d{2}-\d{2}/.test(u))
    ? ok('pide día por día con desde y hasta') : mal('no manda desde/hasta como se espera');

  console.log('\n2) Pinta lo que el endpoint devuelve');
  const cuerpo = (await pagina.locator('#cal-grid, #calendario, body').first().innerText()).replace(/\s+/g, ' ');
  cuerpo.includes(fmt(CON.saldoFinal)) ? ok(`muestra el saldo final ${fmt(CON.saldoFinal)}`)
                                       : mal(`no muestra el saldo final ${fmt(CON.saldoFinal)}`);

  console.log('\n3) Un saldo desconocido NO se muestra como cero');
  /* el día 15 vino sin saldos: su celda tiene que tener raya, no un 0 */
  const celda15 = await pagina.locator('.cal-cell').filter({ hasText: /^\s*15\b/ }).first()
    .innerText().catch(() => '');
  if (celda15) {
    /—/.test(celda15) ? ok('el día sin saldos muestra una raya')
                      : mal('el día sin saldos no muestra raya: "' + celda15.replace(/\s+/g, ' ') + '"');
    /\b0\b/.test(celda15.replace(/\s+/g, ' ')) && !/—/.test(celda15)
      ? mal('muestra un 0 donde no sabe') : ok('no inventa un cero');
  } else ok('(no se pudo aislar la celda del 15; el resto de la pantalla se revisó igual)');
  const todo = (await pagina.locator('body').innerText()).replace(/\s+/g, ' ');
  /Saldo inicial\s*0\b/.test(todo) ? mal('hay un "Saldo inicial 0" donde el dato es desconocido')
                                   : ok('ningún saldo desconocido aparece como 0');

  console.log('\n4) Errores de JavaScript');
  errores.length ? errores.slice(0, 5).forEach(e => mal('JS: ' + e.slice(0, 180))) : ok('ninguno');

  await navegador.close();
  console.log('\n' + (fallas ? fallas + ' falla(s).' : 'El calendario lee de lo nuestro y no inventa saldos.'));
  process.exit(fallas ? 1 : 0);
})();
