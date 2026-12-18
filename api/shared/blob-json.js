// ============================================================================
//  api/shared/blob-json.js  ·  guardar y leer JSON en Azure Blob
//
//  POR QUE EXISTE. `api/clientes-store` ya resolvia esto, pero con todo el
//  codigo de firma adentro. Al aparecer el segundo store (pallet verde) habia
//  que elegir entre copiar 80 lineas de firma criptografica por tercera vez o
//  darles un solo lugar. Esto es ese lugar. `clientes-store` y `retiros-store`
//  siguen con su copia: se migran cuando haya que tocarlos, no ahora.
//
//  FIRMA SHARED KEY a mano, con fetch nativo y crypto. Sin @azure/storage-blob:
//  el paquete pesa varios MB y lo unico que se necesita son cuatro verbos.
//
//  LA LLAVE DE LA CUENTA NO SE IMPRIME NUNCA. El nombre de la cuenta no es
//  secreto; la llave si. Los errores dicen que falta o que es invalida, jamas
//  su valor ni un fragmento.
//
//  Las funciones de armado de la cadena a firmar van separadas y puras a
//  proposito: ahi es donde se esconden los errores de firma, y asi se prueban
//  sin tocar la red ni necesitar una cuenta de verdad.
// ============================================================================
'use strict';

const crypto = require('crypto');
const VERSION_API = '2021-08-06';

/* La cadena de conexion viene como pares clave=valor separados por punto y
   coma. El valor de AccountKey es base64 y lleva '=' adentro, asi que se corta
   en el PRIMER '=' y no en todos. */
function parseConn(conn) {
  const out = {};
  String(conn || '').split(';').forEach(kv => {
    const i = kv.indexOf('=');
    if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  });
  return {
    account: out.AccountName || '',
    key: out.AccountKey || '',
    suffix: out.EndpointSuffix || 'core.windows.net',
    protocol: out.DefaultEndpointsProtocol || 'https'
  };
}

function configuracion(conn) {
  const cfg = parseConn(conn);
  if (!cfg.account || !cfg.key) {
    throw new Error('La cadena de conexion del storage no trae AccountName o AccountKey.');
  }
  return cfg;
}

function cabecerasBase(fecha) {
  return { 'x-ms-date': fecha || new Date().toUTCString(), 'x-ms-version': VERSION_API };
}

/* Cadena a firmar de una operacion sobre UN blob. El orden de los campos lo
   fija Azure y no se puede alterar; el campo de largo va vacio salvo en PUT. */
function cadenaBlob(metodo, cuenta, contenedor, blob, cab, largo) {
  const ms = metodo === 'PUT' ? 'x-ms-blob-type:BlockBlob\n' : '';
  const canon = ms +
    'x-ms-date:' + cab['x-ms-date'] + '\n' +
    'x-ms-version:' + cab['x-ms-version'] + '\n';
  const recurso = '/' + cuenta + '/' + contenedor + '/' + blob;
  const cl = largo ? String(largo) : '';
  const ct = cab['Content-Type'] || '';
  return [metodo, '', '', cl, '', ct, '', '', '', '', '', '', canon + recurso].join('\n');
}

/* Cadena a firmar de una operacion sobre el CONTENEDOR. Los parametros de la
   consulta entran ordenados alfabeticamente: si no, Azure devuelve 403 y el
   mensaje no dice por que. */
function cadenaContenedor(metodo, cuenta, contenedor, cab, parametros) {
  const canon =
    'x-ms-date:' + cab['x-ms-date'] + '\n' +
    'x-ms-version:' + cab['x-ms-version'] + '\n';
  const ps = (parametros || []).slice().sort();
  const recurso = '/' + cuenta + '/' + contenedor + (ps.length ? '\n' + ps.join('\n') : '');
  return [metodo, '', '', '', '', '', '', '', '', '', '', ''].join('\n') + '\n' + canon + recurso;
}

function firmar(cuenta, llave, cadena) {
  const sig = crypto.createHmac('sha256', Buffer.from(llave, 'base64'))
    .update(cadena, 'utf8').digest('base64');
  return 'SharedKey ' + cuenta + ':' + sig;
}

/* ── verbos ────────────────────────────────────────────────────────────── */

function url(cfg, contenedor, blob) {
  return cfg.protocol + '://' + cfg.account + '.blob.' + cfg.suffix + '/' + contenedor +
    (blob ? '/' + blob : '');
}

async function leerTexto(cfg, contenedor, blob) {
  const cab = cabecerasBase();
  cab.Authorization = firmar(cfg.account, cfg.key,
    cadenaBlob('GET', cfg.account, contenedor, blob, cab, 0));
  const r = await fetch(url(cfg, contenedor, blob), { method: 'GET', headers: cab });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('GET blob HTTP ' + r.status);
  return await r.text();
}

