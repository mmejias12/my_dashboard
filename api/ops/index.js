// ============================================================================
//  api/ops  ·  Proxy a RDTOut (OpsXRangoFechas) CON snapshot histórico
//
//  Dos correcciones sobre la versión anterior:
//
//  1. NOMBRES DE PARÁMETRO. La función leía fechaInicio/fechaFin, pero el
//     informe de Transportes manda desde/hasta. Resultado: nunca se le envió un
//     rango real al API, siempre respondía su ventana por omisión y por eso
//     parecía que "ignoraba las fechas". Ahora se aceptan las dos formas.
//
//  2. RETENCIÓN. El API entrega una ventana móvil: lo que sale de ella no se
//     puede volver a pedir. Cada consulta guarda ahora un snapshot de los días
//     ya cerrados, y los días que el API ya no alcanza se sirven desde ese
//     snapshot. La historia se acumula sola con el uso normal del informe.
// ============================================================================

const https = require('https');
const cacheOps = require('../shared/cache-ops.js');
const RL = require('../shared/redlink-fetch.js');
const cold = require('../shared/cold-operaciones.js');

// ── INTERRUPTOR DE ORIGEN ───────────────────────────────────────────────────
// Las ocho vistas del m3link llaman a /proxy/ops y no saben de dónde sale el
// dato. Esa frontera ya existía, así que el cambio de proveedor se hace acá y
// no en las vistas. Application Setting:
//     OPS_ORIGEN = rdt      (por omisión) el API del proveedor, apirdt1
//     OPS_ORIGEN = redlink  la API directa del portal (Holux)
// Volver atrás es cambiar esa variable en el portal: no hay que desplegar.
// La respuesta SIEMPRE trae X-Ops-Origen, para que nadie tenga que adivinar
// mirando los números de dónde vinieron.
//
// NO hay respaldo automático a propósito: si Redlink falla con el origen
// conmutado, la vista falla y se ve. Caer en silencio a RDT escondería
// justamente lo que hay que vigilar durante la migración.
const ORIGEN_DEF = String(process.env.OPS_ORIGEN || 'rdt').toLowerCase() === 'redlink' ? 'redlink' : 'rdt';

/* ──────────────────────────────────────────────────────────────────────────
   RECORTE EN EL SERVIDOR · ?cliente= y ?campos=

   El año completo son ~178 mil filas y 193 MB de JSON: medido el 3-nov-2026,
   la misma consulta tardó 22 s una vez y 35 s otra, y el año calendario
   entero no volvió en 42 s. Con el corte de 45 s de la Function, a ese tamaño
   pasar o no pasar es suerte — y cuando no pasa, el que mira la pantalla ve
   un 500 sin explicación.

   La vista "Análisis por cliente" es de UN cliente a la vez y usa 16 de los
   ~40 campos de cada fila, pero se bajaba el universo entero y filtraba en el
   navegador. Recortar acá, ANTES de serializar, es lo que vuelve viable el
   año: se arma el JSON sólo con lo que se pidió.

   · cliente= nombre exacto (sin distinguir mayúsculas ni espacios al borde).
     Calza contra clienteOrigenStr O clienteDestinoStr, que es el mismo
     criterio que usaba la vista: en emisiones el cliente va de destino y en
     retiros de origen.
   · campos= lista separada por comas. Lo que no exista en la fila no se
     inventa: simplemente no viaja.
   · flota=1 sólo lo que mueve un camión de REDTEC (REDTEC de un lado). Es el
     filtro del informe de Transportes, que hoy se baja el universo y descarta
     el 94% en el navegador.
   Sin ninguno de los tres, la respuesta queda EXACTAMENTE como antes. */
const _norm = (v) => String(v == null ? '' : v).trim().toUpperCase();

