#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  Prueba de pantalla: que la Cartola Financiera dibuje el DETALLE DIARIO
 *  cuando el endpoint lo pega, y que siga mostrando la semana cuando no.
 *
 *  Sirve la pagina por HTTP (no file://: desde file:// un fetch a /api/ no sale)
 *  con un /api/cartola-sap de mentira, y mira el DOM con Playwright.
 *
 *      node scripts/prueba-pagina-cartola-dias.js
 *
 *  Pide playwright y chromium instalados. Los bloqueos de CDN y de fuentes que
 *  aparezcan en consola son del entorno, no de la pagina: el arbol no depende
 *  de ellos.
 * ------------------------------------------------------------------------- */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// La raiz del repo, para que la prueba corra desde cualquier parte.
const RAIZ = path.join(__dirname, '..');

let ok = 0, mal = 0;
function es(nom, got, esp) {
  const a = JSON.stringify(got), b = JSON.stringify(esp);
  if (a === b) ok++; else { mal++; console.log('FALLA  ' + nom + '\n   esperado ' + b + '\n   obtuvo   ' + a); }
}
function cierto(nom, v) { es(nom, !!v, true); }

/*  Una semana con DIAS (emisiones, que es el concepto que cuadra) y otra sin
 *  ellos (transferencias, que viene neteada), para el mismo cliente. */
const FILAS = [
  { periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', fecha: '2026-11-02',
    cardCode: 'C1', cardName: 'ACME SPA', itemCode: 'SERV-EMISIONES', operacion: 'EMISION',
    cantidad: 100, precioCLP: 1000, netoCLP: 100000, netoUF: 2.4414, docNum: 13005,
    dias: [ { fecha: '2026-11-03', cantidad: 60, docs: 2, netoCLP: 60000, netoUF: 1.4648 },
            { fecha: '2026-11-05', cantidad: 40, docs: 1, netoCLP: 40000, netoUF: 0.9766 } ] },
  { periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', fecha: '2026-11-02',
    cardCode: 'C1', cardName: 'ACME SPA', itemCode: 'SERV-TRANSFERENCIAS', operacion: 'TRANSFERENCIA',
    cantidad: 5, precioCLP: 2000, netoCLP: 10000, netoUF: 0.2441, docNum: 13006 }
];

const servidor = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  const json = (o, extra) => {
    res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, extra || {}));
    res.end(JSON.stringify(o));
  };
  if (url === '/.auth/me') return json({ clientPrincipal: { userId: 'u1', userDetails: 'mauro',
    identityProvider: 'aad', userRoles: ['authenticated', 'admin', 'finanzas'] } });
  if (url === '/api/cartola-sap' || url === '/proxy/cartola-sap')
    return json(FILAS, { 'X-Cartola-Con-Dia': '1', 'X-Cartola-Dia-Descartado': '0',
                         'X-Cartola-Grano': 'semanal' });
  if (url.startsWith('/api/') || url.startsWith('/proxy/')) return json([]);
  const f = path.join(RAIZ, url === '/' ? 'cartola-financiera.html' : url.replace(/^\//, ''));
  // 404 EXPLICITO para lo que no existe: servir el HTML para un .js pedido deja
  // un "Unexpected token '<'" que parece un error de la pagina y no lo es.
  if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('no existe');
  }
  const tipo = f.endsWith('.html') ? 'text/html; charset=utf-8'
             : f.endsWith('.js') ? 'application/javascript' : 'text/plain';
  res.writeHead(200, { 'Content-Type': tipo });
  res.end(fs.readFileSync(f));
});

