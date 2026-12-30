#!/usr/bin/env node
/*  La aritmetica del universo "Bodegas REDTEC" de stocks-unificado.html.
 *
 *  LAS FUNCIONES SE EXTRAEN DE LA PAGINA, no de una copia. Una copia se
 *  desincroniza y el test sigue en verde probando codigo que ya no corre:
 *  es exactamente como .github/workflows/stock-flujos-pallets.yml quedo tres
 *  pasos atras del .ps1 sin que nadie lo notara. Si la pagina cambia el
 *  nombre o la forma de estas funciones, esto se cae, que es lo que tiene
 *  que pasar.
 *
 *  Uso:  node scripts/test-redtec-logica.js [raiz-del-repo]
 */
const fs = require('fs');
const path = require('path');

const raiz = process.argv[2] || '.';
const PAG = path.join(raiz, 'stocks-unificado.html');
const DAT = path.join(raiz, 'data/planta.json');
for (const f of [PAG, DAT]) if (!fs.existsSync(f)) { console.error('No esta ' + f); process.exit(2); }

const html = fs.readFileSync(PAG, 'utf8');

/* Saca una funcion de la pagina por su nombre, contando llaves. */
function sacar(nombre) {
  const i = html.indexOf('function ' + nombre + '(');
  if (i < 0) { console.error(`FALLA: la pagina ya no tiene function ${nombre}(). Si se renombro, hay que renombrarla aca tambien.`); process.exit(2); }
  let j = html.indexOf('{', i), prof = 0, k = j;
  for (; k < html.length; k++) {
    if (html[k] === '{') prof++;
    else if (html[k] === '}') { prof--; if (prof === 0) break; }
  }
  return html.slice(i, k + 1);
}

const fuente = ['saldoBodegaEn', 'diaAnteriorISO', 'diaSiguienteISO', 'esDelIndicador', 'plantaDe', 'porPlantaEn', 'descuadreEn', 'textoDescuadre', 'tituloDescuadre', 'sistemaEn', 'normRedtec', 'nfmt', 'listaY', 'serieCorrida', 'fechaCorta', 'textoCorrida', 'netoMes', 'edadMin', 'textoEdad', 'noMedido'].map(sacar).join('\n');
/* normRedtec toca plantaParcial, que en la pagina es global. */
const ctx = { plantaParcial: false };
/*  noMedido lee dos globales de la pagina (universo y planta). Se declaran
    aca y se exponen dos setters para poder probar las dos situaciones. */
const fab = new Function('ctx', 'var plantaParcial=false; var universo="clientes"; var planta=null; var sistema=null;' + fuente +
  '\nreturn { saldoBodegaEn:saldoBodegaEn, diaAnteriorISO:diaAnteriorISO, normRedtec:normRedtec,' +
  ' esDelIndicador:esDelIndicador, plantaDe:plantaDe, porPlantaEn:porPlantaEn, descuadreEn:descuadreEn, textoDescuadre:textoDescuadre, tituloDescuadre:tituloDescuadre, sistemaEn:sistemaEn, sistemaGlobal:function(j){ sistema=j; },' +
  ' serieCorrida:serieCorrida, listaY:listaY, netoMes:netoMes, edadMin:edadMin, textoEdad:textoEdad, fechaCorta:fechaCorta, textoCorrida:textoCorrida, diaSiguienteISO:diaSiguienteISO, noMedido:noMedido,' +
  ' universoGlobal:function(u){ universo=u; }, plantaGlobal:function(j){ planta=j; },' +
  ' parcial:function(){ return plantaParcial; } };');
const F = fab(ctx);

const p = JSON.parse(fs.readFileSync(DAT, 'utf8'));
const B = p.bodegas || [];

let fallas = 0;
const mal = (m) => { console.log('  FALLA: ' + m); fallas++; };
const ok = (m) => console.log('  ok: ' + m);
const eq = (a, b, m) => (a === b ? ok(m + ' = ' + JSON.stringify(a)) : mal(m + ': da ' + JSON.stringify(a) + ' y deberia dar ' + JSON.stringify(b)));
const bloque = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return { label: ym, y: y, m: m - 1, desde: ym + '-01',
           hasta: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};

