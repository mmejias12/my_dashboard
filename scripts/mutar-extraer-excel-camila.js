#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/mutar-extraer-excel-camila.js
 *  Un defecto por vez; las pruebas tienen que matarlo. El fuente se restaura
 *  SIEMPRE en el finally.
 *      node scripts/mutar-extraer-excel-camila.js
 * ------------------------------------------------------------------------- */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FUENTE = path.join(__dirname, 'extraer-excel-camila.js');
const PRUEBA = path.join(__dirname, 'test-extraer-excel-camila.js');

const MUTACIONES = [
  ['el ultimo dia del mes se escribe fijo en 30',
   "  return mes + '-' + String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0');",
   "  return mes + '-30';"],
  ['el ultimo dia se calcula un mes corrido',
   "new Date(Date.UTC(a, m, 0)).getUTCDate()", "new Date(Date.UTC(a, m + 1, 0)).getUTCDate()"],
  ['mesesEntre pierde el ultimo mes',
   "  while ((a < fa || (a === fa && m <= fm)) && tope++ < 400) {",
   "  while ((a < fa || (a === fa && m < fm)) && tope++ < 400) {"],
  ['mesesEntre no cierra el anio',
   "    m++; if (m > 12) { m = 1; a++; }", "    m++; if (m > 12) { m = 1; }"],
  ['fecha10 acepta lo que no es ISO',
   "  return /^\\d{4}-\\d{2}-\\d{2}/.test(s) ? s.slice(0, 10) : '';", "  return s.slice(0, 10);"],
  ['"no existe" vuelve a mirarse por el texto del mensaje',
   "  const nom = e.code || (e.details && e.details.errorCode);\n  return nom === 'BlobNotFound' || nom === 'ContainerNotFound';",
   "  return /does not exist|NotFound/.test(e.message || '') || e.code === 'BlobNotFound';"],
  ['unas credenciales malas se leen como archivo ausente',
   "  return nom === 'BlobNotFound' || nom === 'ContainerNotFound';",
   "  return nom === 'BlobNotFound' || nom === 'ContainerNotFound' || nom === 'AuthenticationFailed';"],
  ['el volcado de campos cuenta filas en vez de apariciones',
   "    for (const k of Object.keys(f)) cuenta[k] = (cuenta[k] || 0) + 1;",
   "    for (const k of Object.keys(f)) cuenta[k] = muestra.length;"],
  ['el volcado de campos revienta con una fila nula',
   "    if (!f || typeof f !== 'object') continue;", "    if (false) continue;"],
  ['el volcado de campos deja de ordenar por frecuencia',
   "    .sort((a, b) => b[1] - a[1])\n    .map(([campo, n]) => ({ campo, en: n, de: muestra.length }));",
   "    .map(([campo, n]) => ({ campo, en: n, de: muestra.length }));"],
  ['los valores vacios se esconden en vez de contarse',
   "    const k = (v === null || v === undefined || v === '') ? '(vacio)' : String(v);",
   "    if (v === null || v === undefined || v === '') continue;\n    const k = String(v);"],
  ['los valores dejan de ordenarse por frecuencia',
   "  return Object.entries(cuenta).sort((a, b) => b[1] - a[1]).slice(0, tope || 40)",
   "  return Object.entries(cuenta).slice(0, tope || 40)"],
  ['num deja pasar NaN',
   "const num    = v => (Number.isFinite(Number(v)) ? Number(v) : 0);",
   "const num    = v => Number(v);"],
  /* ── el defecto de verdad: pedir el nombre crudo de Talana ── */
  ['el tipo de ausencia se vuelve a pedir por el nombre crudo de Talana',
   "  const cand = ['permissionTypeName', 'tipoAusencia', 'tipo', 'permissionType',",
   "  const cand = ['tipoAusencia', 'permissionTypeName', 'tipo', 'permissionType',"],
  ['un campo presente pero vacio se da por encontrado',
   "  for (const c of cand) if (filas.some(f => f && f[c] != null && f[c] !== '')) return c;\n  return null;\n}\n\n/* ------------------------------------------------------ CARGA DE CAMIONES -- */",
   "  for (const c of cand) if (filas.some(f => f && c in f)) return c;\n  return null;\n}\n\n/* ------------------------------------------------------ CARGA DE CAMIONES -- */"],
  ['primerCampo recorre los campos del objeto y no la lista de candidatos',
   "function primerCampo(filas, cand) {\n  for (const c of cand) if (filas.some(f => f && f[c] != null && f[c] !== '')) return c;",
   "function primerCampo(filas, cand) {\n  for (const f of filas) for (const c of Object.keys(f || {})) if (cand.indexOf(c) >= 0) return c;"],
  ['una cantidad en 0 descarta el campo',
   "function primerCampo(filas, cand) {\n  for (const c of cand) if (filas.some(f => f && f[c] != null && f[c] !== '')) return c;",
   "function primerCampo(filas, cand) {\n  for (const c of cand) if (filas.some(f => f && f[c])) return c;"],
  ['cualquier arreglo sirve como lineas, aunque no sea de objetos',
   "    if (Array.isArray(b[k]) && b[k].length && typeof b[k][0] === 'object') {",
   "    if (Array.isArray(b[k])) {"],
  /*  Sacar `b[k].length` de esa guarda NO cambia nada: en un arreglo vacio
   *  `typeof b[k][0]` es 'undefined', asi que la tercera condicion ya lo
   *  rechaza. Mutante equivalente: se saca de la lista en vez de dejarlo
   *  contado como vivo. */
  /* ── la flota ── */
  ['la flota se arma con todas las patentes, con capacidad o sin ella',
   "    if (!r || !r.capacidad) continue;", "    if (!r) continue;"],
  ['la flota se queda con el ultimo mes en vez de sumar los meses',
   "    f.pallets += r.pallets || 0;", "    f.pallets = r.pallets || 0;"],
  ['la flota suma mal las operaciones',
   "    f.operaciones += r.operaciones || 0;", "    f.operaciones = r.operaciones || 0;"],
  ['la flota no cuenta los meses en que viajo',
   "    f.meses++;", "    f.meses = 1;"],
  ['la flota se ordena al reves',
   "  return Object.values(flota).sort((x, y) => y.pallets - x.pallets ||",
   "  return Object.values(flota).sort((x, y) => x.pallets - y.pallets ||"],
  ['el empate de la flota queda sin desempate estable',
   "  return Object.values(flota).sort((x, y) => y.pallets - x.pallets ||\n                                             (x.patente < y.patente ? -1 : 1));",
   "  return Object.values(flota).sort((x, y) => y.pallets - x.pallets);"],
  ['una capacidad en 0 entra a la flota',
   "    if (!r || !r.capacidad) continue;", "    if (!r || r.capacidad == null) continue;"],
  ['--icc a secas se concatena como si fuera un prefijo',
   "  const p = typeof pedido === 'string' && pedido ? pedido : (hallado || '');",
   "  const p = pedido || hallado || '';"],
  ['el prefijo se usa sin normalizar la barra final',
   "  return /\\/$/.test(p) ? p : p + '/';", "  return p;"],
  ['un --icc vacio tapa el prefijo encontrado',
   "  const p = typeof pedido === 'string' && pedido ? pedido : (hallado || '');",
   "  const p = typeof pedido === 'string' ? pedido : (hallado || '');"]
];

const original = fs.readFileSync(FUENTE, 'utf8');
let muertas = 0, vivas = 0;

try {
  MUTACIONES.forEach(([titulo, de, a], i) => {
    if (original.indexOf(de) < 0) {
      console.log((i + 1) + '. NO APLICA (el fuente cambio): ' + titulo);
      vivas++;
      return;
    }
    fs.writeFileSync(FUENTE, original.replace(de, a));
    let murio = false;
    try { execFileSync(process.execPath, [PRUEBA], { stdio: 'pipe' }); }
    catch (e) { murio = true; }
    if (murio) { muertas++; console.log((i + 1) + '. muerta   · ' + titulo); }
    else       { vivas++;   console.log((i + 1) + '. VIVA     · ' + titulo); }
  });
} finally {
  fs.writeFileSync(FUENTE, original);
}

console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones muertas, ' + vivas + ' vivas');
process.exit(vivas ? 1 : 0);
