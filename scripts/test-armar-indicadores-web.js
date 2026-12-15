#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/test-armar-indicadores-web.js
 *      node scripts/test-armar-indicadores-web.js
 * ------------------------------------------------------------------------- */
'use strict';

const x = require('./armar-indicadores-web.js');
let ok = 0, mal = 0;
function es(t, dado, esp) {
  const a = JSON.stringify(dado), b = JSON.stringify(esp);
  if (a === b) ok++; else { mal++; console.log('  FALLA  ' + t + '\n    dado ' + a + '\n    esperado ' + b); }
}
function cierto(t, v) { if (v) ok++; else { mal++; console.log('  FALLA  ' + t); } }

/*  Una entrada con TODO lo que el extractor deja, incluido lo que no puede
 *  salir a la web. */
const CAM = {
  generado: '2026-12-15T15:12:02.422Z',
  rango: { desde: '2026-01', hasta: '2026-12' },
  rrhh: {
    empleados: [
      { employeeCode: 'E1', employeeName: 'Juan Perez', identification: '11111111-1',
        area1: 'PRODUCCION', fechaContratacion: '2026-03-10', birthDate: '1990-01-01' },
      { employeeCode: 'E2', employeeName: 'Ana Soto', identification: '22222222-2',
        area1: 'PRODUCCION', fechaContratacion: '2014-04-01' },
      { employeeCode: 'E3', employeeName: 'Luis Rojas', identification: '33333333-3',
        area1: 'COMERCIAL', fechaContratacion: '2026-11-02' }
    ],
    ausencias: [
      { mes: '2026-03', hay: true, filas: [
        { employeeCode: 'E1', employeeName: 'Juan Perez', identification: '11111111-1',
          permissionTypeName: 'Vacaciones', dias: 5 },
        { employeeCode: 'E2', employeeName: 'Ana Soto', identification: '22222222-2',
          permissionTypeName: 'Licencia', dias: 3 } ] },
      { mes: '2026-11', hay: true, filas: [
        { employeeCode: 'E3', employeeName: 'Luis Rojas', identification: '33333333-3',
          permissionTypeName: 'Vacaciones', dias: 2 } ] }
    ]
  },
  camiones: {
    porPatenteMes: [
      { patente: 'CCRC36', mes: '2026-11', capacidad: 540, razonSocial: 'TRANSPORTES X',
        chofer: 'PEDRO SOTO', operaciones: 40, pallets: 20000, lineas: {} },
      { patente: 'XX0000', mes: '2026-11', capacidad: null, razonSocial: '',
        chofer: 'AJENO', operaciones: 500, pallets: 90000 }
    ],
    porMes: [{ mes: '2026-11', operaciones: 3000, pallets: 200000, patentes: 700 }],
    sinPatente: { filas: 123, pallets: 456 }
  },
  iccDetalle: {
    porItem: [
      { item: '21111111110', mes: '2026-11', descripcion: 'TABLA SUPERFICIE', cantidad: 100, monto: 32000, lineas: 4 }
    ]
  }
};

const OUT = x.armar(CAM);

console.log('LO QUE NO PUEDE SALIR A LA WEB');
/*  Esta es la prueba que importa: el resultado completo, ya serializado, no
 *  puede contener ninguno de los campos prohibidos. Si manana alguien agrega
 *  un campo con nombre o RUT, esto falla antes de que el archivo se publique. */
es('el resultado no trae ningun campo prohibido', x.camposProhibidos(OUT), []);
const texto = JSON.stringify(OUT);
cierto('ningun nombre de persona aparece en el texto',
  !/Juan Perez|Ana Soto|Luis Rojas|PEDRO SOTO/.test(texto));
cierto('ningun RUT aparece en el texto', !/11111111-1|22222222-2|33333333-3/.test(texto));
/*  El filtro tiene que encontrar un campo prohibido aunque este enterrado en un
 *  arreglo dentro de un objeto, que es como venian las ausencias. */
es('encuentra un prohibido anidado',
   x.camposProhibidos({ a: { b: [{ identification: '1' }] } }), ['identification']);
es('no se repite el mismo prohibido',
   x.camposProhibidos({ a: [{ rut: 1 }, { rut: 2 }] }), ['rut']);
es('un objeto limpio no reporta nada', x.camposProhibidos({ a: { b: [1, 2, 3] } }), []);
/*  Una estructura circular no puede colgar al filtro: si se colgara, el script
 *  no publicaria nunca y nadie sabria por que. */
const circ = { a: 1 }; circ.yo = circ;
es('una referencia circular no lo cuelga', x.camposProhibidos(circ), []);

console.log('\nCAMIONES');
es('solo entra la flota con capacidad', OUT.camiones.porPatenteMes.length, 1);
es('y es la patente con capacidad', OUT.camiones.porPatenteMes[0].patente, 'CCRC36');
/*  La patente SI se publica: es de la empresa y va en la guia. El chofer NO. */
cierto('la patente se conserva', OUT.camiones.porPatenteMes[0].patente === 'CCRC36');
cierto('el chofer no viaja', !('chofer' in OUT.camiones.porPatenteMes[0]));
es('el transportista se conserva', OUT.camiones.porPatenteMes[0].transportista, 'TRANSPORTES X');
es('las operaciones sin patente se conservan', OUT.camiones.sinPatente.filas, 123);