const IND = B.filter(b => b && b.indicador);
const REF = B.filter(b => b && !b.indicador);

console.log('0) El titular es el INDICADOR, no todas las bodegas RT*');
/*  EL DEFECTO QUE ESTO FIJA: la vista salio mostrando 17.979 mientras el
 *  cockpit, el tablero y Marcelo mostraban 12.511. Los 5.468 de diferencia
 *  son las bodegas referenciales, que casi no se mueven, asi que inflaban una
 *  cantidad constante que la variacion de la semana nunca explicaba. */
(function () {
  const hasta = p.cierreFirme;
  const b = { label: 'x', y: 2026, m: 0, desde: '2026-01-01', hasta: hasta };
  const r = F.normRedtec(B, b);
  const soloInd = IND.reduce((a, x) => a + F.saldoBodegaEn(x, hasta), 0);
  const soloRef = REF.reduce((a, x) => a + F.saldoBodegaEn(x, hasta), 0);
  r.saldoFinal === soloInd
    ? ok(`el saldo final del titular es el indicador (${soloInd}), no el total (${soloInd + soloRef})`)
    : mal(`el titular da ${r.saldoFinal} y el indicador es ${soloInd}`);
  r.referencial === soloRef
    ? ok(`informa el referencial aparte (${soloRef})`)
    : mal(`el referencial informado es ${r.referencial} y deberia ser ${soloRef}`);
  F.esDelIndicador({ indicador: true }) && !F.esDelIndicador({ indicador: false }) &&
  !F.esDelIndicador(null)
    ? ok('esDelIndicador separa bien, y una bodega nula no entra')
    : mal('esDelIndicador no separa bien');
  /* pasarle SOLO las referenciales tiene que dar titular cero, no el total */
  const soloR = F.normRedtec(REF, b);
  soloR.saldoFinal === 0
    ? ok('si no hay ninguna del indicador, el titular es 0 y no se cuela el referencial')
    : mal('el referencial se cuela en el titular: da ' + soloR.saldoFinal);
})();

console.log('\n1) El cuadre mes a mes del indicador: inicial + entradas - salidas = final');
let anterior = null;
for (const ym of (p.meses || [])) {
  const r = F.normRedtec(B, bloque(ym));   /* B entero: la funcion filtra sola */
  const res = r.saldoFinal - (r.saldoInicial + r.entradas - r.salidas);
  if (res !== 0) mal(`${ym}: residuo ${res}`);
  if (anterior !== null && r.saldoInicial !== anterior)
    mal(`${ym}: el saldo inicial (${r.saldoInicial}) no es el final del mes anterior (${anterior})`);
  anterior = r.saldoFinal;
}
if (!fallas) ok(`los ${(p.meses || []).length} meses cuadran al pallet y encadenan`);

console.log('\n2) El total calculado contra el que declara planta.json');
const firme = p.cierreFirme;
let tot = 0, ind = 0;
B.forEach(b => { const v = F.saldoBodegaEn(b, firme); tot += v; if (b.indicador) ind += v; });
/* y el titular de la vista tiene que ser ESE indicador, no el total */
(function () {
  const r = F.normRedtec(B, { label: 'x', y: 2026, m: 0, desde: '2026-01-01', hasta: firme });
  r.saldoFinal === p.indicador
    ? ok(`el titular (${r.saldoFinal}) es el mismo numero que publica el cockpit y Marcelo`)
    : mal(`el titular da ${r.saldoFinal} y el indicador declarado es ${p.indicador}`);
})();
ind === p.indicador ? ok(`el indicador da ${ind}, igual que el declarado`)
                    : mal(`el indicador da ${ind} y el json declara ${p.indicador}`);
(tot - ind) === p.fueraDelIndicador ? ok(`el referencial da ${tot - ind}, igual que el declarado`)
                                    : mal(`el referencial da ${tot - ind} y el json declara ${p.fueraDelIndicador}`);

