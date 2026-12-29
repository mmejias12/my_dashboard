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
