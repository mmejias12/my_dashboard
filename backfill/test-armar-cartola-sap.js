// ============================================================================
//  backfill/test-armar-cartola-sap.js
//  Pruebas de armar-cartola-sap.js. No toca el storage: el cliente de Azure
//  entra por inyeccion y registra lo que se le pide escribir, para poder exigir
//  que el ensayo NO escriba nada. 09122026
//
//      node backfill/test-armar-cartola-sap.js
//      node backfill/test-armar-cartola-sap.js --ver
// ============================================================================
'use strict';

const M = require('./armar-cartola-sap.js');
const VER = process.argv.indexOf('--ver') >= 0;

let ok = 0, mal = 0;
function es(nom, got, esp) {
  const a = JSON.stringify(got), b = JSON.stringify(esp);
  if (a === b) ok++;
  else { mal++; console.log('FALLA  ' + nom + '\n   esperado ' + b + '\n   obtuvo   ' + a); }
}
function cierto(nom, v) { es(nom, !!v, true); }

// ====================================================== 1. guarda de escritura

/*  La cartola del portal es la UNICA fuente contra la que se puede contrastar
 *  lo que arma este script. Pisarla seria perderla. */
es('cartola-sap/ no pisa la del portal', M.pisaLaDelPortal('cartola-sap/', 'cartola/'), false);
cierto('el prefijo exacto si la pisa', M.pisaLaDelPortal('cartola/', 'cartola/'));
cierto('un prefijo DEBAJO de ella tambien la pisa', M.pisaLaDelPortal('cartola/sap/', 'cartola/'));
es('un prefijo que solo empieza parecido no la pisa',
  M.pisaLaDelPortal('cartolas/', 'cartola/'), false);

es('prefijo por defecto', (() => { const v = process.env.OS_CARTOLA_SAP_PREFIJO;
  delete process.env.OS_CARTOLA_SAP_PREFIJO; const r = M.prefijoSalida();
  if (v !== undefined) process.env.OS_CARTOLA_SAP_PREFIJO = v; return r; })(), 'cartola-sap/');
es('al prefijo le agrega la barra si falta', (() => {
  const v = process.env.OS_CARTOLA_SAP_PREFIJO; process.env.OS_CARTOLA_SAP_PREFIJO = 'otra';
  const r = M.prefijoSalida();
  if (v === undefined) delete process.env.OS_CARTOLA_SAP_PREFIJO; else process.env.OS_CARTOLA_SAP_PREFIJO = v;
  return r; })(), 'otra/');

es('mesSiguiente cruza el anio', M.mesSiguiente('2025-12'), '2026-01');
es('mesSiguiente normal', M.mesSiguiente('2026-09'), '2026-10');
es('mesSiguiente de enero', M.mesSiguiente('2026-01'), '2026-02');

// ====================================== 1b. cuando un mes esta completo

/*  Mirar si existe el blob del mes siguiente NO alcanza: el blob de 2026-12
 *  existe y viene vacio, y con esa regla noviembre se declaraba completo
 *  cuando su ultima semana todavia no se facturaba. Lo que prueba que un mes
 *  cerro es que la SERIE de periodos siguio despues de el. */
const MESES = new Set(['2026-10', '2026-11', '2026-12']);
es('un mes con periodos posteriores esta completo',
  M.estadoMes('2026-10', ['2026-10', '2026-11'], MESES), { completo: true, razon: null });
es('el ultimo mes de la serie NO esta completo, aunque exista el blob siguiente',
  M.estadoMes('2026-11', ['2026-10', '2026-11'], MESES),
  { completo: false, razon: 'la ultima semana del mes todavia no se factura' });
es('y si tampoco se leyo el blob siguiente, lo dice distinto',
  M.estadoMes('2026-11', ['2026-10', '2026-11'], new Set(['2026-11'])),
  { completo: false, razon: 'falta el blob de 2026-12' });
es('un mes del medio esta completo',
  M.estadoMes('2026-01', ['2026-01', '2026-02', '2026-03'], new Set(['2026-01', '2026-02'])).completo, true);
es('cruzando el anio tambien',
  M.estadoMes('2025-12', ['2025-12', '2026-01'], new Set(['2025-12', '2026-01'])).completo, true);
es('el ultimo mes cruzando el anio pide el blob de enero',
  M.estadoMes('2025-12', ['2025-12'], new Set(['2025-12'])).razon, 'falta el blob de 2026-01');

/*  EL CASO DE NOVIEMBRE 2026. La semana del 30-nov al 6-dic se factura el 7 de
 *  diciembre; la del 7 al 13 recien el 14. En esos siete dias noviembre esta
 *  completo de verdad y no hay todavia ningun tramo que arranque en diciembre.
 *  Un tramo que arranca en el mes y termina en el siguiente ya prueba que no
 *  queda semana por arrancar. */
es('un tramo que se pasa al mes siguiente cierra el mes',
  M.estadoMes('2026-11', ['2026-11'], MESES, '2026-12-06'), { completo: true, razon: null });
es('sin ese tramo, el mismo mes sigue incompleto',
  M.estadoMes('2026-11', ['2026-11'], MESES, '2026-11-29'),
  { completo: false, razon: 'la ultima semana del mes todavia no se factura' });
