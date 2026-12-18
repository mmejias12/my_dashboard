#!/usr/bin/env node
// Prueba de api/pallet-verde-store · sin red y sin cuenta de storage.
// El handler completo se ejerce contra un BLOB FALSO en memoria: asi se
// verifica lo que de verdad importa y no se puede revisar a ojo — que respalda
// ANTES de pisar, que un anonimo no escribe, y que una restauracion tambien
// deja red de seguridad.
'use strict';
const path = require('path'), Module = require('module');

/* ── el doble de api/shared/blob-json.js, en memoria ───────────────────── */
const disco = {};            // ruta de blob -> texto
const log = { info: [], warn: [], error: [] };
let fallarRespaldo = false;

const doble = {
  VERSION_API: '2021-08-06',
  configuracion: conn => {
    if (!conn) throw new Error('La cadena de conexion del storage no trae AccountName o AccountKey.');
    return { account: 'cta', key: 'k', suffix: 'core.windows.net', protocol: 'https' };
  },
  leerTexto: async (cfg, cont, blob) => (blob in disco ? disco[blob] : null),
  escribirTexto: async (cfg, cont, blob, txt) => {
    if (fallarRespaldo && blob.indexOf('respaldos/') === 0) throw new Error('storage caido');
    disco[blob] = txt;
  },
  borrar: async (cfg, cont, blob) => { delete disco[blob]; return true; },
  asegurarContenedor: async () => {},
  listar: async (cfg, cont, prefijo) => Object.keys(disco)
    .filter(k => k.indexOf(prefijo) === 0)
    .map(k => ({ id: k, modificado: '', bytes: Buffer.byteLength(disco[k]) }))
    .sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)),
  sello: (() => { let n = 0; return () => '2026-12-17T10-00-0' + (n++) + '-000Z'; })(),
  principal: req => {
    const b64 = req && req.headers && req.headers['x-ms-client-principal'];
    if (!b64) return null;
    try { return JSON.parse(Buffer.from(b64, 'base64').toString('utf8')); } catch (e) { return null; }
  },
  rolesDe: (t, d) => String(t || d || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  tieneRol: (p, permitidos) => !!p && ((p.userRoles || []).map(r => String(r).toLowerCase()))
    .some(r => (permitidos || []).includes(r))
};

const ruta = path.join(__dirname, '..', 'api', 'shared', 'blob-json.js');
const real = Module._resolveFilename;
Module._resolveFilename = function (req, ...r) {
  if (req === '../shared/blob-json.js') return ruta;
  return real.call(this, req, ...r);
};
const mod = new Module(ruta, null);
mod.filename = ruta; mod.loaded = true; mod.exports = doble;
require.cache[ruta] = mod;

process.env.BLOB_CONNECTION_STRING = 'cualquier-cosa-el-doble-no-la-mira';
const handler = require('../api/pallet-verde-store/index.js');
const I = handler.interno;

let ok = 0, mal = 0;
const t = (c, n) => { if (c) ok++; else { mal++; console.log('FALLA ' + n); } };
const ig = (a, b, n) => t(JSON.stringify(a) === JSON.stringify(b), n + ' -> vino ' + JSON.stringify(a));
const eq = (a, b, n) => t(a === b, n + ' -> vino ' + JSON.stringify(a));

/* ── validacion de forma ───────────────────────────────────────────────── */
const HOJA = { id: 1, nombre: 'TRENDY', params: { pC: 1800 }, movs: [] };
t(I.hojaValida(HOJA), 'V01 una hoja bien formada');
t(!I.hojaValida(null), 'V02 null no es hoja');
t(!I.hojaValida({ nombre: 'x', params: {}, movs: [] }), 'V03 sin id no es hoja');
t(!I.hojaValida({ id: 'uno', nombre: 'x', params: {}, movs: [] }), 'V04 el id debe ser numero');
t(!I.hojaValida({ id: 1, nombre: 'x', params: {}, movs: {} }), 'V05 movs debe ser arreglo');
t(!I.hojaValida({ id: 1, nombre: 'x', params: [], movs: [] }), 'V06 params no puede ser arreglo');
t(!I.hojaValida({ id: 1, params: {}, movs: [] }), 'V07 sin nombre no es hoja');

