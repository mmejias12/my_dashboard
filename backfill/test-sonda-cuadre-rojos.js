#!/usr/bin/env node
'use strict';
// ============================================================================
//  backfill/test-sonda-cuadre-rojos.js  ·  suite de la sonda del cuadre
//
//  SIN RED Y SIN STORAGE: sólo las partes puras. Lo que toca Azure y al
//  proveedor vive en main(), y ahí no hay nada que decidir salvo pegar las
//  piezas; lo que decide —a qué universo va cada bodega, qué concepto es cada
//  par, si el espejo cierra— está acá.
//
//  EL FIXTURE ES EL INFORME REAL del 01→07-dic-2026, leído del propio
//  "Informe de Cuadre" de M2LINK. No son números inventados: si esta suite
//  pasa, la sonda reproduce un cuadre que ya existe y que el proveedor declara
//  con residuo cero.
// ============================================================================

const S = require('./sonda-cuadre-rojos.js');

let pasan = 0, fallan = 0;
function ok(cond, txt) {
  if (cond) { pasan++; console.log('  ok   ' + txt); }
  else { fallan++; console.log('  FALLA ' + txt); }
}
function titulo(t) { console.log('\n-- ' + t + ' --'); }

/*  EL CUADRE REAL, 01→07-dic-2026, SAP en vivo. Las dos patas cierran con
 *  residuo 0 según el propio informe. */
const OFICIAL_CLIENTES = {
  saldoInicial: 214975, saldoFinal: 218813,
  emision: 28299, devolucion: 3347, transferencias: 24566,
  entradaPalletReversa: 3483, salidaPalletReconfirmar: 31,
  retiros: 0, otrasEntradas: 0, otrasSalidas: 0, reubicacionSistema: 0
};
const OFICIAL_RETAIL = {
  saldoInicial: 569411, saldoFinal: 566640,
  transferencias: 24566, salidaPalletReconfirmar: 31, otrasEntradas: 0,
  entradaPalletReversa: 3483, retiros: 23885, otrasSalidas: 0, reubicacionSistema: 0,
  emision: 0, devolucion: 0
};

/*  Líneas que reproducen ese cuadre. Una por concepto, con las bodegas reales
 *  del pool: CLIENTES, RETAIL y una de planta (RT13-105 DISPONIBLE). */
function lineasDelInforme() {
  const L = (desde, hacia, cantidad) => ({
    ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', tipo: 'traspaso',
    desde: desde, hacia: hacia, cantidad: cantidad
  });
  return [
    L('RT13-105', 'CLIENTES', 28299),   // emisión
    L('CLIENTES', 'RT13-100', 3347),    // devolución
    L('CLIENTES', 'RETAIL', 24566 + 31),// transferencias + reconfirmar, juntas
    L('RETAIL', 'CLIENTES', 3483),      // entrada pallet (reversa)
    L('RETAIL', 'RT13-100', 23885)      // retiros
  ];
}

/* ── universos ─────────────────────────────────────────────────────────── */

titulo('a qué universo va cada bodega');
ok(S.universoDe('CLIENTES') === 'CLIENTES', 'CLIENTES');
ok(S.universoDe('RETAIL') === 'RETAIL', 'RETAIL');
ok(S.universoDe('RETAILERS') === 'RETAIL', 'RETAILERS también es retail: el código convive con RETAIL');
ok(S.universoDe('RT13-100') === 'REDTEC', 'una bodega de planta de Santiago');
ok(S.universoDe('RT07-120') === 'REDTEC', 'y una de Talca');
ok(S.universoDe('rt04-110') === 'REDTEC', 'sin importar la caja');
ok(S.universoDe('  RETAIL ') === 'RETAIL', 'ni los espacios de más');
ok(S.universoDe('ZWM08') === '?',
   'una bodega desconocida NO cae en REDTEC por omisión: queda en ? y se informa');
