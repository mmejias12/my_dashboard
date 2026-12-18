#!/usr/bin/env node
// Prueba de api/shared/blob-json.js · sin red y sin cuenta de storage.
// LA PRUEBA QUE IMPORTA es la de la cadena a firmar: se compara contra la
// implementacion de api/clientes-store, que lleva meses en produccion. Si las
// dos cadenas son identicas, la firma nueva es la misma firma vieja.
'use strict';
const B = require('../api/shared/blob-json.js');

let ok = 0, mal = 0;
const t = (c, n) => { if (c) ok++; else { mal++; console.log('FALLA ' + n); } };
const ig = (a, b, n) => t(JSON.stringify(a) === JSON.stringify(b), n + ' -> vino ' + JSON.stringify(a));
const eq = (a, b, n) => t(a === b, n + ' -> vino ' + JSON.stringify(a));

/* ── la implementacion original, copiada de api/clientes-store ─────────── */
function signOriginal(method, account, container, blob, headers, contentLength) {
  const ms = 'x-ms-blob-type:BlockBlob\n';
  const date = headers['x-ms-date'];
  const ver = headers['x-ms-version'];
  const ct = headers['Content-Type'] || '';
  const cl = contentLength ? String(contentLength) : '';
  const canonHeaders = (method === 'PUT' ? ms : '') +
    `x-ms-date:${date}\n` + `x-ms-version:${ver}\n`;
  const canonResource = `/${account}/${container}/${blob}`;
  return [method, '', '', cl, '', ct, '', '', '', '', '', '', canonHeaders + canonResource].join('\n');
}
function signContainerOriginal(method, account, container, headers, paramsCanon) {
  const canon = `x-ms-date:${headers['x-ms-date']}\n` + `x-ms-version:${headers['x-ms-version']}\n`;
  const resource = `/${account}/${container}` + (paramsCanon.length ? '\n' + paramsCanon.join('\n') : '');
  return [method, '', '', '', '', '', '', '', '', '', '', ''].join('\n') + '\n' + canon + resource;
}

const CAB = { 'x-ms-date': 'Thu, 17 Dec 2026 15:00:00 GMT', 'x-ms-version': B.VERSION_API };
const CABP = Object.assign({}, CAB, { 'Content-Type': 'application/json; charset=utf-8' });

eq(B.cadenaBlob('GET', 'cta', 'cont', 'archivo.json', CAB, 0),
   signOriginal('GET', 'cta', 'cont', 'archivo.json', CAB, 0),
   'A01 GET da la misma cadena que clientes-store');
eq(B.cadenaBlob('PUT', 'cta', 'cont', 'archivo.json', CABP, 1234),
   signOriginal('PUT', 'cta', 'cont', 'archivo.json', CABP, 1234),
   'A02 PUT da la misma cadena que clientes-store');
eq(B.cadenaBlob('DELETE', 'cta', 'cont', 'respaldos/x/y.json', CAB, 0),
   signOriginal('DELETE', 'cta', 'cont', 'respaldos/x/y.json', CAB, 0),
   'A03 DELETE da la misma cadena que clientes-store');
eq(B.cadenaContenedor('PUT', 'cta', 'cont', CAB, ['restype:container']),
   signContainerOriginal('PUT', 'cta', 'cont', CAB, ['restype:container']),
   'A04 crear contenedor da la misma cadena');
eq(B.cadenaContenedor('GET', 'cta', 'cont', CAB, ['comp:list', 'prefix:respaldos/', 'restype:container']),
   signContainerOriginal('GET', 'cta', 'cont', CAB, ['comp:list', 'prefix:respaldos/', 'restype:container']),
   'A05 listar da la misma cadena');

/* ── detalles de la cadena que, si se rompen, dan 403 sin explicacion ──── */
t(B.cadenaBlob('PUT', 'c', 'k', 'b', CABP, 9).indexOf('x-ms-blob-type:BlockBlob\n') > 0,
  'A06 PUT declara el tipo de blob');
t(B.cadenaBlob('GET', 'c', 'k', 'b', CAB, 0).indexOf('x-ms-blob-type') === -1,
  'A07 GET no lo declara');
t(B.cadenaBlob('PUT', 'c', 'k', 'b', CABP, 9).indexOf('\n9\n') > 0,
  'A08 PUT lleva el largo del contenido');
t(B.cadenaBlob('GET', 'c', 'k', 'b', CAB, 0).indexOf('GET\n\n\n\n') === 0,
  'A09 GET deja el largo vacio');
eq(B.cadenaBlob('GET', 'cta', 'cont', 'b.json', CAB, 0).split('\n').pop(),
   '/cta/cont/b.json', 'A10 el recurso canonico cierra la cadena');
