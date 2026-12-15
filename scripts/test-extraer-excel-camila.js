#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/test-extraer-excel-camila.js
 *  Pruebas de las partes puras del extractor. No toca el storage.
 *      node scripts/test-extraer-excel-camila.js
 * ------------------------------------------------------------------------- */
'use strict';

const x = require('./extraer-excel-camila.js');

let ok = 0, mal = 0;
function es(nom, got, esp) {
  const a = JSON.stringify(got), b = JSON.stringify(esp);
  if (a === b) ok++; else { mal++; console.log('FALLA  ' + nom + '\n   esperado ' + b + '\n   obtuvo   ' + a); }
}
const cierto = (nom, v) => es(nom, !!v, true);

console.log('\nMESES Y FECHAS');
es('un solo mes', x.mesesEntre('2026-03', '2026-03'), ['2026-03']);
es('el anio completo', x.mesesEntre('2026-01', '2026-12').length, 12);
es('cruza el anio', x.mesesEntre('2026-11', '2027-01'), ['2026-11', '2026-12', '2027-01']);
es('al reves da vacio', x.mesesEntre('2026-06', '2026-01'), []);

/*  El ultimo dia se calcula, no se escribe: un 30 fijo pierde el 31 de enero y
 *  un 31 fijo inventa el 31 de febrero. */
es('enero termina el 31', x.ultimoDia('2026-01'), '2026-01-31');
es('abril termina el 30', x.ultimoDia('2026-04'), '2026-04-30');
es('febrero normal termina el 28', x.ultimoDia('2026-02'), '2026-02-28');
es('febrero bisiesto termina el 29', x.ultimoDia('2024-02'), '2024-02-29');
es('diciembre termina el 31', x.ultimoDia('2026-12'), '2026-12-31');

es('fecha10 recorta el timestamp', x.fecha10('2026-11-03T12:00:00Z'), '2026-11-03');
es('fecha10 rechaza lo que no es ISO', x.fecha10('03-11-2026'), '');
es('fecha10 con null', x.fecha10(null), '');

console.log('\n"NO EXISTE" POR CODIGO, NO POR TEXTO');
cierto('404 es no existe', x.esNoExiste({ statusCode: 404 }));
cierto('BlobNotFound es no existe', x.esNoExiste({ code: 'BlobNotFound' }));
cierto('errorCode anidado', x.esNoExiste({ details: { errorCode: 'ContainerNotFound' } }));
es('el texto solo no alcanza', x.esNoExiste({ message: 'The specified blob does not exist.' }), false);
es('credenciales malas NO son un archivo ausente',
   x.esNoExiste({ statusCode: 403, code: 'AuthenticationFailed' }), false);

console.log('\nVOLCADO DE CAMPOS Y VALORES');
/*  El extractor informa lo que el dato TIENE. Si contara mal, el informe se
 *  armaria sobre campos que no existen. */
const filas = [
  { a: 1, b: 2, tipoAusencia: 'licencia medica' },
  { a: 1, tipoAusencia: 'licencia medica' },
  { a: 1, c: 3, tipoAusencia: 'falta injustificada' },
  { a: 1, tipoAusencia: '' }
];
const campos = x.camposDe(filas);
es('el campo de todas va primero', campos[0], { campo: 'a', en: 4, de: 4 });
es('cuenta en cuantas aparece cada uno',
   campos.filter(c => c.campo === 'b' || c.campo === 'c').map(c => c.en), [1, 1]);
es('una fila nula no revienta el volcado', x.camposDe([null, { z: 1 }])[0], { campo: 'z', en: 1, de: 2 });
es('sin filas no hay campos', x.camposDe([]), []);
/*  El orden por frecuencia NO se cumple solo: aca el campo raro se ve PRIMERO
 *  y el comun despues, asi que si se dejara el orden de aparicion el informe
 *  encabezaria con el campo que casi no existe. */
