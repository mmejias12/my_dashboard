// ============================================================================
//  data/ops-emisiones.js  ·  las emisiones de "Ops x rango de fechas"
//
//  POR QUE EXISTE. La vista mostraba, para el dia en curso, "Stgo Sol 3.204 ·
//  Talca Sol 1.112" y el area leia 4.316 pallets de demanda. Dentro de esos
//  3.204 venia el folio 4167357 (CAMBIASO, 540 pallets) con etapa Cerrado y
//  cantidad confirmada en CERO: una emision que se bajo. El cuadro solo
//  descartaba las marcadas "Anulada", asi que esa seguia sumando y el dia se
//  veia 540 pallets mas grande de lo que era.
//
//  LA REGLA, definida por el area el 18-dic-2026: una emision esta BAJADA
//  cuando quedo CERRADA sin confirmar un solo pallet. No alcanza con mirar la
//  cantidad confirmada sola: a primera hora del dia casi ninguna emision esta
//  confirmada todavia, y esas SI son demanda real. La etapa cerrada es la que
//  dice que el documento ya no va a moverse mas.
//
//  La fila bajada sale ENTERA de la comparacion, no solo de lo solicitado: si
//  se descontara de lo solicitado y no de lo registrado, el cuadro mostraria
//  mas despachado que pedido y nadie entenderia por que.
//
//  NO HACE RED NI LEE EL DOM. Recibe las filas que ya trajo la vista y
//  devuelve cifras. Eso es lo que permite probarlo.
// ============================================================================
'use strict';

