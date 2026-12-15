// ============================================================================
//  backfill/backfill-operaciones.js  ·  M3DATA · dominio OPERACIONES (pool)
//
//  Baja las operaciones del pool DIRECTO desde la API productiva del portal
//  (Holux / Redlink) y las escribe a Azure Blob, un archivo por día. Reemplaza
//  la dependencia de M2LINK/RDTOut para este dominio.
//
//  El token, el troceo y el mapeo a contrato RDT viven en UN solo lugar:
//  api/shared/redlink-fetch.js (consultarRedlink → filas ya traducidas). Acá
//  NO se reimplanta nada de eso: así el backfill guarda EXACTAMENTE la misma
//  forma que sirven las vistas (/proxy/ops) y que lee el cold store
//  (shared/cold-operaciones.js). Si divergieran, al prender OPS_COLD las vistas
//  recibirían filas con otra forma y se romperían.
//
//  Fuente (dentro de redlink-fetch):
//    token : POST https://accounts.portalredtec.cl/realms/Redtec/.../token  (Keycloak)
//    datos : GET  https://api.portalredtec.cl/api/formheader/historico/433
//    BP 433 = REDTEC (todos los clientes).
//
//  Por qué ventana de 45 días en el diario: las operaciones quedan ABIERTAS y
//  su confirmación (recepcion/pendiente) llega tardía — la ventana de gracia de
//  transferencias es de 40 días. Releer 45 días hacia atrás y sobrescribir el
//  blob del día (idempotente, clave formHeaderiD) captura esas confirmaciones.
//
//  ──────────────────────────────────────────────────────────────────────────
//  EL MARGEN DE ENTRADA · por qué la consulta empieza ANTES que la escritura
//
//  Redlink filtra su histórico por horaIngreso (cuándo se INGRESÓ la operación)
//  y acá cada fila se archiva bajo su fechaRequerida (cuándo tiene que ocurrir).
//  Son dos fechas distintas y en emisiones se separan mucho: medido el 14-10-2026
//  sobre 3.052 operaciones reales, sólo 10 de 128 emisiones se ingresan el mismo
//  día; 16 van con 1 a 2 días de anticipación, 53 con 3 a 7, 47 con 8 a 30 y 2
//  con más de 30. Transferencias, traspasos y relocalización se ingresan el mismo
//  día casi siempre, y los retiros a lo más un par de días: por eso el defecto
//  sólo se notaba en emisiones.
//
//  Como guardarDia SOBRESCRIBE el blob entero, consultar y escribir el mismo
//  rango borraba de cada día toda operación ingresada ANTES de que abriera la
//  ventana. Medido en producción contra SAP: 59.892 emisiones perdidas sólo en
//  2026 (ene 15.749, ago 31.740, sep 12.403; feb a jul intactos), más ene-2024
//  15.862 y ene-2025 10.816 — siempre en los primeros días de cada rango, que
//  es justo donde muerde el borde.
//
//  El arreglo es pedirle a Redlink desde DESDE−MARGEN_DIAS y seguir escribiendo
//  sólo [DESDE..HASTA]. El margen tiene que cubrir la anticipación máxima: 60
//  días deja holgura sobre los 30 y tantos medidos.
//  ──────────────────────────────────────────────────────────────────────────
//
//  Uso:
//    npm i @azure/storage-blob          (ya lo instala la Action)
//    export OS_STORAGE_CONN="<conn del storage redtecos>"
//    export REDLINK_USER="<usuario>"
//    export REDLINK_PASS="<clave>"
//    export REDLINK_CLIENT_SECRET="<secret del cliente apiportalredtec>"
//    node backfill/backfill-operaciones.js 2026-08-18 2026-10-01   # rango
//    node backfill/backfill-operaciones.js                         # 45 días → hoy
//    OS_BACKFILL_MARGEN_DIAS=90 node backfill/backfill-operaciones.js ...  # más margen
//
//  Secrets que deben existir en el repo (Settings → Secrets and variables):
//    OS_STORAGE_CONN         (ya existe)
//    REDLINK_USER, REDLINK_PASS, REDLINK_CLIENT_SECRET   (ya existen)
//    REDLINK_CLIENT_ID       (opcional, default apiportalredtec)
//    OS_OPS_CONTAINER        (opcional, default redtec-os-operaciones)
// ============================================================================

