#!/usr/bin/env node
'use strict';
// ───────────────────────────────────────────────────────────────────────────────
//  scripts/test-crm-store.js  ·  suite de api/crm-store
//
//  SIN RED Y SIN CUENTA DE AZURE. `api/shared/blob-json.js` se reemplaza en
//  memoria por un doble que guarda los blobs en un objeto. El doble se mete en
//  require.cache ANTES de cargar el endpoint, asi no hay que committear ningun
//  stub ni dejar un archivo que solo existe para las pruebas: eso ya paso una
//  vez en este repo y la suite reventaba con ENOENT en la maquina del otro.
//
//  LO QUE DE VERDAD HAY QUE PROBAR ACA es la concurrencia: que la escritura de
//  una persona se aplique sobre lo que hay en el blob EN ESE MOMENTO y no
//  sobre lo que su navegador tenia cargado. Es la unica diferencia de fondo
//  con pallet-verde-store y es donde se pierde el trabajo si esta mal.
// ───────────────────────────────────────────────────────────────────────────────

const path = require('path');
const Module = require('module');

const RAIZ = path.join(__dirname, '..');
const RUTA_BLOB = path.join(RAIZ, 'api', 'shared', 'blob-json.js');
const RUTA_ENDPOINT = path.join(RAIZ, 'api', 'crm-store', 'index.js');

/* ── el doble del storage ──────────────────────────────────────────────── */

const BLOBS = {};
let fallaEscritura = null;
let fallaLectura = null;

const dobleBlob = {
  configuracion: () => ({ account: 'x', key: 'y', suffix: 'z', protocol: 'https' }),
  sello: () => 'sello-' + String(Object.keys(BLOBS).length).padStart(4, '0'),
  asegurarContenedor: async () => true,
  leerTexto: async (cfg, cont, blob) => {
    if (fallaLectura) throw new Error(fallaLectura);
    return Object.prototype.hasOwnProperty.call(BLOBS, blob) ? BLOBS[blob] : null;
  },
  escribirTexto: async (cfg, cont, blob, txt) => {
    if (fallaEscritura) throw new Error(fallaEscritura);
    BLOBS[blob] = txt; return true;
  },
  borrar: async (cfg, cont, blob) => { delete BLOBS[blob]; return true; },
  listar: async (cfg, cont, prefijo) =>
    Object.keys(BLOBS).filter(k => k.startsWith(prefijo)).sort().reverse().map(id => ({ id })),
  rolesDe: (v, def) => String(v || def).split(',').map(s => s.trim()).filter(Boolean),
  principal: (req) => (req && req.__principal) || null,
  tieneRol: (p, roles) => !!p && (p.userRoles || []).some(r => roles.indexOf(r) >= 0)
};

const m = new Module(RUTA_BLOB, null);
m.filename = RUTA_BLOB; m.loaded = true; m.exports = dobleBlob;
require.cache[RUTA_BLOB] = m;

process.env.BLOB_CONNECTION_STRING = 'DefaultEndpointsProtocol=https;AccountName=x;AccountKey=y==';
const endpoint = require(RUTA_ENDPOINT);
const I = endpoint.interno;

/* ── el arnes ──────────────────────────────────────────────────────────── */

let pasan = 0, fallan = 0;
function ok(cond, txt) {
  if (cond) { pasan++; console.log('  ok   ' + txt); }
  else { fallan++; console.log('  FALLA ' + txt); }
}
function titulo(t) { console.log('\n-- ' + t + ' --'); }

const ctx = () => ({
  res: null,
  log: Object.assign(function () {}, { info() {}, warn() {}, error() {} })
});

function usuario(roles) {
  return { userId: 'u1', userDetails: 'ysessa@redtecsa.com', userRoles: roles };
}

async function llamar(metodo, opts) {
  const c = ctx();
  const req = {
    method: metodo,
    query: (opts && opts.query) || {},
    body: (opts && opts.body) || null,
    __principal: (opts && 'principal' in opts) ? opts.principal : usuario(['comercial'])
  };
  await endpoint(c, req);
  return { status: c.res.status, body: JSON.parse(c.res.body || '{}') };
}

function limpiar() {
  Object.keys(BLOBS).forEach(k => delete BLOBS[k]);
  fallaEscritura = null; fallaLectura = null;
}

/* ── las partes puras ──────────────────────────────────────────────────── */

