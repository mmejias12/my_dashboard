// ============================================================================
//  shared/hist-clientes.js  ·  El movimiento por CLIENTE, mes a mes, desde
//  nuestros propios agregados. SIN tocar Redlink.
//
//  DE DÓNDE SALE. cache-dia.js guarda un blob por día en hist/YYYY-MM-DD.json
//  y, además de los totales, el DETALLE por contraparte: para cada concepto,
//  cuánto fue de cada cliente y de cada bodega, en los cuatro lados
//  (clienteOrigen, clienteDestino, bodegaOrigen, bodegaDestino). No es un
//  top-N: es el mapa entero. Eso es lo que hace posible este informe sin
//  volver a pedirle nada al proveedor, y por eso ya refleja el reproceso del
//  histórico 2024→hoy que se corrió el 13-dic-2026.
//
//  EL LADO NO ES EL MISMO PARA TODOS LOS CONCEPTOS, y equivocarlo da un
//  informe que se ve bien y está mal. La regla sale de movimientos.js, donde
//  ya está medida para las plantas:
//   · transferencias → clienteOrigen.  El dueño de los pallets es quien
//     despacha; el destino suele ser el CD del retail.
//   · retiros        → clienteOrigen.  Los pallets VUELVEN desde el cliente.
//   · emisiones      → clienteDestino. REDTEC emite HACIA el cliente: con
//     origen saldría la planta de REDTEC en todas las filas.
//
//  LOS NOMBRES VIENEN COMO TEXTO LIBRE de Redlink, así que el mismo cliente
//  aparece escrito de varias formas ("PERNORD RICARD CHILE" y "PERNORD RICARD
//  CHILE S A"). Se agrupan por una llave que ignora acentos, puntos y la forma
//  societaria, pero la fila MUESTRA todas las grafías que cayeron en ella: ni
//  se parte un cliente en dos filas ni se esconde que se juntaron.
//  Dos formas societarias DISTINTAS nunca se juntan: "X SPA" y "X LTDA" son
//  dos razones sociales y pueden ser dos clientes de verdad.
// ============================================================================
'use strict';

const CONCEPTOS = ['transferencias', 'retiros', 'emisiones', 'devoluciones'];

const LADO = {
  transferencias: 'clienteOrigen',
  retiros: 'clienteOrigen',
  emisiones: 'clienteDestino',
  // Una devolucion vuelve DESDE el cliente, igual que un retiro. Es el mismo
  // lado que ya usaba movimientos.js para repartir por planta.
  devoluciones: 'clienteOrigen'
};

// Formas societarias que se sacan de la llave. Se comparan ya normalizadas y
// sin espacios, para que "S.A.", "S A" y "SA" sean la misma cosa.
const FORMAS = ['SAC', 'SACI', 'SAIC', 'SPA', 'SA', 'LTDA', 'LIMITADA', 'EIRL', 'INC', 'CORP'];

function norm(v) {
  return String(v == null ? '' : v)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
}

// Parte un nombre en su base y su forma societaria. Saca UNA forma del final,
// no más: un nombre que termine en dos siglas seguidas es raro y preferimos no
// adivinar. "S A C" viene suelto, por eso se prueban las últimas 1 a 3 palabras.
function partirNombre(nombre) {
  const n = norm(nombre);
  if (!n) return { base: '', forma: '', nombre: '' };
  const partes = n.split(' ');
  for (let k = Math.min(3, partes.length - 1); k >= 1; k--) {
    const cola = partes.slice(partes.length - k).join('');
    if (FORMAS.indexOf(cola) >= 0) {
      return { base: partes.slice(0, partes.length - k).join(' '), forma: cola, nombre: n };
    }
  }
  return { base: n, forma: '', nombre: n };
}

// La base, sin la forma societaria. NO es la llave final: ver `llavesDe`.
function llaveCliente(nombre) { return partirNombre(nombre).base; }

/* LA REGLA QUE EVITA JUNTAR DOS CLIENTES DE VERDAD. Se agrupa por la base
   sólo cuando NO es ambigua: si bajo una misma base aparecen DOS formas
   societarias distintas ("X SPA" y "X LTDA"), esas son dos razones sociales y
   pueden ser dos clientes, así que esa base no se agrupa y cada grafía queda
   en su propia fila. Con una sola forma —o ninguna— sí se junta, que es el
   caso real y frecuente: "PERNORD RICARD CHILE" y "PERNORD RICARD CHILE S A".
   Es el mismo criterio del puente de nombres del correo al cliente. */
function llavesDe(nombres) {
  const formas = Object.create(null);
  (nombres || []).forEach(function (x) {
    const p = partirNombre(x);
    if (!p.base) return;
    if (!formas[p.base]) formas[p.base] = Object.create(null);
    if (p.forma) formas[p.base][p.forma] = 1;
  });
  const out = Object.create(null);
  (nombres || []).forEach(function (x) {
    const p = partirNombre(x);
    if (!p.base) return;
    const cuantas = Object.keys(formas[p.base] || {}).length;
    out[p.nombre] = cuantas > 1 ? p.nombre : p.base;
  });
  return out;
}

const mesDe = (fecha) => String(fecha || '').slice(0, 7);

/* ── el informe ─────────────────────────────────────────────────────────────
   `dias` son blobs de hist/YYYY-MM-DD.json tal como los devuelve cache-dia.
   Devuelve, por concepto, una fila por cliente con su total y su reparto por
   mes, ordenada de mayor a menor. Un día sin detalle no rompe nada: aporta
   cero, que es la verdad de lo que sabemos de él. */
