// api/m3link-viajes-proxy/index.js
// Proxy de viajes para Pagos SPOT y el semáforo gerencial. Cache in-memory 5 min.
//
// ── POR QUÉ CAMBIÓ (10-dic-2026) ───────────────────────────────────────────
//
// Esta Function pedía el rango COMPLETO en vivo. Con OPS_ORIGEN=redlink eso
// significa `/api/formheader/historico` en directo, y transportes-pagos suma al
// rango elegido un buffer de retiros de 30 días (RETIRO_BUFFER_DIAS), así que
// el piso de cualquier consulta son 31 días — aunque el usuario pida un solo
// día. Con REDLINK_TRAMO_DIAS=31 eso es un tramo entero.
//
// Medido contra producción el 10-dic: 7 días 12 s · 10 días 18 s · 14 días
// 26 s · un mes 500/timeout. O sea un tramo de 31 días está del orden de 60 s
// y el corte de Static Web Apps es a los 45 s: la Function muere antes de
// responder y el host devuelve 500. No falla con rangos largos — falla con
// TODOS, porque el piso ya no cabe. Eso es exactamente lo que reportó el área
// ("ya no lee nada").
//
// La causa de fondo no es nuestra: la misma consulta entraba en el presupuesto
// cuando el portal respondía rápido. Pero la salida sí es nuestra, y es la que
// ya se aplicó el 4-nov en shared/consulta-transporte.js: los días cerrados
// salen del almacén frío (que el backfill llena desde Redlink) y sólo la cola
// del día se pide en vivo. Un rango de tres meses deja de ser una descarga de
// cientos de MB del portal y pasa a ser lectura de blobs.
//
// EL MARGEN NO ES DECORATIVO, y es la razón de reusar consulta-transporte en
// vez de leer el frío a mano: el frío se archiva por fechaRequerida y esta
// vista PAGA por fechaConfirmacion. Un retiro requerido el 28 de septiembre y
// confirmado el 2 de octubre vive en el blob de septiembre. Ese módulo ya lee
// TRANSP_MARGEN_DIAS (45) a cada lado y está probado; duplicar la regla acá
// sería duplicar la forma de equivocarse.
//
// ── LO QUE NO CAMBIÓ, A PROPÓSITO ──────────────────────────────────────────
//
// El camino `rdt` queda INTACTO, con sus parámetros fechaInicial/fechaFinal.
// Motivo medido y ya documentado: con desde/hasta RDTOut respeta el 'desde' e
// ignora el 'hasta', y con fechaInicial/fechaFinal ignora el rango completo
// (ver el encabezado de shared/guias-fetch.js). Los dos juegos de parámetros
// NO devuelven el mismo conjunto. De acá cuelga lo que se le paga a los
// transportistas: cambiar el conjunto de filas sin que nadie lo pida es
// introducir una diferencia de plata por refactor.
//
// OJO CON ESO MISMO EN ESTE CAMBIO: el salto de rdt a redlink ya ocurrió solo
// el día que se conmutó OPS_ORIGEN, porque esta Function pregunta por el
// interruptor GLOBAL. El paso a frío es un tercer conjunto posible, así que se
// midió antes de conmutar con `scripts/comparar-viajes-fuente.js`.
//
// ── LO QUE DIO ESA MEDICIÓN · período 2026-11-01..30, corrido el 10-dic ────
//
//   fuente ACTUAL (Redlink en vivo): 35.419 filas · 105,7 MB del portal · 62,6 s
//   fuente NUEVA  (frío + cola viva): 67.751 filas ·   0 MB del portal · 26,0 s
//
//   Viajes que se pagarían: 4.847 contra 4.883, con 4.827 en ambas.
//   79 diferencias en total, y TODAS en transferencias:
//     · 56 sólo en la nueva — la actual no puede verlas, porque Redlink filtra
//       por horaIngreso y el buffer de 30 días no alcanza para un pedido
//       ingresado antes y confirmado dentro del período;
//     · 20 sólo en la actual, 16 de ellas Reversadas con 0 pallets;
//     ·  3 con el estado desfasado — en vivo Reconfirmada con pallets, en el
//       frío Reversada con 0, o sea el blob quedó atrás respecto del portal.
//   En emisión / retiro / devolución —lo que esta pantalla factura—: CERO.
//
//   Respuesta al navegador: 67.751 filas leídas → 38.697 en la ventana →
//   22,0 MB (74,0 MB sin recortar). El corte de Static Web Apps es a los 45 s.
//
// LO QUE ESTO NO DICE, y conviene tenerlo escrito: el grupo "Sin clasificar"
// de la prefactura —donde caen las transferencias— SÍ va a mostrar más viajes
// que antes. El monto a pagar no cambia; el conteo de ese grupo sí.
// ───────────────────────────────────────────────────────────────────────────

