/*  Arnes de mutaciones de prueba-pagina-calendario.js.
 *
 *  Igual que mutar-pagina-redtec.js: defectos de PANTALLA que el arnes de
 *  logica no puede matar porque esas lineas ni se ejecutan ahi. Corre la
 *  prueba de pagina (navegador de verdad, ~12 s por mutacion), asi que la
 *  lista es corta y cada entrada es un error concreto.
 *
 *  Correr: node scripts/mutar-pagina-calendario.js [raiz]
 */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const raiz = process.argv[2] || '.';
const PAG  = path.join(raiz, 'stock-calendario.html');
const TEST = path.join(raiz, 'scripts/prueba-pagina-calendario.js');
const corre = () => { try { cp.execSync(`node ${JSON.stringify(TEST)} ${JSON.stringify(raiz)}`, {stdio:'pipe'}); return true; } catch(e){ return false; } };

console.log('CORRIDA BASE: ¿pasa la prueba de pagina con el archivo intacto?');
if (!corre()) { console.log('  NO. El arnes no mide nada si la prueba ya esta caida. Abortando.'); process.exit(2); }
console.log('  SI.\n');

const MUT = [
  ['el boton resaltado no sigue al universo de la URL',
   "document.querySelectorAll('#seg-universo button').forEach(function(b){\n    b.classList.toggle('on', b.dataset.u===universo);\n  });",
   "/* sin marcar */"],
  ['el calendario ignora el universo que le manda Stock Sistema',
   "if(u && ['clientes','retail','redtec'].indexOf(u)>=0) universo=u;", "if(false) universo=u;"],
  ['el calendario acepta un universo inventado',
   "if(u && ['clientes','retail','redtec'].indexOf(u)>=0) universo=u;", "if(u) universo=u;"],
  ['el calendario ignora el mes que le mandan',
   "if(w.anio<t.y || (w.anio===t.y && w.mes<=t.m)){ anio=w.anio; mes=w.mes; }", "if(false){ anio=w.anio; mes=w.mes; }"],
  ['el calendario acepta un mes futuro, que se veria vacio',
   "if(w.anio<t.y || (w.anio===t.y && w.mes<=t.m)){ anio=w.anio; mes=w.mes; }", "{ anio=w.anio; mes=w.mes; }"],
  ['el reparto por planta desaparece del resumen del mes',
   "rfp.innerHTML = (repM && repM.length>1)", "rfp.innerHTML = (false)"],
  /*  LO DEL 30-12-2026 en el resumen del mes. */
  ['el titular del mes vuelve a ser el de SAP',
   "    document.getElementById('r-fin').textContent=nfmt(fin);",
   "    document.getElementById('r-fin').textContent=nfmt((function(){var d=descuadreEn(planta,(dias.filter(function(x){return diasData[x]&&diasData[x].saldoFinal!==null;}).pop()));return d?d.sap:fin;})());"],
  ['la nota de SAP desaparece del resumen del mes',
   "      rfs.textContent = dq ? textoDescuadre(dq) : '';",
   "      rfs.textContent = '';"],
  ['la nota de SAP pierde el tooltip que explica el descuadre',
   "      rfs.title = dq ? tituloDescuadre(dq) : '';",
   "      rfs.title = '';"],
  ['el detalle del dia pierde la nota del descuadre',
   "  if(o.descuadre){", "  if(false){"],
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
