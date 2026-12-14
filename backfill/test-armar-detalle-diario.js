#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  backfill/test-armar-detalle-diario.js
 *
 *  Pruebas del armador de detalle diario. No toca el storage: dato sintetico.
 *      node backfill/test-armar-detalle-diario.js
 * ------------------------------------------------------------------------- */

'use strict';

const a = require('./armar-detalle-diario.js');
const s = require('./sonda-detalle-diario.js');

let ok = 0, malas = 0;
function comp(cond, titulo) {
  if (cond) { ok++; return; }
  malas++; console.log('  FALLA: ' + titulo);
}
function igual(x, y, titulo) {
  const A = JSON.stringify(x), B = JSON.stringify(y);
  if (A === B) { ok++; return; }
  malas++; console.log('  FALLA: ' + titulo + '\n         esperaba ' + B + '\n         llego    ' + A);
}

function op(o) {
  return Object.assign({
    nroPedido: '1', operacion: 'Emision',
    clienteOrigenStr: 'REDTEC PLANTA', clienteDestinoStr: 'ACME SPA',
    fechaRequerida: '2026-11-03', fechaDespacho: '2026-11-03', fechaConfirmacion: '2026-11-03',
    cantidadSolicitada: 0, cantidadDespachada: 0, cantidadConfirmada: 0, cantidadPendiente: 0
  }, o);
}
function car(o) {
  return Object.assign({
    periodoDesde: '2026-11-02', periodoHasta: '2026-11-08',
    cardCode: 'C1', cardName: 'ACME SPA', itemCode: 'SERV-EMISIONES',
    cantidad: 100, precioCLP: 1000, netoCLP: 100000, netoUF: 2.4414,
    docEntry: 1, anulado: false
  }, o);
}
const REGLA = { 'SERV-EMISIONES': { concepto: 'emisiones', lado: 'clienteDestinoStr',
                                    campoCant: 'cantidadConfirmada', campoFecha: 'fechaRequerida' } };

/* ------------------------------------------------- el reparto exacto ------ */

console.log('\nEL REPARTO SUMA EXACTO, SIEMPRE');
igual(a.repartir(100, [1, 1]), [50, 50], 'mitades exactas');
igual(a.repartir(100, [3, 1]), [75, 25], 'proporcion limpia');
let r = a.repartir(100, [1, 1, 1]);
igual(r.reduce((x, y) => x + y, 0), 100, '100 entre 3 suma 100');
igual(r, [34, 33, 33], 'y el peso que sobra va al primero, no a cualquiera');
igual(a.repartir(0, [5, 5]), [0, 0], 'total 0');
igual(a.repartir(100, [0, 0]), [0, 0], 'sin peso no se reparte nada');
igual(a.repartir(100, []), [], 'sin dias no hay reparto');
igual(a.repartir(-100, [3, 1]), [-75, -25], 'un total negativo conserva el signo');
r = a.repartir(7, [1, 1, 1, 1, 1, 1, 1]);
igual(r.reduce((x, y) => x + y, 0), 7, 'siete pesos entre siete dias');

// La propiedad que importa, con numeros feos y al azar: SIEMPRE suma el total.
let fallo = null;
let semilla = 12345;
const rnd = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let caso = 0; caso < 500 && !fallo; caso++) {
  const n = 1 + Math.floor(rnd() * 7);
  const pesos = Array.from({ length: n }, () => Math.floor(rnd() * 500));
  const total = Math.floor(rnd() * 900000000);
  const out = a.repartir(total, pesos);
  const suma = out.reduce((x, y) => x + y, 0);
  if (pesos.reduce((x, y) => x + y, 0) > 0 && suma !== total)
    fallo = { total, pesos, suma };
}
comp(!fallo, '500 repartos al azar suman exacto' + (fallo ? ' — ' + JSON.stringify(fallo) : ''));

// Nadie recibe de mas: cada bucket queda entre el piso y el techo de su parte.
r = a.repartir(1000, [1, 2, 7]);
igual(r, [100, 200, 700], 'reparto proporcional limpio con tres dias');

/* ------------------------------------------------------ abrir una fila ---- */

console.log('\nABRIR UNA FILA EN DIAS');
let idx = s.indexar([
  op({ nroPedido: 'A', cantidadConfirmada: 60, fechaRequerida: '2026-11-03' }),
  op({ nroPedido: 'B', cantidadConfirmada: 40, fechaRequerida: '2026-11-05' })
]);
let res = a.abrirFila(car({}), idx, REGLA);
igual(res.dias.map(d => d.fecha), ['2026-11-03', '2026-11-05'], 'dos dias, en orden');
igual(res.dias.map(d => d.cantidad), [60, 40], 'cada dia con su cantidad');
igual(res.dias.map(d => d.netoCLP), [60000, 40000], 'la plata sigue a la cantidad');
igual(res.dias.reduce((x, d) => x + d.netoCLP, 0), 100000, 'y los dias suman la semana');
igual(res.dias.reduce((x, d) => x + Math.round(d.netoUF * 1e4), 0), Math.round(2.4414 * 1e4),
      'las UF tambien suman exacto');

