#!/usr/bin/env node
// ============================================================================
//  scripts/test-sonda-etapa-reconfirmada.js
//
//  Pruebas de scripts/sonda-etapa-reconfirmada.js, con arnes de mutaciones.
//
//  Lo que decide esta sonda es si el numero que se le manda a logistica son
//  83.154 transferencias alineadas o una fraccion de eso. Ya nos equivocamos
//  una vez contando un renombre de catalogo como cambio de negocio (el 78% del
//  9-dic), asi que el veredicto tiene que estar probado y no salir de una
//  impresion.
//
//    node scripts/test-sonda-etapa-reconfirmada.js
//    node scripts/test-sonda-etapa-reconfirmada.js --mutaciones
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, 'sonda-etapa-reconfirmada.js');

function cargar(fuente) {
  const m = new Module(RUTA, null);
  m.filename = RUTA;
  m.paths = Module._nodeModulePaths(path.dirname(RUTA));
  m._compile(fuente, RUTA);
  return m.exports;
}

let ok = 0, fallos = [];
function prueba(n, fn) {
  try { fn(); ok++; }
  catch (e) { fallos.push(n + ' -> ' + (e && e.message ? e.message : String(e))); }
}
function igual(a, b, m) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((m || '') + ' esperaba ' + y + ' y vino ' + x);
}
function cierto(v, m) { if (!v) throw new Error(m || 'esperaba verdadero'); }
function falso(v, m) { if (v) throw new Error(m || 'esperaba falso'); }

// Una fila traducida, con los dos campos que deciden.
const f = (etapa, veces, ant, conf) => ({
  etapaOperacion: etapa, confirmacionVeces: veces,
  recepcionAnterior: ant, cantidadConfirmada: conf
});
const reconf = (veces, ant, conf) => f('Transferencia Reconfirmada', veces, ant, conf);

