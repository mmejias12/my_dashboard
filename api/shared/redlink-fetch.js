// ============================================================================
//  shared/redlink-fetch.js  ·  Cliente único de la API del portal (Holux) version 10-12-2026
//
//  Fuente ÚNICA para hablar con Redlink. La usan api/redlink-ops (el endpoint
//  explícito, para probar) y api/ops + shared/ops-fetch.js (el camino normal,
//  cuando el origen está conmutado). Si cada uno reimplantara el token y el
//  mapeo, los números se separarían de a poco y sin que nadie se entere — el
//  mismo criterio que ya está escrito en rollup-transferencias.js.
//
//  Credenciales: SÓLO por Application Settings. Nunca en el código.
// ============================================================================
'use strict';

const TOKEN_URL = process.env.REDLINK_TOKEN_URL ||
  'https://accounts.portalredtec.cl/realms/Redtec/protocol/openid-connect/token';
const API_BASE  = process.env.REDLINK_API_BASE || 'https://api.portalredtec.cl';
// El logout vive al lado del token en el mismo realm de Keycloak.
const LOGOUT_URL = process.env.REDLINK_LOGOUT_URL || TOKEN_URL.replace(/\/token$/, '/logout');
const CLIENT_ID = process.env.REDLINK_CLIENT_ID || 'apiportalredtec';
const BP_DEF    = process.env.REDLINK_BP || '433';
const TRAMO     = Math.max(1, parseInt(process.env.REDLINK_TRAMO_DIAS || '31', 10) || 31);

// ---- red: corte propio y reintentos -----------------------------------------
// POR QUE EXISTEN. El fetch de Node (undici) corta el cuerpo a los 300 s y el
// error que lanza dice solo "terminated": el motivo real viaja en e.cause y se
// perdia entero, asi que una conexion cortada por el otro lado y un servidor
// que tardo cinco minutos se veian IGUALES en el log de Actions. Con un corte
// propio mas corto el fallo llega acotado y con nombre.
//
// El reintento es para el corte de conexion, que es transitorio por definicion.
// NUNCA se reintenta un HTTP con codigo: un 400 o un 500 del portal se repiten
// igual y reintentarlos solo agrega carga al servidor del portal.
const TIMEOUT_MS  = Math.max(1000, parseInt(process.env.REDLINK_TIMEOUT_MS || '120000', 10) || 120000);
const REINTENTOS  = Math.max(0, parseInt(process.env.REDLINK_REINTENTOS || '2', 10) || 0);
const ESPERA_MS   = Math.max(0, parseInt(process.env.REDLINK_ESPERA_MS || '2000', 10) || 0);

const dormir = ms => new Promise(r => setTimeout(r, ms));

// ---- quien llama -----------------------------------------------------------
// MEDIDO el 3-dic en el access.log del portal: TODAS nuestras peticiones salen
// con User-Agent "node", o sea indistinguibles entre si. Cuando aparecio una
// consulta de 31 dias repetida cinco veces en tres minutos, no hubo forma de
// saber que componente la hacia: ni para nosotros, ni para ellos.
//
// Con un identificador por componente, el propio log del portal responde esa
// pregunta. Sirve de diagnostico y, en una discusion sobre quien consume que,
// deja a REDTEC completamente identificable en el registro del proveedor.
//
// Nunca lleva datos de nadie: solo el nombre del componente.
const AGENTE_BASE = 'm3link';
function agenteDe(etiqueta) {
  const e = String(etiqueta || process.env.REDLINK_AGENTE || 'desconocido')
    .replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 40);
  return AGENTE_BASE + '/' + e;
}

/**
 * Aplana la cadena de `cause` de un error de red en una linea legible.
 * Es LO QUE FALTABA: undici pone el motivo (UND_ERR_BODY_TIMEOUT, ECONNRESET,
 * "other side closed") en e.cause, y un `console.error(e.message)` lo tira a la
 * basura. Se exporta para poder probarlo sin red.
 */
function detalleCausa(e) {
  const partes = [];
  let c = e, vistos = 0;
  while (c && vistos < 5) {
    const cod = c.code || (c.cause && !c.cause.message ? '' : '');
    const txt = [cod, c.message].filter(Boolean).join(' ');
    if (txt && partes[partes.length - 1] !== txt) partes.push(txt);
    c = c.cause; vistos++;
  }
  return partes.join(' <- ');
}

