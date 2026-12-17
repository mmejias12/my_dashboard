#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/test-armar-stock-historico.js
 *      node scripts/test-armar-stock-historico.js
 * ------------------------------------------------------------------------- */
'use strict';

const x = require('./armar-stock-historico.js');
let ok = 0, mal = 0;
function es(t, dado, esp) {
  const a = JSON.stringify(dado), b = JSON.stringify(esp);
  if (a === b) ok++; else { mal++; console.log('  FALLA  ' + t + '\n    dado ' + a + '\n    esperado ' + b); }
}
function cierto(t, v) { if (v) ok++; else { mal++; console.log('  FALLA  ' + t); } }

console.log('LA FECHA LLEGA DE CUATRO FORMAS');
/*  Este fue el defecto: SheetJS con raw:true devuelve el NUMERO de serie de
 *  Excel, no un texto. La primera version solo entendia texto y dejo fuera las
 *  423.300 filas sin que nada fallara: el informe salio con cero dias. */
es('numero de serie de Excel', x.fechaIso(45123), '2023-07-16');
es('otro numero de serie', x.fechaIso(46002), '2025-12-11');
es('un objeto Date', x.fechaIso(new Date(Date.UTC(2026, 11, 11))), '2026-12-11');
es('texto ISO', x.fechaIso('2026-12-11'), '2026-12-11');
es('texto dd/mm/aaaa', x.fechaIso('11/12/2026'), '2026-12-11');
es('el 3 de diciembre no es el 12 de marzo', x.fechaIso('03/12/2026'), '2026-12-03');
es('texto que es un numero de serie', x.fechaIso('45123'), '2023-07-16');

console.log('\nEL RANGO DEL NUMERO DE SERIE NO ES UN DETALLE');
/*  En la misma fila hay cantidades, que tambien son numeros. Sin el rango, un
 *  stock de 1.854 se convertiria en una fecha de 1905 y la serie quedaria llena
 *  de dias inventados. */
es('una cantidad chica no es fecha', x.fechaIso(1854), '');
es('un cero no es fecha', x.fechaIso(0), '');
es('un numero gigante tampoco', x.fechaIso(999999), '');
es('el borde de abajo queda fuera', x.fechaIso(x.SERIE_MIN - 1), '');
cierto('el borde de abajo entra', x.fechaIso(x.SERIE_MIN) !== '');
cierto('el borde de arriba entra', x.fechaIso(x.SERIE_MAX) !== '');
es('justo pasado el borde de arriba queda fuera', x.fechaIso(x.SERIE_MAX + 1), '');
es('null da vacio', x.fechaIso(null), '');
es('texto cualquiera da vacio', x.fechaIso('ayer'), '');
es('una fecha invalida da vacio', x.fechaIso(new Date('x')), '');

console.log('\nDE QUE MUNDO ES CADA ARCHIVO');
es('clientes', x.mundoDe('stock_CLIENTES_Todos_los_clientes_2023-07-16_to_2026-12-11.xlsx'), 'CLIENTES');
es('retail', x.mundoDe('stock_RETAIL_Todos_2023_2026.xlsx'), 'RETAIL');
es('bodegas propias por nombre de planta', x.mundoDe('stock_SANTIAGO_2026.xlsx'), 'REDTEC');
es('talca tambien', x.mundoDe('stock_TALCA_2026.xlsx'), 'REDTEC');
/*  Lo que no se reconoce NO se adivina: mezclar mundos suma stock de bodegas
 *  distintas y el total deja de significar nada. */
es('lo que no se reconoce da null', x.mundoDe('stock_otra_cosa.xlsx'), null);
es('null no revienta', x.mundoDe(null), null);

console.log('\nLAS BODEGAS DE UN SOCIO SE SUMAN DENTRO DEL DIA');
/*  Son posiciones distintas de la misma fecha. Sumar el stock de dos DIAS no
 *  significaria nada, pero el de dos bodegas del mismo dia si. */