function porClienteMes(dias, opciones) {
  const o = opciones || {};
  const quiero = Array.isArray(o.conceptos) && o.conceptos.length ? o.conceptos : CONCEPTOS;
  const out = {};
  const meses = Object.create(null);

  /* PRIMERA PASADA, SOBRE TODOS LOS CONCEPTOS A LA VEZ: juntar los nombres,
     porque la llave de uno depende de los OTROS nombres del período (ver
     `llavesDe`). Con una sola pasada, "X SPA" y "X LTDA" se habrían juntado
     según cuál llegara primero.

     EL MAPA DE LLAVES ES UNO SOLO PARA TODOS LOS CONCEPTOS, y esto importa
     desde que la pantalla puede sumar varios: si cada concepto armara su
     propio mapa, el mismo cliente podría quedar bajo la llave "DEMARIA" en
     transferencias y bajo "DEMARIA SA" en emisiones —porque en emisiones
     ademas aparece "DEMARIA LTDA"— y al sumarlos saldrian dos filas para el
     mismo cliente. Juntar los nombres de antemano sólo puede SEPARAR más
     (una base con dos formas societarias nunca se agrupa), nunca juntar de
     más: el error que se evita es el grave, atribuirle pallets a otro. */
  const porConcepto = Object.create(null);
  const todosLosNombres = [];
  quiero.forEach(function (concepto) {
    const lado = LADO[concepto];
    const filas = [];
    (dias || []).forEach(function (d) {
      if (!d || !d.detalle) return;
      const mapa = (d.detalle[concepto] || {})[lado] || {};
      const mes = mesDe(d.fecha);
      if (mes) meses[mes] = 1;
      Object.keys(mapa).forEach(function (nombre) {
        const v = Number(mapa[nombre]) || 0;
        if (!v) return;
        filas.push({ mes: mes, nombre: nombre, v: v });
        todosLosNombres.push(nombre);
      });
    });
    porConcepto[concepto] = filas;
  });
  const llaves = llavesDe(todosLosNombres);

  quiero.forEach(function (concepto) {
    const porLlave = Object.create(null);
    const filas = porConcepto[concepto];

    filas.forEach(function (f) {
      const limpio = norm(f.nombre);
      const llave = llaves[limpio];
      if (!llave) return;
      let g = porLlave[llave];
      if (!g) g = porLlave[llave] = { llave: llave, total: 0, meses: Object.create(null),
                                      _grafias: Object.create(null) };
      g.total += f.v;
      if (f.mes) g.meses[f.mes] = (g.meses[f.mes] || 0) + f.v;
      g._grafias[limpio] = (g._grafias[limpio] || 0) + f.v;
    });

    const clientes = Object.keys(porLlave).map(function (k) {
      const g = porLlave[k];
      // El nombre que se MUESTRA es la grafía que más pallets movió, con
      // desempate alfabético para que la tabla no cambie sola entre cargas.
      const grafias = Object.keys(g._grafias).sort(function (a, b) {
        return g._grafias[b] - g._grafias[a] || a.localeCompare(b);
      });
      delete g._grafias;
      g.cliente = grafias[0] || g.llave;
      g.grafias = grafias;
      return g;
    }).sort(function (a, b) {
      return b.total - a.total || a.cliente.localeCompare(b.cliente);
    });

    out[concepto] = {
      total: clientes.reduce(function (a, c) { return a + c.total; }, 0),
      clientes: clientes
    };
  });

  return { conceptos: out, meses: Object.keys(meses).sort() };
}

/* Suma dos informes del mismo tipo, para que la pantalla pueda pedir el
   histórico por tramos y juntarlo sin repetir esta regla en el navegador.
   Se usa en las pruebas y queda disponible para quien lo necesite. */
function fusionar(a, b) {
  const base = { conceptos: {}, meses: [] };
  const metidos = Object.create(null);
  [a, b].forEach(function (r) {
    if (!r) return;
    (r.meses || []).forEach(function (m) { metidos[m] = 1; });
    Object.keys(r.conceptos || {}).forEach(function (concepto) {
      let dst = base.conceptos[concepto];
      if (!dst) dst = base.conceptos[concepto] = { total: 0, _porLlave: Object.create(null) };
      (r.conceptos[concepto].clientes || []).forEach(function (c) {
        let g = dst._porLlave[c.llave];
        if (!g) g = dst._porLlave[c.llave] = { llave: c.llave, cliente: c.cliente, total: 0,
                                               meses: Object.create(null), grafias: [] };
        g.total += c.total;
        Object.keys(c.meses || {}).forEach(function (m) {
          g.meses[m] = (g.meses[m] || 0) + c.meses[m];
        });
        (c.grafias || []).forEach(function (x) { if (g.grafias.indexOf(x) < 0) g.grafias.push(x); });
        // Gana como nombre visible el de la fila que más movió.
        if (c.total > (g._max || 0)) { g._max = c.total; g.cliente = c.cliente; }
      });
    });
  });
  Object.keys(base.conceptos).forEach(function (concepto) {
    const d = base.conceptos[concepto];
    const clientes = Object.keys(d._porLlave).map(function (k) {
      const g = d._porLlave[k];
      delete g._max;
      g.grafias.sort();
      return g;
    }).sort(function (x, y) { return y.total - x.total || x.cliente.localeCompare(y.cliente); });
    delete d._porLlave;
    d.clientes = clientes;
    d.total = clientes.reduce(function (s, c) { return s + c.total; }, 0);
  });
  base.meses = Object.keys(metidos).sort();
  return base;
}

module.exports = { porClienteMes, fusionar, llaveCliente, llavesDe, partirNombre, norm,
                   CONCEPTOS, LADO, FORMAS };
