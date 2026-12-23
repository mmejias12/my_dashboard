#!/usr/bin/env node
'use strict';
// ============================================================================
//  backfill/mutar-sonda-cuadre-rojos.js  ·  arnés de mutaciones
//
//  Rompe la sonda a propósito, una cosa a la vez, y exige que la suite lo
//  note. Una mutación que SOBREVIVE es una línea que nadie prueba.
//
//  RESTAURA EL ARCHIVO PASE LO QUE PASE: ya ocurrió en este repo que un arnés
//  muerto por timeout dejara el objetivo mutado en disco.
// ============================================================================

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OBJETIVO = path.join(__dirname, 'sonda-cuadre-rojos.js');
const SUITE = path.join(__dirname, 'test-sonda-cuadre-rojos.js');

const ORIGINAL = fs.readFileSync(OBJETIVO, 'utf8');
let restaurado = false;
function restaurar() {
  if (restaurado) return;
  restaurado = true;
  try { fs.writeFileSync(OBJETIVO, ORIGINAL, 'utf8'); }
  catch (e) { process.stderr.write('\nNO SE PUDO RESTAURAR ' + OBJETIVO + ': ' + e.message + '\n'); }
}
['exit', 'SIGINT', 'SIGTERM', 'SIGHUP', 'uncaughtException'].forEach(ev => {
  process.on(ev, function (a) {
    restaurar();
    if (ev === 'uncaughtException') { console.error(a); process.exit(1); }
    if (ev !== 'exit') process.exit(130);
  });
});

const MUTACIONES = [
  ['desconocida cae en REDTEC', "  return '?';                                // desconocido, y se informa", "  return 'REDTEC';"],
  ['el mapa externo se ignora', "if (Object.prototype.hasOwnProperty.call(m, c)) return m[c];", ""],
  ['no se recorta el código', "const c = String(codigo == null ? '' : codigo).trim().toUpperCase();", "const c = String(codigo == null ? '' : codigo).toUpperCase();"],
  ['la bodega del mapa no se normaliza', "const k = String(p[0]).trim().toUpperCase();", "const k = String(p[0]);"],
  ['RETAILERS deja de ser retail', "  RETAILERS: 'RETAIL'", "  RETAILERS: 'RETAILERS'"],
  ['el prefijo de planta se afloja', "const PREFIJO_REDTEC = /^RT\\d{2}-/i;", "const PREFIJO_REDTEC = /^RT/i;"],
  ['una punta vacía es un par', "if (!desde || !hacia) return null;         // una sola punta: no es un par", "if (false) return null;"],
  ['el mismo universo no es interno', "if (desde === hacia) return 'interno';     // netea dentro del mismo universo", ""],
  ['par desconocido inventa concepto', "return PARES[desde + '>' + hacia] || null;", "return PARES[desde + '>' + hacia] || 'emision';"],
  ['emisión y devolución se dan vuelta', "  'REDTEC>CLIENTES': 'emision',\n  'CLIENTES>REDTEC': 'devolucion',", "  'REDTEC>CLIENTES': 'devolucion',\n  'CLIENTES>REDTEC': 'emision',"],
  ['la reversa va al revés', "  'RETAIL>CLIENTES': 'entradaPalletReversa',", "  'RETAIL>CLIENTES': 'retiros',"],
  ['una punta sola entra al cuadre', "if (!uD || !uH) { unaPunta++; palletsUnaPunta += q; return; }", "if (!uD || !uH) { unaPunta++; palletsUnaPunta += q; }"],
  ['lo sin par se reparte', "if (!c) { sinPar.push({ desde: uD, hacia: uH, cantidad: q }); return; }", "if (!c) { sinPar.push({ desde: uD, hacia: uH, cantidad: q }); }"],
  ['la transferencia sólo toca una pata', "      cl['transferencias+reconfirmar'] += q;\n      re['transferencias+reconfirmar'] += q;", "      cl['transferencias+reconfirmar'] += q;"],
  ['la reversa sólo toca una pata', "      cl.entradaPalletReversa += q;\n      re.entradaPalletReversa += q;", "      re.entradaPalletReversa += q;"],
  ['una cantidad cero se cuenta', "if (!isFinite(q) || q === 0) return;", "if (false) return;"],
  ['el neto de clientes suma la transferencia', "return c.emision - c.devolucion - c['transferencias+reconfirmar'] + c.entradaPalletReversa;", "return c.emision - c.devolucion + c['transferencias+reconfirmar'] + c.entradaPalletReversa;"],
  ['el neto de clientes ignora la reversa', "- c['transferencias+reconfirmar'] + c.entradaPalletReversa;", "- c['transferencias+reconfirmar'];"],
  ['el neto de retail resta la transferencia', "return r['transferencias+reconfirmar'] + r.otrasEntradas - r.entradaPalletReversa - r.retiros;", "return -r['transferencias+reconfirmar'] + r.otrasEntradas - r.entradaPalletReversa - r.retiros;"],
  ['el neto de retail ignora los retiros', "- r.entradaPalletReversa - r.retiros;", "- r.entradaPalletReversa;"],
  ['la ley del campo ignora los retiros', "+ re.otrasEntradas - cl.devolucion - re.retiros;", "+ re.otrasEntradas - cl.devolucion;"],
  ['la frontera olvida las otras entradas', "const frontera = cl.emision + re.otrasEntradas - cl.devolucion - re.retiros;", "const frontera = cl.emision - cl.devolucion - re.retiros;"],
  ['el espejo siempre cuadra', "cuadra: p[1] === p[2]", "cuadra: true"],
  ['el contraste no suma las dos del oficial', "o.transferencias + o.salidaPalletReconfirmar, 'el oficial las separa; nosotros no');\n    fila('entradaPalletReversa'", "o.transferencias, 'el oficial las separa; nosotros no');\n    fila('entradaPalletReversa'"],
  ['el contraste declara que todo cuadra', "cuadra: nos === ofi", "cuadra: true"],
  ['la brecha pierde el signo', "brecha: nos - ofi,", "brecha: Math.abs(nos - ofi),"],
  ['sin oficial igual contrasta', "if (!oficial) return null;", ""],
  ['el rango de meses pierde el último', "while (a < aF || (a === aF && m <= mF)) {", "while (a < aF || (a === aF && m < mF)) {"],
  ['el mes no pasa de diciembre', "m++; if (m > 12) { m = 1; a++; }", "m++;"],
  ['el desglose junta todas las bodegas', "const k = String(d).trim().toUpperCase() + ' > ' + String(h).trim().toUpperCase();", "const k = 'total';"],
  ['el desglose no acumula', "pares[concepto][k] = (pares[concepto][k] || 0) + q;", "pares[concepto][k] = q;"],
  ['la regla no se normaliza', "const k = String(desde == null ? '' : desde).trim().toUpperCase() + ' > ' +\n            String(hacia == null ? '' : hacia).trim().toUpperCase();", "const k = desde + ' > ' + hacia;"],
  ['la regla no manda sobre el universo', "const c = forzado || conceptoDePar(uD, uH);", "const c = conceptoDePar(uD, uH);"],
  ['un concepto inventado entra igual', "if (forzado && CONCEPTOS_VALIDOS.indexOf(forzado) < 0) {", "if (false) {"],
  ['lo reclasificado no se informa', "reclasificadas[k] = (reclasificadas[k] || 0) + q;", ""],
  ['se cae una regla fija', "  'CLIENTES > RT13-105': 'fuera',\n  'RT04-160 > CLIENTES': 'fuera'", "  'RT04-160 > CLIENTES': 'fuera'"],
  ['la fecha acepta cualquier cosa', "return /^\\d{4}-\\d{2}-\\d{2}$/.test(String(s || ''));", "return true;"]
];