/* flota=1 — sólo las operaciones que mueve un camión de REDTEC.
   El informe de Transportes se baja el universo entero y descarta el 94% apenas
   lo recibe: de las 18.848 filas de un mes, 1.070 involucran a REDTEC (5,7%).
   Medido el 22-dic-2026 sobre noviembre: 20,5 MB contra 1,2 MB, diecisiete
   veces menos. Y es lo que decide si un año pasa o no pasa: sin esto son
   211.938 filas que el navegador tiene que parsear y sostener en memoria.
   El criterio es el mismo que ya aplica la vista: REDTEC de UN lado. Lo que la
   vista sigue haciendo por su cuenta es excluir los movimientos internos
   (pintura, reparación), porque esa lista vive allá y puede cambiar sin
   redesplegar la función. */
const esDeLaFlota = (o) => !!o && (/REDTEC/i.test(o.bodegaOrigenStr || '') ||
                                   /REDTEC/i.test(o.bodegaDestinoStr || ''));

function recortarSalida(filas, q) {
  const cli = _norm(q && q.cliente);
  const soloFlota = q && (q.flota === '1' || q.flota === 'true');
  const campos = String((q && q.campos) || '').split(',').map(c => c.trim()).filter(Boolean);
  if (!cli && !campos.length && !soloFlota) return filas;
  let out = filas;
  /* El filtro de flota va PRIMERO: así el resto trabaja sobre 1 de cada 17
     filas, y la proyección no tiene que recorrer el universo completo. */
  if (soloFlota) out = out.filter(esDeLaFlota);
  if (cli) out = out.filter(o => _norm(o && o.clienteOrigenStr) === cli ||
                                 _norm(o && o.clienteDestinoStr) === cli);
  if (campos.length) out = out.map(o => {
    const r = {};
    for (const c of campos) if (o && Object.prototype.hasOwnProperty.call(o, c)) r[c] = o[c];
    return r;
  });
  return out;
}

// ── INTERRUPTOR HOT/COLD (histórico desde NUESTRO storage) ──────────────────
// La API de Redlink es lenta (~8-19 s por tramo), así que pedir historia en
// vivo desde una vista no escala. Con OPS_COLD prendido, los días CERRADOS
// salen del blob redtec-os-operaciones (instantáneo) y sólo los últimos días se
// piden en vivo a Redlink. Apagado (por omisión), el endpoint no entra al
// camino cold y se comporta EXACTAMENTE como siempre.
//     OPS_COLD = operaciones   prende el histórico desde el blob
//     OPS_COLD_LIVE_DIAS = 2   (por omisión) días de cola viva (hoy + ayer)
//     OPS_COLD_MAX_VIVO_DIAS = 120  (por omisión) span máximo de rango que pide
//       cola viva. Más largo que eso se sirve SÓLO del blob: preguntarle hoy a
//       Redlink cuesta ~16 s, y en medio año o más esos 2 días no mueven la aguja,
//       mientras el tiempo ahorrado es justamente el margen contra el corte de 45 s.
//       Cuando se omite, la respuesta lo DICE (X-Ops-Vivo-Omitido y meta.vivo.omitido),
//       así nadie cree que vio el día de hoy cuando no lo vio.
// Requisito para prenderlo: que el blob ya esté en contrato RDT (re-backfill).
const COLD_ON = String(process.env.OPS_COLD || '').toLowerCase() === 'operaciones';
const COLD_LIVE_DIAS = Math.max(1, parseInt(process.env.OPS_COLD_LIVE_DIAS || '2', 10) || 2);
const COLD_MAX_VIVO_DIAS = Math.max(1, parseInt(process.env.OPS_COLD_MAX_VIVO_DIAS || '120', 10) || 120);

const API_HOST = 'apirdt1.azurewebsites.net';
const API_PATH = '/api/RDTOut/opsxrangofechas';

