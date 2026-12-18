#!/usr/bin/env node
// ============================================================================
//  scripts/mutar-ops-emisiones.js  ·  arnes de mutaciones de data/ops-emisiones.js
//
//  PARA QUE SIRVE. Una suite verde no prueba que las pruebas sirvan: prueba
//  que no fallaron. Este arnes rompe el motor a proposito, una rotura a la
//  vez, y exige que la suite se ponga roja. Una mutacion que SOBREVIVE es una
//  linea que ninguna prueba esta mirando.
//
//  Importa aca mas que en otros lados: este archivo decide que emisiones
//  cuentan como demanda del dia. Si una regla se rompe en silencio, el area
//  programa camiones con una cifra equivocada.
//
//  Uso:  node scripts/mutar-ops-emisiones.js
//
//  Una mutacion quedo documentada como EQUIVALENTE y no esta en la lista; su
//  explicacion esta donde correspondia.
// ============================================================================
'use strict';
const fs = require('fs'), cp = require('child_process'), path = require('path'), os = require('os');

const RAIZ   = path.join(__dirname, '..');
const FUENTE = path.join(RAIZ, 'data', 'ops-emisiones.js');
const SUITE  = path.join(__dirname, 'test-ops-emisiones.js');
const base   = fs.readFileSync(FUENTE, 'utf8');

const M = [
 ["M01 emision por 'contiene' y no por prefijo","norm(op).indexOf('emision') === 0","norm(op).indexOf('emision') >= 0"],
 ["M02 no normaliza tildes",".normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').trim().toLowerCase()",".trim().toLowerCase()"],
 ["M03 anulada se cuenta igual","if (esAnulada(f)) continue;                 // anuladas: fuera, como siempre",""],
 ["M04 bajada no exige etapa cerrada","if (norm(f.etapaOperacion).indexOf('cerrad') < 0) return false;",""],
 ["M05 bajada no exige confirmada en cero","if (Number(f.cantidadConfirmada || 0) !== 0) return false;",""],
 ["M06 bajada acepta solicitada cero","return Number(f.cantidadSolicitada || 0) > 0;","return true;"],
 ["M07 la bajada solo sale de lo solicitado","      continue;                                 // la fila sale entera","      c.desp += Number(f.cantidadDespachada || 0); T.desp += Number(f.cantidadDespachada || 0); continue;"],
 ["M08 la bajada no se descuenta","    if (esBajada(f)) {","    if (false) {"],
 ["M09 lo bajado no se acumula","      c.bajado += q; c.nBajadas++;","      c.nBajadas++;"],
 ["M10 Talca y Stgo invertidos","if (s.indexOf('talca') >= 0) return 'Talca';","if (s.indexOf('talca') >= 0) return 'Stgo';"],
 ["M11 no reconoce la sigla STGO","s.indexOf('stgo') >= 0 || s.indexOf('santiago') >= 0","s.indexOf('santiago') >= 0"],
 ["M12 una bodega nueva cae en una bolsa","return String(b).trim() || 'Otra';","return 'Otra';"],
 ["M13 las ciudades no se ordenan","Object.keys(m).sort()","Object.keys(m)"],
 ["M14 las bajas no se ordenan por tamaño","bajadas.sort((a, b) => b.solicitada - a.solicitada ||","bajadas.sort((a, b) => 0 ||"],
 ["M15 el aviso aparece sin bajas","if (!t || !t.nBajadas) return '';",""],
 ["M16 el aviso no distingue singular de plural","(t.nBajadas === 1 ? ' emision cerrada' : ' emisiones cerradas')","' emisiones cerradas'"],
 ["M17 la lista de dias no tiene tope","i < DIAS_TOPE && d <= hasta","d <= hasta"],
// M18 (quitar la guarda `if (desde > hasta)`) es un MUTANTE EQUIVALENTE y por
// eso no esta en la lista: con el rango al reves la condicion del bucle ya es
// falsa en la primera vuelta y devuelve la lista vacia igual. La guarda se
// conserva porque deja dicho en el codigo que un rango invertido no es un
// error a reportar sino una ventana sin dias.
 ["M19 la lista de dias acepta basura","if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(String(desde)) || !/^\\d{4}-\\d{2}-\\d{2}$/.test(String(hasta))) return dias;",""],
 ["M20 la lista de dias no incluye el ultimo","d <= hasta","d < hasta"],
 ["M21 la agenda cuenta anuladas y bajadas","if (esAnulada(f) || esBajada(f)) continue;",""],
 ["M22 la agenda cuenta retiros","if (!f || !esEmision(f.operacion)) continue;\n    if (esAnulada(f) || esBajada(f)) continue;","if (!f) continue;\n    if (esAnulada(f) || esBajada(f)) continue;"],
 ["M23 la agenda no recorta la hora de la fecha","const d = soloFecha(f.fechaRequerida);","const d = f.fechaRequerida;"],
 ["M24 la agenda omite los dias sin emisiones","dias.forEach(d => { porDia[d] = {}; });",""],
 ["M25 la agenda deja huecos en vez de ceros","a[c] = porDia[d][c] || 0; return a;","if (porDia[d][c]) a[c] = porDia[d][c]; return a;"],
 ["M26 la agenda acepta dias fuera de la ventana","if (!porDia[d]) continue;",""],
 ["M27 el total de la agenda no suma","total += q;",""],
];

// La suite pide ../data/<modulo>: se reproduce esa forma en el temporal.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arnes-ops-'));
fs.mkdirSync(path.join(TMP, 'data'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'scripts'), { recursive: true });
fs.copyFileSync(SUITE, path.join(TMP, 'scripts', 't.js'));

let muertas = 0; const vivas = [];
for (const [n, a, b] of M) {
  const veces = base.split(a).length - 1;
  if (veces !== 1) { vivas.push(n + '  [PATRON ' + (veces ? 'AMBIGUO' : 'AUSENTE') + ']'); continue; }
  fs.writeFileSync(path.join(TMP, 'data', 'ops-emisiones.js'), base.replace(a, b));
  const r = cp.spawnSync(process.execPath, [path.join(TMP, 'scripts', 't.js')], { encoding: 'utf8' });
  if (r.status !== 0) muertas++; else vivas.push(n);
}
fs.rmSync(TMP, { recursive: true, force: true });

console.log('data/ops-emisiones.js   ' + muertas + ' de ' + M.length + ' mutaciones mueren');
if (vivas.length) {
  console.log('\nSOBREVIVEN — hay codigo que ninguna prueba esta mirando:\n  ' + vivas.join('\n  '));
}
process.exit(vivas.length ? 1 : 0);
