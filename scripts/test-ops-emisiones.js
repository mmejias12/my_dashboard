#!/usr/bin/env node
// Prueba de data/ops-emisiones.js · nucleo puro, sin red ni DOM.
// El caso de referencia es el que detono el cambio: el folio 4167357 de
// CAMBIASO, 540 pallets, cerrado y confirmado en cero, que inflaba el
// solicitado del dia en Santiago.
'use strict';
const A = require('../data/ops-emisiones.js');

let ok = 0, mal = 0;
const t = (c, n) => { if (c) ok++; else { mal++; console.log('FALLA ' + n); } };
const ig = (a, b, n) => t(JSON.stringify(a) === JSON.stringify(b), n + ' -> vino ' + JSON.stringify(a));
const eq = (a, b, n) => t(a === b, n + ' -> vino ' + JSON.stringify(a));

/* ---- reconocer una emision ---------------------------------------------- */
t(A.esEmision('Emision'), 'E01 Emision');
t(A.esEmision('Emisión'), 'E02 con tilde, como lo manda el proveedor');
t(A.esEmision('  EMISION BLANCA  '), 'E03 con espacios y en mayusculas');
t(A.esEmision('Emision Retiro Cliente'), 'E04 por prefijo: sigue siendo emision');
t(!A.esEmision('Retiro'), 'E05 un retiro no es emision');
t(!A.esEmision('Trans Diferenciada'), 'E06 ni una transferencia');
// Con "contiene" en vez de prefijo, esta se colaria como emision.
t(!A.esEmision('Reemision pendiente'), 'E07 NO basta con que la palabra aparezca adentro');
t(!A.esEmision(''), 'E08 vacio no es emision');
t(!A.esEmision(null), 'E09 null tampoco');

/* ---- anulada ------------------------------------------------------------ */
t(A.esAnulada({ etapaOperacion: 'Anulado' }), 'N01 Anulado');
t(A.esAnulada({ etapaOperacion: 'Anulada por cliente' }), 'N02 Anulada, cualquier variante');
t(!A.esAnulada({ etapaOperacion: 'Cerrado' }), 'N03 Cerrado no es anulado');
t(!A.esAnulada(null), 'N04 tolera fila vacia');

/* ---- EL CASO: una emision bajada ---------------------------------------- */
const BAJADA = {
  nroPedido: '4167357', operacion: 'Emision', etapaOperacion: 'Cerrado',
  clienteOrigenStr: 'REDTEC S.A.', clienteDestinoStr: 'CAMBIASO HNOS S.A.C.',
  bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO', fechaRequerida: '2026-12-18',
  cantidadSolicitada: 540, cantidadDespachada: 540, cantidadConfirmada: 0
};
t(A.esBajada(BAJADA), 'B01 cerrada con confirmada en cero: esta bajada');
t(A.esBajada(Object.assign({}, BAJADA, { etapaOperacion: 'Cerrada' })), 'B02 tambien en femenino');
t(A.esBajada(Object.assign({}, BAJADA, { etapaOperacion: 'CERRADO' })), 'B03 y en mayusculas');
// LA CONDICION QUE IMPORTA: una emision de hoy todavia sin confirmar SI es
// demanda real. Si bastara la confirmada en cero, a primera hora el tablero
// mostraria el dia casi vacio.
t(!A.esBajada(Object.assign({}, BAJADA, { etapaOperacion: 'Pendiente de Confirmación' })),
  'B04 PENDIENTE sin confirmar NO esta bajada: es demanda del dia');
t(!A.esBajada(Object.assign({}, BAJADA, { etapaOperacion: 'Por Confirmar' })), 'B05 ni por confirmar');
t(!A.esBajada(Object.assign({}, BAJADA, { cantidadConfirmada: 540 })), 'B06 cerrada y confirmada no esta bajada');
t(!A.esBajada(Object.assign({}, BAJADA, { cantidadConfirmada: 1 })), 'B07 ni con un solo pallet confirmado');
t(!A.esBajada(Object.assign({}, BAJADA, { cantidadSolicitada: 0 })),
  'B08 una cerrada que no pedia nada no es una baja: no le quita pallets a nadie');
