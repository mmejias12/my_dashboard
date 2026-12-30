#!/usr/bin/env node
/*  La aritmetica del universo "Bodegas REDTEC" del calendario diario.
 *  Las funciones se sacan DE LA PAGINA, no de una copia.
 *  Uso:  node scripts/test-redtec-calendario.js [raiz]
 */
const fs = require('fs'); const path = require('path');
const raiz = process.argv[2] || '.';
const PAG = path.join(raiz, 'stock-calendario.html');
const DAT = path.join(raiz, 'data/planta.json');
for (const f of [PAG, DAT]) if (!fs.existsSync(f)) { console.error('No esta ' + f); process.exit(2); }
const html = fs.readFileSync(PAG, 'utf8');
function sacar(nombre) {
  const i = html.indexOf('function ' + nombre + '(');
  if (i < 0) { console.error(`FALLA: la pagina ya no tiene function ${nombre}().`); process.exit(2); }
  let j = html.indexOf('{', i), prof = 0, k = j;
  for (; k < html.length; k++) { if (html[k] === '{') prof++; else if (html[k] === '}') { prof--; if (!prof) break; } }
  return html.slice(i, k + 1);
}
const F = new Function(
  ['esDelIndicador', 'plantaDe', 'porPlantaEn', 'descuadreEn', 'textoDescuadre', 'tituloDescuadre', 'diaAnteriorISO', 'diaSiguienteISO', 'saldoBodegaEn', 'coberturaPlanta', 'diaRedtec', 'nfmt', 'listaY', 'fechaCorta', 'serieCorrida', 'textoCorrida'].map(sacar).join('\n') +
  '\nreturn {esDelIndicador,plantaDe,porPlantaEn,descuadreEn,textoDescuadre,tituloDescuadre,diaAnteriorISO,diaSiguienteISO,saldoBodegaEn,coberturaPlanta,diaRedtec,serieCorrida,textoCorrida,fechaCorta,listaY};')();

const p = JSON.parse(fs.readFileSync(DAT, 'utf8'));
const IND = (p.bodegas || []).filter(b => b && b.indicador);
const REF = (p.bodegas || []).filter(b => b && !b.indicador);
let fallas = 0;
const mal = m => { console.log('  FALLA: ' + m); fallas++; };
const ok  = m => console.log('  ok: ' + m);
const eq  = (a, b, m) => (a === b ? ok(m + ' = ' + JSON.stringify(a)) : mal(m + ': da ' + JSON.stringify(a) + ' y deberia ' + JSON.stringify(b)));

console.log('1) La cobertura de la serie');
const cob = F.coberturaPlanta(p);
ok('cubre de ' + cob.desde + ' a ' + cob.hasta);
eq(cob.hasta, p.cierreFirme, 'el borde es el cierre FIRME, no el último día con movimiento');
F.diaRedtec(p, '2020-01-01') === null ? ok('un día anterior a la cobertura es hueco, no cero') : mal('inventa un día anterior a la cobertura');
F.diaRedtec(p, '2099-01-01') === null ? ok('un día posterior al cierre firme es hueco') : mal('devuelve datos más allá del cierre firme');

console.log('\n2) El día cuadra y es del INDICADOR');
const d = F.diaRedtec(p, p.cierreFirme);
d ? ok('el cierre firme devuelve datos') : mal('el cierre firme no devuelve datos');
if (d) {
  const esperado = IND.reduce((a, b) => a + F.saldoBodegaEn(b, p.cierreFirme), 0);
  const conRef = esperado + REF.reduce((a, b) => a + F.saldoBodegaEn(b, p.cierreFirme), 0);
  eq(d.saldoFinal, esperado, 'el saldo final es el indicador');
  eq(d.saldoFinal, p.indicador, 'y es el mismo número que publica el cockpit');
  d.saldoFinal === conRef ? mal('incluye el referencial: da el total en SAP') : ok('no incluye el referencial (' + conRef + ')');
  eq(d.saldoInicial + d.entradas - d.salidas, d.saldoFinal, 'inicial + entradas - salidas');
  eq(d.diferencia, d.saldoFinal - d.saldoInicial, 'la diferencia del día');
}