ok(S.universoDe('RT9') === '?', 'ni un prefijo parecido pero mal formado');
ok(S.universoDe(null) === null && S.universoDe('') === null,
   'una punta vacía es null, que no es lo mismo que desconocida');
ok(S.universoDe('ZWM08', { ZWM08: 'RETAIL' }) === 'RETAIL', 'el mapa externo la resuelve');

titulo('el concepto sale del par');
ok(S.conceptoDePar('REDTEC', 'CLIENTES') === 'emision', 'REDTEC → CLIENTES es emisión');
ok(S.conceptoDePar('CLIENTES', 'REDTEC') === 'devolucion', 'CLIENTES → REDTEC es devolución');
ok(S.conceptoDePar('RETAIL', 'REDTEC') === 'retiros', 'RETAIL → REDTEC es retiro');
ok(S.conceptoDePar('RETAIL', 'CLIENTES') === 'entradaPalletReversa', 'RETAIL → CLIENTES es la reversa');
ok(S.conceptoDePar('CLIENTES', 'RETAIL') === 'transferencias+reconfirmar',
   'CLIENTES → RETAIL son las dos juntas, porque el par no las separa');
ok(S.conceptoDePar('CLIENTES', 'CLIENTES') === 'interno', 'el mismo universo es interno y netea');
ok(S.conceptoDePar('REDTEC', null) === null, 'una sola punta no es un par');
ok(S.conceptoDePar('?', 'CLIENTES') === null, 'un universo desconocido no inventa concepto');
ok(S.conceptoDePar(null, null) === null,
   'DOS puntas vacías tampoco son "interno": sin esa guarda, null === null se leería como el mismo universo');

/* ── clasificación ─────────────────────────────────────────────────────── */

titulo('clasificar las líneas del informe real');
const r = S.clasificar(lineasDelInforme());
ok(r.clientes.emision === 28299, 'emisión 28.299');
ok(r.clientes.devolucion === 3347, 'devolución 3.347');
ok(r.clientes['transferencias+reconfirmar'] === 24597, 'transferencias + reconfirmar 24.597 (24.566 + 31)');
ok(r.clientes.entradaPalletReversa === 3483, 'reversa 3.483');
ok(r.retail.retiros === 23885, 'retiros 23.885');
ok(r.retail['transferencias+reconfirmar'] === 24597, 'y retail recibe lo mismo que clientes entrega');

titulo('los netos reproducen el informe');
ok(S.netoClientes(r.clientes) === 3838,
   'clientes +3.838, que es 218.813 − 214.975: ' + S.netoClientes(r.clientes));
ok(S.netoRetail(r.retail) === -2771,
   'retail −2.771, que es 566.640 − 569.411: ' + S.netoRetail(r.retail));
ok(OFICIAL_CLIENTES.saldoInicial + S.netoClientes(r.clientes) === OFICIAL_CLIENTES.saldoFinal,
   'y aplicado al saldo inicial de clientes da el saldo final del informe');
ok(OFICIAL_RETAIL.saldoInicial + S.netoRetail(r.retail) === OFICIAL_RETAIL.saldoFinal,
   'lo mismo en retail');

titulo('el desglose por par real de bodegas');
ok(r.pares.emision['RT13-105 > CLIENTES'] === 28299,
   'cada concepto guarda de qué bodega a qué bodega vino: ' +
   JSON.stringify(r.pares.emision));
const rDos = S.clasificar(lineasDelInforme().concat([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RT13-110', hacia: 'CLIENTES', cantidad: 302 }
]));
ok(Object.keys(rDos.pares.emision).length === 2 &&
   rDos.pares.emision['RT13-110 > CLIENTES'] === 302,
   'y dos bodegas distintas aportando al mismo concepto se ven por separado, ' +
   'que es lo que permite encontrar la que sobra cuando hay brecha');