const ac = Object.create(null);
const FILAS = [
  [45123, 'CLIENTES', 'ALIFRUT', 'ALIFRUT-001', 'Alifrut uno', '11111111110', 100, 20, 500],
  [45123, 'CLIENTES', 'ALIFRUT', 'ALIFRUT-002', 'Alifrut dos', '11111111110', 50, 10, 300],
  [45123, 'CLIENTES', 'SMARPACK', 'SMARPACK-001', 'Smarpack', '11111111110', 5, 0, 80],
  [45124, 'CLIENTES', 'ALIFRUT', 'ALIFRUT-001', 'Alifrut uno', '11111111110', 0, 40, 460]
];
es('entran las cuatro filas', x.agregar(ac, FILAS, 'CLIENTES'), 4);
const k = '2023-07-16\u0000CLIENTES\u0000ALIFRUT';
es('el stock de las dos bodegas se suma', ac[k].stock, 800);
es('las entradas tambien', ac[k].entradas, 150);
es('y las salidas', ac[k].salidas, 30);
es('y dice cuantas bodegas aportaron', ac[k].bodegas, 2);
es('el otro socio queda aparte', ac['2023-07-16\u0000CLIENTES\u0000SMARPACK'].stock, 80);
es('y el otro dia tambien', ac['2023-07-17\u0000CLIENTES\u0000ALIFRUT'].stock, 460);

console.log('\nLO QUE NO ENTRA');
const ac2 = Object.create(null);
es('una fila sin fecha no entra',
   x.agregar(ac2, [[null, 'CLIENTES', 'X', 'X-1', '', '', 1, 0, 1]], 'CLIENTES'), 0);
es('una fila sin socio tampoco',
   x.agregar(ac2, [[45123, 'CLIENTES', '  ', 'X-1', '', '', 1, 0, 1]], 'CLIENTES'), 0);
es('y no dejan rastro', Object.keys(ac2).length, 0);
es('una fila nula no revienta',
   x.agregar(ac2, [null, [45123, 'CLIENTES', 'Y', 'Y-1', '', '', 1, 0, 1]], 'CLIENTES'), 1);
es('sin filas no hace nada', x.agregar(ac2, null, 'CLIENTES'), 0);

console.log('\nEL MISMO SOCIO EN DOS MUNDOS NO SE MEZCLA');
/*  Un socio puede tener stock en su bodega y en un CD de retail. Son mundos
 *  distintos y sumarlos daria un stock que no existe en ninguna parte. */
const ac3 = Object.create(null);
x.agregar(ac3, [[45123, 'CLIENTES', 'WALMART', 'W-1', '', '', 0, 0, 100]], 'CLIENTES');
x.agregar(ac3, [[45123, 'RETAIL', 'WALMART', 'W-9', '', '', 0, 0, 900]], 'RETAIL');
es('quedan dos entradas', Object.keys(ac3).length, 2);
es('cada una con lo suyo',
   [ac3['2023-07-16\u0000CLIENTES\u0000WALMART'].stock,
    ac3['2023-07-16\u0000RETAIL\u0000WALMART'].stock], [100, 900]);

console.log('\nLA COMPRESION A INDICES');
const C = x.comprimir(ac);
es('tres dias no, dos', C.dias, ['2023-07-16', '2023-07-17']);
es('los socios van indexados', C.socios.sort(), ['ALIFRUT', 'SMARPACK']);
es('un mundo', C.mundos, ['CLIENTES']);
es('cuatro filas se vuelven tres dia-socio', C.filas.length, 3);
/*  La fila es posicional: [dia, mundo, socio, entradas, salidas, stock, bodegas].
 *  Si cambiara el orden, la pagina leeria el stock como si fueran entradas. */
const f0 = C.filas[0];
es('la fila tiene siete posiciones', f0.length, 7);
es('la primera apunta al primer dia', C.dias[f0[0]], '2023-07-16');
es('el stock va en la posicion 5',
   C.filas.map(f => f[5]).sort((a, b) => a - b), [80, 460, 800]);
/*  Las posiciones 3 y 4 son entradas y salidas, EN ESE ORDEN. Si se dieran
 *  vuelta, la pagina mostraria las salidas como entradas y nadie lo notaria:
 *  los dos son numeros plausibles. ALIFRUT del primer dia tiene 150 de entrada
 *  y 30 de salida, que son distintos a proposito. */
const fAli = C.filas.find(function (f) {
  return C.socios[f[2]] === 'ALIFRUT' && C.dias[f[0]] === '2023-07-16';
});
es('la posicion 3 son las entradas', fAli[3], 150);
es('la posicion 4 son las salidas', fAli[4], 30);
es('la posicion 5 es el stock', fAli[5], 800);
es('la posicion 6 son las bodegas que aportaron', fAli[6], 2);

