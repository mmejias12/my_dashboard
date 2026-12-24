// Suite de api/cuadre-rojos. Sin red: sólo las partes puras.
'use strict';
const path = require('path');
const M = require(path.join(__dirname, 'index.js'));
const I = M.interno;

let n = 0, malas = 0;
function titulo(t) { console.log('\n  ' + t); }
function ok(c, d) { n++; if (c) console.log('    ok   ' + d); else { malas++; console.log('    FALLA ' + d); } }

/* Un mes de juguete con la forma que escribe armar-cuadre-rojos.js. */
function mes(m, dias) { return { mes: m, dias: dias }; }
function dia(cli, ret) {
  return { clientes: Object.assign(I.CERO(), cli || {}), retail: Object.assign(I.CERO(), ret || {}) };
}

titulo('la fecha, que es lo que el handler valida antes de tocar nada');
ok(I.esFecha('2026-11-01'), 'acepta AAAA-MM-DD');
ok(!I.esFecha('01-11-2026'), 'rechaza el formato chileno, que es el que la gente escribe');
ok(!I.esFecha('2026-11'), 'rechaza un mes sin día');
ok(!I.esFecha(''), 'rechaza el vacío');
ok(!I.esFecha('ayer'), 'y rechaza cualquier texto: sin esto un rango inválido llega a leer blobs');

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

titulo('los saldos salen de la serie, no se despejan de los flujos');
const SERIE = { clientes: { '2026-10-31': 211000, '2026-11-30': 215148, '2026-12-07': 218747 },
                retail:   { '2026-10-31': 585000, '2026-11-30': 587934 } };
let s = I.saldosDeLaSerie(SERIE, 'clientes', '2026-11-01', '2026-11-30');
ok(s.saldoFinal === 215148, 'el saldo final es el cierre del último día del rango');
ok(s.saldoInicial === 211000,
   'y el inicial es el cierre del día ANTERIOR a desde: el cierre de un día es la apertura del siguiente');
ok(s.motivo === null, 'sin motivo cuando los dos están');

/*  LO QUE ESTO ARREGLA. Encadenando (ancla menos los flujos) este mismo caso
 *  daba 216.543 contra los 215.148 de saldo-pool: los conceptos del informe
 *  no son el movimiento de la bodega. Medido en producción el 24-dic-2026. */
ok(I.saldosDeLaSerie(SERIE, 'clientes', '2026-11-01', '2026-11-30').saldoFinal !== 216543,
   'y NO es el número que daba el encadenado, que es lo que se vino a arreglar');

s = I.saldosDeLaSerie(SERIE, 'clientes', '2026-12-01', '2026-12-07');
ok(s.saldoFinal === 218747 && s.saldoInicial === 215148,
   'un rango que empieza el 1 toma como apertura el cierre del último día del mes anterior');

titulo('cuándo NO hay saldo, que es cuando hay que decirlo');
ok(I.saldosDeLaSerie(null, 'clientes', '2026-11-01', '2026-11-30').saldoFinal === null,
   'sin serie no hay saldo');
ok(/no hay serie/.test(I.saldosDeLaSerie(null, 'clientes', '2026-11-01', '2026-11-30').motivo),
   'y lo dice');
ok(I.saldosDeLaSerie(SERIE, 'retail', '2026-12-01', '2026-12-07').saldoFinal === null,
   'si la serie no llega a ese día, null y no el vecino más cercano');
ok(/no tiene el cierre del 2026-12-07/.test(I.saldosDeLaSerie(SERIE, 'retail', '2026-12-01', '2026-12-07').motivo),
   'y nombra el día que falta: ' + I.saldosDeLaSerie(SERIE, 'retail', '2026-12-01', '2026-12-07').motivo);
const sinPrevio = I.saldosDeLaSerie(SERIE, 'clientes', '2026-09-01', '2026-11-30');
ok(sinPrevio.saldoInicial === null && sinPrevio.saldoFinal === 215148,
   'puede faltar SOLO la apertura: el final se entrega igual y la apertura va en null');
ok(I.saldosDeLaSerie(SERIE, 'otro', '2026-11-01', '2026-11-30').saldoFinal === null,
   'un universo que no está en la serie tampoco inventa');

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
/*  EL RESIDUO: lo que el movimiento del saldo tiene y los conceptos no
 *  explican. Es el control que el informe del proveedor muestra en 0. */
ok(c._residuo === 55 - 55, 'con saldos y flujos coherentes el residuo da 0');
const cr = I.aContrato('clientes',
  { emision: 100, devolucion: 30, 'transferencias+reconfirmar': 20, entradaPalletReversa: 5, retiros: 0, otrasEntradas: 0 },
  { saldoInicial: 860, saldoFinal: 915 + 40 });
ok(cr._residuo === 40,
   'y cuando el saldo se movió MÁS que los conceptos, lo declara en vez de esconderlo: ' + cr._residuo);

const cn = I.aContrato('retail', I.CERO(), { saldoInicial: null, saldoFinal: null });
ok(cn.diferencia === null, 'sin saldos la diferencia también es null, no 0');
ok(cn.saldoInicial === null, 'y el saldo no se rellena con un cero que parecería medido');
ok(cn._residuo === null, 'sin saldos el residuo tampoco se inventa: no hay contra qué contrastar');

console.log('\n' + n + ' comprobaciones pasan, ' + malas + ' fallan\n');
process.exit(malas ? 1 : 0);