ok((function () {
  // dos lineas del MISMO par tienen que sumarse, no pisarse
  const rr = S.clasificar([
    { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RT13-105', hacia: 'CLIENTES', cantidad: 100 },
    { ItemCode: S.ITEM_DEF, DocDate: '2026-12-04', desde: 'RT13-105', hacia: 'CLIENTES', cantidad: 250 }
  ]);
  return rr.pares.emision['RT13-105 > CLIENTES'] === 350;
})(), 'y dos líneas del mismo par se acumulan en vez de pisarse');

titulo('las reglas por par concreto');
ok(S.reglaDe({ 'CLIENTES > RT13-105': 'fuera' }, 'clientes', ' rt13-105 ') === 'fuera',
   'la llave se compara normalizada, como el resto');
ok(S.reglaDe(null, 'A', 'B') === null && S.reglaDe({}, 'A', 'B') === null, 'sin regla, null');

/*  LA HIPÓTESIS QUE DEJÓ LA PRIMERA CORRIDA: CLIENTES > RT13-105 valía 540,
 *  que es EXACTAMENTE la brecha de devolución contra el proveedor. */
const conRegla = S.clasificar(lineasDelInforme().concat([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'CLIENTES', hacia: 'RT13-105', cantidad: 540 }
]), null, { 'CLIENTES > RT13-105': 'fuera' });
ok(conRegla.clientes.devolucion === 3347,
   'con la regla, esa línea NO suma a devolución: ' + conRegla.clientes.devolucion);
ok(conRegla.reclasificadas['CLIENTES > RT13-105 -> fuera'] === 540,
   'y queda informada aparte con su volumen, no desaparecida');

const sinRegla = S.clasificar(lineasDelInforme().concat([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'CLIENTES', hacia: 'RT13-105', cantidad: 540 }
]));
ok(sinRegla.clientes.devolucion === 3887,
   'y sin la regla sí suma, que es el comportamiento por omisión: ' + sinRegla.clientes.devolucion);

const mueve = S.clasificar([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RT04-160', hacia: 'CLIENTES', cantidad: 826 }
], null, { 'RT04-160 > CLIENTES': 'otrasEntradas' });
ok(mueve.clientes.emision === 0 && mueve.retail.otrasEntradas === 826,
   'una regla a un concepto válido mueve la línea a ese concepto en vez de sacarla');

const inventado = S.clasificar([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RT13-105', hacia: 'CLIENTES', cantidad: 100 }
], null, { 'RT13-105 > CLIENTES': 'loQueSea' });
ok(inventado.clientes.emision === 0 && inventado.retail.retiros === 0,
   'un concepto inventado NO entra en ninguna pata: una regla mal puesta baja el total, no lo cuadra');

titulo('las dos reglas confirmadas contra noviembre');
ok(S.REGLAS_FIJAS['CLIENTES > RT13-105'] === 'fuera' &&
   S.REGLAS_FIJAS['RT04-160 > CLIENTES'] === 'fuera',
   'las dos están declaradas en el código, no en un archivo suelto');
/*  Noviembre cerrado: sin las reglas la brecha de devolución era +3.244 y con
 *  ellas +120. El caso chico reproduce la mecánica. */
const nov = [
  { ItemCode: S.ITEM_DEF, DocDate: '2026-11-03', desde: 'CLIENTES', hacia: 'RT07-120', cantidad: 12618 },
  { ItemCode: S.ITEM_DEF, DocDate: '2026-11-03', desde: 'CLIENTES', hacia: 'RT13-105', cantidad: 3124 },
  { ItemCode: S.ITEM_DEF, DocDate: '2026-11-03', desde: 'RT04-160', hacia: 'CLIENTES', cantidad: 3164 },
  { ItemCode: S.ITEM_DEF, DocDate: '2026-11-03', desde: 'RT13-105', hacia: 'CLIENTES', cantidad: 120777 }
];
const conFijas = S.clasificar(nov, null, S.REGLAS_FIJAS);
ok(conFijas.clientes.devolucion === 12618,
   'con las reglas, la devolución da el oficial de noviembre: ' + conFijas.clientes.devolucion);
