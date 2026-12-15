#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/mutar-armar-indicadores-web.js
 *      node scripts/mutar-armar-indicadores-web.js
 * ------------------------------------------------------------------------- */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FUENTE = path.join(__dirname, 'armar-indicadores-web.js');
const PRUEBA = path.join(__dirname, 'test-armar-indicadores-web.js');

const MUTACIONES = [
  /* ── la anonimizacion, que es para lo que existe el archivo ── */
  ['el chofer viaja a la web',
   "      transportista: r.razonSocial || '',",
   "      transportista: r.razonSocial || '', chofer: r.chofer || '',"],
  ['las ausencias viajan fila por fila con nombre y RUT',
   "    meses.push({\n      mes: b.mes,",
   "    meses.push({\n      filas,\n      mes: b.mes,"],
  ['la dotacion publica la lista de empleados',
   "    vigentes: emps.length,", "    vigentes: emps.length, empleados: emps,"],
  ['el filtro no mira dentro de los arreglos',
   "    if (Array.isArray(v)) { for (const x of v) hurgar(x); return; }",
   "    if (Array.isArray(v)) return;"],
  ['el filtro solo mira el primer nivel',
   "      if (lista.indexOf(k) >= 0 && malos.indexOf(k) < 0) malos.push(k);\n      hurgar(v[k]);",
   "      if (lista.indexOf(k) >= 0 && malos.indexOf(k) < 0) malos.push(k);"],
  ['el filtro se cuelga con una referencia circular',
   "    if (visto.has(v)) return;\n    visto.add(v);", "    if (false) return;"],
  ['el filtro avisa pero publica igual',
   "    console.error('Arregla la funcion que los dejo pasar; no se publica nada.');\n    process.exit(3);",
   "    console.error('Arregla la funcion que los dejo pasar.');"],
  ['el filtro ni siquiera se consulta',
   "  const malos = camposProhibidos(out);", "  const malos = [];"],

  /* ── la flota ── */
  ['la flota incluye las patentes de terceros',
   "    .filter(r => r && r.capacidad);", "    .filter(r => r);"],

  /* ── el agregado de RRHH ── */
  ['la dotacion del mes cuenta a todos los vigentes',
   "      dotacion: emps.filter(e => String((e && e.fechaContratacion) || '9999') <= fin).length,",
   "      dotacion: emps.length,"],
  ['la dotacion del mes usa el primer dia en vez del ultimo',
   "    const fin = ultimoDia(b.mes);", "    const fin = b.mes + '-01';"],
  ['las altas del mes comparan la fecha entera',
   "      altas: emps.filter(e => String((e && e.fechaContratacion) || '').slice(0, 7) === b.mes).length,",
   "      altas: emps.filter(e => String((e && e.fechaContratacion) || '') === b.mes).length,"],
  ['un tipo sin casos ese mes queda ausente en vez de en cero',
   "    for (const t of tipos) porTipo[t] = 0;", "    ;"],
  ['los tipos no se ordenan',
   "  tipos.sort();", "  ;"],
  ['los dias de ausencia no se suman',
   "      dias += num(f && f.dias);", "      dias = num(f && f.dias);"],
  ['el area sin nombre queda en blanco y se pierde',
   "    const k = (e && (e.area1 || e.departmentName)) || '(sin área)';",
   "    const k = (e && e.area1) || '';"],

  /* ── la clasificacion del ICC, que es el defecto que se corrigio ── */
  ['el pallet terminado vuelve a contarse como componente',
   "  if (c.startsWith('11111111110')) return 'pallet';", "  ;"],
  ['el semielaborado deja de ser componente',
   "  if (c === '11111111110-1' || c === '11111111110-2') return 'componente';", "  ;"],
  ['la mano de obra se cuenta como componente',
   "  if (c.startsWith('MOD-FAB')) return 'fabricacion';\n  if (c.startsWith('MOD-REP')) return 'reparacion';", "  ;"],
  ['la reparacion interna se mezcla con la mano de obra',
   "  if (c.startsWith('REP-PAL')) return 'reparacion interna';", "  if (c.startsWith('REP-PAL')) return 'reparacion';"],
  ['los servicios se cuentan como componente',
   "  if (c.startsWith('SERV') || c.startsWith('TRANSP')) return 'servicio';", "  ;"],
  ['la madera en M3 se suma con la madera en piezas',
   "      if (esM3(desc) && (par[1] === 'Tablas' || par[1] === 'Tacos y varas')) return par[1] + ' (en M3)';",
   "      ;"],
  ['la separacion en M3 se aplica a cualquier familia',
   "      if (esM3(desc) && (par[1] === 'Tablas' || par[1] === 'Tacos y varas')) return par[1] + ' (en M3)';",
   "      if (esM3(desc)) return par[1] + ' (en M3)';"],
  ['esM3 acepta cualquier palabra que empiece con M3',
   "  return d.indexOf('(M3)') >= 0 || /\\bM3\\b/.test(d);", "  return d.indexOf('M3') >= 0;"],
  ['la clase no viaja en el dato',
   "      clase: claseItem(r.item), familia: familiaDe(r.item, r.descripcion),", "      "],

  /* ── fechas y numeros ── */
  ['el ultimo dia del mes se escribe fijo en 30',
   "  return mes + '-' + String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0');",
   "  return mes + '-30';"],
  ['el ultimo dia se calcula un mes corrido',
   "new Date(Date.UTC(a, m, 0)).getUTCDate()", "new Date(Date.UTC(a, m + 1, 0)).getUTCDate()"],
  ['num deja pasar NaN',
   "const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);", "const num = v => Number(v);"]
];

const original = fs.readFileSync(FUENTE, 'utf8');
let muertas = 0, vivas = 0, rancias = 0;

try {
  MUTACIONES.forEach(([titulo, de, a], i) => {
    if (original.indexOf(de) < 0) {
      console.log((i + 1) + '. NO APLICA (el fuente cambio): ' + titulo);
      rancias++;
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

console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones muertas, ' + vivas + ' vivas' +
            (rancias ? ', ' + rancias + ' RANCIAS (no se aplicaron)' : ''));
process.exit(vivas || rancias ? 1 : 0);
