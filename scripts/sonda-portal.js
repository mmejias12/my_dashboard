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
//    node scripts/sonda-portal.js --informe --desde 2026-12-04   solo ese periodo
//    node scripts/sonda-portal.js --formato              compresion y sangria, hoy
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
function rutaBlob(origen, cuando, intento) {
  const limpio = String(origen || 'sin-etiqueta').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);
  const cola = (intento && intento > 1) ? '-' + intento : '';
  return PREFIJO + limpio + '/' + cuando.slice(0, 7) + cola + '.jsonl';
}

// APPEND BLOB, no leer-modificar-escribir.
//
// MEDIDO antes de dejarla corriendo: a una muestra por minuto, releer el
// archivo del mes para reescribirlo con una linea mas da **230 GB de egreso
// del storage al mes**. En una discusion que trata justamente de trafico, la
// herramienta que mide no puede ser la que mas mueve. El append blob agrega
// el bloque sin descargar nada: cero egreso.
//
// Limite del formato: 50.000 bloques por blob. Un mes a una muestra por minuto
// son 44.640 — cabe, pero sin holgura. Si alguna vez se pasa, se sigue en un
// blob continuacion en vez de perder la muestra.
async function guardarBlob(linea, cuando, origen, intento) {
  const { BlobServiceClient } = require('@azure/storage-blob');
  const cli = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN)
    .getContainerClient(CONTENEDOR);
  await cli.createIfNotExists();
  const nombre = rutaBlob(origen, cuando, intento);
  const blob = cli.getAppendBlobClient(nombre);
  try {
    await blob.createIfNotExists({
      blobHTTPHeaders: { blobContentType: 'application/x-ndjson; charset=utf-8' }
    });
    await blob.appendBlock(linea, Buffer.byteLength(linea, 'utf8'));
    return nombre;
  } catch (e) {
    // Blob lleno (o ocupado por uno que no es append): seguir en el siguiente.
    const n = (intento || 1) + 1;
    if (n > 20) throw e;
    return await guardarBlob(linea, cuando, origen, n);
  }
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
function resumir(lineas, desde, hasta) {
  const porClave = {};
  for (const l of lineas) {
    let m; try { m = JSON.parse(l); } catch (e) { continue; }
    // Filtro por periodo: es lo que permite contrastar un dia contra otro.
    // "hoy anduvo bien" no se evalua mirando hoy, se evalua comparandolo.
    const dia = String(m.ts || '').slice(0, 10);
    if (desde && dia < desde) continue;
    if (hasta && dia > hasta) continue;
    for (const nombre in (m.destinos || {})) {
      const d = m.destinos[nombre] || {};
      const hora = String(m.ts).slice(0, 13);
      const clave = [m.origen || '-', nombre].join(' · ');
      porClave[clave] = porClave[clave] || { ttfb: [], espera: [], conexion: [], red: [], handshake: [], fallas: 0, n: 0, bytes: 0, porHora: {} };
      const g = porClave[clave];
      g.n++;
      // La sonda declara lo que ella misma bajo. Una herramienta que mide
      // trafico ajeno tiene que poder decir cuanto genero: si no, la primera
      // pregunta en la reunion es "y cuanto consume eso", y no hay respuesta.
      g.bytes += Number(d.bytes) || 0;
      // Una muestra fallida NO entra al ttfb: si entrara, una caida de 20 s se
      // promediaria como si el portal hubiera contestado, que es exactamente
      // la forma de mentir a favor del que mide.
      if (!d.ok || d.ttfb === null || d.ttfb === undefined) g.fallas++;
      else {
        g.ttfb.push(d.ttfb);
        // ESPERA = ttfb menos el costo de abrir la conexion. ES EL NUMERO QUE
        // IMPORTA y el unico comparable entre origenes.
        //
        // El ttfb crudo incluye DNS + TCP + TLS, o sea varios viajes de ida y
        // vuelta por la red. Medido desde un runner de GitHub esos viajes son
        // cientos de milisegundos; medido desde la LAN de REDTEC son unos
        // pocos. Comparar el ttfb crudo de adentro contra el de afuera diria
        // "afuera esta mas lento" SIEMPRE, por geografia, aunque el servidor
        // se comporte igual — y esa conclusion no se sostiene en una reunion.
        // Restando la conexion queda lo que el servidor tardo en contestar, que
        // es lo mismo se mida desde donde se mida.
        const conectar = (d.tls !== null && d.tls !== undefined) ? d.tls
                       : (d.tcp !== null && d.tcp !== undefined) ? d.tcp
                       : (d.dns !== null && d.dns !== undefined) ? d.dns : 0;
        g.conexion.push(conectar);
        g.espera.push(Math.max(0, d.ttfb - conectar));

        // ABRIR LA CONEXION SE PARTE EN DOS, y la division es el diagnostico:
        //
        //   red       = tcp - dns  ... el saludo TCP. Es UN viaje de ida y
        //               vuelta por la red, nada mas. Mide el CAMINO.
        //   handshake = tls - tcp  ... la negociacion TLS. Son dos viajes mas
        //               MAS el trabajo criptografico del servidor. Mide al
        //               SERVIDOR (y a cualquier intermedio que se meta).
        //
        // Las dos pasan por el mismo cable. Entonces, si la red se mantiene
        // plana mientras el handshake se dispara, el camino esta bien y lo que
        // no da abasto esta en la punta: CPU de TLS, cola de conexiones, o un
        // intermedio limitando. Esa distincion es la que separa "es la red" de
        // "es el servidor", y hasta ahora la estaba escondiendo sumando las dos.
        const hayDns = (d.dns !== null && d.dns !== undefined);
        const hayTcp = (d.tcp !== null && d.tcp !== undefined);
        const hayTls = (d.tls !== null && d.tls !== undefined);
        if (hayTcp && hayDns) g.red.push(Math.max(0, d.tcp - d.dns));
        if (hayTls && hayTcp) g.handshake.push(Math.max(0, d.tls - d.tcp));
        g.porHora[hora] = g.porHora[hora] || [];
        g.porHora[hora].push(Math.max(0, d.ttfb - conectar));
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
      // espera = servidor; conexion = red. El informe destaca la primera.
      p50: pct(g.espera, 0.5), p90: pct(g.espera, 0.9), p99: pct(g.espera, 0.99),
      max: g.espera.length ? Math.max.apply(null, g.espera) : null,
      // La conexion se informa con percentiles, no solo la mediana: MEDIDO el
      // 3-dic, la espera del servidor varia 1,1x mientras la conexion varia
      // 8,4x. Toda la lentitud esta aca, asi que esconder el maximo detras de
      // una mediana ocultaba justamente el hallazgo.
      bytes: g.bytes,
      conexion: pct(g.conexion, 0.5),
      conexion90: pct(g.conexion, 0.9),
      conexionMax: g.conexion.length ? Math.max.apply(null, g.conexion) : null,
      red:          pct(g.red, 0.5),
      redMax:       g.red.length ? Math.max.apply(null, g.red) : null,
      handshake:    pct(g.handshake, 0.5),
      handshakeMax: g.handshake.length ? Math.max.apply(null, g.handshake) : null,
      ttfb50: pct(g.ttfb, 0.5),
      porHora: horas
    };
  }
  return salida;
}

function informe(lineas, desde, hasta) {
  const r = resumir(lineas, desde, hasta);
  const out = [];
  if (desde || hasta) {
    out.push('PERIODO: ' + (desde || 'inicio') + ' a ' + (hasta || 'hoy'));
    // QUE HORAS CUBRE. Sin esto se comparan periodos que no son comparables:
    // el 3-dic se midio a las 15h UTC (mediodia de Chile) y el 4-dic a las 10h
    // (7 de la manana). Un servidor con la cola de conexiones saturada se ve
    // impecable a primera hora aunque no le hayan tocado nada, asi que la
    // mejora parecia real sin estar demostrada.
    const horas = new Set();
    for (const k of Object.keys(r)) for (const h of Object.keys(r[k].porHora)) horas.add(h.slice(11));
    const lista = [...horas].sort();
    out.push('HORAS CUBIERTAS (UTC): ' + (lista.length ? lista.join(' ') : 'ninguna'));
    out.push('  Al contrastar dos periodos, mirar que compartan horas: a distinta');
    out.push('  hora del dia la carga es otra y la comparacion no dice nada.');
    out.push('');
  }
  out.push('                              |      ESPERA · el servidor |   CONEXIÓN · la red      |');
  out.push('origen · destino            n  f |   p50   p90   p99   max  |   p50   p90   max        |');
  out.push('---------------------------------+--------------------------+--------------------------+');
  for (const k of Object.keys(r)) {
    const g = r[k];
    const c = v => String(v === null ? '-' : v);
    out.push(
      k.padEnd(26) + String(g.n).padStart(4) + String(g.fallas).padStart(2) + ' |' +
      c(g.p50).padStart(6) + c(g.p90).padStart(6) + c(g.p99).padStart(6) + c(g.max).padStart(6) + '  |' +
      c(g.conexion).padStart(6) + c(g.conexion90).padStart(6) + c(g.conexionMax).padStart(6) + '        |');
  }
  out.push('');
  out.push('Abrir la conexión, partido en dos (p50 / máx):');
  out.push('origen · destino              red (el camino)    handshake TLS (la punta)');
  out.push('--------------------------------------------------------------------------');
  for (const k of Object.keys(r)) {
    const g = r[k];
    const c = v => String(v === null ? '-' : v);
    const fac = (a, b) => (a && b && a > 0) ? ' ' + (b / a).toFixed(1) + 'x' : '';
    out.push(k.padEnd(26) +
      (c(g.red) + ' / ' + c(g.redMax)).padStart(14) + fac(g.red, g.redMax).padEnd(8) +
      (c(g.handshake) + ' / ' + c(g.handshakeMax)).padStart(16) + fac(g.handshake, g.handshakeMax));
  }
  out.push('');
  out.push('  red = saludo TCP: UN viaje de ida y vuelta. Mide el CAMINO.');
  out.push('  handshake = negociación TLS: dos viajes más el trabajo del servidor.');
  out.push('  Las dos pasan por el mismo cable. Si la red se mantiene plana y el');
  out.push('  handshake se dispara, el camino está bien y lo que no da abasto está');
  out.push('  en la punta: CPU de TLS, cola de conexiones, o un intermedio limitando.');
  out.push('');
  out.push('COMPARAR LAS DOS MITADES. Si la espera se mantiene plana mientras la');
  out.push('  conexión se dispara, la aplicación está sana y lo que se degrada es el');
  out.push('  establecimiento de la conexión (handshake TLS, cola de conexiones,');
  out.push('  límite de un intermediario). Es un diagnóstico distinto y se arregla');
  out.push('  en otro lado.');
  out.push('');
  out.push('ESPERA (ms) = lo que tardó EL SERVIDOR en contestar, ya descontado el');
  out.push('  costo de abrir la conexión. Es el número que importa y el único');
  out.push('  comparable entre un origen y otro.');
  out.push('conexión (ms) = DNS + TCP + TLS, o sea la red. Desde afuera es alta por');
  out.push('  geografía; desde la LAN de REDTEC es baja. Comparar el ttfb crudo');
  out.push('  entre orígenes sin descontar esto da una conclusión falsa.');
  out.push('ttfb (ms) = p50 del total, para referencia.');
  out.push('');
  const totB = Object.keys(r).reduce((a, k) => a + (r[k].bytes || 0), 0);
  const totN = Object.keys(r).reduce((a, k) => a + (r[k].n || 0), 0);
  out.push('TRÁFICO GENERADO POR ESTA SONDA: ' + totB.toLocaleString('es-CL') + ' bytes (' +
    (totB / 1024).toFixed(1) + ' KB) en ' + totN + ' mediciones' +
    (totN ? ', ' + Math.round(totB / totN) + ' bytes por medición' : '') + '.');
  out.push('  Se declara a propósito: una herramienta que mide tráfico ajeno tiene');
  out.push('  que poder decir cuánto generó ella misma.');
  out.push('');
  out.push('Por hora (p90 de ESPERA) — cruzar con el horario de las corridas de REDTEC:');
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

/**
 * Comprueba las DOS condiciones que el informe le atribuye al servidor:
 * compresion HTTP y formato de la respuesta. Sin autenticarse.
 *
 * Usa el documento de configuracion de Keycloak porque es JSON de verdad y se
 * sirve sin credenciales: el API contesta 401 y el cuerpo de un 401 no dice
 * nada sobre como entrega los datos. Son dos servicios del MISMO servidor y
 * normalmente comparten la configuracion del front, pero NO es el mismo
 * endpoint que se factura: si se quiere verificar el API hay que mirar una
 * respuesta autenticada, y eso no lo hace esta sonda.
 */
function comprobarFormato(url, timeoutMs) {
  url = url || DESTINOS[1].url;
  return new Promise(resolve => {
    const t0 = Date.now();
    const mod = String(url).startsWith('http://') ? http : https;
    let req;
    try {
      req = mod.request(url, { method: 'GET', headers: {
        Accept: 'application/json',
        // Se declara que SI se acepta comprimido: si aun asi llega sin
        // comprimir, no es que el cliente no lo pidiera.
        'Accept-Encoding': 'gzip, deflate, br'
      } });
    } catch (e) { return resolve({ ok: false, error: String(e.message || e) }); }
    req.setTimeout(timeoutMs || 20000, () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.on('error', e => resolve({ ok: false, error: String(e.code || e.message || e) }));
    req.on('response', res => {
      const trozos = [];
      res.on('data', c => trozos.push(c));
      res.on('end', () => {
        const crudo = Buffer.concat(trozos);
        const cod = String(res.headers['content-encoding'] || '');
        // El cuerpo llega descomprimido por el runtime solo si se pide; aca no
        // se descomprime, asi que lo que se mide es lo que viajo.
        const texto = cod ? '' : crudo.toString('utf8');
        // Sangria: una respuesta compacta no tiene saltos de linea seguidos de
        // espacios. Solo se puede evaluar si el cuerpo vino en claro.
        const sangrado = texto ? /\n\s{2,}"/.test(texto) : null;
        resolve({
          ok: true, estado: res.statusCode, ms: Date.now() - t0,
          comprimido: !!cod, encoding: cod || null,
          bytes: crudo.length,
          declaraLargo: res.headers['content-length'] !== undefined,
          sangrado: sangrado,
          servidor: res.headers['server'] || null
        });
      });
      res.on('error', e => resolve({ ok: false, error: String(e.message || e) }));
    });
    req.end();
  });
}

module.exports = { medir, unaMuestra, informe, resumir, pct, rutaBlob, leerTodo,
                   comprobarFormato, DESTINOS };

/* ---- main ---------------------------------------------------------------- */
if (require.main === module) (async () => {
  const origen  = String(arg('origen', process.env.SONDA_ORIGEN || 'sin-etiqueta'));
  const veces   = entero(arg('repetir', '1'), 1);
  const cada    = entero(arg('cada', '60'), 60) * 1000;
  const timeout = entero(arg('timeout', '20'), 20) * 1000;
  const salida  = arg('salida', null);

  if (arg('formato', false)) {
    // La URL medida se imprime SIEMPRE, y es la que de verdad se midió: el
    // encabezado mostraba la de por omisión aunque se pasara --url, lo que en
    // un informe pegado a un correo diría que se midió el portal midiendo otra
    // cosa.
    const destino = typeof arg('url', null) === 'string' ? arg('url') : DESTINOS[1].url;
    const r = await comprobarFormato(destino, timeout);
    if (!r.ok) { console.error('No se pudo comprobar ' + destino + ': ' + r.error); process.exit(1); }
    console.log('Comprobación de formato · ' + destino + '\n');
    console.log('  HTTP            : ' + r.estado + '  (' + r.ms + ' ms)');
    console.log('  servidor        : ' + (r.servidor || 'no declarado'));
    console.log('  COMPRESIÓN      : ' + (r.comprimido
      ? 'SÍ — ' + r.encoding
      : 'NO (se pidió gzip, deflate, br y volvió sin comprimir)'));
    console.log('  Content-Length  : ' + (r.declaraLargo ? 'sí' : 'no (chunked)'));
    console.log('  SANGRÍA         : ' + (r.sangrado === null
      ? 'no evaluable (el cuerpo vino comprimido)'
      : (r.sangrado ? 'SÍ — el JSON viaja indentado' : 'no — formato compacto')));
    console.log('  bytes recibidos : ' + r.bytes.toLocaleString('es-CL'));
    console.log('\nLas dos condiciones del informe son "compresión apagada" y "JSON con');
    console.log('sangría". Si alguna cambió, acá se ve.');
    if (destino === DESTINOS[1].url) {
      console.log('Medido sobre el servicio de autenticación, que es el único que entrega');
      console.log('JSON sin credenciales. NO es el endpoint que se factura: para verificar');
      console.log('ese hay que mirar una respuesta autenticada.');
    }
    return;
  }

  if (arg('informe', false)) {
    let lineas;
    if (typeof salida === 'string' || !process.env.OS_STORAGE_CONN) {
      const f = typeof salida === 'string' ? salida : path.join(process.cwd(), 'sonda-portal.jsonl');
      if (!fs.existsSync(f)) { console.error('No existe ' + f); process.exit(1); }
      lineas = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    } else {
      lineas = await leerTodo();
    }
    const d1 = typeof arg('desde', null) === 'string' ? arg('desde') : null;
    const d2 = typeof arg('hasta', null) === 'string' ? arg('hasta') : null;
    console.log(informe(lineas, d1, d2));
    console.log(`\n(${lineas.length} muestras leídas)`);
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
