#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/prueba-pagina-pallet-verde.js
 *
 *  Abre pallet-verde.html con un /api/pallet-verde-store de mentira y comprueba
 *  lo que la suite del motor NO puede: que el boton "Importar respaldo" lea el
 *  archivo, pregunte antes de pisar, mande el libro al servidor y lo deje en
 *  pantalla. El motor esta probado aparte; aca se prueba el cableado.
 *
 *      npm i playwright --no-save
 *      node scripts/prueba-pagina-pallet-verde.js
 * ------------------------------------------------------------------------- */
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('playwright');

const RAIZ = process.env.RAIZ_SITIO || path.join(__dirname, '..');
const TIPO = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
               '.json': 'application/json; charset=utf-8' };

/*  El servidor de mentira guarda el libro en memoria y anota cada POST, para
 *  poder revisar DESPUES que se mando exactamente lo que se importo. */
let guardado = { sheets: [], active: null, seqH: 1 };
let posts = [];
let puedeEscribir = true;

const srv = http.createServer((rq, rs) => {
  const url = rq.url.split('?')[0];
  if (url === '/api/pallet-verde-store') {
    if (rq.method === 'GET') {
      rs.writeHead(200, { 'Content-Type': TIPO['.json'] });
      return rs.end(JSON.stringify({ ok: true, libro: guardado, puedeEscribir: puedeEscribir }));
    }
    if (rq.method === 'POST') {
      let c = '';
      rq.on('data', d => c += d);
      return rq.on('end', () => {
        const p = JSON.parse(c || '{}');
        posts.push(p);
        if (p.libro) guardado = p.libro;
        rs.writeHead(200, { 'Content-Type': TIPO['.json'] });
        rs.end(JSON.stringify({ ok: true, hojas: (guardado.sheets || []).length }));
      });
    }
  }
  const f = path.join(RAIZ, decodeURIComponent(url));
  if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    rs.writeHead(404); return rs.end('no');
  }
  rs.writeHead(200, { 'Content-Type': TIPO[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(rs);
});

/*  Elegir un archivo como lo hace el boton: primero limpia el input. Un input
 *  de archivo no dispara `change` si se le pone el MISMO archivo que ya tenia,
 *  asi que sin limpiar, reintentar con el mismo respaldo no haria nada. De ahi
 *  el `value = ''` en el onclick de #bImportar. */
async function elegir(pg, archivo) {
  await pg.evaluate(() => { document.getElementById('fImportar').value = ''; });
  await pg.setInputFiles('#fImportar', archivo);
}

let ok = 0, mal = 0;
const es = (t, d, e) => { if (JSON.stringify(d) === JSON.stringify(e)) ok++;
  else { mal++; console.log('  FALLA ' + t + '\n   dado ' + JSON.stringify(d) + '\n   esp  ' + JSON.stringify(e)); } };
const ci = (t, v) => { if (v) ok++; else { mal++; console.log('  FALLA ' + t); } };

/*  El respaldo real que exporto la calculadora del area, recortado a lo que
 *  importa para el cableado. */
/*  El respaldo real que exporto la calculadora del area, completo. Va entero y
 *  no recortado a proposito: asi el reporte que se comprueba aca es el MISMO
 *  que emitio esa calculadora, y las cifras esperadas se pueden leer de su
 *  propio papel en vez de calcularlas de nuevo. */
const RESPALDO = {
  sheets: [{ id: 1, nombre: 'Trendy',
    params: { pB: 990, pR: 2000, pD: 4400, pC: 1800, pI: 19, dPC: 30, dPV: 30 },
    movs: [
      { id:1, tipo:'compra', fecha:'2026-11-10', ref:'678502', cant:540, ub:175, ur:319, ud:46, fi:'2026-11-12' },
      { id:2, tipo:'compra', fecha:'2026-11-19', ref:'679007', cant:540, ub:130, ur:360, ud:50, fi:'2026-11-24' },
      { id:3, tipo:'compra', fecha:'2026-11-23', ref:'679131', cant:540, ub:132, ur:336, ud:72, fi:'2026-11-25' },
      { id:4, tipo:'compra', fecha:'2026-11-25', ref:'679279', cant:320, ub:93,  ur:182, ud:45, fi:'2026-11-27' },
      { id:5, tipo:'compra', fecha:'2026-12-02', ref:'679611', cant:320, ub:106, ur:187, ud:27, fi:'2026-12-07' },
      { id:6, tipo:'compra', fecha:'2026-12-07', ref:'713332', cant:200, ub:85,  ur:92,  ud:23, fi:'2026-12-09' },
      { id:7, tipo:'compra', fecha:'2026-12-07', ref:'713370', cant:600, ub:158, ur:385, ud:57, fi:'2026-12-09' },
      { id:8, tipo:'compra', fecha:'2026-12-11', ref:'713866', cant:280, ub:61,  ur:191, ud:28, fi:'2026-12-14' },
      { id:9, tipo:'compra', fecha:'2026-12-11', ref:'713861', cant:320, ub:87,  ur:207, ud:26, fi:'2026-12-14' }
    ], seq: 10 }],
  active: 1, seqH: 2
};

(async () => {
  await new Promise(r => srv.listen(0, r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const nav = await chromium.launch();
  const pg = await nav.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(String(e)));
  pg.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-'));
  const bueno = path.join(dir, 'respaldo_calculadora_pallets.json');
  const roto  = path.join(dir, 'roto.json');
  const ajeno = path.join(dir, 'ajeno.json');
  fs.writeFileSync(bueno, JSON.stringify(RESPALDO));
  fs.writeFileSync(roto, '{esto no es json');
  fs.writeFileSync(ajeno, JSON.stringify({ hola: 'soy otra cosa' }));

  await pg.goto(base + '/pallet-verde.html', { waitUntil: 'networkidle' });

  console.log('ARRANCA EN BLANCO');
  es('sin errores de javascript', errs, []);
  ci('el boton de importar esta', await pg.isVisible('#bImportar'));
  ci('y dice que no hay ninguna hoja', await pg.isVisible('#sinHojas'));

  console.log('\nUN ARCHIVO ROTO NO BORRA NADA');
  /*  Este es el caso que importa: si un archivo que no se entiende se tradujera
   *  a libro vacio, importarlo por equivocacion borraria el libro. */
  await elegir(pg, roto);
  await pg.waitForSelector('#velo.on', { timeout: 5000 });
  const tRoto = await pg.textContent('#mTitulo');
  ci('avisa que no se puede importar', /no se puede importar/i.test(tRoto));
  ci('y dice que no es un JSON valido', /no es un JSON valido/i.test(await pg.textContent('#mLista')));
  ci('no ofrece confirmar, solo entendido', !(await pg.isVisible('#mNo')));
  await pg.click('#mSi');
  await pg.waitForTimeout(150);
  es('no se mando nada al servidor', posts.length, 0);

  await elegir(pg, ajeno);
  await pg.waitForSelector('#velo.on', { timeout: 5000 });
  ci('un JSON que no es un libro tampoco pasa',
     /no trae la lista de hojas/i.test(await pg.textContent('#mLista')));
  await pg.click('#mSi');
  await pg.waitForTimeout(150);
  es('y sigue sin mandarse nada', posts.length, 0);

  console.log('\nEL RESPALDO BUENO');
  await elegir(pg, bueno);
  await pg.waitForSelector('#velo.on', { timeout: 5000 });
  const txt = await pg.textContent('#mTexto');
  ci('dice cuantas hojas y movimientos trae', /1 hoja\(s\) y 9 movimiento\(s\)/.test(txt));
  ci('y nombra la hoja con su cantidad de movimientos', /Trendy \(9\)/.test(txt));
  ci('avisa que el libro esta vacio y no se pierde nada', /no se pierde nada/i.test(txt));
  ci('pregunta antes, no importa solo', await pg.isVisible('#mNo'));

  /*  Primero que NO: cancelar tiene que dejar todo como estaba. */
  await pg.click('#mNo');
  await pg.waitForTimeout(200);
  es('si se cancela no se manda nada', posts.length, 0);
  ci('y la pantalla sigue sin hojas', await pg.isVisible('#sinHojas'));

  await elegir(pg, bueno);
  await pg.waitForSelector('#velo.on', { timeout: 5000 });
  await pg.click('#mSi');
  await pg.waitForSelector('#velo.on', { timeout: 8000 });   // el aviso de "importado"
  ci('confirma que quedo importado', /importado/i.test(await pg.textContent('#mTitulo')));
  await pg.click('#mSi');
  await pg.waitForTimeout(200);

  console.log('\nREINTENTAR CON EL MISMO ARCHIVO');
  /*  Sin el `value = ''` del onclick, volver a elegir el mismo respaldo no
   *  dispararia nada y el boton pareceria muerto. */
  const antes = posts.length;
  await pg.setInputFiles('#fImportar', bueno);          // sin limpiar: no dispara
  await pg.waitForTimeout(300);
  es('elegir el mismo archivo sin limpiar no hace nada', posts.length, antes);
  await pg.click('#bImportar');                         // el boton si limpia
  await pg.waitForTimeout(100);
  es('el boton deja el input en blanco', await pg.inputValue('#fImportar'), '');

  console.log('\nLO QUE LLEGO AL SERVIDOR');
  es('se mando una sola vez', posts.length, 1);
  const env = posts[0].libro;
  es('con una hoja', env.sheets.length, 1);
  es('con sus nueve movimientos', env.sheets[0].movs.length, 9);
  es('la hoja activa apunta a la que existe', env.active, 1);
  /*  seqH es el proximo id de hoja y seq el proximo de movimiento: si quedaran
   *  bajo los ids que ya existen, lo siguiente que se cree pisaria un dato. */
  ci('seqH quedo sobre el mayor id de hoja', env.seqH > 1);
  ci('seq quedo sobre el mayor id de movimiento', env.sheets[0].seq > 9);
  ci('las cantidades viajan como numero', env.sheets[0].movs.every(m => typeof m.cant === 'number'));

  console.log('\nY QUEDO EN PANTALLA');
  ci('ya no dice que no hay hojas', !(await pg.isVisible('#sinHojas')));
  const cuerpo = await pg.textContent('body');
  ci('aparece el nombre de la hoja', cuerpo.indexOf('Trendy') >= 0);
  /*  3.660 comprados en nueve lotes, que es lo que dice el reporte original. */
  ci('el saldo comprado sale en pantalla', /3\.660/.test(cuerpo));
  es('sin errores de javascript en todo el recorrido', errs, []);

  console.log('\nEL REPORTE QUE SE IMPRIME');
  /*  El formato lo fijo la calculadora anterior. Las cifras estan comprobadas
   *  en la suite del motor; aca se comprueba que la pagina las PINTE, que es
   *  lo unico que no se puede ver desde node. */
  await pg.evaluate(() => { armarReporte(); document.getElementById('reporte').style.display = 'block'; });
  await pg.waitForTimeout(250);
  const rep = (await pg.textContent('#reporte')).replace(/\s+/g, ' ');
  ci('lleva el titulo del reporte', /Reporte de tarifa ponderada · Pallets Trendy/.test(rep));
  ci('y el periodo que cubre', /Período: 10-11-2026 al 14-12-2026/.test(rep));
  ci('la tarjeta del precio de la siguiente venta', /PRECIO PARA LA SIGUIENTE VENTA/i.test(rep));
  ci('con el precio neto', rep.indexOf('$3.762') >= 0);
  ci('y el precio con IVA', rep.indexOf('$4.477') >= 0);
  ci('la tarjeta del saldo', /SALDO EN STOCK/i.test(rep));
  ci('con la mezcla por calidad', /1\.027 buenos · 2\.259 por reparar · 374 desarme/.test(rep));
  ci('y el valor del saldo', rep.indexOf('$13.768.330') >= 0);
  ci('la tarjeta del acumulado', /ACUMULADO DEL PERÍODO/i.test(rep));
  ci('con el total de compra', rep.indexOf('$6.588.000') >= 0);
  ci('la linea de parametros', /Parámetros netos:/.test(rep));
  ci('la tabla de lotes recibidos', /Saldo de lotes recibidos/.test(rep));
  ci('la tabla de transacciones', /Detalle de transacciones/.test(rep));
  ci('el pie con la marca', /Redtec · Nuevos Negocios/.test(rep));
  /*  Las dos tablas completas: 3 lotes de esta prueba y sus 6 eventos. */
  const nLotes = await pg.$$eval('#reporte table', ts => ts[0].querySelectorAll('tbody tr').length);
  es('una fila por lote recibido', nLotes, 9);
  const nMovs = await pg.$$eval('#reporte table', ts => ts[1].querySelectorAll('tbody tr').length);
  es('y una fila por evento: cada lote llega y despues se inspecciona', nMovs, 18);
  /*  En la fila de recepcion el lote todavia no se revisa. Si ahi apareciera la
   *  mezcla, el papel diria que se supo al llegar. */
  const filaCompra = await pg.$$eval('#reporte table', ts => {
    const tr = Array.from(ts[1].querySelectorAll('tbody tr'))
      .find(r => /Compra/.test(r.cells[2].textContent));
    return [tr.cells[5].textContent.trim(), tr.cells[6].textContent.trim(),
            tr.cells[7].textContent.trim(), tr.cells[8].textContent.trim()];
  });
  es('la fila de compra va sin mezcla ni tarifa de lote', filaCompra, ['', '', '', '']);
  const filaInsp = await pg.$$eval('#reporte table', ts => {
    const tr = Array.from(ts[1].querySelectorAll('tbody tr'))
      .find(r => /Inspección/.test(r.cells[2].textContent));
    return tr.cells[5].textContent.replace(/\s+/g, ' ').trim();
  });
  ci('y la de inspeccion si, con su porcentaje al lado', /^175 32,4%$/.test(filaInsp));
  /*  Nada de datos de personas en lo que se imprime. */
  ci('el reporte no trae RUT', !/\b\d{7,8}-[\dkK]\b/.test(rep));

  console.log('\nCÓMO QUEDA EN PAPEL');
  /*  Esto se mide con el navegador en modo impresión, porque en pantalla todo
   *  se ve bien y el defecto aparece recién en el papel. Paso de verdad: la
   *  primera impresión salió con la cabecera de las tablas en blanco, los
   *  distintivos sin color y la letra diminuta. */
  await pg.emulateMedia({ media: 'print' });
  await pg.evaluate(() => armarReporte());
  await pg.waitForTimeout(200);
  const th = await pg.$eval('#reporte th', e => {
    const c = getComputedStyle(e);
    return { color: c.color, fondo: c.backgroundColor, pos: c.position,
             ajuste: c.printColorAdjust || c.webkitPrintColorAdjust || '' };
  });
  /*  El navegador descarta los fondos salvo que marquen "Gráficos de fondo".
   *  Sin declarar que estos colores son parte del documento, la cabecera queda
   *  en blanco con su texto blanco encima: ilegible. */
  es('la cabecera de tabla declara que su color va al papel', th.ajuste, 'exact');
  es('y conserva su fondo oscuro', th.fondo, 'rgb(62, 74, 89)');
  es('con el texto en blanco', th.color, 'rgb(255, 255, 255)');
  /*  En pantalla las cabeceras son sticky; en papel no hay dónde pegarse y
   *  terminan fuera de su lugar. */
  es('y deja de ser sticky en papel', th.pos, 'static');
  const pill = await pg.$eval('#reporte .pill.insp', e => getComputedStyle(e).backgroundColor);
  es('el distintivo verde conserva su color', pill, 'rgb(46, 148, 96)');
  const tarjeta = await pg.$eval('#reporte .tj.destaca', e => getComputedStyle(e).backgroundColor);
  es('y la tarjeta del precio el suyo', tarjeta, 'rgb(253, 242, 241)');
  /*  Quince columnas no caben en vertical: el navegador encoge todo y la letra
   *  queda ilegible. El reporte original también es apaisado. */
  const hojaApaisada = await pg.evaluate(() => {
    const re = /@page\s*\{[^}]*\}/g;
    let txt = '';
    for (const s of document.querySelectorAll('#reporte style')) txt += s.textContent;
    const m = txt.match(re);
    return m ? m.join(' ') : '';
  });
  ci('el papel se declara apaisado', /landscape/.test(hojaApaisada));
  /*  Y que de verdad salgan dos páginas legibles, no una encogida. */
  const pdf = await pg.pdf({ printBackground: false, preferCSSPageSize: true });
  const paginas = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
  es('la impresión sale en dos páginas, como el reporte original', paginas, 2);
  await pg.emulateMedia({ media: 'screen' });

  console.log('\nSOLO LECTURA NO IMPORTA');
  puedeEscribir = false; guardado = { sheets: [], active: null, seqH: 1 }; posts = [];
  await pg.goto(base + '/pallet-verde.html', { waitUntil: 'networkidle' });
  ci('el boton de importar no se ve sin rol', !(await pg.isVisible('#bImportar')));

  for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f));
  fs.rmdirSync(dir);
  await nav.close(); srv.close();
  console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
  process.exit(mal ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