// Dos documentos el MISMO dia se juntan en una sola fila de dia.
idx = s.indexar([
  op({ nroPedido: 'A', cantidadConfirmada: 60, fechaRequerida: '2026-11-03' }),
  op({ nroPedido: 'B', cantidadConfirmada: 40, fechaRequerida: '2026-11-03' })
]);
res = a.abrirFila(car({}), idx, REGLA);
igual(res.dias.length, 1, 'dos documentos del mismo dia dan UN dia');
igual([res.dias[0].cantidad, res.dias[0].docs], [100, 2], 'con la cantidad sumada y el conteo de documentos');
igual(res.dias[0].netoCLP, 100000, 'un solo dia se lleva todo el monto de la semana');

// SOLO EL CONCEPTO DE LA REGLA SUMA. El mismo cliente y la misma semana tienen
// movimientos de varios conceptos encima; si se sumaran todos, la fila no
// cuadraria nunca o —peor— cuadraria por casualidad con el monto de otro.
idx = s.indexar([
  op({ nroPedido: 'E', cantidadConfirmada: 100, fechaRequerida: '2026-11-03' }),
  op({ nroPedido: 'D', operacion: 'Devolucion', clienteOrigenStr: 'PROVEEDOR X',
       clienteDestinoStr: 'ACME SPA', cantidadConfirmada: 500, fechaRequerida: '2026-11-04' })
]);
res = a.abrirFila(car({}), idx, REGLA);
comp(!!res.dias, 'una devolucion con el cliente en el MISMO lado no entra en la emision');
igual(res.dias.map(d => d.cantidad), [100], 'y el dia queda con la cantidad de la emision sola');

// LOS BORDES DEL PERIODO SON INCLUSIVOS: el primer y el ultimo dia cuentan.
idx = s.indexar([
  op({ nroPedido: 'P', cantidadConfirmada: 70, fechaRequerida: '2026-11-02' }),
  op({ nroPedido: 'U', cantidadConfirmada: 30, fechaRequerida: '2026-11-08' })
]);
res = a.abrirFila(car({}), idx, REGLA);
comp(!!res.dias, 'un movimiento en el primer dia y otro en el ultimo cuadran');
igual(res.dias.map(d => d.fecha), ['2026-11-02', '2026-11-08'], 'los dos bordes quedan dentro');

console.log('\nSI NO CUADRA, NO HAY DIA');
idx = s.indexar([op({ nroPedido: 'A', cantidadConfirmada: 99, fechaRequerida: '2026-11-03' })]);
res = a.abrirFila(car({}), idx, REGLA);
comp(!res.dias, 'una diferencia de 1 ya deja la fila entera');
igual(res.motivo, 'la cantidad no cuadra', 'y dice por que');
igual([res.facturada, res.movida], [100, 99], 'nombrando los dos numeros');

idx = s.indexar([op({ nroPedido: 'A', cantidadConfirmada: 100, fechaRequerida: '2026-12-01' })]);
res = a.abrirFila(car({}), idx, REGLA);
igual(res.motivo, 'sin movimiento del cliente en el periodo', 'fuera del periodo: no hay dia');

idx = s.indexar([op({ nroPedido: 'A', cantidadConfirmada: 100 })]);
res = a.abrirFila(car({ cardName: 'NADIE SPA' }), idx, REGLA);
igual(res.motivo, 'sin movimiento del cliente en el periodo', 'cliente sin empate: no hay dia');

res = a.abrirFila(car({ itemCode: 'SERV-DIAS-PALLET' }), idx, REGLA);
comp(/sin regla de movimiento/.test(res.motivo), 'un concepto sin regla no se abre');

// EL CASO NETEADO, que es el que motiva toda la regla: la OV cobra 5 y los
// movimientos son 1.164. No se abre, y no se reparte nada.
idx = s.indexar([
  op({ nroPedido: 'T1', operacion: 'Transferencia', clienteOrigenStr: 'ACME SPA',
       clienteDestinoStr: 'CD WM', cantidadConfirmada: 1164, fechaRequerida: '2026-11-03' })
]);
res = a.abrirFila(car({ itemCode: 'SERV-TRANSFERENCIAS', cantidad: 5 }), idx,
                  { 'SERV-TRANSFERENCIAS': { concepto: 'transferencias', lado: 'clienteOrigenStr',
                                             campoCant: 'cantidadConfirmada', campoFecha: 'fechaRequerida' } });
