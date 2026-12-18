// ============================================================================
//  data/hist-clientes-vista.js  ·  combinar conceptos en Movimiento por cliente
//
//  POR QUE EXISTE. La vista mostraba UN concepto a la vez. El 18-dic-2026
//  logistica pidio poder marcar varios y verlos juntos —transferencias y
//  retiros en una sola cifra, o los cuatro—. Sumar las filas de dos conceptos
//  parece trivial y no lo es: cada concepto trae su propia lista de clientes,
//  con su propio nombre visible y sus propias grafias.
//
//  LA FILA SE JUNTA POR `llave`, NUNCA POR EL NOMBRE VISIBLE. El nombre que se
//  muestra es la grafia que mas movio DENTRO de cada concepto, asi que el
//  mismo cliente puede llegar escrito distinto en dos conceptos. Juntar por
//  texto partiria clientes y, peor, podria pegar dos que no son el mismo.
//  (El api arma esa llave con los nombres de TODOS los conceptos a la vez, con
//  lo cual la misma llave significa el mismo cliente en todos. Sin eso, esto
//  no se podria sumar.)
//
//  CADA CELDA GUARDA SU DESGLOSE. La pantalla muestra la suma, pero quien
//  quiera auditar de donde sale tiene que poder verlo sin cambiar la
//  seleccion: por eso cada fila conserva `porConcepto`.
//
//  NO HACE RED NI LEE EL DOM.
// ============================================================================
'use strict';

(function () {

/* El orden en que se ofrecen y se muestran. Fijo: una lista que se reordena
   sola entre cargas hace dudar de la tabla. */
const ORDEN = ['transferencias', 'retiros', 'emisiones', 'devoluciones'];

const ROTULO = {
  transferencias: 'Transferencias',
  retiros: 'Retiros',
  emisiones: 'Emisiones',
  devoluciones: 'Devoluciones'
};

/* Deja la seleccion en el orden fijo, sin repetidos y sin conceptos que la
   respuesta no trajo. Pedir algo que no vino no es un error: es un concepto
   sin movimiento en el periodo. */
function normalizar(seleccion, disponibles) {
  const hay = {};
  (Array.isArray(disponibles) ? disponibles : ORDEN).forEach(c => { hay[c] = 1; });
  const vistos = {};
  const out = [];
  ORDEN.forEach(function (c) {
    if (!hay[c]) return;
    if (vistos[c]) return;
    if ((Array.isArray(seleccion) ? seleccion : []).indexOf(c) < 0) return;
    vistos[c] = 1; out.push(c);
  });
  return out;
}

function combinar(conceptos, seleccion) {
  const cs = conceptos || {};
  const sel = normalizar(seleccion, Object.keys(cs));
  const porLlave = Object.create(null);
  let total = 0;

  sel.forEach(function (concepto) {
    const bloque = cs[concepto] || {};
    (bloque.clientes || []).forEach(function (c) {
      if (!c || !c.llave) return;
      let g = porLlave[c.llave];
      if (!g) {
        g = porLlave[c.llave] = {
          llave: c.llave, cliente: c.cliente || c.llave, total: 0,
          meses: Object.create(null), grafias: [], porConcepto: Object.create(null),
          _max: -1
        };
      }
      const t = Number(c.total) || 0;
      g.total += t;
      total += t;
      const mesesC = Object.create(null);
      Object.keys(c.meses || {}).forEach(function (m) {
        const v = Number(c.meses[m]) || 0;
        g.meses[m] = (g.meses[m] || 0) + v;
        mesesC[m] = (mesesC[m] || 0) + v;
      });
      g.porConcepto[concepto] = { total: t, meses: mesesC };
      (c.grafias || [c.cliente]).forEach(function (x) {
        if (x && g.grafias.indexOf(x) < 0) g.grafias.push(x);
      });
      // El nombre visible lo pone el concepto donde ese cliente movio mas.
      // Con desempate por el orden fijo, para que no cambie entre cargas.
      if (t > g._max) { g._max = t; g.cliente = c.cliente || c.llave; }
    });
  });

  const clientes = Object.keys(porLlave).map(function (k) {
    const g = porLlave[k];
    delete g._max;
    g.grafias.sort();
    return g;
  }).sort(function (a, b) {
    return b.total - a.total || String(a.cliente).localeCompare(String(b.cliente), 'es');
  });

  return { seleccion: sel, clientes: clientes, total: total };
}

/* Qué dice el título. Con todos marcados no se enumeran: "los 4 conceptos"
   se lee mejor que una lista de cuatro palabras pegadas. */
function rotulo(seleccion, disponibles) {
  const sel = normalizar(seleccion, disponibles);
  if (!sel.length) return 'sin concepto';
  const todos = normalizar(ORDEN, disponibles);
  if (sel.length === todos.length && todos.length > 1) return 'los ' + sel.length + ' conceptos';
  return sel.map(c => ROTULO[c] || c).join(' + ');
}

/* El lado que cuenta cada concepto no es el mismo, y al sumar varios la fila
   puede estar mezclando "lo que el cliente despacho" con "lo que recibio".
   No es un error —la pregunta "cuanto se movio con este cliente" es legitima—
   pero hay que decirlo en pantalla en vez de que alguien lo descubra solo. */
function mezclaLados(seleccion, lado) {
  const sel = normalizar(seleccion, Object.keys(lado || {}));
  const lados = {};
  sel.forEach(function (c) { if ((lado || {})[c]) lados[lado[c]] = 1; });
  return Object.keys(lados).length > 1;
}

const NUCLEO = {
  ORDEN: ORDEN, ROTULO: ROTULO,
  normalizar: normalizar, combinar: combinar, rotulo: rotulo, mezclaLados: mezclaLados
};

if (typeof module !== 'undefined' && module.exports) module.exports = NUCLEO;
if (typeof window !== 'undefined') window.HistClientesVista = NUCLEO;

})();
