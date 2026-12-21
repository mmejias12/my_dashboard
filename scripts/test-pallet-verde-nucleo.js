#!/usr/bin/env node
// Prueba de data/pallet-verde-nucleo.js · motor puro, sin red ni DOM ni reloj.
// Las cifras esperadas estan calculadas a mano en los comentarios: si una falla,
// se revisa primero el comentario y despues el codigo.
'use strict';
const A = require('../data/pallet-verde-nucleo.js');

let ok = 0, mal = 0;
const t = (c, n) => { if (c) ok++; else { mal++; console.log('FALLA ' + n); } };
const ig = (a, b, n) => t(JSON.stringify(a) === JSON.stringify(b), n + ' -> vino ' + JSON.stringify(a));
const eq = (a, b, n) => t(a === b, n + ' -> vino ' + a);
const cerca = (a, b, n) => t(Math.abs(a - b) < 1e-6, n + ' -> vino ' + a);

/* ---- parametros: una hoja vieja no debe convertir totales en NaN -------- */
ig(A.parametros(null), A.DEF, 'P01 sin parametros usa los de omision');
eq(A.parametros({ pC: 2500 }).pC, 2500, 'P02 respeta el valor dado');
eq(A.parametros({ pC: 2500 }).pB, A.DEF.pB, 'P03 completa los que faltan');
eq(A.parametros({ pC: '' }).pC, A.DEF.pC, 'P04 vacio cae al de omision');
eq(A.parametros({ pC: 'mil' }).pC, A.DEF.pC, 'P05 texto no numerico cae al de omision');
eq(A.parametros({ pC: null }).pC, A.DEF.pC, 'P06 null cae al de omision');
eq(A.parametros({ pC: '2500' }).pC, 2500, 'P07 un numero en texto se convierte');
eq(A.parametros({ dPC: 0 }).dPC, 0, 'P08 el cero es un plazo valido, no un faltante');

/* ---- tarifa de un lote -------------------------------------------------- */
// 50 buenos + 30 por reparar + 20 desarme sobre 100:
//   (50*990 + 30*2000 + 20*4400)/100 = (49.500 + 60.000 + 88.000)/100 = 1.975
eq(A.tarifaLote(50, 30, 20), 1975, 'T01 mezcla 50/30/20');
eq(A.tarifaLote(100, 0, 0), 990, 'T02 todo bueno es la tarifa de bueno');
eq(A.tarifaLote(0, 0, 100), 4400, 'T03 todo desarme es la tarifa de desarme');
eq(A.tarifaLote(100, 0, 0, { pB: 1500 }), 1500, 'T04 usa los parametros de la hoja, no los de omision');
eq(A.tarifaLote(0, 0, 0), 0, 'T05 sin mezcla no hay tarifa');

/* ---- unidades por calidad ---------------------------------------------- */
eq(A.unidades({ cant: 100, b: 50, ub: 47 }, 'b'), 47, 'U01 prefiere las unidades guardadas');
eq(A.unidades({ cant: 100, b: 50 }, 'b'), 50, 'U02 registro viejo: las reconstruye desde el porcentaje');
eq(A.unidades({ cant: 80, r: 25 }, 'r'), 20, 'U03 reconstruye con la cantidad del lote');
eq(A.unidades({ cant: 100, ub: 0, b: 50 }, 'b'), 0, 'U04 cero guardado es cero, no un faltante');
eq(A.unidades(null, 'b'), 0, 'U05 tolera un movimiento vacio');

/* ---- inspeccion --------------------------------------------------------- */
t(A.esInspeccionado({ tipo: 'compra' }), 'I01 una compra sin marca esta inspeccionada');
t(!A.esInspeccionado({ tipo: 'compra', pend: true }), 'I02 marcada pendiente no lo esta');
t(!A.esInspeccionado({ tipo: 'venta' }), 'I03 una venta nunca se inspecciona');
eq(A.fechaInspeccion({ fecha: '2026-01-10' }), '2026-01-10', 'I04 sin fecha propia, el dia de llegada');
eq(A.fechaInspeccion({ fecha: '2026-01-10', fi: '2026-01-15' }), '2026-01-15', 'I05 la fecha anotada manda');

/* ---- EL CASO DE REFERENCIA, calculado a mano --------------------------- */
// 10-ene  compra 100 con mezcla 50/30/20 -> tarifa 1.975 · valor 197.500 · saldo 100
// 20-ene  compra 100 todo bueno          -> tarifa   990 · valor 296.500 · saldo 200
//                                           ponderada = 296.500/200 = 1.482,5
// 25-ene  venta 50 a la ponderada vigente -> sale 50*1.482,5 = 74.125
//                                           valor 222.375 · saldo 150 · 222.375/150 = 1.482,5
//                                           total neto = 50*(1.800+1.482,5) = 164.125
const MOVS = [
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 50, r: 30, d: 20 },
  { id: 2, tipo: 'compra', fecha: '2026-01-20', cant: 100, b: 100, r: 0, d: 0 },
  { id: 3, tipo: 'venta', fecha: '2026-01-25', cant: 50 },
];
const R = A.calc(MOVS);
eq(R.rows.length, 3, 'C01 tres movimientos, tres eventos');
eq(R.saldoI, 150, 'C02 saldo inspeccionado');
eq(R.saldoP, 0, 'C03 nada por inspeccionar');
eq(R.saldo, 150, 'C04 saldo total');
eq(R.tVig, 1482.5, 'C05 tarifa ponderada vigente');
eq(R.compr, 200, 'C06 pallets comprados');
eq(R.nC, 2, 'C07 dos compras');
eq(R.vend, 50, 'C08 pallets vendidos');
eq(R.nV, 1, 'C09 una venta');
eq(R.fact, 164125, 'C10 facturado neto');
ig(R.errores, [], 'C11 sin ventas sobregiradas');
eq(R.rows[0].tLote, 1975, 'C12 la tarifa del primer lote');
eq(R.rows[1].tLote, 990, 'C13 la tarifa del segundo lote');
eq(R.rows[2].tVenta, 1482.5, 'C14 la venta sale a la ponderada, no a la del lote');
eq(R.rows[2].totalNeto, 164125, 'C15 total neto de la venta');
eq(R.rows[2].precio, 3282.5, 'C16 precio unitario = compra + ponderada');
// La venta descuenta FIFO: los 50 salen del lote mas antiguo.
ig(R.lotes.map(l => [l.id, l.rest]), [[1, 50], [2, 100]], 'C17 descuento FIFO por lote');
eq(R.inspSaldo.length, 2, 'C18 los dos lotes conservan saldo');
ig(R.pend, [], 'C19 ningun lote queda por inspeccionar');

/* ---- los netos de venta van al peso y la columna suma el total ---------- */
// 250 pallets a 3.498,75 dan 874.687,5. Si se guarda con decimales, la suma de
// la columna y el total de la tarjeta difieren en un peso, y eso basta para que
// el area deje de creerle a la pantalla.
const RN = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-10-06', cant: 420, b: 50, r: 30, d: 20 },
  { id: 2, tipo: 'compra', fecha: '2026-10-21', cant: 300, b: 80, r: 15, d: 5 },
  { id: 3, tipo: 'venta',  fecha: '2026-11-04', cant: 250 },
  { id: 4, tipo: 'venta',  fecha: '2026-11-20', cant: 111 },
]);
eq(RN.rows[2].totalNeto, 874688, 'C23 el neto de la venta queda al peso');
t(RN.rows.filter(x => x.k === 'venta').every(x => Number.isInteger(x.totalNeto)),
  'C24 TODA venta queda en pesos enteros');
eq(RN.fact, RN.rows.filter(x => x.k === 'venta').reduce((a, x) => a + x.totalNeto, 0),
   'C25 el total facturado ES la suma de la columna, sin diferencia de redondeo');
t(Number.isInteger(RN.fact), 'C26 y es un entero');

