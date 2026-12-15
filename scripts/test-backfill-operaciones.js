#!/usr/bin/env node
// ============================================================================
//  scripts/test-backfill-operaciones.js
//
//  Pruebas de backfill/backfill-operaciones.js, con arnes de mutaciones.
//
//  Lo que se prueba aca decide si una carga historica de tres anos deja el cold
//  store mejor o peor que antes. `guardarDia` sobrescribe el blob del dia
//  ENTERO: un dia de 2024 que Redlink hoy devuelva corto queda corto para
//  siempre. La fusion existe para eso, y la regla fina —soltar la operacion
//  que se reprogramo a otro dia pero conservar la que el origen ya no trae—
//  es justo la que, mal hecha, duplica una operacion en dos dias o la pierde.
//
//    node scripts/test-backfill-operaciones.js
//    node scripts/test-backfill-operaciones.js --mutaciones
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'backfill', 'backfill-operaciones.js');

function cargar(fuente) {
  const m = new Module(RUTA, null);
  m.filename = RUTA;
  m.paths = Module._nodeModulePaths(path.dirname(RUTA));
  m._compile(fuente, RUTA);
  return m.exports;
}

let ok = 0, fallos = [];
async function prueba(n, fn) {
  try { await fn(); ok++; }
  catch (e) { fallos.push(n + ' -> ' + (e && e.message ? e.message : String(e))); }
}
function igual(a, b, m) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((m || '') + ' esperaba ' + y + ' y vino ' + x);
}
function cierto(v, m) { if (!v) throw new Error(m || 'esperaba verdadero'); }
function falso(v, m) { if (v) throw new Error(m || 'esperaba falso'); }

/* ---- material de prueba ------------------------------------------------- */

// Una operacion como la devuelve redlink-fetch ya traducida.
const op = (id, fechaRequerida, extra) => Object.assign({
  formHeaderiD: id, fechaRequerida: fechaRequerida + 'T00:00:00',
  horaIngreso: fechaRequerida + 'T08:00:00',
  etapaOperacion: 'Pendiente de Confirmacion', operacion: 'Transferencias',
  cantidadDespachada: 10, cantidadConfirmada: 0
}, extra || {});