const { BlobServiceClient } = require('@azure/storage-blob');
// Cliente único de Redlink: token + troceo + traducción al contrato RDT.
const RL = require('../api/shared/redlink-fetch.js');

const BP          = process.env.REDLINK_BP || '433';
const CONTAINER   = process.env.OS_OPS_CONTAINER || 'redtec-os-operaciones';
const PREFIJO     = 'operaciones/';
const DIAS_TRAMO  = Math.max(1, parseInt(process.env.OS_BACKFILL_TRAMO_DIAS || '31', 10) || 31);
const VENTANA_DIAS = 45;        // ventana del diario (cubre confirmaciones tardías)
// Días que la CONSULTA se adelanta al rango que se ESCRIBE. Ver el bloque del
// encabezado: sin esto el borde de entrada pierde las operaciones programadas con
// anticipación y, como el blob se sobrescribe, las pierde para siempre.
const MARGEN_DIAS = Math.max(0, parseInt(process.env.OS_BACKFILL_MARGEN_DIAS || '60', 10) || 0);

// ── fechas ──────────────────────────────────────────────────────────────────
function hoyChile() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
}
function iso(d) { return d.toISOString().slice(0, 10); }
function addDias(isoStr, n) { const d = new Date(isoStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); }

// Las fechas son los argumentos que NO son banderas, para que `--fusionar`
// pueda ir en cualquier posición sin correrle el lugar a las fechas.
const ARGS     = process.argv.slice(2);
const BANDERAS = ARGS.filter(a => a.startsWith('--'));
const FECHAS   = ARGS.filter(a => !a.startsWith('--'));
const FUSIONAR = BANDERAS.indexOf('--fusionar') >= 0;

const DESDE = FECHAS[0] || addDias(iso(hoyChile()), -VENTANA_DIAS);
const HASTA = FECHAS[1] || iso(hoyChile());

function fmt(n) { return Number(n).toLocaleString('es-CL'); }
function mb(n)  { return (Number(n) / 1048576).toFixed(1) + ' MB'; }

