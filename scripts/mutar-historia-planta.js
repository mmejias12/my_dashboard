/*  Arnes de test-historia-planta.js: formas reales de desenchufar la historia.
 *  Correr: node scripts/mutar-historia-planta.js [raiz]
 */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const raiz = process.argv[2] || '.';
const SRC  = path.join(raiz, 'scripts/saldo-planta.js');
const TEST = path.join(raiz, 'scripts/test-historia-planta.js');
const corre = () => { try { cp.execSync(`node ${JSON.stringify(TEST)} ${JSON.stringify(raiz)}`, {stdio:'pipe'}); return true; } catch(e){ return false; } };

console.log('CORRIDA BASE: ¿pasa el test con el archivo intacto?');
if (!corre()) { console.log('  NO. Abortando.'); process.exit(2); }
console.log('  SI.\n');

const MUT = [
  ['vuelve a despejar hacia atras (el defecto que motivo todo)',
   "const r = P.serieConHistoria(mov, b.nivel, cong || [], fechaAncla);",
   "const r = { dias: P.cierreDelDia(mov, b.nivel), base:'x', contraste:null, retroactivos:[] };"],
  ['la historia ya no cae al archivo de salida: siempre arranca de cero',
   "const rutaHistoria = opcion('historia', salida || null);", "const rutaHistoria = opcion('historia', null);"],
  ['un archivo de historia ilegible revienta el cierre',
   "  try { txt = fs.readFileSync(ruta, 'utf8'); } catch (e) { return null; }",
   "  txt = fs.readFileSync(ruta, 'utf8');"],
  ['el descuadre del dia deja de publicarse',
   "    descuadre_del_dia: Array.isArray(x.contrastes) ? x.contrastes : [],", "    _sin_descuadre: [],"],
  ['los posteos retroactivos dejan de publicarse',
   "    posteos_retroactivos: Array.isArray(x.retroactivos) ? x.retroactivos : [],", "    _sin_retro: [],"],
  ['el archivo ya no declara de donde salio la serie',
   "    historia: x.historia || null,", "    _historia_oculta: null,"],
  ['sin historia el archivo no lo avisa',
   "aviso: 'sin historia congelada: la serie se despejo hacia atras' }", "aviso: null }"],
  ['la bodega ya no declara su base',
   "base: r.base, dias: marcarFirmes(r.dias, fechaAncla) });", "dias: marcarFirmes(r.dias, fechaAncla) });"],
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
