// ============================================================================
//  scripts/sonda-portal.js  ·  Mide la latencia del portal SIN autenticarse
//
//  PARA QUE. En diciembre de 2026 Uraniz factura 10,4 TB de tráfico del
//  servidor del portal y se señala a la aplicación de REDTEC; en paralelo se
//  reporta el portal "lento". Las dos cosas se discuten con impresiones y una
//  anécdota ("ayer lo dejé abajo y seguía lento"). Esta sonda convierte la
//  anécdota en una serie: mide cada cuánto y cuánto demora el portal en
//  responder, de forma continua, y deja el dato guardado para graficarlo.
//
//  POR QUE NO SE AUTENTICA — y por qué eso NO le quita validez:
//    · un request sin token recibe 401, y el TIEMPO de ese 401 mide igual la
//      capacidad de respuesta del servidor: DNS, TCP, TLS y primer byte;
//    · no abre sesión en Keycloak (que es justamente el problema que estamos
//      corrigiendo), no consume credenciales y no baja datos;
//    · pesa unos pocos cientos de bytes por muestra. La sonda no puede ser
//      parte del problema que mide.
//
//  QUE MIDE, por separado, para poder decir DÓNDE está el atraso:
//    dns   · resolver el nombre
//    tcp   · abrir la conexión   (red / saturación)
//    tls   · negociar el cifrado (CPU del servidor)
//    ttfb  · primer byte         (la aplicación pensando)  <-- el que importa
//    total · todo
//
//  DÓNDE CORRERLA. Las dos, y la comparación es el diagnóstico:
//    · DESDE LA RED DE REDTEC (una máquina interna, Programador de tareas):
//      mide lo que de verdad siente la gente de REDTEC.
//    · DESDE AFUERA (GitHub Actions, o cualquier otro lado):
//      si está lento en los dos lados, el atraso es del servidor y no del
//      enlace de REDTEC. Ese es el cruce que cierra la discusión.
//  Por eso cada muestra lleva una etiqueta `origen` y las dos series se
//  guardan juntas.
//
//  USO
//    node scripts/sonda-portal.js                        una muestra y sale
//    node scripts/sonda-portal.js --repetir 55 --cada 60 55 muestras, 1 por min
//    node scripts/sonda-portal.js --origen redtec-lan    etiqueta de la serie
//    node scripts/sonda-portal.js --salida sonda.jsonl   archivo local
//    node scripts/sonda-portal.js --informe              lee y resume lo guardado
//
//  Si hay OS_STORAGE_CONN guarda en Blob (contenedor `redtec-os-hist`,
//  `sonda-portal/AAAA-MM.jsonl`); si no, escribe el archivo local y listo. Sin
//  credenciales del portal: esta sonda nunca las necesita.
// ============================================================================
'use strict';

const https = require('https');
const http  = require('http');
const fs    = require('fs');
const path  = require('path');

const DESTINOS = [
  // El API de datos: es el que importa para "está lento el sistema".
  { nombre: 'api',      url: process.env.SONDA_API_URL   || 'https://api.portalredtec.cl/api/formheader/historico/433' },
  // Keycloak: separa "la aplicación está lenta" de "el login está lento".
  { nombre: 'accounts', url: process.env.SONDA_ACC_URL   || 'https://accounts.portalredtec.cl/realms/Redtec/.well-known/openid-configuration' }
];

const CONTENEDOR = process.env.OS_HIST_CONTAINER || 'redtec-os-hist';
const PREFIJO    = 'sonda-portal/';

/* ---- argumentos ---------------------------------------------------------- */
function arg(nombre, def) {
  const i = process.argv.indexOf('--' + nombre);
  if (i === -1) return def;
  const v = process.argv[i + 1];
  return (v && !v.startsWith('--')) ? v : true;
}
const entero = (v, def) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : def; };

/* ---- una medición -------------------------------------------------------- */
// Se usa https.request y no fetch a propósito: fetch devuelve el total y nada
// más, y el total no distingue "la red está saturada" de "la aplicación está
// pensando". Los eventos del socket sí.
function medir(url, timeoutMs) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const marcas = {};
    let resuelto = false;
    const cerrar = extra => {
      if (resuelto) return; resuelto = true;
      resolve(Object.assign({
        ms:    Date.now() - t0,
        dns:   marcas.dns   !== undefined ? marcas.dns   : null,
        tcp:   marcas.tcp   !== undefined ? marcas.tcp   : null,
        tls:   marcas.tls   !== undefined ? marcas.tls   : null,
        ttfb:  marcas.ttfb  !== undefined ? marcas.ttfb  : null
      }, extra));
    };

    let req;
    try {
      // El modulo sale del protocolo de la URL: en produccion siempre https,
      // pero asi la sonda es probable contra un servidor local de verdad —
      // medir el ttfb exige una respuesta real, no un doble.
      const mod = String(url).startsWith('http://') ? http : https;
      req = mod.request(url, { method: 'GET', headers: { Accept: 'application/json' } });
    } catch (e) { return cerrar({ ok: false, error: String(e.message || e) }); }

    req.setTimeout(timeoutMs, () => { req.destroy(); cerrar({ ok: false, error: 'timeout ' + timeoutMs + ' ms' }); });

    req.on('socket', s => {
      s.on('lookup',        () => { marcas.dns = Date.now() - t0; });
      s.on('connect',       () => { marcas.tcp = Date.now() - t0; });
      s.on('secureConnect', () => { marcas.tls = Date.now() - t0; });
    });
    req.on('response', res => {
      marcas.ttfb = Date.now() - t0;
      let largo = 0;
      res.on('data', c => { largo += c.length; });
      res.on('end', () => cerrar({ ok: true, estado: res.statusCode, bytes: largo }));
      res.on('error', e => cerrar({ ok: false, estado: res.statusCode, error: String(e.message || e) }));
    });
    req.on('error', e => cerrar({ ok: false, error: String(e.code || e.message || e) }));
    req.end();
  });
}