// La API Key se lee desde Application Settings de Azure Static Web Apps.
// Portal: Configuration -> Application settings -> REDTEC_API_KEY = m2s_live_...
//
// OJO: acá SÍ se deja el respaldo escrito, al revés que en el proxy del GPS.
// Este endpoint lo consumen varias páginas del portal, así que quitarlo antes
// de confirmar que la App Setting está cargada las rompería todas a la vez.
// Con ?diag=1 se puede comprobar de dónde viene la clave sin exponerla; una
// vez confirmada, se borra el literal de acá y queda como el del GPS.
// La clave estuvo en el repositorio, así que conviene rotarla igualmente.
const API_KEY_FALLBACK = 'm2s_live_ORA0CGEE3oowJ7gc2xYNqTOWmbYS8kMdD-l7hlAxvmE';
const API_KEY = process.env.REDTEC_API_KEY || API_KEY_FALLBACK;
const CLAVE_DE_SETTINGS = !!process.env.REDTEC_API_KEY;

// Presupuesto: Static Web Apps corta la función a los 45 s.
const BUDGET_MS = 36000;
let _t0 = 0;
const alcanzaTiempo = () => (BUDGET_MS - (Date.now() - _t0)) > 4000;

const CORS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type'
};

module.exports = async function (context, req) {
  if (req.method === 'OPTIONS') { context.res = { status: 200, headers: CORS, body: '' }; return; }

  _t0 = Date.now();
  const q = req.query || {};
  // ?origen= fuerza el origen de UNA consulta, para comparar los dos sin
  // tocarle la configuración a nadie. Ninguna vista lo usa.
  const pedido = String(q.origen || '').toLowerCase();
  const origen = (pedido === 'redlink' || pedido === 'rdt') ? pedido : ORIGEN_DEF;

  // Diagnóstico: confirma de dónde sale la clave y si hay storage, sin exponer
  // ningún valor.
  if (q.diag === '1' || q.diag === 'true') {
    context.res = { status: 200,
      body: JSON.stringify({
        ok: true,
        clave: CLAVE_DE_SETTINGS ? 'desde Application Settings' : 'RESPALDO ESCRITO EN EL CÓDIGO — cargar REDTEC_API_KEY y borrar el literal',
        clave_largo: API_KEY.length,
        storage_historico: cacheOps.hayStorage(),
        contenedor: cacheOps.CONTAINER,
        dias_vivos: cacheOps.DIAS_VIVOS,
        primer_dia_vivo: cacheOps.desdeVivo(),
        origen_por_defecto: ORIGEN_DEF,
        redlink_configurado: RL.configurado(),
        redlink_faltan: RL.faltantes(),
        redlink_tramo_dias: RL.TRAMO,
        redlink_bp: RL.BP_DEF,
        ops_cold: COLD_ON,
        cold_contenedor: cold.CONTAINER,
        cold_storage: cold.hayStorage(),
        cold_live_dias: COLD_LIVE_DIAS,
        cold_max_vivo_dias: COLD_MAX_VIVO_DIAS
      }), headers: Object.assign({'Content-Type':'application/json','X-Ops-Origen':origen}, CORS) };
    return;
  }

  // Se aceptan las dos convenciones: la del informe (desde/hasta) y la antigua.
  const d1 = q.desde || q.fechaInicio || '';
  const d2 = q.hasta || q.fechaFin    || '';

  const fDesde = String(d1).slice(0, 10);
  const fHasta = String(d2).slice(0, 10);
  const rangoValido = /^\d{4}-\d{2}-\d{2}$/.test(fDesde) && /^\d{4}-\d{2}-\d{2}$/.test(fHasta) && fDesde <= fHasta;

  // ── HOT/COLD: histórico desde el blob + cola viva de hoy (gateado) ──────────
  // Con OPS_COLD=operaciones: días cerrados desde redtec-os-operaciones (blob,
  // instantáneo) + los últimos COLD_LIVE_DIAS en vivo desde Redlink (misma
  // fuente que el blob). El solapamiento de la cola viva cubre el caso de que el
  // blob de ayer aún no esté escrito. Si CUALQUIER cosa del camino cold falla,
  // se cae al camino normal de abajo: nunca se devuelve una respuesta a medias.
  if (COLD_ON && rangoValido && cold.hayStorage()) {
    let coldResp = null;
    try {
      const hoy = hoyIsoCL();
      let liveDesde = addDiasIso(hoy, -(COLD_LIVE_DIAS - 1));
      if (liveDesde < fDesde) liveDesde = fDesde;
      const liveHasta = fHasta < hoy ? fHasta : hoy;      // no pedir futuro
      // Span del rango pedido. Si es más largo que COLD_MAX_VIVO_DIAS, la cola viva
      // se OMITE a propósito (el blob igual cubre hasta ayer) y queda declarado en
      // la respuesta. Así un año no paga los ~16 s de Redlink por 2 días.
      const spanDias = Math.round((Date.parse(fHasta + 'T00:00:00Z') - Date.parse(fDesde + 'T00:00:00Z')) / 86400000) + 1;
      const hayVentanaViva = liveHasta >= liveDesde;
      const pideVivo = hayVentanaViva && spanDias <= COLD_MAX_VIVO_DIAS;
      const vivoOmitido = hayVentanaViva && !pideVivo;
      // El blob cubre TODO el rango pedido (incluso días futuros con fechaRequerida
      // agendada); sólo la cola viva se pide aparte y gana en el dedup. Se topa en
      // fHasta: antes leía hasta AYER siempre, así que un rango pasado leía ~2 años
      // de blobs de más y reventaba el tiempo.
      const coldHasta = fHasta;

      // _rl (registro Redlink crudo) vive en el blob para KPIs del lado servidor,
      // pero NO viaja a la vista. CLAVE: se suelta POR DÍA al leer (sinRl), no al
      // final — acumular el _rl de un año entero revienta la memoria de la Function
      // (medido: ~9 meses caían con 500). Con ?full=1 se conserva (rango corto).
      const quiereFullC = q.full === '1' || q.full === 'true';

      // 1) histórico (blob) para los días cerrados
      let opsCold = [], diasCold = 0;
      if (coldHasta >= fDesde) {
        const rc = await cold.leerRango(cold.getContainer(), fDesde, coldHasta, { sinRl: !quiereFullC });
        opsCold = rc.ops; diasCold = rc.dias;
      }
      // 2) cola viva desde Redlink (misma fuente que el blob)
      let opsVivo = [];
      if (pideVivo) {
        const r = await RL.consultarRedlink(liveDesde, liveHasta,
          { presupuestoMs: BUDGET_MS - 6000, agente: 'ops-colaviva' });
        opsVivo = r.filas;
        if (!quiereFullC) for (const o of opsVivo) { if (o && o._rl !== undefined) delete o._rl; }
      }
      // 3) merge + dedup + recorte en UNA sola pasada. Antes se hacía
      // concat()+dedup()+filter(), o sea tres copias del arreglo completo; a 160k
      // filas (un año) cada copia extra acercaba el OOM. Lo vivo va primero, así
      // gana sobre el blob en el dedup (mismo criterio que cold.dedup: por nroPedido).
      const opsColdLen = opsCold.length, opsVivoLen = opsVivo.length;
      const vistosC = new Set();
      const enRangoC = o => cold.diasDeOp(o).some(f => f >= fDesde && f <= fHasta);
      const todasC = [];
      for (const fuente of [opsVivo, opsCold]) {
        for (const o of fuente) {
          const k = (o && o.nroPedido != null) ? String(o.nroPedido) : JSON.stringify(o);
          if (vistosC.has(k)) continue;
          vistosC.add(k);
          if (enRangoC(o)) todasC.push(o);
        }
      }
      opsCold = null; opsVivo = null;   // liberar las fuentes antes de serializar (un año pesa)

      const metaC = {
        ok: true, origen: 'cold+redlink', total: todasC.length,
        cold: { dias: diasCold, filas: opsColdLen, hasta: coldHasta, contenedor: cold.CONTAINER },
        vivo: { desde: liveDesde, hasta: liveHasta, filas: opsVivoLen,
                omitido: vivoOmitido, span_dias: spanDias, max_dias: COLD_MAX_VIVO_DIAS }
      };
      const quiereMetaC = q.meta === '1' || q.meta === 'true';
      /* El recorte va ANTES de serializar: ahí está la ganancia. X-Ops-Total
         sigue diciendo el universo del rango y X-Ops-Filas lo que de verdad
         viaja, para poder diagnosticar un filtro que no calzó. */
      const salidaC = recortarSalida(todasC, q);
      metaC.filas = salidaC.length;
      coldResp = {
        status: 200,
        headers: Object.assign({
          'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache',
          'X-Ops-Total': String(todasC.length), 'X-Ops-Filas': String(salidaC.length),
          'X-Ops-Origen': 'cold+redlink',
          'X-Ops-Cold-Dias': String(diasCold), 'X-Ops-Vivo-Filas': String(opsVivoLen),
          'X-Ops-Vivo-Omitido': String(vivoOmitido)
        }, CORS),
        body: JSON.stringify(quiereMetaC ? Object.assign({ data: salidaC }, metaC) : salidaC)
      };
    } catch (e) {
      if (context.log) context.log('OPS_COLD cayó a origen normal: ' + e.message);
      coldResp = null;
    }
    if (coldResp) { context.res = coldResp; return; }
  }

  // ── Cómo se comporta RDTOut, MEDIDO EN PRODUCCIÓN el 21-09-2026 ─────────
  //   · Respeta 'desde': pedirle junio trae desde junio.
  //   · IGNORA 'hasta': devuelve todo desde 'desde' hasta hoy.
  //   · Rechaza rangos de más de 180 días con RANGE_TOO_LARGE.
  // Por eso acá se trocea el rango y se filtra la respuesta: si no, pedir un
  // año devuelve 400 y pedir un mes devuelve cuatro.
  const MAX_DIAS_API = 170;   // margen bajo el tope de 180 del proveedor

  let vivas = [], errorApi = null, tramos = 0, tramosFallidos = 0;
  const trozos = trocear(fDesde, fHasta, rangoValido, MAX_DIAS_API);

  if (origen === 'redlink') {
    // Redlink SÍ respeta el 'hasta', al revés que RDTOut, así que el troceo y
    // el recorte posteriores no descartan nada: quedan igual por si se vuelve
    // atrás. El snapshot histórico se sigue sembrando igual, porque las filas
    // llegan ya traducidas al mismo contrato.
    if (!rangoValido) {
      context.res = { status: 400, headers: Object.assign({'Content-Type':'application/json','X-Ops-Origen':origen}, CORS),
        body: JSON.stringify({ ok:false, origen:origen,
          error:'Con el origen Redlink hay que mandar un rango válido (YYYY-MM-DD). ' +
                'RDTOut tenía una ventana por omisión; esta API no.' }) };
      return;
    }
    try {
      // Se le deja margen al presupuesto para que alcance a sembrar el caché
      // y a responder: el corte de Static Web Apps es a los 45 s.
      const r = await RL.consultarRedlink(fDesde, fHasta, { presupuestoMs: BUDGET_MS - 6000 });
      vivas = r.filas;
      tramos = r.tramos.length;
    } catch (e) {
      if (e.noConfigurado) {
        context.res = { status: 503, headers: Object.assign({'Content-Type':'application/json','X-Ops-Origen':origen}, CORS),
          body: JSON.stringify({ ok:false, origen:origen, error:'Servicio no configurado', detail:e.message }) };
        return;
      }
      errorApi = e.message;
      tramosFallidos = 1;
    }
  } else {
  for (const [ta, tb] of trozos) {
    if (tramos && !alcanzaTiempo()) { tramosFallidos += 1; break; }
    // El try va DENTRO del bucle: un tramo que falle no puede tirar abajo los
    // que ya se trajeron. Un rango largo devuelve lo que alcanzó y lo dice,
    // en vez de responder 502 y dejar al informe sin nada.
    try {
      const cuerpo = await fetchData(API_HOST, API_PATH + '?desde=' + encodeURIComponent(ta) + '&hasta=' + encodeURIComponent(tb));
      const j = JSON.parse(cuerpo);
      const filas = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : (j ? [j] : []));
      vivas = vivas.concat(filas);
      tramos++;
    } catch (err) {
      tramosFallidos++;
      if (!errorApi) errorApi = err.message;
    }
  }
  }
  vivas = cacheOps.dedup(vivas);

  // ── Qué cubrió realmente el API ──────────────────────────────────────────
  // No damos por hecho que respetó el rango: se mira qué fechas volvieron.
  // Si pedimos marzo y devolvió septiembre, hay que saberlo, no suponerlo.
  const fechasVivas = [];
  vivas.forEach(o => cacheOps.diasDeOp(o).forEach(f => fechasVivas.push(f)));
  fechasVivas.sort();
  // Dos preguntas distintas, que antes estaban mezcladas en una:
  //   · ¿devolvió SÓLO lo pedido?  (sin_datos_fuera_de_rango)
  //   · ¿devolvió TODO lo pedido?  (cubrio_todo_el_rango)
  // La segunda es la que delata una ventana móvil: pedimos 20 días y entrega
  // los últimos 10. Confundirlas hacía que el informe pareciera completo.
  const cobertura = {
    filas_api: vivas.length,
    primer_dia_api: fechasVivas[0] || null,
    ultimo_dia_api: fechasVivas[fechasVivas.length - 1] || null,
    rango_pedido: rangoValido ? (fDesde + '..' + fHasta) : null,
    sin_datos_fuera_de_rango: null,
    cubrio_todo_el_rango: null,
    dias_no_cubiertos: null
  };
  if (rangoValido && fechasVivas.length) {
    cobertura.sin_datos_fuera_de_rango =
      cobertura.primer_dia_api >= fDesde && cobertura.ultimo_dia_api <= fHasta;
    cobertura.cubrio_todo_el_rango =
      cobertura.primer_dia_api <= fDesde && cobertura.ultimo_dia_api >= fHasta;
    if (!cobertura.cubrio_todo_el_rango) {
      cobertura.dias_no_cubiertos =
        (cobertura.primer_dia_api > fDesde ? fDesde + '..' + restarDia(cobertura.primer_dia_api) : '') ||
        (cobertura.ultimo_dia_api < fHasta ? cobertura.ultimo_dia_api + '..' + fHasta : '');
    }
  }

  // ── Snapshot de los días cerrados que llegaron ───────────────────────────
  let sembrado = { guardados: [], yaEstaban: [] };
  if (cacheOps.hayStorage() && vivas.length) {
    try {
      sembrado = await cacheOps.sembrar(cacheOps.getContainer(), vivas, { alcanzaTiempo });
    } catch (e) { sembrado.error = e.message; }
  }

  // ── Completar con el histórico lo que el API ya no alcanza ───────────────
  let delCache = [], diasCache = 0;
  if (rangoValido && cacheOps.hayStorage()) {
    try {
      // Sólo se buscan en el caché los días cerrados que el API no cubrió.
      const faltaDesde = fDesde;
      const faltaHasta = (cobertura.primer_dia_api && cobertura.primer_dia_api > fDesde)
        ? restarDia(cobertura.primer_dia_api) : null;
      if (faltaHasta && faltaHasta >= faltaDesde) {
        const lect = await cacheOps.leerRango(cacheOps.getContainer(), faltaDesde, faltaHasta);
        delCache = lect.ops; diasCache = lect.dias_cache;
      }
    } catch (e) { /* el caché nunca rompe la respuesta */ }
  }

  let todas = cacheOps.dedup(delCache.concat(vivas));

  // El API ignora 'hasta', así que el recorte al rango pedido se hace acá.
  // Una operación entra si CUALQUIERA de sus fechas cae dentro: es el mismo
  // criterio con que el informe la cruza contra una parada.
  let recortadas = 0;
  if (rangoValido) {
    const antes = todas.length;
    todas = todas.filter(o => cacheOps.diasDeOp(o).some(f => f >= fDesde && f <= fHasta));
    recortadas = antes - todas.length;
  }

  // Con datos parciales se responde 200 y se informa el problema: media
  // respuesta útil vale más que un error total.
  if (errorApi && !todas.length) {
    context.res = { status: 502, headers: Object.assign({'Content-Type':'application/json','X-Ops-Origen':origen}, CORS),
      body: JSON.stringify({ ok:false, origen:origen, error:'Proxy error', detail: errorApi }) };
    return;
  }

  // COMPATIBILIDAD: por omisión se devuelve el MISMO arreglo suelto de antes.
  // Otras páginas del portal consumen este endpoint y algunas hacen j.map(...)
  // directo; cambiarles la forma de la respuesta las rompería en silencio.
  // El detalle del histórico va en cabeceras, y con ?meta=1 en el cuerpo.
  const meta = {
    ok: true,
    origen: origen,
    total: todas.length,
    cobertura,
    tramos_api: tramos,
    tramos_fallidos: tramosFallidos,
    tramos_pedidos: trozos.length,
    filas_fuera_de_rango_descartadas: recortadas,
    historico: {
      dias_desde_cache: diasCache,
      filas_desde_cache: delCache.length,
      dias_guardados: sembrado.guardados.length,
      dias_ya_guardados: sembrado.yaEstaban.length,
      storage: cacheOps.hayStorage()
    },
    error_api: errorApi
  };
  const quiereMeta = q.meta === '1' || q.meta === 'true';
  // Igual que en el camino cold: sólo el origen redlink trae _rl acá; RDTOut no.
  // Se recorta salvo ?full=1, dejando el camino por defecto (rdt) idéntico.
  const quiereFull = q.full === '1' || q.full === 'true';
  const salida = recortarSalida(
    (origen === 'redlink' && !quiereFull) ? todas.map(({ _rl, ...resto }) => resto) : todas, q);

  context.res = {
    status: 200,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Ops-Total': String(todas.length),
      'X-Ops-Filas': String(salida.length),
      'X-Ops-Desde-Cache': String(delCache.length),
      'X-Ops-Dias-Guardados': String(sembrado.guardados.length),
      'X-Ops-Api-Cubrio-Rango': String(cobertura.cubrio_todo_el_rango),
      'X-Ops-Origen': origen
    }, CORS),
    body: JSON.stringify(quiereMeta ? Object.assign({ data: salida }, meta) : salida)
  };
};

