#!/usr/bin/env node
// ============================================================================
//  scripts/prueba-pagina-historico-clientes.js
//
//  Prueba de navegador de historico-clientes.html: sin red real, el
//  /api/hist-clientes se intercepta y contesta a propósito.
//
//  Lo que mira y ninguna prueba de lógica puede mirar: que la tabla arme sus
//  columnas por mes, que agrupar por año sume y no pierda, que cambiar de
//  concepto NO vuelva a pedir nada, que los días sin agregado se vean como
//  advertencia y no pasen piola, y que lo que se baja sea lo que se ve.
//
//  Uso: node scripts/prueba-pagina-historico-clientes.js
// ============================================================================
'use strict';

const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PUERTO = 8931;
let fallos = 0, pasan = 0;
const ok = (c, m) => { if (!c) { fallos++; console.log('  FALLA ' + m); } else { pasan++; console.log('  ok   ' + m); } };

const cli = (nombre, meses, grafias) => ({
  llave: nombre, cliente: nombre, grafias: grafias || [nombre],
  total: Object.keys(meses).reduce((a, k) => a + meses[k], 0), meses: meses
});

(async () => {
  const srv = http.createServer((req, res) => {
    const u = req.url.split('?')[0];
    const f = path.join(RAIZ, u === '/' ? 'historico-clientes.html' : u);
    if (f.startsWith(RAIZ) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      res.writeHead(200, { 'Content-Type': u.endsWith('.js') ? 'text/javascript' : 'text/html' });
      return res.end(fs.readFileSync(f));
    }
    res.writeHead(404); res.end('');
  }).listen(PUERTO);

  const b = await chromium.launch();
  const pg = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  pg.on('pageerror', e => { fallos++; console.log('  FALLA error de JS en la página: ' + e.message); });

  const pedidos = [];
  let CUERPO = {
    almacenamiento: true, desde: '2024-01-01', hasta: '2024-04-30',
    diasTotal: 121, diasLeidos: 121, faltantes: [],
    meses: ['2024-01', '2024-02', '2024-03', '2024-04'],
    lado: { transferencias: 'clienteOrigen', retiros: 'clienteOrigen', emisiones: 'clienteDestino' },
    conceptos: {
      transferencias: { total: 330, clientes: [
        cli('PERNORD RICARD CHILE', { '2024-01': 100, '2024-03': 90, '2024-04': 10 },
            ['PERNORD RICARD CHILE', 'PERNORD RICARD CHILE S A']),
        cli('CAMBIASO HNOS S A C', { '2024-02': 80, '2024-04': 50 })] },
      retiros: { total: 40, clientes: [cli('TAK S A', { '2024-02': 40 })] },
      emisiones: { total: 7, clientes: [cli('NUTRISCO CHILE S A', { '2024-01': 7 })] }
    }
  };
  let HTTP = 200;

  await pg.route('**/api/hist-clientes*', async (route) => {
    const url = new URL(route.request().url());
    pedidos.push({ desde: url.searchParams.get('desde'), hasta: url.searchParams.get('hasta') });
    if (HTTP !== 200) {
      return route.fulfill({ status: HTTP, contentType: 'application/json',
                             body: JSON.stringify({ error: 'el rango está al revés' }) });
    }
    await route.fulfill({ status: 200, contentType: 'application/json',
                          body: JSON.stringify(CUERPO) });
  });

  await pg.goto('http://127.0.0.1:' + PUERTO + '/historico-clientes.html',
                { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(400);

  console.log('\n-- al abrir --');
  ok(pedidos.length === 0, 'no pide nada solo: el histórico se pide cuando lo piden');
  ok((await pg.locator('#d1').inputValue()) === '2024-01-01',
     'el período viene puesto desde 2024: ' + await pg.locator('#d1').inputValue());
  const hoy = await pg.evaluate(() => window.__prueba.hoyLocal());
  ok((await pg.locator('#d2').inputValue()) === hoy, 'y hasta hoy: ' + hoy);
  ok(await pg.locator('#card-tabla').isHidden(), 'la tabla no se muestra vacía');

  console.log('\n-- cargar --');
  await pg.locator('#btn-cargar').click();
  await pg.waitForTimeout(400);
  ok(pedidos.length === 1, 'una sola llamada: ' + pedidos.length);
  ok(pedidos[0].desde === '2024-01-01' && pedidos[0].hasta === hoy,
     'con el período de la pantalla: ' + JSON.stringify(pedidos[0]));

  const cab = await pg.locator('#tb thead th').allInnerTexts();
  // Los encabezados van en mayúsculas por CSS (text-transform), así que se
  // comparan sin distinguir caja: si no, la prueba falla por el estilo.
  ok(/^cliente$/i.test(cab[0]) && /^total$/i.test(cab[1]),
     'cliente y total primero: ' + cab.slice(0, 2));
  ok(cab.slice(2).join(',') === '2024-01,2024-02,2024-03,2024-04',
     'una columna por mes: ' + cab.slice(2).join(','));

  const f0 = await pg.locator('#tb tbody tr').first().locator('td').allInnerTexts();
  ok(/PERNORD/.test(f0[0]), 'el cliente que más movió va primero: ' + f0[0].split('\n')[0]);
  ok(f0[1] === '200', 'con su total: ' + f0[1]);
  ok(f0[2] === '100' && f0[3] === '' && f0[4] === '90',
     'y el mes sin movimiento sale vacío, no cero: ' + JSON.stringify(f0.slice(2, 6)));

  // Juntar dos grafías y no decirlo haría dudar del total.
  ok(/incluye:/.test(f0[0]) && /S A/.test(f0[0]),
     'dice qué grafías se juntaron: ' + f0[0].replace(/\n/g, ' · '));

  const suma = await pg.locator('#tb tbody tr.suma td').allInnerTexts();
  ok(suma[1] === '330', 'la fila de totales suma los clientes: ' + suma[1]);

  console.log('\n-- las cifras --');
  ok((await pg.locator('#c-cli').innerText()) === '2', 'dos clientes');
  ok((await pg.locator('#c-pal').innerText()) === '330', '330 pallets');
  ok((await pg.locator('#c-mes').innerText()) === '4', 'cuatro meses');
  ok((await pg.locator('#c-falta').innerText()) === '0', 'sin días sin agregado');
  ok((await pg.locator('#av').getAttribute('class')).indexOf('ok') >= 0,
     'y el aviso sale en verde porque el período está completo');

  console.log('\n-- cambiar de concepto no vuelve a pedir --');
  await pg.locator('#concepto').selectOption('emisiones');
  await pg.waitForTimeout(200);
  ok(pedidos.length === 1, 'sigue siendo una sola llamada: ' + pedidos.length);
  ok((await pg.locator('#c-pal').innerText()) === '7', 'y las cifras cambian: ' +
     await pg.locator('#c-pal').innerText());
  ok(/NUTRISCO/.test(await pg.locator('#tb tbody tr').first().innerText()), 'y la tabla también');
  await pg.locator('#concepto').selectOption('transferencias');
  await pg.waitForTimeout(200);

  console.log('\n-- agrupar por año --');
  await pg.locator('#vista').selectOption('anio');
  await pg.waitForTimeout(200);
  const cabA = await pg.locator('#tb thead th').allInnerTexts();
  ok(cabA.slice(2).join(',') === '2024', 'una sola columna de año: ' + cabA.slice(2).join(','));
  const fA = await pg.locator('#tb tbody tr').first().locator('td').allInnerTexts();
  ok(fA[2] === '200', 'y el año suma los cuatro meses sin perder nada: ' + fA[2]);
  ok(fA[1] === fA[2], 'que para un solo año es igual al total');
  await pg.locator('#vista').selectOption('mes');
  await pg.waitForTimeout(200);

  console.log('\n-- filtrar por cliente --');
  await pg.locator('#q-cli').fill('cambiaso');
  await pg.waitForTimeout(200);
  ok((await pg.locator('#tb tbody tr:not(.suma)').count()) === 1, 'queda un cliente');
  ok(/CAMBIASO/.test(await pg.locator('#tb tbody tr').first().innerText()), 'el que se buscó');
  const sumaF = await pg.locator('#tb tbody tr.suma td').allInnerTexts();
  ok(sumaF[1] === '130', 'y el total de abajo es el del FILTRO, no el de todos: ' + sumaF[1]);
  // Buscar por una grafía que no es la que se muestra tiene que encontrarla.
  await pg.locator('#q-cli').fill('PERNORD RICARD CHILE S A');
  await pg.waitForTimeout(200);
  ok((await pg.locator('#tb tbody tr:not(.suma)').count()) === 1,
     'se encuentra por cualquiera de sus grafías');
  await pg.locator('#q-cli').fill('');
  await pg.waitForTimeout(200);

  console.log('\n-- lo que se baja es lo que se ve --');
  const texto = await pg.evaluate(() => window.__prueba.csv());
  const lineas = texto.trim().split('\r\n');
  ok(lineas[0] === 'cliente;total;2024-01;2024-02;2024-03;2024-04', 'el encabezado: ' + lineas[0]);
  ok(/^PERNORD RICARD CHILE;200;100;0;90;10$/.test(lineas[1]), 'y la fila: ' + lineas[1]);

  console.log('\n-- los días sin agregado NO pasan piola --');
  CUERPO = Object.assign({}, CUERPO, { diasLeidos: 118, faltantes: ['2024-02-03', '2024-02-04', '2024-03-10'] });
  await pg.locator('#btn-cargar').click();
  await pg.waitForTimeout(400);
  ok((await pg.locator('#c-falta').innerText()) === '3', 'la cifra los cuenta');
  ok((await pg.locator('#c-falta-caja').getAttribute('class')).indexOf('ojo') >= 0,
     'y se pinta como advertencia');
  const av = await pg.locator('#av').innerText();
  ok(/sale corto/.test(av), 'el aviso dice la consecuencia: ' + av.split('\n')[0]);
  ok(/2024-02-03/.test(av), 'y nombra los días');
  ok((await pg.locator('#av').getAttribute('class')).indexOf('ok') < 0,
     'y NO se pinta de verde, que diría que está todo bien');

  console.log('\n-- la "i" explica qué lado se cuenta --');
  ok(await pg.locator('#h-ley').isHidden(), 'arranca cerrada');
  await pg.locator('#h-ayuda').click();
  await pg.waitForTimeout(150);
  const ley = await pg.locator('#h-ley').innerText();
  ok(/DESPACHA/.test(ley) || /origen/i.test(ley), 'nombra el lado de transferencias');
  ok(/DESTINO/.test(ley), 'y que emisiones cuenta por destino, que es lo que más confunde');
  ['Transferencias', 'Retiros', 'Emisiones'].forEach(function (c) {
    ok(ley.indexOf(c) >= 0, 'explica ' + c);
  });
  ok(/no tenemos el agregado/.test(ley), 'y qué es un día sin agregado');

  console.log('\n-- un error del api se muestra tal cual --');
  HTTP = 400;
  await pg.locator('#btn-cargar').click();
  await pg.waitForTimeout(400);
  ok(/al revés/.test(await pg.locator('#av').innerText()),
     'el mensaje del api llega al usuario: ' + await pg.locator('#av').innerText());
  ok((await pg.locator('#av').getAttribute('class')).indexOf('err') >= 0, 'y como error');
  HTTP = 200;

  console.log('\n-- un período al revés ni siquiera pega al api --');
  const antes = pedidos.length;
  await pg.locator('#d1').fill('2026-01-01');
  await pg.locator('#d2').fill('2024-01-01');
  await pg.locator('#btn-cargar').click();
  await pg.waitForTimeout(250);
  ok(pedidos.length === antes, 'no se consultó nada');
  ok(/después de/.test(await pg.locator('#av').innerText()), 'y lo dice');

  await b.close(); srv.close();
  console.log('\n' + pasan + ' comprobaciones pasan, ' + fallos + ' fallan');
  process.exit(fallos ? 1 : 0);
})();