/*  El orden tiene que ser por dia y despues por socio, SIN depender del orden en
 *  que se agregaron. Aca se arma a proposito al reves: primero el dia 2, y
 *  dentro del dia 1 primero el socio que va segundo alfabeticamente. */
const acDesordenado = Object.create(null);
x.agregar(acDesordenado, [
  [45124, 'CLIENTES', 'ZETA', 'Z-1', '', '', 0, 0, 9],
  [45123, 'CLIENTES', 'ZETA', 'Z-1', '', '', 0, 0, 8],
  [45123, 'CLIENTES', 'ALFA', 'A-1', '', '', 0, 0, 7]
], 'CLIENTES');
const CD = x.comprimir(acDesordenado);
es('el primer dia queda primero aunque se haya agregado segundo',
   CD.dias[CD.filas[0][0]], '2023-07-16');
es('y dentro del dia, el socio alfabeticamente primero',
   CD.socios[CD.filas[0][2]], 'ALFA');
es('el ultimo es el dia siguiente', CD.dias[CD.filas[2][0]], '2023-07-17');
/*  El orden tiene que ser estable o el archivo cambia solo entre corridas. */
const C2 = x.comprimir(ac);
es('comprimir dos veces da lo mismo', JSON.stringify(C2.filas), JSON.stringify(C.filas));
es('sin nada da listas vacias', x.comprimir(Object.create(null)).filas, []);

console.log('\nUN DIA SIN FILA NO ES UN DIA EN CERO');
es('caza el dia que falta',
   x.huecosDeCalendario(['2026-01-01', '2026-01-03']), ['2026-01-02']);
es('dos seguidos',
   x.huecosDeCalendario(['2026-01-01', '2026-01-04']), ['2026-01-02', '2026-01-03']);
es('sin huecos da vacio',
   x.huecosDeCalendario(['2026-01-01', '2026-01-02', '2026-01-03']), []);
/*  Los bordes no son huecos: el rango lo define el propio archivo. */
es('un solo dia no tiene huecos', x.huecosDeCalendario(['2026-01-01']), []);
es('sin dias tampoco', x.huecosDeCalendario([]), []);
es('desordenados igual funciona',
   x.huecosDeCalendario(['2026-01-03', '2026-01-01']), ['2026-01-02']);
/*  Cruzando un fin de mes y un anio bisiesto, que es donde se cuela un defecto
 *  de aritmetica de fechas. */
es('cruza febrero bisiesto',
   x.huecosDeCalendario(['2024-02-28', '2024-03-01']), ['2024-02-29']);
/*  MEDIDO: con aritmetica de hora LOCAL de Chile, avanzar un dia desde la
 *  medianoche UTC devuelve el mismo dia en el cambio de horario —el 6 de
 *  septiembre de 2026 es uno de los ocho casos entre 2024 y 2027—. El recorrido
 *  se quedaria pegado o se saltaria un dia. Por eso las pruebas corren con
 *  TZ=America/Santiago: en UTC esto no se ve. */
es('cruza el inicio del horario de verano de Chile',
   x.huecosDeCalendario(['2026-09-04', '2026-09-08']),
   ['2026-09-05', '2026-09-06', '2026-09-07']);
es('y el fin del horario de verano',
   x.huecosDeCalendario(['2026-04-04', '2026-04-08']),
   ['2026-04-05', '2026-04-06', '2026-04-07']);

console.log('\nNUMEROS Y CSV');
es('num con coma decimal', x.num('1,5'), 1.5);
es('num con basura da 0', x.num('x'), 0);
es('num con null da 0', x.num(null), 0);
es('num conserva el negativo', x.num(-5), -5);
es('celda con punto y coma se entrecomilla', x.celdaCsv('a;b'), '"a;b"');
es('el decimal va con coma', x.celdaCsv(1.5), '1,5');
es('el cero es un valor', x.celdaCsv(0), '0');
es('csv con cabecera',
   x.aCsv([{ a: 1, b: 'x' }], ['a', 'b']), 'a;b\r\n1;x');

console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
process.exit(mal ? 1 : 0);