es('ordena por frecuencia, no por orden de aparicion',
   x.camposDe([{ raro: 1, comun: 1 }, { comun: 1 }, { comun: 1 }]).map(c => c.campo),
   ['comun', 'raro']);

const tipos = x.valoresDe(filas, 'tipoAusencia');
es('el tipo mas frecuente va primero', tipos[0], { valor: 'licencia medica', n: 2 });
cierto('la falta injustificada aparece aparte de los permisos',
  tipos.some(t => t.valor === 'falta injustificada'));
/*  Un vacio es un dato: si se escondiera, el total del informe no cuadraria
 *  con el total de registros. */
cierto('el vacio se cuenta y se nombra', tipos.some(t => t.valor === '(vacio)' && t.n === 1));
es('la suma de los tipos da el total de filas', tipos.reduce((s, t) => s + t.n, 0), filas.length);
es('un campo que no existe da una sola entrada vacia',
   x.valoresDe(filas, 'noExiste'), [{ valor: '(vacio)', n: 4 }]);
/*  Mismo caso para los valores: el primero que aparece no es el mas frecuente. */
es('los valores van por frecuencia, no por orden de aparicion',
   x.valoresDe([{ t: 'x' }, { t: 'y' }, { t: 'y' }], 't'),
   [{ valor: 'y', n: 2 }, { valor: 'x', n: 1 }]);

console.log('\nNUMEROS');
es('num convierte texto', x.num('12'), 12);
es('num con basura da 0', x.num('x'), 0);
es('num con null da 0', x.num(null), 0);

/* ═══════════════════════════════════════════ EL NOMBRE REAL DEL CAMPO ══ */

console.log('\nTIPO DE AUSENCIA: SE BUSCA, NO SE ADIVINA');
/*  Este es el defecto que hubo: el codigo pedia 'tipoAusencia', que es como se
 *  llama en la API de Talana, pero el bloque guardado ya viene normalizado y
 *  usa 'permissionTypeName'. Resultado: todos los tipos salian vacios. */
es('toma permissionTypeName cuando es el que esta',
   x.campoTipoAusencia([{ permissionTypeName: 'Vacaciones' }]), 'permissionTypeName');
es('toma tipoAusencia si ese es el que esta',
   x.campoTipoAusencia([{ tipoAusencia: 'Licencia' }]), 'tipoAusencia');
/*  La prueba que importa: con los DOS presentes gana el normalizado, porque es
 *  el que de verdad trae el valor en el blob guardado. */
es('con los dos presentes gana el normalizado',
   x.campoTipoAusencia([{ permissionTypeName: 'Vacaciones', tipoAusencia: 'otra cosa' }]),
   'permissionTypeName');
/*  Un campo que existe pero viene vacio NO cuenta como encontrado: si contara,
 *  el informe diria "campo permissionTypeName" y mostraria todo vacio, que es
 *  exactamente el error que se esta corrigiendo. */
es('un campo presente pero vacio no cuenta',
   x.campoTipoAusencia([{ permissionTypeName: '', tipoAusencia: 'Licencia' }]), 'tipoAusencia');
es('un campo en null tampoco cuenta',
   x.campoTipoAusencia([{ permissionTypeName: null, tipo: 'Permiso' }]), 'tipo');
/*  Basta con que UNA fila lo traiga: las ausencias sin tipo existen. */
es('basta una fila con valor entre varias vacias',
   x.campoTipoAusencia([{ permissionTypeName: '' }, { permissionTypeName: 'Licencia' }]),
   'permissionTypeName');
es('sin ninguno devuelve null', x.campoTipoAusencia([{ otro: 1 }]), null);
es('sin filas devuelve null', x.campoTipoAusencia([]), null);

console.log('\nPRIMER CAMPO');
es('devuelve el primero de la lista que existe',
   x.primerCampo([{ b: 1 }], ['a', 'b', 'c']), 'b');
es('respeta el orden de la lista, no el del objeto',
   x.primerCampo([{ c: 1, a: 1 }], ['a', 'b', 'c']), 'a');
