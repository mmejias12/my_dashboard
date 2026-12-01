const { execSync } = require('child_process');
const fs = require('fs');
const R = __dirname + '/m3link_dashboard_dark.html';
const O = fs.readFileSync(R, 'utf8');
const MUT = [
  ['vuelve la precarga automática',
   "  logUso('(ingreso a la app)', '');  // marca sesión/usuario activo",
   "  logUso('(ingreso a la app)', '');  loadData();"],
  ['el estado inicial vuelve a mentir que está cargando',
   'Elige el período arriba y consulta. Viene puesto el día de hoy.', 'Cargando el día de hoy…'],
  ['el contador vuelve a decir que carga',
   '<span class="table-count" id="tcnt">Sin consultar</span>',
   '<span class="table-count" id="tcnt">Cargando el día de hoy…</span>'],
  ['sin botón para consultar',
   '<button class="btn" onclick="loadData(true)">Consultar el período</button>', ''],
  ['el candado del ?abrir= se cae', '.filter(visible);', ';']
];
let vivas = 0;
for (const [n, de, a] of MUT) {
  if (!O.includes(de)) { console.log('  ??     ' + n + ' — ancla perdida'); vivas++; continue; }
  fs.writeFileSync(R, O.replace(de, a));
  let murio = false;
  try { execSync('node ' + __dirname + '/probar-abrir.js', { stdio:'pipe' }); } catch (e) { murio = true; }
  console.log((murio ? '  muere  ' : '  VIVE   ') + n);
  if (!murio) vivas++;
}
fs.writeFileSync(R, O);
console.log('\n' + (MUT.length - vivas) + '/' + MUT.length + ' mutaciones muertas');
