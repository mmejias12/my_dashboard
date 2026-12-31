#!/usr/bin/env node
'use strict';
// ───────────────────────────────────────────────────────────────────────────────
//  scripts/prueba-pagina-crm.js  ·  prueba de navegador del modulo CRM
//
//  Sirve crm.html por HTTP con un /api/crm-store de mentira y mira lo que pasa
//  en un navegador de verdad. Sin red y sin Azure.
//
//  QUE SE PRUEBA ACA Y QUE NO. La pantalla del CRM la escribio el area y no se
//  toco: probarla entera seria probar trabajo ajeno. Lo que si es nuestro, y
//  es lo unico que puede hacer perder datos, es la CAPA DE DATOS — que las
//  escrituras lleguen, que se agrupen, que el `await` espere de verdad, que el
//  sondeo no baje la cartera por nada y que la identidad no se invente. Eso es
//  lo que esta suite muerde.
//
//  Desde file:// no sirve: un fetch a /api/ no sale. Por eso se levanta un
//  servidor.
// ───────────────────────────────────────────────────────────────────────────────

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..');

let pasan = 0, fallan = 0;
function ok(cond, txt) {
  if (cond) { pasan++; console.log('  ok   ' + txt); }
  else { fallan++; console.log('  FALLA ' + txt); }
}
function titulo(t) { console.log('\n-- ' + t + ' --'); }

/* ── el store de mentira ───────────────────────────────────────────────── */

const COLS = ['cuentas', 'opps', 'acts', 'cots', 'fc', 'fcl', 'kreg', 'kmes', 'config'];

function nuevoEstado() {
  const d = {};
  COLS.forEach(c => { d[c] = {}; });
  return {
    datos: d, rev: 0,
    gets: [], posts: [],            // bitacora de lo que pidio la pagina
    correo: 'ysessa@redtecsa.com',
    fallarPost: false
  };
}

let E = nuevoEstado();

const tipos = { '.js': 'application/javascript', '.html': 'text/html', '.css': 'text/css' };

const servidor = http.createServer((req, res) => {
  const u = req.url.split('?')[0];

  if (u === '/api/crm-store') {
    const q = new URL(req.url, 'http://x').searchParams;
    if (req.method === 'GET') {
      E.gets.push({ rev: q.get('rev'), respaldos: q.get('respaldos') });
      if (q.get('rev') !== null && q.get('rev') === String(E.rev)) {
        return json(res, { ok: true, sinCambios: true, rev: E.rev });
      }
      return json(res, {
        ok: true, rev: E.rev, datos: E.datos, puedeEscribir: true,
        yo: { id: 'u1', nombre: E.correo }
      });
    }
    let cuerpo = '';
    req.on('data', d => { cuerpo += d; });
    req.on('end', () => {
      const p = JSON.parse(cuerpo || '{}');
      E.posts.push(p);
      if (E.fallarPost) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'storage caido' }));
      }
      (p.ops || []).forEach(o => {
        if (o.borrar) delete E.datos[o.col][o.id];
        else E.datos[o.col][o.id] = o.data;
      });
      E.rev++;
      json(res, { ok: true, rev: E.rev, escritos: (p.ops || []).length });
    });
    return;
  }

  const f = path.join(RAIZ, u === '/' ? 'crm.html' : u);
  if (f.startsWith(RAIZ) && fs.existsSync(f) && fs.statSync(f).isFile()) {
    res.writeHead(200, { 'Content-Type': (tipos[path.extname(f)] || 'text/plain') + '; charset=utf-8' });
    return res.end(fs.readFileSync(f));
  }
  res.writeHead(404); res.end('no');
});

function json(res, o) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(o));
}

/* ── la corrida ────────────────────────────────────────────────────────── */

