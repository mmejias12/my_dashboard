#!/usr/bin/env node
/*  ¿Sirve de algo test-saldo-sistema.js? Se le mete un error al script, uno
 *  por vez, y se exige que el test SE CAIGA.
 *  CORRIDA BASE PRIMERO: un arnés con el test caído informa todo muerto.
 */
const { execFileSync } = require('child_process');
const fs = require('fs'); const path = require('path');
const A = path.join(__dirname, 'saldo-sistema-retail.js');
const T = path.join(__dirname, 'test-saldo-sistema.js');
const original = fs.readFileSync(A, 'utf8');
const corre = () => { try { execFileSync('node', [T], { stdio: 'pipe' }); return true; } catch (e) { return false; } };

console.log('CORRIDA BASE: ¿pasa el test con el script intacto?');
if (!corre()) { console.error('  NO. Abortando: el arnés no mide nada con el test caído.'); process.exit(2); }
console.log('  sí.\n');

const M = [
  ['cuenta como de sistema las que NO lo son',
   'if (!esSis) { noSistema++; continue; }', 'if (esSis) { noSistema++; continue; }'],
  ['no descarta las de otra bodega',
   "if (objetivo && w && w !== objetivo) { deOtra++; continue; }", "if (false) { deOtra++; continue; }"],
  ['descarta en silencio las que no dicen bodega',
   'if (objetivo && !w) sinCampo++;', 'if (objetivo && !w) { sinCampo++; continue; }'],
  ['no filtra las filas por ubicación',
   'if (!f || !bins || !bins.has || !bins.has(f.BinAbsEntry)) { fuera++; continue; }',
   'if (!f) { fuera++; continue; }'],
  ['acepta fechas que no son fechas',
   "if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(d)) { sinFecha++; continue; }", 'if (false) { sinFecha++; continue; }'],
  ['sin semilla devuelve 0 en vez de null',
   "return { dias: out, nivelFinal: null, motivo: 'sin semilla no se puede afirmar un nivel, sólo la variación' };",
   "return { dias: out, nivelFinal: 0, motivo: null };"],
  ['hacia adelante resta en vez de sumar',
   'n += porDia.get(d);\n    nivel.set(d, n);', 'n -= porDia.get(d);\n    nivel.set(d, n);'],
  ['hacia atrás suma en vez de restar',
   'm -= porDia.get(d);', 'm += porDia.get(d);'],
  ['el día de la semilla no vale la semilla',
   'if (d <= al) continue;', 'if (d < al) continue;'],
  ['derivaDesde incluye el día de la semilla',
   'for (const [dia, v] of porDia) if (dia > al) { n += v; d++; }',
   'for (const [dia, v] of porDia) if (dia >= al) { n += v; d++; }'],
  ['acepta una semilla anterior a los blobs leidos',
   "if (al < primero) {", "if (false) {"],
  ['la guarda compara contra el ultimo mes y no el primero',
   'const primero = ms[0] + \'-01\';', 'const primero = ms[ms.length-1] + \'-01\';'],
  ['sin blobs igual encadena',
   "if (!ms.length) return { ok: false, motivo: 'no se leyó ningún blob: no hay con qué encadenar' };",
   'if (!ms.length) return { ok: true, motivo: null };'],
  ['una ubicación sin AbsEntry entra igual',
   'if (!u || u.AbsEntry == null) continue;', 'if (!u) continue;'],
];

let muertas = 0; const vivas = [];
M.forEach(([r, de, a], i) => {
  if (original.split(de).length - 1 !== 1) { console.log(`  ${i+1}. ${r}\n      NO APLICADA: el texto no aparece exactamente una vez.`); vivas.push(r + ' (no aplicada)'); return; }
  fs.writeFileSync(A, original.replace(de, a));
  const sobrevive = corre();
  fs.writeFileSync(A, original);
  if (sobrevive) { console.log(`  ${i+1}. ${r}\n      VIVA — el test no la detecta.`); vivas.push(r); }
  else { console.log(`  ${i+1}. ${r} — muerta`); muertas++; }
});
fs.writeFileSync(A, original);
console.log(`\n${muertas} de ${M.length} mutaciones muertas.`);
if (vivas.length) { console.log('Sobreviven:'); vivas.forEach(v => console.log('  · ' + v)); }
process.exit(vivas.length ? 1 : 0);