// Un error de red (sin respuesta HTTP) se puede reintentar; uno con codigo, no.
function esDeRed(e) {
  if (!e) return false;
  if (e.httpStatus) return false;             // lo marcamos nosotros mas abajo
  const t = detalleCausa(e);
  return /terminated|aborted|timeout|ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|closed|fetch failed/i.test(t);
}

// ============================================================================
//  SESIONES DE KEYCLOAK · por que este bloque es como es
//
//  MEDIDO el 3-dic-2026 en la consola de Keycloak (realm Redtec → Sessions):
//  el usuario mmesias abria UNA SESION SSO NUEVA CADA MINUTO, todo el dia, y
//  desde varias IP a la vez (tres sesiones en 50 segundos a las 9:41). Ninguna
//  se cerraba. De comparacion, sapuser abria una cada 5 minutos, siempre desde
//  la misma IP: asi se ve un integrador que se porta bien.
//
//  LA CAUSA eran tres cosas de este archivo, las tres nuestras:
//    1. cada renovacion repetia grant_type=password. En Keycloak ESO ABRE UNA
//       SESION NUEVA; el refresh_token renueva LA MISMA. Un password grant por
//       minuto es una sesion por minuto.
//    2. nunca se llamaba al logout, asi que cada sesion quedaba viva hasta que
//       expirara sola.
//    3. la cache vivia en una variable de modulo, o sea POR PROCESO. La Function
//       escala, y cada instancia hacia su propio login.
//
//  ESTO NO EXPLICA LOS 10,4 TB de trafico que factura Uraniz — una respuesta de
//  token son ~2 KB y aun a una por minuto son ~90 MB al mes. Son dos problemas
//  distintos y conviene no mezclarlos: esto es carga de ESTADO en Keycloak
//  (lentitud), el trafico se mide en traerTramo con el contador de bytes.
// ============================================================================
let _tok = { valor: null, vence: 0, refresco: null, refrescoVence: 0, sesiones: 0, refrescos: 0 };
let _enVuelo = null;          // candado: N llamadas en paralelo = UN solo login

// ============================================================================
//  CONTADOR DE TRAFICO DEL PROCESO
//
//  POR QUE EXISTE. El 10-dic Holux mostro dos consultas nuestras con 708 y 661
//  repeticiones en un dia, 13,0 GB entre las dos, y no pudimos confirmarlo ni
//  desmentirlo con numeros propios: consultarRedlink ya devolvia bytes en su
//  resultado, pero shared/ops-fetch.js se queda solo con r.filas y lo tira. O
//  sea: el camino de las Functions —el anden, el calendario, los tableros—
//  nunca se midio, y los 44 GB/mes que habiamos informado contaban SOLO los
//  backfills programados. Subestimado nueve veces.
//
//  Este contador vive en el modulo, asi que cuenta TODO lo que sale por este
//  cliente, venga de donde venga, incluidos los reintentos y los cuerpos de
//  error: esos tambien bajaron por el cable y tambien se facturan.
//
//  Es por instancia y se reinicia cuando la Function recicla. No pretende ser
//  contabilidad: pretende que la proxima discusion sobre consumo tenga una
//  cifra nuestra al lado de la de ellos.
// ============================================================================
let _trafico = { llamadas: 0, fallidas: 0, bytes: 0, bytesRed: 0, desde: Date.now() };

function medir(m, opts) {
  _trafico.bytes    += m.bytes || 0;
  _trafico.bytesRed += m.bytesRed || 0;
  if (opts && opts.onMedida) opts.onMedida(m);
}

/* bytes    = JSON ya descomprimido, siempre disponible.
   bytesRed = content-length, lo que viajo por el cable. Hoy el portal responde
              sin gzip, asi que los dos coinciden; si algun dia lo habilitan,
              bytesRed es el que se factura. */
