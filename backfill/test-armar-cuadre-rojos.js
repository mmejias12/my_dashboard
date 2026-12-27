#!/usr/bin/env node
'use strict';
// ============================================================================
//  backfill/test-armar-cuadre-rojos.js  ·  suite del armador del cuadre
//
//  Sólo las partes puras: calendario, veredicto y payload. Lo que toca el
//  storage vive en main() y ahí no hay nada que decidir.
//
//  LO QUE DE VERDAD HAY QUE PROBAR es la guarda: que un mes con los controles
//  rotos NO se escriba. Un blob con un cuadre malo es peor que no tener blob,
//  porque el cockpit lo muestra con la misma cara de siempre.
// ============================================================================

const A = require('./armar-cuadre-rojos.js');
const S = require('./sonda-cuadre-rojos.js');

let pasan = 0, fallan = 0;
function ok(cond, txt) {
  if (cond) { pasan++; console.log('  ok   ' + txt); }
  else { fallan++; console.log('  FALLA ' + txt); }
}
function titulo(t) { console.log('\n-- ' + t + ' --'); }

/*  Las líneas del cuadre real del 01→07-dic, que la suite de la sonda ya usa
 *  como ancla. Acá sirven para que el armador produzca un mes que cuadra. */
function lineasBuenas() {
  const L = (desde, hacia, cantidad, dia) => ({
    ItemCode: S.ITEM_DEF, DocDate: dia || '2026-12-03', tipo: 'traspaso',
    desde: desde, hacia: hacia, cantidad: cantidad
  });
  return [
    L('RT13-105', 'CLIENTES', 28299),
    L('CLIENTES', 'RT13-100', 3347),
    L('CLIENTES', 'RETAIL', 24597),
    L('RETAIL', 'CLIENTES', 3483),
    L('RETAIL', 'RT13-100', 23885)
  ];
}

titulo('la forma de un mes');
ok(A.esMes('2026-11') && A.esMes('2026-01') && A.esMes('2026-12'), 'AAAA-MM pasa');
ok(!A.esMes('2026-13') && !A.esMes('2026-00'), 'un mes 13 o 00 no');
ok(!A.esMes('2026-1') && !A.esMes('2026-11-01') && !A.esMes(''), 'ni otra forma');

titulo('el rango de meses');
ok(A.rangoMeses('2026-11', '2026-11').join() === '2026-11', 'uno solo');
ok(A.rangoMeses('2026-11', '2027-01').join() === '2026-11,2026-12,2027-01', 'cruzando el año');
ok(A.rangoMeses('2026-11', '2026-10').length === 0, 'al revés da vacío, no una lista infinita');
ok(A.rangoMeses('mal', '2026-11').length === 0, 'y una entrada mala tampoco');
/*  Sin la validación de entrada, un mes 13 no corta el bucle: lo empuja y
 *  sigue contando (2026-13, 2026-14…). Ese es el caso que la exige. */
ok(A.rangoMeses('2026-13', '2027-01').length === 0,
   'un mes fuera de rango da vacío en vez de inventar meses que no existen');

titulo('el último día de cada mes');
ok(A.finDeMes('2026-11') === '2026-11-30', 'noviembre 30');
ok(A.finDeMes('2026-12') === '2026-12-31', 'diciembre 31');
ok(A.finDeMes('2026-02') === '2026-02-28', 'febrero de un año normal');
ok(A.finDeMes('2028-02') === '2028-02-29', 'y uno bisiesto');
ok(A.diasDelMes('2026-11').length === 30 &&
   A.diasDelMes('2026-11')[0] === '2026-11-01' &&
   A.diasDelMes('2026-11')[29] === '2026-11-30', 'los 30 días de noviembre, en orden');

titulo('el veredicto de un mes sano');
const rBueno = S.clasificar(lineasBuenas(), null, S.REGLAS_FIJAS);
const vBueno = A.veredicto(rBueno);
ok(vBueno.ok && vBueno.motivos.length === 0, 'no tiene motivos para no escribirse');
ok(vBueno.espejo.every(e => e.cuadra) && vBueno.ley.cuadra, 'y los dos controles cierran');

