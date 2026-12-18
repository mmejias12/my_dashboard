// ============================================================================
//  shared/detalle-cliente.js  ·  Los MOVIMIENTOS de un cliente, documento por
//  documento, desde el cold store. Sin tocar Redlink.
//
//  POR QUÉ EXISTE. El informe por cliente y mes contesta "cuánto movió", pero
//  Isabel y Almendra necesitan otra cosa a diario: QUÉ documentos tiene cada
//  cliente, en qué estado está cada uno y cuánto queda PENDIENTE. Eso es lo
//  que se lleva a una reunión con el cliente, y es lo que no se pudo mostrar
//  en la de DEMARIA.
//
//  POR QUÉ NO SE LEE EN VIVO. Cada consulta en vivo a Redlink cuesta ~17 MB
//  por cada 10 días, y la plataforma está en medio de una disputa de tráfico.
//  El cold store ya tiene cada fila con su etapa, sus cuatro cantidades y sus
//  fechas, y quedó releído contra Redlink en el reproceso del 13-dic-2026. Lo
//  que el cold NO da es frescura garantizada, y por eso la vista DECLARA de
//  cuándo es el dato en vez de dejar que alguien lo suponga.
//
//  EL FILTRO DE CLIENTE VA POR GRAFÍAS EXACTAS, no por parecido. La pantalla
//  llega acá desde una fila del informe agregado, y esa fila ya resolvió qué
//  grafías son el mismo cliente. Si el detalle usara su propia regla de
//  parecido, los totales no cuadrarían con el agregado y nadie le creería a
//  ninguno de los dos. También se acepta un término libre para buscar directo,
//  y ahí sí es por parecido — pero se dice cuál de los dos modos se usó.
// ============================================================================
'use strict';

const hist = require('./hist-clientes.js');
const mov = require('./movimientos.js');

// Los estados se agrupan en cubos porque el catálogo de Redlink tiene decenas
// de nombres y lo que el área pregunta son cuatro cosas. El orden IMPORTA:
// "anulada" y "reversada" se miran antes que "confirmada", porque un documento
// confirmado y después anulado tiene que contar como anulado.
const CUBOS = [
  ['anulada',    /anulad/i],
  ['reversada',  /revers/i],
  ['pendiente',  /pendiente/i],
  ['confirmada', /confirmad|reconfirmad|cerrad|relocaliza/i]
];

function cuboDe(etapa) {
  const e = String(etapa || '');
  if (!e.trim()) return 'sin-etapa';
  for (const [nombre, re] of CUBOS) if (re.test(e)) return nombre;
  return 'otro';
}

const entero = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// El nombre del cliente que corresponde mirar, por concepto: el mismo criterio
// que usa el informe agregado (transferencias y retiros por origen, emisiones
// por destino). Si los dos no coincidieran, el detalle mostraría otro conjunto
// que el total del que se bajó.
function nombreDe(fila, concepto) {
  const lado = hist.LADO[concepto] || 'clienteOrigen';
  return lado === 'clienteDestino' ? (fila || {}).clienteDestinoStr : (fila || {}).clienteOrigenStr;
}

/* ── armar el detalle ───────────────────────────────────────────────────────
   `filas` son operaciones en contrato RDT tal como las sirve el cold store.
   `opciones`: { concepto | conceptos: [...], grafias: [...], q: '...' }
   Devuelve las filas del cliente, ordenadas de la más nueva a la más vieja,
   con su cubo de estado, más un resumen por cubo.

   VARIOS CONCEPTOS EN UNA PASADA (18-dic-2026). La pantalla baja el detalle
   completo de un cliente para analizarlo, y pedirlo concepto por concepto
   significaba releer los mismos blobs del cold store una vez por concepto.
   Con cuatro conceptos y un histórico troceado en tres tramos eran doce
   lecturas de 400 días donde bastan tres.

   EL LADO SE RESUELVE POR LA FILA, no por lo pedido: en emisiones el cliente
   es el destino y en los demás el origen, así que con varios conceptos hay
   que mirar el concepto DE CADA FILA o se filtra por el lado equivocado. */