function estadoTrafico() {
  return { llamadas: _trafico.llamadas, fallidas: _trafico.fallidas,
           bytes: _trafico.bytes, bytesRed: _trafico.bytesRed,
           desde: _trafico.desde, ms: Date.now() - _trafico.desde };
}
function reiniciarTrafico() {
  _trafico = { llamadas: 0, fallidas: 0, bytes: 0, bytesRed: 0, desde: Date.now() };
}

// ---- cierre de sesion al apagarse ------------------------------------------
// MEDIDO el 10-dic en el Keycloak del portal: 22 sesiones abiertas del usuario
// mmesias, todas del cliente apiportalredtec, iniciadas entre 9:18 y 10:16 y
// desde 22 IP distintas. No son 22 personas: es UNA sesion por instancia de
// Function, que queda viva porque cerrarSesion() solo la llaman los procesos
// que terminan (backfill, rollups) y una Function no "termina", la reciclan.
//
// SIGTERM es la senal con la que el host apaga la instancia, y ahi si hay algo
// que hacer. A proposito NO se engancha 'beforeExit': en un host que sigue vivo
// puede dispararse entre pedidos, y cerrar la sesion ahi forzaria un
// grant_type=password nuevo en el pedido siguiente — o sea MAS sesiones, justo
// lo contrario. Mejor esfuerzo: cerrarSesion() nunca lanza.
let _hookSalida = false;
function registrarCierreAlSalir() {
  if (_hookSalida) return;
  _hookSalida = true;
  const cerrar = () => { try { cerrarSesion().catch(() => {}); } catch (e) {} };
  try {
    process.once('SIGTERM', cerrar);
    process.once('SIGINT', cerrar);
  } catch (e) { /* entorno sin senales: no es critico */ }
}

function faltantes() {
  return ['REDLINK_CLIENT_SECRET', 'REDLINK_USER', 'REDLINK_PASS'].filter(k => !process.env[k]);
}
function configurado() { return faltantes().length === 0; }

// Cuantas sesiones abrio y cuantas renovo este proceso. Es la medida de que el
// arreglo sirve: antes sesiones subia una por minuto, ahora sube una y punto.
function estadoToken() {
  return { sesiones: _tok.sesiones, refrescos: _tok.refrescos,
           tieneRefresco: !!_tok.refresco, vence: _tok.vence };
}

async function pedir(cuerpo) {
  const r = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(cuerpo)
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    const e = new Error('No se pudo obtener el token (HTTP ' + r.status + ') ' + t.slice(0, 120));
    e.httpStatus = r.status;
    throw e;
  }
  const j = await r.json();
  if (!j.access_token) throw new Error('El token vino sin access_token');
  return j;
}

function guardar(j) {
  _tok.valor   = j.access_token;
  _tok.vence   = Date.now() + ((j.expires_in || 60) - 15) * 1000;
  _tok.refresco = j.refresh_token || null;
  _tok.refrescoVence = j.refresh_token
    ? Date.now() + ((j.refresh_expires_in || 1800) - 30) * 1000
    : 0;
  return _tok.valor;
}

async function renovar() {
  // Primero el refresh: mantiene la MISMA sesion de Keycloak.
  if (_tok.refresco && Date.now() < _tok.refrescoVence) {
    try {
      const j = await pedir({
        client_id: CLIENT_ID,
        client_secret: process.env.REDLINK_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: _tok.refresco
      });
      _tok.refrescos++;
      return guardar(j);
    } catch (e) {
      // Un refresh rechazado (sesion cerrada del otro lado, clave rotada) no es
      // motivo para fallar: se cae al login, que es lo que habia antes.
      _tok.refresco = null; _tok.refrescoVence = 0;
    }
  }
  const j = await pedir({
    client_id: CLIENT_ID,
    client_secret: process.env.REDLINK_CLIENT_SECRET,
    grant_type: 'password',
    username: process.env.REDLINK_USER,
    password: process.env.REDLINK_PASS,
    scope: 'openid'
  });
  _tok.sesiones++;             // ESTA es la que abre sesion en Keycloak
  registrarCierreAlSalir();    // hay sesion que cerrar: engancha SIGTERM una vez
  return guardar(j);
}

