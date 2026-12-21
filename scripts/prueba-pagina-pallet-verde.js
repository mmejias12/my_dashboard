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
const RESPALDO = {
  sheets: [{ id: 1, nombre: 'Trendy',
    params: { pB: 990, pR: 2000, pD: 4400, pC: 1800, pI: 19, dPC: 30, dPV: 30 },
    movs: [
      { id: 1, tipo: 'compra', fecha: '2026-11-10', ref: '678502', cant: 540, ub: 175, ur: 319, ud: 46, fi: '2026-11-12' },
      { id: 2, tipo: 'compra', fecha: '2026-11-19', ref: '679007', cant: 540, ub: 130, ur: 360, ud: 50, fi: '2026-11-24' },
      { id: 3, tipo: 'compra', fecha: '2026-12-11', ref: '713861', cant: 320, ub: 87, ur: 207, ud: 26, fi: '2026-12-14' }
    ], seq: 4 }],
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
  ci('dice cuantas hojas y movimientos trae', /1 hoja\(s\) y 3 movimiento\(s\)/.test(txt));
  ci('y nombra la hoja con su cantidad de movimientos', /Trendy \(3\)/.test(txt));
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
  es('con sus tres movimientos', env.sheets[0].movs.length, 3);
  es('la hoja activa apunta a la que existe', env.active, 1);
  /*  seqH es el proximo id de hoja y seq el proximo de movimiento: si quedaran
   *  bajo los ids que ya existen, lo siguiente que se cree pisaria un dato. */
  ci('seqH quedo sobre el mayor id de hoja', env.seqH > 1);
  ci('seq quedo sobre el mayor id de movimiento', env.sheets[0].seq > 3);
  ci('las cantidades viajan como numero', env.sheets[0].movs.every(m => typeof m.cant === 'number'));

  console.log('\nY QUEDO EN PANTALLA');
  ci('ya no dice que no hay hojas', !(await pg.isVisible('#sinHojas')));
  const cuerpo = await pg.textContent('body');
  ci('aparece el nombre de la hoja', cuerpo.indexOf('Trendy') >= 0);
  /*  1.400 comprados: 540+540+320. Tarifa ponderada de los tres lotes:
   *  (392*990 + 886*2000 + 122*4400) / 1400 = 2.044.480/1400 = 1.460,34  */
  ci('el saldo comprado sale en pantalla', /1\.400/.test(cuerpo));
  es('sin errores de javascript en todo el recorrido', errs, []);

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
