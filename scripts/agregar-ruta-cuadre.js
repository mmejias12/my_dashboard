// Agrega la ruta de /api/cuadre-rojos a staticwebapp.config.json.
// Es idempotente y falla si la ruta ya existe con otros roles, para no
// ampliar permisos sin que se note.
'use strict';
const fs = require('fs');
const [ent, sal] = process.argv.slice(2);
if (!ent || !sal) { console.error('uso: node agregar-ruta-cuadre.js <entrada> <salida>'); process.exit(2); }

const RUTA = {
  route: '/api/cuadre-rojos',
  allowedRoles: ['admin', 'logistica', 'jefatura', 'comercial'],
  methods: ['GET', 'OPTIONS']
};

const txt = fs.readFileSync(ent, 'utf8');
const cfg = JSON.parse(txt);
const antes = cfg.routes.length;
const ya = cfg.routes.filter(r => r.route === RUTA.route);
if (ya.length > 1) { console.log('  FALLA la ruta está duplicada en el archivo'); process.exit(1); }
if (ya.length === 1) {
  const igual = JSON.stringify(ya[0].allowedRoles) === JSON.stringify(RUTA.allowedRoles);
  if (!igual) {
    console.log('  FALLA la ruta ya existe con otros roles: ' + JSON.stringify(ya[0].allowedRoles));
    console.log('        no se toca: ampliar permisos tiene que ser una decisión, no un efecto.');
    process.exit(1);
  }
  console.log('  ok    la ruta ya estaba, con los mismos roles'); 
} else {
  /*  Va junto a las otras rutas de lectura de operaciones, no al final: el
   *  orden importa en SWA y /api/* generico podria taparla. */
  const i = cfg.routes.findIndex(r => r.route === '/api/hist-clientes');
  if (i < 0) { console.log('  FALLA no se encontró /api/hist-clientes, que es el vecino esperado'); process.exit(1); }
  cfg.routes.splice(i + 1, 0, RUTA);
  console.log('  ok    ruta agregada después de /api/hist-clientes');
}

/*  GUARDA: no se perdió ni se duplicó ninguna otra ruta. */
const esperado = antes + (ya.length ? 0 : 1);
if (cfg.routes.length !== esperado) { console.log('  FALLA quedaron ' + cfg.routes.length + ' rutas, se esperaban ' + esperado); process.exit(1); }
const vistas = {};
let dup = 0;
cfg.routes.forEach(r => { const k = r.route + '|' + (r.methods || []).join(','); if (vistas[k]) dup++; vistas[k] = 1; });
if (dup) { console.log('  FALLA hay ' + dup + ' rutas duplicadas'); process.exit(1); }

fs.writeFileSync(sal, JSON.stringify(cfg, null, 2) + '\n');
console.log('  ok    ' + cfg.routes.length + ' rutas, 0 duplicadas\n');
