#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/test-armar-planta-indices.js
 *      node scripts/test-armar-planta-indices.js
 * ------------------------------------------------------------------------- */
'use strict';

const x = require('./armar-planta-indices.js');
let ok = 0, mal = 0;
function es(t, dado, esp) {
  const a = JSON.stringify(dado), b = JSON.stringify(esp);
  if (a === b) ok++; else { mal++; console.log('  FALLA  ' + t + '\n    dado ' + a + '\n    esperado ' + b); }
}
function cierto(t, v) { if (v) ok++; else { mal++; console.log('  FALLA  ' + t); } }

console.log('FECHAS DEL INFORME');
/*  El informe trae dd/mm/aaaa. Si se leyera como mm/dd, el 03/12 caeria en
 *  marzo y la serie quedaria desordenada sin que nada falle. */
es('convierte dd/mm/aaaa', x.fechaIso('15/12/2026'), '2026-12-15');
es('el 3 de diciembre no es el 12 de marzo', x.fechaIso('03/12/2026'), '2026-12-03');
es('acepta la que ya viene ISO', x.fechaIso('2026-12-15'), '2026-12-15');
es('lo que no es fecha da vacio', x.fechaIso('diciembre'), '');
es('null da vacio', x.fechaIso(null), '');
/*  El historico trae texto dd/mm/aaaa y el incremental el numero de serie de
 *  Excel, en el mismo lote. La primera corrida descarto el incremental entero
 *  por esto y, como la fusion ya le habia dado sus OT, se perdieron dias que el
 *  historico si tenia. */
es('el serial de Excel del 15-dic-2026', x.fechaIso(46371), '2026-12-15');
es('y el del 18-dic-2026', x.fechaIso(46374), '2026-12-18');
es('el serial del primer dia del historico', x.fechaIso(45123), '2023-07-16');
es('el serial como texto tambien', x.fechaIso('46371'), '2026-12-15');
/*  La reja: una cantidad NO puede leerse como fecha. Sin ella un stock de 1.854
 *  se convertiria en una fecha de 1905 y el dia quedaria en otro siglo. */
es('una cantidad chica no es fecha', x.fechaIso(1854), '');
es('un numero enorme tampoco', x.fechaIso(600000), '');
es('el borde de abajo queda fuera', x.fechaIso(19999), '');
es('el borde de arriba queda fuera', x.fechaIso(60001), '');
/*  En UTC a proposito: con fecha local, los 8 cambios de hora de Chile entre
 *  2024 y 2027 corren la fecha un dia. El 6-abr-2026 es uno de ellos. */
es('no se corre en el cambio de hora de abril', x.fechaIso(46118), '2026-04-06');
es('ni en el de septiembre', x.fechaIso(46271), '2026-09-06');

console.log('\nNUMEROS');
es('un entero', x.numCrudo(320), 320);
es('texto con coma decimal', x.num('1,5'), 1.5);
/*  NaN no puede propagarse: deja el indice entero en blanco. */
es('basura vale 0, no NaN', x.num('x'), 0);
es('vacio vale 0', x.num(''), 0);
es('el cero es cero', x.numCrudo(0), 0);

console.log('\nLA PRODUCCION SE CUENTA UNA VEZ POR OT');
/*  Este es el defecto que mas facil se cuela: `Cantidad Planificada` se REPITE
 *  en cada linea de componente. Una OT de 320 con cuatro componentes sumada por
 *  linea daria 1.280. */
const ac = Object.create(null), vis = Object.create(null);
const LINEAS = [
  { padre:'REP-PAL-ROJOS', doc:'100', plan:320, cierre:'17/07/2023', comp:'21111111110', consumido:2 },
  { padre:'REP-PAL-ROJOS', doc:'100', plan:320, cierre:'17/07/2023', comp:'22112811110', consumido:6 },
  { padre:'REP-PAL-ROJOS', doc:'100', plan:320, cierre:'17/07/2023', comp:'30114111110', consumido:9 },
  { padre:'REP-PAL-ROJOS', doc:'100', plan:320, cierre:'17/07/2023', comp:'30113911110', consumido:7 }
];
LINEAS.forEach(l => x.sumarLineaOt(ac, l, vis));
const d = ac['2023-07-17|Santiago'];
es('la produccion se cuenta una vez', d.produccion, 320);
es('las piezas de madera se suman todas', d.piezas, 8);
es('y van detalladas por pieza', d.maderas,
   { 'tabla superficie': 2, 'taco grande': 6 });