es('ninguno da null', x.primerCampo([{ z: 1 }], ['a', 'b']), null);
/*  El cero es un valor: una cantidad en 0 no puede descartar el campo. */
cierto('el cero cuenta como valor', x.primerCampo([{ cant: 0 }], ['cant']) === 'cant');

console.log('\nDONDE ESTAN LAS LINEAS DENTRO DEL BLOB');
es('un arreglo en la raiz se reconoce',
   x.arregloDeLineas([{ a: 1 }]).clave, '(raiz)');
es('encuentra el arreglo de objetos dentro del objeto',
   x.arregloDeLineas({ meta: 'x', lineas: [{ a: 1 }] }).clave, 'lineas');
/*  Un arreglo de strings (una lista de codigos, por ejemplo) no son las lineas:
 *  si se tomara, el agregado contaria basura. */
es('un arreglo que no es de objetos no sirve',
   x.arregloDeLineas({ codigos: ['a', 'b'] }).clave, null);
es('un arreglo vacio no sirve', x.arregloDeLineas({ lineas: [] }).clave, null);
es('sin nada devuelve clave null', x.arregloDeLineas({}).clave, null);
es('null no revienta', x.arregloDeLineas(null).filas, []);

console.log('\nLA FLOTA PROPIA SALE DE LA CAPACIDAD');
/*  La tabla de camiones del modulo de transporte no se exporta. Lo unico que
 *  distingue un camion de REDTEC de uno de un tercero, dentro de la fila, es
 *  que trae capacidad. */
const fp = [
  { patente: 'AA1111', mes: '2026-01', capacidad: 540, razonSocial: 'X', operaciones: 2, pallets: 100 },
  { patente: 'AA1111', mes: '2026-02', capacidad: 540, razonSocial: 'X', operaciones: 3, pallets: 200 },
  { patente: 'BB2222', mes: '2026-01', capacidad: 252, razonSocial: 'Y', operaciones: 9, pallets: 900 },
  { patente: 'ZZ9999', mes: '2026-01', capacidad: null, razonSocial: '', operaciones: 50, pallets: 5000 }
];
const fl = x.flotaDe(fp);
es('la patente sin capacidad queda fuera', fl.length, 2);
cierto('y la de mas volumen del anio no es de la flota',
  !fl.some(f => f.patente === 'ZZ9999'));
es('los meses de una misma patente se suman', fl.find(f => f.patente === 'AA1111').pallets, 300);
es('las operaciones tambien', fl.find(f => f.patente === 'AA1111').operaciones, 5);
es('cuenta en cuantos meses viajo', fl.find(f => f.patente === 'AA1111').meses, 2);
/*  El orden es por pallets movidos: es como se lee la hoja. Aqui BB2222 mueve
 *  mas que AA1111 aunque aparezca despues en la entrada. */
es('ordena por pallets, no por orden de entrada', fl[0].patente, 'BB2222');
/*  Empate: sin desempate estable el orden cambia entre corridas y la hoja no
 *  seria reproducible. */
es('con pallets iguales desempata por patente',
   x.flotaDe([{ patente: 'DD', capacidad: 1, pallets: 10, operaciones: 1 },
              { patente: 'CC', capacidad: 1, pallets: 10, operaciones: 1 }])[0].patente, 'CC');
es('una capacidad en 0 no es flota',
   x.flotaDe([{ patente: 'EE', capacidad: 0, pallets: 10, operaciones: 1 }]).length, 0);
es('sin filas da flota vacia', x.flotaDe([]).length, 0);
es('null no revienta', x.flotaDe(null).length, 0);

console.log('\nQUE PREFIJO SE LEE');
/*  --icc a secas llega como true. Si eso se concatenara, la clave del blob
 *  seria "true2026-01.json" y la corrida diria que no existe ningun mes. */
es('--icc a secas cae en el prefijo encontrado',
   x.prefijoICC(true, 'lineasbod/'), 'lineasbod/');
