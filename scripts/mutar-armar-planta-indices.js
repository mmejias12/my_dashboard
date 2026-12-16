#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/mutar-armar-planta-indices.js
 *      node scripts/mutar-armar-planta-indices.js
 * ------------------------------------------------------------------------- */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FUENTE = path.join(__dirname, 'armar-planta-indices.js');
const PRUEBA = path.join(__dirname, 'test-armar-planta-indices.js');

const MUTACIONES = [
  /* ── la produccion, que es el denominador de dos de los tres indices ── */
  ['la produccion se suma por linea y queda multiplicada',
   "  if (doc && !vistos[doc]) {\n    vistos[doc] = 1;", "  if (doc) {"],
  ['la produccion incluye la pintura',
   "    if (PLANTA_REP[padre]) a.produccion += plan;\n    else if (PLANTA_PIN[padre]) a.pintados += plan;",
   "    if (PLANTA_REP[padre] || PLANTA_PIN[padre]) a.produccion += plan;"],
  ['la inspeccion se cuenta como produccion',
   "    else if (PLANTA_INSP[padre]) a.inspeccionados += plan;",
   "    else if (PLANTA_INSP[padre]) a.produccion += plan;"],

  /* ── las piezas y los clavos ── */
  ['la madera de una OT de pintura cuenta como pieza cambiada',
   "  if (PLANTA_REP[padre] && MADERA[comp]) {", "  if (MADERA[comp]) {"],
  ['las piezas se reemplazan en vez de sumarse',
   "    a.maderas[p] = (a.maderas[p] || 0) + cons;\n    a.piezas += cons;",
   "    a.maderas[p] = cons;\n    a.piezas += cons;"],
  ['el total de piezas no acumula',
   "    a.piezas += cons;", "    a.piezas = cons;"],
  ['los clavos se cuentan en rollos y no en unidades',
   "    a.clavos += cons * c.unidades;", "    a.clavos += cons;"],
  ['el rollo grande usa 300 unidades como los otros',
   "  '30114111110': { calibre: 'grande',   unidades: 225 },",
   "  '30114111110': { calibre: 'grande',   unidades: 300 },"],
  ['se deja fuera el codigo \"R\" de los clavos',
   "  '30114101110': { calibre: 'grande',   unidades: 225 }", "  'NO-EXISTE': { calibre: 'grande', unidades: 225 }"],
  ['los rollos no se agrupan por calibre',
   "    a.rollos[c.calibre] = (a.rollos[c.calibre] || 0) + cons;", "    a.rollos[comp] = cons;"],

  /* ── la tinta ── */
  ['solo cuenta el codigo viejo de la tinta',
   "const TINTA = ['47114211110', '48114211110'];", "const TINTA = ['48114211110'];"],
  ['los litros se reemplazan en vez de sumarse',
   "    a.litros += cons;", "    a.litros = cons;"],

  /* ── la planta ── */
  ['Planta 2 se mezcla con Santiago',
   "  'REP-PAL-ROJOS-PLANTA2': 'Santiago P2',", "  'REP-PAL-ROJOS-PLANTA2': 'Santiago',"],
  ['una OT de pallet blanco entra igual',
   "  if (!planta) return false;", "  if (!planta) planta = 'Santiago';"],
  ['una linea sin fecha entra con fecha vacia',
   "  if (!dia) return false;", "  if (!dia) return true;"],
  ['sin fecha de cierre no se usa la de inicio',
   "  const dia = fechaIso(fila.cierre) || fechaIso(fila.inicio);", "  const dia = fechaIso(fila.cierre);"],

  /* ── las fechas ── */
  ['la fecha se lee como mm/dd/aaaa',
   "  if (m) return m[3] + '-' + m[2] + '-' + m[1];", "  if (m) return m[3] + '-' + m[1] + '-' + m[2];"],
  ['lo que no es fecha se deja pasar',
   "  if (/^\\d{4}-\\d{2}-\\d{2}/.test(s)) return s.slice(0, 10);\n  return '';",
   "  return s.slice(0, 10);"],

  /* ── los indices ── */
  ['un denominador en cero devuelve cero en vez de nada',
   "    icc: prod ? (Number(t.piezas) || 0) / prod : null,", "    icc: (Number(t.piezas) || 0) / prod,"],
  ['el IUP se calcula al reves, litros por pallet',
   "    iup: lit ? (Number(t.pintados) || 0) / lit : null", "    iup: lit ? lit / (Number(t.pintados) || 1) : null"],
  ['el IUC se divide por los litros en vez de la produccion',
   "    iuc: prod ? (Number(t.clavos) || 0) / prod : null,", "    iuc: lit ? (Number(t.clavos) || 0) / lit : null,"],

  /* ── totalizar ── */
  ['totalizar no suma las piezas por tipo',
   "    for (const k of Object.keys(d.maderas || {})) t.maderas[k] = (t.maderas[k] || 0) + d.maderas[k];",
   "    for (const k of Object.keys(d.maderas || {})) t.maderas[k] = d.maderas[k];"],
  ['totalizar no suma los rollos',
   "    for (const k of Object.keys(d.rollos || {})) t.rollos[k] = (t.rollos[k] || 0) + d.rollos[k];",
   "    ;"],
  ['totalizar pierde los inspeccionados',
   "    t.inspeccionados += d.inspeccionados || 0;", "    ;"],

  /* ── numeros y privacidad ── */
  ['num deja pasar NaN',
   "  return Number.isFinite(n) ? n : 0;\n}\n\n/*  Para los campos que ya vienen como numero de Excel, sin separadores. */",
   "  return n;\n}\n\n/*  Para los campos que ya vienen como numero de Excel, sin separadores. */"],
  ['el filtro de prohibidos no mira dentro de los arreglos',
   "    if (Array.isArray(v)) { for (const x of v) hurgar(x); return; }", "    if (Array.isArray(v)) return;"],
  ['el filtro se cuelga con una referencia circular',
   "    if (visto.has(v)) return;\n    visto.add(v);", "    if (false) return;"]
];

const original = fs.readFileSync(FUENTE, 'utf8');
let muertas = 0, vivas = 0, rancias = 0;

try {
  MUTACIONES.forEach(([titulo, de, a], i) => {
    if (original.indexOf(de) < 0) {
      console.log((i + 1) + '. NO APLICA (el fuente cambio): ' + titulo);
      rancias++;
      return;
    }
    fs.writeFileSync(FUENTE, original.replace(de, a));
    let murio = false;
    try { execFileSync(process.execPath, [PRUEBA], { stdio: 'pipe' }); }
    catch (e) { murio = true; }
    if (murio) { muertas++; console.log((i + 1) + '. muerta   · ' + titulo); }
    else       { vivas++;   console.log((i + 1) + '. VIVA     · ' + titulo); }
  });
} finally {
  fs.writeFileSync(FUENTE, original);
}

console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones muertas, ' + vivas + ' vivas' +
            (rancias ? ', ' + rancias + ' RANCIAS (no se aplicaron)' : ''));
process.exit(vivas || rancias ? 1 : 0);