/*  Una OT puede consumir la MISMA pieza en dos lineas, y dos OT del mismo dia
 *  tambien. Si se reemplazara en vez de sumar, se perderia una. */
const acRep = Object.create(null), vRep = Object.create(null);
x.sumarLineaOt(acRep, { padre:'REP-PAL-ROJOS', doc:'1', plan:10, cierre:'01/01/2026',
                        comp:'21111111110', consumido:3 }, vRep);
x.sumarLineaOt(acRep, { padre:'REP-PAL-ROJOS', doc:'1', plan:10, cierre:'01/01/2026',
                        comp:'21111111110', consumido:4 }, vRep);
es('la misma pieza en dos lineas se suma',
   acRep['2026-01-01|Santiago'].maderas, { 'tabla superficie': 7 });
es('y el total de piezas tambien', acRep['2026-01-01|Santiago'].piezas, 7);
/*  Los clavos: 9 rollos grandes x 225 + 7 chicos x 300 = 2.025 + 2.100 = 4.125.
 *  Las unidades por rollo salen de la descripcion del articulo en SAP. */
es('los clavos se multiplican por las unidades del rollo', d.clavos, 4125);
es('y los rollos quedan por calibre', d.rollos, { grande: 9, chico: 7 });

console.log('\nLOS DOS CODIGOS POR CALIBRE');
/*  Cada calibre tiene el codigo normal y uno con "R". Los dos cuentan: los "R"
 *  son el 78% del total y dejarlos fuera bajaria el IUC de ~17 a ~4. */
const ac2 = Object.create(null), v2 = Object.create(null);
x.sumarLineaOt(ac2, { padre:'REP-PAL-ROJOS', doc:'1', plan:100, cierre:'01/01/2026',
                      comp:'30114111110', consumido:1 }, v2);
x.sumarLineaOt(ac2, { padre:'REP-PAL-ROJOS', doc:'2', plan:0, cierre:'01/01/2026',
                      comp:'30114101110', consumido:1 }, v2);
es('el codigo normal y el "R" suman al mismo calibre',
   ac2['2026-01-01|Santiago'].rollos, { grande: 2 });
es('y a los mismos clavos', ac2['2026-01-01|Santiago'].clavos, 450);

console.log('\nCADA PLANTA POR SU OT PADRE');
const ac3 = Object.create(null), v3 = Object.create(null);
[['REP-PAL-ROJOS','Santiago'],['REP-PAL-ROJOS-PLANTA2','Santiago P2'],
 ['REP-PAL-ROJOS-TALCA','Talca']].forEach(function (p, i) {
  x.sumarLineaOt(ac3, { padre:p[0], doc:'d'+i, plan:10, cierre:'01/01/2026',
                        comp:'21111111110', consumido:1 }, v3);
});
es('las tres plantas quedan separadas',
   Object.keys(ac3).sort(), ['2026-01-01|Santiago', '2026-01-01|Santiago P2', '2026-01-01|Talca']);
/*  La planta sale de la OT padre y NO de la bodega del componente: una OT de
 *  Talca puede consumir de una bodega de transito. */
cierto('la planta no depende de la bodega del componente', !!ac3['2026-01-01|Talca']);

console.log('\nPINTURA E INSPECCION NO SON PRODUCCION');
const ac4 = Object.create(null), v4 = Object.create(null);
x.sumarLineaOt(ac4, { padre:'PIN-PAL-ROJOS', doc:'p1', plan:500, cierre:'01/01/2026',
                      comp:'47114211110', consumido:50 }, v4);