/* ---- un lote pendiente no mueve la tarifa ------------------------------- */
const RP = A.calc(MOVS.concat([
  { id: 4, tipo: 'compra', fecha: '2026-02-01', cant: 40, b: 0, r: 0, d: 100, pend: true }
]));
eq(RP.saldoP, 40, 'D01 el lote pendiente entra al saldo por inspeccionar');
eq(RP.saldoI, 150, 'D02 no entra al saldo inspeccionado');
eq(RP.tVig, 1482.5, 'D03 LA TARIFA NO SE MUEVE: todavia no se sabe como vienen');
eq(RP.pend.length, 1, 'D04 aparece en la lista de pendientes');
eq(RP.pend[0].rest, 40, 'D05 con su cantidad completa');
eq(RP.pend[0].tLote, null, 'D06 un lote sin inspeccionar no tiene tarifa');

/* ---- inspeccion en fecha posterior -------------------------------------- */
// Llega el 10 y se inspecciona el 15: son DOS eventos, pero UNA sola compra.
const RD = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 100, r: 0, d: 0, fi: '2026-01-15' }
]);
eq(RD.rows.length, 2, 'E01 recepcion e inspeccion son dos eventos');
ig(RD.rows.map(x => x.k), ['rec', 'insp'], 'E02 primero la recepcion');
eq(RD.compr, 100, 'E03 LOS PALLETS SE CUENTAN UNA VEZ, no dos');
eq(RD.nC, 1, 'E04 y la compra tambien');
eq(RD.rows[0].sP, 100, 'E05 tras la recepcion esta por inspeccionar');
eq(RD.rows[1].sP, 0, 'E06 tras la inspeccion sale de ahi');
eq(RD.rows[1].sI, 100, 'E07 y entra al saldo inspeccionado');
eq(RD.tVig, 990, 'E08 recien ahi pondera');

/* ---- orden dentro de un mismo dia --------------------------------------- */
// La venta tiene id MENOR que la compra: si el orden fuera por id, se vende
// contra un saldo que todavia no existe.
const RO = A.calc([
  { id: 1, tipo: 'venta', fecha: '2026-01-10', cant: 50 },
  { id: 2, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 100, r: 0, d: 0 },
]);
ig(RO.rows.map(x => x.k), ['ci', 'venta'], 'F01 la compra del dia va antes que la venta');
ig(RO.errores, [], 'F02 y por eso la venta NO queda sobregirada');
eq(RO.saldoI, 50, 'F03 queda el saldo correcto');

/* ---- venta sobre un saldo que no alcanza -------------------------------- */
const RE = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 10, b: 100, r: 0, d: 0 },
  { id: 2, tipo: 'venta', fecha: '2026-01-20', cant: 30 },
]);
ig(RE.errores, [2], 'G01 marca la venta que excede el saldo');
eq(RE.saldoI, 0, 'G02 el saldo no se va a negativo');
eq(RE.vend, 30, 'G03 pero la venta se registra como la ingresaron');

/* ---- saldo agotado: se reinicia la ponderacion -------------------------- */
const RZ = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 100, r: 0, d: 0 },
  { id: 2, tipo: 'venta', fecha: '2026-01-20', cant: 100 },
  { id: 3, tipo: 'compra', fecha: '2026-02-01', cant: 100, b: 0, r: 0, d: 100 },
]);
eq(RZ.saldoI, 100, 'H01 el saldo es solo el lote nuevo');
eq(RZ.tVig, 4400, 'H02 LA PONDERACION SE REINICIA: no arrastra los 990 del ciclo anterior');
const RZ2 = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 100, r: 0, d: 0 },
  { id: 2, tipo: 'venta', fecha: '2026-01-20', cant: 100 },
]);
eq(RZ2.saldoI, 0, 'H03 sin saldo tras vender todo');
eq(RZ2.tVig, 990, 'H04 pero conserva la ultima tarifa conocida para mostrarla');

/* ---- orden de recepcion e inspeccion en el MISMO dia -------------------- */
// Lote 1 llega el 05 y se inspecciona el 10. Lote 2 llega el 10 y queda
// pendiente. Ese dia hay una recepcion y una inspeccion: primero lo que entra.
const RM = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-05', cant: 60, b: 100, r: 0, d: 0, fi: '2026-01-10' },
  { id: 2, tipo: 'compra', fecha: '2026-01-10', cant: 40, b: 0, r: 0, d: 100, pend: true },
]);
ig(RM.rows.map(x => x.k), ['rec', 'rec', 'insp'], 'F04 la recepcion del dia va antes que la inspeccion');
ig(RM.rows.map(x => x.sP), [60, 100, 40], 'F05 y el saldo por inspeccionar lo refleja');

/* ---- dos movimientos iguales el mismo dia: desempata el id -------------- */
// El de tarifa mas alta tiene id menor: si el desempate fuera al reves, la
// ponderada de la primera fila seria otra.
const RT = A.calc([
  { id: 2, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 100, r: 0, d: 0 },
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 0, r: 0, d: 100 },
]);
ig(RT.rows.map(x => x.id), [1, 2], 'F06 a igual fecha y tipo, desempata el id ascendente');
eq(RT.rows[0].tPond, 4400, 'F07 la primera fila pondera solo el primer lote');
eq(RT.rows[1].tPond, 2695, 'F08 la segunda ya pondera los dos');

/* ---- vender sin saldo: la tarifa vigente es cero, no la ultima ---------- */
// Tras vaciar el saldo, una venta adicional no puede salir a la tarifa del
// ciclo anterior: no hay pallets reparados que ponderar.
const RV = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 100, r: 0, d: 0 },
  { id: 2, tipo: 'venta', fecha: '2026-01-15', cant: 100 },
  { id: 3, tipo: 'venta', fecha: '2026-01-20', cant: 10 },
]);
eq(RV.rows[2].tVenta, 0, 'G04 sin saldo la venta no arrastra la tarifa anterior');
eq(RV.rows[2].totalNeto, 18000, 'G05 y su total es solo el precio de compra');
ig(RV.errores, [3], 'G06 queda marcada como sobregirada');

/* ---- un lote agotado sale del saldo por lote ---------------------------- */
const RL = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 50, b: 100, r: 0, d: 0 },
  { id: 2, tipo: 'compra', fecha: '2026-01-11', cant: 100, b: 100, r: 0, d: 0 },
  { id: 3, tipo: 'venta', fecha: '2026-01-20', cant: 50 },
]);
ig(RL.lotes.map(l => [l.id, l.rest]), [[1, 0], [2, 100]], 'C20 el primer lote queda en cero');
ig(RL.inspSaldo.map(l => l.id), [2], 'C21 y SALE del detalle de saldo por lote');

/* ---- los lotes se ordenan por fecha, no por como se ingresaron ---------- */
const RF = A.calc([
  { id: 2, tipo: 'compra', fecha: '2026-01-20', cant: 10, b: 100, r: 0, d: 0 },
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 10, b: 100, r: 0, d: 0 },
]);
ig(RF.lotes.map(l => l.fecha), ['2026-01-10', '2026-01-20'], 'C22 los lotes salen en orden de fecha');

/* ---- el reinicio del saldo limpia el residuo de punto flotante ---------- */
// Dos lotes de mezcla fea se vacian de una sola venta. La resta deja un
// residuo del orden de 1e-13 en el valor acumulado. SIN el reinicio ese
// residuo se arrastra al ciclo siguiente y la tarifa del lote nuevo, que
// deberia ser 2.117,8 exactos ((62*990+7*2000+31*4400)/100), sale 2.117,7999...
// Caso encontrado barriendo 200.000 escenarios al azar contra la version sin
// reinicio: difieren 659, todos por esto.
const RR = A.calc([
  { id: 1, tipo: 'compra', fecha: '2026-01-04', cant: 17, b: 22, r: 71, d: 7 },
  { id: 2, tipo: 'compra', fecha: '2026-01-09', cant: 34, b: 9, r: 80, d: 11 },
  { id: 3, tipo: 'venta', fecha: '2026-01-10', cant: 163 },
  { id: 4, tipo: 'compra', fecha: '2026-01-13', cant: 96, b: 62, r: 7, d: 31 },
]);
eq(RR.tVig, 2117.8, 'H05 el ciclo nuevo arranca limpio, sin residuo arrastrado');
eq(RR.rows[3].precio, 3917.8, 'H06 y el precio sugerido queda en un numero redondo');

