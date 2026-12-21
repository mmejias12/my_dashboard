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
    lado: { transferencias: 'clienteOrigen', retiros: 'clienteOrigen',
            emisiones: 'clienteDestino', devoluciones: 'clienteOrigen' },
    conceptos: {
      transferencias: { total: 330, clientes: [
        cli('PERNORD RICARD CHILE', { '2024-01': 100, '2024-03': 90, '2024-04': 10 },
            ['PERNORD RICARD CHILE', 'PERNORD RICARD CHILE S A']),
        cli('CAMBIASO HNOS S A C', { '2024-02': 80, '2024-04': 50 })] },
      // CAMBIASO está en transferencias Y en retiros a propósito: es el caso
      // que obliga a juntar la fila por llave y a mostrar el desglose.
      retiros: { total: 65, clientes: [
        cli('TAK S A', { '2024-02': 40 }),
        cli('CAMBIASO HNOS S A C', { '2024-02': 25 })] },
      emisiones: { total: 7, clientes: [cli('NUTRISCO CHILE S A', { '2024-01': 7 })] },
      devoluciones: { total: 12, clientes: [cli('CAROZZI', { '2024-03': 12 })] }
    }
  };
  let HTTP = 200;

  const pedidosDet = [];
  let DETALLE = {
    almacenamiento: true, desde: '2024-01-01', hasta: '2024-04-30',
    concepto: 'transferencias', modo: 'grafias',
    diasTotal: 121, diasLeidos: 121, faltantes: [],
    total: 3, recortado: false,
    frescura: { masViejo: '2026-10-05T03:00:00Z' },
    // LAS TRES MAGNITUDES DE CADA CUBO SON DISTINTAS ENTRE SI, a proposito.
    // El fixture anterior tenia el cubo confirmada con pendientes: 0, que es
    // el UNICO valor con el que la version con cascada
    // (`pendientes || confirmados || despachados`) y la correcta dan lo mismo:
    // por eso el defecto convivio con 120 comprobaciones en verde. Y los
    // pendientes van NEGATIVOS porque asi llegan de Redlink cuando se confirma
    // mas de lo que quedaba; era el signo que aparecia bajo "pallets anulado".
    resumen: {
      pendiente: { operaciones: 1, despachados: 30, confirmados: 0, pendientes: 30 },
      confirmada: { operaciones: 2, despachados: 50, confirmados: 48, pendientes: -7 },
      anulada: { operaciones: 0, despachados: 0, confirmados: 0, pendientes: 0 },
      reversada: { operaciones: 3, despachados: 61, confirmados: 0, pendientes: -19 }
    },
    filas: [
      { folio: 4150412, cita: '42790100', etapa: 'Pendiente de Confirmación',
        estado: 'pendiente', concepto: 'transferencias', solicitada: 30,
        despachada: 30, confirmada: 0, pendiente: 30,
        fechaRequerida: '2024-03-05', fechaConfirmacion: '', bodegaDestino: 'ZWM6009' },
      { folio: 4150400, cita: '42790083', etapa: 'Transferencia Confirmada',
        estado: 'confirmada', concepto: 'transferencias', solicitada: 30,
        despachada: 30, confirmada: 30, pendiente: 0,
        fechaRequerida: '2024-03-04', fechaConfirmacion: '2024-03-06T10:00:00Z',
        bodegaDestino: 'ZWM6020' },
      { folio: 4150390, cita: '42790066', etapa: 'Retiro Confirmado',
        estado: 'confirmada', concepto: 'retiros', solicitada: 20,
        despachada: 20, confirmada: 20, pendiente: 0,
        fechaRequerida: '2024-03-01', fechaConfirmacion: '2024-03-02T10:00:00Z',
        bodegaDestino: 'ZWM6011' }
    ]
  };
  await pg.route('**/api/detalle-cliente*', async (route) => {
    const url = new URL(route.request().url());
    pedidosDet.push({ grafias: url.searchParams.get('grafias'),
                      concepto: url.searchParams.get('concepto'),
                      conceptos: url.searchParams.get('conceptos'),
                      tope: url.searchParams.get('tope'),
                      desde: url.searchParams.get('desde'),
                      hasta: url.searchParams.get('hasta') });
    await route.fulfill({ status: 200, contentType: 'application/json',
                          body: JSON.stringify(DETALLE) });
  });

  await pg.route('**/api/hist-clientes*', async (route) => {
    const url = new URL(route.request().url());
    pedidos.push({ desde: url.searchParams.get('desde'), hasta: url.searchParams.get('hasta') });
    if (HTTP !== 200) {
      return route.fulfill({ status: HTTP, contentType: 'application/json',
                             body: JSON.stringify({ error: 'el rango está al revés' }) });
    }
    // El api ECHA el período que uso, y la pantalla se guía por esa respuesta
    // y no por los inputs: el doble tiene que comportarse igual o la descarga
    // trocearía sobre un rango que no es el que se pidió.
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify(Object.assign({}, CUERPO, {
        desde: url.searchParams.get('desde') || CUERPO.desde,
        hasta: url.searchParams.get('hasta') || CUERPO.hasta
      })) });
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

  console.log('\n-- el selector de período --');
  // Los atajos se calculan contra el HOY LOCAL: con toISOString(), en Chile
  // desde las 21:00 "este mes" se habría corrido al siguiente.
  const rangos = await pg.evaluate(() => {
    const p = window.__prueba;
    const h = '2026-12-13';
    const o = {};
    p.ATAJOS.forEach(a => { o[a[0]] = p.rangoDe(a[0], h); });
    return { o: o, corta: p.fechaCorta('2026-01-01'),
             cual: p.atajoActual('2026-12-01', '2026-12-13', h) };
  });
  ok(rangos.o['este-mes'].desde === '2026-12-01' && rangos.o['este-mes'].hasta === '2026-12-13',
     'este mes: ' + JSON.stringify(rangos.o['este-mes']));
  ok(rangos.o['mes-pasado'].desde === '2026-11-01' && rangos.o['mes-pasado'].hasta === '2026-11-30',
     'mes pasado cierra en su último día: ' + JSON.stringify(rangos.o['mes-pasado']));
  // 90 días CONTANDO hoy: 13-dic menos 89 es 15-sep, y del 15-sep al 13-dic
  // hay exactamente 90 días. Con -90 serían 91 y el rótulo mentiría.
  ok(rangos.o['90-dias'].desde === '2026-09-15', '90 días: ' + rangos.o['90-dias'].desde);
  ok(rangos.o['este-anio'].desde === '2026-01-01', 'este año: ' + rangos.o['este-anio'].desde);
  ok(rangos.o['12-meses'].desde === '2025-12-14', '12 meses: ' + rangos.o['12-meses'].desde);
  ok(rangos.o['todo'].desde === '2024-01-01', 'todo el histórico parte en 2024: ' +
     rangos.o['todo'].desde);
  ok(rangos.corta === '1 ene 2026', 'la fecha se escribe corta: ' + rangos.corta);
  ok(rangos.cual === 'este-mes', 'y reconoce qué atajo describe el rango puesto: ' + rangos.cual);

  ok(await pg.locator('#pan-rango').isHidden(), 'el panel arranca cerrado');
  ok(/2024/.test(await pg.locator('#rango-txt').innerText()),
     'el botón muestra el período: ' + await pg.locator('#rango-txt').innerText());
  await pg.locator('#btn-rango').click();
  await pg.waitForTimeout(150);
  ok(await pg.locator('#pan-rango').isVisible(), 'y se abre al hacer clic');
  ok((await pg.locator('#atajos button').count()) === 6, 'con los seis atajos');

  console.log('\n-- un atajo carga solo --');
  const antesAt = pedidos.length;
  await pg.locator('#atajos button', { hasText: 'Este año' }).click();
  await pg.waitForTimeout(400);
  ok(pedidos.length === antesAt + 1, 'elegir un atajo pide los datos sin apretar nada más');
  ok(pedidos[pedidos.length - 1].desde === hoy.slice(0, 4) + '-01-01',
     'con el rango del atajo: ' + JSON.stringify(pedidos[pedidos.length - 1]));
  ok(await pg.locator('#pan-rango').isHidden(), 'y el panel se cierra');
  await pg.locator('#btn-rango').click();
  await pg.waitForTimeout(150);
  const act = await pg.locator('#atajos button.act').innerText();
  ok(/Este año/.test(act), 'el atajo elegido queda marcado: ' + act);
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(150);
  ok(await pg.locator('#pan-rango').isHidden(), 'Esc cierra el panel');

  // Se vuelve al histórico completo para el resto de las comprobaciones.
  await pg.locator('#btn-rango').click();
  await pg.waitForTimeout(150);
  await pg.locator('#atajos button', { hasText: 'Todo el histórico' }).click();
  await pg.waitForTimeout(400);

  console.log('\n-- cargar --');
  const antesCargar = pedidos.length;
  await pg.locator('#btn-cargar').click();
  await pg.waitForTimeout(400);
  ok(pedidos.length === antesCargar + 1, 'el botón Cargar pide una vez');
  const ult = pedidos[pedidos.length - 1];
  ok(ult.desde === '2024-01-01' && ult.hasta === hoy,
     'con el período de la pantalla: ' + JSON.stringify(ult));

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

  /* Desde el 18-dic-2026 los conceptos son checkbox y se pueden sumar. */
  const marcar = async (conceptos) => {
    const cajas = pg.locator('#conceptos input[type=checkbox]');
    const n = await cajas.count();
    for (let i = 0; i < n; i++) {
      const c = cajas.nth(i);
      const v = await c.getAttribute('value');
      const puesto = await c.isChecked();
      if (conceptos.indexOf(v) >= 0 ? !puesto : puesto) await c.click();
    }
    await pg.waitForTimeout(220);
  };

  console.log('\n-- cambiar de concepto no vuelve a pedir --');
  const antesConcepto = pedidos.length;
  await marcar(['emisiones']);
  ok(pedidos.length === antesConcepto, 'no hay llamada nueva: ' + pedidos.length);
  ok((await pg.locator('#c-pal').innerText()) === '7', 'y las cifras cambian: ' +
     await pg.locator('#c-pal').innerText());
  ok(/NUTRISCO/.test(await pg.locator('#tb tbody tr').first().innerText()), 'y la tabla también');
  await marcar(['transferencias']);

  /* ── LO QUE PIDIÓ LOGÍSTICA: ver varios conceptos juntos ──────────────── */
  console.log('\n-- varios conceptos juntos --');
  const antesJuntos = pedidos.length;
  await marcar(['transferencias', 'retiros']);
  ok(pedidos.length === antesJuntos, 'marcar otro concepto tampoco vuelve a pedir');
  // transferencias 330 + retiros 40 = 370
  ok((await pg.locator('#c-pal').innerText()) === '395',
     'la cifra es la SUMA de los dos: ' + await pg.locator('#c-pal').innerText());
  ok(/Transferencias \+ Retiros/.test(await pg.locator('#t-tabla').innerText()),
     'el título dice cuáles: ' + await pg.locator('#t-tabla').innerText());
  // TAK sólo tiene retiros: aparece recién ahora.
  const nombresJuntos = await pg.locator('#tb tbody tr:not(.suma)').allInnerTexts();
  ok(nombresJuntos.some(x => /TAK/.test(x)), 'entra el cliente que sólo tenía retiros');
  ok((await pg.locator('#tb tbody tr.suma td').allInnerTexts())[1] === '395',
     'y el pie de la tabla cuadra con las cifras de arriba');
  // CAMBIASO: 130 de transferencias + 25 de retiros
  const camb = (await pg.locator('#tb tbody tr:not(.suma)').allInnerTexts())
    .filter(x => /CAMBIASO/.test(x))[0] || '';
  ok(/155/.test(camb), 'el cliente que está en los dos se junta en UNA fila: ' +
     camb.replace(/\n/g, ' | '));

  console.log('\n-- el desglose de la celda --');
  // CAMBIASO movió en transferencias y en retiros: su celda total se puede auditar.
  const celdaDesg = pg.locator('#tb tbody tr:not(.suma) td.desg').first();
  ok((await pg.locator('#tb tbody td.desg').count()) > 0, 'las celdas sumadas quedan marcadas');
  await celdaDesg.hover();
  await pg.waitForTimeout(250);
  const tip = await pg.locator('#tip').innerText();
  ok(/Transferencias/.test(tip) && /Retiros/.test(tip),
     'el tooltip nombra los dos conceptos: ' + tip.replace(/\n/g, ' | '));
  ok(/Suma/.test(tip), 'y muestra la suma');

  console.log('\n-- el aviso de lados mezclados --');
  ok(await pg.locator('#t-nota').isHidden(),
     'transferencias + retiros NO mezcla lados: no hay aviso');
  await marcar(['transferencias', 'emisiones']);
  ok(await pg.locator('#t-nota').isVisible(), 'con emisiones adentro SÍ se avisa');
  ok(/DESTINO/.test(await pg.locator('#t-nota').innerText()), 'y explica por qué');

  console.log('\n-- el botón Todos --');
  await pg.locator('#chk-todos').click();
  await pg.waitForTimeout(220);
  ok((await pg.locator('#conceptos input:checked').count()) === 4, 'marca los cuatro');
  ok(/los 4 conceptos/.test(await pg.locator('#t-tabla').innerText()),
     'y el título no los enumera: ' + await pg.locator('#t-tabla').innerText());
  ok((await pg.locator('#chk-todos').innerText()) === 'Ninguno', 'el botón pasa a Ninguno');
  await pg.locator('#chk-todos').click();
  await pg.waitForTimeout(220);
  ok((await pg.locator('#conceptos input:checked').count()) === 0, 'y los desmarca todos');
  ok(/No hay ningún concepto marcado/.test(await pg.locator('#tb').innerText()),
     'sin nada marcado la tabla lo dice en vez de quedar en blanco');
  await marcar(['transferencias']);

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

  // Con varios conceptos el Excel lleva el desglose: quien baja el archivo
  // para revisar una cifra necesita lo mismo que muestra el tooltip.
  await marcar(['transferencias', 'retiros']);
  const texto2 = await pg.evaluate(() => window.__prueba.csv());
  const l2 = texto2.trim().split('\r\n');
  ok(l2[0] === 'cliente;total;Transferencias;Retiros;2024-01;2024-02;2024-03;2024-04',
     'el encabezado trae una columna por concepto: ' + l2[0]);
  const fc = l2.filter(x => /^CAMBIASO/.test(x))[0] || '';
  ok(/^CAMBIASO HNOS S A C;155;130;25;/.test(fc), 'y la fila el total y cada aporte: ' + fc);

  console.log('\n-- devoluciones, el concepto nuevo --');
  await marcar(['devoluciones']);
  ok((await pg.locator('#c-pal').innerText()) === '12', 'tiene sus propias cifras');
  ok(/CAROZZI/.test(await pg.locator('#tb tbody tr').first().innerText()), 'y su propia tabla');
  ok(/Devoluciones/.test(await pg.locator('#t-tabla').innerText()), 'con su rótulo');
  await marcar(['transferencias']);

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

  console.log('\n-- el detalle de un cliente, documento por documento --');
  // Es lo que Isabel se lleva a la reunión: qué documentos tiene el cliente y
  // cuánto le queda pendiente.
  await pg.locator('#btn-cargar').click();
  await pg.waitForTimeout(400);
  ok(await pg.locator('#modal').isHidden(), 'el diálogo arranca cerrado');
  await pg.locator('#tb tbody tr').first().click();
  await pg.waitForTimeout(400);
  ok(await pg.locator('#modal').isVisible(), 'se abre al hacer clic en la fila del cliente');
  ok(pedidosDet.length === 1, 'y pide el detalle una vez');
  // LO QUE HACE QUE EL DETALLE CUADRE CON EL TOTAL: se piden las grafías
  // exactas de la fila, no el nombre que se ve.
  ok(pedidosDet[0].grafias === 'PERNORD RICARD CHILE|PERNORD RICARD CHILE S A',
     'con las grafías exactas de la fila: ' + pedidosDet[0].grafias);
  ok(pedidosDet[0].desde === '2024-01-01' && pedidosDet[0].concepto === 'transferencias',
     'y con el período y el concepto de la pantalla: ' + JSON.stringify(pedidosDet[0]));

  ok(/PERNORD/.test(await pg.locator('#m-t').innerText()), 'el título es el cliente');
  const msub = await pg.locator('#m-sub').innerText();
  ok(/3 documento/.test(msub), 'con cuántos documentos: ' + msub);

  // LA FRESCURA. El cold es una foto: sin esta línea alguien reporta esto como
  // el dato vivo.
  const fresco = await pg.locator('#m-fresco').innerText();
  ok(/2026-10-05/.test(fresco), 'dice de cuándo es el estado: ' + fresco.slice(0, 60));
  ok(/45 días/.test(fresco), 'y explica qué se refresca solo');

  const cubos = await pg.locator('#m-cubos .cubo').allInnerTexts();
  ok(cubos.length === 3, 'los cubos vacíos no se muestran: ' + cubos.length);
  ok(/30/.test(cubos[0]) && /pendiente/.test(cubos[0]), 'el pendiente va primero: ' +
     cubos[0].replace(/\n/g, ' '));
  ok((await pg.locator('#m-cubos .cubo.pendiente').count()) === 1,
     'y se pinta distinto, porque es lo que hay que gestionar');

  // CADA CUBO IMPRIME LA MAGNITUD QUE SU ROTULO DICE. Lo que se mira no es
  // sólo que el número esté: es que NO estén los otros dos del mismo grupo.
  const uno = (t) => cubos.find(c => new RegExp(t).test(c)) || '';
  const cConf = uno('confirmado');
  ok(/\b48\b/.test(cConf), 'el cubo confirmado muestra los confirmados: ' +
     cConf.replace(/\n/g, ' '));
  ok(!/\b50\b/.test(cConf) && !/7/.test(cConf.split('\n')[0]),
     'y no los despachados ni el pendiente de ese grupo: ' + cConf.replace(/\n/g, ' '));
  ok(/pallets confirmados/.test(cConf), 'con el rótulo que corresponde: ' +
     cConf.replace(/\n/g, ' '));

  const cRev = uno('reversado');
  ok(/\b61\b/.test(cRev) && /pallets despachados/.test(cRev),
     'el reversado se mide por lo despachado, porque al reversar la confirmada ' +
     'queda en cero: ' + cRev.replace(/\n/g, ' '));

  // EL SIGNO. Con este fixture ningún cubo puede mostrar un número negativo:
  // los pendientes negativos existen y son correctos en su propio cubo, pero
  // no pueden filtrarse a "pallets confirmados" ni a "pallets despachados".
  ok(!cubos.some(c => /-\s*\d/.test(c.split('\n')[0])),
     'ningún cubo imprime una cifra negativa: ' + JSON.stringify(cubos));

  // El conteo de documentos va junto al estado, que es lo que identifica al cubo.
  ok(/3 documento\(s\)/.test(cRev) && /reversado/.test(cRev),
     'y cada cubo dice cuántos documentos y de qué estado: ' + cRev.replace(/\n/g, ' '));

  const fil = await pg.locator('#m-tb tbody tr').count();
  ok(fil === 3, 'la tabla trae los tres documentos: ' + fil);
  const f1 = await pg.locator('#m-tb tbody tr').first().innerText();
  // La etiqueta va en mayúsculas por CSS (text-transform): se compara sin caja.
  ok(/4150412/.test(f1) && /pendiente/i.test(f1), 'con su folio y su estado: ' +
     f1.replace(/\t/g, ' | '));
  const cabDet = await pg.locator('#m-tb thead th').allInnerTexts();
  ok(cabDet.some(t => /pendiente/i.test(t)), 'y hay columna de pendiente: ' +
     JSON.stringify(cabDet));

  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(150);
  ok(await pg.locator('#modal').isHidden(), 'Esc lo cierra');

  console.log('\n-- el diálogo con varios conceptos marcados --');
  // El detalle se pide por UN concepto: el endpoint resuelve el lado del
  // cliente según cuál sea, y mezclarlos daría una lista incoherente.
  ok(await pg.locator('#m-conc').isHidden() ||
     (await pg.locator('#m-conc button').count()) === 0,
     'con un solo concepto no hay switch');
  await marcar(['transferencias', 'retiros']);
  const antesDet = pedidosDet.length;
  const filaCamb = pg.locator('#tb tbody tr:not(.suma)').filter({ hasText: 'CAMBIASO' }).first();
  await filaCamb.click();
  await pg.waitForTimeout(400);
  ok(await pg.locator('#m-conc').isVisible(), 'con dos marcados aparece el switch');
  ok((await pg.locator('#m-conc button').count()) === 2, 'con un botón por concepto');
  // CAMBIASO movió 130 en transferencias y 25 en retiros: abre por el mayor.
  ok(pedidosDet[pedidosDet.length - 1].concepto === 'transferencias',
     'y abre el concepto donde más movió: ' + pedidosDet[pedidosDet.length - 1].concepto);
  ok(/130/.test(await pg.locator('#m-conc').innerText()) &&
     /25/.test(await pg.locator('#m-conc').innerText()),
     'los botones dicen cuánto movió en cada uno');
  await pg.locator('#m-conc button').nth(1).click();
  await pg.waitForTimeout(400);
  ok(pedidosDet[pedidosDet.length - 1].concepto === 'retiros',
     'cambiar de botón vuelve a pedir ese concepto: ' + pedidosDet[pedidosDet.length - 1].concepto);
  ok(pedidosDet.length === antesDet + 2, 'una consulta por concepto mirado, no más');
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(200);

  /* ── BAJAR EL DETALLE COMPLETO (18-dic-2026) ──────────────────────────
     El archivo se abre en Excel para analizar, así que no puede salir con un
     solo concepto ni cortado por el tope de la tabla, y el período no puede
     obligar a bajar tres archivos y pegarlos. */
  console.log('\n-- bajar el detalle completo --');
  // Un período largo, para que haya que trocear: 2024-01-01 → 2026-12-18.
  await pg.locator('#btn-rango').click();
  await pg.waitForTimeout(200);
  await pg.locator('#d1').fill('2024-01-01');
  await pg.locator('#d2').fill('2026-12-18');
  await pg.locator('#btn-aplicar').click();
  await pg.waitForTimeout(500);
  await marcar(['transferencias', 'retiros']);
  await pg.locator('#tb tbody tr:not(.suma)').filter({ hasText: 'CAMBIASO' }).first().click();
  await pg.waitForTimeout(400);

  pedidosDet.length = 0;
  const [bajada] = await Promise.all([
    pg.waitForEvent('download'),
    pg.locator('#m-csv').click()
  ]);
  await pg.waitForTimeout(300);

  ok(pedidosDet.length === 3, 'un período de 1.083 días se pide en 3 tramos: ' + pedidosDet.length);
  ok(pedidosDet.every(x => x.conceptos === 'transferencias,retiros'),
     'y cada tramo pide LOS DOS conceptos en una sola llamada');
  ok(pedidosDet.every(x => x.tope === '60000'),
     'con el tope levantado, para no bajar un Excel cortado');
  // Los tramos tienen que cubrir el período sin huecos ni solapes.
  const ord = pedidosDet.slice().sort((a, b) => a.desde.localeCompare(b.desde));
  ok(ord[0].desde === '2024-01-01' && ord[2].hasta === '2026-12-18',
     'los tramos cubren el período completo: ' + ord[0].desde + ' → ' + ord[2].hasta);
  ok(ord[0].hasta < ord[1].desde && ord[1].hasta < ord[2].desde,
     'sin solaparse, o el archivo traería documentos repetidos');

  const chorro = await bajada.createReadStream();
  let texto3 = '';
  for await (const t of chorro) texto3 += t.toString('utf8');
  const l3 = texto3.replace(/^\ufeff/, '').trim().split('\r\n');
  ok(l3[0] === 'cliente;concepto;requerida;pedido;cita;estado;etapa;solicitado;despachado;' +
               'confirmado;pendiente;despachado_el;confirmado_el;bodega_origen;bodega_destino;documento',
     'el encabezado trae cliente y concepto: ' + l3[0]);
  ok(l3.length === 10, 'nueve documentos: los 3 del fixture por los 3 tramos: ' + (l3.length - 1));
  ok(l3.some(x => /;retiros;/.test(x)) && l3.some(x => /;transferencias;/.test(x)),
     'y vienen los dos conceptos en el mismo archivo');
  ok(l3.slice(1).every(x => /^CAMBIASO HNOS S A C;/.test(x)), 'todas del cliente que se abrió');
  ok(/\.csv$/.test(bajada.suggestedFilename()) && /CAMBIASO/.test(bajada.suggestedFilename()),
     'el archivo se llama por el cliente: ' + bajada.suggestedFilename());

  // UN ARCHIVO RECORTADO EN SILENCIO ES PEOR QUE NO BAJARLO.
  DETALLE = Object.assign({}, DETALLE, { recortado: true });
  const [b2] = await Promise.all([
    pg.waitForEvent('download'),
    pg.locator('#m-csv').click()
  ]);
  await pg.waitForTimeout(400);
  ok(/RECORTADO/.test(await pg.locator('#m-av').innerText()),
     'si alguna parte vino cortada, el aviso lo dice');
  ok((await pg.locator('#m-av').getAttribute('class')).indexOf('err') >= 0, 'y en rojo');
  DETALLE = Object.assign({}, DETALLE, { recortado: false });
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(200);
  await marcar(['transferencias']);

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
  // Las fechas a mano viven dentro del panel: hay que abrirlo.
  await pg.locator('#btn-rango').click();
  await pg.waitForTimeout(200);
  await pg.locator('#d1').fill('2026-01-01');
  await pg.locator('#d2').fill('2024-01-01');
  await pg.locator('#btn-aplicar').click();
  await pg.waitForTimeout(250);
  ok(pedidos.length === antes, 'no se consultó nada');
  ok(/después de/.test(await pg.locator('#av').innerText()), 'y lo dice');

  await b.close(); srv.close();
  console.log('\n' + pasan + ' comprobaciones pasan, ' + fallos + ' fallan');
  process.exit(fallos ? 1 : 0);
})();