x.sumarLineaOt(ac4, { padre:'INSP-PAL-ROJOS', doc:'i1', plan:700, cierre:'01/01/2026',
                      comp:'11111111110', consumido:700 }, v4);
const e4 = ac4['2026-01-01|Santiago'];
es('los pintados no entran a produccion', e4.produccion, 0);
es('van a su propio contador', e4.pintados, 500);
es('los litros se acumulan', e4.litros, 50);
es('los inspeccionados tambien van aparte', e4.inspeccionados, 700);
/*  La tinta vieja y la nueva cuentan igual: cambio de codigo en abril de 2026. */
const ac5 = Object.create(null), v5 = Object.create(null);
x.sumarLineaOt(ac5, { padre:'PIN-PAL-ROJOS', doc:'a', plan:1, cierre:'01/03/2026',
                      comp:'48114211110', consumido:10 }, v5);
x.sumarLineaOt(ac5, { padre:'PIN-PAL-ROJOS', doc:'b', plan:1, cierre:'01/03/2026',
                      comp:'47114211110', consumido:5 }, v5);
es('los dos codigos de tinta suman litros', ac5['2026-03-01|Santiago'].litros, 15);
/*  La madera consumida en una OT de pintura NO es cambio de piezas. */
const ac6 = Object.create(null), v6 = Object.create(null);
x.sumarLineaOt(ac6, { padre:'PIN-PAL-ROJOS', doc:'c', plan:1, cierre:'01/03/2026',
                      comp:'21111111110', consumido:99 }, v6);
es('la madera de una OT de pintura no cuenta como pieza cambiada',
   ac6['2026-03-01|Santiago'].piezas, 0);

console.log('\nLO QUE QUEDA FUERA');
const ac7 = Object.create(null), v7 = Object.create(null);
es('una OT de pallet blanco queda fuera del alcance',
   x.sumarLineaOt(ac7, { padre:'REP-PAL-BLANCO-REPARA', doc:'z', plan:10,
                         cierre:'01/01/2026', comp:'21111111110', consumido:1 }, v7), 'fuera');
es('y no deja rastro', Object.keys(ac7).length, 0);
/*  Una OT SI del alcance que no se puede fechar NO es lo mismo que una fuera de
 *  alcance, y por eso se devuelven distinto. "fuera" es lo normal: el informe
 *  trae pallet blanco. "sin-fecha" es un defecto que, con la fusion por OT,
 *  borra lo que el archivo mas viejo si tenia. Confundirlas fue exactamente lo
 *  que dejo pasar la perdida de los dias nuevos. */
es('una linea del alcance sin fecha se marca aparte',
   x.sumarLineaOt(ac7, { padre:'REP-PAL-ROJOS', doc:'y', plan:10, comp:'21111111110', consumido:1 }, v7),
   'sin-fecha');
es('una linea buena dice ok',
   x.sumarLineaOt(ac7, { padre:'REP-PAL-ROJOS', doc:'q', plan:10, cierre:'01/01/2026',
                         comp:'21111111110', consumido:1 }, v7), 'ok');
/*  Y una linea fechada con serial de Excel entra igual que una con texto. */
const acSer = Object.create(null), vSer = Object.create(null);
es('una linea fechada con serial entra',
   x.sumarLineaOt(acSer, { padre:'REP-PAL-ROJOS', doc:'s1', plan:50, cierre:46371,
                           comp:'21111111110', consumido:4 }, vSer), 'ok');
cierto('y cae en el dia correcto', !!acSer['2026-12-15|Santiago']);
es('con su produccion', acSer['2026-12-15|Santiago'].produccion, 50);
/*  Si falta la fecha de cierre se usa la de inicio: una OT abierta igual
 *  consumio material. */
const ac8 = Object.create(null), v8 = Object.create(null);
x.sumarLineaOt(ac8, { padre:'REP-PAL-ROJOS', doc:'w', plan:10, inicio:'05/01/2026',
                      comp:'21111111110', consumido:1 }, v8);
