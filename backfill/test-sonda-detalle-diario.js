#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  backfill/test-sonda-detalle-diario.js
 *
 *  Pruebas de la sonda de detalle diario. No toca el storage: todo el dato es
 *  sintetico. Se corre con  node backfill/test-sonda-detalle-diario.js
 * ------------------------------------------------------------------------- */

'use strict';

const s = require('./sonda-detalle-diario.js');

let ok = 0, malas = 0;
function comp(cond, titulo) {
  if (cond) { ok++; return; }
  malas++;
  console.log('  FALLA: ' + titulo);
}
function igual(a, b, titulo) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x === y) { ok++; return; }
  malas++;
  console.log('  FALLA: ' + titulo + '\n         esperaba ' + y + '\n         llego    ' + x);
}

/* ------------------------------------------------------- dato sintetico -- */

function op(o) {
  return Object.assign({
    nroPedido: '1', operacion: 'Transferencia', etapaOperacion: 'Confirmada',
    clienteOrigenStr: 'ACME SPA', clienteDestinoStr: 'CD RETAIL',
    fechaRequerida: '2026-11-03', fechaDespacho: '2026-11-03', fechaConfirmacion: '2026-11-05',
    cantidadSolicitada: 120, cantidadDespachada: 110, cantidadConfirmada: 100, cantidadPendiente: 0
  }, o);
}
function car(o) {
  return Object.assign({
    periodoDesde: '2026-11-02', periodoHasta: '2026-11-08',
    cardCode: 'C1', cardName: 'ACME SPA', itemCode: 'SERV-TRANSFERENCIAS',
    cantidad: 100, precioCLP: 1000, netoCLP: 100000, anulado: false
  }, o);
}

/* ------------------------------------------------------------- utiles ---- */

console.log('\nUTILES');
igual(s.fecha10('2026-11-03T00:00:00Z'), '2026-11-03', 'fecha10 recorta el timestamp');
igual(s.fecha10('03-11-2026'), '', 'fecha10 rechaza un formato que no es ISO');
igual(s.fecha10(null), '', 'fecha10 con null');
igual(s.entero('12'), 12, 'entero convierte texto');
igual(s.entero('x'), 0, 'entero cae a 0 con basura');
igual(s.entero(null), 0, 'entero con null');
igual(s.sumarDias('2026-11-30', 1), '2026-12-01', 'sumarDias cruza el mes');
igual(s.sumarDias('2026-01-01', -1), '2025-12-31', 'sumarDias cruza el anio hacia atras');
igual(s.sumarDias('2024-02-28', 1), '2024-02-29', 'sumarDias respeta el anio bisiesto');
// EL CAMBIO DE HORA DE CHILE es el unico lugar donde sumar dias en hora LOCAL
// da distinto que en UTC: el 8-abr-2024 cae justo despues de que los relojes
// se atrasan, y restar un dia con setDate se pasa al 6. Estas dos solo
// distinguen corriendo con TZ=America/Santiago, que es como corre la tanda de
// mutaciones y como corre la maquina de REDTEC.
igual(s.sumarDias('2024-04-08', -1), '2024-04-07', 'sumarDias no se corre en el cambio de hora');
igual(s.sumarDias('2024-04-08', -45), '2024-02-23', 'ni el margen de 45 dias hacia atras');
igual(s.mesesEntre('2026-11', '2026-11'), ['2026-11'], 'mesesEntre con un solo mes');
igual(s.mesesEntre('2026-11', '2027-01'), ['2026-11', '2026-12', '2027-01'], 'mesesEntre cruza el anio');
igual(s.mesesEntre('2026-11', '2026-09'), [], 'mesesEntre al reves da vacio');
igual(s.rangoDias('2026-11-01', '2026-11-03'), ['2026-11-01', '2026-11-02', '2026-11-03'], 'rangoDias inclusivo');
igual(s.rangoDias('2026-11-03', '2026-11-01'), [], 'rangoDias al reves da vacio');
igual(s.prefijoCartola(), 'cartola-sap/', 'prefijoCartola por defecto');
process.env.OS_CARTOLA_SAP_PREFIJO = 'otro';
igual(s.prefijoCartola(), 'otro/', 'prefijoCartola agrega la barra que falta');
delete process.env.OS_CARTOLA_SAP_PREFIJO;