console.log('\n3) Un día SIN MOVIMIENTO no es un día sin dato');
/* busco un día hábil dentro de la cobertura que ninguna bodega del indicador mueva */
const conMov = new Set();
IND.forEach(b => (b.dias || []).forEach(x => conMov.add(x.dia)));
let quieto = null;
for (let t = new Date(cob.desde + 'T00:00:00Z'); t.toISOString().slice(0, 10) <= cob.hasta; t.setUTCDate(t.getUTCDate() + 1)) {
  const iso = t.toISOString().slice(0, 10);
  if (!conMov.has(iso)) { quieto = iso; break; }
}
if (quieto) {
  const q = F.diaRedtec(p, quieto);
  q !== null ? ok(`${quieto} no mueve nada y aun asi trae dato (saldo ${q.saldoFinal})`)
             : mal(`${quieto} esta dentro de la cobertura y lo devuelve como hueco`);
  if (q) { eq(q.entradas, 0, 'sus entradas'); eq(q.salidas, 0, 'sus salidas');
           eq(q.saldoInicial, q.saldoFinal, 'y el saldo se arrastra igual'); }
} else ok('(todos los días de la cobertura tienen movimiento)');

console.log('\n4) Los días encadenan');
(function () {
  const dd = [];
  for (let t = new Date(cob.hasta + 'T00:00:00Z'), i = 0; i < 20; i++, t.setUTCDate(t.getUTCDate() - 1)) dd.unshift(t.toISOString().slice(0, 10));
  let rotos = 0, prev = null;
  dd.forEach(iso => { const x = F.diaRedtec(p, iso); if (!x) return;
    if (prev !== null && x.saldoInicial !== prev) rotos++;
    prev = x.saldoFinal; });
  rotos ? mal(rotos + ' día(s) donde el inicial no es el final del anterior') : ok('los últimos 20 días encadenan sin saltos');
})();

console.log('\n4b) Huecos que encontro el arnes');
/*  (a) LA DIFERENCIA. Arriba se probaba contra el cierre firme, que ese dia
    tenia diferencia 0: fin-ini e ini-fin daban lo mismo y la mutacion
    sobrevivia. Hace falta un dia que SI se mueva. */
(function () {
  let conDif = null;
  for (let t = new Date(cob.hasta + 'T00:00:00Z'), i = 0; i < 60 && !conDif; i++, t.setUTCDate(t.getUTCDate() - 1)) {
    const x = F.diaRedtec(p, t.toISOString().slice(0, 10));
    if (x && x.saldoFinal !== x.saldoInicial) conDif = x;
  }
  if (!conDif) { ok('(no hay dia con movimiento neto en los ultimos 60)'); return; }
  eq(conDif.diferencia, conDif.saldoFinal - conDif.saldoInicial, 'la diferencia de un dia que SI se movio');
  conDif.diferencia === conDif.saldoInicial - conDif.saldoFinal
    ? mal('la diferencia esta al reves') : ok('y no es la resta al reves');
})();

/*  (b) LA COBERTURA SOLO MIRA EL INDICADOR. Las referenciales tienen dias
    propios; si entraran, el tramo se estiraria y un dia que el indicador no
    cubre se pintaria como dato. */
(function () {
  const soloRef = { bodegas: REF, cierreFirme: '2099-12-31' };
  const c = F.coberturaPlanta(soloRef);
  c.desde === null
    ? ok('una serie con SOLO referenciales no da cobertura: el filtro del indicador manda')
    : mal('la cobertura sale de las referenciales: va de ' + c.desde + ' a ' + c.hasta);
})();

/*  (c) ANTES DEL PRIMER DIA de una bodega vale su apertura, no cero: devolver
    cero ahi haria aparecer y desaparecer miles de pallets. */
(function () {
  const hueca = IND.slice().sort((a, b) => (a.dias || []).length - (b.dias || []).length).find(b => (b.dias || []).length);
  if (!hueca) { ok('(no hay bodega del indicador con dias)'); return; }
  const d0 = hueca.dias[0];
  eq(F.saldoBodegaEn(hueca, F.diaAnteriorISO(d0.dia)), d0.apertura,
     'el dia anterior al primero de ' + hueca.whs + ' vale su apertura');
  d0.apertura !== 0
    ? ok('y esa apertura no es cero (' + d0.apertura + '), asi que la prueba muerde')
    : mal('la apertura de esa bodega es 0: la prueba no distingue');
})();

