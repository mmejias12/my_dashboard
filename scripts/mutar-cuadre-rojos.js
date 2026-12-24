// Arnés de mutaciones de api/cuadre-rojos. Cada mutación DEBE morir.
'use strict';
const fs = require('fs'), cp = require('child_process'), path = require('path');
const F = path.join(__dirname, 'index.js');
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
  ['sin serie el saldo sale en cero', "return { saldoInicial: null, saldoFinal: null, motivo: 'no hay serie de saldos' };", "return { saldoInicial: 0, saldoFinal: 0, motivo: null };"],
  ['la apertura no retrocede un dia', "d.setUTCDate(d.getUTCDate() - 1);", ""],
  ['un dia que falta se vuelve cero', "const ini = (s[previo] === undefined) ? null : Number(s[previo]);", "const ini = Number(s[previo]) || 0;"],
  ['el cierre que falta se vuelve cero', "const fin = (s[hasta] === undefined) ? null : Number(s[hasta]);", "const fin = Number(s[hasta]) || 0;"],
  ['no dice que dia falta', "if (fin === null) faltan.push('el cierre del ' + hasta);", ""],
  ['el motivo se calla', "motivo: faltan.length ? ('la serie no tiene ' + faltan.join(' ni ')) : null };", "motivo: null };"],
  ['la diferencia se rellena con cero', "? null : saldos.saldoFinal - saldos.saldoInicial,", "? 0 : saldos.saldoFinal - saldos.saldoInicial,"],
  ['transferencias deja de llevar el par', "transferencias: f['transferencias+reconfirmar'], salidaPalletReconfirmar: 0,", "transferencias: 0, salidaPalletReconfirmar: 0,"],
  ['el residuo se esconde', "    : (base.saldoFinal - base.saldoInicial) - neto(universo, f);", "    : 0;"],
  ['el residuo se inventa sin saldos', "  base._residuo = (base.saldoInicial === null || base.saldoFinal === null)", "  base._residuo = (false)"],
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