titulo('UN MES QUE NO CUADRA NO SE ESCRIBE');
/*  Una línea cuyo par no es ningún concepto: el cuadre sale igual, con un
 *  total que se ve normal, y le falta ese movimiento. Es exactamente el caso
 *  que un blob publicado haría invisible. */
const rSinPar = S.clasificar(lineasBuenas().concat([{
  ItemCode: S.ITEM_DEF, DocDate: '2026-12-03', desde: 'ZWM08', hacia: 'CLIENTES', cantidad: 999
}]), null, S.REGLAS_FIJAS);
const vSinPar = A.veredicto(rSinPar);
ok(!vSinPar.ok, 'una línea sin concepto bloquea la escritura');
ok(/no es ningún concepto/.test(vSinPar.motivos.join(' ')), 'y el motivo lo dice: ' + vSinPar.motivos[0]);

/*  La ley del campo es una identidad: con datos completos siempre cierra. Lo
 *  que detecta es un objeto MAL FORMADO — una pata sin alguno de sus campos
 *  deja la cuenta en NaN, y eso no puede pasar por un cuadre sano. */
const vIncompleto = A.veredicto({ clientes: rBueno.clientes, retail: {}, sinPar: [] });
ok(!vIncompleto.ok && /ley del campo/.test(vIncompleto.motivos.join(' ')),
   'una pata incompleta no pasa el control: ' + vIncompleto.motivos.join(' · '));

const vEspejo = A.veredicto({
  clientes: Object.assign({}, rBueno.clientes, { entradaPalletReversa: 3483 }),
  retail: Object.assign({}, rBueno.retail, { entradaPalletReversa: 3000 }),
  sinPar: []
});
ok(!vEspejo.ok && /espejo roto/.test(vEspejo.motivos.join(' ')),
   'un espejo roto también: ' + vEspejo.motivos[0]);

titulo('el payload');
const p = A.payload('2026-12', rBueno, { '2026-12-03': { neto: { clientes: 3838, retail: -2771 } } },
                    { item: S.ITEM_DEF, lineas: 5 });
ok(p.mes === '2026-12' && p.version === 1, 'lleva el mes y su versión');
ok(p.neto.clientes === 3838 && p.neto.retail === -2771,
   'los netos del informe real: ' + p.neto.clientes + ' / ' + p.neto.retail);
ok(p.controles.ok === true, 'y el veredicto adentro, para que el que lo lea sepa con qué cuadró');
ok(p.reglas && p.reglas['CLIENTES > RT13-105'] === 'fuera',
   'las reglas con que se armó viajan EN el archivo: sin eso, un blob viejo y uno nuevo ' +
   'armados con reglas distintas se ven idénticos');
ok(p.fuente && /lineasbod/.test(p.fuente), 'y de dónde salió el dato');
ok(!('saldoInicial' in p) && !('saldoFinal' in p),
   'NO guarda saldos: esto mide flujos, y un saldo calculado por dos caminos es como ' +
   'terminan dos cifras que no coinciden');

titulo('el consolidado para el cockpit');
const blobs = [
  { mes: '2026-02', clientes: {}, retail: {}, neto: { clientes: -3396, retail: 10968 },
    dias: { a: 1, b: 2 }, controles: { ok: true } },
  { mes: '2026-01', clientes: {}, retail: {}, neto: { clientes: -7386, retail: 2573 },
    dias: { a: 1 }, controles: { ok: true } }
];
const c = A.consolidar(blobs);
ok(c.serie.length === 2 && c.serie[0].mes === '2026-01',
   'ordena por mes aunque los blobs vengan desordenados');
ok(c.serie[1].acumulado.clientes === -10782 && c.serie[1].acumulado.retail === 13541,
   'y acumula: ' + c.serie[1].acumulado.clientes + ' / ' + c.serie[1].acumulado.retail);