console.log('\n4c) El reparto por planta');
(function () {
  const rep = F.porPlantaEn(p, p.cierreFirme);
  const suma = rep.reduce((a, x) => a + x.saldo, 0);
  eq(suma, p.indicador, 'el reparto suma el indicador');
  rep.length >= 2 ? ok('hay ' + rep.length + ' plantas: ' + rep.map(x => x.planta + ' ' + x.saldo).join(' · ')) : mal('una sola planta');
  rep.every((x, i) => i === 0 || rep[i - 1].saldo >= x.saldo) ? ok('de mayor a menor') : mal('sin ordenar');
  const d = F.diaRedtec(p, p.cierreFirme);
  Array.isArray(d.porPlanta) ? ok('el dia lleva el reparto') : mal('el dia no trae porPlanta');
  eq(d.porPlanta.reduce((a, x) => a + x.saldo, 0), d.saldoFinal, 'y suma el saldo del dia');
  eq(F.plantaDe({ nombre: 'TALCA PINTURA', whs: 'RT07-123' }), 'TALCA', 'plantaDe con nombre');
  eq(F.plantaDe({ whs: 'RT13-105' }), 'RT13', 'plantaDe sin nombre cae al prefijo');
  eq(F.plantaDe(null), 'Sin planta', 'plantaDe con nada no inventa');
})();

console.log('\n4d) El tramo que NO esta medido');
(function () {
  const c = F.serieCorrida(p);
  if (!c) { mal('el dato real tiene negativos y serieCorrida no los ve'); return; }
  let ult = null, peor = null;
  (p.bodegas || []).filter(b => b.indicador).forEach(b => (b.dias || []).forEach(d => {
    if (d && d.dia && d.cierre !== null && d.cierre !== undefined && d.cierre < 0) {
      if (!ult || d.dia > ult) ult = d.dia;
      if (peor === null || d.cierre < peor) peor = d.cierre;
    }
  }));
  eq(c.hasta, ult, 'la cota es el ULTIMO dia negativo');
  eq(c.peor, peor, 'declara el peor saldo');
  eq(c.desde, F.diaSiguienteISO(ult), 'desde es el dia siguiente');
  /* las peores primero: quien lee quiere saber cual duele */
  const peorDe = {};
  (p.bodegas || []).filter(b => b.indicador).forEach(b => (b.dias || []).forEach(d => {
    if (d && d.cierre !== null && d.cierre !== undefined && d.cierre < 0) {
      const nm = b.nombre || b.whs;
      if (peorDe[nm] === undefined || d.cierre < peorDe[nm]) peorDe[nm] = d.cierre;
    }
  }));
  c.bodegas.every((nm, i) => i === 0 || peorDe[c.bodegas[i - 1]] <= peorDe[nm])
    ? ok('las bodegas vienen de peor a menos peor') : mal('no vienen ordenadas por gravedad');
  eq(peorDe[c.bodegas[0]], c.peor, 'la primera trae el peor saldo');
  const t = F.textoCorrida(c);
  /no est[aá]n medidos/i.test(t) ? ok('el texto dice que NO estan medidos') : mal('el texto no lo dice');
  /congelad/i.test(t) ? ok('y que los cierres publicados quedan congelados') : mal('no dice que la historia ya no se recalcula');
  /v[aá]lidas/.test(t) ? ok('y rescata los flujos') : mal('no rescata los flujos');
  /* el mismo texto que en stocks-unificado: si se separan, nadie lo nota */
  t.includes(F.fechaCorta(c.hasta)) && t.includes(F.fechaCorta(c.desde)) ? ok('trae las dos fechas') : mal('falta una fecha');
  F.serieCorrida({ bodegas: [{ whs: 'A', nombre: 'A', indicador: true, dias: [{ dia: '2026-01-01', cierre: 3 }] }] }) === null
    ? ok('sin negativos no hay aviso') : mal('inventa un aviso');
  F.serieCorrida({ bodegas: [{ whs: 'R', nombre: 'R', indicador: false, dias: [{ dia: '2026-01-01', cierre: -9 }] }] }) === null
    ? ok('una referencial negativa no dispara el aviso') : mal('una referencial dispara el aviso');
  eq(F.listaY(['A', 'B', 'C']), 'A, B y C', 'listaY');
  eq(F.fechaCorta('2026-12-05'), '5-dic-2026', 'fechaCorta');
})();

