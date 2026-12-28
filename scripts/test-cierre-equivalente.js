#!/usr/bin/env node
// ¿El workflow de GitHub hace lo mismo que el cierre que corre en Windows?
//
// POR QUE EXISTE: el 28-12-2026 se descubrio que .github/workflows/
// stock-flujos-pallets.yml habia quedado en octubre mientras backfill/
// cierre-diario.ps1 seguia creciendo. Le faltaban TRES pasos (planta, cuadre y
// cockpit) y tres archivos en el commit. Nadie lo noto porque el workflow
// estaba dormido: un camino que no se usa no avisa que esta viejo. Si algun
// dia se enciende el schedule tal cual estaba, el cierre habria publicado un
// tablero sin planta, sin cuadre y sin cockpit, y se habria visto como un dato
// que "se borro solo".
//
// Este test no compara los archivos linea a linea —son dos lenguajes— sino lo
// unico que importa: que script de node corre cada uno, y que archivo commitea
// cada uno. Si el .ps1 gana un paso y el workflow no, esto se cae.
const fs = require('fs');
const path = require('path');

const raiz = process.argv[2] || '.';
const PS1  = path.join(raiz, 'backfill/cierre-diario.ps1');
const YML  = path.join(raiz, '.github/workflows/stock-flujos-pallets.yml');

let fallas = 0;
const mal = (m) => { console.error('  FALLA: ' + m); fallas++; };
const bien = (m) => console.log('  ok: ' + m);

for (const f of [PS1, YML]) {
  if (!fs.existsSync(f)) { console.error('No esta ' + f); process.exit(2); }
}
const ps1 = fs.readFileSync(PS1, 'utf8');
const yml = fs.readFileSync(YML, 'utf8');

// --- 1. los scripts de node que corre cada camino ---------------------------
const scriptsDe = (txt) => {
  const s = new Set();
  for (const m of txt.matchAll(/node\s+((?:backfill|scripts)\/[\w.-]+\.js)/g)) s.add(m[1]);
  return s;
};
const enPs1 = scriptsDe(ps1);
const enYml = scriptsDe(yml);

console.log('\n1) Los scripts que corre cada camino');
const faltan = [...enPs1].filter((x) => !enYml.has(x)).sort();
if (faltan.length) {
  mal('el workflow NO corre lo que el .ps1 si corre: ' + faltan.join(', '));
  console.error('         (si se enciende el schedule asi, esos datos dejan de actualizarse)');
} else bien(`los ${enPs1.size} scripts del .ps1 estan en el workflow`);

const sobran = [...enYml].filter((x) => !enPs1.has(x)).sort();
// la sonda del paso 0 es del workflow solamente, y es a proposito
const esperables = new Set(['backfill/sonda-oinm-bodega.js']);
const raros = sobran.filter((x) => !esperables.has(x));
if (raros.length) mal('el workflow corre algo que el .ps1 no: ' + raros.join(', '));
else bien('el workflow no corre nada de mas');

// --- 1b. LAS BANDERAS con que se llama a cada script -------------------------
//
// EL HUECO QUE ESTO TAPA, y costo caro: el 28-12-2026 el workflow corria
// saldo-pool.js SIN --meses. El valor por omision de ese script esta escrito a
// mano y llegaba hasta 2026-10, asi que la corrida publico stock-clientes.json
// y stock-retail.json con la serie cortada en octubre, cuadre/saldos.json
// quedo sin noviembre ni diciembre, y el calendario y Stock Sistema mostraron
// los saldos en raya. Este test estaba en VERDE: comparaba QUE script corre
// cada camino y QUE archivo commitea, no CON QUE ARGUMENTOS.
//
// Correr el mismo script con banderas distintas es correr otro programa.
console.log('\n1b) Las banderas con que se llama a cada script');
const banderasDe = (txt) => {
  const m = new Map();
  // el comando puede seguir en la linea siguiente con ` (ps1) o \\ (yaml)
  const limpio = txt.replace(/[`\\]\s*\n\s*/g, ' ');
  for (const x of limpio.matchAll(/node\s+((?:backfill|scripts)\/[\w.-]+\.js)([^\n]*)/g)) {
    const flags = new Set([...x[2].matchAll(/--([\w-]+)/g)].map(f => f[1]));
    const ya = m.get(x[1]);
    if (ya) flags.forEach(f => ya.add(f)); else m.set(x[1], flags);
  }
  return m;
};
const bPs1 = banderasDe(ps1), bYml = banderasDe(yml);
let difBanderas = 0;
for (const [script, flags] of bPs1) {
  const otras = bYml.get(script);
  if (!otras) continue;                     // ya lo reporta el punto 1
  const faltan = [...flags].filter(f => !otras.has(f)).sort();
  if (faltan.length) {
    mal(`${script}: el workflow NO le pasa ${faltan.map(f => '--' + f).join(', ')}`);
    console.error('         (el script usa su valor por omision, que puede estar viejo y no avisa)');
    difBanderas++;
  }
}
if (!difBanderas) bien('cada script recibe en el workflow al menos las banderas que recibe en el .ps1');

// --- 2. los archivos que commitea cada camino -------------------------------
console.log('\n2) Lo que commitea cada camino');
const salidasPs1 = new Set();
const bloquePs1 = ps1.slice(ps1.indexOf('$archivos = @('), ps1.indexOf('git add -- $archivos'));
for (const m of bloquePs1.matchAll(/['"]\$dir\/([\w.-]+)['"]|['"]([\w.-]+\.html)['"]/g)) {
  salidasPs1.add(m[1] ? 'data/' + m[1] : m[2]);
}
if (/\$hist/.test(bloquePs1)) salidasPs1.add('data/historico');

const bloqueYml = yml.slice(yml.indexOf('git add'), yml.indexOf('git diff --staged'));
const salidasYml = new Set();
for (const m of bloqueYml.matchAll(/((?:data\/)?[\w.-]+\.(?:json|html)|data\/historico)/g)) salidasYml.add(m[1]);

const sinCommit = [...salidasPs1].filter((x) => !salidasYml.has(x)).sort();
if (sinCommit.length) mal('el workflow no commitea: ' + sinCommit.join(', '));
else bien(`los ${salidasPs1.size} archivos del .ps1 se commitean en el workflow`);

// --- 3. un git add con una ruta que falta aborta TODO el add ----------------
console.log('\n3) El git add tolera que falte un archivo opcional');
if (/\[ -e "\$f" \] && git add/.test(yml) || /Test-Path/.test(bloquePs1)) {
  if (/for f in[\s\S]{0,400}?\[ -e "\$f" \] && git add/.test(yml)) bien('el workflow agrega solo lo que existe');
  else mal('el .ps1 filtra por existencia y el workflow no: si falta planta.json, el add aborta entero');
} else mal('ninguno de los dos filtra por existencia');

// --- 4. la poda del historico cuenta DIAS, no archivos ----------------------
console.log('\n4) La poda del historico');
if (/head -n -\d+\s*\|\s*xargs/.test(yml)) {
  mal('el workflow poda por CANTIDAD DE ARCHIVOS. Con una familia mas por dia, la');
  console.error('         ventana se acorta sola y nadie lo nota. Hay que contar dias.');
} else if (/cut -c1-10[\s\S]{0,80}head -n -/.test(yml)) bien('el workflow poda contando dias');
else mal('no encuentro la poda del historico en el workflow');

console.log('\n' + (fallas ? `${fallas} diferencia(s). Los dos caminos NO son equivalentes.`
                           : 'Los dos caminos hacen lo mismo.'));
process.exit(fallas ? 1 : 0);
