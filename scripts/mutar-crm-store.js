#!/usr/bin/env node
'use strict';
// ───────────────────────────────────────────────────────────────────────────────
//  scripts/mutar-crm-store.js  ·  arnes de mutaciones de api/crm-store
//
//  Rompe el endpoint a proposito, una cosa a la vez, y exige que la suite lo
//  note. Una mutacion que SOBREVIVE es una linea que nadie esta probando: o se
//  agrega la comprobacion que falta, o esa linea no hacia falta.
//
//  RESTAURA EL ARCHIVO PASE LO QUE PASE. Ya paso en este repo que un arnes
//  muerto por timeout dejara el archivo mutado en disco y la corrida siguiente
//  reportara "ancla perdida" sin que nadie entendiera por que.
// ───────────────────────────────────────────────────────────────────────────────

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const OBJETIVO = path.join(RAIZ, 'api', 'crm-store', 'index.js');
const SUITE = path.join(__dirname, 'test-crm-store.js');

const ORIGINAL = fs.readFileSync(OBJETIVO, 'utf8');
let restaurado = false;

function restaurar() {
  if (restaurado) return;
  restaurado = true;
  try {
    fs.writeFileSync(OBJETIVO, ORIGINAL, 'utf8');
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

/* Cada mutacion cambia UNA cosa. El texto de la izquierda tiene que aparecer
   exactamente una vez: si no, el ancla se movio y hay que arreglar el arnes
   antes de creerle al resultado. */
const MUTACIONES = [
  /* EL ROL DEL CRM. Que el acceso vuelva a colgar del area comercial, o que
     leer deje de pedir rol, son justo los dos descuidos que dejaron la cartera
     del area a la vista del portal entero. Si una de estas sobrevive, la
     comprobacion que lo cuida no existe. */
  ['el rol vuelve a ser el del area', "const ROLES_OMISION = 'admin,crm';", "const ROLES_OMISION = 'admin,comercial';"],
  ['el area comercial entra de nuevo', "const ROLES_OMISION = 'admin,crm';", "const ROLES_OMISION = 'admin,crm,comercial';"],
  ['leer deja de pedir rol', "    if (!puedeEscribir) {\n      context.log.warn('crm-store: acceso rechazado para '", "    if (false) {\n      context.log.warn('crm-store: acceso rechazado para '"],
  ['cualquiera entra', "const puedeEscribir = B.tieneRol(p, roles);", "const puedeEscribir = true;"],
  ['COLS cerrada', "return COLS.indexOf(String(c)) >= 0;", "return true;"],
  ['id vacio permitido', "return s.length > 0 && s.length <= 120 &&", "return s.length >= 0 && s.length <= 120 &&"],
  ['id con barra permitido', "s.indexOf('/') < 0 && s.indexOf('\\\\') < 0", "true"],
  ['tope de id', "s.length <= 120", "s.length <= 121"],
  ['op sin data aceptada', "return !!o.data && typeof o.data === 'object' && !Array.isArray(o.data);", "return true;"],
  ['array aceptado como documento', "&& !Array.isArray(o.data);", ";"],
  ['comoStore no tolera JSON roto', "try { p = JSON.parse(txt); } catch (e) { return storeVacio(); }", "p = JSON.parse(txt);"],
  ['colecciones faltantes no se completan', "if (v && typeof v === 'object' && !Array.isArray(v)) base.cols[k] = v;", "base.cols[k] = v;"],
  ['rev negativa pasa', "base.rev = (isFinite(rev) && rev >= 0) ? rev : 0;", "base.rev = isFinite(rev) ? rev : 0;"],
  ['aplicarOps muta el original', "const base = comoStore(JSON.stringify(store));", "const base = store;"],
  ['borrado no verifica existencia', "if (Object.prototype.hasOwnProperty.call(col, o.id)) { delete col[o.id]; borrados++; }", "delete col[o.id]; borrados++;"],
  ['coleccion desconocida se crea', "if (!col) return;", "if (!col) { base.cols[o.col] = {}; }"],
  ['caida brusca nunca avisa', "return antes >= 10 && despues < antes * 0.5;", "return false;"],
  ['respaldo acepta otra carpeta', "return s.startsWith(PREFIJO) && s.indexOf('..') === -1 && s.endsWith('.json');", "return s.endsWith('.json');"],
  ['respaldo acepta ".."', "s.indexOf('..') === -1 &&", ""],
  ['CONCURRENCIA · se escribe sobre lo que mando el navegador', "const r = aplicarOps(actual, ops);", "const r = aplicarOps(storeVacio(), ops);"],
  ['la revision no sube', "nuevo.rev = actual.rev + 1;", "nuevo.rev = actual.rev;"],
  ['restaurar hereda la revision del respaldo', "store.rev = anterior.rev + 1;", "store.rev = store.rev;"],
  ['no se respalda antes de escribir', "const respaldo = await respaldar(cfg, context);", "const respaldo = null;"],
  ['el sondeo manda los datos igual', "if (req.query && req.query.rev !== undefined && String(req.query.rev) === String(store.rev)) {", "if (false) {"],
  ['ops vacias aceptadas', "if (!Array.isArray(ops) || !ops.length) {", "if (false) {"],
  ['no se valida ninguna op', "const mala = ops.findIndex(o => !opValida(o));", "const mala = -1;"],
  ['tope de operaciones ignorado', "if (ops.length > tope) {", "if (false) {"],
  ['tope de bytes ignorado', "if (Buffer.byteLength(texto) > tope) {", "if (false) {"]
];

function correrSuite() {
  try {
    execFileSync(process.execPath, [SUITE], { stdio: 'pipe', timeout: 60000 });
    return true;   // la suite paso
  } catch (e) {
    return false;  // la suite fallo: la mutacion murio
  }
}

console.log('\nancla: la suite tiene que pasar con el archivo intacto');
if (!correrSuite()) {
  console.error('  ANCLA PERDIDA: la suite no pasa ni siquiera sin mutar. Revisa el archivo.');
  process.exit(1);
}
console.log('  ok\n');

let muertas = 0, vivas = [];
MUTACIONES.forEach(([nombre, viejo, nuevo], i) => {
  const n = ORIGINAL.split(viejo).length - 1;
  if (n !== 1) {
    console.log('  M' + String(i + 1).padStart(2, '0') + '  ANCLA MALA (' + n + ' coincidencias) · ' + nombre);
    vivas.push(nombre + ' [ancla]');
    return;
  }
  fs.writeFileSync(OBJETIVO, ORIGINAL.replace(viejo, nuevo), 'utf8');
  const paso = correrSuite();
  fs.writeFileSync(OBJETIVO, ORIGINAL, 'utf8');
  if (paso) { vivas.push(nombre); console.log('  M' + String(i + 1).padStart(2, '0') + '  VIVE  · ' + nombre); }
  else { muertas++; console.log('  M' + String(i + 1).padStart(2, '0') + '  muere · ' + nombre); }
});

restaurar();
console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones mueren');
if (vivas.length) {
  console.log('\nSOBREVIVEN (nadie prueba esto):');
  vivas.forEach(v => console.log('  · ' + v));
}
console.log('');
process.exit(vivas.length ? 1 : 0);