console.log('\nNO EXISTE SE RECONOCE POR CODIGO, NO POR TEXTO');
comp(s.esNoExiste({ statusCode: 404 }), 'un 404 es no existe');
comp(s.esNoExiste({ code: 'BlobNotFound' }), 'code BlobNotFound es no existe');
comp(s.esNoExiste({ details: { errorCode: 'ContainerNotFound' } }), 'errorCode en details');
comp(s.esNoExiste({ response: { status: 404 } }), '404 en response.status');
comp(!s.esNoExiste({ message: 'The specified blob does not exist.' }), 'el TEXTO solo no alcanza');
comp(!s.esNoExiste({ statusCode: 403, code: 'AuthenticationFailed' }), 'credenciales malas NO son un dia vacio');
comp(!s.esNoExiste(null), 'esNoExiste con null');

/* ----------------------------------------------------------- dedupe ------ */

console.log('\nDEDUPE POR NROPEDIDO');
let r = s.dedupPorPedido([op({ nroPedido: 'A' }), op({ nroPedido: 'A' }), op({ nroPedido: 'B' })]);
igual(r.filas.length, 2, 'un documento repetido en dos blobs se cuenta una vez');
igual(r.sinFolio, 0, 'sin filas sin folio');
r = s.dedupPorPedido([op({ nroPedido: '' }), op({ nroPedido: null }), op({ nroPedido: 'A' })]);
igual(r.filas.length, 3, 'las filas sin folio NO se descartan');
igual(r.sinFolio, 2, 'y se cuentan para avisar');

/* ----------------------------------------------------------- indexar ----- */

console.log('\nINDICE POR LAS DOS PUNTAS');
let idx = s.indexar([op({})]);
comp((idx['ACME|clienteOrigenStr'] || []).length === 1, 'la fila entra por el cliente de origen');
comp((idx['CD RETAIL|clienteDestinoStr'] || []).length === 1, 'y tambien por el de destino');
igual(s.llaveNombre('ACME SPA'), 'ACME', 'la llave saca la forma societaria');
igual(s.llaveNombre('ACME S.A.'), 'ACME', 'la llave normaliza puntos');
igual(s.llaveNombre(''), '', 'llave de un nombre vacio');

/* ---------------------------------------------------------- enPeriodo ---- */

console.log('\nEL PERIODO ES INCLUSIVO EN LOS DOS BORDES');
comp(s.enPeriodo(op({ fechaRequerida: '2026-11-02' }), '2026-11-02', '2026-11-08', 'fechaRequerida'), 'el primer dia entra');
comp(s.enPeriodo(op({ fechaRequerida: '2026-11-08' }), '2026-11-02', '2026-11-08', 'fechaRequerida'), 'el ultimo dia entra');
comp(!s.enPeriodo(op({ fechaRequerida: '2026-11-09' }), '2026-11-02', '2026-11-08', 'fechaRequerida'), 'el dia siguiente no entra');
comp(!s.enPeriodo(op({ fechaRequerida: '2026-11-01' }), '2026-11-02', '2026-11-08', 'fechaRequerida'), 'el dia anterior no entra');
comp(!s.enPeriodo(op({ fechaRequerida: '' }), '2026-11-02', '2026-11-08', 'fechaRequerida'), 'sin fecha no entra');
comp(s.enPeriodo(op({ fechaRequerida: '', fechaDespacho: '', fechaConfirmacion: '2026-11-05' }),
     '2026-11-02', '2026-11-08', null), 'sin campo, basta que UNA fecha caiga');
comp(!s.enPeriodo(op({ fechaRequerida: '2026-10-01', fechaDespacho: '2026-10-01', fechaConfirmacion: '2026-10-02' }),
     '2026-11-02', '2026-11-08', null), 'sin campo, si ninguna cae no entra');

/* --------------------------------------------------------- descubrir ----- */