/* ---- entradas degeneradas ----------------------------------------------- */
eq(A.calc(null).saldo, 0, 'J01 tolera lista vacia');
eq(A.calc([null, undefined]).rows.length, 0, 'J02 tolera huecos en la lista');
eq(A.calc([]).tVig, 0, 'J03 sin movimientos no hay tarifa');

/* ---- reparto entero de la mezcla por calidad ---------------------------- */
// El caso real que lo motivo: saldo 130 con mezcla 69,55 / 36,725 / 23,725.
// Redondeando cada parte por separado daba 70 + 37 + 24 = 131.
ig(A.repartirEnteros([69.55, 36.725, 23.725], 130), [69, 37, 24], 'Z01 las partes suman el total');
eq(A.repartirEnteros([69.55, 36.725, 23.725], 130).reduce((a, b) => a + b, 0), 130,
   'Z02 y eso es justamente lo que hay que garantizar');
ig(A.repartirEnteros([1, 1, 1], 100), [34, 33, 33], 'Z03 un total que no divide parejo');
eq(A.repartirEnteros([1, 1, 1], 100).reduce((a, b) => a + b, 0), 100, 'Z04 tambien suma exacto');
ig(A.repartirEnteros([50, 30, 20], 100), [50, 30, 20], 'Z05 si ya son enteros no los mueve');
ig(A.repartirEnteros([0, 0, 130], 130), [0, 0, 130], 'Z06 una sola calidad se lleva todo');
ig(A.repartirEnteros([1, 2, 3], 0), [0, 0, 0], 'Z07 sin total no reparte nada');
ig(A.repartirEnteros([0, 0, 0], 50), [0, 0, 0], 'Z08 sin partes tampoco');
ig(A.repartirEnteros(null, 50), [], 'Z09 tolera entrada vacia');
ig(A.repartirEnteros([-5, 10], 10), [0, 10], 'Z10 un negativo no resta del reparto');
// A igual fraccion gana la primera, para que dos corridas iguales repartan igual.
ig(A.repartirEnteros([1.5, 1.5, 1], 4), [2, 1, 1], 'Z11 desempate estable por posicion');
ig(A.repartirEnteros([69.55, 36.725, 23.725], 130), A.repartirEnteros([69.55, 36.725, 23.725], 130),
   'Z12 dos corridas iguales dan lo mismo');

/* ---- fechas ------------------------------------------------------------- */
eq(A.sumaDias('2026-01-10', 30), '2026-02-09', 'K01 treinta dias cruzan el mes');
eq(A.sumaDias('2026-12-20', 30), '2027-01-19', 'K02 y el año');
eq(A.sumaDias('2024-02-20', 10), '2024-03-01', 'K03 respeta el año bisiesto');
eq(A.sumaDias('2026-01-10', 0), '2026-01-10', 'K04 cero dias es el mismo dia');
eq(A.sumaDias('ayer', 30), '', 'K05 fecha invalida devuelve vacio, no una fecha inventada');
eq(A.difDias('2026-02-09', '2026-01-10'), 30, 'K06 diferencia en dias');
eq(A.difDias('2026-01-10', '2026-02-09'), -30, 'K07 al reves da negativo');
eq(A.difDias('2026-01-10', '2026-01-10'), 0, 'K08 el mismo dia da cero');
eq(A.difDias('ayer', '2026-01-10'), null, 'K09 fecha invalida devuelve null, no NaN');

/* ---- cuentas por pagar y por cobrar ------------------------------------- */
// compra de 100 a $1.800 -> neto 180.000 · con IVA 19% -> 214.200
// venta neta 164.125     -> con IVA 19% -> 195.308,75
const HOJA = { id: 1, nombre: 'TRENDY', params: Object.assign({}, A.DEF), movs: MOVS };
const EV = A.eventosPago(HOJA);
eq(EV.length, 3, 'L01 un evento de caja por movimiento');
ig(EV.map(e => e.tipo), ['pago', 'pago', 'cobro'], 'L02 las compras se pagan y las ventas se cobran');
eq(EV[0].vence, '2026-02-09', 'L03 vencimiento del pago a 30 dias');
eq(EV[2].vence, '2026-02-24', 'L04 vencimiento del cobro a 30 dias');
eq(EV[0].neto, 180000, 'L05 neto del pago al precio de compra');
eq(EV[0].total, 214200, 'L06 total del pago con IVA');
eq(EV[2].neto, 164125, 'L07 neto del cobro a la tarifa de esa venta');
eq(EV[2].total, 195309, 'L08 total del cobro con IVA, redondeado al peso');
t(Number.isInteger(EV[0].total) && Number.isInteger(EV[2].total),
  'L08b TODO monto es un entero de pesos: asi las sumas cuadran en pantalla');
eq(EV[2].unit, 3282.5, 'L09 unitario del cobro');
eq(EV[0].cli, 'TRENDY', 'L10 cada evento sabe de quien es');
eq(A.eventosPago(null).length, 0, 'L11 tolera una hoja invalida');
// Un plazo propio de la hoja manda sobre el de omision.
eq(A.eventosPago({ id: 1, nombre: 'X', params: { dPV: 60 }, movs: MOVS })[2].vence,
   '2026-03-26', 'L12 usa el plazo de venta de la hoja');

/* ---- plazos distintos para comprar y para vender ------------------------ */
// Con los dos plazos en 30 no se nota si se confunden. Aca son 15 y 45.
const EV2 = A.eventosPago({ id: 9, nombre: 'PLAZOS', params: { dPC: 15, dPV: 45 }, movs: MOVS });
eq(EV2[0].vence, '2026-01-25', 'L13 la compra vence al plazo de COMPRA');
eq(EV2[0].plazo, 15, 'L14 y lo reporta');
eq(EV2[2].vence, '2026-03-11', 'L15 la venta vence al plazo de VENTA');
eq(EV2[2].plazo, 45, 'L16 y lo reporta');

/* ---- flujo de caja ------------------------------------------------------ */
// Al 20-feb-2026: los dos pagos ya vencieron, el cobro vence en 4 dias.
const F = A.flujo([HOJA], '2026-02-20', '2026-02-20');
eq(F.nP, 2, 'M01 dos pagos pendientes');
eq(F.nC, 1, 'M02 un cobro pendiente');
eq(F.pPend, 428400, 'M03 total por pagar');
eq(F.cPend, 195309, 'M04 total por cobrar');
eq(F.pVenc, 428400, 'M05 los dos pagos estan vencidos');
eq(F.cVenc, 0, 'M06 el cobro todavia no vence');
eq(F.neto, -233091, 'M07 saldo neto');
ig(F.ev.map(e => e.tipo), ['pago', 'pago', 'cobro'], 'M08 ordenado por vencimiento');
ig(F.ev.map(e => e.dias), [-11, -1, 4], 'M09 dias contra la fecha de referencia');
// El acumulado muestra el peor momento de caja, no el mejor.
ig(F.ev.map(e => e.acum), [-214200, -428400, -233091], 'M10 acumulado de caja');
// Mismo dia de vencimiento: el pago va antes que el cobro.
const FO = A.flujo([{ id: 1, nombre: 'X', params: A.DEF, movs: [
  { id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 100, b: 100, r: 0, d: 0 },
  { id: 2, tipo: 'venta', fecha: '2026-01-10', cant: 50 },
] }], '2026-02-09', '2026-02-09');
ig(FO.ev.map(e => e.tipo), ['pago', 'cobro'], 'M11 a igual vencimiento, primero lo que sale');

