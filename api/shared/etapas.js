// ============================================================================
//  api/shared/etapas.js  ·  El catálogo de etapas de Redlink cambió de nombres
//
//  QUÉ RESUELVE. Logística reportó que el estado de una transferencia en el
//  m3link no coincide con el que muestra Redlink. Al medirlo apareció que la
//  mayor parte NO son estados distintos: es la MISMA etapa con otro nombre.
//
//  MEDIDO el 9 y 10-dic-2026 contra producción:
//
//    · "Transferencia Cerrada" ya NO EXISTE en Redlink. En el blob hay 38.240
//      filas con esa etapa; en una consulta viva del mismo día hay CERO.
//
//    · El corte es septiembre de 2026. Conteo por mes en el blob:
//          ene  Cerrada 10.495 · Confirmada     0
//          abr  Cerrada 11.098 · Confirmada     0
//          jul  Cerrada 10.507 · Confirmada     0
//          sep  Cerrada  6.140 · Confirmada 3.905   <- el mes del cambio
//          oct  Cerrada      0 · Confirmada 9.705
//          nov  Cerrada      0 · Confirmada 8.192
//
//    · Sobre 4 días comparados fila a fila (2.799 operaciones comunes): 659
//      pasaron de "Transferencia Cerrada" a "Transferencia Confirmada" con la
//      MISMA cantidadConfirmada y la MISMA fechaConfirmacion. Ejemplo, folio
//      4118259: blob "Cerrada" 2 pallets 21-sep; vivo "Confirmada" 2 pallets
//      21-sep. No cambió nada del negocio, cambió el rótulo.
//
//  LO QUE ESTO **NO** ARREGLA, y hay que tenerlo claro al mirar un informe:
//  esto corrige el NOMBRE, no la FRESCURA. Una operación de enero que figura
//  "Cerrada" en el blob y que fue ANULADA en noviembre va a salir de acá como
//  "Confirmada", que sigue sin ser su estado de hoy. Esos casos —80 anuladas,
//  52 reversadas y 48 reconfirmadas en los mismos 4 días— son el 7% restante y
//  necesitan releer el dato, no renombrarlo. Este módulo saca el ruido para
//  que ese 7% se vea; no lo tapa.
//
//  REGLA PARA AGREGAR UNA ENTRADA: sólo entra un renombre VERIFICADO, o sea la
//  misma operación, con la misma cantidad confirmada y la misma fecha de
//  confirmación, que pasó a llamarse distinto. Si el estado de verdad cambió,
//  NO va acá: eso se arregla releyendo. Adivinar un mapeo es peor que no tener
//  ninguno, porque convierte un dato viejo evidente en un dato falso creíble.
// ============================================================================
'use strict';

// Clave normalizada -> nombre vigente en Redlink.
// Una sola entrada hoy, y es a propósito: es la única con evidencia.
const RENOMBRES = {
  'transferencia cerrada': 'Transferencia Confirmada'
};

// Etapas que SE VIERON en el blob y ya no aparecen en vivo, pero que NO se
// mapean porque no sabemos en qué se convirtieron. Se dejan anotadas para que
// la próxima vez que alguien mire esto no tenga que volver a medirlo, y para
// que no se cuelen a RENOMBRES sin evidencia.
const SIN_RESOLVER = ['Inspeccion Retiro', 'Recepcion Devolucion'];

// La comparación ignora mayúsculas, tildes y espacios de más. El Excel que
// mandó logística traía "Transferencia Reversada " con un espacio al final, y
// una tabla que falla por eso no sirve de nada.
function clave(v) {
  return String(v === null || v === undefined ? '' : v)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim().replace(/\s+/g, ' ');
}

// El nombre vigente de una etapa. Lo que no está en la tabla se devuelve TAL
// CUAL, incluidos los espacios y mayúsculas del original: este módulo traduce
// nombres viejos, no limpia texto.
function normalizar(etapa) {
  const k = clave(etapa);
  return Object.prototype.hasOwnProperty.call(RENOMBRES, k) ? RENOMBRES[k] : etapa;
}

function esRenombrada(etapa) {
  return Object.prototype.hasOwnProperty.call(RENOMBRES, clave(etapa));
}

// Aplica el renombre a UNA fila y deja constancia. `etapaOrigen` guarda el
// nombre que traía el blob: sin eso no habría cómo auditar por qué una fila
// cambió de rótulo entre una consulta y la siguiente, ni cómo revertirlo.
// El registro crudo `_rl` NO se toca a propósito — es la copia textual de lo
// que respondió Redlink y tiene que seguir siendo textual.
function aplicarAFila(o) {
  if (!o || !esRenombrada(o.etapaOperacion)) return false;
  o.etapaOrigen = o.etapaOperacion;
  o.etapaOperacion = normalizar(o.etapaOperacion);
  return true;
}

// Devuelve cuántas filas se renombraron, para poder publicarlo en el diag y
// ver de un vistazo cuánto histórico sigue con el catálogo viejo.
function aplicar(filas) {
  let n = 0;
  if (!Array.isArray(filas)) return 0;
  for (const o of filas) { if (aplicarAFila(o)) n++; }
  return n;
}

module.exports = { normalizar, esRenombrada, aplicar, aplicarAFila, clave,
                   RENOMBRES, SIN_RESOLVER };
