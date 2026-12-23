// Arnés de mutaciones de api/cuadre-rojos. Cada mutación DEBE morir.
'use strict';
const fs = require('fs'), cp = require('child_process'), path = require('path');
const F = path.join(__dirname, '..', 'api', 'cuadre-rojos', 'index.js');
const T = path.join(__dirname, 'test-cuadre-rojos.js');
const orig = fs.readFileSync(F, 'utf8');

const MUT = [
  ['mesesDe no corrige el cambio de año', "m++; if (m > 12) { m = 1; a++; }", "m++;"],
  ['sumarRango no filtra por rango', "if (d < desde || d > hasta) return;", ""],
  ['sumarRango se come el primer día', "if (d < desde || d > hasta) return;", "if (d <= desde || d > hasta) return;"],
  ['sumarRango se come el último día', "if (d < desde || d > hasta) return;", "if (d < desde || d >= hasta) return;"],
  ['sumarRango acepta un valor no numérico', "if (isFinite(v)) t[k] += v;", "t[k] += v;"],
  ['sumarRango no cuenta los días', "diasConDato++;", ""],
  ['neto ignora los signos', "return a + c[1] * (Number(f[c[0]]) || 0);", "return a + (Number(f[c[0]]) || 0);"],
  ['neto invierte los signos', "return a + c[1] * (Number(f[c[0]]) || 0);", "return a - c[1] * (Number(f[c[0]]) || 0);"],
  ['los conceptos de clientes pierden la reversa', "['entradaPalletReversa', 1]],\n  retail:", "],\n  retail:"],
  ['sin ancla el saldo sale en cero', "return { saldoInicial: null, saldoFinal: null, motivo: 'no hay ancla' };", "return { saldoInicial: 0, saldoFinal: 0, motivo: null };"],
  ['no comprueba que el ancla traiga esta pata', "if (!ancla || !isFinite(Number(ancla[universo])) || !esFecha(ancla.fecha)) {", "if (!ancla) {"],
  ['acepta un rango que termina después del ancla', "if (hasta > ancla.fecha) {", "if (false) {"],
  ['no detecta los meses que faltan en la cadena', "if (faltan.length) {", "if (false) {"],
  ['encadena sumando en vez de restar lo posterior', "const saldoFinal = Number(ancla[universo]) - neto(universo, posterior.flujos);", "const saldoFinal = Number(ancla[universo]) + neto(universo, posterior.flujos);"],
  ['el saldo inicial suma el período en vez de restarlo', "saldoInicial: saldoFinal - neto(universo, flujosRango)", "saldoInicial: saldoFinal + neto(universo, flujosRango)"],
  ['el día siguiente al rango no avanza', "dia.setUTCDate(dia.getUTCDate() + 1);", ""],
  ['la diferencia se rellena con cero', "? null : saldos.saldoFinal - saldos.saldoInicial,", "? 0 : saldos.saldoFinal - saldos.saldoInicial,"],
  ['transferencias deja de llevar el par', "transferencias: f['transferencias+reconfirmar'], salidaPalletReconfirmar: 0,", "transferencias: 0, salidaPalletReconfirmar: 0,"],
  ['la nota deja de declarar las reconfirmaciones', "'transferencias incluye las reconfirmaciones: el par de bodegas no las separa. '", "''"],
  ['esFecha acepta cualquier texto', "return /^\\d{4}-\\d{2}-\\d{2}$/.test(String(s || ''));", "return !!s;"]
];

/*  CORRIDA BASE, ANTES DE MUTAR NADA.
 *
 *  Un arnes cuenta una mutacion como muerta cuando el test falla. Si el test
 *  no ARRANCA —un require roto, un archivo que falta— falla siempre, y el
 *  arnes informa que todas las mutaciones mueren sin haber probado ninguna.
 *  Paso de verdad: 20 de 20 "muertas" con el test caido por un modulo que
 *  faltaba. Por eso primero se comprueba que el test pasa tal cual. */
try {
  cp.execSync('node ' + JSON.stringify(T), { stdio: 'pipe' });
} catch (e) {
  console.log('  El test NO pasa sin mutaciones: el arnés no prueba nada.');
  console.log('  ' + String((e.stdout || e.stderr || e.message)).split('\n').slice(0, 6).join('\n  '));
  process.exit(2);
}

let muertas = 0;
MUT.forEach(function (m, i) {
  const [nombre, de, a] = m;
  if (orig.indexOf(de) < 0) { console.log('  M' + (i + 1) + ' NO APLICA (el texto cambió): ' + nombre); return; }
  fs.writeFileSync(F, orig.replace(de, a));
  let vivio = false;
  try { cp.execSync('node ' + JSON.stringify(T), { stdio: 'pipe' }); vivio = true; } catch (e) {}
  console.log('  M' + (i + 1) + (vivio ? ' VIVE  ' : ' muere ') + nombre);
  if (!vivio) muertas++;
});
fs.writeFileSync(F, orig);
console.log('\n' + muertas + ' de ' + MUT.length + ' mutaciones mueren\n');
process.exit(muertas === MUT.length ? 0 : 1);