es('un tramo que termina el ultimo dia del mes NO lo cierra',
  M.estadoMes('2026-11', ['2026-11'], MESES, '2026-11-30').completo, false);
es('y sin dato de ultimo tramo tampoco',
  M.estadoMes('2026-11', ['2026-11'], MESES, '').completo, false);
es('el desborde tambien vale cruzando el anio',
  M.estadoMes('2026-12', ['2026-12'], new Set(['2026-12']), '2027-01-03').completo, true);

// ================================================================== 2. el TC

/*  LA UF NO SE INVENTA. Una tarifa calculada con un TC supuesto se ve igual de
 *  bien que una correcta, y es peor que no tenerla. */
es('TC desde Comments en formato es-CL',
  M.sacarTC({ Comments: 'FACTURACION SEMANA 45  TC: 39.280,15' }), 39280.15);
es('TC sin separador de miles', M.sacarTC({ Comments: 'TC: 39280,15' }), 39280.15);
es('TC entero', M.sacarTC({ Comments: 'TC 39280' }), 39280);
es('TC desde JournalMemo', M.sacarTC({ JournalMemo: 'cobro TC: 1.234,56' }), 1234.56);
es('sin TC devuelve null', M.sacarTC({ Comments: 'FACTURACION SEMANA 45' }), null);
es('sin campos de texto devuelve null', M.sacarTC({}), null);
es('TC cero no sirve', M.sacarTC({ Comments: 'TC: 0' }), null);
/*  En CLP, DocRate no es un TC de UF: suele venir en 0 o 1. */
es('DocRate en CLP no se toma por TC', M.sacarTC({ DocCurrency: 'CLP', DocRate: 1 }), null);
es('DocRate en otra moneda si sirve', M.sacarTC({ DocCurrency: 'USD', DocRate: 950 }), 950);
es('DocRate en 1 no sirve ni en otra moneda', M.sacarTC({ DocCurrency: 'USD', DocRate: 1 }), null);
es('Comments manda sobre DocRate',
  M.sacarTC({ Comments: 'TC: 39.280,15', DocCurrency: 'USD', DocRate: 950 }), 39280.15);

// ============== 2b. el separador decimal, que fue un defecto en produccion

/*  DEFECTO REAL, 3-dic-2026. El TC viene escrito de dos formas en los
 *  documentos de SAP: "40.883" en unos y "40926.41" en otros. La version
 *  anterior quitaba todos los puntos por considerarlos separadores de miles,
 *  asi que leyo 40926.41 como 4.092.641 y dejo 813 de 1.024 filas de
 *  septiembre con la UF cien veces mas chica. Los pesos nunca se vieron
 *  afectados, pero una UF equivocada se ve igual de bien que una correcta. */
es('punto decimal, que es el caso que fallaba', M.sacarTC({ Comments: 'TC: 40926.41' }), 40926.41);
es('punto como separador de miles', M.sacarTC({ Comments: 'TC: 40.883' }), 40883);
es('coma decimal con miles en punto', M.sacarTC({ Comments: 'TC: 40.926,41' }), 40926.41);
es('formato en-US, miles en coma', M.sacarTC({ Comments: 'TC: 40,926.41' }), 40926.41);
es('coma decimal sin miles', M.sacarTC({ Comments: 'TC: 40926,41' }), 40926.41);
es('sin separador alguno', M.sacarTC({ Comments: 'TC: 40883' }), 40883);
es('los cinco TC reales de septiembre de 2026',
  ['40.883', '40926.41', '40983.58', '41040.82', '41098.15'].map(x => M.sacarTC({ Comments: 'TC: ' + x })),
  [40883, 40926.41, 40983.58, 41040.82, 41098.15]);

es('normalizarNumero: un decimal', M.normalizarNumero('40926.41'), 40926.41);
es('normalizarNumero: tres digitos despues del punto son miles', M.normalizarNumero('40.883'), 40883);
es('normalizarNumero: varios puntos son miles', M.normalizarNumero('1.234.567'), 1234567);
es('normalizarNumero: el ultimo separador manda', M.normalizarNumero('1.234.567,89'), 1234567.89);
es('normalizarNumero: y al reves tambien', M.normalizarNumero('1,234,567.89'), 1234567.89);
es('normalizarNumero: entero pelado', M.normalizarNumero('40883'), 40883);
/*  Con el separador REPETIDO, la regla es "miles" aunque al ultimo lo sigan dos
 *  digitos: 1.234.56 no es un numero bien escrito en ninguna convencion, y
 *  adivinarle un decimal seria inventar. Queda documentado por esta prueba. */
es('normalizarNumero: separador repetido es miles aunque sigan dos digitos',
  M.normalizarNumero('1.234.56'), 123456);
es('normalizarNumero: y con coma igual', M.normalizarNumero('1,234,56'), 123456);
es('normalizarNumero: un decimal de un digito', M.normalizarNumero('40883.5'), 40883.5);
cierto('normalizarNumero: texto que no es numero', Number.isNaN(M.normalizarNumero('abc')));
cierto('normalizarNumero: vacio', Number.isNaN(M.normalizarNumero('')));
cierto('normalizarNumero: null', Number.isNaN(M.normalizarNumero(null)));