/* ---- el flujo mezcla las hojas y ordena por vencimiento ----------------- */
// La segunda hoja se agrega despues pero su compra vence ANTES que todo lo de
// la primera: si no se ordenara, quedaria al final.
const H3 = { id: 3, nombre: 'ANTES', params: A.DEF, movs: [
  { id: 1, tipo: 'compra', fecha: '2025-12-01', cant: 10, b: 100, r: 0, d: 0 }
] };
const FM = A.flujo([HOJA, H3], '2026-02-20', '2026-02-20');
ig(FM.ev.map(e => e.vence),
   ['2025-12-31', '2026-02-09', '2026-02-19', '2026-02-24'],
   'M12 los eventos de las dos hojas salen ordenados por vencimiento');
ig(FM.ev.map(e => e.cli), ['ANTES', 'TRENDY', 'TRENDY', 'TRENDY'], 'M13 cada uno conserva su hoja');

/* ---- la suma por cliente cuadra con el total ---------------------------- */
// Es la propiedad que decide si alguien le cree a la pantalla: la fila de cada
// cliente y la tarjeta del total tienen que dar lo mismo, al peso.
const HOJAS3 = [HOJA, H3, { id: 4, nombre: 'TERCERO', params: { pC: 1750, pI: 19, dPV: 60 }, movs: [
  { id: 1, tipo: 'compra', fecha: '2026-11-07', cant: 333, b: 37, r: 41, d: 22 },
  { id: 2, tipo: 'venta',  fecha: '2026-11-29', cant: 177 }
] }];
const FT = A.flujo(HOJAS3, '2026-12-20', '2026-12-20');
const porCli = HOJAS3.map(s => A.flujo([s], '2026-12-20', '2026-12-20'));
eq(porCli.reduce((a, g) => a + g.pPend, 0), FT.pPend, 'M14 por pagar: la suma por cliente da el total');
eq(porCli.reduce((a, g) => a + g.cPend, 0), FT.cPend, 'M15 por cobrar: idem');
eq(porCli.reduce((a, g) => a + g.neto, 0), FT.neto, 'M16 y el saldo neto tambien, al peso');
t(porCli.every(g => g.ev.every(e => Number.isInteger(e.total) && Number.isInteger(e.neto))),
  'M17 ningun documento queda con decimales');

/* ---- lo ya pagado sale del pendiente ------------------------------------ */
const MOVS_PAG = MOVS.map(m => m.id === 1 ? Object.assign({}, m, { pag: true, fPag: '2026-02-05' }) : m);
const FP = A.flujo([{ id: 1, nombre: 'TRENDY', params: A.DEF, movs: MOVS_PAG }], '2026-02-20', '2026-02-20');
eq(FP.pHecho, 214200, 'N01 lo pagado se contabiliza aparte');
eq(FP.pPend, 214200, 'N02 y sale del pendiente');
eq(FP.nP, 1, 'N03 queda un solo pago pendiente');
eq(FP.ev[0].acum, null, 'N04 lo pagado no entra al acumulado de caja');
eq(FP.pagos, 428400, 'N05 el total comprometido no cambia');

/* ---- saldo a una fecha de corte ----------------------------------------- */
// Al 15-ene solo existia la primera compra.
const FC = A.flujo([HOJA], '2026-01-15', '2026-02-20');
eq(FC.pCorte, 214200, 'O01 al corte solo pesa lo que ya existia');
eq(FC.cCorte, 0, 'O02 la venta del 25-ene no existia al 15-ene');
eq(FC.netoCorte, -214200, 'O03 neto al corte');
eq(FC.pCorteV, 0, 'O04 al 15-ene ese pago todavia no vencia');
eq(FC.corte, '2026-01-15', 'O05 devuelve el corte que se uso');
// Pagado el 5-feb: al 1-feb seguia abierto; al 28-feb ya no.
const HP = { id: 1, nombre: 'TRENDY', params: A.DEF, movs: MOVS_PAG };
eq(A.flujo([HP], '2026-02-01', '2026-02-20').ev.find(e => e.id === 1).pendCorte, true,
   'O06 al 1-feb ese pago seguia abierto');
eq(A.flujo([HP], '2026-02-28', '2026-02-20').ev.find(e => e.id === 1).pendCorte, false,
   'O07 al 28-feb ya estaba pagado');

/* ---- resumen de varias hojas -------------------------------------------- */
const H2 = { id: 2, nombre: 'OTRO', params: Object.assign({}, A.DEF, { pC: 2000 }), movs: [
  { id: 1, tipo: 'compra', fecha: '2026-01-05', cant: 50, b: 100, r: 0, d: 0 }
] };
const D = A.datosResumen([HOJA, H2]);
eq(D.length, 2, 'Q01 una fila por hoja');
eq(D[0].pv, 3282.5, 'Q02 precio de venta sugerido de la primera hoja');
eq(D[1].pv, 2990, 'Q03 y de la segunda, con SU precio de compra');
eq(D[0].ult, '2026-01-25', 'Q04 fecha del ultimo movimiento');
const TT = A.totalesResumen(D);
eq(TT.saldoI, 200, 'Q05 saldo inspeccionado consolidado');
eq(TT.compr, 250, 'Q06 pallets comprados consolidados');
// 200 pallets a 1.800 (hoja 1) + 50 a 2.000 (hoja 2) = 360.000 + 100.000
eq(TT.comprV, 460000, 'Q07 EL VALOR DE COMPRA USA EL PRECIO DE CADA HOJA, no uno solo');
eq(TT.fact, 164125, 'Q08 facturado consolidado');
eq(A.datosResumen([HOJA, null, { mal: 1 }]).length, 1, 'Q09 descarta hojas invalidas');
ig(A.totalesResumen(null), { saldoI: 0, saldoP: 0, compr: 0, comprV: 0, vend: 0, fact: 0 },
   'Q10 tolera resumen vacio');

/* ---- nombres de hoja ---------------------------------------------------- */
const HS = [{ id: 1, nombre: 'Trendy' }, { id: 2, nombre: 'Punto Azul' }];
t(!A.nombreLibre(HS, 'Trendy'), 'S01 no acepta un nombre repetido');
t(!A.nombreLibre(HS, '  trendy '), 'S02 ni con otra caja ni con espacios alrededor');
t(A.nombreLibre(HS, 'Trendy', 1), 'S03 la propia hoja no choca consigo misma al renombrar');
t(A.nombreLibre(HS, 'Nuevo'), 'S04 acepta uno distinto');
t(!A.nombreLibre(HS, '   '), 'S05 no acepta un nombre en blanco');
t(!A.nombreLibre(HS, ''), 'S06 ni vacio');

/* ---- importar un respaldo ---------------------------------------------- */
/* Importar PISA el libro completo. Un archivo que no se entiende NO puede
   traducirse a un libro vacio, como si hace el servidor al leer un blob roto:
   aca eso borraria lo que hay. Por eso cada caso malo tiene que salir con
   ok=false y decir por que. */
const IMP_OK = JSON.stringify({
  sheets: [{ id: 1, nombre: 'Trendy', params: { pB: 990, pR: 2000, pD: 4400, pC: 1800, pI: 19, dPC: 30, dPV: 30 },
             movs: [{ id: 1, tipo: 'compra', fecha: '2026-11-10', ref: '678502', cant: 540,
                      ub: 175, ur: 319, ud: 46, fi: '2026-11-12' },
                    { id: 2, tipo: 'venta', fecha: '2026-11-20', ref: 'V1', cant: 100 }],
             seq: 3 }],
  active: 1, seqH: 2
});
const IMP = A.revisarLibro(IMP_OK);
t(IMP.ok, 'I01 un respaldo bueno se acepta');
eq(IMP.hojas, 1, 'I02 cuenta las hojas');
eq(IMP.movs, 2, 'I03 y los movimientos');
ig(IMP.problemas, [], 'I04 sin problemas que reportar');
eq(IMP.libro.sheets[0].nombre, 'Trendy', 'I05 conserva el nombre');
eq(IMP.libro.active, 1, 'I06 y la hoja activa');

/* El archivo roto no se importa en vez de vaciar el libro. Y cada caso tiene
   que decir LO SUYO: quien importa el archivo equivocado necesita saber por que
   no entro, no un "no trae ninguna hoja" generico que lo mande a buscar donde
   no es. */