// ── blob ─────────────────────────────────────────────────────────────────────
function getContainer() {
  if (!process.env.OS_STORAGE_CONN) throw new Error('Falta OS_STORAGE_CONN');
  return BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN).getContainerClient(CONTAINER);
}
async function guardarDia(container, fecha, filas) {
  const payload = {
    fecha,
    operaciones: filas,
    _total: filas.length,
    _guardado: new Date().toISOString(),
    _contrato: 'rdt',          // filas en contrato RDT (traducir); mismo que las vistas
    _fuente: 'portalredtec/formheader/historico/' + BP + ' (via redlink-fetch)'
  };
  const body = JSON.stringify(payload);
  await container.getBlockBlobClient(`${PREFIJO}${fecha}.json`).upload(
    body, Buffer.byteLength(body),
    { blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' } }
  );
}

// ── recolección ───────────────────────────────────────────────────────────────
// Trae de Redlink todo lo que pueda tener fechaRequerida dentro de [desde..hasta]
// y lo pliega por día, deduplicando por formHeaderiD (un mismo pedido puede venir
// en dos tramos). `consultar` se inyecta en las pruebas para no tocar la red.
async function recolectar(desde, hasta, opts) {
  opts = opts || {};
  const consultar = opts.consultar || ((d, h) => RL.consultarRedlink(d, h, { bp: BP, agente: 'backfill-operaciones' }));
  const margen    = opts.margen === undefined ? MARGEN_DIAS : Math.max(0, opts.margen);
  const tramo     = Math.max(1, opts.tramo || DIAS_TRAMO);
  const log       = opts.log || (() => {});

  // Acá está todo el arreglo: la consulta arranca antes, la escritura no.
  const consultaDesde = addDias(desde, -margen);

  const porDia = {};   // fecha -> Map(formHeaderiD -> fila)
  // TODOS los formHeaderiD que Redlink devolvió en esta consulta, dentro y
  // FUERA del rango que se escribe. Es lo que hace posible fusionar sin
  // duplicar: si una operación se reprogramó a otro día, su id aparece acá y
  // la copia vieja del día original se puede soltar sabiendo que no se pierde.
  // Sólo guarda el id, no la fila: tres años de ids son decenas de MB, tres
  // años de filas no caben.
  const vistos = new Set();
  let leidas = 0, descartadas = 0, bytes = 0, bytesRed = 0;
  let ini = consultaDesde;
  while (ini <= hasta) {
    let fin = addDias(ini, tramo - 1); if (fin > hasta) fin = hasta;
    const r = await consultar(ini, fin);
    const filas = (r && r.filas) || [];
    leidas += filas.length;
    for (const fila of filas) {
      vistos.add(llave(fila.formHeaderiD));
      const fr = (fila.fechaRequerida || '').slice(0, 10) || 'sin-fecha';
      // Lo que cae fuera del rango pedido se suelta acá mismo: con 60 días de
      // margen encima, guardarlo para filtrarlo al final sería cargar en memoria
      // dos meses de operaciones que esta corrida no va a escribir.
      if (fr < desde || fr > hasta) { descartadas++; continue; }
      if (!porDia[fr]) porDia[fr] = new Map();
      porDia[fr].set(llave(fila.formHeaderiD), fila);
    }
    // El peso va en el log de cada tramo: sumado al final es exactamente lo que
    // REDTEC baja del portal, que es el numero que hay que poner sobre la mesa
    // cuando se discute de donde salen los TB facturados.
    bytes    += (r && r.bytes)    || 0;
    bytesRed += (r && r.bytesRed) || 0;
    log(`  ${ini} .. ${fin}  ${fmt(filas.length)} ops  ${mb((r && r.bytes) || 0)}  (${((r && r.ms ? r.ms : 0) / 1000).toFixed(1)}s)`);
    ini = addDias(fin, 1);
  }

  // Cuántas de las que SÍ se escriben venían de antes del rango: es la medida de
  // lo que rescata el margen, o sea exactamente lo que se perdía antes.
  let rescatadas = 0, totOps = 0;
  for (const f in porDia) for (const fila of porDia[f].values()) {
    totOps++;
    const ing = String(fila.horaIngreso || '').slice(0, 10);
    if (ing && ing < desde) rescatadas++;
  }
  return { porDia, vistos, consultaDesde, leidas, descartadas, rescatadas, totOps, bytes, bytesRed };
}

/* ── la guarda del modo: un rango ancho no corre a ciegas ────────────────── */

// POR QUÉ EXISTE, y no es paranoia: en la primera prueba de humo del driver de
// PowerShell la bandera `--fusionar` se desplegó LETRA POR LETRA por un arreglo
// de un solo elemento que PowerShell desenvolvió a string. node no vio ninguna
// bandera y la corrida de tres años habría salido sobrescribiendo. El error no
// se nota en la salida: los días se escriben igual, sólo que cortos.
//
// Así que la decisión no puede depender de que una bandera llegue bien. Un
// rango más ancho que la ventana del diario EXIGE decir el modo con todas las
// letras — `--fusionar` o `--sobrescribir` — y si no viene ninguno, no corre.
// El diario y las reparaciones de pocos días siguen funcionando sin cambiar
// nada, que es justo lo que no hay que romper.
function diasDeRango(desde, hasta) {
  const d0 = new Date(String(desde) + 'T00:00:00Z').getTime();
  const d1 = new Date(String(hasta) + 'T00:00:00Z').getTime();
  if (!isFinite(d0) || !isFinite(d1) || d1 < d0) return 0;
  return Math.round((d1 - d0) / 86400000) + 1;
}

function revisarModo(desde, hasta, banderas, ventana) {
  const b = banderas || [];
  const v = ventana === undefined ? VENTANA_DIAS : ventana;
  const dias = diasDeRango(desde, hasta);
  if (dias <= v) return { ok: true, dias: dias, motivo: '' };
  if (b.indexOf('--fusionar') >= 0 || b.indexOf('--sobrescribir') >= 0) return { ok: true, dias: dias, motivo: '' };
  return { ok: false, dias: dias, motivo:
    'el rango pedido son ' + dias + ' días y la ventana del diario es ' + v + '. ' +
    'Un rango así reescribe historia: cada día se sobrescribe COMPLETO, y un día que ' +
    'Redlink hoy devuelva corto queda corto para siempre.\n' +
    '  Para reprocesar sin perder nada:  --fusionar     (conserva lo que el origen ya no trae)\n' +
    '  Para sobrescribir de verdad:      --sobrescribir (hazlo sólo si sabes por qué)\n' +
    '  Para toda la historia, mejor:     .\\backfill\\historico-operaciones.ps1 (va por tramos y retoma)' };
}

// La clave de identidad de una operación, SIEMPRE como texto. El id llega como
// número desde Redlink y puede volver como número o como texto desde el blob
// según cómo se serializó: comparar 123 con '123' daría dos operaciones donde
// hay una, y la fusión duplicaría la fila en vez de refrescarla.
function llave(id) { return String(id === null || id === undefined ? '' : id); }

/* ── la fusión: reescribir el día sin perder lo que Redlink ya no trae ───── */

// POR QUÉ EXISTE. `guardarDia` sobrescribe el blob del día ENTERO, así que
// reprocesar es destructivo por diseño: si Redlink hoy devuelve menos filas que
// las que el blob ya tiene, la corrida deja el día peor que antes y no hay
// vuelta atrás. Eso está medido y no es teórico — `scripts/dias-sin-reconstruir.json`
// documenta el 2024-02-13, donde un retiro de 640 pallets de Walmart ya no está
// en el origen (se volvió a pedir con 60 y con 365 días de margen y las dos
// corridas devolvieron exactamente lo mismo).
//
// Para la ventana de 45 días del diario eso no importa: lo que no vuelve es
// porque se reprogramó, y sobrescribir es justo lo que lo mueve de día. Para
// una carga histórica de tres años SÍ importa, porque un día de 2024 que vuelva
// corto queda corto para siempre.
//
// LA REGLA, y la razón de que haga falta `vistos`:
//   · la operación que Redlink ubica HOY en este día          → entra (refresca el estado)
//   · la del blob que Redlink devolvió en OTRO día            → se suelta: se reprogramó,
//                                                               y su copia nueva ya quedó allá
//   · la del blob que Redlink NO devolvió en ninguna parte    → se CONSERVA
// Sin `vistos` la segunda y la tercera son indistinguibles, y conservar las dos
// dejaría la misma operación contada en dos días.
// QUE CAMBIO de verdad entre lo guardado y lo que Redlink dice hoy. Es la
// medida de si el reproceso sirve: una corrida que refresca 60.000 filas y no
// cambia ninguna es trafico puro. Y al reves, es el numero que se le puede
// mostrar a logistica — "se alinearon N transferencias" — en vez de pedirles
// que confien.
//
// Se miran los dos campos por los que reclamo Juan Carlos: la ETAPA (Anulada,
// Reversada, Reconfirmada) y la CANTIDAD CONFIRMADA. La etapa se compara
// normalizada, porque el renombre de Hollux (Transferencia Cerrada →
// Transferencia Confirmada, ver api/shared/etapas.js) es un cambio de rotulo y
// no del negocio: contarlo acá inflaría el resultado con 659 casos por tramo
// que no le sirven a nadie.
const normEtapa = (v) => String(v === null || v === undefined ? '' : v)
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim()
  .replace(/^transferencia cerrada$/, 'transferencia confirmada');

// EL CLIENTE DE UNA FILA, con UNA sola regla para todos los conceptos: el
// origen, salvo que el origen sea REDTEC —que es el caso de las emisiones— y
// ahí es el destino. Reproduce exactamente el mapa LADO de hist-clientes
// (transferencias y retiros por origen, emisiones por destino) sin tener que
// traducir el nombre del servicio a concepto, que es donde se cuelan las
// variantes nuevas: 'Emision 24 horas', 'Retiro LD', 'Trans Diferenciada'.
// En una transferencia cliente→retail ningún lado es REDTEC y gana el origen,
// que es el dueño de los pallets, igual que en el informe por cliente.
const esRedtec = (v) => /redtec/i.test(String(v === null || v === undefined ? '' : v));
function clienteDe(fila) {
  const o = String((fila && fila.clienteOrigenStr)  || '').trim();
  const d = String((fila && fila.clienteDestinoStr) || '').trim();
  if (o && !esRedtec(o)) return o;
  if (d && !esRedtec(d)) return d;
  return o || d || '(sin cliente)';
}

function queCambio(previa, nueva) {
  const ea = normEtapa(previa && previa.etapaOperacion);
  const eb = normEtapa(nueva && nueva.etapaOperacion);
  const ca = Number((previa && previa.cantidadConfirmada) || 0);
  const cb = Number((nueva  && nueva.cantidadConfirmada)  || 0);
  return { etapa: ea !== eb, cantidad: ca !== cb,
           de: String((previa && previa.etapaOperacion) || ''),
           a:  String((nueva  && nueva.etapaOperacion)  || ''),
           confDe: ca, confA: cb };
}

// Ordena el conteo por cliente para mostrarlo. Va aparte y puro porque la
// parte con criterio es el ORDEN: quien más se movió primero, y el desempate
// alfabético para que dos corridas iguales impriman igual.
function resumenClientes(porCliente, tope) {
  const n = tope === undefined ? 8 : tope;
  const todos = Object.keys(porCliente || {}).map(nombre => ({
    nombre: nombre,
    etapa: porCliente[nombre].etapa, cantidad: porCliente[nombre].cantidad,
    total: porCliente[nombre].etapa + porCliente[nombre].cantidad
  })).sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre));
  return { lista: todos.slice(0, n), resto: Math.max(0, todos.length - n) };
}