t(I.libroValido({ sheets: [] }), 'V08 un libro sin hojas es valido: asi arranca el modulo');
t(I.libroValido({ sheets: [HOJA] }), 'V09 un libro con una hoja valida');
t(!I.libroValido(null), 'V10 null no es libro');
t(!I.libroValido([HOJA]), 'V11 UN ARREGLO NO ES LIBRO: la version vieja guardaba asi');
t(!I.libroValido({ sheets: [HOJA, { id: 2 }] }), 'V12 una sola hoja mala invalida el libro');
t(!I.libroValido({ active: 1 }), 'V13 sin sheets no es libro');

/* ── lectura tolerante ─────────────────────────────────────────────────── */
ig(I.comoLibro(null), I.LIBRO_VACIO, 'W01 sin blob devuelve el libro vacio');
ig(I.comoLibro('{roto'), I.LIBRO_VACIO, 'W02 un JSON roto devuelve el libro vacio, no una excepcion');
ig(I.comoLibro('[]'), I.LIBRO_VACIO, 'W03 un arreglo viejo devuelve el libro vacio');
eq(I.comoLibro(JSON.stringify({ sheets: [HOJA], active: 1, seqH: 2 })).sheets.length, 1, 'W04 lee las hojas');
eq(I.comoLibro(JSON.stringify({ sheets: [HOJA] })).active, null, 'W05 sin activa queda en null');
// seqH es el proximo id. Si llega mas bajo que un id existente, la hoja
// siguiente pisaria a una anterior.
eq(I.comoLibro(JSON.stringify({ sheets: [{ id: 7, nombre: 'x', params: {}, movs: [] }], seqH: 2 })).seqH,
   8, 'W06 CORRIGE seqH si viene por debajo de los ids que ya existen');
eq(I.comoLibro(JSON.stringify({ sheets: [HOJA], seqH: 50 })).seqH, 50, 'W07 respeta un seqH mas alto');
eq(I.comoLibro(JSON.stringify({ sheets: [] })).seqH, 1, 'W08 un libro vacio parte en 1');

/* ── guardas ───────────────────────────────────────────────────────────── */
t(I.caidaBrusca(10, 2), 'X01 de 10 a 2 hojas es caida brusca');
t(!I.caidaBrusca(10, 6), 'X02 de 10 a 6 no lo es');
t(!I.caidaBrusca(1, 0), 'X03 con una sola hoja no se alarma');
t(!I.caidaBrusca(0, 0), 'X04 ni con ninguna');
t(I.caidaBrusca(2, 0), 'X05 vaciar dos hojas si lo es');

t(I.respaldoValido(I.PREFIJO + '2026-12-17T10-00-00-000Z.json'), 'X06 un id de respaldo normal');
t(!I.respaldoValido('otra-carpeta/x.json'), 'X07 NO DEJA SALIR de la carpeta de respaldos');
t(!I.respaldoValido(I.PREFIJO + '../../pallet-verde.json'), 'X08 ni con ".."');
t(!I.respaldoValido(I.PREFIJO + 'x.txt'), 'X09 ni un archivo que no sea json');
t(!I.respaldoValido(null), 'X10 ni vacio');

/* ── el handler, contra el blob falso ──────────────────────────────────── */
const ctx = () => ({ log: { info: m => log.info.push(m), warn: m => log.warn.push(m), error: m => log.error.push(m) } });
const como = roles => ({ 'x-ms-client-principal':
  Buffer.from(JSON.stringify({ userDetails: 'ysessa@redtecsa.com', userRoles: roles })).toString('base64') });
async function llamar(req) { const c = ctx(); await handler(c, req); return { status: c.res.status, body: c.res.body ? JSON.parse(c.res.body) : null }; }

const LIBRO = { sheets: [HOJA], active: 1, seqH: 2 };

