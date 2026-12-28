#!/usr/bin/env node
'use strict';
// ============================================================================
//  backfill/mutar-armar-cuadre-rojos.js  ·  arnés del armador del cuadre
//
//  RESTAURA EL ARCHIVO PASE LO QUE PASE, y además lo verifica al terminar:
//  en este repo ya ocurrió dos veces que una mutación llegara al disco del
//  usuario porque el commit tomó el archivo mientras el arnés lo tenía roto.
// ============================================================================

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OBJETIVO = path.join(__dirname, 'armar-cuadre-rojos.js');
const SUITE = path.join(__dirname, 'test-armar-cuadre-rojos.js');

const ORIGINAL = fs.readFileSync(OBJETIVO, 'utf8');
let restaurado = false;
function restaurar() {
  if (restaurado) return;
  restaurado = true;
  try {
    fs.writeFileSync(OBJETIVO, ORIGINAL, 'utf8');
    // Se vuelve a leer: decir "restaurado" sin comprobarlo es lo que falló antes.
    if (fs.readFileSync(OBJETIVO, 'utf8') !== ORIGINAL) {
      process.stderr.write('\nEL ARCHIVO NO QUEDO IGUAL AL ORIGINAL. Revisar antes de commitear.\n');
    }
  } catch (e) {
    process.stderr.write('\nNO SE PUDO RESTAURAR ' + OBJETIVO + ': ' + e.message + '\n');
  }
}
['exit', 'SIGINT', 'SIGTERM', 'SIGHUP', 'uncaughtException'].forEach(ev => {
  process.on(ev, function (a) {
    restaurar();
    if (ev === 'uncaughtException') { console.error(a); process.exit(1); }
    if (ev !== 'exit') process.exit(130);
  });
});

const MUTACIONES = [
  ['acepta un mes 13', "return /^\\d{4}-(0[1-9]|1[0-2])$/.test(String(s || ''));", "return /^\\d{4}-\\d{2}$/.test(String(s || ''));"],
  ['el rango no valida', "if (!esMes(desde) || !esMes(hasta) || desde > hasta) return [];", "if (false) return [];"],
  ['el rango pierde el último mes', "while (a < aF || (a === aF && m <= mF)) {", "while (a < aF || (a === aF && m < mF)) {"],
  ['el mes no pasa de diciembre', "m++; if (m > 12) { m = 1; a++; }", "m++;"],
  ['el fin de mes se corre un día', "const d = new Date(Date.UTC(a, m, 0));", "const d = new Date(Date.UTC(a, m - 1, 0));"],
  ['los días del mes empiezan en 0', "for (let d = 1; d <= ultimo; d++)", "for (let d = 0; d <= ultimo; d++)"],
  ['el veredicto ignora el espejo', "esp.forEach(e => { if (!e.cuadra) motivos.push('espejo roto en ' + e.concepto + ' (brecha ' + e.brecha + ')'); });", ""],
  ['el veredicto ignora la ley', "if (!ley.cuadra) motivos.push('la ley del campo no cierra (brecha ' + ley.brecha + ')');", ""],
  ['el veredicto ignora lo sin par', "if (r.sinPar && r.sinPar.length) {", "if (false) {"],
  ['el veredicto siempre aprueba', "return { ok: motivos.length === 0, motivos: motivos,", "return { ok: true, motivos: motivos,"],
  ['el payload no lleva las reglas', "    reglas: S.REGLAS_FIJAS,", ""],
  ['el payload no lleva el veredicto', "    controles: veredicto(r)", "    controles: null"],
  ['el payload no dice de dónde salió', "    fuente: 'SAP · lineasbod (StockTransfers + InventoryGenExits + InventoryGenEntries)',", ""],
  ['el neto de clientes del payload', "neto: { clientes: S.netoClientes(r.clientes), retail: S.netoRetail(r.retail) },", "neto: { clientes: 0, retail: S.netoRetail(r.retail) },"],
  ['el consolidado acepta meses rotos', "if (!b.controles || b.controles.ok !== true) {", "if (false) {"],
  ['el consolidado no ordena', "serie.sort((a, b) => a.mes.localeCompare(b.mes));", ""],
  ['el consolidado no acumula', "acum.clientes += m.neto.clientes;", ""],
  ['el excluido no dice por qué', "motivos: (b.controles && b.controles.motivos) || ['sin veredicto']", "motivos: []"],
  ['el ancla vuelve a exigir un mes', "const soloAncla = (!!opcion('ancla', null) || !!opcion('saldos', null)) && !uno && !opcion('desde', null);", "const soloAncla = false;"],
  ['--saldos vuelve a exigir un mes', "(!!opcion('ancla', null) || !!opcion('saldos', null))", "(!!opcion('ancla', null))"],
  ['cualquier corrida se salta la validación del mes', "if (!soloAncla && (!esMes(desde) || !esMes(hasta))) {", "if (false) {"],
  ['la apertura del primer dia no se agrega', "if (out[previo] === undefined) { out[previo] = Number(pri.apertura); n++; }", ""],
  ['la apertura pisa un cierre medido', "if (out[previo] === undefined) { out[previo] = Number(pri.apertura); n++; }", "out[previo] = Number(pri.apertura);"],
  ['la apertura no retrocede el dia', "d0.setUTCDate(d0.getUTCDate() - 1);", ""],
  ['una apertura no numerica entra igual', "if (pri && isFinite(Number(pri.apertura))) {", "if (pri) {"],
  ['consolidar sin escribir igual rearma', 'return !!rutaConsolidar && !escribir;', 'return false;'],
  ['consolidar con escribir deja de armar', 'return !!rutaConsolidar && !escribir;', 'return !!rutaConsolidar;'],
  ['la serie acepta una fecha mal formada', "if (!d || !/^\\d{4}-\\d{2}-\\d{2}$/.test(String(d.dia || ''))) continue;", "if (!d) continue;"],
  ['la serie acepta un cierre no numerico', "if (!isFinite(v)) continue;\n    out[d.dia] = v; n++;", "out[d.dia] = v; n++;"],
  ['la serie no cuenta los dias', "out[d.dia] = v; n++;", "out[d.dia] = v;"],
  ['la serie olvida la bodega', "bodega: (json && json.bodega) || null,", "bodega: null,"],
  ['el ancla inventa un cero', "if (cli === undefined || ret === undefined) return null;", "if (false) return null;"],
  ['el ancla no acepta RETAILERS', "const ret = (m.RETAIL !== undefined) ? m.RETAIL : m.RETAILERS;", "const ret = m.RETAIL;"],
  ['el ancla no normaliza la bodega', "m[String(b.whs).trim().toUpperCase()] = v;", "m[String(b.whs)] = v;"],
  ['el ancla acepta un saldo no numérico', "if (!isFinite(v)) return;", ""],
  ['el ancla se queda con la hora', "fecha: String((json && json.generado) || '').slice(0, 10) || null,", "fecha: (json && json.generado) || null,"],
  ['los respaldos van a la misma carpeta', "const PREFIJO_RESPALDO = 'respaldos/cuadre/';", "const PREFIJO_RESPALDO = 'cuadre/';"]
];

function correrSuite() {
  try { execFileSync(process.execPath, [SUITE], { stdio: 'pipe', timeout: 60000 }); return true; }
  catch (e) { return false; }
}

console.log('\nancla: la suite tiene que pasar con el archivo intacto');
if (!correrSuite()) { console.error('  ANCLA PERDIDA.'); process.exit(1); }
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