// ======================= 2c. el chequeo que habria delatado el defecto

/*  Una semana de facturacion tiene UN TC. Dos valores con diferencia de escala
 *  en el mismo periodo son la huella exacta de un numero mal leido. */
const rtc = M.revisarTC([
  { periodoDesde: '2026-09-07', tc: 40883 },
  { periodoDesde: '2026-09-07', tc: 4092641 },
  { periodoDesde: '2026-09-14', tc: 40983.58 },
  { periodoDesde: '2026-09-21', tc: 41040.82 },
  { periodoDesde: '2026-09-21', tc: 41040.90 }
]);
es('encuentra el periodo con diferencia de escala',
  rtc.escalas.map(c => c.periodo), ['2026-09-07']);
es('y dice cuantas veces', rtc.escalas[0].razon, 100.11);
es('el periodo con dos TC parecidos no es diferencia de escala',
  rtc.varios.map(c => c.periodo), ['2026-09-21']);
es('un periodo con un solo TC no se reporta',
  M.revisarTC([{ periodoDesde: '2026-09-14', tc: 40983.58 }]), { varios: [], escalas: [] });
es('las filas sin TC no molestan',
  M.revisarTC([{ periodoDesde: '2026-09-14', tc: null }, { periodoDesde: '2026-09-14', tc: 40983.58 }]),
  { varios: [], escalas: [] });
es('sin filas', M.revisarTC([]), { varios: [], escalas: [] });

// ========================================================== 3. los conceptos

/*  El nombre del concepto sale de los datos y no de una tabla escrita a mano:
 *  SERV-DIAS-PALLET viene con dos escrituras y no puede partirse en dos. */
const mapa = M.mapaConceptos({
  'SERV-DIAS-PALLET': { 'ARRIENDO DIAS PALLET': 266, 'DIAS PALLET ARRIENDO': 4 },
  'SERV-DEV': { 'DEVOLUCION': 21 },
  'SERV-X': {}
});
es('gana la descripcion mas usada', mapa['SERV-DIAS-PALLET'].nombre, 'ARRIENDO DIAS PALLET');
es('la otra escritura queda anotada', mapa['SERV-DIAS-PALLET'].alternativas, ['DIAS PALLET ARRIENDO']);
es('un item con una sola descripcion no tiene alternativas', mapa['SERV-DEV'].alternativas, []);
es('un item sin descripcion cae a su codigo', mapa['SERV-X'].nombre, 'SERV-X');
/*  Empate: se resuelve alfabeticamente para que dos corridas den lo mismo. */
es('el empate se resuelve estable',
  M.mapaConceptos({ X: { 'ZETA': 5, 'ALFA': 5 } })['X'].nombre, 'ALFA');

// =============================================== 4. juntar lineas de la OV

function lin(o) {
  return Object.assign({ DocEntry: 1, LineNum: 0, CardCode: 'C1', CardName: 'Cliente 1',
    ItemCode: 'SERV-DIAS-PALLET', ItemDescription: 'ARRIENDO DIAS PALLET',
    Quantity: 10, Price: 500, LineTotal: 5000, Cancelled: 'tNO',
    U_HX_PeriodoDesde: '2026-11-02', U_HX_PeriodoHasta: '2026-11-08',
    Comments: 'TC: 39.280,15' }, o);
}

/*  Dos lineas del MISMO item en el MISMO documento son un solo concepto
 *  cobrado: en la cartola van en una fila. */
let est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({ LineNum: 0, LineTotal: 3000, Quantity: 6 }),
                         lin({ LineNum: 1, LineTotal: 2000, Quantity: 4 })] }, est, false);
es('dos lineas del mismo item en un documento se juntan', est.lineas.length, 1);
es('y se suman', [est.lineas[0].netoCLP, est.lineas[0].cantidad], [5000, 10]);

/*  Dos items distintos son dos conceptos. */
est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({ LineNum: 0 }),
                         lin({ LineNum: 1, ItemCode: 'SERV-TRANSFERENCIAS', ItemDescription: 'TRANSFERENCIA' })] }, est, false);
es('dos items distintos son dos filas', est.lineas.length, 2);

/*  El extractor pagina: la misma linea puede venir dos veces. */
est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({}), lin({})] }, est, false);
es('la linea repetida por paginacion no suma dos veces', est.lineas[0].netoCLP, 5000);

/*  Una OV anulada no se cobro nunca. */
est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({ DocEntry: 9, Cancelled: 'tYES' })] }, est, false);
es('el anulado no entra a la cartola', est.lineas.length, 0);
es('pero queda contado', [est.anulados.size, est.lineasAnuladas], [1, 1]);

est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({ DocEntry: 9, Cancelled: 'tYES' })] }, est, true);
es('con --con-anulados si entra', est.lineas.length, 1);
cierto('y queda marcado como anulado', est.lineas[0].anulado === true);

/*  Sin periodo declarado no hay semana a la que asignar el cobro. */
est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({ U_HX_PeriodoDesde: null, U_HX_PeriodoHasta: null, LineTotal: 7777 })] }, est, false);
es('la linea sin periodo no entra', est.lineas.length, 0);
es('y se informa con su plata', [est.sinPeriodo, est.sinPeriodoCLP], [1, 7777]);