(async () => {
  await new Promise(r => servidor.listen(0, r));
  const puerto = servidor.address().port;
  const navegador = await chromium.launch();
  const pagina = await navegador.newPage();
  const errores = [];
  pagina.on('pageerror', e => errores.push(String(e.message)));

  try {
    await pagina.goto('http://127.0.0.1:' + puerto + '/cartola-financiera.html',
                      { waitUntil: 'networkidle' });

    /*  Se arma el arbol llamando directo al agregador de la pagina con las
     *  filas de mentira: asi la prueba mira la funcion que cambie y no depende
     *  de que selector de fechas ni de cuantos clics haya que dar. */
    const r = await pagina.evaluate((filas) => {
      window.raw = filas;
      window._cacheKey = null;
      buildResumenMensual('2026-11-01', '2026-11-30');
      renderExpandible();
      const filasDom = Array.from(document.querySelectorAll('#tbody-exp tr'));
      return filasDom.map(tr => ({
        clase: tr.className,
        texto: (tr.cells[0] ? tr.cells[0].innerText : '').trim(),
        monto: (tr.cells[1] ? tr.cells[1].innerText : '').trim(),
        pal: (tr.cells[2] ? tr.cells[2].innerText : '').trim()
      }));
    }, FILAS);

    es('no hubo errores de javascript', errores, []);
    cierto('el arbol se dibujo', r.length > 0);

    const hojas = r.filter(x => /exp-lvl-5/.test(x.clase));
    const semanas = r.filter(x => /exp-lvl-4/.test(x.clase));

    /*  EMISIONES se abre en dos dias; TRANSFERENCIAS se queda en una semana. */
    const dias = hojas.filter(x => /^◦ \d{2}-\d{2}-\d{4}/.test(x.texto));
    const sem  = hojas.filter(x => /^◦ semana desde/.test(x.texto));
    es('dos hojas son dias medidos', dias.length, 2);
    es('y una es la semana sin abrir', sem.length, 1);
    cierto('el dia dice cuantos documentos lo componen', /2 documentos/.test(dias[0].texto));
    cierto('el dia nombra la orden de venta', /OV #13005/.test(dias[0].texto));
    cierto('los dias salen en orden', dias[0].texto < dias[1].texto);
    cierto('la fecha del dia es un dia real de la semana, no el lunes del periodo',
      /03-11-2026/.test(dias[0].texto) && /05-11-2026/.test(dias[1].texto));
    cierto('la semana sin abrir se rotula como semana, no como dia',
      /semana desde 02-11-2026/.test(sem[0].texto));

    /*  LO QUE NO PUEDE PASAR: que los dias no sumen su semana. */
    const num = t => Number(String(t).replace(/[^\d-]/g, '')) || 0;
    const semEmision = semanas.find(x => /al dia/.test(x.texto));
    cierto('la semana con dias se marca como "al dia"', !!semEmision);
    es('la semana de emisiones vale lo de siempre', num(semEmision.monto), 100000);
    es('y sus dias la suman exacto', dias.reduce((a, d) => a + num(d.monto), 0), 100000);
    es('los pallets tambien suman', dias.reduce((a, d) => a + num(d.pal), 0), 100);

    const semTrans = semanas.find(x => !/al dia/.test(x.texto));
    cierto('la semana neteada NO se marca al dia', !!semTrans);
    es('y conserva su monto', num(semTrans.monto), 10000);

    /*  Sin `dias` en la respuesta, la pantalla es la de antes. */
    const r2 = await pagina.evaluate((filas) => {
      window.raw = filas.map(f => { const c = Object.assign({}, f); delete c.dias; return c; });
      window._cacheKey = null;
      buildResumenMensual('2026-11-01', '2026-11-30');
      renderExpandible();
      return Array.from(document.querySelectorAll('#tbody-exp tr'))
        .map(tr => (tr.cells[0] ? tr.cells[0].innerText : '').trim());
    }, FILAS);
    es('sin detalle diario no queda ninguna hoja de dia',
      r2.filter(t => /^◦ \d{2}-\d{2}-\d{4}/.test(t)).length, 0);
    es('y ninguna semana se marca al dia', r2.filter(t => /al dia/.test(t)).length, 0);
    es('las dos semanas siguen ahi', r2.filter(t => /^◦ semana desde/.test(t)).length, 2);

  } finally {
    await navegador.close();
    servidor.close();
  }

  console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
  process.exit(mal ? 1 : 0);
})().catch(e => { console.error('la prueba revento: ' + (e && e.stack || e)); process.exit(1); });