t(!A.esBajada(null), 'B09 tolera fila vacia');
t(!A.esBajada({ etapaOperacion: 'Cerrado' }), 'B10 sin cantidades tampoco');

/* ---- ciudad de la bodega ------------------------------------------------ */
eq(A.ciudadDeBodega('STGO01 BODEGA SANTIAGO'), 'Stgo', 'C01 Santiago');
eq(A.ciudadDeBodega('BODEGA STGO'), 'Stgo', 'C02 por la sigla tambien');
eq(A.ciudadDeBodega('TALCA PLANTA'), 'Talca', 'C03 Talca');
eq(A.ciudadDeBodega('talca planta'), 'Talca', 'C04 sin importar la caja');
eq(A.ciudadDeBodega(''), 'Otra', 'C05 sin bodega');
eq(A.ciudadDeBodega(null), 'Otra', 'C06 null');
// Una bodega nueva no se esconde en una bolsa: sale con su nombre, para que se
// pueda auditar de donde salio el numero.
eq(A.ciudadDeBodega('RANCAGUA CD'), 'RANCAGUA CD', 'C07 una bodega nueva conserva su nombre');

/* ---- EL CUADRO, con el caso de referencia ------------------------------- */
// Santiago: 3.204 solicitados en el dia, de los cuales 540 son la emision
// bajada. Vigente: 2.664. Talca: 1.112, sin bajas.
const FILAS = [
  { operacion: 'Emision', etapaOperacion: 'Pendiente de Confirmación', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-18', cantidadSolicitada: 1664, cantidadDespachada: 1200, cantidadConfirmada: 0 },
  { operacion: 'Emision', etapaOperacion: 'Confirmado', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-18', cantidadSolicitada: 1000, cantidadDespachada: 1000, cantidadConfirmada: 1000 },
  BAJADA,
  { operacion: 'Emision', etapaOperacion: 'Confirmado', bodegaOrigenStr: 'TALCA PLANTA',
    fechaRequerida: '2026-12-18', cantidadSolicitada: 1112, cantidadDespachada: 900, cantidadConfirmada: 900 },
  // Ruido que no debe entrar en ninguna cifra:
  { operacion: 'Emision', etapaOperacion: 'Anulado', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-18', cantidadSolicitada: 300, cantidadDespachada: 0, cantidadConfirmada: 0 },
  { operacion: 'Retiro', etapaOperacion: 'Confirmado', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-18', cantidadSolicitada: 800, cantidadDespachada: 800, cantidadConfirmada: 800 },
];
const R = A.resumenCiudades(FILAS);
ig(R.ciudades.map(c => c.ciudad), ['Stgo', 'Talca'], 'R01 las ciudades en orden estable');
// El orden no puede depender de cual aparecio primero en los datos: dos
// consultas del mismo dia tienen que pintar el cuadro igual.
ig(A.resumenCiudades(FILAS.slice().reverse()).ciudades.map(c => c.ciudad), ['Stgo', 'Talca'],
   'R01b el mismo orden aunque Talca venga primero en los datos');
ig(A.resumenCiudades([
     { operacion: 'Emision', bodegaOrigenStr: 'TALCA PLANTA', cantidadSolicitada: 1 },
     { operacion: 'Emision', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO', cantidadSolicitada: 1 },
   ]).ciudades.map(c => c.ciudad), ['Stgo', 'Talca'], 'R01c ordenadas, no en orden de llegada');
eq(R.ciudades[0].sol, 2664, 'R02 SANTIAGO VIGENTE: 3.204 menos los 540 que se bajaron');
eq(R.ciudades[0].desp, 2200, 'R03 y lo registrado tambien deja fuera la bajada');
eq(R.ciudades[0].bajado, 540, 'R04 los 540 quedan contados aparte');
eq(R.ciudades[0].nBajadas, 1, 'R05 en una emision');
eq(R.ciudades[1].sol, 1112, 'R06 Talca no cambia: no tiene bajas');
eq(R.ciudades[1].bajado, 0, 'R07 y lo dice');
eq(R.total.sol, 3776, 'R08 el total del dia es 3.776, no 4.316');
eq(R.total.bajado, 540, 'R09 con 540 bajados');
eq(R.total.nBajadas, 1, 'R10 en una emision');
// Si la bajada se descontara solo de lo solicitado, el cuadro mostraria mas
// despachado que pedido y nadie podria explicarlo.
t(R.ciudades[0].desp <= R.ciudades[0].sol, 'R11 lo registrado nunca supera a lo solicitado');

/* ---- el detalle del aviso ----------------------------------------------- */
eq(R.bajadas.length, 1, 'R12 el aviso sabe cuales fueron');
eq(R.bajadas[0].nroPedido, '4167357', 'R13 con su folio');
eq(R.bajadas[0].cliente, 'CAMBIASO HNOS S.A.C.', 'R14 y su cliente');
eq(R.bajadas[0].solicitada, 540, 'R15 y cuanto pedia');
// La mas grande primero: es la que explica la diferencia.
const R2 = A.resumenCiudades([
  Object.assign({}, BAJADA, { nroPedido: 'A', cantidadSolicitada: 100 }),
  Object.assign({}, BAJADA, { nroPedido: 'B', cantidadSolicitada: 700 }),
]);
ig(R2.bajadas.map(b => b.nroPedido), ['B', 'A'], 'R16 la baja mas grande primero');
eq(R2.total.nBajadas, 2, 'R17 cuenta las dos');

/* ---- la frase del aviso ------------------------------------------------- */
eq(A.textoBajadas(R), 'se bajaron 540 pallets en 1 emision cerrada sin confirmar', 'R18 en singular');
eq(A.textoBajadas(R2), 'se bajaron 800 pallets en 2 emisiones cerradas sin confirmar', 'R19 en plural');
eq(A.textoBajadas(A.resumenCiudades([])), '', 'R20 SIN BAJAS NO HAY AVISO: no se muestra una linea vacia');
eq(A.textoBajadas(null), '', 'R21 tolera entrada vacia');

/* ---- entradas degeneradas ----------------------------------------------- */
ig(A.resumenCiudades([]).ciudades, [], 'R22 sin filas no hay ciudades');
ig(A.resumenCiudades(null).total, { sol: 0, desp: 0, bajado: 0, nBajadas: 0 }, 'R23 tolera null');
ig(A.resumenCiudades([null, undefined]).ciudades, [], 'R24 tolera huecos');

/* ---- la lista de dias del pop-up ---------------------------------------- */
ig(A.listaDias('2026-12-19', '2026-12-21'), ['2026-12-19', '2026-12-20', '2026-12-21'], 'D01 tres dias');
eq(A.listaDias('2026-12-19', '2026-12-25').length, 7, 'D02 una semana son siete');
ig(A.listaDias('2026-12-30', '2027-01-02'),
   ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'], 'D03 cruza el año');
ig(A.listaDias('2024-02-28', '2024-03-01'),
   ['2024-02-28', '2024-02-29', '2024-03-01'], 'D04 respeta el año bisiesto');
ig(A.listaDias('2026-12-19', '2026-12-19'), ['2026-12-19'], 'D05 un solo dia');
ig(A.listaDias('2026-12-25', '2026-12-19'), [], 'D06 rango al reves: vacio');
ig(A.listaDias('ayer', '2026-12-19'), [], 'D07 fecha de inicio invalida: vacio');
// Sin validar la fecha de termino, el bucle corre hasta el tope y devuelve un
// mes de dias inventados que despues se consultan contra el proveedor.
ig(A.listaDias('2026-12-19', 'basura'), [], 'D09 fecha de termino invalida: vacio, no 31 dias');
ig(A.listaDias('2026-12-19', ''), [], 'D10 termino vacio tampoco');
ig(A.listaDias('2026-12-19', '19-12-2026'), [], 'D11 ni con el formato dado vuelta');
// Un clic no puede convertirse en una carga historica contra el proveedor.
eq(A.listaDias('2026-01-01', '2026-12-31').length, A.DIAS_TOPE, 'D08 HAY TOPE de dias por consulta');

/* ---- la agenda de los proximos dias ------------------------------------- */
const AGENDA = [
  { operacion: 'Emision', etapaOperacion: 'Solicitud', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-19', cantidadSolicitada: 400 },
  { operacion: 'Emision', etapaOperacion: 'Solicitud', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-19T08:30:00', cantidadSolicitada: 100 },
  { operacion: 'Emision', etapaOperacion: 'Solicitud', bodegaOrigenStr: 'TALCA PLANTA',
    fechaRequerida: '2026-12-19', cantidadSolicitada: 250 },
  { operacion: 'Emision', etapaOperacion: 'Solicitud', bodegaOrigenStr: 'TALCA PLANTA',
    fechaRequerida: '2026-12-21', cantidadSolicitada: 300 },
  // No deben entrar:
  { operacion: 'Emision', etapaOperacion: 'Anulado', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-20', cantidadSolicitada: 999 },
  { operacion: 'Emision', etapaOperacion: 'Cerrado', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-20', cantidadSolicitada: 777, cantidadConfirmada: 0 },
  { operacion: 'Retiro', etapaOperacion: 'Solicitud', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-20', cantidadSolicitada: 500 },
  { operacion: 'Emision', etapaOperacion: 'Solicitud', bodegaOrigenStr: 'STGO01 BODEGA SANTIAGO',
    fechaRequerida: '2026-12-26', cantidadSolicitada: 600 },
];
const G = A.agendaEmisiones(AGENDA, '2026-12-19', '2026-12-21');
eq(G.dias.length, 3, 'A01 un renglon por dia del rango');
ig(G.ciudades, ['Stgo', 'Talca'], 'A02 las ciudades que aparecen');
eq(G.dias[0].porCiudad.Stgo, 500, 'A03 suma las dos emisiones de Santiago del 19');
eq(G.dias[0].porCiudad.Talca, 250, 'A04 y la de Talca');
eq(G.dias[0].total, 750, 'A05 el total del dia');
// UN DIA SIN EMISIONES SE MUESTRA IGUAL: que no haya nada programado es
// informacion, y una fila que falta se lee como un error de carga.
eq(G.dias[1].fecha, '2026-12-20', 'A06 el dia sin emisiones tambien aparece');
eq(G.dias[1].total, 0, 'A07 en cero');
eq(G.dias[2].porCiudad.Talca, 300, 'A08 el tercer dia');
eq(G.dias[2].porCiudad.Stgo, 0, 'A09 con cero en la ciudad que no tiene');
eq(G.total, 1050, 'A10 el total de la ventana deja fuera anuladas, bajadas y retiros');
ig(G.porCiudad, { Stgo: 500, Talca: 550 }, 'A11 el acumulado por ciudad');
// La fecha requerida puede venir con hora pegada.
t(G.dias[0].porCiudad.Stgo === 500, 'A12 una fecha con hora se agrupa en su dia');
// Fuera de la ventana no entra, aunque este en los datos.
eq(A.agendaEmisiones(AGENDA, '2026-12-19', '2026-12-21').total, 1050, 'A13 el 26 queda fuera');
eq(A.agendaEmisiones(AGENDA, '2026-12-26', '2026-12-26').total, 600, 'A14 y entra si se pide su dia');
ig(A.agendaEmisiones(AGENDA, '2026-12-25', '2026-12-19').dias, [], 'A15 rango al reves: sin dias');
ig(A.agendaEmisiones(null, '2026-12-19', '2026-12-20').dias.map(d => d.total), [0, 0], 'A16 tolera entrada vacia');

console.log('\n' + ok + ' ok · ' + mal + ' fallas');
process.exit(mal ? 1 : 0);
