/*  Arnes de mutaciones de test-serie-congelada.js. Cada una es una forma real
 *  de volver a mover el pasado, y TIENE QUE MORIR.
 *  Correr: node scripts/mutar-serie-congelada.js [raiz]
 */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const raiz = process.argv[2] || '.';
const SRC  = path.join(raiz, 'scripts/saldo-pool.js');
const TEST = path.join(raiz, 'scripts/test-serie-congelada.js');
const corre = () => { try { cp.execSync(`node ${JSON.stringify(TEST)} ${JSON.stringify(raiz)}`, {stdio:'pipe'}); return true; } catch(e){ return false; } };

console.log('CORRIDA BASE: ¿pasa el test con el archivo intacto?');
if (!corre()) { console.log('  NO. Abortando.'); process.exit(2); }
console.log('  SI.\n');

const MUT = [
  ['vuelve a despejar hacia atras aunque haya historia (el defecto original)',
   "  if (!cong.size) {\n    return { dias: cierreDelDia(s, nivelFinal), contraste: null, retroactivos: [],\n             base: 'sin historia' };\n  }",
   "  {\n    return { dias: cierreDelDia(s, nivelFinal), contraste: null, retroactivos: [],\n             base: 'congelada' };\n  }"],
  ['pisa el cierre congelado con el encadenado',
   "      const cierre = cong.get(d.dia);", "      const cierre = (prev===null? cong.get(d.dia) : prev + nuevoNeto);"],
  ['el dia nuevo arranca del saldo vivo en vez del ultimo congelado',
   "      const cierre = prev + nuevoNeto;", "      const cierre = Number(nivelFinal);"],
  ['no declara el descuadre del dia: vuelve a ser invisible',
   "      ultimo.descuadre = contraste.diferencia;", "      ultimo.descuadre = 0;"],
  ['el contraste miente: siempre cero',
   "contraste = { medido: medido, encadenado: encadenado, diferencia: medido - encadenado };\n    if (contraste.diferencia !== 0) {",
   "contraste = { medido: medido, encadenado: encadenado, diferencia: 0 };\n    if (contraste.diferencia !== 0) {"],
  ['vuelve a pisar el titular con el saldo de SAP (el defecto del 29-12)',
   "      ultimo.medido = medido;", "      ultimo.cierre = medido;"],
  ['pierde la medicion de SAP y el descuadre queda sin su cifra',
   "      ultimo.medido = medido;", "      ultimo.medido = undefined;"],
  ['pisa con el saldo de hoy un dia que venia congelado',
   "if (isFinite(medido) && ultimo && !ultimo.congelado) {", "if (isFinite(medido) && ultimo) {"],
  ['un posteo retroactivo pasa en silencio',
   "      if (vn !== null && vn !== nuevoNeto) retro.push(", "      if (false) retro.push("],
  ['congela tambien el dia en curso (foto de media tarde)',
   "    if (c.firme === false) continue;", "    if (false) continue;"],
  ['acepta un congelado posterior al ancla',
   "    if (esFecha(firme) && !(c.dia < firme)) continue;", "    if (false) continue;"],
  ['inventa un cierre para un dia anterior a lo congelado',
   "      if (prev === null) {\n        out.push({ dia: d.dia, cierre: null,", "      if (false) {\n        out.push({ dia: d.dia, cierre: null,"],
];

const orig = fs.readFileSync(SRC, 'utf8');
let vivas = [];
MUT.forEach(([desc, v, nu], i) => {
  if (orig.split(v).length - 1 !== 1) { vivas.push(desc + ' (no aplicada)'); console.log(`  ${i+1}. ${desc} — NO APLICADA`); return; }
  fs.writeFileSync(SRC, orig.replace(v, nu));
  const paso = corre();
  fs.writeFileSync(SRC, orig);
  console.log(`  ${i+1}. ${desc} — ${paso ? 'SOBREVIVE' : 'muerta'}`);
  if (paso) vivas.push(desc);
});
fs.writeFileSync(SRC, orig);
console.log(`\n${MUT.length - vivas.length} de ${MUT.length} mutaciones muertas.`);
if (vivas.length) { console.log('Sobreviven:'); vivas.forEach(v => console.log('  · ' + v)); process.exit(1); }
