#!/usr/bin/env node
/*  ¿Sirve test-redtec-calendario.js? Se le mete un error a la pagina, uno por
 *  vez, y se exige que el test SE CAIGA. Muta la pagina, porque el test lee de
 *  la pagina. CORRIDA BASE primero.
 *  Uso:  node scripts/mutar-redtec-calendario.js [raiz]
 */
const { execFileSync } = require('child_process');
const fs = require('fs'); const path = require('path');
const raiz = process.argv[2] || '.';
const A = path.resolve(raiz, 'stock-calendario.html');
const T = path.join(__dirname, 'test-redtec-calendario.js');
const original = fs.readFileSync(A, 'utf8');
const corre = () => { try { execFileSync('node', [T, raiz], { stdio: 'pipe' }); return true; } catch (e) { return false; } };
console.log('CORRIDA BASE: ¿pasa el test con la pagina intacta?');
if (!corre()) { console.error('  NO. Abortando.'); process.exit(2); }
console.log('  si.\n');

const M = [
  ['cuenta TODAS las bodegas RT* y no solo el indicador',
   '((j&&j.bodegas)||[]).filter(esDelIndicador).forEach(function(b){\n    ini += saldoBodegaEn(b, prev);',
   '((j&&j.bodegas)||[]).forEach(function(b){\n    ini += saldoBodegaEn(b, prev);'],
  ['el aviso mira TODAS las bodegas, no solo el indicador',
   "var ultimo=null, peorDe={}, nombre={}, peor=null;\n  (((j&&j.bodegas)||[])).filter(esDelIndicador)",
   "var ultimo=null, peorDe={}, nombre={}, peor=null;\n  (((j&&j.bodegas)||[]))"],
  ['la cota es el PRIMER dia negativo',
   "if(!ultimo || d.dia>ultimo) ultimo=d.dia;", "if(!ultimo || d.dia<ultimo) ultimo=d.dia;"],
  ['el cero cuenta como negativo',
   "if(c===null||c===undefined||!(c<0)) return;", "if(c===null||c===undefined||!(c<=0)) return;"],
  ['el tramo corrido empieza el mismo dia de la cota',
   "desde:diaSiguienteISO(ultimo)", "desde:ultimo"],
  ['serieCorrida inventa un aviso donde no hay negativos',
   "if(!ultimo) return null;\n  var ns=", "if(!ultimo) return {hasta:'2026-01-01',desde:'2026-01-02',bodegas:[],peor:0};\n  var ns="],
  ['el texto ya no dice que NO estan medidos',
   "'Los saldos hasta el '+fechaCorta(c.hasta)+' no están medidos:", "'Saldos al '+fechaCorta(c.hasta)+':"],
  ['el texto ya no dice que la historia quedo congelada',
   "'con el informe diario, y cada cierre ya publicado queda congelado: las corridas '+\n         'siguientes no lo recalculan.';",
   "'con el informe diario.';"],
  ['el aviso no rescata los flujos',
   "'Las entradas y salidas sí son válidas. Desde el '+", "'Desde el '+"],
  ['las bodegas no se ordenan por gravedad',
   "return peorDe[a]-peorDe[b];", "return peorDe[b]-peorDe[a];"],
  /* el mismo filtro esta en porPlantaEn y en serieCorrida: el ancla lleva la
     linea siguiente, que solo esta en porPlantaEn. */
  ['el reparto por planta incluye las referenciales',
   '(((j&&j.bodegas)||[])).filter(esDelIndicador).forEach(function(bo){\n    var k=plantaDe(bo); m[k]=(m[k]||0)+saldoBodegaEn(bo, fecha);',
   '(((j&&j.bodegas)||[])).forEach(function(bo){\n    var k=plantaDe(bo); m[k]=(m[k]||0)+saldoBodegaEn(bo, fecha);'],
  ['plantaDe ignora el nombre y usa siempre el codigo',
   "var nom=String((bo && bo.nombre) || '').trim();\n  if(nom){ var q=nom.split(/\\s+/)[0]; if(q) return q; }",
   "var nom='';"],
  ['plantaDe inventa una planta cuando no hay dato',
   "return 'Sin planta';", "return 'SANTIAGO';"],
  ['el reparto no se ordena',
   '.sort(function(a,b){ return b.saldo-a.saldo; });', '.sort(function(a,b){ return a.saldo-b.saldo; });'],
  ['el dia no lleva el reparto',
   'porPlanta: porPlantaEn(j, fechaIso),', 'porPlanta: [],'],
  /*  EL DESCUADRE EN EL DETALLE DEL DIA (30-12-2026). */
  ['el dia no lleva el descuadre: el detalle muestra el titular sin su nota',
   'descuadre: descuadreEn(j, fechaIso) };', 'descuadre: null };'],
  ['descuadreEn del calendario cuenta tambien las referenciales',
   "  (((j&&j.bodegas)||[])).filter(esDelIndicador).forEach(function(bo){\n    var dias=(bo&&bo.dias)||[];",
   "  (((j&&j.bodegas)||[])).forEach(function(bo){\n    var dias=(bo&&bo.dias)||[];"],
  ['descuadreEn del calendario marca descuadre aunque SAP mida lo mismo',
   "      if(isFinite(m) && m!==c) hay=true;",
   "      if(isFinite(m)) hay=true;"],
  ['la nota del dia deja de decir cuanto mide SAP',
   "  return 'SAP mide '+nfmt(d.sap)+' · '+(d.diferencia>=0?'+':'')+nfmt(d.diferencia);",
   "  return 'hay descuadre';"],
  ['la cobertura mira todas las bodegas',
   '((j&&j.bodegas)||[]).filter(esDelIndicador).forEach(function(b){\n    var d=(b&&b.dias)||[]; if(!d.length) return;',
   '((j&&j.bodegas)||[]).forEach(function(b){\n    var d=(b&&b.dias)||[]; if(!d.length) return;'],
  ['el borde no respeta el cierre firme',
   'if(j && j.cierreFirme && (fin===null || j.cierreFirme < fin)) fin=j.cierreFirme;', ''],
  ['un dia fuera de la cobertura devuelve ceros en vez de hueco',
   'if(!cob.desde || fechaIso < cob.desde || fechaIso > cob.hasta) return null;  // hueco de verdad',
   'if(false) return null;'],
  ['el saldo inicial sale del mismo dia y no del anterior',
   'var prev=diaAnteriorISO(fechaIso);', 'var prev=fechaIso;'],
  ['suma el movimiento de todos los dias y no el del dia pedido',
   'if(d.dia!==fechaIso) return;', 'if(false) return;'],
  ['confunde entradas con salidas',
   'if(isFinite(x)) sal+=x;\n    });\n  });\n  return { saldoInicial:ini',
   'if(isFinite(x)) sal+=0;\n    });\n  });\n  return { saldoInicial:ini'],
  ['la diferencia del dia se calcula al reves',
   'diferencia:fin-ini,', 'diferencia:ini-fin,'],
  ['antes del primer dia devuelve 0 en vez de la apertura',
   'if(fecha < dias[0].dia){ var ap=Number(dias[0].apertura); return isFinite(ap)?ap:0; }',
   'if(fecha < dias[0].dia){ return 0; }'],
  ['no corta en la fecha al buscar el saldo',
   'if(dias[i].dia > fecha) break;', 'if(false) break;'],
  ['una bodega sin dias revienta',
   'if(!dias.length) return 0;', 'if(!dias.length) return dias[0].cierre;'],
  ['esDelIndicador deja pasar las referenciales',
   'function esDelIndicador(bo){ return !!(bo && bo.indicador); }',
   'function esDelIndicador(bo){ return !!bo; }'],
];
let muertas = 0; const vivas = [];
M.forEach(([r, de, a], i) => {
  if (original.split(de).length - 1 !== 1) { console.log(`  ${i+1}. ${r}\n      NO APLICADA.`); vivas.push(r + ' (no aplicada)'); return; }
  fs.writeFileSync(A, original.replace(de, a));
  const vive = corre();
  fs.writeFileSync(A, original);
  if (vive) { console.log(`  ${i+1}. ${r}\n      VIVA — el test no la detecta.`); vivas.push(r); }
  else { console.log(`  ${i+1}. ${r} — muerta`); muertas++; }
});
fs.writeFileSync(A, original);
console.log(`\n${muertas} de ${M.length} mutaciones muertas.`);
if (vivas.length) { console.log('Sobreviven:'); vivas.forEach(v => console.log('  · ' + v)); }
process.exit(vivas.length ? 1 : 0);