const https = require('https');

const ops   = require('../shared/ops-fetch.js');
const transp = require('../shared/consulta-transporte.js');

const API_HOST = 'apirdt1.azurewebsites.net';
const API_PATH = '/api/RDTOut/OpsXRangoFechas';
const TTL_MS = 5 * 60 * 1000; // 5 minutos
const FETCH_TIMEOUT_MS = 25000;

const entero = (v, def) => {
  const n = Number(v);
  return (v !== undefined && v !== '' && Number.isFinite(n) && n >= 0) ? n : def;
};

/* PROYECCIÓN DE CAMPOS. El contrato de RDT trae 50 campos por fila y esta
   vista usa 18. Con 212 días de frío (92 de rango + 30 de buffer + 45 de
   margen a cada lado) son del orden de 124.000 filas: mandarlas enteras son
   ~140 MB y vuelve a no caber en el corte de 45 s, ahora por tamaño de la
   respuesta en vez de por lentitud del portal — que es exactamente el techo
   que ya se midió en analisis-cliente (178.423 filas / 193,5 MB / 500).
   La lista son los 18 campos que la vista lee —verificados contra el archivo,
   no de memoria— más horaIngreso, que no se paga pero sirve para explicar por
   qué un viaje entró por el buffer. La primera prueba de test-viajes-proxy.js
   falla si alguien saca uno de los 18: el costo de un campo de más es
   despreciable y el de uno de menos es un número malo en una prefactura.
   `?crudo=1` devuelve todo, y es lo que usa el script de comparación.
   MEDIDO el 10-dic: la fila del frío (que ya viene sin _rl) pesa 1,09 KB y
   proyectada 0,69 KB con 24 campos. El ahorro de la proyección es modesto
   porque el bulto lo hacía _rl, que el frío ya suelta; el recorte por ventana
   de más abajo es el que mueve la aguja. */
const CAMPOS = [
  'nroPedido', 'dteNro', 'nroDocumento',
  'operacion', 'etapaOperacion',
  'cantidadSolicitada', 'cantidadDespachada', 'cantidadConfirmada',
  'fechaRequerida', 'fechaDespacho', 'fechaConfirmacion', 'horaIngreso',
  'patente', 'chofer', 'observacion',
  'clienteOrigenStr', 'clienteDestinoStr', 'bodegaOrigenStr', 'bodegaDestinoStr'
];

/* RECORTE POR VENTANA. El margen de 45 días a cada lado existe para ENCONTRAR
   la fila —un retiro requerido en agosto y confirmado en noviembre vive en el
   blob de agosto—, no para DEVOLVERLA. Medido el 10-dic sobre 2026-11-01..30:
   el frío entrega 67.751 filas de 114 días para un rango pedido de 60, o sea
   casi la mitad son margen que la vista descarta igual.
   Se conserva la fila si CUALQUIERA de sus tres fechas cae en la ventana
   pedida: por confirmación (lo que se paga), por requerida o por despacho (lo
   que alimentan los chips de diagnóstico de la vista). Una fila cuya única
   relación con el período es haber sido requerida dos meses antes y no haberse
   confirmado nunca no la usa nadie. */