/* Se expone el recorte para poder probarlo sin levantar la Function ni Azure.
   Azure lee module.exports como el handler; una propiedad extra no lo molesta. */
module.exports.recortarSalida = recortarSalida;
module.exports.esDeLaFlota = esDeLaFlota;

/* Parte un rango en tramos que el proveedor acepte. Sin rango válido, un solo
   tramo con lo que venga (el API aplicará su ventana por omisión). */
function trocear(desde, hasta, valido, maxDias) {
  if (!valido) return [[desde, hasta]];
  const out = [];
  let ini = desde;
  while (ini <= hasta) {
    const d = new Date(ini + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + maxDias - 1);
    let fin = d.toISOString().slice(0, 10);
    if (fin > hasta) fin = hasta;
    out.push([ini, fin]);
    const sig = new Date(fin + 'T00:00:00Z');
    sig.setUTCDate(sig.getUTCDate() + 1);
    ini = sig.toISOString().slice(0, 10);
  }
  return out;
}

function restarDia(f) {
  const d = new Date(f + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// "Hoy" en zona Chile (los blobs se agrupan por fecha local, como la Action).
function hoyIsoCL() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }))
    .toISOString().slice(0, 10);
}
// Suma n días (puede ser negativo) a una fecha 'YYYY-MM-DD'.
function addDiasIso(f, n) {
  const d = new Date(f + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function fetchData(host, path) {
  return new Promise(function (resolve, reject) {
    const req = https.request({
      hostname: host, port: 443, path, method: 'GET',
      headers: { Accept: 'application/json', 'X-Api-Key': API_KEY }
    }, function (res) {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', function () {
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(body);
        else reject(new Error('API ' + res.statusCode + ': ' + body.substring(0, 200)));
      });
    });
    req.on('error', reject);
    req.setTimeout(25000, function () { req.destroy(); reject(new Error('Timeout')); });
    req.end();
  });
}