ok(conFijas.clientes.emision === 120777,
   'y la emisión también: ' + conFijas.clientes.emision);
const sinFijas = S.clasificar(nov);
ok(sinFijas.clientes.devolucion === 12618 + 3124 && sinFijas.clientes.emision === 120777 + 3164,
   'sin ellas, las dos se van por los 3.1xx que las reglas sacan');

titulo('la ley del campo');
const ley = S.leyDelCampo(r.clientes, r.retail);
ok(ley.frontera === 1067, 'la frontera con REDTEC mueve +1.067: ' + ley.frontera);
ok(ley.cuadra, 'y es exactamente la suma de las dos patas (3.838 − 2.771)');

titulo('el espejo');
const esp = S.espejo(r.clientes, r.retail);
ok(esp.length === 2 && esp.every(e => e.cuadra), 'los conceptos compartidos valen lo mismo en las dos patas');

titulo('una línea de una sola punta no entra en el cuadre');
const r2 = S.clasificar(lineasDelInforme().concat([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', tipo: 'salida', desde: 'RT13-100', hacia: null, cantidad: 500 }
]));
ok(r2.unaPunta === 1 && r2.palletsUnaPunta === 500, 'se cuenta aparte: ' + r2.unaPunta);
ok(r2.sinPar.length === 0,
   'y NO cae además en sinPar: contarla dos veces la haría parecer un problema de clasificación');
ok(r2.usadas === 5, 'las usadas siguen siendo las cinco del informe: ' + r2.usadas);
ok(S.netoClientes(r2.clientes) === 3838 && S.netoRetail(r2.retail) === -2771,
   'y no mueve ninguna de las dos patas: los documentos de producción cambian el pool total, no el reparto');

titulo('lo que no se puede clasificar se informa, no se reparte');
const r3 = S.clasificar(lineasDelInforme().concat([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', tipo: 'traspaso', desde: 'ZWM08', hacia: 'CLIENTES', cantidad: 999 }
]));
ok(r3.sinPar.length === 1 && r3.sinPar[0].cantidad === 999, 'queda en sinPar con su volumen');
ok(S.netoClientes(r3.clientes) === 3838,
   'y NO se suma a ningún concepto: un total que se traga lo desconocido cuadra mintiendo');
ok(!!r3.bodegas.ZWM08 && r3.bodegas.ZWM08.universo === '?',
   'pero la bodega sí aparece en el mapa, con su universo sin resolver');
ok(r3.usadas === 5,
   'y no se cuenta como usada: una línea que no se pudo clasificar no es una línea clasificada');

titulo('la misma bodega escrita distinto es UNA bodega');
const r6 = S.clasificar([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RETAIL', hacia: 'CLIENTES', cantidad: 100 },
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: ' retail ', hacia: 'CLIENTES', cantidad: 50 }
]);
ok(Object.keys(r6.bodegas).length === 2,
   'dos bodegas, no tres: "RETAIL" y " retail " son la misma · ' + Object.keys(r6.bodegas).join(', '));
ok(r6.bodegas.RETAIL.pallets === 150,
   'y su movimiento se suma junto: ' + r6.bodegas.RETAIL.pallets);

titulo('el movimiento interno netea y no ensucia');
const r4 = S.clasificar(lineasDelInforme().concat([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', tipo: 'traspaso', desde: 'CLIENTES', hacia: 'CLIENTES', cantidad: 7348 }
]));
ok(r4.interno['CLIENTES>CLIENTES'] === 7348, 'se cuenta como interno');
ok(S.netoClientes(r4.clientes) === 3838, 'y deja el neto de la pata intacto');

