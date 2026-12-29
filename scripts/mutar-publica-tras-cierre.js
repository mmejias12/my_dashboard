/*  Arnes de mutaciones de test-publica-tras-cierre.js.
 *  Cada mutacion es un error de verdad —de los que ya se cometieron— y TIENE
 *  QUE MORIR. Una que sobrevive es un hueco en la prueba.
 *  Correr: node scripts/mutar-publica-tras-cierre.js [raiz]
 */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const raiz = process.argv[2] || '.';
const CIERRE = path.join(raiz, '.github/workflows/stock-flujos-pallets.yml');
const DEPLOY = path.join(raiz, '.github/workflows/azure-static-web-apps-black-river-0b5a28810.yml');
const TEST   = path.join(raiz, 'scripts/test-publica-tras-cierre.js');

const corre = () => { try { cp.execSync(`node ${JSON.stringify(TEST)} ${JSON.stringify(raiz)}`, {stdio:'pipe'}); return true; } catch(e){ return false; } };

console.log('CORRIDA BASE: ¿pasa el test con los workflows intactos?');
if (!corre()) { console.log('  NO. El arnes no mide nada si el test ya esta caido. Abortando.'); process.exit(2); }
console.log('  SI.\n');

/* [archivo, descripcion, viejo, nuevo] */
const MUT = [
  [DEPLOY, 'el deploy pierde workflow_dispatch (vuelve el defecto original)',
   'workflow_dispatch:\r\n\r\n  push:', 'push:'],
  [DEPLOY, 'se agrega el disparador pero el if del job lo deja afuera',
   "github.event_name == 'push' || github.event_name == 'workflow_dispatch' ||",
   "github.event_name == 'push' ||"],
  [CIERRE, 'al cierre le falta actions: write (la llamada daria 403)',
   '  actions:  write', '  #actions:  write'],
  [CIERRE, 'el cierre deja de disparar el deploy',
   'gh workflow run azure-static-web-apps-black-river-0b5a28810.yml --ref main',
   'echo "(aqui iba el deploy)"'],
  [CIERRE, 'el cierre apunta al workflow de Azure equivocado',
   'azure-static-web-apps-black-river-0b5a28810.yml',
   'azure-static-web-apps-ashy-island-0089d900f.yml'],
  [CIERRE, 'el paso 6 publica siempre, haya o no datos nuevos',
   "        if: steps.commit.outputs.huboCommit == 'si'\n", ''],
  [CIERRE, 'el paso 5 pierde su id: la condicion del 6 nunca seria cierta',
   '        id: commit\n', ''],
  [CIERRE, 'nadie escribe la senal: el paso 6 no correria jamas',
   '            echo "huboCommit=si" >> "$GITHUB_OUTPUT"\n', ''],
  [DEPLOY, 'workflow_dispatch queda COMENTADO en el deploy',
   '  workflow_dispatch:', '  #workflow_dispatch:'],
  [CIERRE, 'el disparo del deploy queda COMENTADO',
   '          gh workflow run', '          #gh workflow run'],
  [CIERRE, 'la senal se marca ANTES de saber si hubo commit',
   '            git push\n            echo "huboCommit=si" >> "$GITHUB_OUTPUT"\n          fi',
   '          fi\n          echo "huboCommit=si" >> "$GITHUB_OUTPUT"'],
];

const orig = new Map([[CIERRE, fs.readFileSync(CIERRE,'utf8')], [DEPLOY, fs.readFileSync(DEPLOY,'utf8')]]);
let vivas = [];
MUT.forEach(([arch, desc, v, nu], i) => {
  const s = orig.get(arch);
  if (s.split(v).length - 1 !== 1) { vivas.push(desc + ' (no aplicada)'); console.log(`  ${i+1}. ${desc} — NO APLICADA`); return; }
  fs.writeFileSync(arch, s.replace(v, nu));
  const paso = corre();
  fs.writeFileSync(arch, s);
  console.log(`  ${i+1}. ${desc} — ${paso ? 'SOBREVIVE' : 'muerta'}`);
  if (paso) vivas.push(desc);
});
orig.forEach((s, f) => fs.writeFileSync(f, s));
console.log(`\n${MUT.length - vivas.length} de ${MUT.length} mutaciones muertas.`);
if (vivas.length) { console.log('Sobreviven:'); vivas.forEach(v => console.log('  · ' + v)); process.exit(1); }