async function escribirTexto(cfg, contenedor, blob, texto) {
  const largo = Buffer.byteLength(texto);
  const cab = cabecerasBase();
  cab['x-ms-blob-type'] = 'BlockBlob';
  cab['Content-Type'] = 'application/json; charset=utf-8';
  cab.Authorization = firmar(cfg.account, cfg.key,
    cadenaBlob('PUT', cfg.account, contenedor, blob, cab, largo));
  const r = await fetch(url(cfg, contenedor, blob), { method: 'PUT', headers: cab, body: texto });
  if (r.status !== 201 && r.status !== 200) {
    const t = await r.text();
    throw new Error('PUT blob HTTP ' + r.status + ': ' + String(t).slice(0, 200));
  }
}

async function borrar(cfg, contenedor, blob) {
  const cab = cabecerasBase();
  cab.Authorization = firmar(cfg.account, cfg.key,
    cadenaBlob('DELETE', cfg.account, contenedor, blob, cab, 0));
  const r = await fetch(url(cfg, contenedor, blob), { method: 'DELETE', headers: cab });
  return r.status === 202 || r.status === 404;
}

/* 409 es "ya existe", que para esto es exito. */
async function asegurarContenedor(cfg, contenedor) {
  const cab = cabecerasBase();
  cab.Authorization = firmar(cfg.account, cfg.key,
    cadenaContenedor('PUT', cfg.account, contenedor, cab, ['restype:container']));
  const r = await fetch(url(cfg, contenedor) + '?restype=container', { method: 'PUT', headers: cab });
  if (r.status !== 201 && r.status !== 409) {
    const t = await r.text();
    throw new Error('No se pudo crear el contenedor (HTTP ' + r.status + '): ' + String(t).slice(0, 200));
  }
}

/* El listado viene en XML. Se extraen solo nombre, fecha y tamaño: alcanza
   para la pantalla de respaldos y evita meter un parser de XML. */
function parsearListado(xml) {
  const items = [];
  const re = /<Blob>[\s\S]*?<Name>([^<]+)<\/Name>[\s\S]*?<Last-Modified>([^<]*)<\/Last-Modified>[\s\S]*?<Content-Length>(\d*)<\/Content-Length>[\s\S]*?<\/Blob>/g;
  let m;
  while ((m = re.exec(xml || '')) !== null) {
    items.push({ id: m[1], modificado: m[2], bytes: Number(m[3]) || 0 });
  }
  // El nombre lleva el sello de tiempo, asi que ordenar por nombre al reves
  // deja el mas reciente primero.
  items.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return items;
}

async function listar(cfg, contenedor, prefijo) {
  const cab = cabecerasBase();
  cab.Authorization = firmar(cfg.account, cfg.key, cadenaContenedor(
    'GET', cfg.account, contenedor, cab,
    ['comp:list', 'prefix:' + prefijo, 'restype:container']));
  const u = url(cfg, contenedor) + '?restype=container&comp=list&prefix=' + encodeURIComponent(prefijo);
  const r = await fetch(u, { method: 'GET', headers: cab });
  if (!r.ok) throw new Error('List blobs HTTP ' + r.status);
  return parsearListado(await r.text());
}

/* Sello de tiempo apto para una ruta de blob: sin ':' ni '.'. */
function sello(ahora) {
  return new Date(ahora || Date.now()).toISOString().replace(/[:.]/g, '-');
}

/* ── identidad del portal ──────────────────────────────────────────────── */

/* Static Web Apps entrega al usuario en una cabecera base64. Si no viene, el
   llamado es anonimo y no hay nada que interpretar. */
function principal(req) {
  const h = (req && req.headers) || {};
  const b64 = h['x-ms-client-principal'] || h['X-MS-CLIENT-PRINCIPAL'];
  if (!b64) return null;
  try { return JSON.parse(Buffer.from(b64, 'base64').toString('utf8')); }
  catch (e) { return null; }
}

function rolesDe(texto, omision) {
  return String(texto || omision || '').split(',')
    .map(s => s.trim().toLowerCase()).filter(Boolean);
}

/* La regla de staticwebapp.config.json es la primera barrera. Esta es la
   segunda, para que la Function siga protegida aunque la config cambie. */
function tieneRol(p, permitidos) {
  if (!p) return false;
  const suyos = ((p.userRoles || [])).map(r => String(r).toLowerCase());
  return (permitidos || []).some(r => suyos.includes(r));
}

module.exports = {
  VERSION_API: VERSION_API,
  parseConn: parseConn, configuracion: configuracion, cabecerasBase: cabecerasBase,
  cadenaBlob: cadenaBlob, cadenaContenedor: cadenaContenedor, firmar: firmar,
  url: url, leerTexto: leerTexto, escribirTexto: escribirTexto, borrar: borrar,
  asegurarContenedor: asegurarContenedor, parsearListado: parsearListado,
  listar: listar, sello: sello,
  principal: principal, rolesDe: rolesDe, tieneRol: tieneRol
};
