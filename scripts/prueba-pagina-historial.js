#!/usr/bin/env node
// ============================================================================
//  scripts/prueba-pagina-historial.js
//
//  Prueba de navegador de historial-confirmaciones.html: sin red real, el
//  /api/confirmaciones-historial se intercepta y contesta a propósito.
//
//  Lo que mira que ninguna prueba de lógica puede mirar: que el calendario
//  caiga en el día correcto, que el color diga la magnitud, que un clic filtre
//  de verdad, que la alarma de pendientes se vea al ABRIR (sin cruzar nada) y
//  que la pestaña de trazabilidad encuentre un pedido y muestre el desajuste.
// ============================================================================
'use strict';

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
let fallos = 0;
const ok = (c, m) => { if (!c) { fallos++; console.log('  FALLA ' + m); } else console.log('  ok   ' + m); };

const reg = (dia, clase, cantidad, cliente, dif, extra) => Object.assign({
  dia: dia, ts: dia + 'T10:00:00.000Z', clase: clase, cantidad: cantidad,
  diferencia: dif === undefined ? 0 : dif, folio: 4149000 + Math.round(Math.random() * 900),
  quien: 'ana@redtecsa.com',
  reporte: Object.assign({ razonSocial: cliente, rut: '77643296-2', cita: '42759276',
                           po: '2851158713' },
                         (extra && extra.sinWM) ? {}
                           : { recepcionWM: cantidad, aceptados: cantidad,
                               rechazados: (extra && extra.rech) || 0 }),
  redlink: { cliente: cliente, bodega: 'ZWM01', despachado: cantidad - (dif || 0), recepcion: cantidad }
}, extra || {});

// Las mismas agregaciones del api, para que la respuesta de mentira sea
// realista: si acá se calcularan distinto, la prueba no diría nada.
const registro = require(path.join(RAIZ, 'api', 'shared', 'confirmaciones-registro.js'));