function correrSuite() {
  try { execFileSync(process.execPath, [SUITE], { stdio: 'pipe', timeout: 60000 }); return true; }
  catch (e) { return false; }
}

console.log('\nancla: la suite tiene que pasar con el archivo intacto');
if (!correrSuite()) {
  console.error('  ANCLA PERDIDA: la suite no pasa ni siquiera sin mutar.');
  process.exit(1);
}
console.log('  ok\n');

let muertas = 0; const vivas = [];
MUTACIONES.forEach(([nombre, viejo, nuevo], i) => {
  const n = ORIGINAL.split(viejo).length - 1;
  const et = 'M' + String(i + 1).padStart(2, '0');
  if (n !== 1) {
    console.log('  ' + et + '  ANCLA MALA (' + n + ' coincidencias) · ' + nombre);
    vivas.push(nombre + ' [ancla]');
    return;
  }
  fs.writeFileSync(OBJETIVO, ORIGINAL.replace(viejo, nuevo), 'utf8');
  const paso = correrSuite();
  fs.writeFileSync(OBJETIVO, ORIGINAL, 'utf8');
  if (paso) { vivas.push(nombre); console.log('  ' + et + '  VIVE  · ' + nombre); }
  else { muertas++; console.log('  ' + et + '  muere · ' + nombre); }
});

restaurar();
console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones mueren');
if (vivas.length) {
  console.log('\nSOBREVIVEN (nadie prueba esto):');
  vivas.forEach(v => console.log('  · ' + v));
}
console.log('');
process.exit(vivas.length ? 1 : 0);