est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({}), lin({ DocEntry: 2, Comments: 'sin tipo de cambio' })] }, est, false);
es('se cuenta en cuantas lineas falta el TC', [est.conTC, est.sinTC], [1, 1]);

/*  Mismo item, mismo periodo, DOS clientes: son dos filas de cartola. */
est = M.nuevoEstado();
M.juntarLineas({ filas: [lin({ DocEntry: 1, CardCode: 'C1' }), lin({ DocEntry: 2, CardCode: 'C2' })] }, est, false);
es('dos clientes son dos filas', est.lineas.length, 2);

es('un blob vacio no revienta', (() => { const e = M.nuevoEstado(); M.juntarLineas({ filas: [] }, e, false); return e.lineas.length; })(), 0);

// ===================================================== 5. la fila de cartola

const fila = M.aFila({
  periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', cardCode: 'C1', cardName: 'Cliente 1',
  itemCode: 'SERV-DIAS-PALLET', cantidad: 100, netoCLP: 50000, precioCLP: 500,
  tc: 39280.15, docEntry: 1, docNum: 5001, folio: 'F-1'
}, { 'SERV-DIAS-PALLET': { nombre: 'ARRIENDO DIAS PALLET', alternativas: [] } });
es('la fila usa el primer dia del periodo como fecha', fila.fecha, '2026-11-02');
es('conserva el periodo completo', [fila.periodoDesde, fila.periodoHasta], ['2026-11-02', '2026-11-08']);
es('la clave de semana es el dia, no un numero ISO inventado', fila.semanaClave, '2026-11-02');
es('el concepto sale del mapa', fila.operacion, 'ARRIENDO DIAS PALLET');
es('el neto es el LineTotal, sin tocar IVA', fila.netoCLP, 50000);
es('la tarifa en UF es el precio partido por el TC', fila.tarifaUF, 0.012729);
es('el neto en UF es el neto partido por el TC', fila.netoUF, 1.2729);
es('deja la trazabilidad al documento', [fila.docEntry, fila.docNum, fila.folio], [1, 5001, 'F-1']);

const sinTC = M.aFila({ periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', cardCode: 'C1',
  itemCode: 'X', cantidad: 1, netoCLP: 100, precioCLP: 100, tc: null, docEntry: 1 }, {});
es('sin TC la UF queda en null y no en cero', [sinTC.tarifaUF, sinTC.netoUF], [null, null]);
es('sin mapa el concepto cae al codigo del item', sinTC.operacion, 'X');

const sinPrecio = M.aFila({ periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', cardCode: 'C1',
  itemCode: 'X', cantidad: 1, netoCLP: 100, precioCLP: null, tc: 39280.15, docEntry: 1 }, {});
es('sin precio no hay tarifa en UF, pero si neto en UF',
  [sinPrecio.tarifaUF, sinPrecio.netoUF !== null], [null, true]);

/*  COMPENSACION LOGISTICA trae cantidades con decimales. No se redondean a
 *  entero: se guardan con tres decimales. */
const dec = M.aFila({ periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', cardCode: 'C1',
  itemCode: 'SERV-COMP-LOGI', cantidad: 8365.8461, netoCLP: 10, precioCLP: null, tc: null, docEntry: 1 }, {});
es('la cantidad con decimales se conserva', dec.cantidad, 8365.846);

// ============================================= 6. el mes al que pertenece

/*  Una semana que arranca el 26 de octubre es cobro de OCTUBRE, aunque su OV
 *  se emita en noviembre. Agrupar por la fecha del documento la mandaria al
 *  mes equivocado, que es justo el error que descuadra la vista mensual. */
const g = M.porMes([
  { periodoDesde: '2026-10-26', netoCLP: 1 },
  { periodoDesde: '2026-11-02', netoCLP: 1 },
  { periodoDesde: '2026-10-05', netoCLP: 1 }
]);
es('agrupa por el mes en que ARRANCA el periodo', Object.keys(g).sort(), ['2026-10', '2026-11']);
es('la semana a caballo queda en octubre', g['2026-10'].length, 2);