const impMalos = [
  ['no es JSON',                  'esto no es json',    /no es un JSON valido/],
  ['es un arreglo y no un libro', '[1,2,3]',            /no contiene un libro/],
  ['es null',                     'null',               /no contiene un libro/],
  ['no trae sheets',              '{"active":1}',       /no trae la lista de hojas/],
  ['trae sheets vacio',           '{"sheets":[]}',      /no trae ninguna hoja/],
  ['sheets no es arreglo',        '{"sheets":{"a":1}}', /no trae la lista de hojas/]
];
impMalos.forEach(([n, x, re], i) => {
  const r = A.revisarLibro(x);
  t(!r.ok && r.libro === null && r.problemas.length > 0, 'I0' + (7 + i) + ' ' + n + ': no se importa');
  t(re.test(r.problemas.join(' ')), 'I0' + (7 + i) + 'b ' + n + ': dice por que -> ' + r.problemas.join(' '));
});
t(!A.revisarLibro(undefined).ok, 'I13 undefined tampoco');
t(!A.revisarLibro('').ok, 'I14 ni un archivo vacio');

/* Cada revision de movimiento existe porque el motor la deja pasar en silencio
   y el numero sale mal despues. */
const impMov = m => A.revisarLibro(JSON.stringify({
  sheets: [{ id: 1, nombre: 'X', params: {}, movs: [m] }], active: 1, seqH: 2
}));
/* El motor trata como VENTA todo lo que no sea 'compra': un tipo mal escrito
   restaria del saldo sin avisar. */
const impTipoMal = impMov({ id: 1, tipo: 'Compra', fecha: '2026-01-01', cant: 10 });
t(!impTipoMal.ok, 'I15 un tipo mal escrito no pasa');
t(/no es compra ni venta/.test(impTipoMal.problemas.join(' ')), 'I16 y se dice cual era');
/* El motor ordena los eventos comparando las fechas COMO TEXTO. */
t(!impMov({ id: 1, tipo: 'compra', fecha: '10-01-2026', cant: 10 }).ok, 'I17 una fecha dd-mm-aaaa no pasa');
t(!impMov({ id: 1, tipo: 'compra', fecha: '', cant: 10 }).ok, 'I18 ni una fecha vacia');
t(!impMov({ id: 1, tipo: 'compra', fecha: '2026-1-1', cant: 10 }).ok, 'I19 ni una sin ceros a la izquierda');
/* Una cantidad en texto se propaga como NaN y deja la tarifa en blanco. */
t(!impMov({ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: 'cien' }).ok, 'I20 una cantidad de texto no pasa');
t(!impMov({ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: 0 }).ok, 'I21 ni cero');
t(!impMov({ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: -5 }).ok, 'I22 ni negativa');
t(impMov({ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: '540' }).ok, 'I23 un numero en texto si pasa');
eq(impMov({ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: '540' }).libro.sheets[0].movs[0].cant, 540,
   'I24 y queda convertido a numero');
/* Inspeccionar antes de que llegue el lote deja el saldo en negativo. */
t(!impMov({ id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 10, fi: '2026-01-05' }).ok,
  'I25 inspeccionar antes de llegar no pasa');
t(impMov({ id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 10, fi: '2026-01-10' }).ok,
  'I26 inspeccionar el mismo dia si');
t(impMov({ id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 10 }).ok, 'I27 sin fecha de inspeccion tambien');
t(impMov({ id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 10, fi: '' }).ok, 'I28 y con fi vacia');
t(!impMov({ id: 1, tipo: 'compra', fecha: '2026-01-10', cant: 10, fi: 'ayer' }).ok, 'I29 pero no con fi invalida');
t(!impMov({ id: 'a', tipo: 'compra', fecha: '2026-01-01', cant: 10 }).ok, 'I30 un id que no es numero no pasa');

/* Ids repetidos: `eventosPago` busca el movimiento por id con movs.find y con
   un id repetido toma el primero, asi que los montos por pagar saldrian del
   movimiento equivocado. */
const impDupMov = A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: {}, movs: [
  { id: 7, tipo: 'compra', fecha: '2026-01-01', cant: 10 },
  { id: 7, tipo: 'compra', fecha: '2026-01-02', cant: 20 }] }], active: 1 }));
t(!impDupMov.ok, 'I31 dos movimientos con el mismo id no pasan');
t(/repetido/.test(impDupMov.problemas.join(' ')), 'I32 y se dice que esta repetido');
const impDupHoja = A.revisarLibro(JSON.stringify({ sheets: [
  { id: 1, nombre: 'A', params: {}, movs: [] }, { id: 1, nombre: 'B', params: {}, movs: [] }], active: 1 }));
t(!impDupHoja.ok, 'I33 dos hojas con el mismo id tampoco');

/* Una hoja sin nombre abre una pestana en blanco. */
t(!A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: '  ', params: {}, movs: [] }] })).ok,
  'I34 una hoja sin nombre no pasa');
/* Un id de hoja que no es numero entraba como NaN: `active` no puede apuntar a
   una hoja con id NaN (NaN no es igual ni a si mismo) y la pantalla abriria sin
   ninguna seleccionada, con seqH tambien en NaN. */
const impIdHoja = A.revisarLibro(JSON.stringify({ sheets: [{ id: 'uno', nombre: 'X', params: {}, movs: [] }] }));
t(!impIdHoja.ok, 'I34b un id de hoja que no es numero no pasa');
t(/el id no es un numero/.test(impIdHoja.problemas.join(' ')), 'I34c y se dice cual era el problema');
t(!A.revisarLibro(JSON.stringify({ sheets: [{ nombre: 'X', params: {}, movs: [] }] })).ok,
  'I34d una hoja sin id tampoco');
t(!A.revisarLibro(JSON.stringify({ sheets: ['no soy una hoja'] })).ok, 'I34e un texto en vez de una hoja tampoco');
t(!A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: {}, movs: ['no'] }] })).ok,
  'I34f ni un texto en vez de un movimiento');
t(!A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: {}, movs: 'no' }] })).ok,
  'I35 movs que no es arreglo no pasa');
t(!A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: [], movs: [] }] })).ok,
  'I36 params que es arreglo no pasa');

/* Los parametros que falten se completan, igual que al leer una hoja vieja. */
const impSinP = A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: { pC: 2500 }, movs: [] }] }));
t(impSinP.ok, 'I37 una hoja con parametros incompletos se acepta');
eq(impSinP.libro.sheets[0].params.pB, A.DEF.pB, 'I38 y los faltantes se completan');
eq(impSinP.libro.sheets[0].params.pC, 2500, 'I39 sin pisar el que si venia');

/* seqH es el PROXIMO id de hoja: si viene mas bajo que los que ya existen, la
   proxima hoja que se cree pisaria a una de estas. Lo mismo seq dentro de la
   hoja con los ids de movimiento. */
const impSeqs = A.revisarLibro(JSON.stringify({ sheets: [
  { id: 4, nombre: 'X', params: {}, movs: [{ id: 9, tipo: 'compra', fecha: '2026-01-01', cant: 1 }], seq: 2 }],
  active: 4, seqH: 1 }));
eq(impSeqs.libro.seqH, 5, 'I40 seqH se corrige al mayor id de hoja mas uno');
eq(impSeqs.libro.sheets[0].seq, 10, 'I41 y seq al mayor id de movimiento mas uno');

/* `active` tiene que apuntar a una hoja que exista o la pantalla abre sin
   ninguna seleccionada. */
eq(A.revisarLibro(JSON.stringify({ sheets: [{ id: 3, nombre: 'X', params: {}, movs: [] }], active: 99 })).libro.active,
   3, 'I42 un active que no existe cae a la primera hoja');
eq(A.revisarLibro(JSON.stringify({ sheets: [{ id: 3, nombre: 'X', params: {}, movs: [] }] })).libro.active,
   3, 'I43 y sin active tambien');

