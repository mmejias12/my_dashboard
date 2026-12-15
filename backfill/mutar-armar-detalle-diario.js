#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  backfill/mutar-armar-detalle-diario.js
 *
 *  Mete UN defecto por vez y exige que las pruebas lo maten. El fuente se
 *  restaura SIEMPRE en el finally: si esto se cae a la mitad, el archivo de
 *  verdad no puede quedar mutado.
 *
 *      node backfill/mutar-armar-detalle-diario.js
 * ------------------------------------------------------------------------- */

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const FUENTE = path.join(__dirname, 'armar-detalle-diario.js');
const PRUEBA = path.join(__dirname, 'test-armar-detalle-diario.js');

const MUTACIONES = [
  ['el reparto redondea cada dia por su cuenta y deja de sumar la semana',
   "  const base = exacto.map(x => Math.floor(x));", "  const base = exacto.map(x => Math.round(x));"],
  ['el reparto no entrega los pesos que sobran',
   "  for (let k = 0; k < resto; k++) base[orden[k].i]++;", "  for (let k = 0; k < 0; k++) base[orden[k].i]++;"],
  ['el desempate del reparto se da vuelta y deja de ser estable',
   "    .sort((a, b) => b.frac - a.frac || a.i - b.i);", "    .sort((a, b) => b.frac - a.frac || b.i - a.i);"],
  ['el reparto pierde el signo de un total negativo',
   "  return base.map(v => v * signo);", "  return base;"],
  ['el reparto divide por cero cuando no hay peso',
   "  if (!suma) return pesos.map(() => 0);", "  if (false) return pesos.map(() => 0);"],

  ['la fila se abre aunque la cantidad no cuadre',
   "  if (r.total !== q) {", "  if (false) {"],
  ['el cuadre se compara en un solo sentido',
   "  if (r.total !== q) {", "  if (r.total > q) {"],
  ['el dia unico no se lleva el monto de la semana',
   "                      netoCLP: Math.round(entero(fila.netoCLP)),",
   "                      netoCLP: 0,"],
  ['se suma cualquier concepto y no el de la regla',
   "    if (mov.conceptoDe(g.operacion) !== regla.concepto) continue;", "    if (false) continue;"],
  ['el borde de abajo del periodo deja de ser inclusivo',
   "    if (!d || d < desde || d > hasta) continue;", "    if (!d || d <= desde || d > hasta) continue;"],
  ['el borde de arriba del periodo deja de ser inclusivo',
   "    if (!d || d < desde || d > hasta) continue;", "    if (!d || d < desde || d >= hasta) continue;"],
  ['se agrupa por una fecha fija en vez de la que descubrio la regla',
   "    const d = fecha10(g[regla.campoFecha]);", "    const d = fecha10(g.fechaConfirmacion);"],
  ['se suma una cantidad fija en vez de la que descubrio la regla',
   "    const q = entero(g[regla.campoCant]);", "    const q = entero(g.cantidadPendiente);"],
  ['los dias salen desordenados',
   "  return { dias: Object.values(porDia).sort((a, b) => a.fecha.localeCompare(b.fecha)), total, docs };",
   "  return { dias: Object.values(porDia).sort((a, b) => b.fecha.localeCompare(a.fecha)), total, docs };"],
  ['no se cuentan los documentos de cada dia',
   "    a.docs++;", "    a.docs = 1;"],

  ['la llave de negocio se olvida del concepto',
   "const LLAVE = f => [fecha10(f.periodoDesde), String(f.cardCode || ''), String(f.itemCode || '')].join('|');",
   "const LLAVE = f => [fecha10(f.periodoDesde), String(f.cardCode || '')].join('|');"],
  ['dos ordenes de venta de la misma llave se abren igual',
   "    if (filas.length > 1) {", "    if (false) {"],
  ['la plata de las que no se abren no se cuenta en el total',
   "    est.clpTotal += clp;", "    est.clpTotal += 0;"],

  ['el control de cordura no mira nada',
   "  const malas = [];\n  for (const fila of payload.filas) {", "  const malas = [];\n  for (const fila of []) {"],
  ['el control de cordura ignora la cantidad',
   "    if (cant !== entero(orig.cantidad))", "    if (false)"],
  ['el control de cordura ignora los pesos',
   "    if (clp !== esperado) malas.push({ k: fila.k, motivo: 'CLP ' + clp + ' contra ' + esperado });",
   "    if (false) malas.push({ k: fila.k, motivo: 'CLP ' + clp + ' contra ' + esperado });"],

  ['la guardia solo mira la igualdad exacta y deja pasar un subprefijo',
   "    if (sal.startsWith(p + '/')) return p + '/';", "    if (false) return p + '/';"],
  ['la guardia no protege la cartola del portal',
   "  const prohibidos = [limpio(entrada), 'cartola'];", "  const prohibidos = [limpio(entrada)];"],
  ['la guardia no protege la entrada',
   "  const prohibidos = [limpio(entrada), 'cartola'];", "  const prohibidos = ['cartola'];"],
  ['el prefijo de salida se queda sin barra',
   "  const v = String(process.env.OS_CARTOLA_DIAS_PREFIJO || 'cartola-dias/');\n  return v.endsWith('/') ? v : v + '/';",
   "  const v = String(process.env.OS_CARTOLA_DIAS_PREFIJO || 'cartola-dias/');\n  return v;"]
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
    try {
      execFileSync(process.execPath, [PRUEBA],
        { stdio: 'pipe', env: Object.assign({}, process.env, { TZ: 'America/Santiago' }) });
    } catch (e) { murio = true; }
    if (murio) { muertas++; console.log((i + 1) + '. muerta   · ' + titulo); }
    else       { vivas++;   console.log((i + 1) + '. VIVA     · ' + titulo); }
  });
} finally {
  fs.writeFileSync(FUENTE, original);
}

console.log('\n' + muertas + ' de ' + MUTACIONES.length + ' mutaciones muertas, ' + vivas + ' vivas');
process.exit(vivas ? 1 : 0);