console.log('\nFASE A · EL MAPA SE DESCUBRE DEL DATO');
idx = s.indexar([op({ nroPedido: 'A' })]);
let d = s.descubrir([car({})], idx);
igual(d.mapa['SERV-TRANSFERENCIAS'].concepto, 'transferencias', 'SERV-TRANSFERENCIAS cae en transferencias');
igual(d.mapa['SERV-TRANSFERENCIAS'].lado, 'clienteOrigenStr', 'y el cliente es el de origen');
igual(d.mapa['SERV-TRANSFERENCIAS'].campoCant, 'cantidadConfirmada', 'y descubre con que cantidad cuadra');
igual(d.mapa['SERV-TRANSFERENCIAS'].campoFecha, 'fechaRequerida', 'y con que fecha');

// Emision: el cliente esta en el DESTINO (el origen es la planta de REDTEC).
idx = s.indexar([op({ nroPedido: 'E', operacion: 'Emision',
                      clienteOrigenStr: 'REDTEC PLANTA', clienteDestinoStr: 'ACME SPA' })]);
d = s.descubrir([car({ itemCode: 'SERV-EMISIONES' })], idx);
igual(d.mapa['SERV-EMISIONES'].concepto, 'emisiones', 'SERV-EMISIONES cae en emisiones');
igual(d.mapa['SERV-EMISIONES'].lado, 'clienteDestinoStr', 'y el cliente es el de DESTINO');

// GANA EL QUE REPRODUCE LA CANTIDAD FACTURADA, no el que mueve mas pallets.
// Este es el caso que mato la primera version: el retiro mueve 10 y la
// transferencia 900, pero la OV cobro 10, asi que el concepto es retiros.
idx = s.indexar([
  op({ nroPedido: '1', operacion: 'Retiro', cantidadConfirmada: 10 }),
  op({ nroPedido: '2', operacion: 'Transferencia', cantidadConfirmada: 900 })
]);
d = s.descubrir([car({ itemCode: 'SERV-X', cantidad: 10 })], idx);
igual(d.mapa['SERV-X'].concepto, 'retiros', 'gana el concepto que reproduce lo facturado');
igual(d.mapa['SERV-X'].exactas, 1, 'y se informa cuantas filas dio exactas');
comp(d.mapa['SERV-X'].alternativas.length >= 1, 'las alternativas quedan a la vista');

// El mismo monton de movimientos, pero la OV cobro 900: ahora es transferencia.
d = s.descubrir([car({ itemCode: 'SERV-X', cantidad: 900 })], idx);
igual(d.mapa['SERV-X'].concepto, 'transferencias', 'con otra cantidad facturada gana el otro concepto');

// EL CASO QUE ROMPIO LA PRIMERA VERSION: emisiones conviviendo con una
// transferencia mas grande del mismo cliente y la misma semana.
idx = s.indexar([
  op({ nroPedido: 'T', operacion: 'Transferencia', clienteOrigenStr: 'ACME SPA',
       clienteDestinoStr: 'CD WM', cantidadConfirmada: 300 }),
  op({ nroPedido: 'E', operacion: 'Emision', clienteOrigenStr: 'REDTEC PLANTA',
       clienteDestinoStr: 'ACME SPA', cantidadConfirmada: 150 })
]);
d = s.descubrir([car({ itemCode: 'SERV-EMISIONES', cantidad: 150 }),
                 car({ itemCode: 'SERV-TRANSFERENCIAS', cantidad: 300 })], idx);
igual(d.mapa['SERV-EMISIONES'].concepto, 'emisiones', 'SERV-EMISIONES no se lo lleva la transferencia mas grande');
igual(d.mapa['SERV-EMISIONES'].lado, 'clienteDestinoStr', 'y el lado es el destino');
igual(d.mapa['SERV-TRANSFERENCIAS'].concepto, 'transferencias', 'y la transferencia sigue siendo transferencia');
igual(d.mapa['SERV-TRANSFERENCIAS'].lado, 'clienteOrigenStr', 'con el cliente en el origen');

d = s.descubrir([car({ itemCode: 'SERV-DIAS-PALLET' })], s.indexar([op({})]));
igual(Object.keys(d.mapa), [], 'los ItemCode sin movimiento no entran al mapa');