cierto('sin cierre se usa la fecha de inicio', !!ac8['2026-01-05|Santiago']);

console.log('\nUN DENOMINADOR EN CERO NO ES CERO');
/*  Un dia sin produccion NO tiene ICC de 0: no hay con que dividir. Mostrar 0
 *  haria pensar que no se gasto madera por pallet. */
/*  Se comprueba con === y no con es(), porque JSON.stringify(Infinity) devuelve
 *  "null": dividir por cero y no poder dividir se verian iguales. */
cierto('sin produccion el ICC es null, no infinito',
  x.indicesDe({ produccion: 0, piezas: 50 }).icc === null);
cierto('sin produccion el IUC es null, no infinito',
  x.indicesDe({ produccion: 0, clavos: 9 }).iuc === null);
cierto('sin litros el IUP es null, no infinito',
  x.indicesDe({ litros: 0, pintados: 900 }).iup === null);
es('con produccion si se calcula', x.indicesDe({ produccion: 100, piezas: 120 }).icc, 1.2);
/*  El IUC se divide por la PRODUCCION, no por los litros. Con los dos presentes
 *  y distintos, dividir por el equivocado se ve. */
es('el IUC se divide por la produccion',
   x.indicesDe({ produccion: 100, clavos: 1700, litros: 10, pintados: 200 }).iuc, 17);
es('el IUP va al reves: pallets por litro',
   x.indicesDe({ litros: 10, pintados: 200 }).iup, 20);

console.log('\nTOTALIZAR');
const T = x.totalizar([
  { produccion:100, piezas:120, clavos:1700, pintados:0, litros:0, inspeccionados:5,
    maderas:{ 'tabla piso':120 }, rollos:{ chico:2 } },
  { produccion:50, piezas:60, clavos:800, pintados:900, litros:10, inspeccionados:0,
    maderas:{ 'tabla piso':40, 'taco chico':20 }, rollos:{ chico:1, grande:3 } }
]);
es('suma la produccion', T.produccion, 150);
es('suma las piezas', T.piezas, 180);
es('suma por pieza', T.maderas, { 'tabla piso': 160, 'taco chico': 20 });
es('suma los rollos por calibre', T.rollos, { chico: 3, grande: 3 });
es('suma litros y pintados', [T.pintados, T.litros], [900, 10]);
es('y los inspeccionados', T.inspeccionados, 5);
es('el ICC del total es sobre el total, no el promedio de los dias',
   x.indicesDe(T).icc, 1.2);
es('sin dias da un total en cero', x.totalizar([]).produccion, 0);
es('null no revienta', x.totalizar(null).produccion, 0);

console.log('\nLO QUE NO PUEDE PUBLICARSE');
/*  El informe trae Nombre Operario y Codigo Operario, que es el RUT. La pagina
 *  queda abierta a todo usuario autenticado y eso es nomina. */
es('un objeto limpio no reporta nada', x.camposProhibidos({ dias: [{ produccion: 1 }] }), []);
es('caza el nombre del operario',
   x.camposProhibidos({ a: [{ 'Nombre Operario': 'X' }] }), ['Nombre Operario']);
es('y el RUT', x.camposProhibidos({ a: { 'Código Operario': '1-9' } }), ['Código Operario']);
const circ = { a: 1 }; circ.yo = circ;
es('una referencia circular no lo cuelga', x.camposProhibidos(circ), []);

console.log('\nCLASIFICAR LOS ARCHIVOS DE LA CARPETA');
/*  Marcelo escribe "Inspeccion" con tilde en unos archivos y sin tilde en otros.
 *  Si la comparacion fuera literal, uno de los dos quedaria fuera y seria un
 *  dia perdido sin aviso. */