// Azure exige los parametros en orden alfabetico. Aca se ordenan solos para
// que un llamador distraido no provoque un 403 imposible de diagnosticar.
eq(B.cadenaContenedor('GET', 'c', 'k', CAB, ['restype:container', 'comp:list']),
   B.cadenaContenedor('GET', 'c', 'k', CAB, ['comp:list', 'restype:container']),
   'A11 ordena los parametros sin importar como lleguen');
t(B.cadenaContenedor('GET', 'c', 'k', CAB, []).endsWith('/c/k'),
  'A12 sin parametros no agrega salto de linea');

/* ── firma ─────────────────────────────────────────────────────────────── */
const LLAVE = Buffer.from('llave-de-prueba-no-es-una-real').toString('base64');
const f1 = B.firmar('cta', LLAVE, 'cadena');
t(f1.startsWith('SharedKey cta:'), 'A13 la firma nombra la cuenta');
eq(f1, B.firmar('cta', LLAVE, 'cadena'), 'A14 la misma cadena da la misma firma');
t(f1 !== B.firmar('cta', LLAVE, 'cadena '), 'A15 un espacio de mas cambia la firma');
t(f1.indexOf(LLAVE) === -1, 'A16 LA LLAVE NO APARECE EN LA FIRMA');
// La llave de una cuenta de storage viene en base64 y hay que DECODIFICARLA
// antes de usarla como clave del HMAC. Tomarla como texto plano produce una
// firma que Azure rechaza con 403 y sin explicacion. Se fija contra un HMAC
// calculado aparte, para que el modo de decodificacion quede amarrado.
const esperada = 'SharedKey cta:' + require('crypto')
  .createHmac('sha256', Buffer.from(LLAVE, 'base64')).update('cadena', 'utf8').digest('base64');
eq(f1, esperada, 'A17 LA LLAVE SE DECODIFICA DESDE BASE64, no se usa como texto');

/* ── cadena de conexion ────────────────────────────────────────────────── */
// La llave es base64 y lleva '=' adentro: se corta en el PRIMER '=' y no en
// todos, o la llave sale truncada y todas las firmas fallan.
const CONN = 'DefaultEndpointsProtocol=https;AccountName=redtecsa;AccountKey=YWJjZA==;EndpointSuffix=core.windows.net';
eq(B.parseConn(CONN).account, 'redtecsa', 'C01 lee el nombre de la cuenta');
eq(B.parseConn(CONN).key, 'YWJjZA==', 'C02 LEE LA LLAVE COMPLETA, con sus signos igual');
eq(B.parseConn(CONN).suffix, 'core.windows.net', 'C03 lee el sufijo');
eq(B.parseConn(CONN).protocol, 'https', 'C04 lee el protocolo');
eq(B.parseConn('AccountName=x;AccountKey=y').suffix, 'core.windows.net', 'C05 sufijo por omision');
eq(B.parseConn('AccountName=x;AccountKey=y').protocol, 'https', 'C06 protocolo por omision');
eq(B.parseConn('').account, '', 'C07 cadena vacia no revienta');
eq(B.parseConn(null).key, '', 'C08 null tampoco');
eq(B.parseConn(' AccountName = x ; AccountKey = y ').account, 'x', 'C09 tolera espacios alrededor');

let err = null;
try { B.configuracion('AccountName=x'); } catch (e) { err = e.message; }
t(/AccountName o AccountKey/.test(err || ''), 'C10 falla cerrado si falta la llave');
t((err || '').indexOf('=') === -1, 'C11 y el mensaje NO trae la cadena de conexion');
eq(B.configuracion(CONN).account, 'redtecsa', 'C12 con todo en orden devuelve la configuracion');

/* ── url ───────────────────────────────────────────────────────────────── */
eq(B.url(B.parseConn(CONN), 'redtec-store', 'pallet-verde.json'),
   'https://redtecsa.blob.core.windows.net/redtec-store/pallet-verde.json', 'D01 url del blob');
eq(B.url(B.parseConn(CONN), 'redtec-store'),
   'https://redtecsa.blob.core.windows.net/redtec-store', 'D02 url del contenedor, sin barra colgando');