titulo('cantidades que no son cantidades');
const r5 = S.clasificar([
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RETAIL', hacia: 'CLIENTES', cantidad: 0 },
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RETAIL', hacia: 'CLIENTES', cantidad: null },
  { ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'RETAIL', hacia: 'CLIENTES', cantidad: 'x' },
  null
]);
ok(r5.clientes.entradaPalletReversa === 0 && r5.usadas === 0, 'cero, nulo, texto y una fila nula se saltan');

/* ── el contraste ──────────────────────────────────────────────────────── */

titulo('contra el oficial, clientes');
const fc = S.contrastar({ lado: 'clientes', c: r.clientes }, OFICIAL_CLIENTES);
ok(fc.length === 4, 'cuatro filas comparables');
ok(fc.every(f => f.cuadra), 'y las cuatro cuadran contra el informe real');
const fTr = fc.find(f => /transferencias/.test(f.concepto));
ok(fTr.oficial === 24597,
   'la fila de transferencias compara contra la SUMA de las dos del oficial: ' + fTr.oficial);
ok(/separa/.test(fTr.nota), 'y lo declara en la nota, para que nadie lea esa fila como una sola cosa');

titulo('contra el oficial, retail');
const fr = S.contrastar({ lado: 'retail', c: r.retail }, OFICIAL_RETAIL);
ok(fr.length === 4, 'cuatro filas comparables');
ok(fr.every(f => f.cuadra), 'y las cuatro cuadran');
ok(!fr.some(f => /reubicacion/i.test(f.concepto)),
   'la reubicación a ubicación de sistema NO se compara: sale del espejo de bins que el Service Layer no expone');

titulo('los controles tienen que poder decir que NO');
const espRoto = S.espejo(
  Object.assign({}, r.clientes, { entradaPalletReversa: 3483 }),
  Object.assign({}, r.retail, { entradaPalletReversa: 3000 }));
const eRev = espRoto.find(e => e.concepto === 'entradaPalletReversa');
ok(!eRev.cuadra && eRev.brecha === 483,
   'un espejo que no calza se marca roto, con su brecha: ' + eRev.brecha);
/*  La ley del campo es una identidad: con datos consistentes SIEMPRE cierra.
 *  Lo que se prueba es que la frontera esté COMPLETA — que incluya las otras
 *  entradas, que son REDTEC → RETAIL y también cruzan. Con la versión que las
 *  dejaba fuera, este caso no cuadra. */
const conOtras = S.leyDelCampo(r.clientes, Object.assign({}, r.retail, { otrasEntradas: 1500 }));
ok(conOtras.cuadra && conOtras.frontera === 1067 + 1500,
   'la frontera incluye las otras entradas (REDTEC → RETAIL): ' + conOtras.frontera);

titulo('una brecha se ve');
const malo = Object.assign({}, r.clientes, { emision: 28000 });
const fm = S.contrastar({ lado: 'clientes', c: malo }, OFICIAL_CLIENTES);
ok(fm[0].brecha === -299 && !fm[0].cuadra, 'con la brecha y su signo: ' + fm[0].brecha);
ok(S.contrastar({ lado: 'clientes', c: r.clientes }, null) === null, 'sin oficial no hay contraste');

/* ── meses y fechas ────────────────────────────────────────────────────── */

titulo('los meses que cubre un rango');
ok(S.mesesDe('2026-12-01', '2026-12-07').join() === '2026-12', 'un rango dentro de un mes');
ok(S.mesesDe('2026-11-28', '2026-12-03').join() === '2026-11,2026-12', 'uno que cruza el cambio de mes');
ok(S.mesesDe('2026-11-01', '2027-02-01').join() === '2026-11,2026-12,2027-01,2027-02',
   'y uno que cruza el año');

titulo('la forma de una fecha');
ok(S.esFecha('2026-12-01'), 'AAAA-MM-DD pasa');
ok(!S.esFecha('01-12-2026') && !S.esFecha('2026-12') && !S.esFecha(''), 'otra forma no');

console.log('\n' + pasan + ' comprobaciones pasan, ' + fallan + ' fallan\n');
process.exit(fallan ? 1 : 0);