async function token(forzar) {
  if (!forzar && _tok.valor && Date.now() < _tok.vence) return _tok.valor;
  // Candado: si ya hay una renovacion en curso, todos esperan la misma en vez
  // de abrir cada uno la suya. Sin esto, N pedidos en paralelo = N sesiones.
  if (_enVuelo) return await _enVuelo;
  _enVuelo = renovar().finally(() => { _enVuelo = null; });
  return await _enVuelo;
}

/**
 * Cierra la sesion en Keycloak. Mejor esfuerzo: NUNCA lanza, porque un proceso
 * que ya termino su trabajo no debe fallar por no poder despedirse. La llaman
 * los procesos que terminan (backfill, rollups); una Function que sigue viva
 * no la llama, ahi lo que sirve es el refresh.
 */
async function cerrarSesion() {
  const rt = _tok.refresco;
  _tok = { valor: null, vence: 0, refresco: null, refrescoVence: 0,
           sesiones: _tok.sesiones, refrescos: _tok.refrescos };
  if (!rt) return false;
  try {
    const r = await fetch(LOGOUT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: process.env.REDLINK_CLIENT_SECRET,
        refresh_token: rt
      }),
      signal: AbortSignal.timeout(15000)
    });
    return r.status >= 200 && r.status < 400;
  } catch (e) { return false; }
}

/* ---- fechas: la entrada es ISO; Redlink espera MM-dd-yyyy (americano) ----- */
const RE_ISO = /^\d{4}-\d{2}-\d{2}$/;
function validarIso(s, nombre) {
  if (!RE_ISO.test(String(s || ''))) throw new Error('Parámetro ' + nombre + ' debe venir como YYYY-MM-DD');
  const p = String(s).split('-').map(Number);
  const f = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  if (f.getUTCFullYear() !== p[0] || f.getUTCMonth() !== p[1] - 1 || f.getUTCDate() !== p[2])
    throw new Error('La fecha ' + nombre + ' no existe: ' + s);
  return f;
}
const dos = n => String(n).padStart(2, '0');
function aUS(f)  { return dos(f.getUTCMonth() + 1) + '-' + dos(f.getUTCDate()) + '-' + f.getUTCFullYear(); }
function aIso(f) { return f.getUTCFullYear() + '-' + dos(f.getUTCMonth() + 1) + '-' + dos(f.getUTCDate()); }
function tramos(desde, hasta, dias) {
  dias = dias || TRAMO;
  const out = [];
  let ini = new Date(desde.getTime());
  while (ini <= hasta) {
    let fin = new Date(ini.getTime() + (dias - 1) * 86400000);
    if (fin > hasta) fin = new Date(hasta.getTime());
    out.push({ desde: ini, hasta: fin });
    ini = new Date(fin.getTime() + 86400000);
  }
  return out;
}

/* ---- traducción Redlink -> contrato de RDT ------------------------------- */
const txt = v => (v === null || v === undefined) ? '' : String(v).trim();
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