function correr(S) {
  ok = 0; fallos = [];

  /* ---- el reparto ------------------------------------------------------ */

  prueba('P01 agrupa por etapa y cuenta', () => {
    const r = S.repartir([reconf(2, 10, 10), reconf(3, 7, 7), f('Transferencia Anulada', 0, null, 0)]);
    igual(r.map(g => [g.etapa, g.n]),
          [['Transferencia Reconfirmada', 2], ['Transferencia Anulada', 1]]);
  });

  prueba('P02 ordena de mayor a menor', () => {
    const r = S.repartir([f('A', 1, null, 0), f('B', 1, null, 0), f('B', 1, null, 0)]);
    igual(r.map(g => g.etapa), ['B', 'A']);
  });

  prueba('P03 separa confirmacionVeces en 0, 1 y 2 o mas', () => {
    const r = S.repartir([reconf(0, null, 0), reconf(1, null, 0), reconf(2, null, 0), reconf(7, null, 0)]);
    igual([r[0].veces0, r[0].veces1, r[0].veces2mas], [1, 1, 2]);
  });

  prueba('P04 una fila sin el campo veces no se cuenta como cero', () => {
    // Cero y "no vino" son cosas distintas: si el campo faltara en el contrato,
    // contarlo como cero daria un veredicto de catalogo falso.
    const r = S.repartir([reconf(null, null, 0), reconf(undefined, null, 0), reconf('', null, 0)]);
    igual([r[0].sinVeces, r[0].veces0], [3, 0]);
  });

  prueba('P05 compara recepcionAnterior contra la cantidad de hoy', () => {
    // Es LA prueba: si la anterior es igual a la de hoy, la reconfirmacion no
    // movio pallets.
    const r = S.repartir([reconf(2, 10, 10), reconf(2, 9, 20), reconf(2, null, 5)]);
    igual([r[0].anteriorIgual, r[0].anteriorDistinta, r[0].sinAnterior], [1, 1, 1]);
  });

  prueba('P06 el texto y el numero se comparan como numero', () => {
    // Redlink manda numeros, el blob puede devolverlos texto: '10' y 10 son la
    // misma cantidad y no un descalce.
    const r = S.repartir([reconf(2, '10', 10)]);
    igual(r[0].anteriorIgual, 1);
  });

  prueba('P07 una fila nula o sin etapa no revienta', () => {
    const r = S.repartir([null, { confirmacionVeces: 2 }]);
    igual(r.map(g => [g.etapa, g.n]), [['(sin etapa)', 1]]);
    igual(S.repartir(null), []);
  });

  /* ---- el veredicto ---------------------------------------------------- */

  prueba('P10 sin reconfirmadas no hay nada que decidir', () => {
    const v = S.veredicto(S.repartir([f('Transferencia Confirmada', 1, null, 4)]));
    igual(v.n, 0);
    cierto(/nada que decidir/.test(v.texto), v.texto);
  });

  prueba('P11 confirmadas UNA sola vez: el rotulo es CATALOGO', () => {
    // Una operacion confirmada una vez no pudo ser reconfirmada, asi que
    // "Reconfirmada" no esta informando un segundo evento.
    const v = S.veredicto(S.repartir([reconf(1, 10, 10), reconf(1, 7, 7), reconf(0, 5, 5)]));
    cierto(v.esCatalogo);
    igual([v.n, v.unaOmenos, v.dosMas], [3, 3, 0]);
  });

  prueba('P12 si de verdad se confirmaron dos veces, NO es catalogo', () => {
    const filas = [];
    for (let i = 0; i < 8; i++) filas.push(reconf(3, 10, 10));
    for (let i = 0; i < 2; i++) filas.push(reconf(1, 10, 10));
    const v = S.veredicto(S.repartir(filas));
    falso(v.esCatalogo, '80% con veces 3 son reconfirmaciones reales');
    igual([v.dosMas, v.unaOmenos], [8, 2]);
  });

  prueba('P13 recepcionAnterior NO decide: vale igual en los dos casos', () => {
    // Medido en esta cuenta: en las 178 transferencias de Walmart con veces 2
    // o 3, recepcionAnterior era igual a cantidadConfirmada en las 178. La
    // confirmacion ESCRIBE ese valor, no lo acumula. Usarlo como prueba fue el
    // error de la primera version.
    const todas = [];
    for (let i = 0; i < 10; i++) todas.push(reconf(3, 10, 10));
    const v = S.veredicto(S.repartir(todas));
    igual(v.igual, 10, 'la anterior coincide en las diez...');
    falso(v.esCatalogo, '...y aun asi son reconfirmaciones de verdad');
  });

  prueba('P14 el umbral es 90% confirmadas una vez o ninguna', () => {
    const arma = (n1, n2) => {
      const filas = [];
      for (let i = 0; i < n1; i++) filas.push(reconf(1, 10, 10));
      for (let i = 0; i < n2; i++) filas.push(reconf(3, 10, 10));
      return S.veredicto(S.repartir(filas));
    };
    cierto(arma(90, 10).esCatalogo, 'justo en el borde pasa');
    falso(arma(89, 11).esCatalogo, 'uno mas y no');
  });

  prueba('P16 sin el campo veces no se decide nada', () => {
    // Equivocarse para el lado de "no se puede decidir" es barato; dar por
    // catalogo algo que no se midio, no.
    const filas = [];
    for (let i = 0; i < 20; i++) filas.push(reconf(1, 10, 10));
    filas.push(reconf(null, 10, 10));
    const v = S.veredicto(S.repartir(filas));
    falso(v.esCatalogo, 'una sola fila sin el campo ya bloquea el veredicto');
    igual(v.sinVeces, 1);
  });

  prueba('P17 el caso REAL del 13-dic-2026 da catalogo', () => {
    // 2024-01-01..05 en vivo: 1.181 reconfirmadas, 1.179 con veces 1, 2 con
    // veces 2+, y recepcionAnterior igual en las 1.181.
    const filas = [];
    for (let i = 0; i < 1179; i++) filas.push(reconf(1, 10, 10));
    for (let i = 0; i < 2; i++)    filas.push(reconf(2, 10, 10));
    const v = S.veredicto(S.repartir(filas));
    cierto(v.esCatalogo, 'el 99,8% se confirmo una sola vez');
    igual([v.n, v.unaOmenos, v.dosMas], [1181, 1179, 2]);
  });

  prueba('P15 la etapa se reconoce sin tildes ni mayusculas', () => {
    const v = S.veredicto(S.repartir([f('TRANSFERENCIA RECONFIRMADA', 2, 10, 10)]));
    igual(v.n, 1, 'tiene que encontrarla igual');
    igual(S.norm('  Transferencia   RECONFIRMADA '), 'transferencia reconfirmada');
  });

  return { ok: ok, fallos: fallos };
}

