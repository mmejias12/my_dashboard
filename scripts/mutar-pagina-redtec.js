/*  Arnes de mutaciones de prueba-pagina-redtec.js.
 *
 *  POR QUE EXISTE APARTE. Hay defectos que no son de aritmetica sino de
 *  PANTALLA: el grafico que no se dibuja, el rotulo que miente, la cache que
 *  sirve datos viejos, el detalle al que le falta un bloque. El arnes de
 *  logica no los puede matar porque esas funciones ni siquiera se ejecutan
 *  ahi. Este corre la prueba de pagina, que abre un navegador de verdad: es
 *  lento (unos 10 s por mutacion) y por eso la lista es corta y cada entrada
 *  es un error que YA SE COMETIO.
 *
 *  Correr: node scripts/mutar-pagina-redtec.js [raiz]
 */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const raiz = process.argv[2] || '.';
const PAG  = path.join(raiz, 'stocks-unificado.html');
const TEST = path.join(raiz, 'scripts/prueba-pagina-redtec.js');

const corre = () => { try { cp.execSync(`node ${JSON.stringify(TEST)} ${JSON.stringify(raiz)}`, {stdio:'pipe'}); return true; } catch(e){ return false; } };

console.log('CORRIDA BASE: ¿pasa la prueba de pagina con el archivo intacto?');
if (!corre()) { console.log('  NO. El arnes no mide nada si la prueba ya esta caida. Abortando.'); process.exit(2); }
console.log('  SI.\n');

const MUT = [
  ['el KPI no medido se ve igual que uno medido',
   "html+='<div class=\"kpi'+(k.dudoso?' kpi-dudoso':'')+'\"", "html+='<div class=\"kpi'+(false?' kpi-dudoso':'')+'\""],
  ['la variacion ya no hereda la duda del saldo inicial',
   "dudoso:!!(iniCorrido||finCorrido),", "dudoso:false,"],
  ['se marca tambien el saldo final, que si esta medido',
   "color:'--accent', dudoso:!!finCorrido,", "color:'--accent', dudoso:true,"],
  ['el enlace al calendario pierde el periodo',
   "a.href='stock-calendario.html?u='+encodeURIComponent(universo)+'&mes='+h.slice(0,7);",
   "a.href='stock-calendario.html';"],
  ['la evolucion vuelve a mirar solo clientes y retail (el defecto original)',
   "var aGraficar = (universo==='ambos') ? ['clientes','retail'] : [universo];",
   "var aGraficar = ['clientes','retail'];"],
  ['la evolucion de REDTEC grafica la serie de clientes',
   "} else if(universo==='redtec'){\n    pack(datos.redtec,'Bodegas REDTEC',cvar('--in-emision'));",
   "} else if(universo==='redtec'){\n    pack(datos.clientes,'Bodegas REDTEC',cvar('--in-emision'));"],
  ['el grafico vuelve a ser entradas y salidas apiladas',
   "  var datasets=[{\n    label:'Flujo neto',",
   "  var datasets=flujos.map(function(f){ return {label:f.label, data:s.map(function(r){return f.sign*(r[f.campo]||0);}), stack:'f'}; });\n  var _ignorado=[{\n    label:'Flujo neto',"],
  ['la cache no caduca nunca',
   "if(cached && edadMin(JSON.parse(cached).guardado) > MAX_EDAD_CACHE_MIN){",
   "if(false){"],
  ['el detalle del mes pierde el reparto por planta',
   "  var repM=r.porPlanta;\n  if(repM && repM.length>1){",
   "  var repM=null;\n  if(repM && repM.length>1){"],
  /*  LO DEL 30-12-2026: el titular es el numero que cuadra con el informe
      diario, y el de SAP es una nota. Estas tres son las formas de volver
      atras sin darse cuenta.                                              */
  ['el aviso de la serie vuelve ARRIBA de los KPI',
   '    <div class="kpi-grid" id="kpis"></div>\n    <div id="aviso-serie" class="aviso-serie" style="display:none"></div>',
   '    <div id="aviso-serie" class="aviso-serie" style="display:none"></div>\n    <div class="kpi-grid" id="kpis"></div>'],
  ['el titular del saldo final vuelve a ser el de SAP',
   "    { label:'Saldo final (cierre)', ico:'ti-flag-check', val:finMostrado,",
   "    { label:'Saldo final (cierre)', ico:'ti-flag-check', val:(s[s.length-1].descuadre ? s[s.length-1].descuadre.sap : finMostrado),"],
  ['el subtitulo pierde la nota del descuadre: la medicion de SAP desaparece',
   "          + (s[s.length-1].descuadre ? ' · '+textoDescuadre(s[s.length-1].descuadre) : ''),",
   "          + '',"],
  ['el aviso ya no dice que la historia quedo congelada',
   "'con el informe diario, y cada cierre ya publicado queda congelado: las corridas '+\n         'siguientes no lo recalculan.';",
   "'con el informe diario.';"],
];

const orig = fs.readFileSync(PAG, 'utf8');
let vivas = [];
MUT.forEach(([desc, v, nu], i) => {
  if (orig.split(v).length - 1 !== 1) { vivas.push(desc + ' (no aplicada)'); console.log(`  ${i+1}. ${desc} — NO APLICADA`); return; }
  fs.writeFileSync(PAG, orig.replace(v, nu));
  const paso = corre();
  fs.writeFileSync(PAG, orig);
  console.log(`  ${i+1}. ${desc} — ${paso ? 'SOBREVIVE' : 'muerta'}`);
  if (paso) vivas.push(desc);
});
fs.writeFileSync(PAG, orig);
console.log(`\n${MUT.length - vivas.length} de ${MUT.length} mutaciones muertas.`);
if (vivas.length) { console.log('Sobreviven:'); vivas.forEach(v => console.log('  · ' + v)); process.exit(1); }