d = s.descubrir([car({ cardName: 'NO EXISTE SPA' })], s.indexar([op({})]));
igual(d.mapa['SERV-TRANSFERENCIAS'], null, 'un cliente sin movimiento deja el mapa en null');

console.log('\nFASE A · LAS PIEZAS DE LA BUSQUEDA');
// puntuar: 'exactas' cuenta SOLO los cuadres exactos; 'conDato' cuenta solo
// las filas que encontraron algun movimiento. Mezclarlos haria que una
// combinacion que no cuadra nunca se vea igual de buena que una que si.
idx = s.indexar([op({ nroPedido: 'A', cantidadConfirmada: 100 })]);
let pt = s.puntuar([car({ cantidad: 100 })], idx, 'transferencias', 'clienteOrigenStr',
                   'cantidadConfirmada', 'fechaRequerida');
igual([pt.exactas, pt.conDato], [1, 1], 'puntuar: una fila que cuadra');
pt = s.puntuar([car({ cantidad: 250 })], idx, 'transferencias', 'clienteOrigenStr',
               'cantidadConfirmada', 'fechaRequerida');
igual([pt.exactas, pt.conDato], [0, 1], 'puntuar: encontrada pero no exacta');
comp(Math.abs(pt.error - 0.6) < 1e-9, 'puntuar: el error relativo es 150/250');
pt = s.puntuar([car({ periodoDesde: '2026-12-01', periodoHasta: '2026-12-07' })], idx,
               'transferencias', 'clienteOrigenStr', 'cantidadConfirmada', 'fechaRequerida');
igual([pt.exactas, pt.conDato], [0, 0], 'puntuar: una fila SIN movimiento no entra en conDato');
comp(pt.error === Infinity, 'y sin dato el error no es 0, que se veria como perfecto');

// candidatos: solo los pares que aparecen DENTRO del periodo.
igual(s.candidatos([car({})], idx), ['transferencias|clienteOrigenStr'], 'candidatos del periodo');
igual(s.candidatos([car({ periodoDesde: '2026-12-01', periodoHasta: '2026-12-07' })], idx), [],
      'un movimiento fuera del periodo no es candidato');

// Las alternativas no repiten el mismo par concepto/lado.
idx = s.indexar([
  op({ nroPedido: 'T', operacion: 'Transferencia', cantidadConfirmada: 300 }),
  op({ nroPedido: 'E', operacion: 'Emision', clienteOrigenStr: 'REDTEC PLANTA',
       clienteDestinoStr: 'ACME SPA', cantidadConfirmada: 150 })
]);
d = s.descubrir([car({ itemCode: 'SERV-EMISIONES', cantidad: 150 })], idx);
const pares = d.mapa['SERV-EMISIONES'].alternativas.map(a => a.concepto + '|' + a.lado);
igual(pares.length, new Set(pares).size, 'las alternativas no repiten el mismo par');

/* --------------------------------------------------------- clasificar ---- */

console.log('\nFASE B · CLASIFICACION');
idx = s.indexar([op({ nroPedido: 'A' })]);
const mapa = { 'SERV-TRANSFERENCIAS': { concepto: 'transferencias', lado: 'clienteOrigenStr' } };

igual(s.clasificar(car({}), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0.01).clase,
      'cuadra', 'misma cantidad = cuadra');
igual(s.clasificar(car({ cantidad: 101 }), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0.01).clase,
      'cerca', 'un 1% de diferencia cae en cerca');
igual(s.clasificar(car({ cantidad: 200 }), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0.01).clase,
      'difiere', 'el doble es difiere');
// EL BORDE EXACTO: 101 movidos contra 100 facturados da 1/100 = la tolerancia
// clavada. Es el unico caso donde <= y < se comportan distinto.
const idxBorde = s.indexar([op({ nroPedido: 'A', cantidadConfirmada: 101 })]);
igual(s.clasificar(car({ cantidad: 100 }), idxBorde, mapa, 'cantidadConfirmada', 'fechaRequerida', 0.01).clase,
      'cerca', 'la tolerancia es inclusiva en su borde exacto');