async function unaMuestra(origen, timeoutMs) {
  const cuando = new Date().toISOString();
  const partes = {};
  for (const d of DESTINOS) partes[d.nombre] = await medir(d.url, timeoutMs);
  return { ts: cuando, origen: origen, destinos: partes };
}

/* ---- guardado ------------------------------------------------------------ */
// Append real: se lee lo que hay y se reescribe con la línea nueva al final.
// A una muestra por minuto el archivo del mes queda en pocos MB, y un append
// que pierde muestras cuando dos sondas escriben a la vez sería peor que esto.
// El nombre del blob lleva el ORIGEN. Guardar las dos series en el mismo
// archivo seria una carrera: esto es leer-y-reescribir, y la sonda de adentro
// (una por minuto) le borraria muestras a la de afuera sin avisar. Un archivo
// por origen y el informe los junta al leer.
function rutaBlob(origen, cuando) {
  const limpio = String(origen || 'sin-etiqueta').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);
  return PREFIJO + limpio + '/' + cuando.slice(0, 7) + '.jsonl';
}

async function guardarBlob(linea, cuando, origen) {
  const { BlobServiceClient } = require('@azure/storage-blob');
  const cli = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN)
    .getContainerClient(CONTENEDOR);
  await cli.createIfNotExists();
  const nombre = rutaBlob(origen, cuando);
  const blob = cli.getBlockBlobClient(nombre);
  let previo = '';
  try {
    const d = await blob.download();
    previo = await new Promise((res, rej) => {
      let b = ''; d.readableStreamBody.on('data', c => { b += c; });
      d.readableStreamBody.on('end', () => res(b)); d.readableStreamBody.on('error', rej);
    });
  } catch (e) { previo = ''; }
  const cuerpo = previo + linea;
  await blob.upload(cuerpo, Buffer.byteLength(cuerpo),
    { blobHTTPHeaders: { blobContentType: 'application/x-ndjson; charset=utf-8' } });
  return nombre;
}

async function guardar(muestra, salidaLocal) {
  const linea = JSON.stringify(muestra) + '\n';
  if (salidaLocal) { fs.appendFileSync(salidaLocal, linea); return salidaLocal; }
  if (process.env.OS_STORAGE_CONN) return await guardarBlob(linea, muestra.ts, muestra.origen);
  const def = path.join(process.cwd(), 'sonda-portal.jsonl');
  fs.appendFileSync(def, linea);
  return def;
}

/* ---- informe ------------------------------------------------------------- */
// Percentiles y no promedio: un promedio esconde justo los episodios de
// lentitud, que son lo que se está discutiendo.
function pct(arr, p) {
  if (!arr.length) return null;
  const o = arr.slice().sort((a, b) => a - b);
  return o[Math.min(o.length - 1, Math.floor(o.length * p))];
}
// resumir() devuelve DATOS; informe() los dibuja. Separados a proposito: una
// evidencia que solo existe como texto formateado no se puede verificar, y
// estas cifras van a una discusion con un proveedor.
function resumir(lineas) {
  const porClave = {};
  for (const l of lineas) {
    let m; try { m = JSON.parse(l); } catch (e) { continue; }
    for (const nombre in (m.destinos || {})) {
      const d = m.destinos[nombre] || {};
      const hora = String(m.ts).slice(0, 13);
      const clave = [m.origen || '-', nombre].join(' · ');
      porClave[clave] = porClave[clave] || { ttfb: [], fallas: 0, n: 0, porHora: {} };
      const g = porClave[clave];
      g.n++;
      // Una muestra fallida NO entra al ttfb: si entrara, una caida de 20 s se
      // promediaria como si el portal hubiera contestado, que es exactamente
      // la forma de mentir a favor del que mide.
      if (!d.ok || d.ttfb === null || d.ttfb === undefined) g.fallas++;
      else {
        g.ttfb.push(d.ttfb);
        g.porHora[hora] = g.porHora[hora] || [];
        g.porHora[hora].push(d.ttfb);
      }
    }
  }
  const salida = {};
  for (const k of Object.keys(porClave).sort()) {
    const g = porClave[k];
    const horas = {};
    for (const h of Object.keys(g.porHora).sort()) {
      horas[h] = { n: g.porHora[h].length, p90: pct(g.porHora[h], 0.9) };
    }
    salida[k] = {
      n: g.n, fallas: g.fallas, usadas: g.ttfb.length,
      p50: pct(g.ttfb, 0.5), p90: pct(g.ttfb, 0.9), p99: pct(g.ttfb, 0.99),
      max: g.ttfb.length ? Math.max.apply(null, g.ttfb) : null,
      porHora: horas
    };
  }
  return salida;
}

