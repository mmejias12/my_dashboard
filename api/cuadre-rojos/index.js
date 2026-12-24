// ============================================================================
//  api/cuadre-rojos  ·  el cuadre del pool, desde nuestros propios blobs
//
//  QUE PROBLEMA RESUELVE. "Stock Sistema" (stocks-unificado.html) muestra el
//  rollforward completo del pool —saldo inicial, los conceptos, saldo final—
//  y quedo muerta cuando se dio de baja RDTOut, porque leia de
//  `stock-clientes-proxy` y `stock-retail-proxy`. La pantalla esta bien; lo
//  que murio fue de donde leia.
//
//  POR ESO ESTE EXTREMO DEVUELVE EL MISMO CONTRATO que daba RDTOut, campo por
//  campo, envuelto en `data`. La vista revive cambiando dos URLs y nada mas.
//  Es la decision de diseno que este repo ya tenia escrita para la baja del
//  proveedor: replicar el CONTRATO, no reescribir las vistas.
//
//  DE DONDE SALE EL DATO. De los blobs `cuadre/YYYY-MM.json` que escribe
//  backfill/armar-cuadre-rojos.js desde las lineas de bodega de SAP. Cada mes
//  trae su dia a dia, asi que un rango que empieza o termina a mitad de mes
//  se arma sumando dias, sin estimar nada.
//
//  LOS SALDOS SE ENCADENAN, Y SI NO SE PUEDE SE DICE. El blob guarda flujos.
//  El saldo a una fecha pasada sale del ancla —el saldo vivo que SAP calculo
//  hoy, en `cuadre/ancla.json`— restando los flujos hacia atras. Si falta el
//  blob de algun mes entre el rango y el ancla, la cadena esta cortada y los
//  saldos vuelven en **null** con un aviso, NO en cero: un cero se lee como
//  un saldo medido y nadie lo nota.
//
//  VARIABLES DE ENTORNO
//    CUADRE_CONN       (o en su defecto OS_STORAGE_CONN, o BLOB_CONNECTION_STRING)
//    CUADRE_CONTAINER  (opcional, default "redtec-os-sap")
// ============================================================================

'use strict';

const B = require('../shared/blob-json.js');

const CONTENEDOR = process.env.CUADRE_CONTAINER || 'redtec-os-sap';
const PREFIJO = 'cuadre/';
const UNIVERSOS = ['clientes', 'retail'];

/* Los conceptos de cada pata, con su signo dentro del rollforward. El orden
   es el del informe, para que la vista los liste igual. */
const CONCEPTOS = {
  clientes: [['emision', 1], ['devolucion', -1], ['transferencias+reconfirmar', -1],
             ['entradaPalletReversa', 1]],
  retail: [['transferencias+reconfirmar', 1], ['otrasEntradas', 1],
           ['entradaPalletReversa', -1], ['retiros', -1]]
};

function conexion() {
  const c = process.env.CUADRE_CONN || process.env.OS_STORAGE_CONN || process.env.BLOB_CONNECTION_STRING;
  if (!c) throw new Error('Falta CUADRE_CONN (o OS_STORAGE_CONN, o BLOB_CONNECTION_STRING)');
  return c;
}

/* ── lo puro ────────────────────────────────────────────────────────────── */