console.log('\n2b) El reparto por planta');
(function () {
  const firme = p.cierreFirme;
  const rep = F.porPlantaEn(B, firme);
  const suma = rep.reduce((a, x) => a + x.saldo, 0);
  eq(suma, p.indicador, 'el reparto suma exactamente el indicador');
  rep.length >= 2 ? ok('hay mas de una planta: ' + rep.map(x => x.planta + ' ' + x.saldo).join(' · '))
                  : mal('el reparto trajo una sola planta');
  rep.every((x, i) => i === 0 || rep[i - 1].saldo >= x.saldo) ? ok('vienen de mayor a menor') : mal('no vienen ordenadas');
  rep.some(x => /^RT\d/.test(x.planta)) ? mal('alguna planta quedo con el codigo crudo') : ok('todas con nombre legible');
  const conRef = B.reduce((a, b) => a + F.saldoBodegaEn(b, firme), 0);
  suma === conRef ? mal('el reparto incluye las referenciales') : ok('el reparto es solo del indicador');
  const fila = F.normRedtec(B, { label: 'x', y: 2026, m: 0, desde: '2026-01-01', hasta: firme });
  Array.isArray(fila.porPlanta) && fila.porPlanta.length
    ? ok('normRedtec lleva el reparto en la fila') : mal('la fila no trae porPlanta');
  eq(fila.porPlanta.reduce((a, x) => a + x.saldo, 0), fila.saldoFinal, 'y suma el saldo final de la fila');
})();

console.log('\n2c) plantaDe no inventa');
eq(F.plantaDe({ nombre: 'SANTIAGO DISPONIBLE', whs: 'RT13-105' }), 'SANTIAGO', 'con nombre, la primera palabra');
eq(F.plantaDe({ nombre: '', whs: 'RT07-120' }), 'RT07', 'sin nombre, el prefijo del codigo');
eq(F.plantaDe({ nombre: '   ', whs: 'RT07-120' }), 'RT07', 'un nombre en blanco no cuenta');
eq(F.plantaDe({}), 'Sin planta', 'sin nada, lo dice en vez de inventar');
eq(F.plantaDe(null), 'Sin planta', 'una bodega nula no revienta');
eq(F.plantaDe({ nombre: 'TALCA PINTURA' }), 'TALCA', 'sin whs pero con nombre');

console.log('\n2d) El tramo que NO esta medido se declara');
(function () {
  const c = F.serieCorrida(p);
  if (!c) { mal('el dato real tiene saldos negativos y serieCorrida no los ve'); return; }
  /* la cota tiene que ser EL ULTIMO negativo, no el primero ni uno cualquiera */
  let ult = null, peor = null;
  B.forEach(b => (b.dias || []).forEach(d => {
    if (d && d.dia && d.cierre !== null && d.cierre !== undefined && d.cierre < 0) {
      if (!ult || d.dia > ult) ult = d.dia;
      if (peor === null || d.cierre < peor) peor = d.cierre;
    }
  }));
  eq(c.hasta, ult, 'la cota es el ULTIMO dia negativo');
  eq(c.peor, peor, 'y declara el peor saldo');
  eq(F.diaSiguienteISO(c.hasta), c.desde, 'desde es el dia siguiente a la cota');
  c.bodegas.length ? ok('nombra las bodegas: ' + c.bodegas.join(', ')) : mal('no nombra ninguna bodega');
  /* las peores primero: la que trae el peor saldo tiene que ir a la cabeza */
  const peorDe = {};
  B.forEach(b => (b.dias || []).forEach(d => {
    if (d && d.cierre !== null && d.cierre !== undefined && d.cierre < 0) {
      const nm = b.nombre || b.whs;
      if (peorDe[nm] === undefined || d.cierre < peorDe[nm]) peorDe[nm] = d.cierre;
    }
  }));
  c.bodegas.every((n, i) => i === 0 || peorDe[c.bodegas[i - 1]] <= peorDe[n])
    ? ok('vienen de peor a menos peor') : mal('no vienen ordenadas por gravedad');
  eq(peorDe[c.bodegas[0]], c.peor, 'la primera es la que trae el peor saldo');
  /* solo bodegas del indicador: una referencial negativa no puede disparar el aviso */
  const refs = (p.bodegas || []).filter(b => !b.indicador).map(b => b.nombre);
  c.bodegas.some(n => refs.includes(n)) ? mal('cuenta una bodega referencial') : ok('solo mira el indicador');
  const t = F.textoCorrida(c);
  /no est[aá]n medidos/i.test(t) ? ok('el texto dice que NO estan medidos') : mal('el texto no lo dice');
  /congelad/i.test(t) ? ok('y que los cierres publicados quedan congelados') : mal('no dice que la historia ya no se recalcula');
  t.includes(F.fechaCorta(c.hasta)) && t.includes(F.fechaCorta(c.desde))
    ? ok('y trae las dos fechas, hasta y desde') : mal('al texto le falta una de las dos fechas');
  /v[aá]lidas/.test(t) ? ok('declara que los flujos si sirven') : mal('no rescata los flujos');
})();