function informe(lineas) {
  const r = resumir(lineas);
  const out = [];
  out.push('origen · destino            n   fallas   ttfb p50   p90   p99   max');
  out.push('------------------------------------------------------------------');
  for (const k of Object.keys(r)) {
    const g = r[k];
    out.push(
      k.padEnd(26) + String(g.n).padStart(5) + String(g.fallas).padStart(8) +
      String(g.p50 === null ? '-' : g.p50).padStart(11) + String(g.p90 === null ? '-' : g.p90).padStart(6) +
      String(g.p99 === null ? '-' : g.p99).padStart(6) + String(g.max === null ? '-' : g.max).padStart(6));
  }
  out.push('');
  out.push('ttfb en ms = tiempo hasta el primer byte. Es la aplicación pensando.');
  out.push('');
  out.push('Por hora (p90 de ttfb) — cruzar con el horario de las corridas de REDTEC:');
  out.push('  intradía 09:07 11:07 13:07 15:07 17:07 19:07 21:07 23:07 UTC');
  out.push('  nocturno 06:13 09:13 11:13 UTC');
  for (const k of Object.keys(r)) {
    const horas = Object.keys(r[k].porHora);
    if (!horas.length) continue;
    out.push('  ' + k);
    for (const h of horas) out.push('    ' + h + 'h  ' + String(r[k].porHora[h].p90).padStart(6) + ' ms   n=' + r[k].porHora[h].n);
  }
  return out.join('\n');
}

// Junta las series de todos los origenes: ese cruce —adentro contra afuera—
// es el diagnostico, asi que el informe tiene que poder verlas de una vez.
async function leerTodo() {
  const { BlobServiceClient } = require('@azure/storage-blob');
  const cli = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN)
    .getContainerClient(CONTENEDOR);
  const lineas = [];
  for await (const b of cli.listBlobsFlat({ prefix: PREFIJO })) {
    const d = await cli.getBlobClient(b.name).download();
    const txt = await new Promise((res, rej) => {
      let s = ''; d.readableStreamBody.on('data', c => { s += c; });
      d.readableStreamBody.on('end', () => res(s)); d.readableStreamBody.on('error', rej);
    });
    for (const l of txt.split('\n')) if (l.trim()) lineas.push(l);
  }
  return lineas;
}

module.exports = { medir, unaMuestra, informe, resumir, pct, rutaBlob, leerTodo, DESTINOS };

/* ---- main ---------------------------------------------------------------- */
if (require.main === module) (async () => {
  const origen  = String(arg('origen', process.env.SONDA_ORIGEN || 'sin-etiqueta'));
  const veces   = entero(arg('repetir', '1'), 1);
  const cada    = entero(arg('cada', '60'), 60) * 1000;
  const timeout = entero(arg('timeout', '20'), 20) * 1000;
  const salida  = arg('salida', null);

  if (arg('informe', false)) {
    let lineas;
    if (typeof salida === 'string' || !process.env.OS_STORAGE_CONN) {
      const f = typeof salida === 'string' ? salida : path.join(process.cwd(), 'sonda-portal.jsonl');
      if (!fs.existsSync(f)) { console.error('No existe ' + f); process.exit(1); }
      lineas = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    } else {
      lineas = await leerTodo();
    }
    console.log(informe(lineas));
    console.log(`\n(${lineas.length} muestras)`);
    return;
  }

  console.log(`Sonda del portal · origen "${origen}" · ${veces} muestra(s) cada ${cada / 1000}s`);
  console.log('Sin autenticación: no abre sesión, no baja datos.\n');

  for (let i = 1; i <= veces; i++) {
    const m = await unaMuestra(origen, timeout);
    const linea = Object.keys(m.destinos).map(n => {
      const d = m.destinos[n];
      return d.ok ? `${n} ${d.estado} ttfb=${d.ttfb}ms tls=${d.tls}ms total=${d.ms}ms`
                  : `${n} FALLA ${d.error}`;
    }).join('   |   ');
    console.log(`${m.ts}  ${linea}`);
    const donde = await guardar(m, typeof salida === 'string' ? salida : null);
    if (i === 1) console.log(`(guardando en ${donde})\n`);
    if (i < veces) await new Promise(r => setTimeout(r, cada));
  }
})().catch(e => { console.error('Error:', e.message); process.exit(1); });
