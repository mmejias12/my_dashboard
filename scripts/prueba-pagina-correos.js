#!/usr/bin/env node
// ============================================================================
//  scripts/prueba-pagina-correos.js
//
//  Prueba de navegador de la bandeja "Correos al cliente" de
//  confirmaciones-walmart.html. Sin red real: /proxy/ops y /api/pendientes-cruce
//  se interceptan y contestan a propósito.
//
//  Lo que mira, y que ninguna prueba de lógica puede mirar: que al cruzar un
//  reporte DE VERDAD (el .xlsx del 18-nov, leído por el mismo lector de la
//  página) aparezca la pestaña con la cuenta correcta, que al cliente con
//  diferencia se le arme el correo y al que calza no, que el correo que se
//  copia sea el que se ve, y que "Bajar .html" entregue un archivo.
//
//  Uso: node scripts/prueba-pagina-correos.js
// ============================================================================
'use strict';

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const REPORTE = process.env.REPORTE_WM ||
  '/mnt/user-data/uploads/RRHH/wallmart/Reporte-RedTec16.xlsx';
const PUERTO = 8897;

let fallos = 0, pasan = 0;
const ok = (c, m) => { if (!c) { fallos++; console.log('  FALLA ' + m); } else { pasan++; console.log('  ok   ' + m); } };

// Lo despachado en Redlink para las citas de PERNORD del reporte del 18-nov.
// Medido el 19-nov: la 42769098 llevaba 4 y Walmart ahora declara 5 — esa es
// la diferencia que tiene que disparar el correo. La 42764485 llevaba 18 y
// Walmart declara 17: esa no deja nada abierto.
const DESPACHADO = { '42769098': 4, '42764485': 18 };
const SIN_FOLIO = {};

