#!/usr/bin/env node
/*  La aritmetica de scripts/saldo-sistema-retail.js, sin red.
 *  Uso:  node scripts/test-saldo-sistema.js
 */
const path = require('path');
const S = require(path.join(__dirname, 'saldo-sistema-retail.js'));
let fallas = 0;
const mal = m => { console.log('  FALLA: ' + m); fallas++; };
const ok  = m => console.log('  ok: ' + m);
const eq  = (a, b, m) => (a === b ? ok(m + ' = ' + a) : mal(m + ': da ' + a + ' y deberia dar ' + b));

console.log('1) Que ubicaciones cuentan como de sistema');
const maestro = { ubicaciones: [
  { AbsEntry: 1, IsSystemBin: 'tYES',  Warehouse: 'RETAIL',   BinCode: 'RETAIL-SIS' },
  { AbsEntry: 2, IsSystemBin: true,    Warehouse: 'RETAIL',   BinCode: 'RETAIL-SIS2' },
  { AbsEntry: 3, IsSystemBin: 'tNO',   Warehouse: 'RETAIL',   BinCode: 'RETAIL-WM' },
  { AbsEntry: 4, IsSystemBin: 'tYES',  Warehouse: 'CLIENTES', BinCode: 'CLI-SIS' },
  { AbsEntry: 5, IsSystemBin: 'tYES',  Warehouse: null,       BinCode: 'SIN-WHS' },
  { AbsEntry: null, IsSystemBin: 'tYES' },
]};
const bs = S.binsDeSistema(maestro, 'RETAIL');
eq(bs.total, 3, 'ubicaciones de sistema de RETAIL');
eq(bs.deOtra, 1, 'de sistema pero de otra bodega, descartadas');
eq(bs.sinCampo, 1, 'de sistema sin campo Warehouse, contadas y declaradas');
eq(bs.noSistema, 1, 'normales');
bs.bins.has(4) ? mal('se coló la de CLIENTES') : ok('la de CLIENTES no se coló');
bs.bins.has(5) ? ok('la que no dice bodega entra igual, no se adivina al reves') : mal('la que no dice bodega quedo fuera en silencio');
const todas = S.binsDeSistema(maestro, null);
eq(todas.total, 4, 'sin filtro de bodega entran todas las de sistema');

console.log('\n2) El movimiento por dia');
const filas = [
  { BinAbsEntry: 1, DocDate: '2026-11-02T00:00:00Z', delta:  100 },
  { BinAbsEntry: 1, DocDate: '2026-11-02',           delta:   50 },
  { BinAbsEntry: 2, DocDate: '2026-11-03',           delta: -30 },
  { BinAbsEntry: 3, DocDate: '2026-11-03',           delta: 9999 },  // no es de sistema
  { BinAbsEntry: 1, DocDate: 'sin fecha',            delta:  77 },
  { BinAbsEntry: 1, DocDate: '2026-11-05',           delta:   0 },
];
const mv = S.movimientoPorDia(filas, bs.bins);
eq(mv.porDia.get('2026-11-02'), 150, 'el dia suma sus dos filas');
eq(mv.porDia.get('2026-11-03'), -30, 'la fila de una ubicacion normal no entra');
eq(mv.sinFecha, 1, 'filas sin fecha usable');
eq(mv.fuera, 1, 'filas de ubicaciones que no son de sistema');
eq(mv.binsConMovimiento, 2, 'ubicaciones distintas con movimiento');
eq(S.movimientoPorDia(filas, null).usadas, 0, 'sin conjunto de ubicaciones no cuenta nada y no revienta');

console.log('\n3) La serie sin semilla no inventa un nivel');
const sinSem = S.serie(mv.porDia, null, null);
sinSem.nivelFinal === null ? ok('nivelFinal es null, no 0') : mal('inventa un nivel: ' + sinSem.nivelFinal);
sinSem.motivo ? ok('dice por que: "' + sinSem.motivo + '"') : mal('no dice por que');
eq(sinSem.dias[sinSem.dias.length - 1].variacion, 120, 'la variacion acumulada si se informa');
sinSem.dias.every(d => d.nivel === null) ? ok('ningun dia trae nivel') : mal('algun dia trae nivel sin semilla');