es('--icc=<prefijo> manda sobre el encontrado',
   x.prefijoICC('inventorygenexits/', 'lineasbod/'), 'inventorygenexits/');
/*  La clave se arma concatenando prefijo + mes, asi que sin la barra quedaria
 *  "inventorygenexits2026-01.json". */
es('le pone la barra que falta', x.prefijoICC('inventorygenexits', ''), 'inventorygenexits/');
es('no duplica la barra', x.prefijoICC('x/', ''), 'x/');
es('sin nada devuelve vacio', x.prefijoICC(true, null), '');
es('un texto vacio no gana sobre el encontrado', x.prefijoICC('', 'lineasbod/'), 'lineasbod/');

console.log('\nNOMBRES DE CAMPO QUE MANDA SAP');
/*  Este fue el segundo defecto: la lista de candidatos para la descripcion no
 *  tenia ItemDescription, que es justamente como se llama en InventoryGenExits
 *  y como lo proyecta backfill-sap.js. Resultado: 40.635 filas con la
 *  descripcion vacia y 180 codigos sin nombre que clasificar. */
es('ItemDescription es candidato de descripcion',
   x.primerCampo([{ ItemDescription: 'TABLA 1.00' }],
                 ['ItemDescription', 'Dscription', 'ItemName']), 'ItemDescription');
es('WarehouseCode es candidato de bodega',
   x.primerCampo([{ WarehouseCode: 'RT13-100' }],
                 ['WarehouseCode', 'WhsCode', 'bodega']), 'WarehouseCode');
/*  La prueba de verdad es sobre el mapeo completo, con una fila como las que
 *  manda InventoryGenExits: si una lista de candidatos pierde el nombre bueno,
 *  esto lo caza. */
const unaLinea = [{
  DocNum: 1, ItemCode: '21111111110', ItemDescription: 'TABLA 1.00 x 0.10',
  Quantity: 40, WarehouseCode: 'RT13-100', LineTotal: 12000, Price: 300
}];
es('el articulo sale de ItemCode', x.camposUsados(unaLinea).item, 'ItemCode');
es('la cantidad sale de Quantity', x.camposUsados(unaLinea).cant, 'Quantity');
es('la descripcion sale de ItemDescription', x.camposUsados(unaLinea).desc, 'ItemDescription');
es('la bodega sale de WarehouseCode', x.camposUsados(unaLinea).bodega, 'WarehouseCode');
/*  El monto es LineTotal y no Price: Price es unitario y sumarlo no significa
 *  nada. */
es('el monto sale de LineTotal', x.camposUsados(unaLinea).monto, 'LineTotal');
/*  Y con la forma de lineasbod/, que usa nombres en castellano y no trae ni
 *  bodega ni monto. */
const lineaBod = [{ DocNum: 1, ItemCode: '11111111110', cantidad: 12, tipo: 'x',
                    desde: 'A', hacia: 'B' }];
es('con la forma de lineasbod toma cantidad', x.camposUsados(lineaBod).cant, 'cantidad');
es('y reconoce que no hay bodega', x.camposUsados(lineaBod).bodega, null);
es('y que no hay monto', x.camposUsados(lineaBod).monto, null);

console.log('\nACUMULAR LAS LINEAS DEL MES');
const U = { item: 'ItemCode', cant: 'Quantity', desc: 'ItemDescription',
            bodega: 'WarehouseCode', monto: 'LineTotal' };
const ac = Object.create(null);
const n1 = x.acumularLineas(ac, [
  { ItemCode: 'A', Quantity: 10, ItemDescription: 'TABLA', WarehouseCode: 'STGO', LineTotal: 1000 },
  { ItemCode: 'A', Quantity: 5, ItemDescription: '', WarehouseCode: 'TALCA', LineTotal: 500 },
  { ItemCode: 'B', Quantity: 7, ItemDescription: 'TACO', WarehouseCode: 'STGO', LineTotal: 70 }
], '2026-01', U);
es('cuenta las filas que entraron', n1, 3);
es('suma la cantidad del mismo articulo', ac['A|2026-01'].cantidad, 15);
es('suma el monto del mismo articulo', ac['A|2026-01'].monto, 1500);
es('cuenta las lineas', ac['A|2026-01'].lineas, 2);
/*  La descripcion llega en la primera fila y falta en la segunda: si se tomara
 *  siempre la ultima, el articulo quedaria sin nombre. */
