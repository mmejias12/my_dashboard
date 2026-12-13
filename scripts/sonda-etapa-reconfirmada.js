#!/usr/bin/env node
// ============================================================================
//  scripts/sonda-etapa-reconfirmada.js  ·  ¿"Reconfirmada" es un estado nuevo
//                                           o el nombre nuevo de "Cerrada"?
//
//  POR QUÉ EXISTE. El reproceso histórico del 13-dic-2026 reportó 83.154
//  cambios de etapa en tres años, y en 2024 el 47% de TODAS las operaciones
//  del tramo. Eso no es plausible como evento de negocio. Las muestras que
//  dejó la bitácora dicen por qué: 119 de 179 son
//  `Transferencia Cerrada → Transferencia Reconfirmada` con la MISMA cantidad
//  confirmada.
//
//  Y ya nos pasó una vez: el 9-dic se contaron 850 diferencias y 659 eran
//  `Cerrada → Confirmada`, puro renombre de catálogo de Hollux. Si esto es lo
//  mismo —la vieja "Cerrada" repartida hoy entre "Confirmada" y
//  "Reconfirmada" según cuántas veces se confirmó— entonces el 83.154 no es la
//  cifra que se le muestra a logística, y decirle que se alinearon 83 mil
//  transferencias sería repetir el error.
//
//  CÓMO SE DECIDE. `confirmacionVeces` y `recepcionAnterior` viajan en la fila
//  traducida (redlink-fetch los conserva). La prueba:
//    · si las "Reconfirmada" tienen casi todas confirmacionVeces > 1, y
//      recepcionAnterior == cantidadConfirmada, entonces la reconfirmación no
//      movió la cantidad: es el catálogo nombrando un hecho viejo.
//    · si hay "Reconfirmada" con veces <= 1, o con recepcionAnterior distinta
//      de la cantidad, entonces SÍ pasó algo y hay que mirarlo.
//
//  SÓLO LEE. No escribe blobs, no toca Redlink más que con el GET del
//  histórico, y por omisión pide CINCO días (unos 8 MB), no un mes.
//
//  Uso:
//    $env:REDLINK_USER = '<usuario>'   (y REDLINK_PASS, REDLINK_CLIENT_SECRET)
//    node scripts/sonda-etapa-reconfirmada.js                       # 2024-01-01..2024-01-05
//    node scripts/sonda-etapa-reconfirmada.js 2025-06-01 2025-06-05
// ============================================================================
'use strict';

const RL = require('../api/shared/redlink-fetch.js');

const BP = process.env.REDLINK_BP || '433';

const norm = (v) => String(v === null || v === undefined ? '' : v)
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim();

const fmt = (n) => Number(n).toLocaleString('es-CL');
const pct = (n, d) => d ? (100 * n / d).toFixed(1) + '%' : '-';

// El reparto que importa: por etapa, cuántas tienen confirmacionVeces > 1 y en
// cuántas la recepción anterior coincide con la cantidad confirmada de hoy.
// Si coincide, la reconfirmación no movió pallets.
function repartir(filas) {
  const porEtapa = new Map();
  for (const f of (filas || [])) {
    if (!f) continue;
    const k = String(f.etapaOperacion || '(sin etapa)');
    if (!porEtapa.has(k)) {
      porEtapa.set(k, { etapa: k, n: 0, veces0: 0, veces1: 0, veces2mas: 0,
                        sinVeces: 0, anteriorIgual: 0, anteriorDistinta: 0, sinAnterior: 0 });
    }
    const g = porEtapa.get(k);
    g.n++;
    const v = f.confirmacionVeces;
    if (v === null || v === undefined || v === '') g.sinVeces++;
    else if (Number(v) === 0) g.veces0++;
    else if (Number(v) === 1) g.veces1++;
    else g.veces2mas++;

    const ant = f.recepcionAnterior;
    if (ant === null || ant === undefined || ant === '') g.sinAnterior++;
    else if (Number(ant) === Number(f.cantidadConfirmada || 0)) g.anteriorIgual++;
    else g.anteriorDistinta++;
  }
  return [...porEtapa.values()].sort((a, b) => b.n - a.n);
}