igual(s.clasificar(car({ cantidad: 101 }), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'difiere', 'con tolerancia 0 no hay cerca');
igual(s.clasificar(car({ itemCode: 'SERV-DIAS-PALLET' }), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'sin-movimiento', 'arriendo dias pallet no se mide');
igual(s.clasificar(car({ itemCode: 'SERV-OTRO' }), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'sin-concepto', 'un ItemCode fuera del mapa');
igual(s.clasificar(car({ cardName: 'NADIE SPA' }), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'sin-cliente', 'cliente sin empate');
igual(s.clasificar(car({ periodoDesde: '2026-12-01', periodoHasta: '2026-12-07' }),
      idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'sin-fecha', 'el cliente tiene movimiento pero fuera del periodo');

// La cantidad elegida IMPORTA: con pendiente la misma fila no cuadra.
igual(s.clasificar(car({}), idx, mapa, 'cantidadPendiente', 'fechaRequerida', 0).clase,
      'difiere', 'con cantidadPendiente (0) la fila deja de cuadrar');
// La fecha elegida IMPORTA: confirmacion cae fuera de esta semana.
igual(s.clasificar(car({ periodoDesde: '2026-11-02', periodoHasta: '2026-11-04' }),
      idx, mapa, 'cantidadConfirmada', 'fechaConfirmacion', 0).clase,
      'sin-fecha', 'cortando por confirmacion la fila sale del periodo');

// EL LADO DESCUBIERTO MANDA: en emisiones el cliente esta en el destino, y
// mirar el origen daria la planta de REDTEC en todas las filas.
const idxEmi = s.indexar([op({ nroPedido: 'E', operacion: 'Emision',
                               clienteOrigenStr: 'REDTEC PLANTA', clienteDestinoStr: 'ACME SPA' })]);
const mapaEmi = { 'SERV-EMISIONES': { concepto: 'emisiones', lado: 'clienteDestinoStr' } };
igual(s.clasificar(car({ itemCode: 'SERV-EMISIONES' }), idxEmi, mapaEmi, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'cuadra', 'con el lado destino la emision cuadra');

// Un concepto distinto del mapeado no suma.
idx = s.indexar([op({ nroPedido: 'R', operacion: 'Retiro' })]);
igual(s.clasificar(car({}), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'sin-fecha', 'un retiro no suma a transferencias');

// 'Retiro - Reparacion' NO es retiro: lo dice movimientos.js y la sonda lo hereda.
idx = s.indexar([op({ nroPedido: 'P', operacion: 'Retiro - Reparacion' })]);
const mapaRet = { 'SERV-DEV': { concepto: 'retiros', lado: 'clienteOrigenStr' } };
igual(s.clasificar(car({ itemCode: 'SERV-DEV' }), idx, mapaRet, 'cantidadConfirmada', 'fechaRequerida', 0).clase,
      'sin-fecha', 'reparacion no entra como retiro');

// Dos documentos de la misma semana se SUMAN.
idx = s.indexar([op({ nroPedido: 'A', cantidadConfirmada: 60 }),
                 op({ nroPedido: 'B', cantidadConfirmada: 40, fechaRequerida: '2026-11-05' })]);
r = s.clasificar(car({}), idx, mapa, 'cantidadConfirmada', 'fechaRequerida', 0);
igual(r.clase, 'cuadra', 'dos documentos de la semana suman la cantidad facturada');
igual(r.docs, 2, 'y se informa cuantos documentos la componen');

/* ----------------------------------------------------------- evaluar ----- */

console.log('\nEVALUAR LAS DOCE COMBINACIONES');
idx = s.indexar([op({ nroPedido: 'A' })]);
const res = s.evaluar([car({})], idx, mapa, 0);
igual(res.length, 12, 'se prueban las doce combinaciones');
igual(res[0].campoCant, 'cantidadConfirmada', 'la mejor usa la cantidad que cuadra');
igual(res[0].campoFecha, 'fechaRequerida', 'y la fecha que la deja dentro del periodo');
comp(res[0].tasa === 1, 'y su tasa es 100%');
comp(res[res.length - 1].tasa < 1, 'la peor no cuadra');
igual(res[0].dinero.cuadra, 100000, 'la plata de la clase va con la clase');

const res2 = s.evaluar([car({}), car({ itemCode: 'SERV-DIAS-PALLET', netoCLP: 7 })], idx, mapa, 0);
igual(res2[0].medibles, 1, 'lo que no se mide no entra en la tasa');
igual(res2[0].dinero['sin-movimiento'], 7, 'pero su plata se informa aparte');

console.log('\nFASE C · CADA CONCEPTO CON SU PROPIA REGLA');
// El caso que motiva la fase C: dos conceptos que se facturan con cantidades
// distintas. Con una sola regla global uno de los dos queda siempre mal.
const idxC = s.indexar([
  op({ nroPedido: 'D', operacion: 'Devolucion', cantidadDespachada: 40, cantidadConfirmada: 7 }),
  op({ nroPedido: 'E', operacion: 'Emision', clienteOrigenStr: 'REDTEC PLANTA',
       clienteDestinoStr: 'ACME SPA', cantidadDespachada: 9, cantidadConfirmada: 60 })
]);
const filasC = [
  car({ itemCode: 'SERV-DEV', cantidad: 40, netoCLP: 4000 }),
  car({ itemCode: 'SERV-EMISIONES', cantidad: 60, netoCLP: 6000 }),
  car({ itemCode: 'SERV-DIAS-PALLET', cantidad: 700, netoCLP: 700 })
];
const dC = s.descubrir(filasC, idxC);
const pc = s.porConcepto(filasC, idxC, dC.mapa, 0);
const dev = pc.find(x => x.item === 'SERV-DEV');
const emi = pc.find(x => x.item === 'SERV-EMISIONES');
const dias = pc.find(x => x.item === 'SERV-DIAS-PALLET');
igual(dev.cuenta.cuadra, 1, 'devolucion cuadra con SU cantidad (despachada)');
igual(emi.cuenta.cuadra, 1, 'emision cuadra con SU cantidad (confirmada), que es otra');
igual([dev.medido, emi.medido], [4000, 6000], 'la plata medida va por concepto');
igual(dias.cuenta['sin-movimiento'], 1, 'lo que no se mide queda en su propia clase');
igual(dias.medido, 0, 'y no suma plata medida');
comp(pc[0].total >= pc[pc.length - 1].total, 'la fase C ordena por plata, de mayor a menor');

// Con UNA sola regla global, uno de los dos conceptos se cae: eso es lo que la
// fase C corrige respecto de la matriz.
const g = s.evaluar(filasC, idxC, dC.mapa, 0);
comp(g[0].cuenta.cuadra < 2, 'ninguna combinacion global cuadra los dos conceptos a la vez');

console.log('\nDIAS SIN BLOB: HUECO NO ES LO MISMO QUE TODAVIA NO HAY');
// 2026-11-02 lunes .. 2026-11-08 domingo
let dd = s.rangoDias('2026-11-02', '2026-11-08');
let hh = s.huecosReales(dd, ['2026-11-04', '2026-11-07', '2026-11-08']);
igual(hh.ultimo, '2026-11-06', 'el ultimo con dato sale del dato, no del reloj');
igual(hh.porDelante, 2, 'lo que viene despues del ultimo con dato no es hueco');
igual(hh.huecos, ['2026-11-04'], 'el hueco de verdad es el del medio');
igual(hh.habiles, ['2026-11-04'], 'y el 4 de noviembre es miercoles');

// Un fin de semana en medio de la serie NO es alarma.
hh = s.huecosReales(dd, ['2026-11-07', '2026-11-08']);
igual(hh.habiles, [], 'sabado y domingo al final no alarman');
hh = s.huecosReales(s.rangoDias('2026-11-02', '2026-11-13'), ['2026-11-07', '2026-11-08']);
igual([hh.huecos.length, hh.habiles.length], [2, 0],
      'un fin de semana EN MEDIO cuenta como hueco pero no como habil');

// Sin ningun blob no se inventa un ultimo.
hh = s.huecosReales(dd, dd.slice());
igual([hh.ultimo, hh.huecos.length, hh.porDelante], ['', 0, 7], 'sin ningun dia con dato no hay huecos que declarar');

/* --------------------------------------------------------------- fin ----- */

console.log('\n' + ok + ' comprobaciones, ' + malas + ' fallas');
process.exit(malas ? 1 : 0);
