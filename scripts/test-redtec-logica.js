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

const fuente = ['saldoBodegaEn', 'diaAnteriorISO', 'normRedtec'].map(sacar).join('\n');
/* normRedtec toca plantaParcial, que en la pagina es global. */
const ctx = { plantaParcial: false };
const fab = new Function('ctx', 'var plantaParcial=false;' + fuente +
  '\nreturn { saldoBodegaEn:saldoBodegaEn, diaAnteriorISO:diaAnteriorISO, normRedtec:normRedtec,' +
  ' parcial:function(){ return plantaParcial; } };');
const F = fab(ctx);

const p = JSON.parse(fs.readFileSync(DAT, 'utf8'));
const B = p.bodegas || [];

let fallas = 0;
const mal = (m) => { console.log('  FALLA: ' + m); fallas++; };
const ok = (m) => console.log('  ok: ' + m);
const bloque = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return { label: ym, y: y, m: m - 1, desde: ym + '-01',
           hasta: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};

console.log('1) El cuadre mes a mes: inicial + entradas - salidas = final');
let anterior = null;
for (const ym of (p.meses || [])) {
  const r = F.normRedtec(B, bloque(ym));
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
ind === p.indicador ? ok(`el indicador da ${ind}, igual que el declarado`)
                    : mal(`el indicador da ${ind} y el json declara ${p.indicador}`);
(tot - ind) === p.fueraDelIndicador ? ok(`el referencial da ${tot - ind}, igual que el declarado`)
                                    : mal(`el referencial da ${tot - ind} y el json declara ${p.fueraDelIndicador}`);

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