// EL VEREDICTO, y el campo con el que se decide.
//
// PRIMERA VERSIÓN EQUIVOCADA, y vale dejarlo escrito: se usaba
// `recepcionAnterior == cantidadConfirmada` como prueba de que la
// reconfirmación no movió pallets. NO SIRVE. Ya estaba medido en esta misma
// cuenta: en las 178 transferencias de Walmart con confirmacionVeces 2 o 3,
// `recepcionAnterior` era igual a `cantidadConfirmada` en las 178 — la
// confirmación ESCRIBE el valor de recepción, no lo acumula. O sea el campo
// vale lo mismo haya habido o no segunda confirmación: no distingue nada. Se
// sigue mostrando como contexto, pero fuera del veredicto.
//
// EL CAMPO QUE SÍ DECIDE es `confirmacionVeces`: una operación confirmada UNA
// sola vez no pudo haber sido reconfirmada. Si casi todas las que hoy se
// llaman "Reconfirmada" tienen veces 0 o 1, entonces el rótulo no está
// informando un segundo evento: es el nombre que Redlink le da hoy a lo que el
// blob guardó como "Cerrada".
function veredicto(reparto) {
  const r = reparto.filter(g => /reconfirmad/.test(norm(g.etapa)));
  const n = r.reduce((a, g) => a + g.n, 0);
  if (!n) return { texto: 'no hay ninguna "Reconfirmada" en este rango: nada que decidir', n: 0 };
  const dosMas  = r.reduce((a, g) => a + g.veces2mas, 0);
  const unaOmenos = r.reduce((a, g) => a + g.veces0 + g.veces1, 0);
  const sinVeces  = r.reduce((a, g) => a + g.sinVeces, 0);
  const igual   = r.reduce((a, g) => a + g.anteriorIgual, 0);
  const dist    = r.reduce((a, g) => a + g.anteriorDistinta, 0);
  const partes = [
    fmt(n) + ' reconfirmadas',
    'confirmadas UNA vez o ninguna: ' + fmt(unaOmenos) + ' (' + pct(unaOmenos, n) + ')',
    'confirmacionVeces > 1: ' + fmt(dosMas) + ' (' + pct(dosMas, n) + ')',
    'sin el campo: ' + fmt(sinVeces)
  ];
  // Sin el campo no se puede decidir: no se cuenta a favor de ninguna lectura.
  const esCatalogo = !sinVeces && unaOmenos >= n * 0.9;
  return { n: n, dosMas: dosMas, unaOmenos: unaOmenos, sinVeces: sinVeces,
           igual: igual, distinta: dist, esCatalogo: esCatalogo,
           texto: partes.join(' · ') };
}

module.exports = { repartir, veredicto, norm };

if (require.main === module) (async () => {
  const d1 = process.argv[2] || '2024-01-01';
  const d2 = process.argv[3] || '2024-01-05';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d1) || !/^\d{4}-\d{2}-\d{2}$/.test(d2)) {
    console.error('Uso: node scripts/sonda-etapa-reconfirmada.js [AAAA-MM-DD] [AAAA-MM-DD]');
    process.exit(2);
  }
  console.log('Sonda de etapas  BP ' + BP + '  ' + d1 + ' -> ' + d2 + '  (SOLO LECTURA)\n');

  const r = await RL.consultarRedlink(d1, d2, { bp: BP, agente: 'sonda-etapas' });
  const filas = (r && r.filas) || [];
  console.log('  ' + fmt(filas.length) + ' operaciones  ' +
              ((r && r.bytes ? (r.bytes / 1048576).toFixed(1) : '0') + ' MB') + '\n');

  // El ancho se arma a mano: console.log de node entiende %s pero NO el ancho
  // (%-38s sale impreso tal cual y la tabla queda ilegible).
  const izq = (v, n) => String(v).slice(0, n).padEnd(n);
  const der = (v, n) => String(v).padStart(n);
  const linea = (c) => '  ' + izq(c[0], 34) + der(c[1], 8) + der(c[2], 8) +
                       der(c[3], 8) + der(c[4], 9) + '  |' + der(c[5], 10) + der(c[6], 10);
  const reparto = repartir(filas);
  console.log(linea(['ETAPA', 'n', 'veces0', 'veces1', 'veces2+', 'ant.igual', 'ant.dist']));
  for (const g of reparto) {
    console.log(linea([g.etapa, fmt(g.n), fmt(g.veces0), fmt(g.veces1), fmt(g.veces2mas),
                       fmt(g.anteriorIgual), fmt(g.anteriorDistinta)]));
  }

  const v = veredicto(reparto);
  console.log('\n  ' + v.texto);
  if (v.n) {
    // El mensaje nombra la condicion que decidio, no una generica: la primera
    // version decia "movieron la cantidad" aunque el que fallara fuera el otro
    // criterio, y eso mandaba a buscar donde no era.
    if (v.esCatalogo) {
      console.log('  VEREDICTO: CATALOGO. ' + fmt(v.unaOmenos) + ' de ' + fmt(v.n) +
                  ' (' + pct(v.unaOmenos, v.n) + ') se confirmaron UNA sola vez o ninguna,');
      console.log('             asi que el rotulo "Reconfirmada" no esta informando un segundo');
      console.log('             evento: es como Redlink llama hoy a lo que el blob guardo como');
      console.log('             "Transferencia Cerrada". Esos casos NO se le informan a logistica.');
    } else if (v.sinVeces) {
      console.log('  VEREDICTO: NO SE PUEDE DECIDIR. ' + fmt(v.sinVeces) + ' fila(s) no traen');
      console.log('             confirmacionVeces, que es el unico campo que distingue.');
    } else {
      console.log('  VEREDICTO: HAY RECONFIRMACIONES DE VERDAD. ' + fmt(v.dosMas) + ' de ' + fmt(v.n) +
                  ' (' + pct(v.dosMas, v.n) + ')');
      console.log('             se confirmaron mas de una vez. Hay que mirarlas antes de contarlas.');
    }
    console.log('  (recepcionAnterior == cantidadConfirmada en ' + fmt(v.igual) + ' de ' + fmt(v.n) +
                ': es contexto, NO prueba —');
    console.log('   la confirmacion escribe ese valor, no lo acumula, asi que vale igual en los dos casos.)');
  }
  try { await RL.cerrarSesion(); } catch (e) {}
})().catch(e => { console.error('\nError: ' + (e && e.message ? e.message : e)); process.exit(1); });