async function main() {

  titulo('las colecciones son una lista cerrada');
  /* El conteo se fija a proposito: agregar una coleccion es una decision, no
     algo que deba pasar inadvertido. Paso de 7 a 9 con el modulo de KPIs. */
  ok(I.COLS.length === 9, 'son nueve colecciones: ' + I.COLS.length);
  ok(I.colValida('cuentas') && I.colValida('config'), 'las del CRM se aceptan');
  /* El modulo de KPIs guarda en estas dos. Si se caen de la lista, el CRM las
     escribe contra un 400 que la pantalla no muestra: se ve funcionando y al
     recargar no hay nada. Por eso van nombradas una por una y no por conteo. */
  ok(I.colValida('kreg'), 'kreg, de los registros de KPI, se acepta');
  ok(I.colValida('kmes'), 'kmes, del cierre mensual de KPI, se acepta');
  ok(I.aplicarOps(I.storeVacio(), [{ col: 'kreg', id: 'k1', data: { v: 1 } }])
       .store.cols.kreg.k1.v === 1, 'y una escritura en kreg queda guardada');
  ok(Object.keys(I.storeVacio().cols).length === I.COLS.length,
     'el store vacio nace con una entrada por coleccion');
  ok(!I.colValida('otra') && !I.colValida('') && !I.colValida('cuentas/x'),
     'una coleccion inventada no se acepta: asi un error de tipeo no crea un rincon que nadie lee');

  titulo('el id de un documento');
  ok(I.idValido('abc123'), 'un id normal pasa');
  ok(!I.idValido(''), 'vacio no');
  ok(!I.idValido('a/b') && !I.idValido('a\\b'), 'con barra no: ese id tambien se usa como "coleccion/id"');
  ok(!I.idValido('..') && !I.idValido('.'), 'ni los de ruta');
  ok(!I.idValido('x'.repeat(121)), 'ni uno de 121 caracteres');
  ok(I.idValido('x'.repeat(120)), 'pero 120 si, que es el tope declarado');

  titulo('una operacion bien formada');
  ok(I.opValida({ col: 'cuentas', id: 'a', data: {} }), 'escritura con objeto');
  ok(I.opValida({ col: 'cuentas', id: 'a', borrar: true }), 'borrado sin data');
  ok(!I.opValida({ col: 'cuentas', id: 'a', data: [] }), 'un array no es un documento');
  ok(!I.opValida({ col: 'cuentas', id: 'a' }), 'una escritura sin data no pasa');
  ok(!I.opValida(null) && !I.opValida('x'), 'ni cualquier cosa');

  titulo('leer lo que hay en el blob');
  ok(I.totalDocs(I.comoStore(null)) === 0, 'sin blob, store vacio');
  ok(I.totalDocs(I.comoStore('{roto')) === 0, 'con JSON roto, store vacio y no una excepcion');
  ok(I.totalDocs(I.comoStore('[]')) === 0, 'con un array, store vacio');
  const viejo = I.comoStore(JSON.stringify({ cuentas: { a: { n: 1 } }, rev: 7 }));
  ok(I.contar(viejo).cuentas === 1 && viejo.rev === 7,
     'una forma vieja sin "cols" se lee igual, con su revision');
  const falta = I.comoStore(JSON.stringify({ cols: { cuentas: {} }, rev: 1 }));
  ok(I.COLS.every(c => falta.cols[c] && typeof falta.cols[c] === 'object'),
     'las colecciones que faltan se completan vacias, no quedan en undefined');
  ok(I.comoStore(JSON.stringify({ cols: {}, rev: -3 })).rev === 0,
     'una revision negativa se trata como 0');

  titulo('aplicar operaciones');
  const base = I.storeVacio();
  const r1 = I.aplicarOps(base, [{ col: 'cuentas', id: 'c1', data: { nombre: 'A' } }]);
  ok(r1.escritos === 1 && I.contar(r1.store).cuentas === 1, 'una escritura entra');
  ok(I.totalDocs(base) === 0, 'y NO muta el store que recibio');
  const r2 = I.aplicarOps(r1.store, [{ col: 'cuentas', id: 'c1', borrar: true }]);
  ok(r2.borrados === 1 && I.totalDocs(r2.store) === 0, 'el borrado saca el documento');
  const r3 = I.aplicarOps(r1.store, [{ col: 'cuentas', id: 'noexiste', borrar: true }]);
  ok(r3.borrados === 0, 'borrar algo que no esta no cuenta como borrado');
  const r4 = I.aplicarOps(r1.store, [{ col: 'inventada', id: 'x', data: {} }]);
  ok(r4.escritos === 0, 'una coleccion fuera de la lista se ignora en vez de crearse');

  titulo('el aviso de caida brusca');
  ok(I.caidaBrusca(100, 10), '100 a 10 avisa');
  ok(!I.caidaBrusca(100, 60), '100 a 60 no: borrar un poco es trabajo normal');
  ok(!I.caidaBrusca(4, 1), 'con pocos documentos no avisa, o avisaria todo el dia al empezar');

  titulo('un id de respaldo solo puede mirar su propia carpeta');
  ok(I.respaldoValido(I.PREFIJO + 'x.json'), 'uno de la carpeta pasa');
  ok(!I.respaldoValido('otra/x.json'), 'de otra carpeta no');
  ok(!I.respaldoValido(I.PREFIJO + '../../crm.json'), 'ni uno que sube con ".."');
  ok(!I.respaldoValido(I.PREFIJO + 'x.txt'), 'ni uno que no sea .json');

  /* ── el contrato HTTP ────────────────────────────────────────────────── */

  titulo('GET sin nada guardado');
  limpiar();
  let r = await llamar('GET');
  ok(r.status === 200 && r.body.ok, 'responde 200');
  ok(r.body.rev === 0 && I.COLS.every(c => r.body.datos[c]),
     'con revision 0 y las siete colecciones vacias, que es como arranca el modulo');
  ok(r.body.yo && r.body.yo.nombre === 'ysessa@redtecsa.com',
     'y dice quien es la sesion, que es lo que resuelve la identidad en la pantalla');

  titulo('escribir');
  r = await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'c1', data: { nombre: 'ACME' } }] } });
  ok(r.status === 200 && r.body.rev === 1, 'la revision sube a 1');
  ok(r.body.escritos === 1 && r.body.conteo.cuentas === 1, 'y queda el documento');
  r = await llamar('GET');
  ok(r.body.datos.cuentas.c1.nombre === 'ACME', 'el GET lo devuelve');

  titulo('el sondeo por revision');
  r = await llamar('GET', { query: { rev: '1' } });
  ok(r.body.sinCambios === true && !r.body.datos,
     'con la revision al dia no manda los datos: ese es todo el punto del sondeo');
  r = await llamar('GET', { query: { rev: '0' } });
  ok(!r.body.sinCambios && !!r.body.datos, 'con una revision vieja si los manda');

  titulo('DOS PERSONAS A LA VEZ · lo que este modulo existe para resolver');
  limpiar();
  await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'c1', data: { nombre: 'ACME' } }] } });
  // Yiuliana y Evelyn cargaron la cartera con rev 1. Yiuliana crea un cliente.
  await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'c2', data: { nombre: 'BETA' } }] } });
  // Evelyn, que NO vio a BETA, crea el suyo.
  await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'c3', data: { nombre: 'GAMMA' } }] } });
  r = await llamar('GET');
  ok(Object.keys(r.body.datos.cuentas).sort().join(',') === 'c1,c2,c3',
     'los tres clientes estan: la escritura de una no piso el trabajo de la otra');
  ok(r.body.rev === 3, 'y la revision llego a 3');

  titulo('la misma ficha editada por dos · ultimo gana, igual que antes');
  await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'c1', data: { nombre: 'ACME S.A.' } }] } });
  r = await llamar('GET');
  ok(r.body.datos.cuentas.c1.nombre === 'ACME S.A.',
     'queda la ultima, que es lo que el CRM ya hacia y lo que el area espera');

  titulo('lo que se rechaza');
  r = await llamar('POST', { body: { ops: [] } });
  ok(r.status === 400, 'una lista de operaciones vacia');
  r = await llamar('POST', { body: {} });
  ok(r.status === 400, 'un cuerpo sin operaciones');
  r = await llamar('POST', { body: { ops: [{ col: 'malo', id: 'x', data: {} }] } });
  ok(r.status === 400 && /posicion 0/.test(r.body.error), 'una coleccion invalida, diciendo cual');
  r = await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'a/b', data: {} }] } });
  ok(r.status === 400, 'un id con barra');
  process.env.CRM_MAX_OPS = '3';
  r = await llamar('POST', { body: { ops: new Array(4).fill({ col: 'cuentas', id: 'x', data: {} }) } });
  ok(r.status === 413, 'mas operaciones que el tope');
  delete process.env.CRM_MAX_OPS;
  process.env.CRM_MAX_BYTES = '50';
  r = await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'x', data: { t: 'x'.repeat(200) } }] } });
  ok(r.status === 413, 'una cartera mas grande que el tope de bytes');
  delete process.env.CRM_MAX_BYTES;

  titulo('los permisos');
  r = await llamar('POST', { principal: usuario(['authenticated']), body: { ops: [{ col: 'cuentas', id: 'z', data: {} }] } });
  ok(r.status === 403, 'sin rol de edicion no se escribe');
  r = await llamar('POST', { principal: null, body: { ops: [{ col: 'cuentas', id: 'z', data: {} }] } });
  ok(r.status === 403, 'y sin sesion tampoco');
  r = await llamar('GET', { principal: usuario(['authenticated']) });
  ok(r.status === 200 && r.body.puedeEscribir === false,
     'pero leer si, y la respuesta avisa que esa persona no puede escribir');
  r = await llamar('GET', { principal: usuario(['authenticated']), query: { respaldos: '1' } });
  ok(r.status === 403, 'los respaldos exigen rol de edicion');
  r = await llamar('GET', { principal: usuario(['admin']) });
  ok(r.body.puedeEscribir === true, 'admin tambien escribe, no solo comercial');

  titulo('el respaldo');
  limpiar();
  await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'c1', data: { nombre: 'A' } }] } });
  await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'c2', data: { nombre: 'B' } }] } });
  const resp = Object.keys(BLOBS).filter(k => k.startsWith(I.PREFIJO));
  ok(resp.length === 1, 'la segunda escritura respalda lo que habia: ' + resp.length);
  ok(JSON.parse(BLOBS[resp[0]]).cols.cuentas.c1 && !JSON.parse(BLOBS[resp[0]]).cols.cuentas.c2,
     'y el respaldo es el estado ANTERIOR, no el nuevo');

  titulo('restaurar');
  r = await llamar('POST', { body: { restaurar: resp[0] } });
  ok(r.status === 200, 'restaura');
  r = await llamar('GET');
  ok(!r.body.datos.cuentas.c2 && !!r.body.datos.cuentas.c1, 'y la cartera vuelve a como estaba');
  ok(r.body.rev === 3,
     'la revision SIGUE SUBIENDO al restaurar: si heredara la del respaldo, las pantallas que ' +
     'estan sondeando con una mas alta nunca se enterarian de que la cartera volvio atras');
  r = await llamar('POST', { body: { restaurar: 'otra/cosa.json' } });
  ok(r.status === 400, 'un id de respaldo fuera de la carpeta se rechaza');
  r = await llamar('POST', { body: { restaurar: I.PREFIJO + 'nohay.json' } });
  ok(r.status === 404, 'y uno que ya no existe da 404');

  titulo('reemplazar la cartera completa');
  limpiar();
  await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'viejo', data: {} }] } });
  r = await llamar('POST', { body: { reemplazar: { cuentas: { nuevo: { nombre: 'N' } } } } });
  ok(r.status === 200 && r.body.reemplazado, 'reemplaza');
  r = await llamar('GET');
  ok(!r.body.datos.cuentas.viejo && !!r.body.datos.cuentas.nuevo, 'queda solo lo cargado');
  ok(r.body.rev === 2, 'y la revision sube');

  titulo('cuando el storage falla');
  limpiar();
  fallaEscritura = 'storage caido';
  r = await llamar('POST', { body: { ops: [{ col: 'cuentas', id: 'x', data: {} }] } });
  ok(r.status === 500, 'una escritura que no se pudo guardar responde 500 y no 200: ' + r.status);
  fallaEscritura = null;
  fallaLectura = 'storage caido';
  r = await llamar('GET');
  ok(r.status === 500,
     'y una lectura fallida tampoco se disfraza de cartera vacia, que es como se pierde ' +
     'un dato creyendo que nunca estuvo');
  fallaLectura = null;

  titulo('metodo no permitido');
  r = await llamar('DELETE');
  ok(r.status === 405, 'DELETE da 405');

  console.log('\n' + pasan + ' comprobaciones pasan, ' + fallan + ' fallan\n');
  process.exit(fallan ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