function listaConceptos(o) {
  const pedidos = Array.isArray(o.conceptos) && o.conceptos.length
    ? o.conceptos
    : [o.concepto];
  const out = [];
  pedidos.forEach(function (c) {
    if (hist.CONCEPTOS.indexOf(c) >= 0 && out.indexOf(c) < 0) out.push(c);
  });
  return out.length ? out : ['transferencias'];
}

function detalle(filas, opciones) {
  const o = opciones || {};
  const conceptos = listaConceptos(o);
  const quiero = Object.create(null);
  conceptos.forEach(function (c) { quiero[c] = 1; });
  const concepto = conceptos[0];
  const exactas = Object.create(null);
  (o.grafias || []).forEach(function (g) {
    const n = hist.norm(g);
    if (n) exactas[n] = 1;
  });
  const hayExactas = Object.keys(exactas).length > 0;
  const q = hist.norm(o.q || '');

  // SIN CLIENTE NO HAY DETALLE. Devolver todo sería otra cosa —y pesada— y
  // sobre todo sería una trampa: el que llame sin filtro se llevaría las
  // operaciones de todos los clientes creyendo que pidió una.
  const sinCliente = !hayExactas && !q;

  const out = [];
  (sinCliente ? [] : (filas || [])).forEach(function (f) {
    if (!f) return;
    const c = mov.conceptoDe(f.operacion);
    if (!quiero[c]) return;
    const nombre = nombreDe(f, c);
    const n = hist.norm(nombre);
    if (!n) return;
    // Por grafías exactas cuando vienen; si no, por parecido.
    if (hayExactas ? !exactas[n] : (q && n.indexOf(q) < 0)) return;
    out.push({
      folio: f.nroPedido,
      formHeaderiD: f.formHeaderiD,
      cliente: nombre,
      concepto: c,
      operacion: f.operacion,
      etapa: f.etapaOperacion,
      estado: cuboDe(f.etapaOperacion),
      bodegaOrigen: f.bodegaOrigenStr || '',
      bodegaDestino: f.bodegaDestinoStr || '',
      cita: f.nroCita || '',
      documento: f.nroDocumento || '',
      fechaRequerida: f.fechaRequerida || '',
      fechaDespacho: f.fechaDespacho || '',
      fechaConfirmacion: f.fechaConfirmacion || '',
      solicitada: entero(f.cantidadSolicitada),
      despachada: entero(f.cantidadDespachada),
      confirmada: entero(f.cantidadConfirmada),
      pendiente: entero(f.cantidadPendiente)
    });
  });

  // De la más nueva a la más vieja por fecha requerida, que es la fecha con la
  // que el área ubica una operación. Desempate por folio para que la tabla no
  // cambie sola entre cargas.
  out.sort(function (a, b) {
    return String(b.fechaRequerida).localeCompare(String(a.fechaRequerida)) ||
           String(b.folio).localeCompare(String(a.folio));
  });

  const resumen = {};
  ['pendiente', 'confirmada', 'anulada', 'reversada', 'otro', 'sin-etapa'].forEach(function (c) {
    resumen[c] = { operaciones: 0, despachados: 0, confirmados: 0, pendientes: 0 };
  });
  out.forEach(function (r) {
    const c = resumen[r.estado] || (resumen[r.estado] =
      { operaciones: 0, despachados: 0, confirmados: 0, pendientes: 0 });
    c.operaciones++;
    c.despachados += r.despachada;
    c.confirmados += r.confirmada;
    c.pendientes += r.pendiente;
  });

  return {
    // `concepto` se conserva para quien pide uno solo, que es como vino
    // funcionando la pantalla; `conceptos` dice lo que realmente se filtró.
    concepto: concepto,
    conceptos: conceptos,
    modo: hayExactas ? 'grafias' : 'parecido',
    total: out.length,
    filas: out,
    resumen: resumen
  };
}

module.exports = { detalle, cuboDe, nombreDe, listaConceptos, CUBOS };