(function () {

/* Sin tildes y en minuscula: el proveedor manda "Emision" y "Emisión" segun
   el concepto, y "Cerrado" / "Cerrada" segun la operacion. */
function norm(s) {
  return String(s === null || s === undefined ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

/* Por PREFIJO, igual que el filtro y las cajas de resumen de la vista. Con
   "contiene", "Emision Retiro Cliente" se colaria donde no corresponde. */
function esEmision(op) { return norm(op).indexOf('emision') === 0; }

function esAnulada(f) { return !!f && norm(f.etapaOperacion).indexOf('anulad') >= 0; }

/* Emision BAJADA: cerrada, sin un solo pallet confirmado y con pallets que
   habia pedido. La ultima condicion evita contar como "baja" una fila de cero
   pallets, que no le saca nada a nadie pero inflaria el aviso. */
function esBajada(f) {
  if (!f) return false;
  if (norm(f.etapaOperacion).indexOf('cerrad') < 0) return false;
  if (Number(f.cantidadConfirmada || 0) !== 0) return false;
  return Number(f.cantidadSolicitada || 0) > 0;
}

/* Las dos que le importan al area son Stgo y Talca; el resto se muestra con su
   propio nombre en vez de caer en una bolsa "Otra" que no se puede auditar. */
function ciudadDeBodega(b) {
  const s = norm(b);
  if (!s) return 'Otra';
  if (s.indexOf('talca') >= 0) return 'Talca';
  if (s.indexOf('stgo') >= 0 || s.indexOf('santiago') >= 0) return 'Stgo';
  return String(b).trim() || 'Otra';
}

const soloFecha = s => s ? String(s).substring(0, 10) : '';

/* ── el cuadro "Solicitado vs Registrado" ──────────────────────────────── */

function resumenCiudades(filas) {
  const m = {};
  const T = { sol: 0, desp: 0, bajado: 0, nBajadas: 0 };
  const bajadas = [];
  const toma = c => (m[c] || (m[c] = { ciudad: c, sol: 0, desp: 0, bajado: 0, nBajadas: 0 }));

  for (const f of (Array.isArray(filas) ? filas : [])) {
    if (!f || !esEmision(f.operacion)) continue;
    if (esAnulada(f)) continue;                 // anuladas: fuera, como siempre
    const c = toma(ciudadDeBodega(f.bodegaOrigenStr));
    if (esBajada(f)) {
      const q = Number(f.cantidadSolicitada || 0);
      c.bajado += q; c.nBajadas++;
      T.bajado += q; T.nBajadas++;
      bajadas.push({
        ciudad: c.ciudad, nroPedido: f.nroPedido || '', cliente: f.clienteDestinoStr || '',
        solicitada: q, etapa: f.etapaOperacion || ''
      });
      continue;                                 // la fila sale entera
    }
    c.sol  += Number(f.cantidadSolicitada || 0);
    c.desp += Number(f.cantidadDespachada || 0);
    T.sol  += Number(f.cantidadSolicitada || 0);
    T.desp += Number(f.cantidadDespachada || 0);
  }

  const ciudades = Object.keys(m).sort().map(k => m[k]);
  // El mas grande primero dentro del aviso: es el que explica la diferencia.
  bajadas.sort((a, b) => b.solicitada - a.solicitada ||
    String(a.nroPedido).localeCompare(String(b.nroPedido), 'es'));
  return { ciudades: ciudades, total: T, bajadas: bajadas };
}

/* Frase del aviso. Se arma aca y no en la pantalla para que diga lo mismo en
   el cuadro, en el pop-up y en cualquier lugar que la necesite despues. */
function textoBajadas(r) {
  const t = r && r.total;
  if (!t || !t.nBajadas) return '';
  return 'se bajaron ' + t.bajado.toLocaleString('es-CL') + ' pallets en ' +
    t.nBajadas + (t.nBajadas === 1 ? ' emision cerrada' : ' emisiones cerradas') + ' sin confirmar';
}

/* ── la agenda de los proximos dias ────────────────────────────────────── */

/* Tope de la ventana. Cada dia pedido es trafico contra el portal del
   proveedor, y esto se dispara con un clic: sin tope, un rango mal armado se
   convierte en una consulta historica sin que nadie lo note. */
const DIAS_TOPE = 31;

function listaDias(desde, hasta) {
  const dias = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(desde)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(hasta))) return dias;
  if (desde > hasta) return dias;
  let d = desde;
  for (let i = 0; i < DIAS_TOPE && d <= hasta; i++) {
    dias.push(d);
    const p = d.split('-');
    const dt = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    dt.setUTCDate(dt.getUTCDate() + 1);
    d = dt.toISOString().slice(0, 10);
  }
  return dias;
}

/* Emisiones solicitadas por dia y por ciudad, para el pop-up de los proximos
   dias. Se cuentan por FECHA REQUERIDA, que es el dia en que el cliente las
   espera, y con el mismo criterio del cuadro: sin anuladas y sin bajadas. */
function agendaEmisiones(filas, desde, hasta) {
  const dias = listaDias(desde, hasta);
  const porDia = {};
  dias.forEach(d => { porDia[d] = {}; });
  const ciudades = {};
  let total = 0;

  for (const f of (Array.isArray(filas) ? filas : [])) {
    if (!f || !esEmision(f.operacion)) continue;
    if (esAnulada(f) || esBajada(f)) continue;
    const d = soloFecha(f.fechaRequerida);
    if (!porDia[d]) continue;                   // fuera de la ventana pedida
    const c = ciudadDeBodega(f.bodegaOrigenStr);
    const q = Number(f.cantidadSolicitada || 0);
    porDia[d][c] = (porDia[d][c] || 0) + q;
    ciudades[c] = (ciudades[c] || 0) + q;
    total += q;
  }

  const cols = Object.keys(ciudades).sort();
  return {
    ciudades: cols,
    dias: dias.map(d => ({
      fecha: d,
      porCiudad: cols.reduce((a, c) => { a[c] = porDia[d][c] || 0; return a; }, {}),
      total: cols.reduce((a, c) => a + (porDia[d][c] || 0), 0)
    })),
    porCiudad: ciudades,
    total: total
  };
}

const NUCLEO = {
  norm: norm, esEmision: esEmision, esAnulada: esAnulada, esBajada: esBajada,
  ciudadDeBodega: ciudadDeBodega, resumenCiudades: resumenCiudades,
  textoBajadas: textoBajadas, listaDias: listaDias, agendaEmisiones: agendaEmisiones,
  DIAS_TOPE: DIAS_TOPE
};

// El mismo archivo sirve a la pagina (<script src>) y a la suite (require).
if (typeof module !== 'undefined' && module.exports) module.exports = NUCLEO;
if (typeof window !== 'undefined') window.OpsEmisiones = NUCLEO;

})();