/* Lo importado tiene que poder pasar por el motor sin errores. */
const impCalc = A.calc(IMP.libro.sheets[0].movs, IMP.libro.sheets[0].params);
ig(impCalc.errores, [], 'I44 el libro importado no deja errores en el motor');
eq(impCalc.saldo, 440, 'I45 540 comprados menos 100 vendidos');

/* esFecha, que es de donde sale media revision. */
t(A.esFecha('2026-12-21'), 'I46 una fecha ISO');
t(!A.esFecha('21/12/2026'), 'I47 con barras no');
t(!A.esFecha(46371), 'I48 un serial de Excel no es fecha ISO');
t(!A.esFecha(null), 'I49 null no');
t(!A.esFecha('2026-12-21T00:00:00'), 'I50 ni con hora pegada');

/* ---- la mezcla de un movimiento, venga como venga --------------------- */
/* `tarifaLote` trabaja con PORCENTAJES. Un movimiento que solo trae unidades
   daba tarifa CERO, sin error y sin aviso, y de esa tarifa sale el precio de
   venta. La pantalla guarda las dos formas, pero el importador de respaldos
   acepta lo que venga en el archivo, asi que el motor no puede depender de
   que el porcentaje este. */
ig(A.mezcla({ cant: 100, b: 50, r: 30, d: 20 }), { b: 50, r: 30, d: 20 },
   'Z01 si trae porcentajes, manda el porcentaje');
ig(A.mezcla({ cant: 200, ub: 100, ur: 60, ud: 40 }), { b: 50, r: 30, d: 20 },
   'Z02 si solo trae unidades, se derivan');
ig(A.mezcla({ cant: 100, b: 50, r: 30, d: 20, ub: 1, ur: 1, ud: 1 }), { b: 50, r: 30, d: 20 },
   'Z03 con las dos, manda el porcentaje y no se mezclan');
ig(A.mezcla({ cant: 0, ub: 10, ur: 0, ud: 0 }), { b: 0, r: 0, d: 0 },
   'Z04 cantidad cero no divide por cero');
ig(A.mezcla(null), { b: 0, r: 0, d: 0 }, 'Z05 null no revienta');
ig(A.mezcla({ cant: 100 }), { b: 0, r: 0, d: 0 }, 'Z06 sin nada, cero');
/* Un movimiento con solo b=0 declarado NO es lo mismo que uno sin mezcla: el
   cero puede ser de verdad (un lote sin ninguno bueno). */
ig(A.mezcla({ cant: 100, b: 0, r: 100, d: 0, ub: 99 }), { b: 0, r: 100, d: 0 },
   'Z07 un cero declarado se respeta y no cae a las unidades');

/* Y de punta a punta: la tarifa de un lote que solo trae unidades. */
const HOJA_U = { id: 1, nombre: 'Solo unidades', params: { pB: 1000, pR: 2000, pD: 4000, pC: 1000, pI: 19 },
  movs: [{ id: 1, tipo: 'compra', fecha: '2026-01-01', ref: 'U1', cant: 100, ub: 50, ur: 30, ud: 20 }] };
// (50*1000 + 30*2000 + 20*4000) / 100 = (50.000 + 60.000 + 80.000)/100 = 1.900
eq(Math.round(A.calc(HOJA_U.movs, HOJA_U.params).tVig), 1900,
   'Z08 un lote con solo unidades tiene su tarifa, no cero');
eq(Math.round(A.reporteHoja(HOJA_U).lotes[0].tLote), 1900, 'Z09 y el reporte la muestra');

/* El importador deja el movimiento COMPLETO: si el respaldo trae una sola
   forma, se guardan las dos, para que nada rio abajo dependa de cual venia. */
const IMP_U = A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: {},
  movs: [{ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: 100, ub: 50, ur: 30, ud: 20 }] }], active: 1 }));
t(IMP_U.ok, 'Z10 un respaldo con solo unidades se importa');
const mU = IMP_U.libro.sheets[0].movs[0];
ig([mU.b, mU.r, mU.d], [50, 30, 20], 'Z11 y queda con sus porcentajes');
ig([mU.ub, mU.ur, mU.ud], [50, 30, 20], 'Z12 sin perder las unidades');
const IMP_P = A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: {},
  movs: [{ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: 200, b: 50, r: 30, d: 20 }] }], active: 1 }));
const mP = IMP_P.libro.sheets[0].movs[0];
ig([mP.ub, mP.ur, mP.ud], [100, 60, 40], 'Z13 y al reves: con solo porcentajes se reconstruyen las unidades');
ig([mP.b, mP.r, mP.d], [50, 30, 20], 'Z14 conservando el porcentaje original');

/* Una mezcla declarada ENTERA en cero no describe ningun lote: todo lote es de
   alguna calidad. Tomarla por buena deja la tarifa en cero teniendo las
   unidades al lado, que es el mismo cero silencioso de antes. */
ig(A.mezcla({ cant: 100, b: 0, r: 0, d: 0, ub: 50, ur: 30, ud: 20 }), { b: 50, r: 30, d: 20 },
   'Z15 una mezcla toda en cero cae a las unidades');
eq(Math.round(A.calc([{ id:1, tipo:'compra', fecha:'2026-01-01', cant:100, b:0, r:0, d:0,
                        ub:50, ur:30, ud:20 }], { pB:1000, pR:2000, pD:4000 }).tVig), 1900,
   'Z16 y la tarifa sale de verdad, no en cero');

/* El importador NO pisa las unidades que si venian. Cuando el respaldo trae las
   dos formas y no concuerdan, el dato guardado es el que hay: reescribirlo
   desde el porcentaje seria inventar un detalle que nadie anoto. */
const IMP_X = A.revisarLibro(JSON.stringify({ sheets: [{ id: 1, nombre: 'X', params: {},
  movs: [{ id: 1, tipo: 'compra', fecha: '2026-01-01', cant: 100,
           b: 50, r: 30, d: 20, ub: 99, ur: 0, ud: 1 }] }], active: 1 }));
const mX = IMP_X.libro.sheets[0].movs[0];
ig([mX.ub, mX.ur, mX.ud], [99, 0, 1], 'Z17 las unidades que venian se conservan tal cual');
ig([mX.b, mX.r, mX.d], [50, 30, 20], 'Z18 y el porcentaje tambien');

/* ---- el reporte de una hoja -------------------------------------------- */
/* LAS CIFRAS ESPERADAS NO SON MIAS: salen del reporte que emitio la calculadora
   original para esta misma hoja (Trendy, 21-12-2026). Es otro programa, escrito
   por otra persona, calculando lo mismo. Si las dos coinciden numero por numero
   es una comprobacion de verdad; si las esperadas las hubiera sacado de este
   mismo motor, la prueba solo diria que el motor hace lo que hace. */
const HOJA_PDF = {
  id: 1, nombre: 'Trendy',
  params: { pB: 990, pR: 2000, pD: 4400, pC: 1800, pI: 19, dPC: 30, dPV: 30 },
  movs: [
    { id:1, tipo:'compra', fecha:'2026-11-10', ref:'678502', cant:540, ub:175, ur:319, ud:46, fi:'2026-11-12' },
    { id:2, tipo:'compra', fecha:'2026-11-19', ref:'679007', cant:540, ub:130, ur:360, ud:50, fi:'2026-11-24' },
    { id:3, tipo:'compra', fecha:'2026-11-23', ref:'679131', cant:540, ub:132, ur:336, ud:72, fi:'2026-11-25' },
    { id:4, tipo:'compra', fecha:'2026-11-25', ref:'679279', cant:320, ub:93,  ur:182, ud:45, fi:'2026-11-27' },
    { id:5, tipo:'compra', fecha:'2026-12-02', ref:'679611', cant:320, ub:106, ur:187, ud:27, fi:'2026-12-07' },
    { id:6, tipo:'compra', fecha:'2026-12-07', ref:'713332', cant:200, ub:85,  ur:92,  ud:23, fi:'2026-12-09' },
    { id:7, tipo:'compra', fecha:'2026-12-07', ref:'713370', cant:600, ub:158, ur:385, ud:57, fi:'2026-12-09' },
    { id:8, tipo:'compra', fecha:'2026-12-11', ref:'713866', cant:280, ub:61,  ur:191, ud:28, fi:'2026-12-14' },
    { id:9, tipo:'compra', fecha:'2026-12-11', ref:'713861', cant:320, ub:87,  ur:207, ud:26, fi:'2026-12-14' }
  ], seq: 10
};
const REPT = A.reporteHoja(HOJA_PDF);
const esPeso = (x, y, n) => t(Math.round(x) === y, n + ' -> vino ' + Math.round(x) + ', esperado ' + y);
const esDec1 = (x, y, n) => t(Math.round(x * 10) / 10 === y, n + ' -> vino ' + (Math.round(x * 10) / 10));