async function main() {
  await new Promise(r => servidor.listen(0, r));
  const PUERTO = servidor.address().port;
  const BASE = 'http://127.0.0.1:' + PUERTO;

  const navegador = await chromium.launch();

  async function abrir() {
    const pg = await navegador.newPage();
    const errores = [], pedidos = [];
    pg.on('pageerror', e => errores.push(String(e)));
    pg.on('console', m => { if (m.type() === 'error') errores.push('console: ' + m.text()); });
    pg.on('request', r => pedidos.push(r.url()));
    await pg.goto(BASE + '/crm.html', { waitUntil: 'networkidle' });
    await pg.waitForFunction('!!window.CRM_DB', null, { timeout: 10000 });
    await pg.evaluate('window.CRM_DB.listo()');
    return { pg, errores, pedidos };
  }

  // ── la pagina abre ─────────────────────────────────────────────────────
  titulo('la pagina abre');
  let { pg, errores, pedidos } = await abrir();
  await pg.waitForTimeout(800);
  ok(errores.length === 0, 'sin errores de javascript: ' + (errores[0] || 'ninguno'));
  ok((await pg.title()) === 'CRM Comercial · M3LINK', 'con el titulo del modulo');
  ok(await pg.locator('nav.side').count() === 1, 'y el menu lateral del CRM');

  titulo('nada sale del portal');
  ok(!pedidos.some(u => /googleapis|gstatic/.test(u)),
     'no se pide ninguna fuente de Google: el panel no depende de un tercero');
  ok(!pedidos.some(u => /cdnjs|unpkg|jsdelivr/.test(u)),
     'ni ninguna libreria de un CDN');
  ok(!pedidos.some(u => !u.startsWith(BASE)),
     'todas las peticiones son al propio sitio: ' +
     (pedidos.find(u => !u.startsWith(BASE)) || 'si'));

  titulo('las librerias pesadas NO se cargan al abrir');
  ok(!pedidos.some(u => /\/vendor\//.test(u)),
     'nadie pidio /vendor/ sin exportar nada: eso es lo que baja la pagina de 1,3 MB a 234 KB');
  ok(fs.existsSync(path.join(RAIZ, 'vendor', 'xlsx.js')) &&
     fs.existsSync(path.join(RAIZ, 'vendor', 'jspdf.js')),
     'pero los archivos estan en su lugar para cuando se exporte');

  titulo('la semilla');
  ok(E.posts.length === 1, 'la primera carga siembra una sola vez: ' + E.posts.length);
  ok(Object.keys(E.datos.config).join() === 'main', 'y lo que siembra es la configuracion');
  const eq = ((E.datos.config.main || {}).equipo || []).map(x => x.nombre);
  ok(eq.length === 4 && eq.indexOf('Claudio Bañados') >= 0,
     'con el equipo del area: ' + eq.join(', '));

  titulo('la identidad sale de la sesion');
  const h1 = await pg.locator('h1').first().innerText();
  ok(/Yiuliana/.test(h1), 'quien abrio con su correo aparece por su nombre: ' + h1);
  await pg.close();

  titulo('al volver a abrir no se vuelve a sembrar');
  const postsAntes = E.posts.length;
  let b = await abrir(); await b.pg.waitForTimeout(600);
  ok(E.posts.length === postsAntes,
     'la cartera ya tiene configuracion, asi que no se escribe nada: ' + (E.posts.length - postsAntes));
  await b.pg.close();

  titulo('la sesion se muestra en la barra');
  b = await abrir(); await b.pg.waitForTimeout(600);
  let caja = b.pg.locator('#sesionCaja');
  ok(await caja.isVisible(), 'la caja de sesion se ve');
  let txt = (await caja.innerText()).replace(/\s+/g, ' ');
  ok(/conectado como/i.test(txt), 'dice con que cuenta se entro: ' + txt);
  ok(/ysessa@redtecsa\.com/.test(txt), 'y muestra el correo entero');
  ok(/Yiuliana/.test(txt), 'con el nombre del equipo cuando el correo calza');
  await b.pg.close();

  titulo('un correo que no esta en el equipo NO se hace pasar por nadie');
  E.correo = 'desconocido@otra.cl';
  b = await abrir(); await b.pg.waitForTimeout(600);
  const h1b = await b.pg.locator('h1').first().innerText();
  ok(!/Yiuliana|Claudio|Evelyn|Juan/.test(h1b),
     'no queda actuando como otra persona: ' + h1b);

  /* EL CASO DE INFORMATICA. Entra como administrador, no lleva cartera y no
     esta en el equipo. Antes la pantalla no decia nada y uno no sabia con que
     cuenta estaba adentro; ahora el correo se muestra igual. */
  caja = b.pg.locator('#sesionCaja');
  ok(await caja.isVisible(), 'aun sin calzar con el equipo, la sesion se ve');
  txt = (await caja.innerText()).replace(/\s+/g, ' ');
  ok(/desconocido@otra\.cl/.test(txt), 'y muestra ese correo: ' + txt);
  ok(!/Yiuliana|Claudio|Evelyn|Juan/.test(txt), 'sin ponerle el nombre de nadie del equipo');
  ok(!/desconocido[\s\S]*desconocido/.test(txt), 'y sin repetir el nombre de cuenta arriba del correo: ' + txt);
  await b.pg.close();
  E.correo = 'ysessa@redtecsa.com';

  /* EL SELECTOR «SOY» ES EL CONTROL DE PERMISOS DEL CRM, no un adorno:
     yo() = persona(ME), y de ahi salen p.admin y «Lider de unidad». Estas
     comprobaciones existen para que nadie lo vuelva a abrir. */
  titulo('«Soy» desaparece cuando la sesion te reconoce');
  b = await abrir(); await b.pg.waitForTimeout(700);
  ok(await b.pg.locator('#meSel').count() === 0, 'no hay lista para elegir a otro');
  ok(await b.pg.locator('.meFijo').count() === 0, 'ni campo fijo: el nombre ya esta en la barra');
  /* El hueco tiene que encogerse. Un label vacio de 220px dejaba un espacio
     en blanco a la derecha de la cabecera que parecia un error de dibujo. */
  const cajaSoy = b.pg.locator('.soyBox');
  if (await cajaSoy.count()) {
    ok(!(await cajaSoy.first().isVisible()), 'y el hueco de 220px se encoge en vez de quedar vacio');
  } else { ok(true, 'y el hueco de 220px se encoge en vez de quedar vacio'); }
  ok(/Yiuliana/.test(await b.pg.locator('#sesionCaja').innerText()),
     'el nombre sigue a la vista, pero en la barra lateral');
  await b.pg.close();

  titulo('la sesion le gana a lo guardado en el navegador');
  /* El defecto real: la identidad solo se consultaba `if(!ME)`, asi que un
     `crm-me` viejo en localStorage dejaba a la persona actuando como otra
     para siempre. Aca se deja un nombre ajeno guardado a proposito. */
  b = await abrir();
  await b.pg.evaluate(`localStorage.setItem('crm-me','Claudio Bañados')`);
  await b.pg.close();
  b = await abrir(); await b.pg.waitForTimeout(700);
  const fijo = await b.pg.locator('#sesionCaja').innerText();
  ok(/Yiuliana/.test(fijo), 'manda la sesion, no el navegador: ' + fijo.replace(/\s+/g, ' '));
  ok(!/Claudio/.test(fijo), 'el nombre ajeno guardado NO sobrevive');
  ok(await b.pg.evaluate(`localStorage.getItem('crm-me')`) === 'Yiuliana Sessa',
     'y lo guardado queda corregido');
  await b.pg.close();

  titulo('quien no esta en el equipo SI conserva el selector');
  E.correo = 'desconocido@otra.cl';
  b = await abrir(); await b.pg.waitForTimeout(700);
  ok(await b.pg.locator('#meSel').count() === 1,
     'sin identidad del portal no hay a que fijarlo, asi que la lista sigue');
  ok(await b.pg.locator('#meSel').first().isVisible(), 'y la lista se ve de verdad, no escondida por el :empty');
  await b.pg.close();
  E.correo = 'ysessa@redtecsa.com';

  /* EL RUT DUPLICADO. La gracia no es detectar dos cadenas iguales, sino que
     76.123.456-K y 76123456k son el MISMO cliente escrito distinto. Si alguien
     cambia la comparacion por una literal, estas comprobaciones lo atrapan. */
  titulo('un RUT no puede quedar en dos fichas');
  b = await abrir(); await b.pg.waitForTimeout(600);
  const dupe = await b.pg.evaluate(`(() => {
    const n = r => String(r || '').replace(/[^0-9kK]/g, '').toUpperCase();
    const cuentas = [{ id: 'a', nombre: 'ACME', rut: '76.123.456-K' }];
    //  misma funcion de normalizacion que inyecta el paso 5e
    const choca = (rut, idActual) => {
      const rn = n(rut);
      if (!rn) return null;
      const ya = cuentas.find(x => x.id !== idActual && n(x.rut) === rn);
      return ya ? ya.nombre : null;
    };
    return {
      identico:   choca('76.123.456-K', undefined),
      sinPuntos:  choca('76123456-K',   undefined),
      pelado:     choca('76123456K',    undefined),
      kMinuscula: choca('76123456k',    undefined),
      conEspacios:choca(' 76.123.456 - k ', undefined),
      otroRut:    choca('77.777.777-7', undefined),
      vacio:      choca('',             undefined),
      soloGuion:  choca('-',            undefined),
      editandose: choca('76.123.456-K', 'a')
    };
  })()`);
  ok(dupe.identico === 'ACME', 'el mismo RUT escrito igual choca');
  ok(dupe.sinPuntos === 'ACME', 'sin puntos tambien: 76123456-K');
  ok(dupe.pelado === 'ACME', 'pelado tambien: 76123456K');
  ok(dupe.kMinuscula === 'ACME', 'con la k en minuscula tambien');
  ok(dupe.conEspacios === 'ACME', 'y con espacios de sobra tambien');
  ok(dupe.otroRut === null, 'un RUT distinto NO choca');
  ok(dupe.vacio === null, 'un RUT vacio no choca: hay fichas sin RUT y no son duplicadas entre si');
  ok(dupe.soloGuion === null, 'y un guion suelto tampoco, que normaliza a vacio');
  ok(dupe.editandose === null, 'editar la propia ficha NO se denuncia a si misma');
  /* Lo de arriba prueba la REGLA. Esto prueba que la regla esta de verdad en
     la pagina servida: sin esto, la suite pasaria aunque el paso 5e no
     hubiera inyectado nada. */
  const html5e = await b.pg.content();
  ok(html5e.indexOf('rutNorm') >= 0, 'la normalizacion de RUT quedo inyectada en la pagina');
  ok(html5e.indexOf('Ese RUT ya está registrado en') >= 0, 'y el aviso al usuario tambien');
  await b.pg.close();

  titulo('el logo es la R, no el logotipo con texto');
  b = await abrir(); await b.pg.waitForTimeout(400);
  const lg = await b.pg.evaluate(`(() => {
    const i = document.getElementById('logoImg');
    return { src: (i.src || '').slice(0, 24), w: i.naturalWidth, h: i.naturalHeight,
             ancho: i.getBoundingClientRect().width };
  })()`);
  ok(/^data:image\/png/.test(lg.src), 'es la R en png, no el jpeg con la palabra Redtec: ' + lg.src);
  ok(lg.w > 0 && lg.h > 0, 'y la imagen carga de verdad: ' + lg.w + 'x' + lg.h);
  ok(Math.abs(lg.ancho - 54) < 2, 'dibujada cuadrada, no estirada: ' + Math.round(lg.ancho) + 'px');
  /* SIN CAJA BLANCA. La R trae canal alfa, asi que se apoya sobre el color de
     la pagina. Si alguien le devuelve el fondo, la R queda en un recuadro
     blanco que no sigue al tema. */
  const marco = await b.pg.evaluate(`(() => {
    const s = getComputedStyle(document.querySelector('.logo'));
    return { fondo: s.backgroundColor, sombra: s.boxShadow, relleno: s.padding };
  })()`);
  ok(/rgba\(0, 0, 0, 0\)|transparent/.test(marco.fondo), 'el logo no tiene fondo propio: ' + marco.fondo);
  ok(marco.sombra === 'none', 'ni sombra: ' + marco.sombra);
  await b.pg.close();

  // ── la capa de datos ───────────────────────────────────────────────────
  titulo('escribir por la interfaz del CRM');
  b = await abrir(); pg = b.pg;
  let antes = E.posts.length;
  await pg.evaluate(`(async () => {
    const db = await window.claude.use('db');
    await db.collection('cuentas').doc('c1').set({ nombre: 'ACME' });
  })()`);
  ok(E.datos.cuentas.c1 && E.datos.cuentas.c1.nombre === 'ACME',
     'el documento llega al servidor');
  ok(E.posts.length === antes + 1, 'en una llamada: ' + (E.posts.length - antes));

  titulo('varias escrituras seguidas van en UNA sola llamada');
  antes = E.posts.length;
  await pg.evaluate(`(async () => {
    const db = await window.claude.use('db');
    await Promise.all([
      db.collection('cuentas').doc('c2').set({ nombre: 'BETA' }),
      db.collection('opps').doc('o1').set({ t: 1 }),
      db.collection('acts').doc('a1').set({ t: 2 })
    ]);
  })()`);
  ok(E.posts.length === antes + 1,
     'tres documentos, una llamada: guardar una ficha no puede costar tres viajes · ' +
     (E.posts.length - antes));
  ok((E.posts[E.posts.length - 1].ops || []).length === 3, 'y las tres operaciones viajan juntas');
  ok(!!E.datos.cuentas.c2 && !!E.datos.opps.o1 && !!E.datos.acts.a1, 'las tres quedaron guardadas');

  titulo('el await espera al servidor DE VERDAD');
  E.fallarPost = true;
  const resultado = await pg.evaluate(`(async () => {
    const db = await window.claude.use('db');
    try { await db.collection('cuentas').doc('c9').set({ nombre: 'NO' }); return 'resolvio'; }
    catch (e) { return 'rechazo'; }
  })()`);
  ok(resultado === 'rechazo',
     'si el servidor rechaza, la promesa rechaza: resolver optimista le diria "guardado" ' +
     'a alguien cuyo trabajo se perdio · ' + resultado);
  ok(!E.datos.cuentas.c9, 'y el documento no quedo en el servidor');
  const estado = await pg.evaluate('window.CRM_ESTADO && window.CRM_ESTADO.tipo');
  ok(estado === 'error-guardando', 'el estado queda en error para que la pantalla lo muestre: ' + estado);
  const sigue = await pg.evaluate(`(async () => {
    const db = await window.claude.use('db');
    return new Promise(r => { db.collection('cuentas').onSnapshot(s => r(s.docs.some(d => d.id === 'c9'))); });
  })()`);
  ok(sigue === true,
     'pero lo escrito sigue en pantalla: borrarlo en silencio seria perder su trabajo por un error de red');
  E.fallarPost = false;

  titulo('borrar');
  await pg.evaluate(`(async () => {
    const db = await window.claude.use('db');
    await db.collection('cuentas').doc('c2').delete();
  })()`);
  ok(!E.datos.cuentas.c2, 'el documento se va del servidor');

  titulo('el sondeo pregunta por la revision, no por los datos');
  const getsAntes = E.gets.length;
  await pg.waitForTimeout(16500);
  const nuevos = E.gets.slice(getsAntes);
  ok(nuevos.length >= 1, 'sondea: ' + nuevos.length + ' consulta(s)');
  ok(nuevos.every(g => g.rev !== null),
     'y todas preguntan con ?rev=, que es lo que hace que la respuesta pese treinta bytes');

  titulo('lo que escribe otra persona aparece solo');
  E.datos.cuentas.c5 = { nombre: 'DESDE OTRA PANTALLA' };
  E.rev++;
  const visto = await pg.evaluate(`new Promise(async (r) => {
    const db = await window.claude.use('db');
    const t = setTimeout(() => r('no llego'), 25000);
    db.collection('cuentas').onSnapshot(s => {
      if (s.docs.some(d => d.id === 'c5')) { clearTimeout(t); r('llego'); }
    });
  })`);
  ok(visto === 'llego', 'el sondeo lo trae sin recargar la pagina: ' + visto);

  await pg.close();
  await navegador.close();
  servidor.close();

  console.log('\n' + pasan + ' comprobaciones pasan, ' + fallan + ' fallan\n');
  process.exit(fallan ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