console.log('\nRRHH AGREGADO');
es('cuenta los vigentes', OUT.rrhh.vigentes, 3);
es('agrupa por area', OUT.rrhh.porArea, { PRODUCCION: 2, COMERCIAL: 1 });
/*  Talana no siempre llena area1: cuando falta, el area viene en
 *  departmentName. Y si no viene ninguna de las dos, la persona NO puede
 *  desaparecer del conteo: va en "(sin area)", porque un total que no suma la
 *  dotacion completa es peor que una fila fea. */
es('cae en departmentName cuando falta area1',
   x.armar({ rrhh: { empleados: [{ departmentName: 'BODEGA' }], ausencias: [] } }).rrhh.porArea,
   { BODEGA: 1 });
es('sin ninguna de las dos va a (sin area)',
   x.armar({ rrhh: { empleados: [{ employeeCode: 'E9' }], ausencias: [] } }).rrhh.porArea,
   { '(sin área)': 1 });
cierto('y la persona sigue contada en el total',
  x.armar({ rrhh: { empleados: [{ employeeCode: 'E9' }], ausencias: [] } }).rrhh.vigentes === 1);
es('los tipos van ordenados', OUT.rrhh.tipos, ['Licencia', 'Vacaciones']);
/*  La dotacion al cierre cuenta a los vigentes ya contratados ese mes: en marzo
 *  son E1 (10-mar) y E2 (2014), no E3 (nov). */
es('la dotacion de marzo', OUT.rrhh.meses[0].dotacion, 2);
es('la dotacion de noviembre', OUT.rrhh.meses[1].dotacion, 3);
es('las altas del mes', [OUT.rrhh.meses[0].altas, OUT.rrhh.meses[1].altas], [1, 1]);
es('las ausencias van por tipo', OUT.rrhh.meses[0].ausencias, { Licencia: 1, Vacaciones: 1 });
/*  Un tipo que no ocurrio ese mes va en cero y no ausente: asi la tabla de la
 *  pagina tiene todas las columnas en todos los meses. */
es('un tipo sin casos ese mes va en cero', OUT.rrhh.meses[1].ausencias.Licencia, 0);
es('los dias se suman', OUT.rrhh.meses[0].diasAusencia, 8);
cierto('el JSON advierte que no estan los que se fueron', /solo a las personas vigentes/.test(OUT.rrhh._ojo));

console.log('\nICC');
es('el consumo viaja completo', OUT.icc.porItemMes.length, 1);
es('con descripcion y monto',
   [OUT.icc.porItemMes[0].descripcion, OUT.icc.porItemMes[0].monto], ['TABLA SUPERFICIE', 32000]);

console.log('\nNO TODA SALIDA ES CONSUMO DE COMPONENTES');
/*  Este fue el defecto: la pagina sumaba los 180 codigos y daba 2.747.820.438,
 *  cuando el consumo de componentes son 2.502.242.331. La diferencia son el
 *  pallet terminado, la mano de obra y los servicios internos. */
es('el pallet terminado no es componente', x.claseItem('11111111110'), 'pallet');
/*  Pero los semielaborados SI: son piezas a medio armar que se consumen. */
es('el semielaborado de piso si', x.claseItem('11111111110-1'), 'componente');
es('el de superficie tambien', x.claseItem('11111111110-2'), 'componente');
es('el modulo de armado es fabricacion', x.claseItem('MOD-FAB-PAL-ROJ'), 'fabricacion');
es('el de reparacion es reparacion', x.claseItem('MOD-REP-PAL-ROJ TALCA'), 'reparacion');
/*  REP-PAL-* son servicios internos a costo cero y podrian ser los mismos
 *  pallets contados por otra via: no se mezclan con los modulos de mano de obra. */
es('REP-PAL no se mezcla con la mano de obra', x.claseItem('REP-PAL-ROJOS'), 'reparacion interna');
es('el servicio de chaflan es servicio', x.claseItem('SERV-CHAF-APR'), 'servicio');
es('el transporte interplanta tambien', x.claseItem('TRANSP-INTERPLANTA-PALLETS'), 'servicio');
es('una tabla es componente', x.claseItem('21111111110'), 'componente');
es('un codigo vacio cae en componente', x.claseItem(''), 'componente');

console.log('\nFAMILIAS Y LA MADERA EN DOS UNIDADES');
es('la tabla por unidad', x.familiaDe('21111111110', 'TABLA SUPERFICIE 18 x 100 x 1000'), 'Tablas');
/*  El mismo articulo en metros cubicos va a una familia aparte: si se sumaran,
 *  la misma madera se contaria dos veces. */
es('la misma tabla en M3 va aparte',
   x.familiaDe('21114511110', 'TABLA SUPERFICIE 18 x 100 x 1000 (M3)'), 'Tablas (en M3)');