/* ── listado XML ───────────────────────────────────────────────────────── */
const XML = `<?xml version="1.0"?><EnumerationResults><Blobs>
 <Blob><Name>respaldos/pv/2026-12-01T10-00-00-000Z.json</Name><Properties><Last-Modified>Tue, 01 Dec 2026 10:00:00 GMT</Last-Modified><Content-Length>120</Content-Length></Properties></Blob>
 <Blob><Name>respaldos/pv/2026-12-17T09-00-00-000Z.json</Name><Properties><Last-Modified>Wed, 17 Dec 2026 09:00:00 GMT</Last-Modified><Content-Length>340</Content-Length></Properties></Blob>
 <Blob><Name>respaldos/pv/2026-12-05T08-00-00-000Z.json</Name><Properties><Last-Modified>Sat, 05 Dec 2026 08:00:00 GMT</Last-Modified><Content-Length>200</Content-Length></Properties></Blob>
</Blobs></EnumerationResults>`;
const L = B.parsearListado(XML);
eq(L.length, 3, 'E01 encuentra los tres respaldos');
ig(L.map(x => x.id.slice(-29, -19)), ['2026-12-17', '2026-12-05', '2026-12-01'],
   'E02 EL MAS RECIENTE PRIMERO: de eso depende cual se poda');
eq(L[0].bytes, 340, 'E03 lee el tamaño');
eq(L[0].modificado, 'Wed, 17 Dec 2026 09:00:00 GMT', 'E04 lee la fecha');
ig(B.parsearListado(''), [], 'E05 un listado vacio da lista vacia');
ig(B.parsearListado('<EnumerationResults><Blobs/></EnumerationResults>'), [], 'E06 sin blobs tambien');
ig(B.parsearListado(null), [], 'E07 null tambien');

/* ── sello de tiempo ───────────────────────────────────────────────────── */
const S = B.sello(Date.parse('2026-12-17T15:04:05.123Z'));
eq(S, '2026-12-17T15-04-05-123Z', 'F01 sin ":" ni "." para que sirva de ruta');
t(S.indexOf(':') === -1 && S.indexOf('.') === -1, 'F02 ningun caracter prohibido en un blob');
t(B.sello(Date.parse('2026-12-17T09:00:00Z')) < B.sello(Date.parse('2026-12-17T10:00:00Z')),
  'F03 ordenar por texto ordena por tiempo');
t(B.sello(Date.parse('2026-01-05T00:00:00Z')) < B.sello(Date.parse('2026-12-05T00:00:00Z')),
  'F04 tambien entre meses, porque el mes va con dos digitos');

/* ── identidad y roles del portal ──────────────────────────────────────── */
const comoCabecera = o => ({ headers: { 'x-ms-client-principal': Buffer.from(JSON.stringify(o)).toString('base64') } });
eq(B.principal(comoCabecera({ userDetails: 'a@b.cl', userRoles: ['authenticated', 'comercial'] })).userDetails,
   'a@b.cl', 'G01 lee el usuario del portal');
eq(B.principal({ headers: {} }), null, 'G02 sin cabecera es anonimo');
// Algunos entornos entregan las cabeceras en mayusculas; si solo se mira la
// minuscula, el usuario llega como anonimo y se le niega su propio permiso.
eq(B.principal({ headers: { 'X-MS-CLIENT-PRINCIPAL':
     Buffer.from(JSON.stringify({ userDetails: 'a@b.cl', userRoles: ['comercial'] })).toString('base64') }
   }).userDetails, 'a@b.cl', 'G02b tambien lee la cabecera en mayusculas');
eq(B.principal({ headers: { 'x-ms-client-principal': 'no-es-base64-valido-$$$' } }), null,
   'G03 una cabecera corrupta es anonimo, no una excepcion');
eq(B.principal(null), null, 'G04 sin request tampoco revienta');

ig(B.rolesDe('admin,comercial'), ['admin', 'comercial'], 'G05 parte los roles');
ig(B.rolesDe(' Admin , COMERCIAL '), ['admin', 'comercial'], 'G06 normaliza caja y espacios');
ig(B.rolesDe('', 'admin'), ['admin'], 'G07 usa el valor por omision si viene vacio');
ig(B.rolesDe('a,,b'), ['a', 'b'], 'G08 descarta los vacios');
ig(B.rolesDe(null, null), [], 'G09 sin nada da lista vacia');

const P = { userDetails: 'x', userRoles: ['authenticated', 'Comercial'] };
t(B.tieneRol(P, ['admin', 'comercial']), 'G10 reconoce el rol sin importar la caja');
t(!B.tieneRol(P, ['admin', 'finanzas']), 'G11 rechaza a quien no lo tiene');
t(!B.tieneRol(null, ['admin']), 'G12 un anonimo nunca pasa');
t(!B.tieneRol(P, []), 'G13 sin roles permitidos no pasa nadie');
t(!B.tieneRol({ userDetails: 'x' }, ['admin']), 'G14 un principal sin roles tampoco');
t(!B.tieneRol({ userRoles: ['authenticated'] }, ['admin', 'comercial']),
  'G15 ESTAR AUTENTICADO NO ALCANZA para escribir');

console.log('\n' + ok + ' ok · ' + mal + ' fallas');
process.exit(mal ? 1 : 0);