console.log('\n2e) serieCorrida no inventa');
(function () {
  const sano = { bodegas: [{ whs: 'A', nombre: 'A', indicador: true, dias: [{ dia: '2026-01-01', cierre: 5 }] }] };
  F.serieCorrida(sano) === null ? ok('sin negativos devuelve null (no hay aviso)') : mal('inventa un aviso donde no hay nada');
  F.serieCorrida(null) === null ? ok('con dato nulo no revienta') : mal('revienta con dato nulo');
  const soloRef = { bodegas: [{ whs: 'R', nombre: 'R', indicador: false, dias: [{ dia: '2026-01-01', cierre: -9 }] }] };
  F.serieCorrida(soloRef) === null ? ok('una referencial negativa no dispara el aviso') : mal('una referencial dispara el aviso');
  const cero = { bodegas: [{ whs: 'A', nombre: 'A', indicador: true, dias: [{ dia: '2026-01-01', cierre: 0 }] }] };
  F.serieCorrida(cero) === null ? ok('un cero no es negativo') : mal('toma el cero por negativo');
  eq(F.fechaCorta('2026-12-05'), '5-dic-2026', 'fechaCorta en castellano');
  eq(F.diaSiguienteISO('2026-12-31'), '2027-01-01', 'diaSiguienteISO cruza el ano');
  eq(F.textoCorrida(null), '', 'sin tramo corrido, texto vacio');
  eq(F.listaY(['A','B','C']), 'A, B y C', 'listaY con tres');
  eq(F.listaY(['A']), 'A', 'listaY con uno');
  eq(F.listaY([]), '', 'listaY vacia');
})();

console.log('\n2f) El flujo neto del mes');
(function () {
  const F2 = [{ campo: 'entradas', sign: 1 }, { campo: 'salidas', sign: -1 }];
  eq(F.netoMes({ entradas: 100, salidas: 40 }, F2), 60, 'gana 60');
  eq(F.netoMes({ entradas: 40, salidas: 100 }, F2), -60, 'pierde 60: el signo se conserva');
  eq(F.netoMes({ entradas: 50, salidas: 50 }, F2), 0, 'empate da cero, no se esconde');
  eq(F.netoMes({}, F2), 0, 'una fila sin campos no revienta');
  eq(F.netoMes({ entradas: 10 }, []), 0, 'sin flujos declarados el neto es cero');
  eq(F.netoMes({ entradas: 10, salidas: 3 }, null), 0, 'flujos nulo no revienta');
  /* el neto es de los FLUJOS, no la diferencia de saldos: si el mes descuadra
     no deben coincidir, y mezclarlos taparia el descuadre */
  const desc = { entradas: 100, salidas: 40, saldoInicial: 1000, saldoFinal: 1100 };
  F.netoMes(desc, F2) !== (desc.saldoFinal - desc.saldoInicial)
    ? ok('en un mes descuadrado el neto NO es la variacion del saldo (60 vs 100)')
    : mal('el neto se calculo con los saldos: taparia el descuadre');
})();