function fusionarDia(previas, nuevas, vistos) {
  const ver = vistos || new Set();
  const nuevasPorId = new Map();
  for (const f of (nuevas || [])) if (f) nuevasPorId.set(llave(f.formHeaderiD), f);

  const salida = new Map(nuevasPorId);
  let refrescadas = 0, movidas = 0, conservadas = 0;
  let cambioEtapa = 0, cambioCantidad = 0;
  const muestra = [];
  // POR CLIENTE, que es lo que logística necesita para saber a quién mirar.
  // Sale gratis: la comparación ya está hecha acá, y sin esto el área se entera
  // del descalce reclamando en vez de que nosotros le avisemos.
  const porCliente = {};
  for (const f of (previas || [])) {
    if (!f) continue;
    const id = llave(f.formHeaderiD);
    if (nuevasPorId.has(id)) {
      refrescadas++;
      const nueva = nuevasPorId.get(id);
      const c = queCambio(f, nueva);
      if (c.etapa)    cambioEtapa++;
      if (c.cantidad) cambioCantidad++;
      if (c.etapa || c.cantidad) {
        // El cliente se toma de la fila NUEVA: es lo que el origen dice HOY.
        const cl = clienteDe(nueva);
        const acc = porCliente[cl] || (porCliente[cl] = { etapa: 0, cantidad: 0 });
        if (c.etapa)    acc.etapa++;
        if (c.cantidad) acc.cantidad++;
      }
      // Unas pocas por día, para poder mirar un caso concreto sin volcar miles.
      if ((c.etapa || c.cantidad) && muestra.length < 3) {
        muestra.push({ folio: f.nroPedido, id: id, de: c.de, a: c.a,
                       confDe: c.confDe, confA: c.confA, cliente: clienteDe(nueva) });
      }
      continue;
    }
    if (ver.has(id))         { movidas++;    continue; }
    salida.set(id, f);         conservadas++;
  }
  return { filas: [...salida.values()], refrescadas, movidas, conservadas,
           agregadas: nuevasPorId.size - refrescadas,
           cambioEtapa, cambioCantidad, muestra, porCliente };
}

