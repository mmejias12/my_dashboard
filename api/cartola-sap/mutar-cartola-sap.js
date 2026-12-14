#!/usr/bin/env node
/* ============================================================================
 *  api/cartola-sap/mutar-cartola-sap.js
 *
 *  Mete UN defecto por vez en el endpoint y exige que las pruebas lo maten.
 *  El fuente se restaura SIEMPRE en el finally.
 *
 *      node api/cartola-sap/mutar-cartola-sap.js
 * ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FUENTE = path.join(__dirname, 'index.js');
const PRUEBA = path.join(__dirname, 'test-cartola-sap.js');

const MUTACIONES = [
  ['se pegan dias que no dan la cantidad de la semana',
   "    if (cant !== (Number(fila.cantidad) || 0) ||\n        clp !== Math.round(Number(fila.netoCLP) || 0)) { descartadas++; continue; }",
   "    if (false) { descartadas++; continue; }"],
  ['se deja de mirar la plata y solo se mira la cantidad',
   "    if (cant !== (Number(fila.cantidad) || 0) ||\n        clp !== Math.round(Number(fila.netoCLP) || 0)) { descartadas++; continue; }",
   "    if (cant !== (Number(fila.cantidad) || 0)) { descartadas++; continue; }"],
  ['se deja de mirar la cantidad y solo se mira la plata',
   "    if (cant !== (Number(fila.cantidad) || 0) ||\n        clp !== Math.round(Number(fila.netoCLP) || 0)) { descartadas++; continue; }",
   "    if (clp !== Math.round(Number(fila.netoCLP) || 0)) { descartadas++; continue; }"],
  ['no se informa cuantas filas quedaron con dia',
   "    fila.dias = dias;\n    pegadas++;", "    fila.dias = dias;"],
  ['un detalle vacio se pega igual',
   "    if (!dias || !dias.length) continue;", "    if (!dias) continue;"],
  ['la llave de pegado se olvida del concepto',
   "  return [fecha10(f.periodoDesde), String(f.cardCode == null ? '' : f.cardCode),\n          String(f.itemCode == null ? '' : f.itemCode)].join('|');",
   "  return [fecha10(f.periodoDesde), String(f.cardCode == null ? '' : f.cardCode)].join('|');"],
  ['la llave de pegado se olvida de la semana',
   "  return [fecha10(f.periodoDesde), String(f.cardCode == null ? '' : f.cardCode),\n          String(f.itemCode == null ? '' : f.itemCode)].join('|');",
   "  return [String(f.cardCode == null ? '' : f.cardCode), String(f.itemCode == null ? '' : f.itemCode)].join('|');"],
  ['el interruptor ?dias=0 deja de apagar',
   "    if (String((req.query || {}).dias || '') !== '0') {", "    if (true) {"],
  ['el prefijo de dias se queda sin barra',
   "  const v = String(process.env.OS_CARTOLA_DIAS_PREFIJO || 'cartola-dias/');\n  return v.endsWith('/') ? v : v + '/';",
   "  const v = String(process.env.OS_CARTOLA_DIAS_PREFIJO || 'cartola-dias/');\n  return v;"],
  ['\"no existe\" vuelve a reconocerse por el texto del mensaje',
   "function esNoExiste(e) {", "function esNoExiste(e) {\n  if (e && /does not exist/.test(e.message || '')) return true;"]
];

const original = fs.readFileSync(FUENTE, 'utf8');
let muertas = 0, vivas = 0;

try {
  MUTACIONES.forEach(([titulo, de, a], i) => {
    if (original.indexOf(de) < 0) {
      console.log((i + 1) + '. NO APLICA (el fuente cambio): ' + titulo);
      vivas++;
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

console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones muertas, ' + vivas + ' vivas');
process.exit(vivas ? 1 : 0);
