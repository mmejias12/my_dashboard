#!/usr/bin/env node
// ============================================================================
//  scripts/test-hist-clientes-endpoint.js
//
//  Pruebas de api/hist-clientes/index.js, con arnés de mutaciones.
//  El almacenamiento va falso: lo que se prueba es el contrato del endpoint
//  —permiso, validación del rango, tope de días, qué se devuelve y, sobre
//  todo, que un día SIN blob salga nombrado en `faltantes` y no como cero.
//  Un hueco de la ingesta que se ve como "ese mes se movió menos" es la peor
//  forma de equivocarse en un informe que alguien va a usar para decidir.
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'api', 'hist-clientes', 'index.js');
// La lista de conceptos se lee del modulo y no se escribe a mano: agregar uno
// no tiene que obligar a venir a corregir un numero en esta prueba.
const HIST = require(path.join(__dirname, '..', 'api', 'shared', 'hist-clientes.js'));
const FUENTE = fs.readFileSync(RUTA, 'utf8');
const RCACHE = path.join(__dirname, '..', 'api', 'shared', 'cache-dia.js');

// Los días que "existen" en el almacenamiento falso: fecha -> blob.
let DIAS = {};
let REVIENTA = false;

function cacheFalso() {
  const rangoDias = (desde, hasta) => {
    const out = [];
    let d = new Date(desde + 'T00:00:00Z');
    const fin = new Date(hasta + 'T00:00:00Z');
    while (d <= fin) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
    return out;
  };
  return {
    rangoDias: rangoDias,
    getContainer: () => ({ falso: true }),
    leerDia: async (c, f) => {
      if (REVIENTA) throw new Error('AuthorizationFailure');
      return DIAS[f] || null;
    }
  };
}

function compilar(fuente) {
  const m = new Module(RUTA, null);
  m.filename = RUTA;
  m.paths = Module._nodeModulePaths(path.dirname(RUTA));
  const propio = Module.prototype.require.bind(m);
  m.require = function (p) {
    if (/cache-dia\.js$/.test(p)) return cacheFalso();
    return propio(p);
  };
  m._compile(fuente, RUTA);
  return m.exports;
}

let ok = 0, fallos = [];
const pruebas = [];
function pruebaAsync(n, fn) { pruebas.push([n, fn]); }
function igual(a, b, m) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((m || '') + ' esperaba ' + y + ' y vino ' + x);
}
function cierto(v, m) { if (!v) throw new Error(m || 'esperaba verdadero'); }

const principal = (roles) => Buffer.from(JSON.stringify({
  userDetails: 'ana@redtecsa.com', userRoles: roles || ['logistica'] })).toString('base64');
const ctx = () => { const c = { log: function () {} }; c.log.error = function () {}; return c; };

async function pedir(S, query, roles) {
  const context = ctx();
  await S(context, { method: 'GET', query: query || {},
                     headers: { 'x-ms-client-principal': principal(roles) } });
  return context.res;
}

const dia = (fecha, tr, em) => ({ fecha: fecha, detalle: {
  transferencias: { clienteOrigen: tr || {}, clienteDestino: { 'CD WM LO AGUIRRE': 500 } },
  emisiones: { clienteOrigen: { 'REDTEC PLANTA SANTIAGO': 900 }, clienteDestino: em || {} } } });

function sembrar() {
  DIAS = {
    '2024-03-01': dia('2024-03-01', { 'PERNORD RICARD CHILE': 10, 'TAK S A': 4 }, { 'TAK S A': 60 }),
    '2024-03-02': dia('2024-03-02', { 'PERNORD RICARD CHILE S A': 7 }, {}),
    // el 03 NO existe a propósito
    '2024-03-04': dia('2024-03-04', { 'TAK S A': 1 }, {})
  };
}