ok(c.total.clientes === -10782 && c.total.retail === 13541, 'el total es el último acumulado');
ok(c.serie[0].dias === 1 && c.serie[1].dias === 2, 'guarda cuántos días con movimiento trae cada mes');

const conMalo = A.consolidar(blobs.concat([
  { mes: '2026-03', neto: { clientes: 9999, retail: 9999 }, dias: {},
    controles: { ok: false, motivos: ['espejo roto en algo'] } }
]));
ok(conMalo.serie.length === 2,
   'un mes que no cuadró NO entra en la serie: el cockpit no puede mostrarlo con la misma cara');
ok(conMalo.total.clientes === -10782, 'ni se suma al total');
ok(conMalo.excluidos.length === 1 && /espejo roto/.test(conMalo.excluidos[0].motivos[0]),
   'pero se lista aparte con su motivo: faltar es distinto de valer cero');
ok(A.consolidar([{ mes: '2026-04', neto: { clientes: 1, retail: 1 } }]).excluidos.length === 1,
   'un blob de una versión vieja, sin veredicto, tampoco entra');

titulo('la serie de cierres, que es el saldo que manda');
const sr = A.serieDeCierres({ bodega: 'CLIENTES', generado: '2026-12-24T16:00:00Z', dias: [
  { dia: '2026-11-29', cierre: 214000, neto: 10 },
  { dia: '2026-11-30', cierre: 215148, neto: 1148 },
  { dia: 'malo',       cierre: 999 },
  { dia: '2026-12-01', cierre: 'x' }
]});
ok(sr.dias === 2, 'toma sólo los días con fecha válida y cierre numérico: ' + sr.dias);
ok(sr.cierres['2026-11-30'] === 215148, 'y guarda el cierre tal cual');
ok(sr.cierres['malo'] === undefined, 'una fecha mal formada NO entra');
ok(sr.cierres['2026-12-01'] === undefined, 'ni un cierre que no es número');
ok(sr.bodega === 'CLIENTES', 'conserva de qué bodega es, que es lo que decide el universo');
ok(A.serieDeCierres(null).dias === 0, 'sin json no se cae');
ok(A.serieDeCierres({ dias: [] }).dias === 0, 'y sin días tampoco');
/*  POR QUE ESTO NO CALCULA NADA. El saldo lo mide saldo-pool sobre la bodega
 *  entera; acá sólo se copia. Derivarlo de los flujos del cuadre daba 216.543
 *  contra 215.148, porque los conceptos del informe no son el movimiento de
 *  la bodega. */
ok(Object.keys(sr.cierres).length === sr.dias, 'el conteo y el mapa dicen lo mismo');

/*  LA APERTURA DEL PRIMER DIA cierra el dia anterior. Sin esto, pedir el año
 *  completo dejaba el saldo inicial en raya: la serie arranca el 1-ene y su
 *  apertura es el cierre del 31-dic, que ya viene medido en el archivo. */
const sa = A.serieDeCierres({ bodega: 'CLIENTES', dias: [
  { dia: '2026-01-01', cierre: 182518, apertura: 182627 },
  { dia: '2026-01-02', cierre: 182400 }
]});
ok(sa.cierres['2025-12-31'] === 182627,
   'la apertura del primer día queda como cierre del día anterior: ' + sa.cierres['2025-12-31']);
ok(sa.dias === 3, 'y se cuenta: dos días del archivo más la apertura');
const sinAp = A.serieDeCierres({ bodega: 'CLIENTES', dias: [{ dia: '2026-01-01', cierre: 182518 }] });
ok(sinAp.cierres['2025-12-31'] === undefined, 'si el archivo no trae apertura no se inventa ninguna');
const yaEsta = A.serieDeCierres({ bodega: 'CLIENTES', dias: [
  { dia: '2025-12-31', cierre: 999 }, { dia: '2026-01-01', cierre: 182518, apertura: 182627 }]});