console.log('\n5) Bordes');
eq(F.saldoBodegaEn({dias:[]}, '2026-06-15'), 0, 'una bodega sin días');
eq(F.saldoBodegaEn(null, '2026-06-15'), 0, 'una bodega nula');
eq(F.coberturaPlanta(null).desde, null, 'un planta.json nulo no tiene cobertura');
eq(F.diaRedtec({bodegas:[]}, '2026-06-15'), null, 'sin bodegas no hay día');
F.esDelIndicador({indicador:true}) && !F.esDelIndicador({indicador:false}) && !F.esDelIndicador(null)
  ? ok('esDelIndicador separa bien') : mal('esDelIndicador no separa bien');

console.log('\n6) El descuadre del dia en el calendario');
(function () {
  /*  El detalle de un dia tiene que poder decir "el saldo que ves cuadra con
      el informe; SAP mide tanto". El dia 28-dic del caso real: publicado 355
      en TALCA INSPECCION contra 899 de SAP.                                */
  const j = { bodegas: [
    { whs: 'RT07-120', nombre: 'TALCA INSPECCION', indicador: true,
      dias: [{ dia: '2026-12-28', cierre: 355, medido: 899, entradas: 0, salidas: 0 }] },
    /*  Esta bodega SI trae medicion y cuadra: no puede entrar en el
        descuadre. Una nota que sale aunque todo cuadre se deja de leer. */
    { whs: 'RT13-100', nombre: 'SANTIAGO DISPONIBLE', indicador: true,
      dias: [{ dia: '2026-12-28', cierre: 8759, medido: 8759, entradas: 0, salidas: 0 }] },
    { whs: 'RT99-999', nombre: 'MERMA', indicador: false,
      dias: [{ dia: '2026-12-28', cierre: 10, medido: 9999, entradas: 0, salidas: 0 }] },
  ] };
  const d = F.descuadreEn(j, '2026-12-28');
  d ? ok('el dia con descuadre lo declara') : mal('no declara el descuadre');
  eq(d.sap, 9658, 'y suma el indicador entero, con la medicion donde la hay');
  eq(d.publicado, 9114, 'el publicado es el total del indicador: el numero de Marcelo');
  eq(d.diferencia, 544, 'con la diferencia del caso real');
  F.descuadreEn(j, '2026-12-27') === null ? ok('un dia sin descuadre devuelve null') : mal('inventa descuadre');
  /*  Un dia donde TODAS traen medicion y TODAS cuadran: la nota no puede
      salir. Una nota que aparece aunque todo cuadre se deja de leer, y
      ademas le dice al area que hay un problema donde no lo hay. */
  const todoCuadra = { bodegas: [
    { whs: 'A', nombre: 'SANTIAGO A', indicador: true, dias: [{ dia: '2026-12-29', cierre: 100, medido: 100 }] },
    { whs: 'B', nombre: 'TALCA B',    indicador: true, dias: [{ dia: '2026-12-29', cierre: 250, medido: 250 }] },
  ] };
  F.descuadreEn(todoCuadra, '2026-12-29') === null
    ? ok('si todas cuadran no hay nota, aunque todas traigan medicion') : mal('saca la nota con cero de diferencia');
  F.descuadreEn(null, '2026-12-28') === null ? ok('con dato nulo no revienta') : mal('revienta con dato nulo');
  /*  Y el dia entero tiene que traerlo, no solo la funcion suelta: si no
      viaja en el objeto del dia, el detalle nunca lo muestra. */
  const dia = F.diaRedtec(j, '2026-12-28');
  dia && dia.descuadre && dia.descuadre.diferencia === 544
    ? ok('y el dia lo lleva adentro, listo para el detalle') : mal('el dia no lleva el descuadre');
  const t = F.textoDescuadre(d);
  /9\.?658/.test(t) ? ok('el texto dice cuanto mide SAP en total') : mal('el texto no dice el total de SAP');
  /informe diario/.test(F.tituloDescuadre(d)) ? ok('el tooltip nombra el informe diario') : mal('el tooltip no lo nombra');
})();

console.log('\n' + (fallas ? fallas + ' falla(s).' : 'La aritmetica de REDTEC en el calendario esta en orden.'));
process.exit(fallas ? 1 : 0);
