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
   "  if (!planta) return 'fuera';", "  if (!planta) planta = 'Santiago';"],
  ['una linea sin fecha entra con fecha vacia',
   "  if (!dia) return 'sin-fecha';", "  if (!dia) { /* entra igual */ }"],
  ['sin fecha de cierre no se usa la de inicio',
   "  const dia = fechaIso(fila.cierre) || fechaIso(fila.inicio);", "  const dia = fechaIso(fila.cierre);"],

  /* ── las fechas ── */
  ['la fecha se lee como mm/dd/aaaa',
   "  if (m) return m[3] + '-' + m[2] + '-' + m[1];", "  if (m) return m[3] + '-' + m[1] + '-' + m[2];"],
  ['lo que no es fecha se deja pasar',
   "  if (/^\\d{4}-\\d{2}-\\d{2}/.test(s)) return s.slice(0, 10);",
   "  if (true) return s.slice(0, 10);"],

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
   "    if (visto.has(v)) return;\n    visto.add(v);", "    if (false) return;"],

  /* ── el serial de Excel: el defecto que perdio los dias nuevos ── */
  ['no se entiende el serial de Excel y el incremental entero se descarta',
   "  if (/^\\d+(?:[.,]\\d+)?$/.test(s)) {", "  if (false) {"],
  ['el serial se cuenta desde 1900 y la fecha se corre dos dias',
   "    return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000)",
   "    return new Date(Date.UTC(1900, 0, 1) + Math.floor(n) * 86400000)"],
  /*  La trampa del huso NO es sumar dias en local: `setDate` sobre una fecha
   *  local es consistente consigo misma y da lo mismo que UTC (comprobado entre
   *  los seriales 45000 y 46600: cero diferencias). La trampa es armar la fecha
   *  en UTC y despues LEERLA en local, que es lo que hace esta mutacion: en
   *  Santiago, la medianoche UTC del 6-abr-2026 es el 5 por la tarde. */
  ['el serial se arma en UTC pero se lee en hora local y pierde un dia',
   "      return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000)\n             .toISOString().slice(0, 10);",
   "      const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);\n      return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');"],
  ['sin reja, una cantidad se lee como fecha',
   "    if (Number.isFinite(n) && n >= 20000 && n <= 60000) {", "    if (Number.isFinite(n)) {"],
  ['la reja de abajo se abre y los numeros chicos entran',
   "n >= 20000 && n <= 60000", "n >= 0 && n <= 60000"],

  /* ── distinguir fuera de alcance de linea que no se pudo fechar ── */
  ['una OT del alcance sin fecha se confunde con una fuera de alcance',
   "  if (!dia) return 'sin-fecha';", "  if (!dia) return 'fuera';"],
  ['una linea fuera de alcance se cuenta como usada',
   "  if (!planta) return 'fuera';", "  if (!planta) return 'ok';"],

  /* ── la fusion de los archivos: lo nuevo de esta version ── */
  ['la OT se la queda el archivo mas viejo en vez del mas nuevo',
   "  if (dueno[k] === undefined) { dueno[k] = idx; return true; }\n  return dueno[k] === idx;",
   "  dueno[k] = idx;\n  return true;"],
  ['una OT que ya trajo un archivo mas nuevo se suma igual',
   "  if (dueno[k] === undefined) { dueno[k] = idx; return true; }",
   "  if (dueno[k] === undefined) { dueno[k] = idx; }\n  if (true) { return true; }"],
  ['dentro del mismo archivo solo entra la primera linea de cada OT',
   "  return dueno[k] === idx;", "  return false;"],
  ['una fila sin numero de documento se deja pasar y se duplica',
   "  if (!k) return false;", "  if (!k) return true;"],
  ['el numero de OT no se normaliza y 100 no es \'100\'',
   "  const k = String(clave == null ? '' : clave).trim();", "  const k = clave;"],
  ['los archivos se ordenan al reves y el historico gana el traslape',
   "    .sort((a, b) => (b.hasta - a.hasta) || (b.t - a.t));",
   "    .sort((a, b) => (a.hasta - b.hasta) || (a.t - b.t));"],
  ['el orden vuelve a depender de la fecha de modificacion de OneDrive',
   "    .sort((a, b) => (b.hasta - a.hasta) || (b.t - a.t));", "    .sort((a, b) => b.t - a.t);"],
  ['del nombre se toma la primera fecha y no el fin del rango',
   "  const u = /^(\\d{2})(\\d{2})(20\\d{2})$/.exec(todas[todas.length - 1]);",
   "  const u = /^(\\d{2})(\\d{2})(20\\d{2})$/.exec(todas[0]);"],
  ['la fecha del nombre se lee como mm/dd y el 18-dic queda en otro mes',
   "  const dd = Number(u[1]), mm = Number(u[2]), aaaa = Number(u[3]);",
   "  const mm = Number(u[1]), dd = Number(u[2]), aaaa = Number(u[3]);"],
  ['un mes imposible se acepta igual',
   "  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return 0;", "  ;"],
  ['el nombre sin fecha devuelve algo en vez de 0',
   "  if (!todas || !todas.length) return 0;", "  if (!todas || !todas.length) return 99999999;"],
  ['solo se lee el archivo mas nuevo de cada tipo',
   "    ot:   hay.filter(x => x.tipo === 'ot').map(x => path.join(carpeta, x.f)),",
   "    ot:   hay.filter(x => x.tipo === 'ot').slice(0, 1).map(x => path.join(carpeta, x.f)),"],

  /* ── clasificar los archivos ── */
  /*  NO se mutea el `sinTildes(nombre)` del clasificador: ni "inspec" ni
   *  "asiento" llevan tilde, asi que quitarlo no cambia el resultado con los
   *  nombres de hoy. Es una mutacion equivalente, no una prueba que falte. La
   *  funcion `sinTildes` si se mutea aparte, mas abajo. */
  ['sinTildes no saca nada',
   "  return String(s == null ? '' : s).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');",
   "  return String(s == null ? '' : s);"],
  ['el informe de inspeccion se clasifica como informe de OT',
   "  if (/OT[\\s_].*asiento|asiento.*OT/i.test(n)) return 'ot';", "  if (/OT/i.test(n)) return 'ot';"],
  ['el temporal de Excel entra como archivo bueno',
   "  if (!/\\.xlsx$/i.test(n) || /^~\\$/.test(n)) return null;", "  if (!/\\.xlsx$/i.test(n)) return null;"],
  ['cualquier xlsx de la carpeta se lee como informe de inspeccion',
   "  if (/inspec/i.test(n)) return 'insp';\n  return null;", "  return 'insp';"],

  /* ── la transferencia de inspeccion ── */
  ['los pallets se suman por cada linea de componente',
   "  if (tr && vistasTr[tr]) return 'repetida';\n  if (tr) vistasTr[tr] = 1;", "  ;"],
  ['la transferencia repetida se marca como nueva',
   "  if (tr && vistasTr[tr]) return 'repetida';", "  if (tr && vistasTr[tr]) return 'nueva';"],
  ['la transferencia se da por vista antes de contarla',
   "  if (tr && vistasTr[tr]) return 'repetida';\n  if (tr) vistasTr[tr] = 1;",
   "  if (tr) vistasTr[tr] = 1;\n  if (tr && vistasTr[tr]) return 'repetida';"],
  ['manda la fecha del documento y no la de entrada a planta',
   "  const dia = fechaIso(fila.fechaEntrada) || fechaIso(fila.fecha);", "  const dia = fechaIso(fila.fecha);"],
  ['una transferencia sin origen entra con origen vacio',
   "  if (!dia || !org) return '';", "  if (!dia) return '';"],
  ['el contador de documentos no avanza',
   "  origenes[k].docs++;", "  ;"],
  ['dos transferencias del mismo origen se pisan en vez de sumarse',
   "  origenes[k].pallets += numCrudo(fila.cantidad);", "  origenes[k].pallets = numCrudo(fila.cantidad);"]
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
    /*  TZ=America/Santiago a proposito: en UTC, armar la fecha con setDate local
     *  da el mismo resultado y la mutacion del cambio de hora quedaria viva. */
    try { execFileSync(process.execPath, [PRUEBA], { stdio: 'pipe',
                       env: Object.assign({}, process.env, { TZ: 'America/Santiago' }) }); }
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