es('el informe de OT con asientos', x.tipoDeArchivo('Informe_OT_Con_Asientos_Corregidos_3 16072023 al 16122026.xlsx'), 'ot');
es('el incremental de OT', x.tipoDeArchivo('Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx'), 'ot');
es('inspeccion CON tilde', x.tipoDeArchivo('Informe de Inspeccio\u0301n con OT 15122026 al 18122026.xlsx'), 'insp');
es('inspeccion con tilde precompuesta', x.tipoDeArchivo('Informe de Inspecci\u00f3n con OT 15122026 al 18122026.xlsx'), 'insp');
es('inspeccion SIN tilde', x.tipoDeArchivo('Informe de Inspeccion con OT 17072023 al 16122026.xlsx'), 'insp');
/*  "Informe de Inspeccion con OT" tambien dice OT. Si se probara primero el
 *  patron de inspeccion no habria problema, pero si el de OT fuera solo /OT/
 *  se llevaria el de inspeccion y los origenes quedarian vacios. */
cierto('el de inspeccion no se cuela como informe de OT',
       x.tipoDeArchivo('Informe de Inspeccion con OT 17072023 al 16122026.xlsx') !== 'ot');
es('lo que no es .xlsx queda fuera', x.tipoDeArchivo('Informe_OT_Con_Asientos.csv'), null);
es('el temporal de Excel queda fuera', x.tipoDeArchivo('~$Informe_OT_Con_Asientos.xlsx'), null);
es('la marca de OneDrive queda fuera', x.tipoDeArchivo('.849C9593-D756-4E56-8D6E-42412F2A707B'), null);
es('un xlsx cualquiera no se clasifica', x.tipoDeArchivo('Presupuesto 2027.xlsx'), null);
es('sinTildes deja el nombre comparable', x.sinTildes('Inspecci\u00f3n'), 'Inspeccion');

console.log('\nEL RANGO SALE DEL NOMBRE DEL ARCHIVO');
/*  La carpeta esta en OneDrive y una resincronizacion le cambia la fecha de
 *  modificacion a cualquier archivo. Si el orden dependiera de esa fecha, el
 *  historico podria ganarle las OT al incremental y los dias compartidos
 *  volverian cortados sin que nada falle. El rango del nombre lo escribe SAP. */
es('el incremental llega hasta el 18-dic-2026',
   x.hastaDelNombre('Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx'), 20261218);
es('el historico llega hasta el 16-dic-2026',
   x.hastaDelNombre('Informe_OT_Con_Asientos_Corregidos_3 16072023 al 16122026.xlsx'), 20261216);
es('el de inspeccion historico', x.hastaDelNombre('Informe de Inspeccion con OT 17072023 al 16122026.xlsx'), 20261216);
cierto('el incremental cubre mas adelante que el historico',
       x.hastaDelNombre('Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx') >
       x.hastaDelNombre('Informe_OT_Con_Asientos_Corregidos_3 16072023 al 16122026.xlsx'));
/*  Se toma la ULTIMA fecha del nombre, que es el fin del rango. Si se tomara la
 *  primera, el historico (que parte en 2023) perderia contra cualquier cosa. */
es('toma la ultima fecha, no la primera',
   x.hastaDelNombre('algo 01012020 al 31122026.xlsx'), 20261231);
es('un nombre sin fecha da 0', x.hastaDelNombre('Informe_OT_Con_Asientos.xlsx'), 0);
/*  Un mes 13 o un dia 32 no son fecha: mejor caer al desempate por fecha de
 *  modificacion que inventar un orden. */
es('un mes imposible no se acepta', x.hastaDelNombre('algo 01132026.xlsx'), 0);
es('un dia imposible tampoco', x.hastaDelNombre('algo 32122026.xlsx'), 0);
es('null no revienta', x.hastaDelNombre(null), 0);

console.log('\nLA CARPETA: TODOS LOS ARCHIVOS, DEL MAS NUEVO AL MAS VIEJO');
/*  Esto toca el disco a proposito. El orden de la lista ES la regla de la
 *  fusion: si viniera al reves, el historico le ganaria la OT al incremental y
 *  los dias nuevos llegarian cortados. Y si la lista trajera solo un archivo,
 *  se perderia la historia entera, que es justo lo que pasaba antes. */
