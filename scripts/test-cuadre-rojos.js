// Suite de api/cuadre-rojos. Sin red: sólo las partes puras.
'use strict';
const path = require('path');
const M = require(path.join(__dirname, '..', 'api', 'cuadre-rojos', 'index.js'));
const I = M.interno;

let n = 0, malas = 0;
function titulo(t) { console.log('\n  ' + t); }
function ok(c, d) { n++; if (c) console.log('    ok   ' + d); else { malas++; console.log('    FALLA ' + d); } }

/* Un mes de juguete con la forma que escribe armar-cuadre-rojos.js. */
function mes(m, dias) { return { mes: m, dias: dias }; }
function dia(cli, ret) {
  return { clientes: Object.assign(I.CERO(), cli || {}), retail: Object.assign(I.CERO(), ret || {}) };
}

titulo('los meses que cubre un rango');
ok(I.mesesDe('2026-11-01', '2026-11-30').join() === '2026-11', 'un mes solo');
ok(I.mesesDe('2026-11-20', '2026-12-05').join() === '2026-11,2026-12', 'dos meses cuando el rango los cruza');
ok(I.mesesDe('2026-12-20', '2027-01-05').join() === '2026-12,2027-01',
   'y cruza el cambio de año sin inventar un mes 13');
ok(I.mesesDe('2026-01-01', '2026-12-31').length === 12, 'un año entero da 12');

titulo('la suma del rango va día por día');
const B = [mes('2026-11', {
  '2026-11-01': dia({ emision: 100 }, { retiros: 10 }),
  '2026-11-15': dia({ emision: 50 }, { retiros: 5 }),
  '2026-11-30': dia({ emision: 7 }, { retiros: 1 })
})];
ok(I.sumarRango(B, 'clientes', '2026-11-01', '2026-11-30').flujos.emision === 157, 'el mes entero suma los tres días');
ok(I.sumarRango(B, 'clientes', '2026-11-10', '2026-11-20').flujos.emision === 50,
   'un rango a mitad de mes toma SÓLO los días de adentro: 50');
ok(I.sumarRango(B, 'clientes', '2026-11-02', '2026-11-29').flujos.emision === 50,
   'y los extremos quedan fuera cuando no entran en el rango');
ok(I.sumarRango(B, 'clientes', '2026-11-01', '2026-11-01').flujos.emision === 100, 'un solo día');
ok(I.sumarRango(B, 'retail', '2026-11-01', '2026-11-30').flujos.retiros === 16, 'la otra pata se suma aparte');
ok(I.sumarRango(B, 'clientes', '2026-11-01', '2026-11-30').dias === 3, 'cuenta los días con dato');
ok(I.sumarRango([], 'clientes', '2026-11-01', '2026-11-30').flujos.emision === 0, 'sin blobs da cero, no se cae');
ok(I.sumarRango([mes('2026-11', { '2026-11-01': { clientes: { emision: 'x' } } })], 'clientes',
   '2026-11-01', '2026-11-30').flujos.emision === 0, 'un valor que no es número no contamina la suma');

titulo('el neto de cada pata, con los signos del rollforward');
ok(I.neto('clientes', { emision: 100, devolucion: 30, 'transferencias+reconfirmar': 20, entradaPalletReversa: 5 }) === 55,
   '100 − 30 − 20 + 5 = 55');
ok(I.neto('retail', { 'transferencias+reconfirmar': 20, otrasEntradas: 3, entradaPalletReversa: 5, retiros: 10 }) === 8,
   '20 + 3 − 5 − 10 = 8');
ok(I.neto('clientes', {}) === 0, 'una pata vacía da cero');

titulo('los saldos encadenados desde el ancla');
const ancla = { fecha: '2026-12-10', clientes: 1000, retail: 2000 };
const BB = [
  mes('2026-11', { '2026-11-10': dia({ emision: 100 }) }),
  mes('2026-12', { '2026-12-05': dia({ emision: 40 }) })
];
let s = I.encadenar('clientes', ancla, BB, '2026-11-01', '2026-11-30',
                    I.sumarRango(BB, 'clientes', '2026-11-01', '2026-11-30').flujos);
ok(s.saldoFinal === 960, 'el saldo al 30-nov es el ancla menos lo de diciembre: 1000 − 40 = 960');
ok(s.saldoInicial === 860, 'y el inicial le resta lo de noviembre: 960 − 100 = 860');
ok(s.saldoFinal - s.saldoInicial === I.neto('clientes', I.sumarRango(BB, 'clientes', '2026-11-01', '2026-11-30').flujos),
   'la diferencia de saldos CALZA con el neto del período, que es de lo que vive el rollforward');