function recortarVentana(filas, d1, d2) {
  const dentro = v => { const d = v ? String(v).slice(0, 10) : ''; return d >= d1 && d <= d2; };
  const out = [];
  for (const o of filas) {
    if (!o) continue;
    if (dentro(o.fechaConfirmacion) || dentro(o.fechaRequerida) || dentro(o.fechaDespacho)) out.push(o);
  }
  return out;
}

function proyectar(filas) {
  const out = new Array(filas.length);
  for (let i = 0; i < filas.length; i++) {
    const o = filas[i] || {};
    const p = {};
    for (const k of CAMPOS) if (o[k] !== undefined) p[k] = o[k];
    out[i] = p;
  }
  return out;
}

// ── camino rdt: el de siempre, sin tocar ───────────────────────────────────
function fetchM3Link(fechaInicial, fechaFinal, apiKey) {
  return new Promise((resolve, reject) => {
    const qs = `fechaInicial=${encodeURIComponent(fechaInicial)}&fechaFinal=${encodeURIComponent(fechaFinal)}`;
    const opts = {
      hostname: API_HOST,
      path: `${API_PATH}?${qs}`,
      method: 'GET',
      headers: {
        'X-Api-Key': apiKey,
        'Accept': 'application/json'
      },
      timeout: FETCH_TIMEOUT_MS
    };

    const req = https.request(opts, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`Upstream HTTP ${res.statusCode}: ${body.substring(0, 200)}`));
        }
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(new Error('Upstream returned non-JSON: ' + body.substring(0, 200)));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Upstream timeout after ${FETCH_TIMEOUT_MS}ms`));
    });
    req.on('error', err => reject(err));
    req.end();
  });
}

/* Enruta según el origen activo. Devuelve { filas, fuente } para que la
   respuesta pueda declarar de dónde salió: el que lee el número tiene que
   poder saberlo sin abrir el log. */
async function traerViajes(fechaInicial, fechaFinal, apiKey, origen, inyect) {
  if (origen === 'redlink') {
    const r = await (inyect && inyect.traerViajes
      ? inyect.traerViajes(fechaInicial, fechaFinal)
      : transp.traerViajes(fechaInicial, fechaFinal));
    return { filas: r.filas || [], fuente: r.fuente || {} };
  }
  const data = await fetchM3Link(fechaInicial, fechaFinal, apiKey);
  const arr = Array.isArray(data) ? data : (data.items || data.data || []);
  return { filas: arr, fuente: { origen: 'rdt', via: 'apirdt1 directo' } };
}

// Cache in-memory por instancia. La clave incluye el ORIGEN y si va proyectado:
// servir filas recortadas a quien pidió crudo (o al revés) sería peor que no
// cachear.
const cache = new Map();

module.exports = async function (context, req) {
  const fechaInicial = (req.query.fechaInicial || '').trim();
  const fechaFinal = (req.query.fechaFinal || '').trim();
  const crudo = String(req.query.crudo || '') === '1';

  if (!fechaInicial || !fechaFinal) {
    context.res = {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      body: { error: 'Faltan parámetros fechaInicial y fechaFinal (formato YYYY-MM-DD)' }
    };
    return;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaInicial) || !/^\d{4}-\d{2}-\d{2}$/.test(fechaFinal)) {
    context.res = {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      body: { error: 'Formato de fecha inválido (esperado YYYY-MM-DD)' }
    };
    return;
  }
  if (fechaFinal < fechaInicial) {
    context.res = {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      body: { error: 'fechaFinal es anterior a fechaInicial' }
    };
    return;
  }

  const origen = ops.origenActivo();

  const apiKey = process.env.REDTEC_API_KEY;
  if (origen === 'rdt' && !apiKey) {
    context.res = {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
      body: { error: 'REDTEC_API_KEY no configurada en Application Settings' }
    };
    return;
  }

  const cacheKey = `${origen}_${crudo ? 'crudo' : 'proy'}_${fechaInicial}_${fechaFinal}`;
  const cached = cache.get(cacheKey);
  const now = Date.now();

  const cabeceras = (extra) => Object.assign({
    'Content-Type': 'application/json',
    'X-Ops-Origen': origen,
    'Access-Control-Allow-Origin': '*'
  }, extra || {});

  if (cached && (now - cached.timestamp) < TTL_MS) {
    const ageSec = Math.floor((now - cached.timestamp) / 1000);
    context.log(`[CACHE HIT] ${cacheKey} (age=${ageSec}s, ${cached.data.length} viajes)`);
    context.res = {
      status: 200,
      headers: cabeceras({
        'X-Cache': 'HIT',
        'X-Cache-Age': `${ageSec}s`,
        'X-Cache-Expires-In': `${Math.floor((TTL_MS - (now - cached.timestamp)) / 1000)}s`,
        'X-Ops-Filas': String(cached.data.length),
        'X-Ops-Fuente': cached.fuenteTxt || ''
      }),
      body: cached.data
    };
    return;
  }

  context.log(`[CACHE MISS] ${cacheKey} → ${origen}`);
  const t0 = Date.now();

  try {
    const r = await traerViajes(fechaInicial, fechaFinal, apiKey, origen, module.exports._inyect);
    const enVentana = origen === 'redlink'
      ? recortarVentana(r.filas, fechaInicial, fechaFinal)
      : r.filas;
    const arr = crudo ? enVentana : proyectar(enVentana);
    const dt = Date.now() - t0;

    const f = r.fuente || {};
    const fuenteTxt = origen === 'redlink'
      ? `frio_dias=${f.frio_dias || 0} margen=${f.frio_margen_dias || 0} vivo_filas=${f.vivo_filas || 0}` +
        (f.error_frio ? ` error_frio=${String(f.error_frio).slice(0, 80)}` : '') +
        (f.error_vivo ? ` error_vivo=${String(f.error_vivo).slice(0, 80)}` : '')
      : 'apirdt1 directo';

    cache.set(cacheKey, { data: arr, timestamp: now, fuenteTxt });

    if (cache.size > 50) {
      for (const [k, v] of cache.entries()) {
        if ((now - v.timestamp) > TTL_MS) cache.delete(k);
      }
    }

    context.log(`[FETCH OK] ${cacheKey} en ${dt}ms (${arr.length} viajes · ${fuenteTxt})`);
    context.res = {
      status: 200,
      headers: cabeceras({
        'X-Cache': 'MISS',
        'X-Upstream-Time': `${dt}ms`,
        'X-Ops-Filas': String(arr.length),
        'X-Ops-Leidas': String(r.filas.length),
        'X-Ops-Proyectado': crudo ? 'no' : `si (${CAMPOS.length} campos)`,
        'X-Ops-Fuente': fuenteTxt
      }),
      body: arr
    };
  } catch (err) {
    context.log.error(`[FETCH ERROR] ${cacheKey}: ${err.message}`);

    // Mejor algo viejo que nada: la prefactura de ayer sirve, una pantalla en
    // blanco no.
    if (cached) {
      const ageSec = Math.floor((now - cached.timestamp) / 1000);
      context.log(`[STALE FALLBACK] cache expirado (age=${ageSec}s)`);
      context.res = {
        status: 200,
        headers: cabeceras({
          'X-Cache': 'STALE',
          'X-Cache-Age': `${ageSec}s`,
          'X-Ops-Filas': String(cached.data.length),
          'X-Upstream-Error': String(err.message).slice(0, 200)
        }),
        body: cached.data
      };
      return;
    }

    context.res = {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
      body: { error: 'Error consultando M3Link upstream', detail: err.message }
    };
  }
};

// Sólo para las pruebas: permite doblar la traída sin tocar el módulo.
module.exports._inyect = null;
module.exports._CAMPOS = CAMPOS;
module.exports._proyectar = proyectar;
module.exports._recortarVentana = recortarVentana;
module.exports._limpiarCache = () => cache.clear();