const fsp = require('fs');
const osp = require('os');
const pth = require('path');
const tmp = fsp.mkdtempSync(pth.join(osp.tmpdir(), 'planta-'));
try {
  const escribir = (nombre, minutos) => {
    const f = pth.join(tmp, nombre);
    fsp.writeFileSync(f, 'x');
    const t = new Date(Date.now() - minutos * 60000);
    fsp.utimesSync(f, t, t);
  };
  /*  Las fechas de modificacion van AL REVES a proposito: el historico queda
   *  como el mas reciente, igual que despues de una resincronizacion de
   *  OneDrive. El orden tiene que salir igual bien, porque manda el nombre. */
  escribir('Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx', 1440);
  escribir('Informe_OT_Con_Asientos_Corregidos_3 16072023 al 16122026.xlsx', 1);
  escribir('Informe de Inspecci\u00f3n con OT 15122026 al 18122026.xlsx', 1441);
  escribir('Informe de Inspeccion con OT 17072023 al 16122026.xlsx', 2);
  escribir('Presupuesto 2027.xlsx', 5);
  escribir('~$Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx', 0);
  const a = x.elegirArchivos(tmp);
  es('trae los DOS informes de OT, no solo uno', a.ot.length, 2);
  es('el que cubre hasta mas adelante va primero, aunque su archivo sea mas viejo',
     pth.basename(a.ot[0]), 'Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx');
  es('y el historico despues', pth.basename(a.ot[1]),
     'Informe_OT_Con_Asientos_Corregidos_3 16072023 al 16122026.xlsx');
  es('trae los dos de inspeccion, con tilde y sin tilde', a.insp.length, 2);
  es('lo mismo en el de inspeccion', pth.basename(a.insp[0]),
     'Informe de Inspecci\u00f3n con OT 15122026 al 18122026.xlsx');
  /*  Sin rango en el nombre no hay de donde sacar el orden: ahi si desempata la
   *  fecha de modificacion, que es mejor que un orden al azar. */
  escribir('Informe_OT_Con_Asientos sin rango.xlsx', 10);
  escribir('Informe_OT_Con_Asientos otro sin rango.xlsx', 20);
  const b = x.elegirArchivos(tmp);
  es('los que si traen rango van antes que los que no', pth.basename(b.ot[0]),
     'Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx');
  es('y entre los sin rango desempata la fecha de modificacion',
     pth.basename(b.ot[2]), 'Informe_OT_Con_Asientos sin rango.xlsx');
  /*  Un xlsx que no se reconoce no se lee, pero tampoco se calla: si Marcelo
   *  renombra un archivo, el aviso es la unica forma de notarlo. */
  es('el xlsx ajeno se reporta sin leerse', a.sinClasificar, ['Presupuesto 2027.xlsx']);
  cierto('el temporal de Excel no aparece en ninguna lista',
         a.todos.indexOf('~$Informe_OT_Con_Asientos_Corregidos_3 15122026 al 18122026.xlsx') < 0);
  es('una carpeta sin informes de OT devuelve lista vacia, no null',
     x.elegirArchivos(fsp.mkdtempSync(pth.join(osp.tmpdir(), 'vacia-'))).ot, []);
} finally {
  for (const f of fsp.readdirSync(tmp)) fsp.unlinkSync(pth.join(tmp, f));
  fsp.rmdirSync(tmp);
}

console.log('\nLA FUSION: GANA EL ARCHIVO MAS NUEVO');
/*  Medido sobre los archivos reales: las lineas que el historico tiene de una OT
 *  estan IGUALES en el incremental, que ademas agrega otras. Si se sumaran los
 *  dos archivos se duplicarian las comunes; si ganara el viejo se perderian las
 *  nuevas. Por eso cada OT sale de UN solo archivo, el mas nuevo que la tenga. */