es('la descripcion sobrevive a una linea sin ella', ac['A|2026-01'].descripcion, 'TABLA');
es('reparte la cantidad por bodega', ac['A|2026-01'].bodegas.STGO, 10);
es('y la otra bodega tambien', ac['A|2026-01'].bodegas.TALCA, 5);
es('separa los articulos', ac['B|2026-01'].cantidad, 7);

/*  El mes es parte de la llave: el mismo articulo en otro mes no se mezcla. */
x.acumularLineas(ac, [{ ItemCode: 'A', Quantity: 99, ItemDescription: 'TABLA' }], '2026-02', U);
es('el mes separa el acumulado', ac['A|2026-01'].cantidad, 15);
es('y el otro mes tiene lo suyo', ac['A|2026-02'].cantidad, 99);

const ac2 = Object.create(null);
es('una fila sin ItemCode no entra',
   x.acumularLineas(ac2, [{ Quantity: 10 }, { ItemCode: '  ', Quantity: 5 }], '2026-01', U), 0);
es('y no deja llaves sueltas', Object.keys(ac2).length, 0);
/*  Un codigo con espacios alrededor es el mismo codigo: sin recortar quedarian
 *  dos articulos distintos en la hoja. */
const ac3 = Object.create(null);
x.acumularLineas(ac3, [{ ItemCode: ' A ', Quantity: 1 }, { ItemCode: 'A', Quantity: 1 }], '2026-01', U);
es('el codigo se recorta y no se duplica', Object.keys(ac3).length, 1);
/*  Una cantidad negativa es una devolucion al inventario y tiene que restar. */
const ac4 = Object.create(null);
x.acumularLineas(ac4, [{ ItemCode: 'A', Quantity: 10 }, { ItemCode: 'A', Quantity: -4 }], '2026-01', U);
es('una cantidad negativa resta', ac4['A|2026-01'].cantidad, 6);
es('una cantidad basura vale 0',
   x.acumularLineas(ac4, [{ ItemCode: 'A', Quantity: 'x' }], '2026-01', U) &&
   ac4['A|2026-01'].cantidad, 6);
es('sin campo de articulo no acumula nada',
   x.acumularLineas(Object.create(null), [{ ItemCode: 'A', Quantity: 1 }], '2026-01', { item: null }), 0);
/*  Sin campo de CANTIDAD tampoco: acumular articulos con cantidad 0 llenaria la
 *  hoja de filas en cero y haria creer que no hubo consumo, en vez de decir que
 *  no se reconocio el campo. */
const acSc = Object.create(null);
es('sin campo de cantidad no acumula nada',
   x.acumularLineas(acSc, [{ ItemCode: 'A', Quantity: 1 }], '2026-01', { item: 'ItemCode' }), 0);
es('y no deja el articulo en cero', Object.keys(acSc).length, 0);
es('una fila nula no revienta',
   x.acumularLineas(Object.create(null), [null, { ItemCode: 'A', Quantity: 1 }], '2026-01', U), 1);
/*  Sin campo de monto o de bodega el acumulado igual tiene que servir: eso pasa
 *  en lineasbod/, que no los trae. */
const ac5 = Object.create(null);
x.acumularLineas(ac5, [{ ItemCode: 'A', cantidad: 3 }], '2026-01',
                 { item: 'ItemCode', cant: 'cantidad' });
es('sin monto queda en 0', ac5['A|2026-01'].monto, 0);
es('sin bodega queda vacio', Object.keys(ac5['A|2026-01'].bodegas).length, 0);

console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
process.exit(mal ? 1 : 0);