/* ======================================================================== */
/*  Las mutaciones: cada una tiene que morir                                */
/* ======================================================================== */

const MUTACIONES = [
  ['M01 no separa veces 1 de veces 2+',        /else if \(Number\(v\) === 1\) g\.veces1\+\+;/, 'else if (Number(v) >= 1) g.veces1++;'],
  ['M02 el campo ausente cuenta como cero',    /if \(v === null \|\| v === undefined \|\| v === ''\) g\.sinVeces\+\+;/, 'if (false) g.sinVeces++;'],
  ['M03 la recepcion anterior no se compara',  /else if \(Number\(ant\) === Number\(f\.cantidadConfirmada \|\| 0\)\) g\.anteriorIgual\+\+;/, 'else g.anteriorIgual++;'],
  ['M04 compara como texto y no como numero',  /Number\(ant\) === Number\(f\.cantidadConfirmada \|\| 0\)/, 'ant === f.cantidadConfirmada'],
  ['M05 el reparto no ordena',                 /\.sort\(\(a, b\) => b\.n - a\.n\)/, ''],
  ['M06 el reparto ordena al reves',           /\.sort\(\(a, b\) => b\.n - a\.n\)/, '.sort((a, b) => a.n - b.n)'],
  ['M07 una fila sin etapa se pierde',         /const k = String\(f\.etapaOperacion \|\| '\(sin etapa\)'\);/, 'const k = String(f.etapaOperacion);'],
  ['M08 el veredicto vuelve a decidir por la cantidad', /const esCatalogo = !sinVeces && unaOmenos >= n \* 0\.9;/, 'const esCatalogo = dist <= n * 0.1;'],
  ['M09 el veredicto se fija en veces>1 en vez de veces<=1', /const esCatalogo = !sinVeces && unaOmenos >= n \* 0\.9;/, 'const esCatalogo = !sinVeces && dosMas >= n * 0.9;'],
  ['M10 el veredicto dice catalogo siempre',   /const esCatalogo = !sinVeces && unaOmenos >= n \* 0\.9;/, 'const esCatalogo = true;'],
  ['M11 el umbral se afloja',                  /unaOmenos >= n \* 0\.9/, 'unaOmenos >= n * 0.5'],
  ['M12 las filas sin el campo no bloquean',   /const esCatalogo = !sinVeces &&/, 'const esCatalogo = true &&'],
  ['M16 veces0 no cuenta como "una vez o ninguna"', /g\.veces0 \+ g\.veces1/, 'g.veces1'],
  ['M13 no reconoce la etapa sin normalizar',  /r = reparto\.filter\(g => \/reconfirmad\/\.test\(norm\(g\.etapa\)\)\)/, "r = reparto.filter(g => /Reconfirmada/.test(g.etapa))"],
  ['M14 la etapa se busca entera y exacta',    /\/reconfirmad\/\.test\(norm\(g\.etapa\)\)/, "norm(g.etapa) === 'reconfirmada'"],
  ['M15 los espacios de mas rompen el norm',   /\.toLowerCase\(\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\)/, '.toLowerCase()']
];

async function mutar() {
  const fuente = fs.readFileSync(RUTA, 'utf8');
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(fuente)) { noAplican.push(nombre); continue; }
    const mutado = fuente.replace(busca, pone);
    if (mutado === fuente) { noAplican.push(nombre); continue; }
    let r;
    try { r = correr(cargar(mutado)); } catch (e) { muertas++; continue; }
    if (r.fallos.length) muertas++; else vivas.push(nombre);
  }
  return { vivas, muertas, noAplican, total: MUTACIONES.length };
}

(async function () {
  const S = require(RUTA);
  const r = correr(S);
  console.log('\nPruebas: ' + r.ok + ' pasan, ' + r.fallos.length + ' fallan');
  for (const x of r.fallos) console.log('  FALLA ' + x);

  if (!r.fallos.length || process.argv.indexOf('--mutaciones') >= 0) {
    const m = await mutar();
    console.log('\nMutaciones: ' + m.muertas + ' de ' + m.total + ' mueren');
    for (const n of m.noAplican) console.log('  NO APLICA  ' + n);
    for (const n of m.vivas)     console.log('  SOBREVIVE  ' + n);
    if (m.vivas.length || m.noAplican.length) process.exit(1);
  }
  process.exit(r.fallos.length ? 1 : 0);
})();