const dn = Object.create(null);
cierto('el archivo mas nuevo se queda con la OT', x.reclamar(dn, '100', 0) === true);
cierto('y la sigue aceptando en sus otras lineas', x.reclamar(dn, '100', 0) === true);
cierto('el archivo mas viejo ya no la puede traer', x.reclamar(dn, '100', 1) === false);
cierto('una OT que solo tiene el viejo si entra', x.reclamar(dn, '200', 1) === true);
cierto('y el viejo la sigue aceptando', x.reclamar(dn, '200', 1) === true);
/*  Si el nuevo apareciera DESPUES del viejo pidiendo la misma OT, quedaria
 *  fuera. Por eso el orden de los archivos es parte de la regla, no un detalle:
 *  elegirArchivos los entrega del mas nuevo al mas viejo. */
cierto('un archivo posterior no le quita la OT al que ya la tomo',
       x.reclamar(dn, '200', 0) === false);
/*  Sin numero de documento no hay como deduplicar. Dejarla pasar seria sumar la
 *  misma linea una vez por archivo en los dias que se traslapan. */
cierto('sin clave no se reclama', x.reclamar(dn, '', 0) === false);
cierto('null tampoco', x.reclamar(dn, null, 0) === false);
cierto('solo espacios tampoco', x.reclamar(dn, '   ', 0) === false);
/*  El numero de OT llega como numero de Excel en un archivo y podria llegar como
 *  texto en otro. Si no se normalizara, 100 y '100' serian dos OT distintas y la
 *  del traslape se contaria dos veces. */
const dn2 = Object.create(null);
cierto('el numero 100 toma la OT', x.reclamar(dn2, 100, 0) === true);
cierto('y el texto 100 es la MISMA OT', x.reclamar(dn2, '100', 1) === false);

console.log('\nFUSION DE PUNTA A PUNTA SOBRE EL ACUMULADO');
/*  Reproduce el caso real: el historico tiene la OT cortada a mitad de dia (dos
 *  lineas) y el incremental la tiene completa (tres). Ademas el historico tiene
 *  una OT que el incremental no trae, que no se puede perder. */
const acF = Object.create(null), visF = Object.create(null), duF = Object.create(null);
const NUEVO = [
  { doc:'900', padre:'REP-PAL-ROJOS', plan:100, cierre:'15/12/2026', comp:'21111111110', consumido:5 },
  { doc:'900', padre:'REP-PAL-ROJOS', plan:100, cierre:'15/12/2026', comp:'21112111110', consumido:3 },
  { doc:'900', padre:'REP-PAL-ROJOS', plan:100, cierre:'15/12/2026', comp:'21111611110', consumido:2 }
];
const VIEJO = [
  { doc:'900', padre:'REP-PAL-ROJOS', plan:100, cierre:'15/12/2026', comp:'21111111110', consumido:5 },
  { doc:'900', padre:'REP-PAL-ROJOS', plan:100, cierre:'15/12/2026', comp:'21112111110', consumido:3 },
  { doc:'901', padre:'REP-PAL-ROJOS', plan:40,  cierre:'15/12/2026', comp:'22112411110', consumido:1 }
];
for (const l of NUEVO) if (x.reclamar(duF, l.doc, 0)) x.sumarLineaOt(acF, l, visF);
for (const l of VIEJO) if (x.reclamar(duF, l.doc, 1)) x.sumarLineaOt(acF, l, visF);
const dF = acF['2026-12-15|Santiago'];
/*  100 de la OT 900 + 40 de la 901. Si la 900 se contara dos veces darian 240,
 *  y si se perdiera la 901 darian 100. */
es('la produccion no se duplica ni se pierde', dF.produccion, 140);
/*  5+3+2 de la version completa de la 900, mas 1 de la 901. Sumar los dos
 *  archivos daria 18; quedarse con el viejo daria 9. */
es('las piezas salen de la version completa, una sola vez', dF.piezas, 11);
es('y detalladas por pieza', dF.maderas,
   { 'tabla superficie': 5, 'tabla traviesa': 3, 'tabla piso': 2, 'taco chico': 1 });

