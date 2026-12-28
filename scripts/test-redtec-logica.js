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

const fuente = ['saldoBodegaEn', 'diaAnteriorISO', 'esDelIndicador', 'plantaDe', 'porPlantaEn', 'normRedtec'].map(sacar).join('\n');
/* normRedtec toca plantaParcial, que en la pagina es global. */
const ctx = { plantaParcial: false };
const fab = new Function('ctx', 'var plantaParcial=false;' + fuente +
  '\nreturn { saldoBodegaEn:saldoBodegaEn, diaAnteriorISO:diaAnteriorISO, normRedtec:normRedtec,' +
  ' esDelIndicador:esDelIndicador, plantaDe:plantaDe, porPlantaEn:porPlantaEn, parcial:function(){ return plantaParcial; } };');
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

console.log('\n' + (fallas ? `${fallas} falla(s).` : 'La aritmetica de REDTEC esta en orden.'));
process.exit(fallas ? 1 : 0);