(async () => {
  const srv = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    const f = path.join(RAIZ, u === '/' ? 'confirmaciones-walmart.html' : u);
    if (f.startsWith(RAIZ) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'Content-Type': u.endsWith('.js') ? 'text/javascript' : 'text/html' });
      return res.end(fs.readFileSync(f));
    }
    res.writeHead(404); res.end('');
  }).listen(PUERTO);

  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1400, height: 1100 } });
  pg.on('pageerror', e => { fallos++; console.log('  FALLA error de JS en la página: ' + e.message); });

  // Redlink de mentira: se arma A PARTIR del reporte real, para que las citas
  // y las cantidades sean las mismas que vería la herramienta en producción.
  const N = require(path.join(RAIZ, 'data', 'walmart-nucleo.js'));
  const buf = fs.readFileSync(REPORTE);
  const matriz = await N.leerXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const filasWM = N.filasWalmart(matriz);
  const porCita = N.agruparPorCita(filasWM);
  let folio = 4150000;
  const OPS = porCita.map(g => ({
    nroCita: g.cita,
    nroPedido: SIN_FOLIO[g.cita] ? null : folio++,
    formHeaderiD: 700000 + (folio % 1000),
    etapaOperacion: 'Pendiente de Confirmación',
    operacion: 'Transferencias',
    cantidadDespachada: DESPACHADO[g.cita] != null ? DESPACHADO[g.cita] : g.canje,
    cantidadConfirmada: 0,
    clienteOrigenStr: g.cliente,
    bodegaDestinoStr: 'ZWM' + g.cd,
    observacion: ''
  }));

  await pg.route('**/proxy/ops*', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(OPS) }));
  await pg.route('**/api/pendientes-cruce*', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ almacenamiento: true, diasParaPreguntar: 7, abiertas: 0,
                           pallets: 0, urgentes: 0, citas: [], clientes: [] }) }));

  await pg.goto('http://127.0.0.1:' + PUERTO + '/', { waitUntil: 'domcontentloaded' });

  console.log('\n-- carga y cruce --');
  ok(await pg.evaluate(() => !!window.CorreoWalmart), 'data/correo-walmart.js quedó cargado');
  ok(await pg.locator('.tab[data-p="p-correo"]').count() === 1, 'existe la pestaña "Correos al cliente"');

  await pg.setInputFiles('#archivo', REPORTE);
  await pg.waitForFunction(() => !document.getElementById('btn-cruzar').disabled, null, { timeout: 15000 });
  await pg.click('#btn-cruzar');
  await pg.waitForFunction(() => document.getElementById('tabs').classList.contains('ver'), null, { timeout: 20000 });

  console.log('\n-- la bandeja --');
  await pg.click('.tab[data-p="p-correo"]');
  ok(await pg.locator('#p-correo').evaluate(e => e.classList.contains('act')), 'la pestaña abre su panel');

  // Se lee el DOM y no los internos de la página: su script vive dentro de un
  // IIFE a propósito, y una prueba que espía variables privadas se rompe el día
  // que alguien renombra una. Además esto comprueba lo que de verdad ve el
  // operador, que es lo único que la prueba de lógica no puede mirar.
  const datos = await pg.evaluate(() => {
    const leer = (e) => ({
      cliente: (e.querySelector('.correo-cab b') || {}).textContent || '',
      motivo:  (e.querySelector('.correo-motivo') || {}).textContent || '',
      cifras:  (e.querySelector('.correo-cifras') || {}).textContent || '',
      asunto:  (e.querySelector('.correo-asunto') || {}).textContent || '',
      va: !e.classList.contains('apagado'),
      botones: e.querySelectorAll('button[data-accion]').length
    });
    return {
      pill: document.getElementById('t-correo').textContent,
      resumen: document.getElementById('resumen-correo').textContent,
      tarjetas: Array.prototype.map.call(document.querySelectorAll('#lista-correos .correo'), leer)
    };
  });

  const van = datos.tarjetas.filter(t => t.va);
  const calzados = datos.tarjetas.filter(t => !t.va);
  const pernord = datos.tarjetas.find(t => /PERNORD/.test(t.cliente));

  ok(datos.tarjetas.length > 0, 'se dibuja una tarjeta por cliente (' + datos.tarjetas.length + ')');
  ok(String(van.length) === datos.pill.replace(/\./g, ''),
     'el contador de la pestaña dice los que van (' + datos.pill + ')');
  ok(!!pernord, 'PERNORD está en la lista');
  ok(pernord && pernord.va, 'a PERNORD SÍ se le escribe');
  ok(pernord && /diferencia por regularizar/.test(pernord.motivo),
     'con el motivo a la vista: "' + (pernord ? pernord.motivo : '') + '"');
  ok(pernord && /1 por regularizar/.test(pernord.cifras),
     'y la diferencia es 1 pallet (cita 42769098: despachó 4, Walmart declara 5)');
  ok(pernord && /27 confirmados/.test(pernord.cifras),
     'y lo confirmado son 27, no 28: "' + (pernord ? pernord.cifras : '') + '"');
  ok(pernord && /^Asunto: Confirmaciones de transferencias Walmart - PERNORD/.test(pernord.asunto),
     'y el asunto queda a la vista para pegarlo');
  ok(calzados.length > 0, 'los clientes que calzan exacto también se listan (' + calzados.length + ')');
  ok(calzados.every(t => /sin diferencias/.test(t.motivo)), 'rotulados "sin diferencias"');
  ok(van.every(t => t.botones === 3), 'cada correo que va trae sus tres botones');
  ok(/correos por enviar/.test(datos.resumen), 'el resumen de arriba cuenta los que van');

  console.log('\n-- los botones --');
  const tarjeta = pg.locator('#lista-correos .correo:not(.apagado)').first();
  ok(await tarjeta.locator('button[data-accion="ver"]').count() === 1, 'la tarjeta tiene botón Ver');
  ok(await tarjeta.locator('button[data-accion="copiar"]').count() === 1, 'y Copiar correo');
  ok(await tarjeta.locator('button[data-accion="bajar"]').count() === 1, 'y Bajar .html');
  ok(await pg.locator('#lista-correos .correo.apagado button[data-accion]').count() === 0,
     'el cliente sin nada abierto NO tiene botones');

  const descarga = await Promise.all([
    pg.waitForEvent('download', { timeout: 10000 }),
    tarjeta.locator('button[data-accion="bajar"]').click()
  ]).then(r => r[0]).catch(() => null);
  ok(!!descarga, 'Bajar .html entrega un archivo');
  if (descarga) {
    ok(/^correo-walmart-.*\.html$/.test(descarga.suggestedFilename()),
       'con nombre reconocible: ' + descarga.suggestedFilename());
    const destino = path.join(require('os').tmpdir(), descarga.suggestedFilename());
    await descarga.saveAs(destino);
    const html = fs.readFileSync(destino, 'utf8');
    ok(html.indexOf('Diferencias por regularizar') > 0, 'el archivo bajado trae el cuadro de diferencias');
    ok(html.indexOf('src="data:image/png;base64,') > 0, 'y el logo incrustado');
    ok(html.indexOf('Fecha de envío:') > 0, 'y la fecha de envío en el pie');
    fs.unlinkSync(destino);
  }

  console.log('\n-- lo que se copia es lo que se ve --');
  await pg.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await tarjeta.locator('button[data-accion="copiar"]').click();
  await pg.waitForTimeout(500);
  const avisoCopia = await pg.locator('#av-correo').evaluate(e => e.className + '|' + e.textContent);
  ok(/ver/.test(avisoCopia.split('|')[0]), 'Copiar correo le contesta algo al usuario');

  const pegado = await pg.evaluate(async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const it of items) {
        if (it.types.indexOf('text/html') >= 0) return await (await it.getType('text/html')).text();
      }
      return '';
    } catch (e) { return 'ERROR:' + e.message; }
  });
  if (/^ERROR:/.test(pegado) || !pegado) {
    console.log('  --   el navegador de prueba no entregó el portapapeles (' +
                pegado.slice(0, 60) + '): se omite esta comprobación');
  } else {
    ok(/PERNORD RICARD CHILE/.test(pegado), 'lo copiado nombra al cliente');
    ok(/Diferencias por regularizar/.test(pegado), 'y trae el cuadro de diferencias');
    ok(/<table/.test(pegado), 'y va con formato, no como texto plano: así pega bien en Outlook');
  }

  console.log('\n-- sin reporte cargado --');
  await pg.reload({ waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(500);
  ok(await pg.evaluate(() => document.querySelectorAll('#lista-correos .correo').length === 0),
     'al abrir, la bandeja está vacía y no revienta');

  await b.close();
  srv.close();

  console.log('\n' + pasan + ' comprobaciones pasan, ' + fallos + ' fallan');
  process.exit(fallos ? 1 : 0);
})().catch(e => { console.error('\nERROR: ' + (e && e.stack || e)); process.exit(1); });