eq(REPT.desde, '2026-11-10', 'R01 el periodo parte en la primera recepcion');
eq(REPT.hasta, '2026-12-14', 'R02 y termina en el ultimo evento');
/* Tarjeta "precio para la siguiente venta": $3.762 neto, $4.477 con IVA. */
esPeso(REPT.precio.tarifa, 1962, 'R03 tarifa ponderada');
esPeso(REPT.precio.neto, 3762, 'R04 precio neto de la siguiente venta');
eq(REPT.precio.conIva, 4477, 'R05 y con IVA');
eq(REPT.precio.compra, 1800, 'R06 el precio de compra sale de los parametros');
/* Tarjeta "saldo en stock": 3.660, mezcla 1.027/2.259/374, 28,1/61,7/10,2%. */
eq(REPT.stock.total, 3660, 'R07 saldo total');
eq(REPT.stock.insp, 3660, 'R08 saldo inspeccionado');
eq(REPT.stock.pend, 0, 'R09 nada por inspeccionar');
ig([REPT.stock.uB, REPT.stock.uR, REPT.stock.uD], [1027, 2259, 374], 'R10 la mezcla del saldo');
eq(REPT.stock.uB + REPT.stock.uR + REPT.stock.uD, REPT.stock.insp, 'R11 y suma exactamente el saldo');
esDec1(REPT.stock.pB, 28.1, 'R12 porcentaje de buenos');
esDec1(REPT.stock.pR, 61.7, 'R13 porcentaje por reparar');
esDec1(REPT.stock.pD, 10.2, 'R14 porcentaje de desarme');
eq(REPT.stock.valor, 13768330, 'R15 valor del saldo a precio de venta');
/* Tarjeta "acumulado del periodo". */
eq(REPT.periodo.compr, 3660, 'R16 pallets comprados');
eq(REPT.periodo.nC, 9, 'R17 en nueve lotes');
eq(REPT.periodo.totalCompra, 6588000, 'R18 total de compra neto');
eq(REPT.periodo.totalCompraIva, 7839720, 'R19 y con IVA');
eq(REPT.periodo.vend, 0, 'R20 nada vendido');
eq(REPT.periodo.nV, 0, 'R21 en cero entregas');
eq(REPT.periodo.fact, 0, 'R22 facturacion neta en cero');
eq(REPT.periodo.tarifaMedia, 0, 'R23 y sin tarifa media vendida');

/* Tabla "saldo de lotes recibidos": nueve lotes, en orden de recepcion. */
eq(REPT.lotes.length, 9, 'R24 nueve lotes');
eq(REPT.lotes[0].ref, '678502', 'R25 el primero es el mas antiguo');
eq(REPT.lotes[8].ref, '713861', 'R26 y el ultimo el mas nuevo');
const TARIFAS_PDF = [1877, 1979, 2073, 2044, 1868, 1847, 1962, 2020, 1920];
TARIFAS_PDF.forEach((v, i) => esPeso(REPT.lotes[i].tLote, v, 'R27.' + (i + 1) + ' tarifa del lote ' + REPT.lotes[i].ref));
ig([REPT.lotes[0].ub, REPT.lotes[0].ur, REPT.lotes[0].ud], [175, 319, 46], 'R28 unidades del primer lote');
esDec1(REPT.lotes[0].pb, 32.4, 'R29 y su porcentaje de buenos');
esDec1(REPT.lotes[5].pr, 46, 'R30 el 46% exacto del lote 713332');
t(REPT.lotes.every(l => l.insp), 'R31 los nueve estan inspeccionados');
eq(REPT.lotes[0].fi, '2026-11-12', 'R32 con su fecha de inspeccion');
eq(REPT.totLotes.nInsp, 9, 'R33 nueve lotes inspeccionados');
eq(REPT.totLotes.saldoInsp, 3660, 'R34 con 3.660 de saldo');
eq(REPT.totLotes.nPend, 0, 'R35 ninguno pendiente');
eq(REPT.totLotes.total, 3660, 'R36 y el total cuadra');

/* Tabla "detalle de transacciones": 18 filas. Cada columna corriente del
   reporte original, fila por fila. */
eq(REPT.movs.length, 18, 'R37 dieciocho eventos');
const FILAS_PDF = [
  //  n, tipo,   saldo insp, por insp, tarifa pond, precio neto, precio c/IVA
  [1,  'rec',      0,    540,    0, 1800, 2142],
  [2,  'insp',   540,      0, 1877, 3677, 4376],
  [3,  'rec',    540,    540, 1877, 3677, 4376],
  [4,  'rec',    540,  1080, 1877, 3677, 4376],
  [5,  'insp',  1080,   540, 1928, 3728, 4436],
  [6,  'rec',   1080,   860, 1928, 3728, 4436],
  [7,  'insp',  1620,   320, 1976, 3776, 4494],
  [8,  'insp',  1940,     0, 1988, 3788, 4507],
  [9,  'rec',   1940,   320, 1988, 3788, 4507],
  [10, 'rec',   1940,   520, 1988, 3788, 4507],
  [11, 'rec',   1940,  1120, 1988, 3788, 4507],
  [12, 'insp',  2260,   800, 1971, 3771, 4487],
  [13, 'insp',  2460,   600, 1961, 3761, 4475],
  [14, 'insp',  3060,     0, 1961, 3761, 4475],
  [15, 'rec',   3060,   280, 1961, 3761, 4475],
  [16, 'rec',   3060,   600, 1961, 3761, 4475],
  [17, 'insp',  3340,   320, 1966, 3766, 4481],
  [18, 'insp',  3660,     0, 1962, 3762, 4477]
];
FILAS_PDF.forEach(([n, k, sI, sP, tp, pn, pi]) => {
  const m = REPT.movs[n - 1];
  eq(m.n, n, 'R38.' + n + ' numero de fila');
  eq(m.k, k, 'R39.' + n + ' etapa');
  esPeso(m.sI, sI, 'R40.' + n + ' saldo inspeccionado');
  esPeso(m.sP, sP, 'R41.' + n + ' por inspeccionar');
  esPeso(m.tPond, tp, 'R42.' + n + ' tarifa ponderada');
  esPeso(m.precio, pn, 'R43.' + n + ' precio neto');
  eq(m.precioIva, pi, 'R44.' + n + ' precio con IVA');
});
/* El signo dice que le pasa al stock, y es lo que decide el +540 / 540 / −540
   de la columna Cantidad. */
eq(REPT.movs[0].signo, 1, 'R45 la recepcion suma al stock');
eq(REPT.movs[1].signo, 0, 'R46 la inspeccion no mueve el total, solo lo cambia de lado');
/* En la fila de recepcion el lote todavia no se revisa: poner la mezcla ahi
   diria que se supo al llegar. */
t(REPT.movs.filter(m => m.k === 'rec').every(m => m.ub === null && m.ur === null && m.ud === null),
  'R47 las filas de recepcion no muestran mezcla');
t(REPT.movs.filter(m => m.k === 'insp').every(m => m.ub !== null),
  'R48 las de inspeccion si');
t(REPT.movs.filter(m => m.k === 'rec').every(m => m.tLote == null),
  'R49 ni tarifa de lote, que recien se sabe al inspeccionar');
