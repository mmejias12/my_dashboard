// ============================================================================
//  Declara en pantalla que el saldo de RETAIL incluye la ubicacion de sistema.
//
//  POR QUE. El informe de M2LINK la EXCLUYE de retail; nuestro saldo sale del
//  InStock de la bodega, que la incluye. Medido el 24-dic-2026: retail al
//  30-nov da 587.934 contra los 569.411 del proveedor, **18.523 de brecha que
//  es enteramente esa ubicacion**. El numero nuestro no esta mal —es el que
//  usan el cockpit y el tablero— pero quien lo compare contra el informe sin
//  saberlo va a creer que hay un error de 18 mil pallets.
//
//  Esto es PROVISORIO: lo que se decidio es RESTARLA para igualar al informe,
//  y para eso hace falta la serie diaria del saldo de esa ubicacion, que hoy
//  saldo-pool.js no lleva (excluye esas ubicaciones del reparto por socio,
//  pero no las cuantifica). Mientras no exista, declararlo es lo honesto.
//
//  uso:  node declarar-retail-stocks-unificado.js <entrada.html> <salida.html>
// ============================================================================
'use strict';
const fs = require('fs');

const CAMBIOS = [
  ['el cubo del saldo dice qué incluye cuando es retail',
   "    { label:'Saldo final (cierre)', ico:'ti-flag-check', val:fin, sub:s[s.length-1].mes, color:'--accent' },",
   "    { label:'Saldo final (cierre)', ico:'ti-flag-check', val:fin,\n" +
   "      sub:s[s.length-1].mes + (universo==='clientes' ? '' : ' · incluye ubicación de sistema'),\n" +
   "      color:'--accent' },"],

  ['y el pie de la tabla lo explica entero',
   "<div class=\"breadcrumb\">Operaciones \u203a Stock SAP \u203a Vista unificada Clientes + Retail \u00b7 fuente SAP (cuadre propio)</div>",
   "<div class=\"breadcrumb\">Operaciones \u203a Stock SAP \u203a Vista unificada Clientes + Retail \u00b7 fuente SAP (cuadre propio)</div>\n" +
   "      <div class=\"breadcrumb\" style=\"opacity:.75\">Los saldos los mide saldo-pool sobre la bodega entera; " +
   "los flujos son los conceptos del informe. La columna CUADRE muestra el residuo entre ambos. " +
   "En <b>retail</b> el saldo incluye la ubicación de sistema, que M2LINK excluye (~18.500 al 24-dic-2026).</div>"]
];

const [ent, sal] = process.argv.slice(2);
if (!ent || !sal) { console.error('uso: node declarar-retail-stocks-unificado.js <entrada> <salida>'); process.exit(2); }
let s = fs.readFileSync(ent, 'utf8');
let fallas = 0;
CAMBIOS.forEach(function (c) {
  const n = s.split(c[1]).length - 1;
  if (n !== 1) { console.log('  FALLA ' + c[0] + ' (calza ' + n + ' veces, se esperaba 1)'); fallas++; return; }
  s = s.replace(c[1], c[2]); console.log('  ok    ' + c[0]);
});
/*  GUARDA: que el aviso quede de verdad y que no se haya tocado la fuente. */
['ubicación de sistema', '/api/cuadre-rojos?universo=clientes', 'function sal(v)'].forEach(function (t) {
  if (s.indexOf(t) < 0) { console.log('  FALLA falta ' + t); fallas++; }
});
if (fallas) { console.log('\n' + fallas + ' transformaciones fallaron: NO se escribe nada.\n'); process.exit(1); }
fs.writeFileSync(sal, s);
console.log('\n  escrito ' + sal + ' (' + Buffer.byteLength(s) + ' bytes)\n');
