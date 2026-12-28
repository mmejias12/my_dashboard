#!/usr/bin/env node
/*  Que el tablero use el saldo MEDIDO de la ubicacion de sistema y no el
 *  escrito a mano, y que cuando no haya medicion no rompa nada.
 *  Uso:  node scripts/test-sistema-tablero.js [raiz]
 */
const path = require('path');
const raiz = process.argv[2] || '.';
const T = require(path.resolve(raiz, 'scripts/armar-tablero-stock.js'));
let fallas = 0;
const mal = m => { console.log('  FALLA: ' + m); fallas++; };
const ok  = m => console.log('  ok: ' + m);
const eq  = (a, b, m) => (a === b ? ok(m + ' = ' + JSON.stringify(a)) : mal(m + ': da ' + JSON.stringify(a) + ' y deberia dar ' + JSON.stringify(b)));

console.log('1) Leer la medicion');
const js = { bodega: 'RETAIL', generado: '2026-12-28T12:00:00Z', nivelFinal: 18315,
  dias: [ { dia: '2026-10-07', nivel: 17400 }, { dia: '2026-12-23', nivel: 18315 } ] };
const m = T.sistemaMedido(js);
eq(m.cantidad, 18315, 'la cantidad sale de nivelFinal');
eq(m.medido, '2026-12-23', 'la fecha es la del ultimo dia CON nivel, no la de generado');
eq(T.sistemaMedido(null), null, 'sin archivo no hay medicion');
eq(T.sistemaMedido({ nivelFinal: null, motivo: 'sin semilla' }), null, 'nivelFinal null no es una medicion');
eq(T.sistemaMedido({ nivelFinal: 'abc' }), null, 'un nivelFinal que no es numero tampoco');
const sinDias = T.sistemaMedido({ nivelFinal: 100, generado: '2026-12-28T00:00:00Z' });
eq(sinDias.medido, '2026-12-28', 'sin dias cae a la fecha de generado');

console.log('\n2) El desglose del residuo');
const base = [
  { cantidad: 17890, que: 'en la ubicación de sistema de la bodega.', medido: '2026-10-26' },
  { cantidad: 17620, que: 'en la ubicación RETAIL NA / NO HABILITADO.', medido: '2026-10-26' },
];
const r = T.desgloseConMedido(base, m);
r.cambio ? ok('reemplaza la partida de la ubicacion de sistema') : mal('no la reemplaza');
eq(r.detalle[0].cantidad, 18315, 'la partida queda con el valor medido');
eq(r.detalle[0].medido, '2026-12-23', 'y con la fecha de la medicion');
eq(r.detalle[1].cantidad, 17620, 'la otra partida no se toca');
eq(r.detalle.length, 2, 'no agrega partidas');
eq(base[0].cantidad, 17890, 'no muta el arreglo original');

console.log('\n3) Cuando no hay con que, no se inventa');
const sinPartida = T.desgloseConMedido([{ cantidad: 5, que: 'otra cosa cualquiera' }], m);
sinPartida.cambio ? mal('inventa una partida que no estaba') : ok('si ninguna partida habla de la ubicacion de sistema, no toca nada');
eq(sinPartida.detalle.length, 1, 'y no agrega una linea nueva que contaria dos veces');
eq(T.desgloseConMedido(null, m).detalle, null, 'un desglose nulo sigue nulo');
eq(T.desgloseConMedido(base, null).cambio, false, 'sin medicion no cambia nada');

console.log('\n4) datos() prefiere lo medido y declara su fecha');
const bod = { generado: '2026-12-28T00:00:00Z', bodegas: [
  { whs: 'CLIENTES', saldo: 213360 }, { whs: 'RETAIL', saldo: 588270 },
  { whs: 'RT13-105', saldo: 2858 } ] };
const vacio = { nivel: { socios: 0, residuo: 0 }, mensual: [], dias: [] };
const extra = { sistemico: 17890, residuo_detalle: base };
const conMed = T.datos(bod, vacio, vacio, extra, null, m);
eq(conMed.sistemico, 18315, 'con medicion manda la medicion');
eq(conMed.sistemico_medido, '2026-12-23', 'y viaja la fecha');
eq(conMed.residuo_detalle[0].cantidad, 18315, 'el desglose tambien queda medido');
const sinMed = T.datos(bod, vacio, vacio, extra, null, null);
eq(sinMed.sistemico, 17890, 'sin medicion cae al valor escrito a mano');
eq(sinMed.sistemico_medido, null, 'y no finge una fecha');
eq(sinMed.residuo_detalle[0].cantidad, 17890, 'el desglose queda como estaba');
const sinExtra = T.datos(bod, vacio, vacio, null, null, m);
eq(sinExtra.sistemico, 18315, 'sin extras pero con medicion, igual hay cifra');

console.log('\n5) --sistema es una opcion que el script conoce');
T.OPCIONES.includes('sistema') ? ok('--sistema esta en OPCIONES') : mal('--sistema no esta y el script lo rechazaria');

console.log('\n' + (fallas ? fallas + ' falla(s).' : 'El tablero usa la medicion y declara su fecha.'));
process.exit(fallas ? 1 : 0);