(async () => {
  // GET sobre un modulo recien instalado
  let r = await llamar({ method: 'GET', query: {}, headers: {} });
  eq(r.status, 200, 'Y01 GET responde 200 aunque no haya nada guardado');
  ig(r.body.libro.sheets, [], 'Y02 y devuelve el libro vacio');
  eq(r.body.puedeEscribir, false, 'Y03 un anonimo sabe que no puede escribir');

  // Un anonimo no escribe, aunque mande un libro bien formado
  r = await llamar({ method: 'POST', query: {}, headers: {}, body: { libro: LIBRO } });
  eq(r.status, 403, 'Y04 el anonimo recibe 403');
  eq(Object.keys(disco).length, 0, 'Y05 Y NO ESCRIBIO NADA');
  t(log.warn.some(m => /escritura rechazada/.test(m)), 'Y06 el rechazo queda registrado');
  t(!log.warn.some(m => /x-ms-client-principal/.test(m)), 'Y07 sin filtrar la cabecera de identidad');

  // Estar autenticado no alcanza
  r = await llamar({ method: 'POST', query: {}, headers: como(['authenticated']), body: { libro: LIBRO } });
  eq(r.status, 403, 'Y08 estar autenticado no alcanza para escribir');

  // Comercial si escribe
  r = await llamar({ method: 'POST', query: {}, headers: como(['authenticated', 'comercial']), body: { libro: LIBRO } });
  eq(r.status, 200, 'Y09 el rol comercial escribe');
  eq(r.body.hojas, 1, 'Y10 informa cuantas hojas quedaron');
  eq(r.body.respaldo, null, 'Y11 la primera escritura no tiene nada que respaldar');
  t(I.BLOB in disco, 'Y12 el libro quedo guardado');
  eq(JSON.parse(disco[I.BLOB]).sheets.length, 1, 'Y13 con su hoja adentro');

  // La segunda escritura respalda lo anterior ANTES de pisarlo
  const LIBRO2 = { sheets: [HOJA, { id: 2, nombre: 'PUNTO AZUL', params: {}, movs: [] }], active: 2, seqH: 3 };
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { libro: LIBRO2 } });
  eq(r.status, 200, 'Y14 la segunda escritura pasa');
  eq(r.body.anterior, 1, 'Y15 informa cuantas habia antes');
  t(!!r.body.respaldo, 'Y16 Y DEJO RESPALDO de lo anterior');
  eq(JSON.parse(disco[r.body.respaldo]).sheets.length, 1,
     'Y17 el respaldo tiene el libro VIEJO, no el nuevo');
  eq(JSON.parse(disco[I.BLOB]).sheets.length, 2, 'Y18 y el blob vivo tiene el nuevo');
  const resp1 = r.body.respaldo;

  // Un libro con forma equivocada se rechaza sin tocar nada
  const antesMal = disco[I.BLOB];
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { libro: [HOJA] } });
  eq(r.status, 400, 'Y19 un arreglo en vez de libro se rechaza');
  eq(disco[I.BLOB], antesMal, 'Y20 y el guardado no se toca');
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: {} });
  eq(r.status, 400, 'Y21 un POST sin libro tambien se rechaza');

  // Vaciar el libro no se bloquea, pero queda la advertencia y el respaldo
  log.warn.length = 0;
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { libro: { sheets: [], active: null, seqH: 3 } } });
  eq(r.status, 200, 'Y22 vaciar el libro NO se bloquea: puede ser intencional');
  t(log.warn.some(m => /ATENCION/.test(m) && /2 a 0/.test(m)), 'Y23 pero queda la advertencia con las cifras');
  t(log.warn.some(m => /ysessa@redtecsa\.com/.test(m)), 'Y24 con el usuario que lo hizo');
  t(log.warn.some(m => /Respaldo: respaldos/.test(m)), 'Y25 y el respaldo al que volver');

  // Restaurar vuelve a dejar las dos hojas, y respalda el vacio por si acaso
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { restaurar: resp1 } });
  eq(r.status, 200, 'Y26 restaurar responde 200');
  eq(r.body.hojas, 1, 'Y27 recupero el libro de ese respaldo');
  t(!!r.body.respaldoPrevio, 'Y28 Y RESPALDO lo que estaba antes de restaurar');
  eq(JSON.parse(disco[r.body.respaldoPrevio]).sheets.length, 0, 'Y29 ese respaldo guarda el libro vacio');
  eq(JSON.parse(disco[I.BLOB]).sheets.length, 1, 'Y30 el blob vivo quedo restaurado');

  // Restauraciones invalidas
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { restaurar: '../pallet-verde.json' } });
  eq(r.status, 400, 'Y31 un id fuera de la carpeta de respaldos se rechaza');
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { restaurar: I.PREFIJO + 'no-existe.json' } });
  eq(r.status, 404, 'Y32 un respaldo inexistente da 404');

  // Lista de respaldos: solo con rol
  r = await llamar({ method: 'GET', query: { respaldos: '1' }, headers: {} });
  eq(r.status, 403, 'Y33 un anonimo no ve la lista de respaldos');
  r = await llamar({ method: 'GET', query: { respaldos: '1' }, headers: como(['comercial']) });
  eq(r.status, 200, 'Y34 el rol comercial si la ve');
  t(r.body.respaldos.length >= 2, 'Y35 y trae los respaldos acumulados');
  t(r.body.respaldos.every(x => x.id.indexOf(I.PREFIJO) === 0), 'Y36 TODOS de este modulo, ninguno de otra area');

  // Un libro demasiado grande se rechaza antes de escribir
  process.env.PALLET_VERDE_MAX_BYTES = '200';
  const vivo = disco[I.BLOB];
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { libro: LIBRO2 } });
  eq(r.status, 413, 'Y37 un libro sobre el tope se rechaza');
  eq(disco[I.BLOB], vivo, 'Y38 y el guardado no se toca');
  delete process.env.PALLET_VERDE_MAX_BYTES;

  // Si el respaldo falla, el guardado igual ocurre y queda el error registrado:
  // perder el guardado seria peor que quedarse sin respaldo de esa vuelta.
  log.error.length = 0; fallarRespaldo = true;
  r = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { libro: LIBRO2 } });
  eq(r.status, 200, 'Y39 si el respaldo falla, el guardado sigue adelante');
  eq(r.body.respaldo, null, 'Y40 y lo informa como sin respaldo');
  t(log.error.some(m => /fallo el respaldo/.test(m)), 'Y41 con el error registrado');
  fallarRespaldo = false;

  // La poda conserva los mas RECIENTES y borra los mas viejos.
  process.env.PALLET_VERDE_MAX_RESPALDOS = '2';
  const viejos = Object.keys(disco).filter(k => k.indexOf(I.PREFIJO) === 0);
  const r1 = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { libro: LIBRO } });
  const r2 = await llamar({ method: 'POST', query: {}, headers: como(['comercial']), body: { libro: LIBRO2 } });
  const quedan = Object.keys(disco).filter(k => k.indexOf(I.PREFIJO) === 0).sort();
  eq(quedan.length, 2, 'Y47 la poda deja solo el tope de respaldos');
  ig(quedan, [r1.body.respaldo, r2.body.respaldo].sort(),
     'Y48 Y SON LOS DOS RECIEN HECHOS: borra los viejos, no los nuevos');
  t(viejos.length > 0 && viejos.every(k => !(k in disco)), 'Y49 los anteriores se borraron');
  delete process.env.PALLET_VERDE_MAX_RESPALDOS;

  // Metodos y configuracion
  r = await llamar({ method: 'PUT', query: {}, headers: como(['comercial']) });
  eq(r.status, 405, 'Y42 otro metodo da 405');
  const c = ctx(); await handler(c, { method: 'OPTIONS', query: {}, headers: {} });
  eq(c.res.status, 204, 'Y43 OPTIONS da 204');
  eq(c.res.headers['Cache-Control'], 'no-store', 'Y44 nunca se cachea: son saldos de dinero');

  const conn = process.env.BLOB_CONNECTION_STRING;
  delete process.env.BLOB_CONNECTION_STRING;
  r = await llamar({ method: 'GET', query: {}, headers: {} });
  eq(r.status, 500, 'Y45 sin cadena de conexion falla cerrado');
  t(/AccountName o AccountKey/.test(r.body.error), 'Y46 nombrando lo que falta');
  process.env.BLOB_CONNECTION_STRING = conn;

  console.log('\n' + ok + ' ok · ' + mal + ' fallas');
  process.exit(mal ? 1 : 0);
})();