console.log('\n2g) La cache caduca');
(function () {
  const ahora = new Date().toISOString();
  F.edadMin(ahora) < 1 ? ok('un sello recien puesto da menos de un minuto') : mal('mal la edad de algo recien guardado');
  const viejo = new Date(Date.now() - 60 * 60000).toISOString();
  Math.round(F.edadMin(viejo)) === 60 ? ok('una hora atras da 60 minutos') : mal('da ' + F.edadMin(viejo) + ' y deberia dar 60');
  F.edadMin(undefined) === Infinity ? ok('sin sello cuenta como infinitamente viejo') : mal('sin sello no caduca: serviria cache eterna');
  F.edadMin('cualquier cosa') === Infinity ? ok('un sello ilegible tambien caduca') : mal('un sello ilegible no caduca');
  const futuro = new Date(Date.now() + 10 * 60000).toISOString();
  F.edadMin(futuro) === Infinity ? ok('un sello del futuro (reloj corrido) caduca en vez de durar para siempre') : mal('un sello del futuro nunca caducaria');
  eq(F.textoEdad(ahora), 'recién', 'el rotulo de algo recien guardado');
  eq(F.textoEdad(viejo), 'hace 60 min', 'el rotulo dice los minutos');
  eq(F.textoEdad(null), 'de antes', 'sin sello el rotulo no inventa una hora');
})();

console.log('\n2h) Que saldo se marca como NO MEDIDO');
(function () {
  const c = F.serieCorrida(p);
  if (!c) { mal('el dato real deberia tener tramo corrido'); return; }
  const dentro = c.hasta, fuera = c.desde;
  const probar = (u, f) => { F.plantaGlobal(p); F.universoGlobal(u); return F.noMedido(f); };
  probar('redtec', dentro) ? ok('un saldo dentro del tramo se marca') : mal('un saldo dentro del tramo NO se marca');
  probar('redtec', fuera) === null ? ok('uno posterior al tramo no se marca') : mal('se marca un saldo que si esta medido');
  probar('clientes', dentro) === null ? ok('en clientes nunca se marca (no sale de planta.json)') : mal('marca en clientes');
  probar('retail', dentro) === null ? ok('en retail tampoco') : mal('marca en retail');
  probar('redtec', null) === null ? ok('sin fecha no se inventa una marca') : mal('marca sin fecha');
  /* el borde exacto: el ultimo dia corrido SI, el siguiente NO */
  probar('redtec', c.hasta) && !probar('redtec', c.desde)
    ? ok('el corte es exacto: ' + c.hasta + ' si, ' + c.desde + ' no') : mal('el corte esta corrido en un dia');
})();

console.log('\n3) Los bordes de saldoBodegaEn');
const hueca = B.slice().sort((a, b) => (a.dias || []).length - (b.dias || []).length).find(b => (b.dias || []).length);
if (hueca) {
  const d0 = hueca.dias[0];
  F.saldoBodegaEn(hueca, F.diaAnteriorISO(d0.dia)) === d0.apertura
    ? ok(`antes de su primer dia, ${hueca.whs} devuelve la apertura y no cero`)
    : mal('antes del primer dia no devuelve la apertura');
  const ult = hueca.dias[hueca.dias.length - 1];
  const muyDespues = '2099-01-01';
  F.saldoBodegaEn(hueca, muyDespues) === ult.cierre
    ? ok('mucho despues del ultimo dia arrastra el ultimo cierre')
    : mal('no arrastra el ultimo cierre');
}
F.saldoBodegaEn({ dias: [] }, '2026-06-15') === 0 ? ok('una bodega sin dias da 0 y no revienta') : mal('una bodega sin dias no da 0');
F.saldoBodegaEn(null, '2026-06-15') === 0 ? ok('una bodega nula da 0 y no revienta') : mal('una bodega nula no da 0');

console.log('\n4) El dia en curso se marca como no firme');
const hoy = new Date().toISOString().slice(0, 10);
if (firme && hoy > firme) {
  const r = F.normRedtec(B, { label: 'hoy', y: 0, m: 0, desde: firme, hasta: hoy });
  r.parcial ? ok('un rango que pasa del cierre firme viene marcado parcial')
            : mal('un rango que pasa del cierre firme NO viene marcado parcial');
} else ok('(hoy no pasa del cierre firme: no corresponde)');