es('la vara de taco en M3 tambien',
   x.familiaDe('24112511110', 'VARAS DE TACO  90 x 100 x 3200 (M3)'), 'Tacos y varas (en M3)');
/*  Un clavo en M3 no tiene sentido y no existe, pero si apareciera NO debe
 *  inventarse una familia en M3: la separacion es solo para la madera. */
es('un clavo no se separa por M3', x.familiaDe('30114001110', 'ROLLO CLAVO (M3)'), 'Clavos');
es('la tinta', x.familiaDe('47114211110', 'TINTA PALLETS ROJO REDTEC'), 'Pintura y tinta');
es('el gas licuado es insumo', x.familiaDe('60018000491', 'GAS LICUADO'), 'Insumos, repuestos y EPP');
es('el pallet terminado tiene su propia familia',
   x.familiaDe('11111111110', 'PALLET REDTEC ROJO'), 'Pallet terminado');
es('la mano de obra tambien', x.familiaDe('MOD-REP-PAL-ROJ', 'COSTOS MO'), 'Mano de obra');
es('los servicios tambien', x.familiaDe('SERV-CHAF-APR', '(INTERNO)'), 'Servicios internos');
es('un codigo desconocido cae en Otros', x.familiaDe('99999', 'ALGO'), 'Otros');
cierto('esM3 reconoce el parentesis', x.esM3('TABLA (M3)'));
cierto('y la palabra suelta', x.esM3('TABLA EN M3'));
cierto('pero no una palabra que la contenga', !x.esM3('TABLA M30 x 20'));
cierto('ni una descripcion vacia', !x.esM3(''));

console.log('\nLA CLASE VIAJA EN EL DATO');
cierto('cada cruce trae su clase', OUT.icc.porItemMes.every(function(r){ return !!r.clase; }));
cierto('y su familia', OUT.icc.porItemMes.every(function(r){ return !!r.familia; }));

console.log('\nFECHAS Y NUMEROS');
es('ultimo dia de un mes de 31', x.ultimoDia('2026-01'), '2026-01-31');
es('ultimo dia de febrero', x.ultimoDia('2026-02'), '2026-02-28');
es('febrero bisiesto', x.ultimoDia('2024-02'), '2024-02-29');
es('num con basura da 0', x.num('x'), 0);
es('num con null da 0', x.num(null), 0);
es('num conserva el negativo', x.num('-5'), -5);

console.log('\nENTRADAS VACIAS');
const V = x.armar({});
es('sin datos no revienta y deja listas vacias',
   [V.camiones.porPatenteMes.length, V.rrhh.vigentes, V.icc.porItemMes.length], [0, 0, 0]);
es('tampoco con null', x.armar(null).rrhh.vigentes, 0);
es('y el filtro sigue limpio', x.camposProhibidos(V), []);

/* ═══════════════════════════════ QUE PASA SI ALGO PROHIBIDO SE COLARA ══ */

console.log('\nEL SCRIPT SE DETIENE EN VEZ DE PUBLICAR');
/*  La prueba de fuego del archivo: si el resultado trajera un campo prohibido,
 *  main NO puede escribir nada. Se corre de verdad, en un proceso aparte, con
 *  un prohibido metido a la fuerza en la lista para simular el descuido. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'indweb-'));
const ent = path.join(tmp, 'entrada.json');
const sal = path.join(tmp, 'salida.json');
fs.writeFileSync(ent, JSON.stringify(CAM));

/*  Primero el camino sano: con la entrada normal tiene que escribir. */
let salioBien = 0;
try {
  execFileSync(process.execPath, [path.join(__dirname, 'armar-indicadores-web.js'),
    '--entrada=' + ent, '--salida=' + sal], { stdio: 'pipe' });
} catch (e) { salioBien = 1; }
es('con la entrada normal termina bien', salioBien, 0);
cierto('y escribe el archivo', fs.existsSync(sal));
cierto('que no trae nombres', !/Juan Perez|11111111-1/.test(fs.readFileSync(sal, 'utf8')));

/*  Ahora el descuido: se agrega "patente" a la lista de prohibidos, que SI esta
 *  en el resultado. Con eso main tiene que fallar y NO dejar archivo. */
fs.unlinkSync(sal);
const parche = path.join(tmp, 'parche.js');
fs.writeFileSync(parche,
  "const m = require(" + JSON.stringify(path.join(__dirname, 'armar-indicadores-web.js')) + ");\n" +
  "m.PROHIBIDOS.push('patente');\n" +
  "m.main(['--entrada=" + ent.replace(/\\/g, '\\\\') + "','--salida=" + sal.replace(/\\/g, '\\\\') + "']);\n");
let fallo = 0;
try { execFileSync(process.execPath, [parche], { stdio: 'pipe' }); }
catch (e) { fallo = 1; }
es('con un campo prohibido termina con error', fallo, 1);
cierto('y NO deja archivo escrito', !fs.existsSync(sal));
fs.rmSync(tmp, { recursive: true, force: true });

console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
process.exit(mal ? 1 : 0);