// Un contenedor de mentira: solo lo que leerDia usa.
function contFalso(porDia, fallar) {
  return {
    getBlobClient: function (nombre) {
      return { download: async function () {
        if (fallar) { const e = new Error(fallar.message || 'boom'); Object.assign(e, fallar); throw e; }
        const fecha = String(nombre).replace(/^operaciones\//, '').replace(/\.json$/, '');
        if (!(fecha in porDia)) { const e = new Error('BlobNotFound'); e.statusCode = 404; throw e; }
        const cuerpo = typeof porDia[fecha] === 'string'
          ? porDia[fecha]
          : JSON.stringify({ fecha: fecha, operaciones: porDia[fecha] });
        return { readableStreamBody: (async function* () { yield Buffer.from(cuerpo, 'utf8'); })() };
      } };
    }
  };
}

async function correr(B) {
  ok = 0; fallos = [];

  /* ---- la clave de identidad ------------------------------------------ */

  await prueba('L01 el id se compara SIEMPRE como texto', () => {
    // Redlink lo manda numero y el blob puede devolverlo texto. Comparar 123
    // con '123' daria dos operaciones donde hay una, y la fusion duplicaria la
    // fila en vez de refrescarla.
    igual(B.llave(123), '123');
    igual(B.llave('123'), '123');
    igual(B.llave(null), '');
    igual(B.llave(undefined), '');
  });

  /* ---- la fusion: la regla que decide si se pierde dato ---------------- */

  await prueba('F01 la que Redlink ubica hoy en el dia REFRESCA la del blob', () => {
    const r = B.fusionarDia([op(1, '2024-03-01', { etapaOperacion: 'Pendiente de Confirmacion' })],
                            [op(1, '2024-03-01', { etapaOperacion: 'Transferencia Confirmada' })],
                            new Set(['1']));
    igual(r.filas.length, 1, 'una sola fila, no dos:');
    igual(r.filas[0].etapaOperacion, 'Transferencia Confirmada', 'gana la de Redlink:');
    igual([r.refrescadas, r.agregadas, r.movidas, r.conservadas], [1, 0, 0, 0]);
  });

  await prueba('F02 la que Redlink devolvio en OTRO dia se suelta de este', () => {
    // Se reprogramo: su copia nueva ya quedo en el dia que corresponde.
    // Conservarla aca dejaria la MISMA operacion contada en dos dias.
    const r = B.fusionarDia([op(7, '2024-03-01')], [], new Set(['7']));
    igual(r.filas.length, 0);
    igual([r.movidas, r.conservadas], [1, 0]);
  });

  await prueba('F03 la que el origen YA NO TRAE se conserva', () => {
    // Es el caso del 2024-02-13: la fila no esta en Redlink y el blob es el
    // unico lugar donde sobrevive. Sobrescribir la borraria para siempre.
    const r = B.fusionarDia([op(9, '2024-02-13')], [], new Set(['1', '2']));
    igual(r.filas.length, 1);
    igual(r.filas[0].formHeaderiD, 9);
    igual([r.movidas, r.conservadas], [0, 1]);
  });

  await prueba('F04 la nueva que el blob no tenia se agrega', () => {
    const r = B.fusionarDia([], [op(5, '2024-03-01')], new Set(['5']));
    igual(r.filas.map(f => f.formHeaderiD), [5]);
    igual([r.agregadas, r.refrescadas], [1, 0]);
  });

  await prueba('F05 los cuatro casos a la vez, en una sola fusion', () => {
    const r = B.fusionarDia(
      [op(1, '2024-03-01'), op(2, '2024-03-01'), op(3, '2024-03-01')],
      [op(1, '2024-03-01', { cantidadConfirmada: 10 }), op(4, '2024-03-01')],
      new Set(['1', '2', '4']));
    igual(r.filas.map(f => String(f.formHeaderiD)).sort(), ['1', '3', '4']);
    igual([r.refrescadas, r.movidas, r.conservadas, r.agregadas], [1, 1, 1, 1]);
    igual(r.filas.filter(f => String(f.formHeaderiD) === '1')[0].cantidadConfirmada, 10);
  });

  await prueba('F06 el id numero del blob y texto de Redlink son la MISMA fila', () => {
    const r = B.fusionarDia([{ formHeaderiD: 1, viejo: true }],
                            [{ formHeaderiD: '1', nuevo: true }], new Set(['1']));
    igual(r.filas.length, 1, 'no se duplica por el tipo del id:');
    cierto(r.filas[0].nuevo, 'gana la de Redlink');
  });

  await prueba('F07 sin nada que fusionar no revienta', () => {
    igual(B.fusionarDia(null, null, null).filas, []);
    igual(B.fusionarDia([null], [null], new Set()).filas, []);
  });

  await prueba('F08 sin `vistos` NADA se da por reprogramado', () => {
    // Un `vistos` vacio tiene que conservar, no soltar: equivocarse para el
    // lado de conservar deja un duplicado que se ve; para el otro lado borra.
    const r = B.fusionarDia([op(1, '2024-03-01')], [], new Set());
    igual([r.filas.length, r.conservadas, r.movidas], [1, 1, 0]);
  });

  /* ---- los dias del rango ---------------------------------------------- */

  await prueba('D01 el rango incluye los dos extremos', () => {
    igual(B.diasDelRango('2024-03-01', '2024-03-03'), ['2024-03-01', '2024-03-02', '2024-03-03']);
    igual(B.diasDelRango('2024-03-01', '2024-03-01'), ['2024-03-01']);
  });

  await prueba('D02 cruza fin de mes y ano bisiesto', () => {
    igual(B.diasDelRango('2024-02-28', '2024-03-01'), ['2024-02-28', '2024-02-29', '2024-03-01']);
    igual(B.diasDelRango('2024-12-31', '2025-01-01'), ['2024-12-31', '2025-01-01']);
  });

  await prueba('D03 un rango al reves no devuelve nada', () => {
    igual(B.diasDelRango('2024-03-05', '2024-03-01'), []);
  });

  await prueba('D04 diasAEscribir nunca sale del rango pedido', () => {
    const porDia = { '2024-02-28': new Map(), '2024-03-01': new Map(), '2024-03-09': new Map(),
                     'sin-fecha': new Map() };
    igual(B.diasAEscribir(porDia, '2024-03-01', '2024-03-05'), ['2024-03-01']);
  });

  /* ---- leer el dia guardado -------------------------------------------- */

  await prueba('B01 lee las operaciones del blob del dia', async () => {
    const filas = await B.leerDia(contFalso({ '2024-03-01': [op(1, '2024-03-01'), op(2, '2024-03-01')] }), '2024-03-01');
    igual(filas.map(f => f.formHeaderiD), [1, 2]);
  });

  await prueba('B02 un dia que no existe es lista vacia, no un error', async () => {
    // "No hay nada guardado" y "hay cero operaciones" son lo mismo para la
    // fusion: si esto reventara, la carga historica moriria en el primer dia
    // que todavia no existe.
    igual(await B.leerDia(contFalso({}), '2024-03-01'), []);
  });

  await prueba('B03 un blob sin la lista de operaciones no inventa filas', async () => {
    igual(await B.leerDia(contFalso({ '2024-03-01': '{"fecha":"2024-03-01"}' }), '2024-03-01'), []);
  });

  await prueba('B04 un error que NO es "no existe" se propaga', async () => {
    // Un 403 por permisos tiene que parar la corrida: tomarlo por "dia vacio"
    // haria que la fusion conserve cero y sobrescriba todo.
    let e = null;
    try { await B.leerDia(contFalso({}, { message: 'AuthorizationFailure', statusCode: 403 }), '2024-03-01'); }
    catch (x) { e = x; }
    cierto(e, 'tiene que reventar');
    cierto(/Authorization/.test(e.message), e.message);
  });

  /* ---- la recoleccion --------------------------------------------------- */

  await prueba('R01 la consulta arranca antes del rango que se escribe', async () => {
    const pedidos = [];
    await B.recolectar('2024-03-01', '2024-03-10', {
      margen: 60, tramo: 1000,
      consultar: async (d, h) => { pedidos.push(d + '..' + h); return { filas: [] }; }
    });
    igual(pedidos, ['2024-01-01..2024-03-10'], 'sesenta dias antes del 1-mar:');
  });

  await prueba('R02 lo que cae fuera del rango se descarta al escribir', async () => {
    const r = await B.recolectar('2024-03-01', '2024-03-10', {
      margen: 30, tramo: 1000,
      consultar: async () => ({ filas: [op(1, '2024-02-15'), op(2, '2024-03-05'), op(3, '2024-03-20')] })
    });
    igual(Object.keys(r.porDia), ['2024-03-05']);
    igual([r.leidas, r.descartadas], [3, 2]);
  });

  await prueba('R03 `vistos` registra TAMBIEN las de fuera del rango', async () => {
    // Es la pieza que distingue "se reprogramo" de "el origen ya no la trae".
    // Si solo registrara las del rango, cada operacion movida a un dia vecino
    // quedaria duplicada.
    const r = await B.recolectar('2024-03-01', '2024-03-10', {
      margen: 30, tramo: 1000,
      consultar: async () => ({ filas: [op(1, '2024-02-15'), op(2, '2024-03-05'), op(3, '2024-03-20')] })
    });
    igual([...r.vistos].sort(), ['1', '2', '3']);
  });

  await prueba('R04 la misma operacion en dos tramos se cuenta una vez', async () => {
    let n = 0;
    const r = await B.recolectar('2024-03-01', '2024-03-31', {
      margen: 0, tramo: 10,
      consultar: async () => { n++; return { filas: [op(1, '2024-03-05')] }; }
    });
    cierto(n > 1, 'tienen que ser varios tramos, fueron ' + n);
    igual(r.porDia['2024-03-05'].size, 1);
    igual(r.totOps, 1);
  });

  await prueba('R05 cuenta las que rescato el margen', async () => {
    // Las que se escriben pero se ingresaron antes del rango: es exactamente
    // lo que se perdia sin margen.
    const r = await B.recolectar('2024-03-01', '2024-03-10', {
      margen: 60, tramo: 1000,
      consultar: async () => ({ filas: [
        op(1, '2024-03-05', { horaIngreso: '2024-01-20T08:00:00' }),
        op(2, '2024-03-06', { horaIngreso: '2024-03-06T08:00:00' })] })
    });
    igual([r.totOps, r.rescatadas], [2, 1]);
  });

  await prueba('R06 suma el peso de cada tramo, que es lo que se le baja al portal', async () => {
    const r = await B.recolectar('2024-03-01', '2024-03-20', {
      margen: 0, tramo: 10,
      consultar: async () => ({ filas: [], bytes: 1000, bytesRed: 300 })
    });
    igual([r.bytes, r.bytesRed], [2000, 600]);
  });

  await prueba('R07 una operacion sin fechaRequerida no se escribe en ningun dia', async () => {
    const r = await B.recolectar('2024-03-01', '2024-03-10', {
      margen: 0, tramo: 1000,
      consultar: async () => ({ filas: [{ formHeaderiD: 1 }] })
    });
    igual(Object.keys(r.porDia), []);
    igual(r.descartadas, 1);
    igual([...r.vistos], ['1'], 'pero igual se la vio: no se la puede dar por desaparecida');
  });

  /* ---- que cambio de verdad -------------------------------------------- */

  await prueba('C01 el renombre de Hollux NO cuenta como cambio', () => {
    // "Transferencia Cerrada" dejo de existir en Redlink y hoy vuelve como
    // "Transferencia Confirmada" con la MISMA cantidad y la misma fecha: es un
    // rotulo, no un cambio del negocio. Contarlo inflaria el resultado con
    // cientos de casos por tramo que no le sirven a nadie.
    const c = B.queCambio({ etapaOperacion: 'Transferencia Cerrada', cantidadConfirmada: 5 },
                          { etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 5 });
    falso(c.etapa, 'el renombre no es cambio de etapa');
    falso(c.cantidad);
  });

  await prueba('C02 Anulada y Reversada SI cuentan: son los casos de Juan Carlos', () => {
    cierto(B.queCambio({ etapaOperacion: 'Transferencia Confirmada' },
                       { etapaOperacion: 'Transferencia Anulada' }).etapa);
    cierto(B.queCambio({ etapaOperacion: 'Transferencia Confirmada' },
                       { etapaOperacion: 'Transferencia Reversada' }).etapa);
    cierto(B.queCambio({ etapaOperacion: 'Transferencia Cerrada' },
                       { etapaOperacion: 'Transferencia Reconfirmada' }).etapa);
  });

  await prueba('C03 la cantidad confirmada se compara aparte de la etapa', () => {
    // Una reconfirmacion puede dejar la misma etapa y cambiar la cantidad.
    const c = B.queCambio({ etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 9 },
                          { etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 20 });
    falso(c.etapa);
    cierto(c.cantidad);
    igual([c.confDe, c.confA], [9, 20]);
  });

  await prueba('C04 la etapa se compara sin tildes, mayusculas ni espacios de mas', () => {
    // El Excel de logistica traia "Transferencia Reversada " con espacio al
    // final, y las etapas vienen con y sin tilde segun la fuente.
    falso(B.queCambio({ etapaOperacion: 'Pendiente de Confirmación' },
                      { etapaOperacion: '  pendiente  de confirmacion  ' }).etapa);
    igual(B.normEtapa('  Transferencia   CERRADA '), 'transferencia confirmada');
  });

  await prueba('C05 una cantidad ausente vale cero, no NaN', () => {
    falso(B.queCambio({ etapaOperacion: 'X' }, { etapaOperacion: 'X' }).cantidad,
          'sin el campo, las dos son cero y no hay cambio');
    cierto(B.queCambio({ etapaOperacion: 'X', cantidadConfirmada: 3 },
                       { etapaOperacion: 'X' }).cantidad, 'de 3 a nada SI es cambio');
  });

  await prueba('C06 la fusion cuenta los cambios y deja una muestra', () => {
    const prev = [{ formHeaderiD: 1, nroPedido: 4001, etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 20 },
                  { formHeaderiD: 2, nroPedido: 4002, etapaOperacion: 'Transferencia Cerrada',    cantidadConfirmada: 5 },
                  { formHeaderiD: 3, nroPedido: 4003, etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 7 }];
    const nue  = [{ formHeaderiD: 1, nroPedido: 4001, etapaOperacion: 'Transferencia Anulada',    cantidadConfirmada: 0 },
                  { formHeaderiD: 2, nroPedido: 4002, etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 5 },
                  { formHeaderiD: 3, nroPedido: 4003, etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 7 }];
    const r = B.fusionarDia(prev, nue, new Set(['1', '2', '3']));
    igual([r.refrescadas, r.cambioEtapa, r.cambioCantidad], [3, 1, 1], 'tres refrescadas, UNA cambiada:');
    igual(r.muestra.length, 1);
    igual(r.muestra[0].folio, 4001);
    igual([r.muestra[0].confDe, r.muestra[0].confA], [20, 0]);
  });

  await prueba('C07 la muestra se corta en tres para no volcar miles', () => {
    const prev = [], nue = [];
    for (let i = 1; i <= 10; i++) {
      prev.push({ formHeaderiD: i, etapaOperacion: 'Transferencia Confirmada' });
      nue.push({ formHeaderiD: i, etapaOperacion: 'Transferencia Anulada' });
    }
    const r = B.fusionarDia(prev, nue, new Set(prev.map(f => String(f.formHeaderiD))));
    igual(r.cambioEtapa, 10, 'cuenta las diez');
    igual(r.muestra.length, 3, 'pero muestra tres');
  });

  await prueba('C08 lo conservado y lo movido no entra en la cuenta de cambios', () => {
    const r = B.fusionarDia([{ formHeaderiD: 1, etapaOperacion: 'A' }, { formHeaderiD: 2, etapaOperacion: 'B' }],
                            [], new Set(['2']));
    igual([r.cambioEtapa, r.cambioCantidad], [0, 0], 'no hay con que comparar:');
    igual([r.conservadas, r.movidas], [1, 1]);
  });

  /* ---- a quien avisarle: el cliente de cada cambio ---------------------- */

  await prueba('K01 el cliente sale del origen salvo en emisiones', () => {
    // transferencia cliente -> retail: ningun lado es REDTEC, gana el origen
    igual(B.clienteDe({ clienteOrigenStr: 'KUNSTMANN', clienteDestinoStr: 'WALMART CD' }), 'KUNSTMANN');
    // retiro: el destino es REDTEC
    igual(B.clienteDe({ clienteOrigenStr: 'HALEON', clienteDestinoStr: 'REDTEC S.A.' }), 'HALEON');
    // emision: el origen es REDTEC, el cliente es el destino
    igual(B.clienteDe({ clienteOrigenStr: 'REDTEC S.A.', clienteDestinoStr: 'QUINTA' }), 'QUINTA');
    // relocalizacion interna: los dos son REDTEC, gana el origen
    igual(B.clienteDe({ clienteOrigenStr: 'REDTEC PLANTA', clienteDestinoStr: 'REDTEC TALCA' }), 'REDTEC PLANTA');
  });

  await prueba('K02 el cliente tolera filas sin nombre', () => {
    igual(B.clienteDe({}), '(sin cliente)');
    igual(B.clienteDe(null), '(sin cliente)');
    igual(B.clienteDe({ clienteOrigenStr: '  ', clienteDestinoStr: 'CAMBIASO' }), 'CAMBIASO');
    igual(B.clienteDe({ clienteOrigenStr: 'REDTEC S.A.', clienteDestinoStr: '' }), 'REDTEC S.A.');
  });

  await prueba('K03 la fusion cuenta los cambios por cliente', () => {
    const prev = [
      op(1, '2024-03-01', { clienteOrigenStr: 'KUNSTMANN', etapaOperacion: 'Pendiente de Confirmacion' }),
      op(2, '2024-03-01', { clienteOrigenStr: 'KUNSTMANN', etapaOperacion: 'Pendiente de Confirmacion' }),
      op(3, '2024-03-01', { clienteOrigenStr: 'HALEON',    etapaOperacion: 'Pendiente de Confirmacion' })
    ];
    const nue = [
      op(1, '2024-03-01', { clienteOrigenStr: 'KUNSTMANN', etapaOperacion: 'Transferencia Anulada' }),
      op(2, '2024-03-01', { clienteOrigenStr: 'KUNSTMANN', etapaOperacion: 'Transferencia Confirmada', cantidadConfirmada: 7 }),
      op(3, '2024-03-01', { clienteOrigenStr: 'HALEON',    etapaOperacion: 'Pendiente de Confirmacion' })
    ];
    const r = B.fusionarDia(prev, nue, new Set(['1', '2', '3']));
    igual(r.porCliente.KUNSTMANN, { etapa: 2, cantidad: 1 }, 'dos de etapa y una de cantidad:');
    cierto(!('HALEON' in r.porCliente), 'el que no cambio no aparece');
  });

  await prueba('K04 el cliente se toma de la fila nueva, no de la guardada', () => {
    // Si el maestro corrigio el nombre, el que vale es el que Redlink dice HOY.
    const r = B.fusionarDia(
      [op(1, '2024-03-01', { clienteOrigenStr: 'KUNSTMAN',  etapaOperacion: 'Pendiente de Confirmacion' })],
      [op(1, '2024-03-01', { clienteOrigenStr: 'KUNSTMANN', etapaOperacion: 'Transferencia Anulada' })],
      new Set(['1']));
    cierto('KUNSTMANN' in r.porCliente, 'usa el nombre nuevo');
    cierto(!('KUNSTMAN' in r.porCliente), 'no el viejo');
    igual(r.muestra[0].cliente, 'KUNSTMANN', 'y la muestra tambien lo lleva');
  });

  await prueba('K05 el resumen ordena por cuanto se movio cada cliente', () => {
    const r = B.resumenClientes({
      CHICO: { etapa: 1, cantidad: 0 },
      GRANDE: { etapa: 5, cantidad: 4 },
      MEDIO: { etapa: 2, cantidad: 1 }
    });
    igual(r.lista.map(c => c.nombre), ['GRANDE', 'MEDIO', 'CHICO']);
    igual(r.lista[0].total, 9, 'el total suma etapa y cantidad:');
    igual(r.resto, 0);
  });

  await prueba('K06 empate: alfabetico, para que dos corridas impriman igual', () => {
    const r = B.resumenClientes({ ZETA: { etapa: 1, cantidad: 1 }, ALFA: { etapa: 1, cantidad: 1 } });
    igual(r.lista.map(c => c.nombre), ['ALFA', 'ZETA']);
  });

  await prueba('K07 el resumen corta en el tope y dice cuantos quedaron fuera', () => {
    const m = {};
    for (let i = 1; i <= 12; i++) m['C' + (i < 10 ? '0' : '') + i] = { etapa: 20 - i, cantidad: 0 };
    const r = B.resumenClientes(m);
    igual(r.lista.length, 8, 'muestra ocho por omision:');
    igual(r.resto, 4, 'y avisa de los otros cuatro:');
    igual(B.resumenClientes(m, 3).resto, 9, 'con tope propio:');
    igual(B.resumenClientes({}).lista, [], 'sin clientes, vacio');
    igual(B.resumenClientes(null).resto, 0, 'y tolera nulo');
  });

  /* ---- la guarda del modo ---------------------------------------------- */

  await prueba('G01 cuenta los dias del rango con los dos extremos', () => {
    igual(B.diasDeRango('2024-01-01', '2024-01-01'), 1);
    igual(B.diasDeRango('2024-01-01', '2024-01-31'), 31);
    igual(B.diasDeRango('2024-02-28', '2024-03-01'), 3, 'ano bisiesto:');
    igual(B.diasDeRango('2024-03-05', '2024-03-01'), 0, 'al reves no cuenta');
    igual(B.diasDeRango('x', '2024-03-01'), 0);
  });

  await prueba('G02 el diario y las reparaciones cortas pasan sin bandera', () => {
    // Esto es lo que NO hay que romper: la Action nocturna corre 45 dias sin
    // ninguna bandera y tiene que seguir corriendo igual.
    cierto(B.revisarModo('2026-10-29', '2026-12-12', []).ok, '45 dias pasan');
    cierto(B.revisarModo('2024-02-13', '2024-02-13', []).ok, 'un dia pasa');
  });

  await prueba('G03 un rango ancho SIN modo explicito no corre', () => {
    // El caso real: la bandera se perdio en el camino y la corrida de tres
    // anos habria salido sobrescribiendo. Los dias se escriben igual, solo que
    // cortos, asi que el error no se nota en la salida.
    const r = B.revisarModo('2024-01-01', '2026-12-12', []);
    falso(r.ok);
    igual(r.dias, 1077);
    cierto(/1077 d/.test(r.motivo), r.motivo);
    cierto(/--fusionar/.test(r.motivo), 'tiene que decir como seguir');
  });

  await prueba('G04 un rango ancho CON modo explicito corre', () => {
    cierto(B.revisarModo('2024-01-01', '2026-12-12', ['--fusionar']).ok);
    cierto(B.revisarModo('2024-01-01', '2026-12-12', ['--sobrescribir']).ok,
           'sobrescribir tambien vale: es una decision, no un accidente');
  });

  await prueba('G05 una bandera cualquiera NO alcanza para pasar la guarda', () => {
    // Si bastara con "alguna bandera", la expansion letra por letra de
    // PowerShell ('-','-','f','u',...) habria pasado igual.
    falso(B.revisarModo('2024-01-01', '2026-12-12', ['--fusion']).ok, 'mal escrita no vale');
    falso(B.revisarModo('2024-01-01', '2026-12-12', ['-', '-', 'f', 'u']).ok);
    falso(B.revisarModo('2024-01-01', '2026-12-12', ['--otra-cosa']).ok);
  });

  await prueba('G06 el umbral es la ventana del diario y se puede pasar', () => {
    igual(B.VENTANA_DIAS, 45);
    cierto(B.revisarModo('2024-01-01', '2024-01-10', [], 10).ok, 'justo en el borde pasa');
    falso(B.revisarModo('2024-01-01', '2024-01-11', [], 10).ok, 'uno mas no');
  });

  return { ok: ok, fallos: fallos };
}

/* ======================================================================== */
/*  Las mutaciones: cada una tiene que morir                                */
/* ======================================================================== */

const MUTACIONES = [
  ['M01 el id no se normaliza a texto',            /function llave\(id\) \{ return String\(id === null \|\| id === undefined \? '' : id\); \}/, 'function llave(id) { return id; }'],
  ['M02 la fusion pierde lo que trae Redlink',     /const salida = new Map\(nuevasPorId\);/, 'const salida = new Map();'],
  ['M03 la fusion conserva las reprogramadas',     /if \(ver\.has\(id\)\)         \{ movidas\+\+;    continue; \}/, ''],
  ['M04 la fusion suelta las que el origen no trae', /    salida\.set\(id, f\);         conservadas\+\+;/, '    conservadas++;'],
  ['M05 lo del blob pisa lo de Redlink',           /      continue;\n    \}\n    if \(ver\.has\(id\)\)/, '      salida.set(id, f);\n      continue;\n    }\n    if (ver.has(id))'],
  ['M06 la cuenta de agregadas suma las refrescadas', /agregadas: nuevasPorId\.size - refrescadas/, 'agregadas: nuevasPorId.size'],
  ['M07 el rango de dias deja fuera el ultimo',    /for \(let d = desde; d <= hasta; d = addDias\(d, 1\)\) out\.push\(d\);/, 'for (let d = desde; d < hasta; d = addDias(d, 1)) out.push(d);'],
  ['M08 el rango de dias arranca al dia siguiente', /for \(let d = desde; d <= hasta; d = addDias\(d, 1\)\) out\.push\(d\);/, 'for (let d = addDias(desde, 1); d <= hasta; d = addDias(d, 1)) out.push(d);'],
  ['M09 diasAEscribir deja pasar dias de afuera',  /return Object\.keys\(porDia\)\.filter\(f => f >= desde && f <= hasta\)\.sort\(\);/, 'return Object.keys(porDia).sort();'],
  ['M10 un dia inexistente revienta en vez de dar vacio', /if \(e && \(e\.statusCode === 404/, 'if (false && (e.statusCode === 404'],
  ['M11 cualquier error se toma por dia vacio',    /    throw e;\n  \}\n\}\n\n\/\/ Todos los días del rango/, '    return [];\n  }\n}\n\n// Todos los días del rango'],
  ['M12 un blob sin operaciones inventa una fila', /return Array\.isArray\(j && j\.operaciones\) \? j\.operaciones : \[\];/, 'return (j && j.operaciones) || [{}];'],
  ['M13 `vistos` solo registra las del rango',     /      vistos\.add\(llave\(fila\.formHeaderiD\)\);\n      const fr =/, '      const fr ='],
  ['M14 `vistos` se llena despues de filtrar',     /      vistos\.add\(llave\(fila\.formHeaderiD\)\);/, ''],
  ['M15 el margen no se aplica',                   /const consultaDesde = addDias\(desde, -margen\);/, 'const consultaDesde = desde;'],
  ['M16 el margen suma en vez de restar',          /const consultaDesde = addDias\(desde, -margen\);/, 'const consultaDesde = addDias(desde, margen);'],
  ['M17 no se descarta lo de fuera del rango',     /if \(fr < desde \|\| fr > hasta\) \{ descartadas\+\+; continue; \}/, ''],
  ['M18 la dedupe por id se pierde',               /porDia\[fr\]\.set\(llave\(fila\.formHeaderiD\), fila\);/, 'porDia[fr].set(llave(fila.formHeaderiD) + Math.random(), fila);'],
  ['M19 rescatadas cuenta todo',                   /if \(ing && ing < desde\) rescatadas\+\+;/, 'rescatadas++;'],
  ['M29 el renombre se cuenta como cambio',        /\.replace\(\/\^transferencia cerrada\$\/, 'transferencia confirmada'\);/, ';'],
  ['M30 la etapa se compara sin normalizar',       /const ea = normEtapa\(previa && previa\.etapaOperacion\);/, 'const ea = String((previa && previa.etapaOperacion) || \'\');'],
  ['M31 no se mira el cambio de etapa',            /return \{ etapa: ea !== eb, cantidad: ca !== cb,/, 'return { etapa: false, cantidad: ca !== cb,'],
  ['M32 no se mira el cambio de cantidad',         /return \{ etapa: ea !== eb, cantidad: ca !== cb,/, 'return { etapa: ea !== eb, cantidad: false,'],
  ['M33 una cantidad ausente queda en NaN',        /const ca = Number\(\(previa && previa\.cantidadConfirmada\) \|\| 0\);/, 'const ca = Number(previa && previa.cantidadConfirmada);'],
  ['M34 la fusion no cuenta los cambios',          /      if \(c\.etapa\)    cambioEtapa\+\+;/, ''],
  ['M35 la muestra se queda sin tope',             /if \(\(c\.etapa \|\| c\.cantidad\) && muestra\.length < 3\) \{/, 'if (c.etapa || c.cantidad) {'],
  ['M36 la muestra junta tambien las que no cambiaron', /if \(\(c\.etapa \|\| c\.cantidad\) && muestra\.length < 3\)/, 'if (muestra.length < 3)'],
  ['M37 los espacios de mas rompen la comparacion', /\.toLowerCase\(\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\)/, '.toLowerCase()'],
  ['M21 la guarda deja pasar cualquier rango',     /if \(dias <= v\) return \{ ok: true, dias: dias, motivo: '' \};/, 'return { ok: true, dias: dias, motivo: \'\' };'],
  ['M22 la guarda bloquea tambien el diario',      /if \(dias <= v\) return/, 'if (false) return'],
  ['M23 basta cualquier bandera para pasar',       /if \(b\.indexOf\('--fusionar'\) >= 0 \|\| b\.indexOf\('--sobrescribir'\) >= 0\) return \{ ok: true, dias: dias, motivo: '' \};/, "if (b.length) return { ok: true, dias: dias, motivo: '' };"],
  ['M24 --sobrescribir ya no es una salida',       /\|\| b\.indexOf\('--sobrescribir'\) >= 0\) return/, ') return'],
  ['M25 --fusionar ya no es una salida',           /if \(b\.indexOf\('--fusionar'\) >= 0 \|\| /, 'if ('],
  ['M26 los dias del rango no cuentan el ultimo',  /return Math\.round\(\(d1 - d0\) \/ 86400000\) \+ 1;/, 'return Math.round((d1 - d0) / 86400000);'],
  ['M27 un rango al reves cuenta negativo',        /if \(!isFinite\(d0\) \|\| !isFinite\(d1\) \|\| d1 < d0\) return 0;/, 'if (!isFinite(d0) || !isFinite(d1)) return 0;'],
  ['M28 el motivo no dice como seguir',            /'  Para reprocesar sin perder nada:  --fusionar     \(conserva lo que el origen ya no trae\)\\n' \+/, "'' +"],
  ['M20 el peso de los tramos no se suma',         /    bytes    \+= \(r && r\.bytes\)    \|\| 0;/, '    bytes = (r && r.bytes) || 0;'],
  ['M29 el cliente es siempre el origen',          /  if \(o && !esRedtec\(o\)\) return o;\n  if \(d && !esRedtec\(d\)\) return d;/, '  if (o) return o;\n  if (d) return d;'],
  ['M30 el cliente es siempre el destino',         /  if \(o && !esRedtec\(o\)\) return o;/, '  if (d && !esRedtec(d)) return d;\n  if (o && !esRedtec(o)) return o;'],
  ['M31 cuenta por cliente filas que no cambiaron', /      if \(c\.etapa \|\| c\.cantidad\) \{\n        \/\/ El cliente se toma/, '      if (true) {\n        // El cliente se toma'],
  ['M32 el cliente sale de la fila guardada',      /        const cl = clienteDe\(nueva\);/, '        const cl = clienteDe(f);'],
  ['M33 el resumen por cliente ordena al reves',   /\}\)\)\.sort\(\(a, b\) => b\.total - a\.total \|\| a\.nombre\.localeCompare\(b\.nombre\)\);/, '})).sort((a, b) => a.total - b.total);'],
  ['M34 el empate no desempata alfabetico',        / \|\| a\.nombre\.localeCompare\(b\.nombre\)\);/, ');'],
  ['M35 el resumen no corta en el tope',           /return \{ lista: todos\.slice\(0, n\), resto: Math\.max\(0, todos\.length - n\) \};/, 'return { lista: todos, resto: 0 };'],
  ['M36 la cuenta por cliente no se acumula',      /        if \(c\.etapa\)    acc\.etapa\+\+;\n        if \(c\.cantidad\) acc\.cantidad\+\+;/, '        acc.etapa = 0; acc.cantidad = 0;']
];