function correr(S) {
  ok = 0; fallos = []; pruebas.length = 0;
  process.env.OS_STORAGE_CONN = 'FALSA';

  pruebaAsync('E01 devuelve el movimiento por cliente del rango', async function () {
    sembrar();
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' });
    igual(r.status, 200);
    igual(r.body.almacenamiento, true);
    const t = r.body.conceptos.transferencias;
    igual(t.clientes.map(c => [c.cliente, c.total]),
          [['PERNORD RICARD CHILE', 17], ['TAK S A', 5]]);
    igual(r.body.meses, ['2024-03']);
  });

  pruebaAsync('E02 un día SIN blob sale nombrado, no como cero', async function () {
    sembrar();
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' });
    igual(r.body.faltantes, ['2024-03-03'], 'el día que no está:');
    igual([r.body.diasTotal, r.body.diasLeidos], [4, 3]);
  });

  pruebaAsync('E03 declara qué lado contó en cada concepto', async function () {
    sembrar();
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' });
    igual(r.body.lado.emisiones, 'clienteDestino', 'emisiones por destino:');
    igual(r.body.lado.transferencias, 'clienteOrigen');
    // Y que de verdad lo haya usado: con origen saldría la planta de REDTEC.
    igual(r.body.conceptos.emisiones.clientes.map(c => c.cliente), ['TAK S A']);
  });

  pruebaAsync('E04 se puede acotar el concepto', async function () {
    sembrar();
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04',
                               conceptos: 'transferencias' });
    igual(Object.keys(r.body.conceptos), ['transferencias']);
    const b = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04', conceptos: 'basura' });
    // Sin conceptos válidos van TODOS los que el módulo conoce. Son cuatro
    // desde que entró devoluciones (18-dic-2026); se lee de la lista y no de
    // un número a mano, para que agregar uno no obligue a tocar la prueba.
    igual(Object.keys(b.body.conceptos).length, HIST.CONCEPTOS.length,
          'un concepto inventado se ignora y van todos:');
  });

  pruebaAsync('E05 el rango se valida y se acota', async function () {
    sembrar();
    igual((await pedir(S, {})).status, 400, 'sin fechas');
    igual((await pedir(S, { desde: '2024-03-01' })).status, 400, 'a medias');
    igual((await pedir(S, { desde: 'ayer', hasta: '2024-03-04' })).status, 400, 'mal escrita');
    igual((await pedir(S, { desde: '2024-03-04', hasta: '2024-03-01' })).status, 400, 'al revés');
    // Tres años SÍ entran: es justo el rango que pidió JC.
    const tres = await pedir(S, { desde: '2024-01-01', hasta: '2026-12-13' });
    igual(tres.status, 200, 'el histórico completo entra en una llamada');
    const largo = await pedir(S, { desde: '2010-01-01', hasta: '2026-12-31' });
    igual(largo.status, 400, 'pero diecisiete años no');
    cierto(/tramos/.test(largo.body.error), 'y dice qué hacer: ' + largo.body.error);
  });

  pruebaAsync('E06 el permiso se respeta', async function () {
    sembrar();
    igual((await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' }, ['conteos'])).status, 403);
    igual((await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' }, ['comercial'])).status, 200,
          'comercial sí puede: es quien mira el histórico por cliente');
  });

  pruebaAsync('E07 sin almacenamiento lo dice, no inventa ceros', async function () {
    sembrar();
    const antes = process.env.OS_STORAGE_CONN;
    delete process.env.OS_STORAGE_CONN;
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' });
    process.env.OS_STORAGE_CONN = antes;
    igual([r.status, r.body.almacenamiento], [200, false]);
    cierto(/almacenamiento/.test(r.body.aviso), r.body.aviso);
    igual(r.body.conceptos, {});
  });

  pruebaAsync('E08 una caída al leer NO se disfraza de informe vacío', async function () {
    sembrar();
    REVIENTA = true;
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' });
    REVIENTA = false;
    // Las lecturas se atrapan una a una, así que el rango sale sin días: lo
    // que NO puede pasar es que eso se vea como "no hubo movimiento".
    igual(r.body.diasLeidos, 0);
    igual(r.body.faltantes.length, 4, 'los cuatro días salen como faltantes');
  });

  pruebaAsync('E08b el informe cruza los LOTES, no se pisa', async function () {
    // Los días se leen de a 24 y cada lote se agrega al tiro. Con menos de 24
    // días esto no se prueba: hace falta que el mismo cliente aparezca en dos
    // lotes distintos para que se note si el segundo pisa al primero.
    DIAS = {};
    for (let i = 0; i < 40; i++) {
      const f = new Date(Date.UTC(2024, 2, 1) + i * 86400000).toISOString().slice(0, 10);
      DIAS[f] = dia(f, { 'TAK S A': 1 }, {});
    }
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-04-09' });
    igual(r.body.diasLeidos, 40);
    igual(r.body.conceptos.transferencias.clientes.map(c => [c.cliente, c.total]),
          [['TAK S A', 40]], 'los 40 días suman, no se quedan en el último lote:');
    igual(r.body.meses, ['2024-03', '2024-04'], 'y los meses de los dos lotes:');
  });

  pruebaAsync('E09 un rango sin un solo día no revienta', async function () {
    DIAS = {};
    const r = await pedir(S, { desde: '2024-03-01', hasta: '2024-03-04' });
    igual(r.status, 200);
    igual(r.body.conceptos.transferencias.clientes, []);
    igual(r.body.faltantes.length, 4);
  });

  return pruebas;
}

async function correrTodo(S) {
  const lista = correr(S);
  for (const [n, fn] of lista) {
    try { await fn(); ok++; }
    catch (e) { fallos.push(n + ' -> ' + (e && e.message ? e.message : String(e))); }
  }
  return { ok, fallos };
}

const MUTACIONES = [
  ['Z01 el tope de dias no existe',        /if \(fechas\.length > TOPE_DIAS\) \{/, 'if (false) {'],
  ['Z02 el rango al reves se acepta',      /if \(String\(p\.desde\) > String\(p\.hasta\)\) \{/, 'if (false) {'],
  ['Z03 el formato de fecha no se valida', /if \(!esFecha\(p\.desde\) \|\| !esFecha\(p\.hasta\)\) \{/, 'if (false) {'],
  ['Z04 cualquiera puede ver el historico', /if \(!q\.roles\.some\(r => ROLES\.indexOf\(r\) >= 0\)\) \{/, 'if (false) {'],
  ['Z05 comercial queda fuera',            /const ROLES = \['admin', 'logistica', 'jefatura', 'comercial'\];/, "const ROLES = ['admin', 'logistica', 'jefatura'];"],
  ['Z06 los dias faltantes no se informan', /faltantes: r\.faltantes,/, 'faltantes: [],'],
  ['Z07 un dia que no existe cuenta como dia leido', /r\.forEach\(function \(x\) \{ if \(x\.d\) dias\.push\(x\.d\); else faltantes\.push\(x\.f\); \}\);/, 'r.forEach(function (x) { if (x.d) dias.push(x.d); });'],
  ['Z13 los lotes se pisan en vez de fusionarse', /informe = hist\.fusionar\(informe, hist\.porClienteMes\(dias, opciones\)\);/, 'informe = hist.porClienteMes(dias, opciones);'],
  ['Z08 el lado no se declara',            /lado: hist\.LADO,/, 'lado: {},'],
  ['Z09 pedir un concepto no acota',       /recorrer\(container, fechas, \{ conceptos: pedidos \}\)/, 'recorrer(container, fechas, {})'],
  ['Z10 sin almacenamiento igual se lee',  /if \(!process\.env\.OS_STORAGE_CONN\) \{/, 'if (false) {'],
  ['Z11 un concepto inventado se acepta',  /\.filter\(function \(x\) \{ return hist\.CONCEPTOS\.indexOf\(x\) >= 0; \}\);/, '.filter(function (x) { return !!x; });'],
  ['Z12 los meses no se devuelven',        /meses: informe\.meses,/, 'meses: [],']
];

async function mutar() {
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(FUENTE)) { noAplican.push(nombre); continue; }
    let r;
    try { r = await correrTodo(compilar(FUENTE.replace(busca, pone))); }
    catch (e) { muertas++; continue; }
    if (r.fallos.length) muertas++; else vivas.push(nombre);
  }
  return { vivas, muertas, noAplican, total: MUTACIONES.length };
}

(async () => {
  const r = await correrTodo(compilar(FUENTE));
  console.log('\nPruebas: ' + r.ok + ' pasan, ' + r.fallos.length + ' fallan');
  r.fallos.forEach(f => console.log('  FALLA ' + f));

  if (!r.fallos.length || process.argv.indexOf('--mutaciones') >= 0) {
    const m = await mutar();
    console.log('\nMutaciones: ' + m.muertas + ' de ' + (m.total - m.noAplican.length) + ' mueren');
    m.vivas.forEach(v => console.log('  SOBREVIVE  ' + v));
    m.noAplican.forEach(v => console.log('  NO APLICA  ' + v));
    if (m.vivas.length) process.exit(1);
  }
  process.exit(r.fallos.length ? 1 : 0);
})();