comp(!res.dias, 'una linea neteada NO se abre en dias');
igual([res.facturada, res.movida], [5, 1164], 'y queda registrado el descalce');

/* ------------------------------------------------------------ el mes ----- */

console.log('\nARMAR UN MES');
idx = s.indexar([
  op({ nroPedido: 'A', cantidadConfirmada: 60, fechaRequerida: '2026-11-03' }),
  op({ nroPedido: 'B', cantidadConfirmada: 40, fechaRequerida: '2026-11-05' })
]);
let filas = [car({}), car({ itemCode: 'SERV-DIAS-PALLET', netoCLP: 7000, docEntry: 2 })];
let p = a.armarMes('2026-11', filas, idx, REGLA);
igual(p._filas, 1, 'se abre solo la fila que cuadra');
igual(p._dias, 2, 'con sus dos dias');
igual([p._clp_con_dia, p._clp_total], [100000, 107000], 'la plata abierta y la total');
igual(p.filas[0].k, '2026-11-02|C1|SERV-EMISIONES', 'la llave es semana|cliente|concepto');
igual(p.llave, 'periodoDesde|cardCode|itemCode', 'y el payload declara su propia llave');
comp(p.regla['SERV-EMISIONES'].cantidad === 'cantidadConfirmada', 'el payload declara la regla usada');
igual(a.revisarCuadre(p, filas), [], 'el control de cordura pasa');

// DOS ORDENES DE VENTA de la misma semana, cliente y concepto: no se abre.
// El caso se arma a proposito de modo que la PRIMERA fila, por si sola, SI
// cuadraria con los movimientos: si la guardia no estuviera, se abriria esa y
// los mismos pallets quedarian contados dos veces en pantalla.
idx = s.indexar([
  op({ nroPedido: 'A', cantidadConfirmada: 60, fechaRequerida: '2026-11-03' }),
  op({ nroPedido: 'B', cantidadConfirmada: 40, fechaRequerida: '2026-11-05' })
]);
filas = [car({ docEntry: 1 }), car({ docEntry: 2 })];
comp(a.abrirFila(filas[0], idx, REGLA).dias, 'la primera fila, sola, SI cuadraria');
p = a.armarMes('2026-11', filas, idx, REGLA);
igual(p._filas, 0, 'con dos OV de la misma llave no se abre ninguna');
igual(p._clp_total, 200000, 'pero la plata se sigue contando en el total');

console.log('\nEL CONTROL DE CORDURA MUERDE');
filas = [car({})];
p = a.armarMes('2026-11', filas, idx, REGLA);
igual(a.revisarCuadre(p, filas).length, 0, 'un payload sano pasa');
p.filas[0].dias[0].netoCLP += 1;      // descuadre a mano
comp(a.revisarCuadre(p, filas).length > 0, 'un peso de mas en un dia se detecta');
p.filas[0].dias[0].netoCLP -= 1;
p.filas[0].dias[0].cantidad += 1;
comp(a.revisarCuadre(p, filas).some(x => /cantidad/.test(x.motivo)), 'y una cantidad de mas tambien');

/* --------------------------------------------------------- la guardia ---- */

console.log('\nLA GUARDIA DE ESCRITURA');
comp(a.pisaOtraCosa('cartola/', 'cartola-sap/'), 'no se puede escribir sobre la cartola del portal');
comp(a.pisaOtraCosa('cartola/sap/', 'cartola-sap/'), 'ni debajo de ella');
comp(a.pisaOtraCosa('cartola-sap/', 'cartola-sap/'), 'ni sobre la cartola de SAP, que es la entrada');
comp(a.pisaOtraCosa('cartola-sap/dias/', 'cartola-sap/'), 'ni debajo de la entrada');
comp(!a.pisaOtraCosa('cartola-dias/', 'cartola-sap/'), 'el prefijo propio si se puede');
comp(!a.pisaOtraCosa('cartola-diaria/', 'cartola-sap/'), 'y uno que solo EMPIEZA parecido tambien');
comp(!a.pisaOtraCosa('', 'cartola-sap/'), 'un prefijo vacio no dispara la guardia por error');

console.log('\nLOS PREFIJOS');
igual(a.prefijoSalida(), 'cartola-dias/', 'prefijo de salida por defecto');
process.env.OS_CARTOLA_DIAS_PREFIJO = 'otro';
igual(a.prefijoSalida(), 'otro/', 'se lee en cada llamada y agrega la barra');
delete process.env.OS_CARTOLA_DIAS_PREFIJO;
igual(a.prefijoEntrada(), 'cartola-sap/', 'prefijo de entrada por defecto');

console.log('\n' + ok + ' comprobaciones, ' + malas + ' fallas');
process.exit(malas ? 1 : 0);