/*  EL ULTIMO DIA DEL RANGO ES DEL RANGO, no de lo que viene despues. Si la
 *  cadena arranca en `hasta` en vez de en el dia siguiente, el movimiento de
 *  ese dia se resta dos veces y el saldo final queda corrido. */
const BC = [
  mes('2026-11', { '2026-11-10': dia({ emision: 100 }), '2026-11-30': dia({ emision: 9 }) }),
  mes('2026-12', { '2026-12-05': dia({ emision: 40 }) })
];
const sc = I.encadenar('clientes', ancla, BC, '2026-11-01', '2026-11-30',
                       I.sumarRango(BC, 'clientes', '2026-11-01', '2026-11-30').flujos);
ok(sc.saldoFinal === 960,
   'con movimiento EL ÚLTIMO día del rango el saldo final sigue siendo 1000 − 40 = 960: ' +
   'ese día es del rango, no de lo que vino después (daba ' + sc.saldoFinal + ')');
ok(sc.saldoInicial === 851, 'y el inicial resta los 109 del rango: 960 − 109 = 851');

s = I.encadenar('clientes', ancla, BB, '2026-12-01', '2026-12-10',
                I.sumarRango(BB, 'clientes', '2026-12-01', '2026-12-10').flujos);
ok(s.saldoFinal === 1000, 'un rango que termina EN el ancla da el ancla misma');

titulo('cuándo NO se puede encadenar, que es cuando hay que decirlo');
ok(I.encadenar('clientes', null, BB, '2026-11-01', '2026-11-30', I.CERO()).saldoFinal === null,
   'sin ancla los saldos vuelven null');
ok(I.encadenar('clientes', ancla, BB, '2026-12-01', '2026-12-20', I.CERO()).saldoFinal === null,
   'un rango que termina DESPUÉS del ancla tampoco se puede encadenar');
const sinNov = [mes('2026-12', { '2026-12-05': dia({ emision: 40 }) })];
ok(I.encadenar('clientes', ancla, sinNov, '2026-10-01', '2026-10-31', I.CERO()).motivo.indexOf('2026-11') >= 0,
   'si FALTA un mes entre el rango y el ancla lo dice por nombre');
ok(I.encadenar('clientes', ancla, sinNov, '2026-10-01', '2026-10-31', I.CERO()).saldoInicial === null,
   'y no entrega un saldo corrido, que nadie notaría');
ok(I.encadenar('clientes', { fecha: 'ayer', clientes: 1 }, BB, '2026-11-01', '2026-11-30', I.CERO()).saldoFinal === null,
   'un ancla con fecha inválida no se usa');
ok(I.encadenar('clientes', { fecha: '2026-12-10' }, BB, '2026-11-01', '2026-11-30', I.CERO()).saldoFinal === null,
   'ni un ancla a la que le falta esta pata');

titulo('el contrato: los mismos campos que daba RDTOut');
const c = I.aContrato('clientes',
  { emision: 100, devolucion: 30, 'transferencias+reconfirmar': 20, entradaPalletReversa: 5, retiros: 0, otrasEntradas: 0 },
  { saldoInicial: 860, saldoFinal: 915 });
['saldoInicial', 'saldoFinal', 'diferencia', 'emision', 'devolucion', 'transferencias',
 'salidaPalletReconfirmar', 'entradaPalletReversa', 'retiros', 'otrasEntradas', 'otrasSalidas',
 'reubicacionSistema', 'totalEntradas', 'totalSalida'].forEach(function (k) {
  ok(c[k] !== undefined, 'trae ' + k + ', que la vista lee');
});
ok(c.transferencias === 20, 'transferencias lleva el par de bodegas');
ok(c.salidaPalletReconfirmar === 0 && /reconfirmaciones/.test(c._nota),
   'reconfirmar queda en 0 y la nota lo DECLARA, para que ese 0 no se lea como "no hubo"');
ok(c.diferencia === 55, 'la diferencia es saldoFinal − saldoInicial');
const cn = I.aContrato('retail', I.CERO(), { saldoInicial: null, saldoFinal: null });
ok(cn.diferencia === null, 'sin saldos la diferencia también es null, no 0');
ok(cn.saldoInicial === null, 'y el saldo no se rellena con un cero que parecería medido');

console.log('\n' + n + ' comprobaciones pasan, ' + malas + ' fallan\n');
process.exit(malas ? 1 : 0);
