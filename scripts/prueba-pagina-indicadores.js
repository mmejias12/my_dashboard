#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/prueba-pagina-indicadores.js
 *
 *  Levanta indicadores-2026.html en un servidor de prueba con los JSON reales
 *  del repo, la abre con Playwright y comprueba lo que la pagina promete: que
 *  las secciones se dibujen, que el rango filtre de verdad, que no aparezca
 *  ningun dato de personas y que el Excel se descargue Y SE ABRA.
 *
 *  SheetJS se carga desde cdnjs en produccion. Si existe node_modules/xlsx, la
 *  prueba lo sirve desde ahi para no depender de la red; si no, la peticion
 *  sale a cdnjs como en produccion.
 *
 *      npm i xlsx playwright --no-save
 *      node scripts/prueba-pagina-indicadores.js
 * ------------------------------------------------------------------------- */
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('playwright');
//  La raiz del sitio es el repo mismo: la pagina pide data/*.json tal como lo
//  hara desplegada.
const RAIZ = process.env.RAIZ_SITIO || path.join(__dirname, '..');
const TIPOS = { '.html':'text/html; charset=utf-8', '.json':'application/json; charset=utf-8' };
const srv = http.createServer((req, res) => {
  const p = path.join(RAIZ, decodeURIComponent(req.url.split('?')[0]));
  if (!p.startsWith(RAIZ) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
let ok = 0, mal = 0;
const es = (t, d, e) => { if (JSON.stringify(d) === JSON.stringify(e)) ok++; else { mal++; console.log('  FALLA  ' + t + '\n    dado ' + JSON.stringify(d) + '\n    esperado ' + JSON.stringify(e)); } };
const cierto = (t, v) => { if (v) ok++; else { mal++; console.log('  FALLA  ' + t); } };

(async () => {
  await new Promise(r => srv.listen(0, r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const nav = await chromium.launch();
  const pg = await nav.newPage();
  /*  Este entorno no alcanza cdnjs, asi que la misma version de SheetJS que
   *  carga la pagina en produccion se sirve desde node_modules. Asi la prueba
   *  de la descarga es real y no un "deberia funcionar". */
  const local = path.join(RAIZ, 'node_modules/xlsx/dist/xlsx.full.min.js');
  if (fs.existsSync(local)) {
    await pg.route('https://cdnjs.cloudflare.com/**', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: fs.readFileSync(local, 'utf8')
    }));
  }
  const errores = [];
  pg.on('pageerror', e => errores.push(String(e)));
  pg.on('console', m => { if (m.type() === 'error') errores.push(m.text()); });
  await pg.goto(base + '/indicadores-2026.html', { waitUntil: 'networkidle' });
  await pg.waitForSelector('section', { timeout: 15000 });

  console.log('LA PAGINA CARGA');
  es('sin errores de javascript', errores, []);
  cierto('la libreria de Excel quedo cargada', await pg.evaluate(() => typeof XLSX !== 'undefined'));
  const corte = await pg.textContent('#corte');
  cierto('muestra la fecha de corte', /Datos al 2026-12-15/.test(corte));
  cierto('no dice que falte una fuente', !/no se pudo leer/.test(corte));
  es('el rango parte en enero', await pg.inputValue('#desde'), '2026-01-01');
  es('y termina en el corte', await pg.inputValue('#hasta'), '2026-12-15');

  console.log('\nLAS SIETE SECCIONES');
  const secs = await pg.$$eval('section', ns => ns.map(n => n.querySelector('h2').textContent.trim()));
  es('estan todas', secs.length, 9);
  for (const t of ['Pool de pallets','Clientes y su stock','Retailers y su stock','Planta por bodega','Carga de camiones','Dotación y ausencias','ICC','tiempos en punto']) {
    cierto('aparece ' + t, secs.some(s => s.indexOf(t) >= 0));
  }
  cierto('el boton de Excel queda habilitado', !(await pg.isDisabled('#excel')));

  console.log('\nLOS NUMEROS DEL RANGO COMPLETO');
  const fila = async (sec, texto) => pg.$$eval(`section[data-sec="${sec}"] tbody tr`, (rs, t) => {
    const r = rs.find(x => x.cells[0] && x.cells[0].textContent.indexOf(t) >= 0);
    return r ? Array.from(r.cells).map(c => c.textContent.trim()) : null;
  }, texto);
  const pool = await pg.$$eval('section[data-sec="pool"] tfoot td', ts => ts.map(t => t.textContent.trim()));
  console.log('      pool (pie):', pool.join(' | '));
  cierto('el pool trae total', pool.length === 6 && pool[0] === 'TOTAL POOL');
  const pf = await fila('clientes', 'PRODUCTOS FERNANDEZ');
  console.log('      Productos Fernandez:', pf && pf.join(' | '));
  cierto('el cierre de PF es el nivel publicado', pf && pf[2].replace(/\./g,'') === '26854');
  const arcor = await fila('clientes', 'DOS EN UNO');
  console.log('      Dos en Uno:', arcor && arcor.join(' | '));
  cierto('Dos en Uno muestra 2.560, el mismo numero del tablero', arcor && arcor[2].replace(/\./g,'') === '2560');
  const cam = await fila('camiones', 'CCRC36');
  console.log('      CCRC36:', cam && cam.join(' | '));
  cierto('CCRC36 suma sus 253.113 pallets del anio', cam && cam[4].replace(/\./g,'') === '253113');
  const icc = await fila('icc', '21114511110');
  console.log('      21114511110:', icc && icc.join(' | '));
  cierto('el articulo en M3 trae su familia aparte', icc && icc[2] === 'Tablas (en M3)');
  cierto('y su gasto', icc && Number(icc[4].replace(/\./g,'')) > 300000000);

  console.log('\nEL TOTAL DEL ICC SON SOLO COMPONENTES');
  /*  El defecto que hubo: la vista sumaba los 180 codigos y daba 2.747.820.438,
   *  cuando el consumo de componentes son 2.502.242.331. La diferencia es el
   *  pallet terminado, la mano de obra y los servicios internos. */
  const pieIcc = await pg.$$eval('section[data-sec="icc"] tfoot td', ts => ts.map(t => t.textContent.trim()));
  console.log('      pie del ICC:', pieIcc.join(' | '));
  es('el pie dice que son componentes', pieIcc[0], 'TOTAL COMPONENTES');
  es('y suma 2.502.242.331', pieIcc[4].replace(/\./g,''), '2502242331');
  const pieOtros = await pg.$$eval('section[data-sec="icc-otros"] tfoot td', ts => ts.map(t => t.textContent.trim()));
  console.log('      pie de lo que no es consumo:', pieOtros.join(' | '));
  es('lo que no es consumo suma 245.578.107', pieOtros[4].replace(/\./g,''), '245578107');
  /*  Y el pallet terminado NO puede estar en la tabla de componentes. */
  cierto('el pallet terminado no esta entre los componentes',
    !(await fila('icc', '11111111110')) || (await fila('icc', '11111111110'))[0] !== '11111111110');
  cierto('pero si en la tabla de abajo', !!(await fila('icc-otros', '11111111110')));
  cierto('y la mano de obra tambien', !!(await fila('icc-otros', 'MOD-REP-PAL-ROJ')));
  /*  Los semielaborados SI son consumo: son piezas a medio armar. */
  cierto('el semielaborado queda como componente', !!(await fila('icc', '11111111110-1')));

  console.log('\nEL RANGO FILTRA DE VERDAD');
  await pg.fill('#desde', '2026-11-01'); await pg.fill('#hasta', '2026-11-30');
  await pg.click('#aplicar'); await pg.waitForTimeout(400);
  const cam2 = await fila('camiones', 'CCRC36');
  console.log('      CCRC36 en noviembre:', cam2 && cam2.join(' | '));
  cierto('camiones cae al mes de noviembre', cam2 && cam2[4].replace(/\./g,'') === '27915');
  const arcor2 = await fila('clientes', 'DOS EN UNO');
  console.log('      Dos en Uno en noviembre:', arcor2 && arcor2.join(' | '));
  cierto('el cierre de noviembre es el del cierre mensual', arcor2 && arcor2[2].replace(/\./g,'') === '2817');
  const rr = await pg.$$eval('section[data-sec="rrhh"] tbody tr', rs => rs.map(r => r.cells[0].textContent.trim()));
  es('dotacion solo trae noviembre', rr, ['2026-11']);

  console.log('\nNO HAY DATOS DE PERSONAS EN LA PAGINA');
  const txt = await pg.textContent('body');
  cierto('ningun RUT con forma chilena', !/\b\d{7,8}-[\dkK]\b/.test(txt));
  cierto('la vista de dotacion dice que es agregada', /no lleva nombres ni RUT/.test(txt));

  console.log('\nRANGO INVALIDO');
  await pg.fill('#desde', '2026-12-01'); await pg.fill('#hasta', '2026-01-01');
  await pg.click('#aplicar'); await pg.waitForTimeout(200);
  cierto('avisa en vez de dibujar cualquier cosa', /anterior al hasta/.test(await pg.textContent('#estado')));

  console.log('\nLA DESCARGA');
  await pg.fill('#desde', '2026-01-01'); await pg.fill('#hasta', '2026-12-15');
  await pg.click('#aplicar'); await pg.waitForTimeout(400);
  const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), pg.click('#excel')]);
  const destino = path.join(os.tmpdir(), 'indicadores-prueba.xlsx');
  await dl.saveAs(destino);
  cierto('el archivo se llama con el rango', /REDTEC-indicadores-2026-01-01_a_2026-12-15\.xlsx/.test(dl.suggestedFilename()));
  cierto('y pesa algo', fs.statSync(destino).size > 5000);
  console.log('      archivo: ' + dl.suggestedFilename() + '  ' + fs.statSync(destino).size + ' bytes');
  /*  Y se abre: las hojas que trae y que la de Lectura diga el rango. */
  const XLSX = require('xlsx');
  const wb = XLSX.readFile(destino);
  console.log('      hojas: ' + wb.SheetNames.join(' | '));
  cierto('trae la hoja de Lectura', wb.SheetNames[0] === 'Lectura');
  es('y una hoja por seccion dibujada', wb.SheetNames.length, 9);
  const lec = XLSX.utils.sheet_to_json(wb.Sheets.Lectura, { header: 1 });
  cierto('la Lectura dice el rango', lec.some(r => String(r[1]||'').indexOf('2026-01-01 a 2026-12-15') >= 0));
  cierto('y advierte que el stock es un nivel', lec.some(r => /nunca una suma/.test(String(r[0]||''))));
  const hojaCli = wb.SheetNames.find(n => /Clientes/.test(n));
  const cli = XLSX.utils.sheet_to_json(wb.Sheets[hojaCli], { header: 1 });
  cierto('la hoja de clientes trae encabezado', cli[0][0] === 'Socio');
  cierto('y los numeros van como numero, no como texto',
    cli.slice(1, -1).every(r => typeof r[2] === 'number'));
  const hojaRr = wb.SheetNames.find(n => /Dotaci/.test(n));
  const rrh = XLSX.utils.sheet_to_json(wb.Sheets[hojaRr], { header: 1 });
  cierto('el Excel de dotacion tampoco trae RUT',
    !/\b\d{7,8}-[\dkK]\b/.test(JSON.stringify(rrh)));

  await nav.close(); srv.close();
  console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
  process.exit(mal ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