function traducir(reg) {
  const det = (reg.formDdetalles && reg.formDdetalles[0]) || {};
  const tr  = (reg.formDtransportes && reg.formDtransportes[0]) || {};
  // La patente casi nunca está en la cabecera (3,3%): el grueso viaja en
  // transporte.patenteCliente (24,4%). Sin la cascada se pierde el 90%.
  const patente = txt(reg.patente) || txt(tr.camionPatente) || txt(tr.patenteCliente);
  const chofer  = txt(reg.choferNombre) || txt(tr.choferNombre) || txt(tr.nombreCliente);

  return {
    nroPedido:          reg.folio,
    dteNro:             txt(reg.folioDte) || null,
    // "Devolucion " llega CON espacio al final; sin el trim se rompe todo ===
    operacion:          txt(reg.servicioNombre),
    etapaOperacion:     txt(reg.formMetapaNombre),
    horaIngreso:        reg.fechaIngresoHora || reg.fechaIngreso || null,
    clienteOrigenStr:   txt(reg.bpOrigenNombre),
    bodegaOrigenStr:    txt(reg.bodegaOrigenNombre),
    clienteDestinoStr:  txt(reg.bpDestinoNombre),
    bodegaDestinoStr:   txt(reg.bodegaDestinoNombre),
    direccion:          txt(reg.direccion),
    // RDT manda 0 donde Redlink manda null; el espejo normaliza y el valor
    // crudo se conserva en recepcionCruda.
    cantidadSolicitada: num(reg.cantidad),
    cantidadDespachada: num(reg.despachado),
    cantidadConfirmada: num(reg.recepcion),
    cantidadPendiente:  num(reg.pendiente),
    fechaRequerida:     reg.fechaRequerida || null,
    fechaDespacho:      reg.fechaDespacho || null,
    fechaConfirmacion:  reg.fechaConfirmacion || null,
    nroCita:            txt(reg.cita) || txt(tr.cita) || null,
    tipoDocumento:      txt(reg.documentoNombre),
    nroDocumento:       txt(reg.documentoNumero),
    patente:            patente,
    chofer:             chofer,
    usuario:            txt(reg.usuarioIngresoNombre),
    observacion:        txt(reg.observacionOrigen),

    // ---- lo que Redlink agrega; claves nuevas, nadie se rompe por ellas ---
    formHeaderiD:       reg.formHeaderiD,
    contratoId:         reg.contratoId || null,
    servicioId:         reg.servicioId,
    formMetapaId:       reg.formMetapaId,
    bpId:               reg.bpId,
    bpOrigenId:         reg.bpOrigenId,
    bpDestinoId:        reg.bpDestinoId,
    bodegaOrigenId:     reg.bodegaOrigenId,
    bodegaDestinoId:    reg.bodegaDestinoId,
    confirmacionVeces:  reg.confirmacionVeces,
    recepcionAnterior:  det.recepcionAnterior,
    citaFecha:          tr.citaFecha || null,
    linkGuia:           reg.linkGuia || null,
    abierto:            reg.abierto,
    recepcionCruda:     (reg.recepcion === null || reg.recepcion === undefined) ? null : num(reg.recepcion),

    // ---- comerciales / SAP (promovidos arriba, fáciles de consultar) ------
    // No los usa ninguna vista HOY, pero con ellos arriba un KPI futuro los lee
    // directo (sin escarbar en _rl). Van crudos, igual que el aplanar viejo.
    itemCode:           det.itemCode,
    itemName:           det.itemName,
    precio:             det.precio,
    arriendo:           det.arriendo,
    linkFactura:        reg.linkFactura || null,
    sapObjType:         tr.sapObjType,
    sapDocEntry:        tr.sapDocEntry,
    sapDocNum:          tr.sapDocNum,
    folioGuiaDte:       tr.folioGuiaDte,
    enviadoSap:         tr.enviadoSap,

    // ---- registro Redlink COMPLETO (nada se pierde) -----------------------
    // Se guarda el reg crudo entero — incluye formDdetalles/formDtransportes
    // completos (todos los ítems/transportes, no solo el [0]) — para armar
    // cualquier KPI a futuro sobre "esta vista" sin tener que re-extraer de
    // Redlink. Las vistas lo ignoran; sólo ocupa espacio en el blob.
    _rl:                reg
  };
}