ok(yaEsta.cierres['2025-12-31'] === 999,
   'y si ese día YA tiene cierre medido, manda el medido y no la apertura');

titulo('el ancla, que es de donde se encadenan los saldos');
const bod = { generado: '2026-12-23T11:00:00Z', item: S.ITEM_DEF, bodegas: [
  { whs: 'CLIENTES', saldo: 218813 }, { whs: 'RETAIL', saldo: 566640 },
  { whs: 'RT13-100', saldo: 5000 }
]};
const an = A.anclaDeBodegas(bod);
ok(an.clientes === 218813 && an.retail === 566640, 'toma las dos bodegas del campo');
ok(an.fecha === '2026-12-23', 'y la fecha de la medición, sin la hora: ' + an.fecha);
ok(A.anclaDeBodegas({ bodegas: [{ whs: ' retail ', saldo: 1 }, { whs: 'CLIENTES', saldo: 2 }] }).retail === 1,
   'normaliza el código de bodega igual que el resto');
ok(A.anclaDeBodegas({ bodegas: [{ whs: 'RETAILERS', saldo: 7 }, { whs: 'CLIENTES', saldo: 2 }] }).retail === 7,
   'y acepta RETAILERS, que es el otro código con que aparece');
ok(A.anclaDeBodegas({ bodegas: [{ whs: 'CLIENTES', saldo: 2 }] }) === null,
   'si FALTA una bodega devuelve null en vez de ponerla en cero: un cero se suma ' +
   'como si fuera un dato y deja un saldo que parece medido');
ok(A.anclaDeBodegas({ bodegas: [{ whs: 'CLIENTES', saldo: 'x' }, { whs: 'RETAIL', saldo: 1 }] }) === null,
   'y un saldo que no es número tampoco pasa');

titulo('el ancla se puede escribir sola, sin armar ningún mes');
const { execFileSync } = require('child_process');
function corre(args) {
  try {
    return { sal: execFileSync(process.execPath,
      [require('path').join(__dirname, 'armar-cuadre-rojos.js')].concat(args),
      { stdio: 'pipe', timeout: 30000, env: Object.assign({}, process.env, { OS_STORAGE_CONN: '' }) }).toString(), ok: true };
  } catch (e) { return { sal: String(e.stdout || '') + String(e.stderr || ''), ok: false }; }
}
const sinMes = corre(['--ancla=/dev/null']);
ok(!/Falta --mes/.test(sinMes.sal),
   'con --ancla y sin mes NO reclama el mes: el ancla no pertenece a ninguno');
const sinNada = corre([]);
ok(/Falta --mes/.test(sinNada.sal), 'pero sin --ancla y sin mes sí lo reclama');
/*  CONSOLIDAR SIN ESCRIBIR NO REARMA NADA. Armar en ensayo para botar el
 *  resultado lee un lineasbod de varios MB por mes; en el cierre diario eso
 *  son minutos de nada. */
ok(A.soloConsolida('data/cuadre-rojos.json', false) === true,
   'con --consolidar y sin --escribir NO se rearma ningún mes');
ok(A.soloConsolida('data/cuadre-rojos.json', true) === false,
   'pero CON --escribir sí se arma, porque ahí el armado es el punto');
ok(A.soloConsolida(null, false) === false, 'sin --consolidar la decisión no aplica');
ok(A.soloConsolida('', false) === false, 'y una ruta vacía tampoco la gatilla');

const soloSaldos = corre(['--saldos=/dev/null']);
ok(!/Falta --mes/.test(soloSaldos.sal),
   '--saldos tampoco pertenece a un mes: se puede escribir solo, igual que el ancla');

titulo('los prefijos de blob');
ok(A.PREFIJO_CUADRE === 'cuadre/' && A.PREFIJO_RESPALDO === 'respaldos/cuadre/',
   'el cuadre y sus respaldos van en carpetas separadas');

console.log('\n' + pasan + ' comprobaciones pasan, ' + fallan + ' fallan\n');
process.exit(fallan ? 1 : 0);