async function mutar() {
  const fuente = fs.readFileSync(RUTA, 'utf8');
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(fuente)) { noAplican.push(nombre); continue; }
    const mutado = fuente.replace(busca, pone);
    if (mutado === fuente) { noAplican.push(nombre); continue; }
    let r;
    try { r = await correr(cargar(mutado)); } catch (e) { muertas++; continue; }
    if (r.fallos.length) muertas++; else vivas.push(nombre);
  }
  return { vivas, muertas, noAplican, total: MUTACIONES.length };
}

(async function () {
  const B = require(RUTA);
  const r = await correr(B);
  console.log('\nPruebas: ' + r.ok + ' pasan, ' + r.fallos.length + ' fallan');
  for (const f of r.fallos) console.log('  FALLA ' + f);

  if (!r.fallos.length || process.argv.indexOf('--mutaciones') >= 0) {
    const m = await mutar();
    console.log('\nMutaciones: ' + m.muertas + ' de ' + m.total + ' mueren');
    for (const n of m.noAplican) console.log('  NO APLICA  ' + n);
    for (const n of m.vivas)     console.log('  SOBREVIVE  ' + n);
    if (m.vivas.length || m.noAplican.length) process.exit(1);
  }
  process.exit(r.fallos.length ? 1 : 0);
})();