function esFecha(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
function mesDe(f) { return String(f).slice(0, 7); }

/** Los meses que cubre un rango de fechas, los dos extremos incluidos. */
function mesesDe(desde, hasta) {
  const out = [];
  let a = Number(desde.slice(0, 4)), m = Number(desde.slice(5, 7));
  const aF = Number(hasta.slice(0, 4)), mF = Number(hasta.slice(5, 7));
  while (a < aF || (a === aF && m <= mF)) {
    out.push(a + '-' + String(m).padStart(2, '0'));
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

const CERO = () => ({
  emision: 0, devolucion: 0, 'transferencias+reconfirmar': 0,
  entradaPalletReversa: 0, retiros: 0, otrasEntradas: 0
});

/** Suma los flujos de una pata entre dos fechas, día por día.
 *
 *  SE SUMAN LOS DIAS Y NO EL TOTAL DEL MES, aunque el rango cubra el mes
 *  entero: así un rango que empieza el 12 y termina el 3 del mes siguiente da
 *  exactamente sus días, sin un caso especial que algún día quede mal. */
function sumarRango(blobs, universo, desde, hasta) {
  const t = CERO();
  let diasConDato = 0;
  (blobs || []).forEach(function (b) {
    const dias = (b && b.dias) || {};
    Object.keys(dias).forEach(function (d) {
      if (d < desde || d > hasta) return;
      const pata = dias[d] && dias[d][universo];
      if (!pata) return;
      diasConDato++;
      Object.keys(t).forEach(function (k) {
        const v = Number(pata[k]);
        if (isFinite(v)) t[k] += v;
      });
    });
  });
  return { flujos: t, dias: diasConDato };
}

/** El neto de una pata a partir de sus flujos y los signos del rollforward. */
function neto(universo, f) {
  return (CONCEPTOS[universo] || []).reduce(function (a, c) {
    return a + c[1] * (Number(f[c[0]]) || 0);
  }, 0);
}

/*  LOS SALDOS VIENEN DE QUIEN LOS CALCULA. NO SE ENCADENAN ACA.
 *
 *  La version anterior los despejaba: ancla menos los flujos posteriores.
 *  Parecia correcto y NO lo era, porque los flujos de este modulo son los
 *  CONCEPTOS del informe, no el movimiento de la bodega:
 *    · las reglas sacan pares (CLIENTES>RT13-105, RT04-160>CLIENTES) que el
 *      proveedor no cuenta pero que SI mueven el saldo
 *    · la produccion entra y sale sin par, asi que ningun concepto la ve
 *    · un documento fechado DESPUES del ancla ya esta dentro del saldo vivo
 *      —el InStock de SAP no mira la fecha— y el encadenado no lo restaba
 *  MEDIDO el 24-dic-2026, clientes al 30-nov: encadenando 216.543, contra
 *  215.148 de saldo-pool y 214.975 de M2LINK. Las tres causas sumaban 1.395.
 *
 *  Ahora el saldo lo manda saldo-pool.js, que mide el movimiento de la
 *  bodega entera y calza con M2LINK dentro del 0,1%. Su serie de cierres
 *  viaja a `cuadre/saldos.json` y aca solo se lee. Un dia que no este en la
 *  serie sale null con el motivo: no se interpola ni se arrastra el vecino,
 *  porque un saldo inventado se ve igual que uno medido. */
function saldosDeLaSerie(serie, universo, desde, hasta) {
  const s = (serie && serie[universo]) || null;
  if (!s) return { saldoInicial: null, saldoFinal: null, motivo: 'no hay serie de saldos' };
  /*  El saldo INICIAL del periodo es el cierre del dia ANTERIOR a `desde`:
   *  el cierre de un dia es la apertura del siguiente, por construccion. */
  const d = new Date(desde + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 1);
  const previo = d.toISOString().slice(0, 10);
  const ini = (s[previo] === undefined) ? null : Number(s[previo]);
  const fin = (s[hasta] === undefined) ? null : Number(s[hasta]);
  const faltan = [];
  if (ini === null) faltan.push('el cierre del ' + previo);
  if (fin === null) faltan.push('el cierre del ' + hasta);
  return { saldoInicial: ini, saldoFinal: fin,
           motivo: faltan.length ? ('la serie no tiene ' + faltan.join(' ni ')) : null };
}

/** La respuesta, con el MISMO contrato que daba RDTOut. */
function aContrato(universo, flujos, saldos, extra) {
  const f = flujos;
  /*  El oficial separaba `transferencias` de `salidaPalletReconfirmar`; el
   *  par de bodegas no las distingue, así que todo va en `transferencias` y
   *  `salidaPalletReconfirmar` queda en 0. La suma —que es lo que la vista
   *  usa en el cuadre— da igual, y el campo se declara en `_nota` para que
   *  nadie lea ese 0 como "no hubo reconfirmaciones". */
  const base = {
    saldoInicial: saldos.saldoInicial, saldoFinal: saldos.saldoFinal,
    diferencia: (saldos.saldoInicial == null || saldos.saldoFinal == null)
      ? null : saldos.saldoFinal - saldos.saldoInicial,
    emision: f.emision, devolucion: f.devolucion,
    transferencias: f['transferencias+reconfirmar'], salidaPalletReconfirmar: 0,
    entradaPalletReversa: f.entradaPalletReversa, retiros: f.retiros,
    otrasEntradas: f.otrasEntradas, otrasSalidas: 0, reubicacionSistema: 0
  };
  const ent = (universo === 'clientes')
    ? base.emision + base.entradaPalletReversa
    : base.transferencias + base.salidaPalletReconfirmar + base.otrasEntradas;
  const sal = (universo === 'clientes')
    ? base.devolucion + base.transferencias + base.salidaPalletReconfirmar
    : base.entradaPalletReversa + base.retiros + base.otrasSalidas + base.reubicacionSistema;
  base.totalEntradas = (base.saldoInicial == null) ? ent : base.saldoInicial + ent;
  base.totalSalida = (base.saldoInicial == null) ? sal : base.totalEntradas - sal;
  /*  EL RESIDUO, que es el control que el informe del proveedor llama asi.
   *
   *  El saldo lo mide saldo-pool sobre la bodega entera; los conceptos los
   *  mide este modulo. La diferencia es el movimiento que NINGUN concepto
   *  explica: los pares que las reglas excluyen y la produccion sin par.
   *  M2LINK lo muestra en 0 porque su saldo y sus conceptos estan alineados;
   *  los nuestros no del todo, y ESO HAY QUE MOSTRARLO. Esconderlo seria
   *  presentar como cuadrado algo que no cuadra. */
  base._residuo = (base.saldoInicial === null || base.saldoFinal === null)
    ? null
    : (base.saldoFinal - base.saldoInicial) - neto(universo, f);

  return Object.assign(base, {
    _fuente: 'M3DATA · blobs cuadre/ desde SAP (lineas de bodega)',
    _nota: 'transferencias incluye las reconfirmaciones: el par de bodegas no las separa. ' +
           'otrasSalidas y reubicacionSistema no se miden desde el Service Layer. ' +
           'Los SALDOS los mide saldo-pool.js sobre la bodega entera, no se derivan de estos flujos. ' +
           'En retail el saldo INCLUYE la ubicacion de sistema, que M2LINK excluye.',
    _universo: universo
  }, extra || {});
}

/* ── handler ───────────────────────────────────────────────────────────── */

module.exports = async function (context, req) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const responder = (s, b) => { context.res = { status: s, headers: headers, body: JSON.stringify(b) }; };
  if (req.method === 'OPTIONS') { context.res = { status: 204, headers: headers }; return; }

  try {
    const q = req.query || {};
    const universo = String(q.universo || 'clientes').toLowerCase();
    if (UNIVERSOS.indexOf(universo) < 0) {
      return responder(400, { error: 'universo tiene que ser clientes o retail' });
    }
    const desde = String(q.desde || ''), hasta = String(q.hasta || '');
    if (!esFecha(desde) || !esFecha(hasta)) {
      return responder(400, { error: 'faltan desde y hasta en formato AAAA-MM-DD' });
    }
    if (desde > hasta) return responder(400, { error: 'el rango esta al reves' });

    const cfg = B.configuracion(conexion());
    const serie = JSON.parse((await B.leerTexto(cfg, CONTENEDOR, PREFIJO + 'saldos.json')) || 'null');

    /*  Solo los meses del rango: los saldos ya no se despejan de los flujos,
     *  asi que no hace falta leer nada mas alla de `hasta`. */
    const meses = mesesDe(mesDe(desde) + '-01', hasta);
    const blobs = [];
    const faltantes = [];
    for (const m of meses) {
      const t = await B.leerTexto(cfg, CONTENEDOR, PREFIJO + m + '.json');
      if (t == null) { faltantes.push(m); continue; }
      try { blobs.push(JSON.parse(t)); } catch (e) { faltantes.push(m); }
    }

    const r = sumarRango(blobs, universo, desde, hasta);
    const saldos = saldosDeLaSerie(serie, universo, desde, hasta);

    const avisos = [];
    if (faltantes.length) avisos.push('faltan los blobs de ' + faltantes.join(', '));
    if (saldos.motivo) avisos.push('saldos no disponibles: ' + saldos.motivo);

    return responder(200, {
      data: aContrato(universo, r.flujos, saldos, {
        _dias: r.dias, _desde: desde, _hasta: hasta,
        _saldos: serie ? { fuente: serie.fuente || null, generado: serie.generado || null } : null,
        _avisos: avisos
      })
    });

  } catch (e) {
    context.log.error('cuadre-rojos error: ' + (e && e.message));
    return responder(500, { error: String((e && e.message) || e) });
  }
};

// Partes puras, expuestas para la suite. No forman parte del contrato HTTP.
module.exports.interno = {
  UNIVERSOS, CONCEPTOS, PREFIJO, esFecha, mesesDe, mesDe,
  sumarRango, neto, saldosDeLaSerie, aContrato, CERO
};
