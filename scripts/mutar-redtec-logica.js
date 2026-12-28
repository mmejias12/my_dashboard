#!/usr/bin/env node
/*  ¿Sirve de algo test-redtec-logica.js? Se le mete un error a la pagina, uno
 *  por vez, y se exige que el test SE CAIGA. Una mutacion que sobrevive es
 *  una linea que nadie esta probando.
 *
 *  MUTA LA PAGINA, no una copia, porque el test lee de la pagina.
 *
 *  CORRIDA BASE PRIMERO, y no es formalidad: una vez un arnes de esta casa
 *  informo "20 de 20 muertas" con el test caido por un require que no
 *  resolvia. Todas morian porque ninguna llegaba a correr.
 *
 *  Uso:  node scripts/mutar-redtec-logica.js [raiz-del-repo]
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const raiz = process.argv[2] || '.';
const PAG = path.join(raiz, 'stocks-unificado.html');
const TEST = path.join(__dirname, 'test-redtec-logica.js');
const original = fs.readFileSync(PAG, 'utf8');
const corre = () => { try { execFileSync('node', [TEST, raiz], { stdio: 'pipe' }); return true; } catch (e) { return false; } };

console.log('CORRIDA BASE: ¿pasa el test con la pagina intacta?');
if (!corre()) { console.error('  NO. El arnes no mide nada si el test ya esta caido. Abortando.'); process.exit(2); }
console.log('  si.\n');

const MUTACIONES = [
  ['el reparto por planta incluye las referenciales',
   '(bodegas||[]).filter(esDelIndicador).forEach(function(bo){\n    var k=plantaDe(bo);',
   '(bodegas||[]).forEach(function(bo){\n    var k=plantaDe(bo);'],
  ['plantaDe devuelve el codigo en vez del nombre',
   "var nom=String((bo && bo.nombre) || '').trim();\n  if(nom){ var p=nom.split(/\\s+/)[0]; if(p) return p; }",
   "var nom='';"],
  ['plantaDe inventa una planta cuando no hay dato',
   "return 'Sin planta';", "return 'SANTIAGO';"],
  ['el reparto no se ordena de mayor a menor',
   '.sort(function(a,b){ return b.saldo-a.saldo; });', '.sort(function(a,b){ return a.saldo-b.saldo; });'],
  ['la fila del mes no lleva el reparto',
   'porPlanta: porPlantaEn(bodegas, b.hasta),', 'porPlanta: [],'],
  ['el reparto se mide en otra fecha que el cierre',
   'porPlanta: porPlantaEn(bodegas, b.hasta),', 'porPlanta: porPlantaEn(bodegas, b.desde),'],
  /* el mismo filtro aparece en normRedtec y en porPlantaEn: el ancla lleva la
     linea siguiente, que solo esta en normRedtec. */
  ['el titular vuelve a contar TODAS las bodegas RT*',
   '(bodegas||[]).filter(esDelIndicador).forEach(function(bo){\n    ini += saldoBodegaEn(bo, prev);',
   '(bodegas||[]).forEach(function(bo){\n    ini += saldoBodegaEn(bo, prev);'],
  ['esDelIndicador deja pasar las referenciales',
   'function esDelIndicador(bo){ return !!(bo && bo.indicador); }',
   'function esDelIndicador(bo){ return !!bo; }'],
  ['no informa el referencial aparte',
   "(bodegas||[]).forEach(function(bo){ if(!esDelIndicador(bo)) fuera += saldoBodegaEn(bo, b.hasta); });",
   "(bodegas||[]).forEach(function(bo){ fuera += 0; });"],
  ['el referencial informado incluye tambien el indicador',
   'if(!esDelIndicador(bo)) fuera += saldoBodegaEn(bo, b.hasta);',
   'fuera += saldoBodegaEn(bo, b.hasta);'],
  ['antes del primer dia devuelve 0 en vez de la apertura',
   'if(fecha < dias[0].dia){ var ap=Number(dias[0].apertura); return isFinite(ap)?ap:0; }',
   'if(fecha < dias[0].dia){ return 0; }'],
  ['no corta en la fecha: recorre toda la serie',
   'if(dias[i].dia > fecha) break;', 'if(false) break;'],
  ['el saldo inicial sale del primer dia del rango, no del anterior',
   'var prev=diaAnteriorISO(b.desde);', 'var prev=b.desde;'],
  ['no filtra los dias fuera del rango',
   'if(d.dia < b.desde || d.dia > b.hasta) return;', 'if(false) return;'],
  /* el mismo par de lineas aparece en normRedtec y en renderBodegas, asi que
     el ancla incluye la linea siguiente, que solo esta en normRedtec. */
  ['no cuenta las salidas del mes',
   'if(isFinite(x)) sal+=x;\n      if(d.firme===false) parcial=true;',
   'if(isFinite(x)) sal+=0;\n      if(d.firme===false) parcial=true;'],
  ['no cuenta las entradas del mes',
   'if(isFinite(e)) ent+=e;\n      if(isFinite(x)) sal+=x;\n      if(d.firme===false) parcial=true;',
   'if(isFinite(e)) ent+=0;\n      if(isFinite(x)) sal+=x;\n      if(d.firme===false) parcial=true;'],
  ['el dia anterior no resta un dia',
   'var d=new Date(s+\'T00:00:00Z\'); d.setUTCDate(d.getUTCDate()-1);',
   'var d=new Date(s+\'T00:00:00Z\'); d.setUTCDate(d.getUTCDate());'],
  ['lee la apertura donde deberia leer el cierre',
   'var c=Number(dias[i].cierre); if(isFinite(c)) v=c;',
   'var c=Number(dias[i].apertura); if(isFinite(c)) v=c;'],
  ['el saldo final se mide un dia antes',
   'fin += saldoBodegaEn(bo, b.hasta);', 'fin += saldoBodegaEn(bo, diaAnteriorISO(b.hasta));'],
  ['una bodega sin dias revienta en vez de dar 0',
   'if(!dias.length) return 0;', 'if(!dias.length) return dias[0].cierre;'],
  ['no marca el dia no firme',
   'if(d.firme===false) parcial=true;', 'if(false) parcial=true;'],
  ['el saldo inicial ignora las bodegas de pocos dias',
   'ini += saldoBodegaEn(bo, prev);',
   'ini += ((bo.dias||[]).length>50) ? saldoBodegaEn(bo, prev) : 0;'],
];

let muertas = 0; const vivas = [];
MUTACIONES.forEach(([rot, de, a], i) => {
  if (original.split(de).length - 1 !== 1) {
    console.log(`  ${i + 1}. ${rot}\n      NO APLICADA: el texto no aparece exactamente una vez en la pagina.`);
    vivas.push(rot + ' (no aplicada)'); return;
  }
  fs.writeFileSync(PAG, original.replace(de, a));
  const sobrevive = corre();
  fs.writeFileSync(PAG, original);
  if (sobrevive) { console.log(`  ${i + 1}. ${rot}\n      VIVA — el test no la detecta.`); vivas.push(rot); }
  else { console.log(`  ${i + 1}. ${rot} — muerta`); muertas++; }
});
fs.writeFileSync(PAG, original);
console.log(`\n${muertas} de ${MUTACIONES.length} mutaciones muertas.`);
if (vivas.length) { console.log('Sobreviven:'); vivas.forEach(v => console.log('  · ' + v)); }
process.exit(vivas.length ? 1 : 0);