// Lo que el blob del día ya tiene. Un día que no existe devuelve lista vacía:
// para la fusión "no hay nada guardado" y "hay cero operaciones" son lo mismo.
async function leerDia(container, fecha) {
  try {
    const dl = await container.getBlobClient(`${PREFIJO}${fecha}.json`).download();
    const trozos = [];
    for await (const c of dl.readableStreamBody) trozos.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const j = JSON.parse(Buffer.concat(trozos).toString('utf8'));
    return Array.isArray(j && j.operaciones) ? j.operaciones : [];
  } catch (e) {
    const cod = String((e && (e.code || (e.details && e.details.errorCode))) || '');
    if (e && (e.statusCode === 404 || /BlobNotFound|ContainerNotFound|does not exist/i.test(cod + ' ' + (e.message || ''))))
      return [];
    throw e;
  }
}

// Todos los días del rango, existan o no en lo que trajo Redlink. Con fusión
// hace falta recorrerlos igual: el día que vuelve VACÍO es justo el que más
// daño hace si se sobrescribe, y sin enumerarlo no se lo visita nunca.
function diasDelRango(desde, hasta) {
  const out = [];
  for (let d = desde; d <= hasta; d = addDias(d, 1)) out.push(d);
  return out;
}

// Los días que esta corrida escribe. El filtro está repetido a propósito: es la
// invariante que importa — nunca escribir un día fuera del rango pedido — y no
// debe depender de que la recolección lo haya aplicado bien.
function diasAEscribir(porDia, desde, hasta) {
  return Object.keys(porDia).filter(f => f >= desde && f <= hasta).sort();
}

