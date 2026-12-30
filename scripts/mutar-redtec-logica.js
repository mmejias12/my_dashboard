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

/*  Las mutaciones de PANTALLA —el grafico que no se dibuja, la cache que no
    caduca, el rotulo que miente, el detalle al que le falta un bloque— viven
    en mutar-pagina-redtec.js, que corre la prueba de pagina. Aca no se
    pueden matar: esas funciones ni siquiera se ejecutan en este test. */
const MUTACIONES = [
  ['noMedido marca tambien en clientes y retail',
   "if(universo!=='redtec') return null;", "if(false) return null;"],
  ['noMedido deja pasar el ultimo dia corrido (corte por un dia)',
   "return (fechaISO<=c.hasta) ? c : null;", "return (fechaISO<c.hasta) ? c : null;"],
  ['noMedido marca todo, medido o no',
   "return (fechaISO<=c.hasta) ? c : null;", "return c;"],
  ['noMedido no marca nunca (el numero malo vuelve a verse como bueno)',
   "return (fechaISO<=c.hasta) ? c : null;", "return null;"],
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
  ['el aviso mira TODAS las bodegas, no solo el indicador',
   "var ultimo=null, peorDe={}, nombre={}, peor=null;\n  (((j&&j.bodegas)||[])).filter(esDelIndicador)",
   "var ultimo=null, peorDe={}, nombre={}, peor=null;\n  (((j&&j.bodegas)||[]))"],
  ['la cota es el PRIMER dia negativo y no el ultimo',
   "if(!ultimo || d.dia>ultimo) ultimo=d.dia;", "if(!ultimo || d.dia<ultimo) ultimo=d.dia;"],
  ['el aviso tapa el cero como si fuera negativo',
   "if(c===null||c===undefined||!(c<0)) return;", "if(c===null||c===undefined||!(c<=0)) return;"],
  ['el tramo corrido empieza el mismo dia de la cota',
   "desde:diaSiguienteISO(ultimo)", "desde:ultimo"],
  ['diaSiguienteISO retrocede en vez de avanzar',
   "d.setUTCDate(d.getUTCDate()+1);\n  return d.toISOString().slice(0,10);",
   "d.setUTCDate(d.getUTCDate()-1);\n  return d.toISOString().slice(0,10);"],
  ['serieCorrida inventa un aviso cuando no hay negativos',
   "if(!ultimo) return null;", "if(!ultimo) return { hasta:'2026-01-01', desde:'2026-01-02', bodegas:[], peor:0, aperturas:0 };"],
  ['el texto ya no dice que los saldos NO estan medidos',
   "'Los saldos hasta el '+fechaCorta(c.hasta)+' no están medidos: la serie arranca de una '+",
   "'Saldos al '+fechaCorta(c.hasta)+': la serie arranca de una '+"],
  ['el texto omite desde cuando si se puede creer',
   "'Las entradas y salidas sí son válidas. Desde el '+fechaCorta(c.desde)+' el saldo cuadra '+",
   "'Las entradas y salidas sí son válidas. Desde siempre '+"],
  ['el texto ya no dice que la historia quedo congelada',
   "'con el informe diario, y cada cierre ya publicado queda congelado: las corridas '+\n         'siguientes no lo recalculan.';",
   "'con el informe diario.';"],
  ['el aviso no declara que los flujos siguen sirviendo',
   "'Las entradas y salidas sí son válidas. Desde el '+", "'Desde el '+"],
  ['las bodegas no se ordenan por gravedad',
   ".sort(function(a,b){ return peorDe[a]-peorDe[b]; })", ".sort(function(a,b){ return peorDe[b]-peorDe[a]; })"],
  ['listaY vuelve a pegar todo con y',
   "return xs.slice(0,-1).join(', ')+' y '+xs[xs.length-1];", "return xs.join(' y ');"],
  ['fechaCorta devuelve el ISO crudo',
   "return Number(m[3])+'-'+ms[Number(m[2])-1]+'-'+m[1];", "return String(s||'');"],
  ['el neto se calcula con los saldos en vez de los flujos',
   "return (flujos||[]).reduce(function(a,f){ return a + f.sign*(fila[f.campo]||0); }, 0);",
   "return (fila.saldoFinal||0)-(fila.saldoInicial||0);"],
  ['el neto pierde el signo (todo se ve como ganancia)',
   "return a + f.sign*(fila[f.campo]||0);", "return a + Math.abs(f.sign*(fila[f.campo]||0));"],
  ['un sello ilegible deja la cache eterna',
   "if(!sello || isNaN(t)) return Infinity;", "if(!sello || isNaN(t)) return 0;"],
  ['un reloj corrido hacia atras deja la cache eterna',
   "return m<0 ? Infinity : m;", "return m;"],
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
  /*  EL DESCUADRE DEL DIA (30-12-2026). El titular tiene que seguir siendo el
      numero que cuadra con el informe diario; la medicion de SAP, una nota.  */
  ['descuadreEn cuenta tambien las bodegas referenciales',
   "  (bodegas||[]).filter(esDelIndicador).forEach(function(bo){\n    var dias=(bo&&bo.dias)||[];",
   "  (bodegas||[]).forEach(function(bo){\n    var dias=(bo&&bo.dias)||[];"],
  ['descuadreEn marca descuadre aunque SAP mida lo mismo (la nota sale siempre y se deja de leer)',
   "      if(isFinite(m) && m!==c) hay=true;",
   "      if(isFinite(m)) hay=true;"],
  ['descuadreEn invierte el signo: el descuadre se informa al reves',
   "  return { publicado:pub, sap:sap, diferencia:sap-pub };",
   "  return { publicado:pub, sap:sap, diferencia:pub-sap };"],
  ['la nota deja de decir cuanto mide SAP',
   "  return 'SAP mide '+nfmt(d.sap)+' · '+(d.diferencia>=0?'+':'')+nfmt(d.diferencia);",
   "  return 'hay descuadre';"],
  ['el tooltip ya no nombra el informe diario (nadie sabe contra que cuadra el titular)',
   "'y el que cuadra con el informe diario. SAP mide '+nfmt(d.sap)+' porque su saldo se lee en el '+",
   "'. SAP mide '+nfmt(d.sap)+' porque su saldo se lee en el '+"],
  /*  LA UBICACION DE SISTEMA (30-12-2026). */
  ['sistemaEn devuelve 0 en vez de null fuera de la cadena (descuenta nada y lo llama comparable)',
   "  var v=null;\n  for(var i=0;i<dd.length;i++){",
   "  var v=0;\n  for(var i=0;i<dd.length;i++){"],
  ['sistemaEn toma el nivel mas nuevo en vez del vigente a la fecha',
   "    if(dd[i].dia > fecha) break;",
   "    if(false) break;"],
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
