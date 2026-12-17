#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/mutar-armar-stock-historico.js
 *      node scripts/mutar-armar-stock-historico.js
 * ------------------------------------------------------------------------- */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FUENTE = path.join(__dirname, 'armar-stock-historico.js');
const PRUEBA = path.join(__dirname, 'test-armar-stock-historico.js');

const MUTACIONES = [
  /* ── la fecha, que es donde estuvo el defecto ── */
  ['vuelve a no entender el numero de serie de Excel',
   "  if (typeof v === 'number' && Number.isFinite(v)) {", "  if (false) {"],
  ['el origen del numero de serie se corre un dia',
   "    const ms = Date.UTC(1899, 11, 30) + Math.round(v) * 86400000;",
   "    const ms = Date.UTC(1899, 11, 31) + Math.round(v) * 86400000;"],
  ['el origen usa el 1 de enero de 1900',
   "    const ms = Date.UTC(1899, 11, 30) + Math.round(v) * 86400000;",
   "    const ms = Date.UTC(1900, 0, 1) + Math.round(v) * 86400000;"],
  ['se saca el rango y una cantidad se vuelve fecha',
   "    if (v < SERIE_MIN || v > SERIE_MAX) return '';", "    ;"],
  ['el borde de abajo del rango queda fuera',
   "    if (v < SERIE_MIN || v > SERIE_MAX) return '';",
   "    if (v <= SERIE_MIN || v > SERIE_MAX) return '';"],
  ['el borde de arriba queda fuera',
   "    if (v < SERIE_MIN || v > SERIE_MAX) return '';",
   "    if (v < SERIE_MIN || v >= SERIE_MAX) return '';"],
  ['un objeto Date invalido pasa igual',
   "  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);",
   "  if (v instanceof Date) return v.toISOString().slice(0, 10);"],
  ['la fecha dd/mm se lee como mm/dd',
   "  if (m) return m[3] + '-' + m[2] + '-' + m[1];", "  if (m) return m[3] + '-' + m[1] + '-' + m[2];"],

  /* ── el mundo ── */
  ['un archivo desconocido se toma como clientes',
   "  if (/_REDTEC_|_PLANTA_|SANTIAGO|TALCA/.test(n)) return 'REDTEC';\n  return null;",
   "  if (/_REDTEC_|_PLANTA_|SANTIAGO|TALCA/.test(n)) return 'REDTEC';\n  return 'CLIENTES';"],
  ['retail se confunde con clientes',
   "  if (/_RETAIL_|^RETAIL/.test(n)) return 'RETAIL';", "  if (false) return 'RETAIL';"],
  ['las bodegas propias no se reconocen',
   "  if (/_REDTEC_|_PLANTA_|SANTIAGO|TALCA/.test(n)) return 'REDTEC';", "  ;"],

  /* ── el agregado ── */
  ['el stock de las bodegas de un socio se reemplaza en vez de sumarse',
   "    a.stock += num(f[COL.stock]);", "    a.stock = num(f[COL.stock]);"],
  ['las entradas no se acumulan',
   "    a.entradas += num(f[COL.entrada]);", "    a.entradas = num(f[COL.entrada]);"],
  ['no se cuenta cuantas bodegas aportaron',
   "    a.bodegas++;", "    a.bodegas = 1;"],
  ['la llave pierde el mundo y los mundos se mezclan',
   "    const k = dia + '\\u0000' + mundo + '\\u0000' + socio;", "    const k = dia + '\\u0000' + socio;"],
  ['la llave pierde el dia y todo el historico se apila',
   "    const k = dia + '\\u0000' + mundo + '\\u0000' + socio;", "    const k = mundo + '\\u0000' + socio;"],
  ['una fila sin socio entra con socio vacio',
   "    if (!socio) continue;", "    ;"],
  ['una fila sin fecha entra igual',
   "    if (!dia) continue;", "    ;"],
  ['el nombre del socio no se recorta y se duplica',
   "    const socio = String(f[COL.socio] == null ? '' : f[COL.socio]).trim();",
   "    const socio = String(f[COL.socio] == null ? '' : f[COL.socio]);"],
  ['las columnas se leen corridas y el stock sale de la salida',
   "const COL = { fecha: 0, nivel: 1, socio: 2, bodega: 3, desc: 4, producto: 5,\n              entrada: 6, salida: 7, stock: 8 };",
   "const COL = { fecha: 0, nivel: 1, socio: 2, bodega: 3, desc: 4, producto: 5,\n              entrada: 6, salida: 8, stock: 7 };"],

  /* ── la compresion ── */
  ['las filas comprimidas salen sin ordenar',
   "    .sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 :\n                     a.mundo < b.mundo ? -1 : a.mundo > b.mundo ? 1 :\n                     a.socio < b.socio ? -1 : a.socio > b.socio ? 1 : 0));",
   "    ;"],
  ['la fila comprimida cambia el orden de sus posiciones',
   "    out.push([iDia[f.dia], iMun[f.mundo], iSoc[f.socio],\n              Math.round(f.entradas), Math.round(f.salidas), Math.round(f.stock), f.bodegas]);",
   "    out.push([iDia[f.dia], iMun[f.mundo], iSoc[f.socio],\n              Math.round(f.salidas), Math.round(f.entradas), Math.round(f.stock), f.bodegas]);"],
  ['el indice de dias se repite',
   "    if (iDia[f.dia] === undefined) { iDia[f.dia] = dias.length; dias.push(f.dia); }",
   "    { iDia[f.dia] = dias.length; dias.push(f.dia); }"],

  /* ── los huecos ── */
  ['los huecos no se buscan',
   "    if (!hay[s]) out.push(s);", "    ;"],
  ['el recorrido de dias no avanza en UTC',
   "    x.setUTCDate(x.getUTCDate() + 1);", "    x.setDate(x.getDate() + 1);"],
  ['los dias no se ordenan antes de buscar huecos',
   "  const ds = (dias || []).slice().sort();", "  const ds = (dias || []).slice();"],

  /* ── numeros y csv ── */
  ['num deja pasar NaN',
   "  return Number.isFinite(n) ? n : 0;\n}\n\n/* ------------------------------------------------------------ agregado -- */",
   "  return n;\n}\n\n/* ------------------------------------------------------------ agregado -- */"],
  ['el csv deja el punto decimal',
   "  if (typeof v === 'number') return String(v).replace('.', ',');",
   "  if (typeof v === 'number') return String(v);"],
  ['el cero se escribe como vacio en el csv',
   "  if (v === null || v === undefined) return '';", "  if (!v && v !== '') return '';"]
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
    try {
      execFileSync(process.execPath, [PRUEBA], { stdio: 'pipe',
        env: Object.assign({}, process.env, { TZ: 'America/Santiago' }) });
    } catch (e) { murio = true; }
    if (murio) { muertas++; console.log((i + 1) + '. muerta   · ' + titulo); }
    else       { vivas++;   console.log((i + 1) + '. VIVA     · ' + titulo); }
  });
} finally {
  fs.writeFileSync(FUENTE, original);
}

console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones muertas, ' + vivas + ' vivas' +
            (rancias ? ', ' + rancias + ' RANCIAS (no se aplicaron)' : ''));
process.exit(vivas || rancias ? 1 : 0);