(async () => {
  const srv = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    const f = path.join(RAIZ, u === '/' ? 'historial-confirmaciones.html' : u);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'Content-Type': u.endsWith('.js') ? 'text/javascript' : 'text/html' });
      return res.end(fs.readFileSync(f));
    }
    res.writeHead(404); res.end('');
  }).listen(8893);

  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const pedidos = [];
  let REGISTROS = [];
  let ALMACEN = true;
  let HTTP = 200;

  await pg.route('**/api/confirmaciones-historial*', async (route) => {
    const url = new URL(route.request().url());
    pedidos.push([url.searchParams.get('desde'), url.searchParams.get('hasta')]);
    if (HTTP !== 200) return route.fulfill({ status: HTTP, contentType: 'application/json',
                                             body: JSON.stringify({ error: 'no' }) });
    const dentro = REGISTROS.filter(r => r.dia >= url.searchParams.get('desde') &&
                                         r.dia <= url.searchParams.get('hasta'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      almacenamiento: ALMACEN, desde: url.searchParams.get('desde'), hasta: url.searchParams.get('hasta'),
      registros: dentro, dias: registro.porDia(dentro), clientes: registro.porCliente(dentro),
      aviso: ALMACEN ? undefined : 'el api no tiene almacenamiento configurado'
    }) });
  });

  // ── el api de pendientes, para la alarma ────────────────────────────────
  let PEND = { almacenamiento: true, diasParaPreguntar: 7, abiertas: 0, pallets: 0,
               urgentes: 0, citas: [], clientes: [] };
  let PEND_HTTP = 200;
  let pedidosPend = 0;
  await pg.route('**/api/pendientes-cruce*', async (route) => {
    pedidosPend++;
    if (PEND_HTTP !== 200) return route.fulfill({ status: PEND_HTTP, contentType: 'application/json',
                                                  body: JSON.stringify({ error: 'no' }) });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(PEND) });
  });

  // ── el api de trazabilidad ──────────────────────────────────────────────
  let TRAZA = null;
  let TRAZA_HTTP = 200;
  const consultas = [];
  // Los reportes cargados son OTRA consulta al mismo api, sin término: se
  // atiende aparte y NO entra en `consultas`, que mide las búsquedas.
  let ARCHIVOS = { almacenamiento: true, meses: 6, total: 2, archivos: [
    { archivo: 'Reporte-RedTec 09122026.xlsx', citas: 55, filas: 63,
      recepcionDesde: '2026-12-09', recepcionHasta: '2026-12-09',
      primeraCarga: '2026-12-10T16:38:00.000Z', ultimaCarga: '2026-12-10T16:38:00.000Z',
      quien: ['mmejias'] },
    { archivo: 'Reporte-RedTec15.xlsx', citas: 71, filas: 162,
      recepcionDesde: '2026-11-17', recepcionHasta: '2026-11-17',
      primeraCarga: '2026-11-19T14:06:53.225Z', ultimaCarga: '2026-11-19T16:52:38.822Z',
      quien: ['mmejias'] },
    // El caso que Mauro vio en producción: un reporte VIEJO subido hace poco.
    // Con la tabla ordenada por carga, la columna de recepción saltaba de
    // diciembre a octubre y se veía revuelta.
    { archivo: 'Reporte-RedTec4.xlsx', citas: 94, filas: 101,
      recepcionDesde: '2026-10-27', recepcionHasta: '2026-10-27',
      primeraCarga: '2026-12-09T09:00:00.000Z', ultimaCarga: '2026-12-09T09:00:00.000Z',
      quien: ['mmejias'] } ] };

  // El contenido de un reporte, para el diálogo del punto 5.
  const fArch = (cita, po, canje) => ({
    ts: '2026-12-10T16:38:00.000Z', dia: '2026-12-10', archivo: 'Reporte-RedTec 09122026.xlsx',
    quien: 'mmejias', cita: cita, po: po, rut: '91438000-6', cliente: 'CAMBIASO HNOS S A C',
    cd: '6020', recepcion: '363653', fecha: '2026-12-09', total: canje + 2, malos: 2,
    canje: canje, folio: 4150412, bandeja: 'porConfirmar' });
  let DETALLE = { almacenamiento: true, meses: 6, hallado: true,
    archivo: 'Reporte-RedTec 09122026.xlsx', total: 2, citas: 2,
    recepcionDesde: '2026-12-09', recepcionHasta: '2026-12-09',
    primeraCarga: '2026-12-10T16:38:00.000Z', ultimaCarga: '2026-12-10T16:38:00.000Z',
    quien: ['mmejias'], pallets: { total: 23, malos: 4, canje: 19 },
    filas: [fArch('42800001', '111', 10), fArch('42800002', '222', 9)] };
  const pedidosDetalle = [];
  const pedidosArchivos = [];
  await pg.route('**/api/trazabilidad*', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('archivos')) {
      pedidosArchivos.push({ meses: url.searchParams.get('meses') });
      return route.fulfill({ status: 200, contentType: 'application/json',
                             body: JSON.stringify(ARCHIVOS) });
    }
    if (url.searchParams.get('archivo')) {
      pedidosDetalle.push({ archivo: url.searchParams.get('archivo'),
                            meses: url.searchParams.get('meses') });
      return route.fulfill({ status: 200, contentType: 'application/json',
                             body: JSON.stringify(DETALLE) });
    }
    consultas.push({ q: url.searchParams.get('q'), meses: url.searchParams.get('meses') });
    if (TRAZA_HTTP !== 200) return route.fulfill({ status: TRAZA_HTTP, contentType: 'application/json',
                                                   body: JSON.stringify({ error: 'busca un número de pedido, una cita o un PO' }) });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TRAZA) });
  });

  const hoy = new Date().toISOString().slice(0, 10);
  const mes = hoy.slice(0, 7);
  REGISTROS = [
    reg(mes + '-03', 'sin-diferencia', 10, 'NUTRISCO CHILE S. A.'),
    reg(mes + '-03', 'sin-diferencia', 8, 'NUTRISCO CHILE S. A.'),
    reg(mes + '-03', 'recibio-menos', 5, 'ALIMENTOS Y FRUTOS S A', -3),
    reg(mes + '-10', 'sin-diferencia', 7, 'NUTRISCO CHILE S. A.'),
    reg(mes + '-10', 'recibio-mas', 4, 'ALIMENTOS Y FRUTOS S A', 2, { sinWM: true })
  ];

  await pg.goto('http://127.0.0.1:8893/historial-confirmaciones.html');
  await pg.waitForTimeout(400);

  console.log('\n-- arranca en el mes corriente --');
  ok(pedidos.length === 1, 'un solo pedido al abrir');
  ok(pedidos[0][0] === mes + '-01', 'desde el día 1: ' + pedidos[0][0]);
  ok(/^\d{4}-\d{2}-\d{2}$/.test(pedidos[0][1]), 'hasta el último día: ' + pedidos[0][1]);
  ok((await pg.locator('#rotulo-mes').innerText()).length > 4, 'el rótulo dice el mes');

  console.log('\n-- las cifras --');
  ok(await pg.locator('#c-conf').innerText() === '5', 'cinco confirmaciones');
  ok(await pg.locator('#c-igual').innerText() === '3', 'tres sin diferencia');
  ok(await pg.locator('#c-dif').innerText() === '2', 'dos con diferencia');
  ok(await pg.locator('#c-cli').innerText() === '2', 'dos clientes');

  console.log('\n-- el calendario --');
  const cal = await pg.evaluate((m) => {
    const celdas = [...document.querySelectorAll('#cal .dia')];
    const conDato = celdas.filter(c => c.className.indexOf(' hay') >= 0);
    const d3 = conDato.find(c => c.querySelector('.num').textContent === '3');
    const d10 = conDato.find(c => c.querySelector('.num').textContent === '10');
    return {
      conDato: conDato.length,
      d3: d3 ? { cuenta: d3.querySelector('.cuenta').textContent, clase: d3.className,
                 marca: !!d3.querySelector('.marca') } : null,
      d10: d10 ? { cuenta: d10.querySelector('.cuenta').textContent, clase: d10.className } : null,
      // La primera celda de la malla tiene que ser un LUNES.
      primerEncabezado: document.querySelector('#cal-cab div').textContent,
      celdasMultiploDe7: celdas.length % 7 === 0,
      escala: document.getElementById('escala').textContent
    };
  }, mes);
  ok(cal.conDato === 2, 'dos días pintados: ' + cal.conDato);
  ok(cal.d3 && cal.d3.cuenta === '3', 'el día 3 muestra 3 confirmaciones');
  ok(cal.d10 && cal.d10.cuenta === '2', 'el día 10 muestra 2');
  ok(cal.d3 && cal.d3.marca, 'el día 3 tiene marca de diferencias');
  // 3 confirmaciones es el máximo -> nivel 5; 2 cae más abajo. El color tiene
  // que distinguirlos, o la magnitud no está diciendo nada.
  // El máximo del mes tiene que llegar al paso más claro aunque haya pocos
  // tramos: si no, un mes tranquilo se pinta entero oscuro y se lee como
  // "poco" cuando esos días son el máximo de ese mes.
  ok(cal.d3.clase.indexOf('m5') >= 0, 'el día con más va al paso más claro: ' + cal.d3.clase);
  ok(cal.d10.clase.indexOf('m5') < 0, 'y el de menos no: ' + cal.d10.clase);
  const rampa = await pg.evaluate(() => {
    const p = window.__prueba;
    return { unoSolo: p.pasoDe(1, 1), dos: [p.pasoDe(1, 2), p.pasoDe(2, 2)],
             cinco: [1,2,3,4,5].map(i => p.pasoDe(i, 5)), cero: p.pasoDe(0, 5) };
  });
  ok(rampa.dos[1] === 5 && rampa.dos[0] === 1, 'con dos tramos usa los dos extremos: ' + rampa.dos);
  ok(JSON.stringify(rampa.cinco) === '[1,2,3,4,5]', 'con cinco, uno a uno: ' + rampa.cinco);
  ok(rampa.unoSolo === 3, 'con un solo tramo no afirma un máximo: paso ' + rampa.unoSolo);
  ok(rampa.cero === 0, 'un día sin confirmaciones no entra a la rampa');
  ok(cal.primerEncabezado === 'lun', 'la semana empieza en lunes: ' + cal.primerEncabezado);
  ok(cal.celdasMultiploDe7, 'la malla cierra semanas completas');
  ok(/confirmaciones por día/.test(cal.escala), 'hay leyenda de la escala');

  console.log('\n-- por cliente --');
  const filas = await pg.locator('#tb-cli tbody tr').count();
  ok(filas === 2, 'dos clientes en la tabla: ' + filas);
  const primera = await pg.locator('#tb-cli tbody tr').first().innerText();
  ok(/ALIMENTOS/.test(primera), 'el que tiene diferencias va primero: ' + primera.split('\t')[0]);
  ok((await pg.locator('#tb-cli tbody tr').first().locator('.barra i').count()) >= 1,
     'la fila trae su barra de reparto');
  ok(/sin diferencia/.test(await pg.locator('.leyenda').innerText()), 'hay leyenda de estados');

  console.log('\n-- clic en un día filtra de verdad --');
  await pg.evaluate(() => {
    const d = [...document.querySelectorAll('#cal .dia.hay')]
      .find(c => c.querySelector('.num').textContent === '10');
    d.click();
  });
  await pg.waitForTimeout(150);
  ok(pedidos.length === 1, 'filtrar por día NO vuelve a pedir al api');
  ok((await pg.locator('#card-detalle').isVisible()), 'se abre el detalle');
  const det = await pg.locator('#tb-det tbody tr').count();
  ok(det === 2, 'muestra las 2 citas de ese día: ' + det);
  ok(/del /.test(await pg.locator('#t-clientes').innerText()),
     'y el desglose dice que está filtrado: ' + await pg.locator('#t-clientes').innerText());

  console.log('\n-- el detalle trae lo que no está en Redlink --');
  const fila0 = await pg.locator('#tb-det tbody tr').first().innerText();
  ok(/42759276/.test(fila0), 'la cita');
  ok(/2851158713/.test(fila0), 'el PO');

  // PUNTO 2 DE JUAN CARLOS: el número de Walmart al lado de lo confirmado. Sin
  // él hay que abrir el reporte aparte para saber si lo confirmado calza.
  const cabDet = await pg.locator('#tb-det thead th').allInnerTexts();
  const iWM = cabDet.findIndex(t => /walmart/i.test(t));
  const iConf = cabDet.findIndex(t => /^confirmado$/i.test(t));
  ok(iWM >= 0, 'hay columna con el número de Walmart: ' + JSON.stringify(cabDet));
  ok(iWM < iConf, 'y va ANTES de lo confirmado (' + iWM + ' < ' + iConf + ')');
  const celdas = await pg.locator('#tb-det tbody tr').first().locator('td').allInnerTexts();
  ok(celdas[iWM] === celdas[iConf],
     'en una cita sin diferencia, lo aceptado y lo confirmado calzan: ' +
     celdas[iWM] + ' / ' + celdas[iConf]);

  // Un registro guardado ANTES de que anotáramos el número de Walmart tiene que
  // salir con raya. Un 0 diría "Walmart no aceptó nada", que es otra cosa.
  const viejas = await pg.locator('#tb-det tbody tr').nth(1).locator('td').allInnerTexts();
  ok(viejas[iWM] === '—', 'sin dato de Walmart sale raya, no cero: ' + viejas[iWM]);
  ok(viejas[iConf] !== '—', 'pero lo confirmado sigue estando: ' + viejas[iConf]);

  const cabCsv = (await pg.evaluate(() => window.__prueba.csv())).split('\r\n')[0];
  ok(/walmart_acepto/.test(cabCsv) && /walmart_rechazo/.test(cabCsv),
     'y el CSV también se lo lleva: ' + cabCsv);

  console.log('\n-- navegar de mes --');
  await pg.locator('#b-ant').click();
  await pg.waitForTimeout(250);
  ok(pedidos.length === 2, 'el mes anterior sí pide al api');
  ok(pedidos[1][0] < pedidos[0][0], 'y pide un mes antes: ' + pedidos[1][0]);
  ok(await pg.locator('#card-detalle').isHidden(), 'cambiar de mes limpia el filtro de día');
  await pg.locator('#b-hoy').click();
  await pg.waitForTimeout(250);
  ok(await pg.locator('#b-sig').isDisabled(), 'no se puede ir al futuro');

  console.log('\n-- sin almacenamiento lo dice con todas sus letras --');
  ALMACEN = false;
  await pg.locator('#b-ant').click();
  await pg.waitForTimeout(250);
  const av = await pg.locator('#av').innerText();
  ok(/NO se están guardando/.test(av), 'avisa que no se guarda: ' + av);
  ok((await pg.locator('#av').getAttribute('class')).indexOf('err') >= 0, 'y se ve como error');
  ALMACEN = true;

  console.log('\n-- 403 y caída del api --');
  HTTP = 403;
  await pg.locator('#b-ant').click();
  await pg.waitForTimeout(250);
  ok(/permiso/.test(await pg.locator('#av').innerText()), 'el 403 se explica');
  HTTP = 200;

  console.log('\n-- la alarma de pendientes se ve al ABRIR, sin cruzar nada --');
  ok(pedidosPend >= 1, 'la página pide los pendientes sola: ' + pedidosPend + ' vez/veces');
  ok(await pg.locator('#alarma').isHidden(), 'sin citas abiertas la banda no molesta');

  PEND = { almacenamiento: true, diasParaPreguntar: 7, abiertas: 24, pallets: 413, urgentes: 0,
           citas: [], clientes: [] };
  await pg.evaluate(() => window.__prueba.cargarAlarma());
  await pg.waitForTimeout(150);
  ok(await pg.locator('#alarma').isVisible(), 'con 24 citas abiertas la banda aparece');
  const alt = await pg.locator('#al-t').innerText();
  ok(/413/.test(alt), 'y dice los pallets: ' + alt);
  const aln = await pg.locator('#al-n').innerText();
  ok(/24/.test(aln) && /413/.test(aln), 'con las tres cifras: ' + aln.replace(/\n/g, ' · '));
  ok((await pg.locator('#alarma').getAttribute('class')).indexOf('urge') < 0,
     'sin urgentes NO se pinta como crítica');

  PEND = Object.assign({}, PEND, { urgentes: 5 });
  await pg.evaluate(() => window.__prueba.cargarAlarma());
  await pg.waitForTimeout(150);
  ok((await pg.locator('#alarma').getAttribute('class')).indexOf('urge') >= 0,
     'con urgentes sí se pinta como crítica');
  ok(/preguntarle al cliente/.test(await pg.locator('#al-c').innerText()),
     'y dice qué hacer, no sólo que hay un problema');

  console.log('\n-- un 403 en pendientes no rompe ni asusta --');
  PEND_HTTP = 403;
  await pg.evaluate(() => window.__prueba.cargarAlarma());
  await pg.waitForTimeout(150);
  ok(await pg.locator('#alarma').isVisible(), 'la banda que ya estaba no se borra por un 403');
  ok(await pg.locator('#card-detalle, .cifras').first().isVisible(), 'y el historial sigue en pie');
  PEND_HTTP = 200;

  console.log('\n-- la pestaña de trazabilidad --');
  ok(await pg.locator('#v-traza').isHidden(), 'arranca cerrada');
  await pg.locator('#p-traza').click();
  await pg.waitForTimeout(150);
  ok(await pg.locator('#v-traza').isVisible(), 'se abre al hacer clic');
  ok(await pg.locator('#v-hist').isHidden(), 'y el historial se guarda');
  ok(await pg.locator('#p-traza').getAttribute('aria-selected') === 'true', 'queda marcada');

  console.log('\n-- los reportes cargados, sin buscar nada --');
  // Es el punto 3 de Juan Carlos: ver qué se subió y cuándo, sin tener que
  // buscar una cita primero.
  ok(pedidosArchivos.length === 1, 'se piden solos al abrir, una vez');
  const tArch = await pg.locator('#t-archivos').textContent();
  ok(/Reportes cargados · 3/.test(tArch), 'el título dice cuántos hay: "' + tArch + '"');
  const filaArch = await pg.locator('#tb-archivos tbody tr').first().allInnerTexts();
  const txtArch = String(filaArch);
  ok(/2026-12-09/.test(txtArch), 'la fila trae la fecha de RECEPCIÓN');
  ok(/2026-12-10/.test(txtArch), 'y la de carga, que es otra');
  ok(/Reporte-RedTec 09122026\.xlsx/.test(txtArch), 'y el nombre del archivo');
  const cabArch = await pg.locator('#tb-archivos thead th').allInnerTexts();
  // El encabezado va en mayúsculas por CSS (text-transform), así que se compara
  // sin distinguir caja: si no, la prueba falla por el estilo y no por el texto.
  ok(/^recepci/i.test(cabArch[0]) && /^subido/i.test(cabArch[4]),
     'las dos fechas van rotuladas distinto: ' + JSON.stringify(cabArch));
  // El 15 se subió el 19 a las 14:06 y se volvió a tocar a las 16:52: la
  // columna muestra la ÚLTIMA carga.
  const seg = String(await pg.locator('#tb-archivos tbody tr').nth(1).allInnerTexts());
  ok(/2026-11-17/.test(seg) && /2026-11-19/.test(seg),
     'el reporte del 17 subido el 19 se ve con sus dos fechas');

  // EL ORDEN IMPORTA, y lo pidio Mauro mirando la pagina en produccion: lo
  // primero que uno quiere hacer aca es BUSCAR un pedido. Con la tabla de
  // reportes arriba, el buscador quedaba al final de la pagina.
  const yBusca = (await pg.locator('#q').boundingBox()).y;
  const yArch = (await pg.locator('#card-archivos').boundingBox()).y;
  ok(yBusca < yArch, 'el buscador va ANTES de los reportes cargados (' +
     Math.round(yBusca) + ' < ' + Math.round(yArch) + ')');

  console.log('\n-- cambiar la ventana de meses mueve las dos tablas --');
  await pg.locator('#meses').selectOption('24');
  await pg.waitForTimeout(200);
  ok(pedidosArchivos.length === 2 && pedidosArchivos[1].meses === '24',
     'los reportes se vuelven a pedir con la ventana nueva: ' + JSON.stringify(pedidosArchivos[1]));
  await pg.locator('#meses').selectOption('6');
  await pg.waitForTimeout(200);

  console.log('\n-- la tabla se ordena por columna --');
  // El defecto que reportó Mauro mirando producción: con el orden por fecha de
  // CARGA, la columna de recepción salía dic, oct, nov. Quien mira esta tabla
  // está ubicando un día de operación, no una subida.
  const col0 = async () => (await pg.locator('#tb-archivos tbody tr td:first-child').allInnerTexts());
  const porDefecto = await col0();
  ok(JSON.stringify(porDefecto) === JSON.stringify(['2026-12-09', '2026-11-17', '2026-10-27']),
     'por defecto, recepción de la más nueva a la más vieja: ' + porDefecto.join(' '));

  const cab = pg.locator('#tb-archivos thead th');
  ok((await cab.nth(0).getAttribute('aria-sort')) === 'descending',
     'y la columna activa lo dice: ' + await cab.nth(0).getAttribute('aria-sort'));
  ok(/\u25BC/.test(await cab.nth(0).innerText()), 'con su flecha: ' + await cab.nth(0).innerText());

  await cab.nth(4).click();                       // Subido el
  await pg.waitForTimeout(150);
  const porCarga = (await pg.locator('#tb-archivos tbody tr td:nth-child(5)').allInnerTexts());
  ok(JSON.stringify(porCarga) === JSON.stringify(['2026-12-10', '2026-12-09', '2026-11-19']),
     'al hacer clic en "Subido el" manda la carga: ' + porCarga.join(' '));
  ok((await cab.nth(0).getAttribute('aria-sort')) === null, 'y la recepción deja de estar activa');
  ok(pedidosArchivos.length === 3, 'ordenar NO vuelve a pedir al api: ' + pedidosArchivos.length);

  await cab.nth(4).click();                       // el mismo da vuelta el sentido
  await pg.waitForTimeout(150);
  const alReves = (await pg.locator('#tb-archivos tbody tr td:nth-child(5)').allInnerTexts());
  ok(JSON.stringify(alReves) === JSON.stringify(['2026-11-19', '2026-12-09', '2026-12-10']),
     'el segundo clic da vuelta el sentido: ' + alReves.join(' '));
  ok((await cab.nth(4).getAttribute('aria-sort')) === 'ascending', 'y la flecha cambia');

  await cab.nth(1).click();                       // Archivo, que es texto
  await pg.waitForTimeout(150);
  ok((await cab.nth(1).getAttribute('aria-sort')) === 'ascending',
     'un texto empieza de la A a la Z, no al revés');

  await cab.nth(0).click();
  await pg.waitForTimeout(150);
  ok(JSON.stringify(await col0()) === JSON.stringify(porDefecto), 'y se puede volver a la recepción');

  console.log('\n-- abrir un reporte y ver qué traía --');
  ok(await pg.locator('#modal').isHidden(), 'el diálogo arranca cerrado');
  await pg.locator('#tb-archivos tbody tr').first().click();
  await pg.waitForTimeout(250);
  ok(await pg.locator('#modal').isVisible(), 'se abre al hacer clic en la fila');
  ok(pedidosDetalle.length === 1 &&
     pedidosDetalle[0].archivo === 'Reporte-RedTec 09122026.xlsx',
     'y pide ESE archivo: ' + JSON.stringify(pedidosDetalle[0]));
  ok((await pg.locator('#m-t').innerText()) === 'Reporte-RedTec 09122026.xlsx',
     'el título es el nombre del archivo');
  const sub = await pg.locator('#m-sub').innerText();
  ok(/2 filas/.test(sub) && /2 citas/.test(sub), 'con sus cifras: ' + sub);
  ok(/23 pallets/.test(sub) && /19 aceptados/.test(sub), 'y los pallets: ' + sub);
  // Lo que hay que decir siempre, o alguien va a creer que está viendo el Excel.
  ok(/no se guarda/.test(await pg.locator('.modal-ojo').innerText()),
     'avisa que el .xlsx original no se guarda');
  const fil = await pg.locator('#m-tb tbody tr').count();
  ok(fil === 2, 'muestra las dos filas del reporte: ' + fil);
  const f1 = await pg.locator('#m-tb tbody tr').first().innerText();
  ok(/42800001/.test(f1) && /CAMBIASO/.test(f1), 'con la cita y el cliente: ' + f1.replace(/\t/g, ' | '));

  // La "i": "excepcion:sin-match" no le dice nada a quien no escribió el código.
  ok(await pg.locator('#m-ley').isHidden(), 'la leyenda arranca cerrada, sin estorbar');
  await pg.locator('#m-ayuda').click();
  await pg.waitForTimeout(150);
  ok(await pg.locator('#m-ley').isVisible(), 'la "i" la abre');
  ok((await pg.locator('#m-ayuda').getAttribute('aria-expanded')) === 'true', 'y queda marcada');
  const ley = await pg.locator('#m-ley').innerText();
  ok(/porConfirmar/.test(ley) && /lista para confirmar/.test(ley),
     'explica la bandeja normal');
  ok(/sin-match/.test(ley) && /no hay transferencia/.test(ley),
     'y la que de verdad confunde: ' + (ley.match(/.*sin-match.*/) || [''])[0]);
  // Todas las bandejas que el código puede escribir tienen que estar nombradas,
  // o la leyenda deja fuera justo la que alguien vino a buscar.
  ['avisar', 'reconfirmar', 'ya-confirmada', 'anulada', 'cita-ambigua', 'cita-invalida',
   'no-transferencia', 'etapa', 'cantidad-cero', 'sin-folio', 'folio-repetido']
    .forEach(function (b) { ok(ley.indexOf(b) >= 0, 'la leyenda nombra ' + b); });
  await pg.locator('#m-ayuda').click();
  await pg.waitForTimeout(120);
  ok(await pg.locator('#m-ley').isHidden(), 'y el segundo clic la cierra');

  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(150);
  ok(await pg.locator('#modal').isHidden(), 'Esc lo cierra');

  console.log('\n-- un reporte fuera de la ventana no se muestra como caída --');
  DETALLE = { almacenamiento: true, meses: 6, hallado: false,
              archivo: 'Reporte-RedTec4.xlsx', total: 0, citas: 0, filas: [],
              recepcionDesde: '', recepcionHasta: '', quien: [], pallets: {} };
  await pg.locator('#tb-archivos tbody tr').nth(2).click();
  await pg.waitForTimeout(250);
  const avm = await pg.locator('#m-av').innerText();
  ok(/Amplía la ventana/.test(avm), 'dice qué hacer: ' + avm);
  ok((await pg.locator('#m-av').getAttribute('class')).indexOf('err') < 0,
     'y NO se pinta como error, porque no lo es');
  ok((await pg.locator('#m-tb tbody tr').count()) === 0, 'sin filas inventadas');
  await pg.locator('#m-cerrar').click();
  await pg.waitForTimeout(150);
  ok(await pg.locator('#modal').isHidden(), 'el botón también cierra');

  console.log('\n-- buscar un pedido que no existe --');
  TRAZA = { termino: '9999999', almacenamiento: true, meses: 6, desde: '2026-06-01',
            universo: { confirmaciones: 104, apariciones: 0 },
            citas: [], folios: [],
            apariciones: [], cambios: [], confirmaciones: [], pendientes: [], desajustes: [],
            hallado: false };
  await pg.locator('#q').fill('9999999');
  await pg.locator('#b-buscar').click();
  await pg.waitForTimeout(200);
  ok(consultas.length === 1 && consultas[0].q === '9999999', 'consulta con el término: ' + JSON.stringify(consultas[0]));
  const sinNada = await pg.locator('#av-tz').innerText();
  ok(/No encontramos 9999999/.test(sinNada), 'lo dice sin inventar');
  // Lo importante: que se vea que el buscador SÍ anduvo. Un "no hay nada" a
  // secas deja pensando que la herramienta está rota.
  ok(/104 confirmaci/.test(sinNada), 'y dice cuántas confirmaciones miró: ' + sinNada);
  ok(/nunca confirmamos por acá/.test(sinNada), 'y por qué puede no estar');
  ok(await pg.locator('#card-apar').isHidden(), 'y no deja tablas vacías colgando');

  console.log('\n-- el caso de logística: 9 confirmados, Walmart ahora dice 20 --');
  const d4 = new Date(Date.parse(hoy) - 4 * 86400000).toISOString().slice(0, 10);
  const apT = (dia, canje, total, folio, archivo) => ({
    ts: dia + 'T10:00:00.000Z', dia: dia, archivo: archivo, quien: 'mmejias', cita: '42510877',
    po: '8651142003', rut: '92091000-9', cliente: 'UNILEVER CHILE LIMITADA', cd: '6009',
    recepcion: '7703', fecha: dia, total: total, malos: total - canje, canje: canje,
    folio: folio, bandeja: folio ? 'porConfirmar' : 'excepcion:sin-match' });
  TRAZA = {
    termino: '42510877', almacenamiento: true, meses: 6, hallado: true,
    citas: ['42510877'], folios: ['4149330'],
    apariciones: [apT(hoy, 20, 20, 4149330, 'wm-hoy.xlsx'), apT(d4, 9, 9, 4149330, 'wm-4.xlsx')],
    cambios: [{ cita: '42510877', de: d4, a: hoy, canjeAntes: 9, canjeAhora: 20,
                totalAntes: 9, totalAhora: 20, diferencia: 11 }],
    confirmaciones: [reg(d4, 'sin-diferencia', 9, 'UNILEVER CHILE LIMITADA')],
    pendientes: [],
    desajustes: [{ cita: '42510877', folio: 4149330, declarado: 20, confirmado: 9, faltan: 11,
                   sobran: 0, ultimoReporte: hoy, archivo: 'wm-hoy.xlsx', confirmadoEl: d4,
                   confirmadoPor: 'ana@redtecsa.com' }]
  };
  await pg.locator('#q').fill('42510877');
  await pg.locator('#b-buscar').click();
  await pg.waitForTimeout(250);

  ok(await pg.locator('#card-salto').isVisible(), 'el desajuste es lo PRIMERO que se ve');
  // Verde = "no hay nada que hacer". Con un desajuste abierto, un resumen
  // verde arriba contradice la tarjeta naranja de abajo, y gana el de arriba.
  const clsRes = await pg.locator('#av-tz').getAttribute('class');
  ok(clsRes.indexOf('ok') < 0, 'y el resumen NO se pinta de verde: ' + clsRes);
  ok(/cantidad cambiada/.test(await pg.locator('#av-tz').innerText()),
     'el resumen nombra el desajuste: ' + await pg.locator('#av-tz').innerText());
  ok(/pestaña/.test(await pg.locator('#card-salto p').innerText()),
     'y la tarjeta dice qué hacer, no sólo qué pasó');
  const salto = await pg.locator('#saltos').innerText();
  ok(/faltan 11/.test(salto), 'y dice cuántos faltan: ' + salto.replace(/\n/g, ' · '));
  ok(/4149330/.test(salto), 'con el pedido a confirmar');

  // El desajuste tiene que quedar ARRIBA de las tablas, no al final de la página.
  const yS = (await pg.locator('#card-salto').boundingBox()).y;
  const yA = (await pg.locator('#card-apar').boundingBox()).y;
  ok(yS < yA, 'el aviso va antes de las planillas (' + Math.round(yS) + ' < ' + Math.round(yA) + ')');

  const linea = await pg.locator('#linea .linea').count();
  ok(linea === 4, 'la línea de tiempo junta las 4 cosas que pasaron: ' + linea);
  // Arriba va el cambio de cantidad, no la aparición: es lo que obliga a
  // hacer algo. Después, las apariciones de la más nueva a la más vieja.
  const prim = await pg.locator('#linea .linea').first().innerText();
  ok(/Cambió la cantidad: 9 → 20/.test(prim), 'arriba queda el cambio: ' + prim.replace(/\n/g, ' · '));
  const dias = await pg.locator('#linea .linea .d').allInnerTexts();
  const iHoy = dias.findIndex(t => t.indexOf(hoy) === 0);
  const iViejo = dias.findIndex(t => t.indexOf(d4) === 0);
  ok(iHoy >= 0 && iViejo > iHoy, 'y la aparición de hoy va antes que la de hace 4 días (' +
     iHoy + ' < ' + iViejo + ')');
  const cambio = await pg.locator('#linea .linea.cambio').count();
  ok(cambio === 1, 'el cambio de cantidad se marca aparte: ' + cambio);
  const hito = await pg.locator('#linea .linea.hito').count();
  ok(hito === 1, 'y nuestra confirmación también: ' + hito);

  const apar = await pg.locator('#tb-apar tbody tr').count();
  ok(apar === 2, 'las dos apariciones en planillas: ' + apar);
  const f0 = await pg.locator('#tb-apar tbody tr').first().innerText();
  ok(/wm-hoy\.xlsx/.test(f0), 'con el nombre del archivo: ' + f0.replace(/\t/g, ' | '));
  // La misma columna "Bandeja" sale acá, así que la misma "i" tiene que estar.
  ok(await pg.locator('#a-ley').isHidden(), 'la leyenda de apariciones arranca cerrada');
  await pg.locator('#a-ayuda').click();
  await pg.waitForTimeout(150);
  const leyA = await pg.locator('#a-ley').innerText();
  ok(/porConfirmar/.test(leyA) && /sin-match/.test(leyA),
     'y explica lo mismo que en el diálogo');
  await pg.locator('#a-ayuda').click();
  await pg.waitForTimeout(120);
  ok((await pg.locator('#tb-conf tbody tr').count()) === 1, 'y nuestra confirmación en su tabla');
  const chips = await pg.locator('#chips .chip').count();
  ok(chips === 2, 'los chips resumen a qué cita y pedido se llegó: ' + chips);

  console.log('\n-- el enlace queda compartible --');
  ok(/#traza:42510877/.test(pg.url()), 'el hash lleva el término: ' + pg.url().split('#')[1]);

  console.log('\n-- buscar vacío no pega al api --');
  const antes = consultas.length;
  await pg.locator('#q').fill('');
  await pg.locator('#b-buscar').click();
  await pg.waitForTimeout(150);
  ok(consultas.length === antes, 'no se consultó nada');
  ok(/Escribe un número/.test(await pg.locator('#av-tz').innerText()), 'y dice qué poner');

  console.log('\n-- un 400 del api se muestra tal cual --');
  TRAZA_HTTP = 400;
  await pg.locator('#q').fill('12');
  await pg.locator('#b-buscar').click();
  await pg.waitForTimeout(200);
  ok(/un número de pedido/.test(await pg.locator('#av-tz').innerText()),
     'el mensaje del api llega al usuario: ' + await pg.locator('#av-tz').innerText());
  TRAZA_HTTP = 200;

  await pg.screenshot({ path: '/tmp/historial.png', fullPage: false });
  await b.close(); srv.close();
  console.log(fallos ? '\n' + fallos + ' FALLAS' : '\nTodo bien');
  process.exit(fallos ? 1 : 0);
})();