const blob = M.armarBlob('2026-11', [
  { periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', cardCode: 'C1', operacion: 'ARRIENDO DIAS PALLET', netoCLP: 100, netoUF: 1 },
  { periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', cardCode: 'C2', operacion: 'ARRIENDO DIAS PALLET', netoCLP: 200, netoUF: null },
  { periodoDesde: '2026-11-09', periodoHasta: '2026-11-15', cardCode: 'C1', operacion: 'TRANSFERENCIA', netoCLP: 50, netoUF: 1 }
], true, 'redtec-os-sap/orders');
es('el blob declara el grano', blob.grano, 'semanal');
es('cuenta filas, periodos y clientes', [blob._filas, blob._periodos, blob._clientes], [3, 2, 2]);
es('suma el neto del mes', blob._neto_clp, 350);
es('cuenta los conceptos', blob._conceptos, { 'ARRIENDO DIAS PALLET': 2, 'TRANSFERENCIA': 1 });
es('cuenta las filas sin UF', blob._filas_sin_uf, 1);
es('declara si el mes esta completo', blob._completo, true);
es('declara el rango real', [blob.desde, blob.hasta], ['2026-11-02', '2026-11-15']);

// ================================== 7. main() completa, storage de mentira

function ov(o) {
  return Object.assign({ CardCode: 'C1', CardName: 'Cliente 1', LineNum: 0,
    ItemCode: 'SERV-DIAS-PALLET', ItemDescription: 'ARRIENDO DIAS PALLET',
    Quantity: 100, Price: 500, Cancelled: 'tNO', Comments: 'TC: 39.280,15' }, o);
}
const SAP = {
  'orders/2026-09.json': { mes: '2026-09', filas: [
    ov({ DocEntry: 901, DocNum: 5901, DocDate: '2026-09-08', LineTotal: 50000,
         U_HX_PeriodoDesde: '2026-09-01', U_HX_PeriodoHasta: '2026-09-07' }) ]},
  'orders/2026-10.json': { mes: '2026-10', filas: [
    ov({ DocEntry: 1001, DocNum: 6001, DocDate: '2026-10-06', LineTotal: 60000,
         U_HX_PeriodoDesde: '2026-09-28', U_HX_PeriodoHasta: '2026-10-04' }),
    ov({ DocEntry: 1002, DocNum: 6002, DocDate: '2026-10-13', LineNum: 0, LineTotal: 30000,
         U_HX_PeriodoDesde: '2026-10-05', U_HX_PeriodoHasta: '2026-10-11' }),
    ov({ DocEntry: 1002, DocNum: 6002, DocDate: '2026-10-13', LineNum: 1, LineTotal: 20000,
         U_HX_PeriodoDesde: '2026-10-05', U_HX_PeriodoHasta: '2026-10-11' }),
    ov({ DocEntry: 1002, DocNum: 6002, DocDate: '2026-10-13', LineNum: 2, LineTotal: 10000,
         ItemCode: 'SERV-TRANSFERENCIAS', ItemDescription: 'TRANSFERENCIA',
         U_HX_PeriodoDesde: '2026-10-05', U_HX_PeriodoHasta: '2026-10-11' }),
    ov({ DocEntry: 1003, DocNum: 6003, DocDate: '2026-10-20', LineTotal: 99999, Cancelled: 'tYES',
         U_HX_PeriodoDesde: '2026-10-12', U_HX_PeriodoHasta: '2026-10-18' }),
    ov({ DocEntry: 1004, DocNum: 6004, DocDate: '2026-10-20', LineTotal: 7777,
         U_HX_PeriodoDesde: null, U_HX_PeriodoHasta: null }) ]},
  'orders/2026-11.json': { mes: '2026-11', filas: [
    ov({ DocEntry: 1101, DocNum: 7001, DocDate: '2026-11-02', LineTotal: 70000,
         U_HX_PeriodoDesde: '2026-10-26', U_HX_PeriodoHasta: '2026-11-01' }),
    ov({ DocEntry: 1102, DocNum: 7002, DocDate: '2026-11-09', CardCode: 'C2', LineTotal: 80000,
         Comments: '', U_HX_PeriodoDesde: '2026-11-02', U_HX_PeriodoHasta: '2026-11-08' }),
    ov({ DocEntry: 1103, DocNum: 7003, DocDate: '2026-11-16', LineTotal: 5000,
         ItemDescription: 'DIAS PALLET ARRIENDO',
         U_HX_PeriodoDesde: '2026-11-09', U_HX_PeriodoHasta: '2026-11-15' }) ]}
};

function fakeDe(sap) {
  const escritos = [];
  const cli = { fromConnectionString() { return { getContainerClient(cont) {
    const esSap = cont === 'redtec-os-sap';
    return {
      listBlobsFlat({ prefix }) {
        const n = esSap ? Object.keys(sap).filter(x => x.indexOf(prefix) === 0) : [];
        return { [Symbol.asyncIterator]() { let i = 0; return { next: async () =>
          i < n.length ? { value: { name: n[i++] }, done: false } : { value: undefined, done: true } }; } };
      },
      getBlobClient(ruta) { return { async downloadToBuffer() {
        if (!sap[ruta]) { const e = new Error('no existe'); e.statusCode = 404; e.code = 'BlobNotFound'; throw e; }
        return Buffer.from(JSON.stringify(sap[ruta]), 'utf8');
      } }; },
      getBlockBlobClient(ruta) { return { async upload(body) {
        escritos.push({ cont, ruta, body: JSON.parse(body) }); return {};
      } }; }
    };
  } }; } };
  return { cli, escritos };
}

async function corrida(args, sap) {
  const f = fakeDe(sap || SAP);
  const argvViejo = process.argv, logViejo = console.log, connViejo = process.env.OS_STORAGE_CONN;
  const salida = [];
  process.argv = [argvViejo[0], argvViejo[1]].concat(args);
  process.env.OS_STORAGE_CONN = 'de-mentira-el-cliente-va-inyectado';
  console.log = (...a) => salida.push(a.join(' '));
  try { await M.main({ BlobServiceClient: f.cli }); }
  finally { process.argv = argvViejo; console.log = logViejo; process.env.OS_STORAGE_CONN = connViejo; }
  return { texto: salida.join('\n'), escritos: f.escritos };
}

(async () => {
  const ensayo = await corrida(['--desde=2026-09', '--hasta=2026-10']);
  if (VER) { console.log('\n----- ensayo -----'); console.log(ensayo.texto); }

  es('EL ENSAYO NO ESCRIBE NADA', ensayo.escritos.length, 0);
  cierto('y lo dice', /ENSAYO: no escribe/.test(ensayo.texto));
  cierto('dice cuantos blobs escribiria', /Se escribirian 2 blobs/.test(ensayo.texto));

  cierto('imprime el mapa de conceptos sacado de los datos',
    /SERV-DIAS-PALLET\s+ARRIENDO DIAS PALLET\s+\(tambien escrito: DIAS PALLET ARRIENDO\)/.test(ensayo.texto));
  cierto('el item con una sola descripcion no muestra alternativas',
    /SERV-TRANSFERENCIAS\s+TRANSFERENCIA\s*$/m.test(ensayo.texto));

  /*  2026-09 junta la semana del 1-sep y la del 28-sep (cuya OV esta en el blob
   *  de octubre): $50.000 + $60.000. */
  cierto('septiembre junta la semana cuya OV se emitio en octubre',
    /2026-09\s+2\s+2\s+1\s+\$110\.000\s+completo/.test(ensayo.texto));
  /*  2026-10 junta la semana del 5-oct ($50.000 de dos lineas del mismo item +
   *  $10.000 de transferencia) y la del 26-oct, cuya OV esta en noviembre. */
  cierto('octubre junta la semana a caballo del fin de mes',
    /2026-10\s+3\s+2\s+1\s+\$130\.000\s+completo/.test(ensayo.texto));
  cierto('noviembre queda fuera del rango pedido',
    /2026-11[^\n]*fuera del rango pedido/.test(ensayo.texto));

  /*  Con UN elemento el verbo tiene que concordar: "Excluido: 1 documento",
   *  no "Excluidos: 1 documento". La version anterior de esta prueba dejaba
   *  fijado el error en vez de delatarlo. */
  cierto('informa el documento anulado excluido, concordando en singular',
    /Excluido: 1 documento anulado \(1 linea\)/.test(ensayo.texto));
  cierto('y no en plural', !/Excluidos: 1 /.test(ensayo.texto));
  cierto('informa la linea sin periodo con su plata y concordando',
    /1 linea por \$7\.777 sin U_HX_PeriodoDesde\/Hasta: no entra a la cartola/.test(ensayo.texto));
  cierto('informa en cuantas lineas falta el TC', /1 de 8 lineas sin TC/.test(ensayo.texto));
  es('no imprime el valor de la credencial',
    /de-mentira-el-cliente-va-inyectado/.test(ensayo.texto), false);

  // --------------------------------------------------- escribir de verdad
  const real = await corrida(['--desde=2026-09', '--hasta=2026-10', '--escribir']);
  if (VER) { console.log('\n----- escritura -----'); console.log(real.texto); }
  es('escribe un blob por mes completo', real.escritos.length, 2);
  es('y en el prefijo cartola-sap/, NUNCA en cartola/',
    real.escritos.map(e => e.ruta).sort(), ['cartola-sap/2026-09.json', 'cartola-sap/2026-10.json']);
  es('escribe en el contenedor de cartola',
    [...new Set(real.escritos.map(e => e.cont))], ['redtec-os-cartola']);
  cierto('ningun blob escrito cae bajo cartola/',
    real.escritos.every(e => e.ruta.indexOf('cartola/') !== 0));

  const oct = real.escritos.find(e => e.ruta.indexOf('2026-10') >= 0).body;
  es('el blob de octubre declara el grano semanal', oct.grano, 'semanal');
  es('trae las tres filas del mes', oct._filas, 3);
  es('con el neto del mes', oct._neto_clp, 130000);
  es('los dos conceptos', oct._conceptos, { 'ARRIENDO DIAS PALLET': 2, 'TRANSFERENCIA': 1 });
  cierto('la semana a caballo quedo en octubre',
    oct.filas.some(f => f.periodoDesde === '2026-10-26' && f.periodoHasta === '2026-11-01'));
  cierto('las dos lineas del mismo item quedaron en una fila de $50.000',
    oct.filas.some(f => f.periodoDesde === '2026-10-05' && f.operacion === 'ARRIENDO DIAS PALLET' && f.netoCLP === 50000));
  cierto('ninguna fila escrita es un documento anulado',
    oct.filas.every(f => !f.anulado));
  cierto('las filas vienen ordenadas por periodo',
    oct.filas.map(f => f.periodoDesde).join() === oct.filas.map(f => f.periodoDesde).slice().sort().join());
  cierto('la fila trae la trazabilidad al documento',
    oct.filas.every(f => f.docEntry != null && f.docNum != null));

  // ------------------------------------------- un mes incompleto no se escribe
  /*  Primero sin el blob de diciembre: la razon es que falta el archivo. */
  const nov = await corrida(['--mes=2026-11', '--escribir']);
  if (VER) { console.log('\n----- noviembre incompleto -----'); console.log(nov.texto); }
  cierto('noviembre se marca incompleto porque falta el blob de diciembre',
    /2026-11[^\n]*INCOMPLETO, falta el blob de 2026-12/.test(nov.texto));

  /*  Y ahora el caso REAL: el blob de diciembre existe pero viene vacio porque
   *  la semana que arranca el 30 de noviembre todavia no se facturo. Con la
   *  regla vieja noviembre se declaraba completo. */
  const SAP_DIC = Object.assign({}, SAP, { 'orders/2026-12.json': { mes: '2026-12', filas: [] } });
  /*  Mismo blob vacio de diciembre, pero con la semana del 30 de noviembre ya
   *  facturada: ahi noviembre SI esta completo aunque nada arranque en diciembre. */
  const SAP_CIERRA = Object.assign({}, SAP, {
    'orders/2026-11.json': { mes: '2026-11', filas: SAP['orders/2026-11.json'].filas.concat([
      ov({ DocEntry: 1199, DocNum: 7099, DocDate: '2026-12-07', LineTotal: 90000,
           U_HX_PeriodoDesde: '2026-11-30', U_HX_PeriodoHasta: '2026-12-06' })]) },
    'orders/2026-12.json': { mes: '2026-12', filas: [] } });
  const novVacio = await corrida(['--mes=2026-11', '--escribir'], SAP_DIC);
  if (VER) { console.log('\n----- diciembre vacio -----'); console.log(novVacio.texto); }
  cierto('el blob siguiente vacio NO alcanza para declarar el mes completo',
    /2026-11[^\n]*INCOMPLETO, la ultima semana del mes todavia no se factura/.test(novVacio.texto));
  es('y tampoco se escribe', novVacio.escritos.length, 0);

  const novCierra = await corrida(['--mes=2026-11', '--escribir'], SAP_CIERRA);
  if (VER) { console.log('\n----- noviembre cerrado por desborde -----'); console.log(novCierra.texto); }
  cierto('con la semana que se pasa a diciembre, noviembre queda completo',
    /2026-11[^\n]*completo/.test(novCierra.texto));
  es('y SI se escribe', novCierra.escritos.length, 1);
  es('marcado como completo', novCierra.escritos[0].body._completo, true);
  es('y NO se escribe', nov.escritos.length, 0);
  cierto('y dice como forzarlo', /Para escribirlos igual: --parciales/.test(nov.texto));
  cierto('con un solo mes incompleto el verbo va en singular',
    /No se escribe 1 mes incompleto: 2026-11/.test(nov.texto));
  cierto('y no en plural', !/No se escriben 1 /.test(nov.texto));

  const unoSolo = await corrida(['--mes=2026-11', '--parciales']);
  cierto('con un solo blob el verbo va en singular',
    /Se escribiria 1 blob en/.test(unoSolo.texto));
  cierto('y no en plural', !/Se escribirian 1 /.test(unoSolo.texto));

  const novForzado = await corrida(['--mes=2026-11', '--escribir', '--parciales']);
  es('con --parciales si se escribe', novForzado.escritos.length, 1);
  es('pero el blob queda marcado como incompleto',
    novForzado.escritos[0].body._completo, false);

  // --------------------------------------------------------- con anulados
  const conAn = await corrida(['--mes=2026-10', '--escribir', '--con-anulados']);
  const oct2 = conAn.escritos.find(e => e.ruta.indexOf('2026-10') >= 0).body;
  es('con --con-anulados entra una fila mas', oct2._filas, 4);
  cierto('y viene marcada', oct2.filas.some(f => f.anulado === true));
  cierto('lo dice en la salida, concordando en singular',
    /INCLUIDO: 1 documento anulado/.test(conAn.texto));
  cierto('y no en plural', !/INCLUIDOS: 1 /.test(conAn.texto));

  // ------------------- el chequeo de TC, disparado con datos incoherentes
  /*  Reproduce la huella del defecto del separador decimal: dos TC con
   *  diferencia de escala dentro de la MISMA semana. Aunque el parser ya lee
   *  bien las dos formas, si el documento trae el valor ya escalado el script
   *  tiene que gritarlo en vez de emitir una UF que se ve bien y no lo es. */
  const SAP_TC = { 'orders/2026-10.json': { mes: '2026-10', filas: [
      ov({ DocEntry: 2001, DocNum: 8001, DocDate: '2026-10-13', LineTotal: 1000,
           Comments: 'FACTURACION SEMANA 41 TC: 40.883',
           U_HX_PeriodoDesde: '2026-10-05', U_HX_PeriodoHasta: '2026-10-11' }),
      ov({ DocEntry: 2002, DocNum: 8002, DocDate: '2026-10-13', LineTotal: 2000,
           Comments: 'FACTURACION SEMANA 41 TC: 4092641',
           U_HX_PeriodoDesde: '2026-10-05', U_HX_PeriodoHasta: '2026-10-11' })
    ]},
    'orders/2026-11.json': { mes: '2026-11', filas: [
      ov({ DocEntry: 2003, DocNum: 8003, DocDate: '2026-11-09', LineTotal: 3000,
           Comments: 'TC: 41.098',
           U_HX_PeriodoDesde: '2026-11-02', U_HX_PeriodoHasta: '2026-11-08' })
    ]}};
  const tcRaro = await corrida(['--mes=2026-10'], SAP_TC);
  if (VER) { console.log('\n----- TC incoherente -----'); console.log(tcRaro.texto); }
  cierto('grita cuando dos TC de la misma semana difieren en escala',
    /TC CON DIFERENCIA DE ESCALA EN EL MISMO PERIODO/.test(tcRaro.texto));
  cierto('nombra el periodo y los dos valores',
    /2026-10-05\s+40883\s+y\s+4092641\s+\(100,11 veces\)/.test(tcRaro.texto));
  cierto('la razon va en formato es-CL como el resto de la salida',
    !/\(100\.11 veces\)/.test(tcRaro.texto));
  cierto('aclara que los pesos no estan afectados',
    /Los pesos si: salen de LineTotal/.test(tcRaro.texto));
  cierto('y no lo confunde con dos TC parecidos',
    !/sin diferencia de escala/.test(tcRaro.texto));

  const tcSano = await corrida(['--mes=2026-11'], SAP_TC);
  cierto('con un solo TC por semana no dice nada',
    !/DIFERENCIA DE ESCALA/.test(tcSano.texto));

  // ---------------------------- la guarda de escritura, disparada de verdad
  /*  Si alguien apunta el prefijo de salida a la cartola del portal, el script
   *  tiene que negarse ANTES de leer siquiera. Sin esta prueba la guarda es
   *  codigo que nunca corre. */
  async function corridaConPrefijo(pref, args) {
    const f = fakeDe(SAP);
    const argvViejo = process.argv, logViejo = console.log, errViejo = console.error;
    const exitViejo = process.exit, connViejo = process.env.OS_STORAGE_CONN;
    const prefViejo = process.env.OS_CARTOLA_SAP_PREFIJO;
    const salida = [];
    process.argv = [argvViejo[0], argvViejo[1]].concat(args);
    process.env.OS_STORAGE_CONN = 'de-mentira';
    process.env.OS_CARTOLA_SAP_PREFIJO = pref;
    console.log = (...a) => salida.push(a.join(' '));
    console.error = (...a) => salida.push(a.join(' '));
    let codigo = 0;
    process.exit = (c) => { codigo = c; const e = new Error('__exit__'); e.__exit = true; throw e; };
    try { await M.main({ BlobServiceClient: f.cli }); }
    catch (e) { if (!e.__exit) throw e; }
    finally {
      process.argv = argvViejo; console.log = logViejo; console.error = errViejo;
      process.exit = exitViejo; process.env.OS_STORAGE_CONN = connViejo;
      if (prefViejo === undefined) delete process.env.OS_CARTOLA_SAP_PREFIJO;
      else process.env.OS_CARTOLA_SAP_PREFIJO = prefViejo;
    }
    return { texto: salida.join('\n'), escritos: f.escritos, codigo };
  }

  const pisa = await corridaConPrefijo('cartola/', ['--mes=2026-10', '--escribir']);
  es('apuntar la salida a la cartola del portal termina en error', pisa.codigo, 1);
  es('y no escribe nada', pisa.escritos.length, 0);
  cierto('y dice por que', /pisa la cartola del portal/.test(pisa.texto));
  cierto('se niega antes de leer', !/CONCEPTOS/.test(pisa.texto));

  const debajo = await corridaConPrefijo('cartola/sap/', ['--mes=2026-10', '--escribir']);
  es('un prefijo DEBAJO del portal tambien se rechaza', debajo.codigo, 1);
  es('y tampoco escribe', debajo.escritos.length, 0);

  const otro = await corridaConPrefijo('cartola-sap-v2/', ['--mes=2026-10', '--escribir', '--parciales']);
  es('un prefijo propio si se acepta', otro.codigo, 0);
  cierto('y escribe ahi', otro.escritos.every(e => e.ruta.indexOf('cartola-sap-v2/') === 0));

  // ------------------------------- que no escriba nada mas que lo que dice
  const src = require('fs').readFileSync(require('path').join(__dirname, 'armar-cartola-sap.js'), 'utf8');
  const sinCom = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const prohibido of ['deleteBlob', 'setMetadata', 'writeFileSync', 'appendFile', 'unlink'])
    es('el codigo no usa ' + prohibido, sinCom.indexOf(prohibido) >= 0, false);
  es('solo hay UN punto de escritura en el codigo',
    (sinCom.match(/getBlockBlobClient/g) || []).length, 1);
  cierto('el codigo nunca imprime el valor de OS_STORAGE_CONN',
    sinCom.indexOf('OS_STORAGE_CONN') >= 0 &&
    !/console\.[a-z]+\([^)]*process\.env\.OS_STORAGE_CONN/.test(sinCom));
  cierto('el codigo no trae ninguna credencial escrita a mano',
    !/(password|contrasena|secret|client_secret)\s*[:=]\s*['"][^'"]+['"]/i.test(sinCom));
  cierto('el prefijo de salida por defecto no es el del portal',
    /'cartola-sap\/'/.test(sinCom) && !/OS_CARTOLA_SAP_PREFIJO \|\| 'cartola\/'/.test(sinCom));

  console.log('\n' + ok + ' pruebas OK' + (mal ? '   ' + mal + ' FALLAN' : ''));
  process.exit(mal ? 1 : 0);
})().catch(e => { console.error('la suite revento: ' + (e && e.stack || e)); process.exit(1); });
