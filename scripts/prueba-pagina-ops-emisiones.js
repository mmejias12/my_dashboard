#!/usr/bin/env node
// ============================================================================
//  scripts/prueba-pagina-ops-emisiones.js
//
//  Prueba de navegador de la vista "Ops x rango de fechas" dentro de
//  m3link_dashboard_dark.html. Sin red real: la API de operaciones se
//  intercepta y contesta a proposito.
//
//  Lo que mira y ninguna prueba de logica puede mirar:
//    · que el cuadro "Solicitado vs Registrado" muestre el solicitado NETO,
//      con la emision bajada ya descontada, y que lo avise;
//    · que el aviso tambien salga en la tarjeta y no solo al pasar el mouse,
//      porque un aviso escondido no lo ve quien no sabe buscarlo;
//    · que al filtrar Emisiones la segunda columna pase a Bodega origen y
//      vuelva a Cliente origen al salir del filtro;
//    · que el pop-up de los proximos 7 dias consulte UNA vez y la segunda
//      apertura salga de memoria — cada clic es trafico contra el proveedor.
//
//  Uso: node scripts/prueba-pagina-ops-emisiones.js
// ============================================================================
'use strict';

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PUERTO = 8937;
let fallos = 0, pasan = 0;
const ok = (c, m) => { if (!c) { fallos++; console.log('  FALLA ' + m); } else { pasan++; console.log('  ok   ' + m); } };
const igual = (a, b, m) => ok(a === b, m + (a === b ? '' : '  -> vino ' + JSON.stringify(a)));

/* Fechas relativas al dia en que se corre: la vista arranca en "hoy" y el
   pop-up pide de manana a +7, asi que una fecha fija dejaria de servir. */
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const hoyD = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };
const mas = n => { const d = hoyD(); d.setDate(d.getDate() + n); return iso(d); };
const HOY = iso(hoyD());

const STGO = 'STGO01 BODEGA SANTIAGO', TAL = 'TALCA PLANTA';
const fila = o => Object.assign({
  nroPedido: '', clienteOrigenStr: 'REDTEC S.A.', clienteDestinoStr: '', bodegaOrigenStr: STGO,
  bodegaDestinoStr: '', operacion: 'Emision', etapaOperacion: 'Confirmado', usuario: 'Nicolas_Gamonal',
  fechaRequerida: HOY, horaIngreso: HOY + 'T11:24:00', fechaConfirmacion: null,
  cantidadSolicitada: 0, cantidadDespachada: 0, cantidadConfirmada: 0
}, o);

/* EL DIA. Santiago pide 3.204 en papel, pero 540 son la emision bajada: el
   folio 4167357 de CAMBIASO, cerrada y confirmada en cero. Vigente: 2.664. */
const DIA = [
  fila({ nroPedido: '4170001', clienteDestinoStr: 'SOPROLE S.A.', etapaOperacion: 'Pendiente de Confirmación',
         cantidadSolicitada: 1664, cantidadDespachada: 1200, cantidadConfirmada: 0 }),
  fila({ nroPedido: '4170002', clienteDestinoStr: 'WATTS S.A.',
         cantidadSolicitada: 1000, cantidadDespachada: 1000, cantidadConfirmada: 1000 }),
  fila({ nroPedido: '4167357', clienteDestinoStr: 'CAMBIASO HNOS S.A.C.', etapaOperacion: 'Cerrado',
         cantidadSolicitada: 540, cantidadDespachada: 540, cantidadConfirmada: 0 }),
  fila({ nroPedido: '4170010', clienteDestinoStr: 'AGROSUPER', bodegaOrigenStr: TAL,
         cantidadSolicitada: 1112, cantidadDespachada: 900, cantidadConfirmada: 900 }),
  fila({ nroPedido: '4170011', clienteDestinoStr: 'CAROZZI', etapaOperacion: 'Anulado', cantidadSolicitada: 300 }),
  fila({ nroPedido: '4170020', clienteOrigenStr: 'WALMART CHILE', clienteDestinoStr: 'REDTEC S.A.',
         operacion: 'Retiro', cantidadSolicitada: 800, cantidadDespachada: 800, cantidadConfirmada: 800,
         fechaConfirmacion: HOY + 'T10:00:00' }),
];