module.exports = { recolectar, diasAEscribir, diasDelRango, fusionarDia, leerDia, llave,
                   clienteDe, resumenClientes,
                   queCambio, normEtapa,
                   revisarModo, diasDeRango, VENTANA_DIAS, addDias, MARGEN_DIAS, DIAS_TRAMO };

// ── main ──────────────────────────────────────────────────────────────────────
if (require.main === module) (async () => {
  const modo = revisarModo(DESDE, HASTA, BANDERAS);
  if (!modo.ok) {
    console.error('\nNo se corrió nada: ' + modo.motivo);
    process.exit(2);
  }

  const container = getContainer();
  await container.createIfNotExists();

  console.log(`Operaciones BP ${BP}  ${DESDE} → ${HASTA}  (ventana directa Redlink, contrato RDT)`);
  console.log(`Consulta desde ${addDias(DESDE, -MARGEN_DIAS)} · margen de entrada ${MARGEN_DIAS} días\n`);

  const r = await recolectar(DESDE, HASTA, { log: console.log });

  // Un blob por día (sólo días dentro del rango pedido; sobrescribe = idempotente).
  //
  // Con --fusionar, antes de escribir se lee lo que el día ya tenía y se mezcla:
  // nada que Redlink ya no devuelva se pierde. Para la ventana de 45 días del
  // diario NO se usa —ahí sobrescribir es lo correcto, porque una operación que
  // no vuelve es una que se reprogramó—; es para las cargas históricas, donde un
  // día viejo que vuelva corto queda corto para siempre.
  //
  // OJO: con --fusionar se escriben también los días que el rango pide y Redlink
  // no trajo, si el blob ya existía. No es un caso de borde: es el día entero
  // que vuelve vacío, justo el que más daño hace al sobrescribirse.
  const fechas = FUSIONAR
    ? Array.from(new Set(diasAEscribir(r.porDia, DESDE, HASTA)
        .concat(diasDelRango(DESDE, HASTA)))).sort()
    : diasAEscribir(r.porDia, DESDE, HASTA);
  let escritos = 0, totOps = 0, conservadas = 0, movidas = 0, agregadas = 0, refrescadas = 0;
  let diasConservando = 0, cambioEtapa = 0, cambioCantidad = 0, diasConCambio = 0;
  const muestras = [];
  const porClienteTot = {};
  for (const f of fechas) {
    const nuevas = r.porDia[f] ? [...r.porDia[f].values()] : [];
    let filas = nuevas;
    if (FUSIONAR) {
      const previas = await leerDia(container, f);
      // Un día que no existía y que Redlink tampoco trae no se crea vacío.
      if (!previas.length && !nuevas.length) continue;
      const fus = fusionarDia(previas, nuevas, r.vistos);
      filas = fus.filas;
      conservadas += fus.conservadas; movidas += fus.movidas;
      agregadas   += fus.agregadas;   refrescadas += fus.refrescadas;
      cambioEtapa += fus.cambioEtapa; cambioCantidad += fus.cambioCantidad;
      // Se declaraba y se imprimía, pero nadie lo subía: el resumen decía
      // "589.578 conservadas en 0 día(s)", que se contradice solo y hace dudar
      // de si la fusión conservó algo. Lo destapó el refresco acotado a un bp,
      // donde conservar es la regla y no la excepción.
      if (fus.conservadas) diasConservando++;
      for (const cl of Object.keys(fus.porCliente)) {
        const acc = porClienteTot[cl] || (porClienteTot[cl] = { etapa: 0, cantidad: 0 });
        acc.etapa    += fus.porCliente[cl].etapa;
        acc.cantidad += fus.porCliente[cl].cantidad;
      }
      if (fus.cambioEtapa || fus.cambioCantidad) {
        diasConCambio++;
        if (muestras.length < 10) muestras.push({ fecha: f, casos: fus.muestra });
      }
      // Una línea por día SOLO si hay algo que mirar: con 90 días por tramo,
      // imprimir todos esconde justo los que importan.
      if (fus.conservadas || fus.cambioEtapa || fus.cambioCantidad) {
        console.log(`  ${f}  blob ${fmt(previas.length)} · redlink ${fmt(nuevas.length)} → ${fmt(filas.length)}` +
                    (fus.cambioEtapa    ? `  ETAPA ${fmt(fus.cambioEtapa)}`       : '') +
                    (fus.cambioCantidad ? `  CANT ${fmt(fus.cambioCantidad)}`     : '') +
                    (fus.conservadas    ? `  conserva ${fmt(fus.conservadas)}`    : ''));
      }
    }
    await guardarDia(container, f, filas);
    totOps += filas.length; escritos++;
  }

  console.log(`\n✓ Operaciones guardadas`);
  console.log(`  Días    : ${fmt(escritos)}  (${fechas[0] || '-'} → ${fechas[fechas.length - 1] || '-'})`);
  console.log(`  Ops tot : ${fmt(totOps)}`);
  console.log(`  Rescatadas por el margen (ingresadas antes del ${DESDE}): ${fmt(r.rescatadas)}`);
  if (FUSIONAR) {
    console.log(`  Fusión  : ${fmt(refrescadas)} refrescadas · ${fmt(agregadas)} nuevas · ` +
                `${fmt(movidas)} reprogramadas a otro día`);
    // El número que hay que mirar: si es alto, Redlink dejó de devolver historia
    // y la ventana de consulta o el margen están cortos. Si es bajo, son los
    // huecos conocidos del origen.
    console.log(`  Conservadas del blob porque el origen ya no las trae: ${fmt(conservadas)} ` +
                `en ${fmt(diasConservando)} día(s)`);
    // LO QUE JUSTIFICA LA CORRIDA. Si esto da cero, el tramo no tenía nada
    // desalineado y lo único que dejó es tráfico.
    console.log(`  ALINEADAS: ${fmt(cambioEtapa)} cambiaron de etapa y ${fmt(cambioCantidad)} ` +
                `de cantidad confirmada, en ${fmt(diasConCambio)} día(s)`);
    if (!cambioEtapa && !cambioCantidad) {
      console.log('    (ninguna: este tramo ya estaba alineado)');
    }
    // A QUIÉN MIRAR. El conteo global no le sirve a nadie del área; el nombre
    // del cliente sí, porque es lo que le permite a logística revisar lo suyo
    // sin esperar a que el cliente reclame.
    const porCl = resumenClientes(porClienteTot);
    if (porCl.lista.length) {
      console.log('  POR CLIENTE: ' + porCl.lista.map(c => c.nombre + ' ' + fmt(c.total)).join(' · ') +
                  (porCl.resto ? `  (y ${fmt(porCl.resto)} más)` : ''));
    }
    for (const m of muestras.slice(0, 5)) {
      for (const c of m.casos) {
        console.log(`    ${m.fecha}  folio ${c.folio}  ${c.cliente || '-'}  "${c.de}" → "${c.a}"` +
                    (c.confDe !== c.confA ? `  conf ${c.confDe} → ${c.confA}` : ''));
      }
    }
  } else if (escritos) {
    console.log('  OJO: sin --fusionar, cada día escrito reemplaza al anterior. ' +
                'Para rango histórico usar --fusionar.');
  }
  console.log(`  Bajado  : ${mb(r.bytes)} de JSON` +
              (r.bytesRed ? `  ·  ${mb(r.bytesRed)} por el cable (comprimido)` : ''));
  const st = RL.estadoToken ? RL.estadoToken() : null;
  if (st) console.log(`  Keycloak: ${st.sesiones} sesión(es) abierta(s), ${st.refrescos} renovación(es) por refresh`);
  if (MARGEN_DIAS === 0) {
    console.log('  OJO: margen 0 — este rango va a perder lo programado con anticipación.');
  }
  // Despedirse: sin esto la sesión queda viva en Keycloak hasta que expire sola,
  // y eso es justo lo que llenó la consola del portal de sesiones de mmesias.
  if (RL.cerrarSesion) {
    const ok = await RL.cerrarSesion();
    console.log(`  Sesión cerrada en Keycloak: ${ok ? 'sí' : 'no se pudo (no bloquea)'}`);
  }
})().catch(async e => {
  // El mensaje suelto no alcanza: un fallo de red de undici dice solo
  // "terminated" y el motivo viaja en e.cause. Sin esta linea el log de Actions
  // no distingue un corte de conexion de un servidor lento, que se arreglan de
  // maneras distintas (reintento vs tramo mas corto).
  const detalle = RL.detalleCausa ? RL.detalleCausa(e) : e.message;
  console.error('\nError:', e.message);
  if (detalle && detalle !== e.message) console.error('Motivo :', detalle);
  if (e.tramo) console.error('Tramo  :', e.tramo.desde, '..', e.tramo.hasta);
  console.error('Sugerencia: si dice BODY_TIMEOUT o el tramo tardo mucho, bajar ' +
                'OS_BACKFILL_TRAMO_DIAS; si dice ECONNRESET u "other side closed", ' +
                'es el otro lado cortando y lo que sirve es REDLINK_REINTENTOS.');
  // Cerrar la sesion TAMBIEN cuando falla: una corrida rota que deja la sesion
  // abierta es exactamente como se acumularon las de mmesias.
  if (RL.cerrarSesion) { try { await RL.cerrarSesion(); } catch (_) {} }
  process.exit(1);
});
