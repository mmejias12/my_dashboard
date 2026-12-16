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
es('una OT de pallet blanco no entra',
   x.sumarLineaOt(ac7, { padre:'REP-PAL-BLANCO-REPARA', doc:'z', plan:10,
                         cierre:'01/01/2026', comp:'21111111110', consumido:1 }, v7), false);
es('y no deja rastro', Object.keys(ac7).length, 0);
es('una linea sin fecha no entra',
   x.sumarLineaOt(ac7, { padre:'REP-PAL-ROJOS', doc:'y', plan:10, comp:'21111111110', consumido:1 }, v7), false);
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

console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
process.exit(mal ? 1 : 0);