/* LOS PROXIMOS 7 DIAS. Stgo suma 2.500 y Talca 650; las cerradas de 999 no
   deben contarse en ninguno de los dos. El tercer dia queda SIN emisiones a
   proposito: un dia vacio tiene que verse igual, porque una fila que falta se
   lee como un error de carga y no como "ese dia no hay nada programado". */
const FUT = [];
for (let i = 1; i <= 7; i++) {
  const f = mas(i);
  if (i !== 3) FUT.push(fila({ nroPedido: '42000' + i, clienteDestinoStr: 'SOPROLE S.A.',
    etapaOperacion: 'Solicitud', fechaRequerida: f, cantidadSolicitada: 100 * i }));
  if (i % 2 === 1 && i !== 3) FUT.push(fila({ nroPedido: '43000' + i, clienteDestinoStr: 'AGROSUPER',
    bodegaOrigenStr: TAL, etapaOperacion: 'Solicitud', fechaRequerida: f, cantidadSolicitada: 50 * i }));
  FUT.push(fila({ nroPedido: '44000' + i, etapaOperacion: 'Cerrado', fechaRequerida: f,
    cantidadSolicitada: 999, cantidadConfirmada: 0 }));
}

(async () => {
  const srv = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    const f = path.join(RAIZ, u === '/' ? 'm3link_dashboard_dark.html' : u);
    if (f.startsWith(RAIZ) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'Content-Type': u.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(f));
    }
    res.writeHead(404); res.end('');
  }).listen(PUERTO);

  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1680, height: 1000 } });
  pg.on('pageerror', e => { fallos++; console.log('  FALLA error de JS en la pagina: ' + e.message); });

  const consultas = [];
  const servirOps = async ruta => {
    const u = new URL(ruta.request().url());
    const ini = u.searchParams.get('fechaInicio');
    consultas.push(ini + '→' + u.searchParams.get('fechaFin'));
    return ruta.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify(ini > HOY ? FUT : DIA) });
  };
  /* OJO con el orden: Playwright prueba las rutas de la ULTIMA a la PRIMERA, y
     el comodin de /api/ tambien calza con el host directo del proveedor. */
  await pg.route('**cdnjs**', r => r.abort());
  await pg.route('**fonts.googleapis**', r => r.abort());
  await pg.route('**/api/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await pg.route('**/.auth/me', r => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ clientPrincipal: { userDetails: 'prueba@redtecsa.com', userRoles: ['authenticated', 'admin'] } }) }));
  await pg.route('**/proxy/ops*', servirOps);
  await pg.route('**apirdt1.azurewebsites.net**', servirOps);

  await pg.goto('http://127.0.0.1:' + PUERTO + '/m3link_dashboard_dark.html?vista=ops', { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(1800);

  console.log('\nCarga');
  ok(await pg.evaluate(() => !!window.OpsEmisiones), 'data/ops-emisiones.js queda disponible en la pagina');

  await pg.locator('#btn-load').click();
  await pg.waitForTimeout(1600);
  igual(await pg.evaluate(() => raw.length), 6, 'llegan las seis operaciones del dia');

  console.log('\nSolicitado vs registrado: la emision bajada no infla el dia');
  const tt = await pg.evaluate(() => document.getElementById('em-tt-body').textContent.replace(/\s+/g, ' ').trim());
  ok(tt.indexOf('Sol 2.664') >= 0, 'Santiago muestra 2.664 y no los 3.204 en papel');
  ok(tt.indexOf('Desp 2.200') >= 0, 'lo registrado tambien deja fuera la fila bajada');
  ok(tt.indexOf('Sol 1.112') >= 0, 'Talca no se toca: no tiene bajas');
  const baja = await pg.evaluate(() => document.getElementById('em-tt-baja').textContent.replace(/\s+/g, ' ').trim());
  ok(baja.indexOf('540') >= 0 && baja.indexOf('4167357') >= 0, 'el tooltip nombra el folio y los pallets bajados');
  ok(await pg.evaluate(() => document.getElementById('em-tt-baja').style.display !== 'none'), 'y se muestra');
  const avTxt = await pg.evaluate(() => document.getElementById('s1-aviso').textContent);
  ok(await pg.locator('#s1-aviso').isVisible(), 'el aviso tambien sale en la tarjeta, sin pasar el mouse');
  ok(avTxt.indexOf('540') >= 0 && avTxt.indexOf('descontados') >= 0, 'y dice que ya estan descontados');
  igual(await pg.locator('#s1-cant').innerText(), '1.900', 'la cantidad confirmada de la tarjeta no cambia');

  console.log('\nColumna de origen segun el filtro');
  ok((await pg.locator('#th-c2').innerText()).indexOf('Cliente origen') === 0, 'sin filtro: Cliente origen');
  igual(await pg.locator('#tbody tr').first().locator('td').nth(1).innerText(), 'REDTEC S.A.', 'y muestra REDTEC');
  await pg.selectOption('#op-filter', 'emision');
  await pg.waitForTimeout(400);
  ok((await pg.locator('#th-c2').innerText()).indexOf('Bodega origen') === 0, 'con Emisiones: Bodega origen');
  igual(await pg.locator('#tbody tr').first().locator('td').nth(1).innerText(), STGO, 'y muestra la bodega');
  ok((await pg.locator('#th-c3').innerText()).indexOf('Cliente destino') === 0, 'la tercera sigue siendo el cliente destino');
  igual(await pg.locator('#tbody tr').first().locator('td').nth(2).innerText(), 'SOPROLE S.A.', 'con el cliente de verdad');
  await pg.selectOption('#op-filter', 'retiro');
  await pg.waitForTimeout(400);
  ok((await pg.locator('#th-c2').innerText()).indexOf('Cliente origen') === 0, 'en Retiros la segunda vuelve a Cliente origen');
  ok((await pg.locator('#th-c3').innerText()).indexOf('Bodega origen') === 0, 'y la tercera pasa a Bodega origen, como antes');
  await pg.selectOption('#op-filter', '');
  await pg.waitForTimeout(400);

  console.log('\nPop-up de los proximos 7 dias');
  consultas.length = 0;
  await pg.locator('#s1-card').click();
  await pg.waitForTimeout(1500);
  ok(await pg.locator('#em7-overlay').isVisible(), 'un clic en la tarjeta lo abre');
  igual(consultas.length, 1, 'y consulta una sola vez');
  igual(consultas[0], mas(1) + '→' + mas(7), 'la ventana va de manana a +7');
  igual(await pg.locator('.em7-dia').count(), 7, 'siete renglones, uno por dia');
  const cuerpo = await pg.evaluate(() => document.getElementById('em7-body').textContent.replace(/\s+/g, ' '));
  ok(cuerpo.indexOf('2.500') >= 0 && cuerpo.indexOf('650') >= 0, 'los totales por bodega: Stgo 2.500 y Talca 650');
  ok(cuerpo.indexOf('6.993') < 0 && cuerpo.indexOf('999') < 0, 'NO cuenta las cerradas sin confirmar');
  const terceroEnCero = await pg.evaluate(() =>
    document.querySelectorAll('.em7-dia')[2].className.indexOf('cero') >= 0);
  ok(terceroEnCero, 'un dia sin emisiones se muestra igual, apagado');

  console.log('\nMemoria y cierre');
  await pg.locator('#em7-overlay .modal-close').click();
  await pg.waitForTimeout(300);
  ok(!(await pg.locator('#em7-overlay').isVisible()), 'la equis lo cierra');
  consultas.length = 0;
  await pg.locator('#s1-card').click();
  await pg.waitForTimeout(900);
  igual(consultas.length, 0, 'al reabrir NO vuelve a consultar: sale de memoria');
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(300);
  ok(!(await pg.locator('#em7-overlay').isVisible()), 'Escape tambien lo cierra');

  await b.close();
  srv.close();
  console.log('\n' + pasan + ' ok · ' + fallos + ' fallas');
  process.exit(fallos ? 1 : 0);
})();