// Un intento: token, GET con corte propio, y el 401 de token vencido resuelto
// en el momento. Lo que falle acá vuelve clasificado (httpStatus si el portal
// contestó con código, sin httpStatus si fue la red).
async function unIntento(url, t, cortarEnMs, opts) {
  let tk = await token(false);
  const agente = agenteDe(opts && opts.agente);
  const pedir = clave => {
    _trafico.llamadas++;      // una peticion al portal, termine bien o mal
    return fetch(url, {
      headers: { Authorization: 'Bearer ' + clave, Accept: 'application/json',
                 'User-Agent': agente },
      signal: AbortSignal.timeout(cortarEnMs)
    });
  };
  let r = await pedir(tk);
  if (r.status === 401) {                      // el token pudo vencer a mitad de camino
    // El 401 tambien bajo por el cable; se cuenta antes de reintentar.
    const c401 = await r.text().catch(() => '');
    medir({ bytes: Buffer.byteLength(c401, 'utf8'), bytesRed: 0 }, opts);
    tk = await token(true);
    r = await pedir(tk);
  }
  if (!r.ok) {
    const cuerpo = await r.text().catch(() => '');
    // El cuerpo de un error TAMBIEN viajo por el cable y tambien se factura:
    // si no se cuenta, una racha de 500 se ve como trafico cero.
    medir({ bytes: Buffer.byteLength(cuerpo, 'utf8'), bytesRed: 0 }, opts);
    const e = new Error('Redlink respondió HTTP ' + r.status + ' en ' +
      aIso(t.desde) + '..' + aIso(t.hasta) + ' ' + cuerpo.slice(0, 150));
    e.httpStatus = r.status;
    throw e;
  }
  // CONTADOR DE BYTES. Se lee como texto y se parsea aca para poder medir
  // exactamente cuanto bajamos del portal: ese numero es el que responde si
  // REDTEC tiene algo que ver con los 10,4 TB facturados, y hasta ahora no lo
  // teniamos. Dos medidas, porque NO son lo mismo:
  //   bytes    = lo que parseamos, o sea el JSON ya descomprimido
  //   bytesRed = content-length, que con gzip es lo que viajo POR EL CABLE
  // La facturacion de trafico se hace sobre lo segundo; el primero es el que
  // siempre esta disponible. Se informan los dos y se dice cual es cual.
  const texto = await r.text();
  const largoRed = Number(r.headers && r.headers.get ? r.headers.get('content-length') : 0) || 0;
  medir({ bytes: Buffer.byteLength(texto, 'utf8'), bytesRed: largoRed }, opts);
  let data;
  try { data = JSON.parse(texto); }
  catch (e) {
    const err = new Error('Redlink devolvio algo que no es JSON en ' +
      aIso(t.desde) + '..' + aIso(t.hasta) + ': ' + texto.slice(0, 120));
    err.httpStatus = r.status;
    throw err;
  }
  if (Array.isArray(data)) return data;
  return (data && (data.value || data.data)) || [];
}

async function traerTramo(bp, t, opts) {
  opts = opts || {};
  const url = API_BASE + '/api/formheader/historico/' + encodeURIComponent(bp) +
              '?fechainicio=' + aUS(t.desde) + '&fechafin=' + aUS(t.hasta);
  const intentos  = (opts.reintentos === undefined ? REINTENTOS : Math.max(0, opts.reintentos)) + 1;
  const cortarEn  = opts.timeoutMs || TIMEOUT_MS;
  const restante  = opts.restanteMs;            // presupuesto que queda, si hay
  const t0 = Date.now();
  let ultimo = null;

  for (let i = 1; i <= intentos; i++) {
    try {
      return await unIntento(url, t, cortarEn, opts);
    } catch (e) {
      ultimo = e;
      const reintentable = esDeRed(e) && i < intentos;
      // Reintentar solo si queda presupuesto: en una Function con un cliente
      // esperando, un reintento que no alcanza es peor que fallar rápido.
      const alcanza = !restante || (Date.now() - t0) + ESPERA_MS + 1000 < restante;
      if (!reintentable || !alcanza) break;
      await dormir(ESPERA_MS * i);
    }
  }

  // El mensaje nombra la ventana, el intento y EL MOTIVO REAL. Antes decía
  // "terminated" y nada más, que no alcanza para decidir si acortar el tramo
  // o si el portal está cortando la conexión.
  _trafico.fallidas++;
  const e = new Error('Redlink falló en ' + aIso(t.desde) + '..' + aIso(t.hasta) +
    ' tras ' + intentos + ' intento(s) en ' + (Date.now() - t0) + ' ms: ' +
    detalleCausa(ultimo));
  e.tramo = { desde: aIso(t.desde), hasta: aIso(t.hasta) };
  e.intentos = intentos;
  if (ultimo && ultimo.httpStatus) e.httpStatus = ultimo.httpStatus;
  e.cause = ultimo;
  throw e;
}

/**
 * Trae un rango completo, ya traducido al contrato de RDT.
 * @param desdeIso,hastaIso  'YYYY-MM-DD'
 * @param opts  { bp, presupuestoMs, crudo, onTramo }
 *   presupuestoMs: si se agota se LANZA un error que dice hasta dónde llegó.
 *   Nunca se devuelve una respuesta parcial que parezca completa.
 */
