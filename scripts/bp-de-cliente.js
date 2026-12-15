// ============================================================================
//  scripts/bp-de-cliente.js  ·  ¿Cuál es el bpId de un cliente?
//
//    node scripts/bp-de-cliente.js kunstmann [dias]
//
//  SÓLO LEE. No escribe nada, no consulta a Redlink y no gasta tráfico del
//  portal: el bpId ya está en nuestros propios blobs. `redlink-fetch.traducir`
//  mapea `bpOrigenId` y `bpDestinoId` como campos de primer nivel de cada fila,
//  al lado del nombre, así que basta recorrer unos días del cold store.
//
//  Para qué sirve: para acotar un refresco a UN cliente
//  (REDLINK_BP=<id> node backfill/backfill-operaciones.js ... --fusionar),
//  que es lo que se hace cuando logística reprocesa un cliente en meses viejos
//  y volver a leer el histórico entero sería absurdo.
//
//  Credenciales SÓLO del entorno (OS_STORAGE_CONN) y nunca se imprimen.
// ============================================================================
'use strict';

const CONN      = process.env.OS_STORAGE_CONN;
const CONTAINER = process.env.OS_OPS_CONTAINER || 'redtec-os-operaciones';
const PREFIJO   = 'operaciones/';

/* Para comparar nombres: sin tildes, sin mayúsculas y sin espacios de más.
   Escrito con el escape ASCII a propósito — en este repo ya se perdió un
   rango de combinantes al escribir el archivo desde otra herramienta. */
const norm = (s) => String(s === null || s === undefined ? '' : s)
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim();

/* ── el núcleo, puro y probable sin red ───────────────────────────────────
   Junta nombre + bpId por los DOS lados de la operación: en transferencias y
   retiros el dueño de los pallets es el origen, pero en emisiones es el
   destino, así que mirar un solo lado deja fuera a medio maestro. */
function acumular(filas, mapa) {
  const m = mapa || new Map();
  for (const f of (filas || [])) {
    if (!f) continue;
    for (const [nombre, id, lado] of [
      [f.clienteOrigenStr,  f.bpOrigenId,  'origen'],
      [f.clienteDestinoStr, f.bpDestinoId, 'destino'],
    ]) {
      const n = norm(nombre);
      // Sin id no sirve de nada, y sin nombre no hay cómo buscarlo.
      if (!n || id === null || id === undefined || id === '') continue;
      const clave = String(id) + '|' + n;
      const prev = m.get(clave);
      if (prev) { prev.veces++; prev.lados.add(lado); }
      else m.set(clave, { bp: String(id), nombre: String(nombre).trim(),
                          veces: 1, lados: new Set([lado]),
                          folio: f.nroPedido || '' });
    }
  }
  return m;
}

function buscar(mapa, texto) {
  const q = norm(texto);
  const out = [];
  for (const v of mapa.values()) if (!q || norm(v.nombre).indexOf(q) >= 0) out.push(v);
  // Más visto primero: si un nombre aparece en 3 filas y otro en 900, el
  // segundo es el cliente y el primero casi siempre es un typo del maestro.
  out.sort((a, b) => b.veces - a.veces || a.nombre.localeCompare(b.nombre));
  return out;
}

const restar = (fecha, n) =>
  new Date(Date.parse(fecha + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);

module.exports = { norm, acumular, buscar, restar };

/* ── cableado ─────────────────────────────────────────────────────────── */
if (require.main === module) (async () => {
  const texto = process.argv[2] || '';
  const dias  = Math.max(1, parseInt(process.argv[3] || '30', 10) || 30);
  if (!texto) {
    console.error('Uso: node scripts/bp-de-cliente.js <texto del cliente> [dias]');
    process.exit(1);
  }
  // Falla cerrado NOMBRANDO la variable que falta, nunca su valor.
  if (!CONN) { console.error('Falta OS_STORAGE_CONN en el entorno.'); process.exit(1); }

  const { BlobServiceClient } = require('@azure/storage-blob');
  const cont = BlobServiceClient.fromConnectionString(CONN).getContainerClient(CONTAINER);

  const hoy = new Date().toISOString().slice(0, 10);
  const mapa = new Map();
  let leidos = 0;
  for (let i = 1; i <= dias; i++) {
    const f = restar(hoy, i);
    try {
      const dl = await cont.getBlobClient(PREFIJO + f + '.json').download();
      const txt = await new Promise((res, rej) => {
        let t = ''; dl.readableStreamBody.on('data', d => t += d);
        dl.readableStreamBody.on('end', () => res(t));
        dl.readableStreamBody.on('error', rej);
      });
      acumular((JSON.parse(txt) || {}).operaciones, mapa);
      leidos++;
    } catch (e) { /* día sin blob: se salta, no es una falla */ }
  }

  const res = buscar(mapa, texto);
  console.log(`\nLeidos ${leidos} de ${dias} dias · ${mapa.size} combinaciones nombre+bp\n`);
  if (!res.length) { console.log('Sin coincidencias para "' + texto + '".'); return; }
  console.log('BP'.padEnd(8) + 'VECES'.padStart(8) + '  LADO'.padEnd(18) + 'CLIENTE');
  for (const v of res.slice(0, 25)) {
    console.log(String(v.bp).padEnd(8) + String(v.veces).padStart(8) + '  ' +
                [...v.lados].join('+').padEnd(16) + v.nombre);
  }
  console.log('\nPara refrescar SOLO a ese cliente (PowerShell):');
  console.log("  $env:REDLINK_BP = '" + (res[0] ? res[0].bp : '<bp>') + "'");
  console.log('  node backfill/backfill-operaciones.js 2024-01-01 ' + hoy + ' --fusionar');
  console.log('  Remove-Item Env:\\REDLINK_BP');
})();