console.log('\n4) La serie con semilla, encadenando a los dos lados');
/*  semilla 1.000 al 2026-11-03, que cae EN MEDIO de la serie. */
const conSem = S.serie(mv.porDia, 1000, '2026-11-03');
const porDia = Object.fromEntries(conSem.dias.map(d => [d.dia, d.nivel]));
eq(porDia['2026-11-03'], 1000, 'el dia de la semilla vale la semilla');
eq(porDia['2026-11-02'], 1030, 'el dia anterior vale la semilla menos lo que se movio despues');
eq(porDia['2026-11-05'], 1000, 'un dia posterior sin movimiento neto mantiene el nivel');
eq(conSem.nivelFinal, 1000, 'el nivel final');
conSem.motivo === null ? ok('no hay motivo de duda cuando hay semilla') : mal('dice un motivo que no corresponde');

/*  EL ARNES ENCONTRO ESTE HUECO: arriba, despues de la semilla solo queda el
 *  2026-11-05 con neto CERO, asi que sumar o restar daba lo mismo y la
 *  mutacion "hacia adelante resta en vez de sumar" sobrevivia. Hace falta un
 *  dia posterior con movimiento de verdad. */
console.log('\n4b) Hacia adelante con movimiento distinto de cero');
const conMov = new Map([['2026-11-02', 150], ['2026-11-03', -30], ['2026-11-06', 200], ['2026-11-07', -80]]);
const sAd = S.serie(conMov, 1000, '2026-11-03');
const pa = Object.fromEntries(sAd.dias.map(d => [d.dia, d.nivel]));
eq(pa['2026-11-03'], 1000, 'el dia de la semilla');
eq(pa['2026-11-06'], 1200, 'el 06 suma sus +200');
eq(pa['2026-11-07'], 1120, 'el 07 resta sus -80');
eq(sAd.nivelFinal, 1120, 'el nivel final acumula hacia adelante');
eq(pa['2026-11-02'], 1030, 'y hacia atras sigue bien');

console.log('\n5) La semilla al final: todo queda hacia atras');
const alFinal = S.serie(mv.porDia, 500, '2026-11-05');
const pf = Object.fromEntries(alFinal.dias.map(d => [d.dia, d.nivel]));
eq(pf['2026-11-05'], 500, 'el ultimo dia vale la semilla');
eq(pf['2026-11-03'], 500, 'el 03 vale 500 porque el 05 no movio nada');
eq(pf['2026-11-02'], 530, 'el 02 vale 530: el 03 saco 30');
eq(alFinal.nivelFinal, 500, 'el nivel final es la propia semilla');

console.log('\n6) Cuanto se movio desde la semilla');
eq(S.derivaDesde(mv.porDia, '2026-11-03').neto, 0, 'neto despues del 03');
eq(S.derivaDesde(mv.porDia, '2026-11-01').neto, 120, 'neto despues del 01');
eq(S.derivaDesde(mv.porDia, '2026-11-01').dias, 3, 'dias con movimiento despues del 01');

console.log('\n6b) La semilla tiene que pegar con los blobs leidos');
/*  SIN ESTO el hueco es silencioso: semilla del 26-10 y blobs que empiezan en
 *  diciembre dan un numero que parece bueno y se come mes y medio. */
S.semillaPega(['2026-10','2026-11','2026-12'], '2026-10-26').ok ? ok('semilla dentro del rango: pega') : mal('rechaza una semilla que si pega');
const fuera = S.semillaPega(['2026-12'], '2026-10-26');
fuera.ok ? mal('ACEPTA una semilla anterior a los blobs: el hueco pasa callado') : ok('rechaza la semilla anterior a los blobs');
fuera.motivo && /nadie cont/.test(fuera.motivo) ? ok('y dice por que: "' + fuera.motivo + '"') : mal('no explica el rechazo');
S.semillaPega(['2026-10'], '2026-10-01').ok ? ok('el primer dia del primer mes pega') : mal('rechaza el primer dia del primer mes');
S.semillaPega([], '2026-10-26').ok ? mal('acepta que no se haya leido ningun blob') : ok('sin blobs no encadena');
S.semillaPega(['2026-12'], null).ok ? ok('sin semilla no hay nada que validar') : mal('exige semilla cuando no la hay');

console.log('\n7) Bordes');
eq(S.binsDeSistema(null, 'RETAIL').total, 0, 'un maestro nulo da 0 y no revienta');
eq(S.serie(new Map(), 100, '2026-01-01').nivelFinal, 100, 'sin ningun movimiento el nivel es la semilla');
eq(S.serie(new Map(), null, null).dias.length, 0, 'sin movimiento ni semilla la serie va vacia');

console.log('\n' + (fallas ? fallas + ' falla(s).' : 'La aritmetica del saldo de sistema esta en orden.'));
process.exit(fallas ? 1 : 0);