async function consultarRedlink(desdeIso, hastaIso, opts) {
  opts = opts || {};
  const faltan = faltantes();
  if (faltan.length) {
    const e = new Error('Faltan Application Settings: ' + faltan.join(', '));
    e.noConfigurado = true;
    throw e;
  }
  const desde = validarIso(desdeIso, 'fechaInicio');
  const hasta = validarIso(hastaIso, 'fechaFin');
  if (hasta < desde) throw new Error('fechaFin es anterior a fechaInicio');

  const bp = /^\d+$/.test(String(opts.bp || '')) ? String(opts.bp) : BP_DEF;
  const lista = tramos(desde, hasta, opts.tramoDias);
  const presup = opts.presupuestoMs;
  const t0 = Date.now();
  const medidas = [];
  let out = [];

  for (let i = 0; i < lista.length; i++) {
    if (presup && i > 0 && (Date.now() - t0) > presup) {
      const e = new Error('La consulta no alcanzó a completarse dentro del presupuesto de tiempo: ' +
        'se leyeron ' + i + ' de ' + lista.length + ' tramos (' + aIso(desde) + ' a ' +
        aIso(lista[i - 1].hasta) + ') en ' + (Date.now() - t0) + ' ms. Pedí una ventana más corta.');
      e.agotado = true; e.tramos = medidas;
      throw e;
    }
    const ti = Date.now();
    let bytes = 0, bytesRed = 0;
    /* EL CORTE DEL REQUEST NO PUEDE SOBREVIVIR AL PRESUPUESTO.
       Este era el agujero caro. El chequeo de arriba es `i > 0`, asi que el
       PRIMER tramo nunca se revisaba, y traerTramo caia a TIMEOUT_MS (120 s)
       porque el llamador pasa presupuestoMs pero no timeoutMs. Resultado medido
       el 10-dic en el log del portal: traerProgramadas, con presupuesto de 22 s,
       bajaba un tramo de 31 dias completo —16,4 MB, del orden de 70 s— y recien
       entonces lanzaba "agotado". El memo quedaba sin escribir, asi que no habia
       caché y la consulta se repetia a cada pasada del anden: 661 veces en un
       dia, 10,85 GB tirados a la basura.
       Con el corte acotado al presupuesto, un tramo que no cabe se ABORTA al
       llegar al limite en vez de bajarse entero para descartarlo despues. */
    const restanteMs = presup ? Math.max(0, presup - (Date.now() - t0)) : 0;
    const corteBase  = opts.timeoutMs || TIMEOUT_MS;
    const corteTramo = restanteMs ? Math.max(1000, Math.min(corteBase, restanteMs))
                                  : corteBase;
    const lote = await traerTramo(bp, lista[i], {
      reintentos: opts.reintentos,
      timeoutMs:  corteTramo,
      agente:     opts.agente,
      restanteMs: restanteMs,
      // Suma, no asignacion: si hubo reintentos, el portal nos mando el cuerpo
      // mas de una vez y ESO tambien se facturo. Medir solo el intento bueno
      // seria subestimar justo en el caso que nos conviene.
      onMedida: m => { bytes += m.bytes; bytesRed += m.bytesRed; }
    });
    medidas.push({ desde: aIso(lista[i].desde), hasta: aIso(lista[i].hasta),
                   registros: lote.length, ms: Date.now() - ti,
                   bytes: bytes, bytesRed: bytesRed });
    if (opts.onTramo) opts.onTramo(medidas[medidas.length - 1]);
    if (!opts.soloMedir) out = out.concat(lote);
  }
  const totBytes    = medidas.reduce((a, m) => a + (m.bytes || 0), 0);
  const totBytesRed = medidas.reduce((a, m) => a + (m.bytesRed || 0), 0);
  return { bp: bp, ms: Date.now() - t0, tramos: medidas,
           bytes: totBytes, bytesRed: totBytesRed,
           filas: opts.crudo ? out : out.map(traducir) };
}

module.exports = { consultarRedlink, traducir, tramos, aUS, aIso, validarIso,
                   faltantes, configurado, TRAMO, BP_DEF,
                   detalleCausa, esDeRed, traerTramo, TIMEOUT_MS, REINTENTOS,
                   cerrarSesion, estadoToken, LOGOUT_URL, agenteDe,
                   estadoTrafico, reiniciarTrafico };
