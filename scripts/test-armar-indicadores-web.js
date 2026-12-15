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