console.log('\nINSPECCION: UNA TRANSFERENCIA SE CUENTA UNA VEZ');
/*  El informe repite la transferencia una vez por cada linea de componente, de 2
 *  a 9 filas, 3,57 en promedio. Sumar por fila daba 13.580.844 pallets cuando
 *  son 3.803.187. Medido: ninguna transferencia tiene cantidades distintas entre
 *  sus filas, ni mas de un dia, ni mas de un origen. */
const org = Object.create(null), vTr = Object.create(null);
const FILAS_TR = [
  { transferencia:'733728', fecha:'15/12/2026', fechaEntrada:'15/12/2026',
    origen:'00083 HIPER STA AMALIA 1763', tipo:'RETIRO', cantidad:24 },
  { transferencia:'733728', fecha:'15/12/2026', fechaEntrada:'15/12/2026',
    origen:'00083 HIPER STA AMALIA 1763', tipo:'RETIRO', cantidad:24 },
  { transferencia:'733728', fecha:'15/12/2026', fechaEntrada:'15/12/2026',
    origen:'00083 HIPER STA AMALIA 1763', tipo:'RETIRO', cantidad:24 }
];
const res = FILAS_TR.map(f => x.sumarTransferencia(org, f, vTr));
es('la primera fila cuenta y las otras dos no', res, ['nueva', 'repetida', 'repetida']);
es('los pallets se cuentan una vez', org['2026-12-15|00083 HIPER STA AMALIA 1763'].pallets, 24);
es('y la transferencia cuenta como un documento',
   org['2026-12-15|00083 HIPER STA AMALIA 1763'].docs, 1);
/*  Dos transferencias distintas del mismo dia y origen SI se suman: es el caso
 *  normal y confundirlo con el repetido perderia pallets. */
x.sumarTransferencia(org, { transferencia:'733729', fecha:'15/12/2026', fechaEntrada:'15/12/2026',
  origen:'00083 HIPER STA AMALIA 1763', tipo:'RETIRO', cantidad:10 }, vTr);
es('dos transferencias del mismo origen se suman',
   org['2026-12-15|00083 HIPER STA AMALIA 1763'].pallets, 34);
es('y son dos documentos', org['2026-12-15|00083 HIPER STA AMALIA 1763'].docs, 2);
/*  La fecha de entrada manda sobre la del documento: es cuando el pallet llego
 *  a planta. Si se usara la otra, el cruce dia-origen caeria en otro dia. */
const org2 = Object.create(null), vTr2 = Object.create(null);
x.sumarTransferencia(org2, { transferencia:'1', fecha:'10/12/2026', fechaEntrada:'15/12/2026',
  origen:'CD X', tipo:'RETIRO', cantidad:5 }, vTr2);
cierto('manda la fecha de entrada a mercancia', !!org2['2026-12-15|CD X']);
cierto('y no la del documento', !org2['2026-12-10|CD X']);
/*  Sin origen no se puede atribuir y sin fecha no se puede ubicar en el tiempo. */
es('sin origen no entra', x.sumarTransferencia(org2,
   { transferencia:'2', fechaEntrada:'15/12/2026', origen:'', cantidad:5 }, vTr2), '');
es('sin fecha no entra', x.sumarTransferencia(org2,
   { transferencia:'3', fechaEntrada:'', fecha:'', origen:'CD X', cantidad:5 }, vTr2), '');
/*  La misma transferencia en el archivo historico y en el incremental: la
 *  fusion la frena antes, pero si llegara igual, vistasTr la atrapa. */
const vTr3 = Object.create(null), org3 = Object.create(null);
x.sumarTransferencia(org3, { transferencia:'5', fechaEntrada:'15/12/2026', origen:'CD Y', cantidad:7 }, vTr3);
es('la misma transferencia de otro archivo no vuelve a sumar',
   x.sumarTransferencia(org3, { transferencia:'5', fechaEntrada:'15/12/2026', origen:'CD Y', cantidad:7 }, vTr3),
   'repetida');
es('y los pallets siguen siendo los mismos', org3['2026-12-15|CD Y'].pallets, 7);

console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
process.exit(mal ? 1 : 0);