console.log('\n5) El descuadre del dia: el titular cuadra con el informe, SAP va al lado');
(function () {
  /*  Desde el 30-12 el cierre publicado es el ENCADENADO. Cuando SAP mide
      otra cosa, esa medicion viaja en `medido` y la pantalla la declara en
      chico. Lo que NUNCA debe pasar es que vuelva a ser el titular.        */
  const bods = [
    { whs: 'RT07-120', nombre: 'TALCA INSPECCION', indicador: true,
      dias: [{ dia: '2026-12-28', cierre: 355, medido: 899 }] },
    { whs: 'RT13-100', nombre: 'SANTIAGO DISPONIBLE', indicador: true,
      dias: [{ dia: '2026-12-28', cierre: 8759 }] },
    { whs: 'RT99-999', nombre: 'MERMA', indicador: false,
      dias: [{ dia: '2026-12-28', cierre: 10, medido: 9999 }] },
  ];
  const d = F.descuadreEn(bods, '2026-12-28');
  d ? ok('declara el descuadre cuando SAP mide distinto') : mal('no declara el descuadre');
  eq(d.publicado, 9114, 'publicado: el TOTAL del indicador, que es el numero de Marcelo al 28-dic');
  eq(d.sap, 9658, 'sap: el mismo total, con la medicion donde la hay');
  eq(d.diferencia, 544, 'y la diferencia es la del caso real');
  /*  Una referencial que descuadra NO puede disparar la nota: el titular que
      la nota acota solo cuenta bodegas del indicador. */
  d.sap === 9658 ? ok('una bodega referencial no entra en el descuadre') : mal('cuenta una referencial');
  F.descuadreEn(bods, '2026-12-27') === null ? ok('un dia sin descuadre devuelve null (no sale la nota)') : mal('inventa una nota donde no hay descuadre');
  F.descuadreEn([{ whs: 'A', indicador: true, dias: [{ dia: '2026-12-28', cierre: 5, medido: 5 }] }], '2026-12-28') === null
    ? ok('medido igual al cierre tampoco es descuadre') : mal('marca descuadre con cero de diferencia');
  F.descuadreEn(null, '2026-12-28') === null ? ok('con dato nulo no revienta') : mal('revienta con dato nulo');
  const t = F.textoDescuadre(d);
  /9\.?658/.test(t) ? ok('el texto dice cuanto mide SAP en total') : mal('el texto no dice el total de SAP');
  /\+/.test(t) ? ok('y trae el signo de la diferencia') : mal('el texto no trae el signo');
  const tt = F.tituloDescuadre(d);
  /informe diario/.test(tt) ? ok('el tooltip explica contra que cuadra el titular') : mal('el tooltip no nombra el informe diario');
  F.textoDescuadre(null) === '' ? ok('sin descuadre el texto es vacio') : mal('inventa texto sin descuadre');
})();

console.log('\n6) La ubicacion de sistema de retail');
(function () {
  /*  El nivel se encadena desde una semilla; antes del primer dia de la
      cadena NO se sabe, y restar un nivel de hoy a un mes viejo inventaria
      un saldo que nunca existio.                                          */
  F.sistemaGlobal({ dias: [
    { dia: '2026-10-07', nivel: 17400 },
    { dia: '2026-10-26', nivel: 17890 },
    { dia: '2026-12-23', nivel: 18315 },
  ] });
  eq(F.sistemaEn('2026-12-28'), 18315, 'toma el ultimo nivel conocido hasta la fecha');
  eq(F.sistemaEn('2026-11-30'), 17890, 'y el vigente en una fecha intermedia');
  eq(F.sistemaEn('2026-10-07'), 17400, 'el primer dia de la cadena si tiene nivel');
  F.sistemaEn('2026-01-31') === null ? ok('antes de la cadena devuelve null, no inventa') : mal('inventa un nivel fuera de la cadena');
  F.sistemaGlobal(null);
  F.sistemaEn('2026-12-28') === null ? ok('sin archivo devuelve null') : mal('inventa un nivel sin archivo');
  F.sistemaGlobal({ dias: [] });
  F.sistemaEn('2026-12-28') === null ? ok('con cadena vacia devuelve null') : mal('inventa un nivel con cadena vacia');
})();

console.log('\n' + (fallas ? `${fallas} falla(s).` : 'La aritmetica de REDTEC esta en orden.'));
process.exit(fallas ? 1 : 0);