ig([REPT.movs[1].ub, REPT.movs[1].ur, REPT.movs[1].ud], [175, 319, 46], 'R50 la mezcla de la primera inspeccion');
eq(REPT.totMovs.entra, 3660, 'R51 total que entro');
eq(REPT.totMovs.sale, 0, 'R52 total que salio');
esPeso(REPT.totMovs.precio, 3762, 'R53 precio de la ultima fila es el del total');
eq(REPT.totMovs.fact, 0, 'R54 sin venta facturada');
ig(REPT.errores, [], 'R55 el reporte no arrastra errores');

/* Con una venta: la tarifa media vendida se pondera por pallets, no es el
   promedio simple de las tarifas de cada venta. */
const HOJA_V = { id: 2, nombre: 'Con ventas', params: { pB: 1000, pR: 2000, pD: 4000, pC: 1000, pI: 19 },
  movs: [
    { id:1, tipo:'compra', fecha:'2026-01-01', ref:'C1', cant:100, ub:100, ur:0, ud:0, fi:'2026-01-01' },
    { id:2, tipo:'venta',  fecha:'2026-01-02', ref:'V1', cant:10 },
    { id:3, tipo:'compra', fecha:'2026-01-03', ref:'C2', cant:90,  ub:0,  ur:0, ud:90, fi:'2026-01-03' },
    { id:4, tipo:'venta',  fecha:'2026-01-04', ref:'V2', cant:100 }
  ] };
const REPV = A.reporteHoja(HOJA_V);
/* V1 sale a 1.000 (todo bueno). Despues entran 90 de desarme a 4.000: el saldo
   queda 90 a 1.000 y 90 a 4.000 -> 2.500. V2 vende 100 a 2.500.
   Media ponderada = (10*1.000 + 100*2.500) / 110 = 260.000/110 = 2.363,64 */
eq(REPV.periodo.vend, 110, 'R56 pallets vendidos');
eq(REPV.periodo.nV, 2, 'R57 en dos entregas');
esPeso(REPV.periodo.tarifaMedia, 2364, 'R58 tarifa media ponderada por pallets');
t(Math.abs(REPV.periodo.tarifaMedia - (1000 + 2500) / 2) > 100,
  'R59 y NO es el promedio simple de las dos ventas');
eq(REPV.periodo.fact, 10 * 2000 + 100 * 3500, 'R60 la facturacion neta suma las dos ventas');
t(REPV.movs.filter(m => m.k === 'venta').every(m => m.ub === null),
  'R61 la venta no muestra mezcla: sale del saldo, no de un lote');
eq(REPV.movs.find(m => m.k === 'venta').signo, -1, 'R62 la venta resta del stock');

/* Una hoja vacia tiene que dar un reporte, no reventar: es lo que se imprime
   cuando recien se crea el cliente. */
const REPVAC = A.reporteHoja({ id: 9, nombre: 'Nueva', params: {}, movs: [] });
t(!!REPVAC, 'R63 una hoja sin movimientos igual da reporte');
eq(REPVAC.desde, '', 'R64 sin periodo');
eq(REPVAC.stock.total, 0, 'R65 sin stock');
eq(REPVAC.precio.neto, A.DEF.pC, 'R66 y el precio es solo el de compra');
ig(REPVAC.movs, [], 'R67 sin movimientos');
eq(A.reporteHoja(null), null, 'R68 lo que no es una hoja da null');
eq(A.reporteHoja({ nombre: 'x' }), null, 'R69 ni un objeto cualquiera');

/* La mezcla del saldo tiene que SUMAR el saldo. Despues de una venta las
   unidades por calidad quedan fraccionarias y redondear cada una por separado
   da una suma que no cuadra con el saldo impreso al lado. */
const H_FRAC = { id: 3, nombre: 'Fracciones', params: { pB: 1000, pR: 2000, pD: 4000, pC: 1000, pI: 19 },
  movs: [
    { id:1, tipo:'compra', fecha:'2026-01-01', ref:'C', cant:100, ub:33, ur:33, ud:34, fi:'2026-01-01' },
    { id:2, tipo:'venta',  fecha:'2026-01-02', ref:'V', cant:1 }
  ] };
const REPFRAC = A.reporteHoja(H_FRAC);
eq(REPFRAC.stock.insp, 99, 'R73 quedan 99 en stock');
eq(REPFRAC.stock.uB + REPFRAC.stock.uR + REPFRAC.stock.uD, 99, 'R74 y la mezcla suma exactamente 99');
t(REPFRAC.stock.uB + REPFRAC.stock.uR + REPFRAC.stock.uD !== 100, 'R75 no 100, que es lo que da redondear cada parte');
esDec1(REPFRAC.stock.pB + REPFRAC.stock.pR + REPFRAC.stock.pD, 100, 'R76 y los porcentajes suman 100');

/* Con lotes sin inspeccionar, los porcentajes de la mezcla van sobre el saldo
   INSPECCIONADO, que es de lo unico que se conoce la calidad. */
const H_PEND = { id: 4, nombre: 'Con pendientes', params: { pB: 1000, pR: 2000, pD: 4000, pC: 1000, pI: 19 },
  movs: [
    { id:1, tipo:'compra', fecha:'2026-01-01', ref:'A', cant:100, ub:50, ur:30, ud:20, fi:'2026-01-01' },
    { id:2, tipo:'compra', fecha:'2026-01-02', ref:'B', cant:900, pend:true }
  ] };
const REPPEND = A.reporteHoja(H_PEND);
eq(REPPEND.stock.total, 1000, 'R77 mil en stock');
eq(REPPEND.stock.insp, 100, 'R78 de los cuales cien inspeccionados');
eq(REPPEND.stock.pend, 900, 'R79 y novecientos por inspeccionar');
esDec1(REPPEND.stock.pB, 50, 'R80 el 50% es sobre lo inspeccionado, no sobre el stock total');
esDec1(REPPEND.stock.pB + REPPEND.stock.pR + REPPEND.stock.pD, 100, 'R81 y los tres suman 100');
eq(REPPEND.totLotes.nPend, 1, 'R82 un lote pendiente');
eq(REPPEND.lotes.find(l => l.ref === 'B').tLote, null, 'R83 que no tiene tarifa: no se ha mirado');

/* El saldo de cada lote es lo que QUEDA, no lo que llego: una venta descuenta
   FIFO y deja el lote mas antiguo a medio salir. */
const H_FIFO = { id: 5, nombre: 'FIFO', params: { pB: 1000, pR: 2000, pD: 4000, pC: 1000, pI: 19 },
  movs: [
    { id:1, tipo:'compra', fecha:'2026-01-01', ref:'L1', cant:100, ub:100, ur:0, ud:0, fi:'2026-01-01' },
    { id:2, tipo:'compra', fecha:'2026-01-02', ref:'L2', cant:100, ub:100, ur:0, ud:0, fi:'2026-01-02' },
    { id:3, tipo:'venta',  fecha:'2026-01-03', ref:'V',  cant:60 }
  ] };
const REPFIFO = A.reporteHoja(H_FIFO);
eq(REPFIFO.lotes[0].cant, 100, 'R84 el primer lote recibio 100');
eq(REPFIFO.lotes[0].rest, 40, 'R85 pero le quedan 40: la venta salio del mas antiguo');
eq(REPFIFO.lotes[1].rest, 100, 'R86 y el segundo sigue entero');
eq(REPFIFO.lotes[0].rest + REPFIFO.lotes[1].rest, REPFIFO.stock.insp, 'R87 los saldos de lote suman el stock');

/* porcentajes: el denominador en cero no puede dar NaN en un papel. */
ig(A.porcentajes([1, 1, 2], 4), [25, 25, 50], 'R70 reparte los porcentajes');
ig(A.porcentajes([1, 2], 0), [0, 0], 'R71 total cero da cero, no NaN');
ig(A.porcentajes(null, 10), [], 'R72 sin partes da lista vacia');

console.log('\n' + ok + ' ok · ' + mal + ' fallas');
process.exit(mal ? 1 : 0);
