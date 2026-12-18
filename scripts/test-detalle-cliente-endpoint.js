#!/usr/bin/env node
// ============================================================================
//  scripts/test-detalle-cliente-endpoint.js
//
//  Pruebas de api/detalle-cliente/index.js, con arnés de mutaciones.
//  El cold store va falso. Lo que se prueba es el contrato: permiso, que no se
//  pueda pedir el detalle SIN decir de qué cliente, el tope de rango, que el
//  resumen sea el del período completo aunque la tabla se recorte, y sobre
//  todo que la FRESCURA viaje — el cold es una foto y un detalle que no dice
//  de cuándo es se termina reportando como si fuera el dato vivo.
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'api', 'detalle-cliente', 'index.js');
const FUENTE = fs.readFileSync(RUTA, 'utf8');

let DIAS = {};            // fecha -> { operaciones, guardado }
let HAY = true;

function coldFalso() {
  const rangoDias = (desde, hasta) => {
    const out = [];
    let d = new Date(desde + 'T00:00:00Z');
    const fin = new Date(hasta + 'T00:00:00Z');
    while (d <= fin) { out.push(d.toISOString().slice(0, 10)); d.setUTCDate(d.getUTCDate() + 1); }
    return out;
  };
  return {
    rangoDias: rangoDias,
    hayStorage: () => HAY,
    getContainer: () => ({ falso: true }),
    leerDia: async (c, f, opts) => {
      const d = DIAS[f];
      if (!d) return null;
      return (opts && opts.conMeta) ? d : d.operaciones;
    }
  };
}

function compilar(fuente) {
  const m = new Module(RUTA, null);
  m.filename = RUTA;
  m.paths = Module._nodeModulePaths(path.dirname(RUTA));
  const propio = Module.prototype.require.bind(m);
  m.require = function (p) {
    if (/cold-operaciones\.js$/.test(p)) return coldFalso();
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

const op = (extra) => Object.assign({
  nroPedido: 4150000, formHeaderiD: 700001, operacion: 'Transferencias',
  etapaOperacion: 'Transferencia Confirmada',
  clienteOrigenStr: 'EMPRESAS DEMARIA SA', clienteDestinoStr: 'CD WM LO AGUIRRE',
  cantidadSolicitada: 20, cantidadDespachada: 20, cantidadConfirmada: 20, cantidadPendiente: 0,
  fechaRequerida: '2026-12-02'
}, extra || {});

const DEM = { desde: '2026-12-01', hasta: '2026-12-03', grafias: 'EMPRESAS DEMARIA SA' };

function sembrar() {
  DIAS = {
    '2026-12-01': { guardado: '2026-10-05T03:00:00Z', operaciones: [
      op({ nroPedido: 7, fechaRequerida: '2026-12-01',
           etapaOperacion: 'Pendiente de Confirmación',
           cantidadConfirmada: 0, cantidadPendiente: 20 }),
      op({ nroPedido: 9, fechaRequerida: '2026-12-01', clienteOrigenStr: 'OTRO CLIENTE S A' })
    ] },
    // el 02 NO existe a propósito
    '2026-12-03': { guardado: '2026-12-13T03:00:00Z', operaciones: [
      op({ nroPedido: 2, fechaRequerida: '2026-12-03' })
    ] }
  };
}

function correr(S) {
  ok = 0; fallos = []; pruebas.length = 0;
  HAY = true;

  pruebaAsync('F01 devuelve los documentos del cliente', async function () {
    sembrar();
    const r = await pedir(S, DEM);
    igual(r.status, 200);
    // El folio 7 es del día MÁS VIEJO y el 2 del más nuevo: si el orden se
    // cayera a "por folio", saldrían al revés y la prueba lo nota.
    igual(r.body.filas.map(f => f.folio), [2, 7], 'de la más nueva a la más vieja:');
    igual(r.body.total, 2);
    igual(r.body.modo, 'grafias');
  });

  pruebaAsync('F02 el resumen separa lo PENDIENTE', async function () {
    sembrar();
    const r = await pedir(S, DEM);
    igual(r.body.resumen.pendiente,
          { operaciones: 1, despachados: 20, confirmados: 0, pendientes: 20 });
    igual(r.body.resumen.confirmada.operaciones, 1);
  });

  pruebaAsync('F03 la FRESCURA viaja, y es la del día más viejo', async function () {
    // Es el punto del asunto: el cold es una foto. Si la pantalla no puede
    // decir de cuándo es, alguien va a reportar esto como el dato vivo.
    sembrar();
    const r = await pedir(S, DEM);
    igual(r.body.frescura.masViejo, '2026-10-05T03:00:00Z',
          'manda el día peor, no el mejor:');
  });

  pruebaAsync('F04 un día sin blob sale nombrado', async function () {
    sembrar();
    const r = await pedir(S, DEM);
    igual(r.body.faltantes, ['2026-12-02']);
    igual([r.body.diasTotal, r.body.diasLeidos], [3, 2]);
  });

  pruebaAsync('F05 SIN CLIENTE no se devuelve nada', async function () {
    sembrar();
    const sin = await pedir(S, { desde: '2026-12-01', hasta: '2026-12-03' });
    igual(sin.status, 400, 'pedir sin cliente es un error, no "todos"');
    cierto(/cliente/.test(sin.body.error), sin.body.error);
    const corto = await pedir(S, { desde: '2026-12-01', hasta: '2026-12-03', q: 'de' });
    igual(corto.status, 400, 'y dos letras no alcanzan');
  });

  pruebaAsync('F06 el término libre también sirve', async function () {
    sembrar();
    const r = await pedir(S, { desde: '2026-12-01', hasta: '2026-12-03', q: 'demaria' });
    igual([r.status, r.body.total, r.body.modo], [200, 2, 'parecido']);
  });

  pruebaAsync('F07 el rango se valida y se acota', async function () {
    sembrar();
    igual((await pedir(S, { grafias: 'X' })).status, 400, 'sin fechas');
    igual((await pedir(S, { desde: '2026-12-03', hasta: '2026-12-01', grafias: 'X' })).status, 400,
          'al revés');
    const largo = await pedir(S, { desde: '2020-01-01', hasta: '2026-12-31', grafias: 'X' });
    igual(largo.status, 400, 'siete años de una vez');
    cierto(/tramos/.test(largo.body.error), largo.body.error);
  });

  pruebaAsync('F08 el permiso se respeta', async function () {
    sembrar();
    igual((await pedir(S, DEM, ['conteos'])).status, 403);
    igual((await pedir(S, DEM, ['comercial'])).status, 200);
  });

  pruebaAsync('F09 sin almacenamiento lo dice y no inventa', async function () {
    sembrar();
    HAY = false;
    const r = await pedir(S, DEM);
    HAY = true;
    igual([r.status, r.body.almacenamiento, r.body.total], [200, false, 0]);
    cierto(/almacenamiento/.test(r.body.aviso), r.body.aviso);
  });

  pruebaAsync('F10 el concepto se respeta', async function () {
    sembrar();
    DIAS['2026-12-03'].operaciones.push(op({ nroPedido: 5, operacion: 'Retiro',
                                             fechaRequerida: '2026-12-03' }));
    const t = await pedir(S, DEM);
    igual(t.body.filas.map(f => f.folio), [2, 7], 'el retiro no entra en transferencias');
    const re = await pedir(S, Object.assign({}, DEM, { concepto: 'retiros' }));
    igual(re.body.filas.map(f => f.folio), [5]);
  });

  /* VARIOS CONCEPTOS Y TOPE DE DESCARGA (18-dic-2026). La pantalla baja el
     detalle completo de un cliente: pide los conceptos marcados en una sola
     pasada sobre los blobs y levanta el tope para no bajar un Excel cortado. */
  pruebaAsync('F12 conceptos= trae varios en UNA llamada', async function () {
    sembrar();
    DIAS['2026-12-03'].operaciones.push(op({ nroPedido: 5, operacion: 'Retiro',
                                             fechaRequerida: '2026-12-03' }));
    const r = await pedir(S, { desde: '2026-12-01', hasta: '2026-12-03',
                               grafias: 'EMPRESAS DEMARIA SA',
                               conceptos: 'transferencias,retiros' });
    igual(r.body.filas.map(f => f.folio).sort(), [2, 5, 7]);
    igual(r.body.conceptos, ['transferencias', 'retiros']);
    const porFolio = {};
    r.body.filas.forEach(function (f) { porFolio[f.folio] = f.concepto; });
    igual(porFolio, { 2: 'transferencias', 5: 'retiros', 7: 'transferencias' },
          'cada fila dice de qué concepto es:');
  });

  pruebaAsync('F13 conceptos= manda sobre concepto=', async function () {
    sembrar();
    DIAS['2026-12-03'].operaciones.push(op({ nroPedido: 5, operacion: 'Retiro',
                                             fechaRequerida: '2026-12-03' }));
    const r = await pedir(S, { desde: '2026-12-01', hasta: '2026-12-03',
                               grafias: 'EMPRESAS DEMARIA SA',
                               concepto: 'emisiones', conceptos: 'retiros' });
    igual(r.body.conceptos, ['retiros']);
    igual(r.body.filas.map(f => f.folio), [5]);
  });

  pruebaAsync('F14 el tope se puede subir para la descarga', async function () {
    const muchas = [];
    for (let i = 0; i < S.MAX_FILAS + 10; i++) {
      muchas.push(op({ nroPedido: 10000 + i, fechaRequerida: '2026-12-03' }));
    }
    DIAS = { '2026-12-03': { guardado: '2026-12-13T03:00:00Z', operaciones: muchas } };
    const base = { desde: '2026-12-03', hasta: '2026-12-03', grafias: 'EMPRESAS DEMARIA SA' };
    const r = await pedir(S, Object.assign({}, base, { tope: '50000' }));
    igual(r.body.recortado, false, 'con tope alto ya no se recorta:');
    igual(r.body.filas.length, S.MAX_FILAS + 10, 'y vienen todas');
    igual(r.body.tope, 50000, 'la respuesta declara con qué tope se armó');
  });

  pruebaAsync('F15 el tope pedido tiene techo', async function () {
    sembrar();
    const r = await pedir(S, Object.assign({}, DEM, { tope: '999999999' }));
    igual(r.body.tope, S.MAX_DESCARGA,
          'un tope absurdo no intenta devolver el período entero:');
    const n = await pedir(S, Object.assign({}, DEM, { tope: 'muchas' }));
    igual(n.body.tope, S.MAX_FILAS, 'un tope que no es número cae en el de la tabla');
    const c = await pedir(S, Object.assign({}, DEM, { tope: '0' }));
    igual(c.body.tope, S.MAX_FILAS, 'y cero también');
  });

  pruebaAsync('F11 la tabla se recorta pero el resumen NO', async function () {
    // Un cliente grande en tres años puede pasar las 4.000 filas. Recortar el
    // resumen junto con la tabla haría que las cifras de arriba mientan.
    const muchas = [];
    for (let i = 0; i < S.MAX_FILAS + 10; i++) {
      muchas.push(op({ nroPedido: 10000 + i, fechaRequerida: '2026-12-03' }));
    }
    DIAS = { '2026-12-03': { guardado: '2026-12-13T03:00:00Z', operaciones: muchas } };
    const r = await pedir(S, { desde: '2026-12-03', hasta: '2026-12-03',
                               grafias: 'EMPRESAS DEMARIA SA' });
    igual(r.body.recortado, true);
    igual(r.body.filas.length, S.MAX_FILAS, 'la tabla llega hasta el tope');
    igual(r.body.total, S.MAX_FILAS + 10, 'pero el total dice cuántas hay');
    igual(r.body.resumen.confirmada.operaciones, S.MAX_FILAS + 10,
          'y el resumen cuenta TODAS');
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
  ['G01 se puede pedir sin cliente',        /if \(!grafias\.length && termino\.length < 3\) \{/, 'if (false) {'],
  ['G02 dos letras alcanzan',               /termino\.length < 3/, 'termino.length < 1'],
  ['G03 el tope de rango no existe',        /if \(fechas\.length > TOPE_DIAS\) \{/, 'if (false) {'],
  ['G04 el rango al reves se acepta',       /if \(String\(p\.desde\) > String\(p\.hasta\)\) return salir\(400/, 'if (false) return salir(400'],
  ['G05 cualquiera ve el detalle',          /if \(!q\.roles\.some\(r => ROLES\.indexOf\(r\) >= 0\)\) \{/, 'if (false) {'],
  ['G06 comercial queda fuera',             /const ROLES = \['admin', 'logistica', 'jefatura', 'comercial'\];/, "const ROLES = ['admin', 'logistica', 'jefatura'];"],
  ['G07 la frescura manda el dia mejor',    /if \(g && \(!masViejo \|\| g < masViejo\)\) masViejo = g;/, 'if (g && (!masViejo || g > masViejo)) masViejo = g;'],
  ['G08 la frescura no viaja',              /frescura: \{ masViejo: r\.masViejo \}/, 'frescura: {}'],
  ['G09 los dias faltantes no se informan', /faltantes: r\.faltantes,/, 'faltantes: [],'],
  ['G10 el resumen se recorta con la tabla', /r\.filas\.forEach\(function \(x\) \{\n      const c = resumen\[x\.estado\]/, 'r.filas.slice(0, MAX_FILAS).forEach(function (x) {\n      const c = resumen[x.estado]'],
  ['G11 el total es el de la tabla cortada', /total: r\.filas\.length,/, 'total: Math.min(r.filas.length, MAX_FILAS),'],
  ['G12 no se recorta nunca',               /const recortado = r\.filas\.length > tope;/, 'const recortado = false;'],
  ['G13 el concepto no se respeta',         /const conceptos = detalle\.listaConceptos\(\{ conceptos: pedidos \}\);/, "const conceptos = ['transferencias'];"],
  ['G16 el tope pedido se ignora',          /const tope = topePedido > 0 \? Math\.min\(topePedido, MAX_DESCARGA\) : MAX_FILAS;/, 'const tope = MAX_FILAS;'],
  ['G17 el tope pedido no tiene techo',     /Math\.min\(topePedido, MAX_DESCARGA\)/, 'topePedido'],
  ['G18 el recorte usa otro tope',          /filas: recortado \? r\.filas\.slice\(0, tope\) : r\.filas,/, 'filas: r.filas,'],
  ['G19 conceptos= no se lee',              /String\(p\.conceptos \|\| p\.concepto \|\| ''\)/, "String(p.concepto || '')"],
  ['G14 sin almacenamiento igual se lee',   /if \(!cold\.hayStorage\(\)\) \{/, 'if (false) {'],
  ['G15 el orden final se pierde',          /r\.filas\.sort\(function \(a, b\) \{\n      return String\(b\.fechaRequerida\)/, 'r.filas.sort(function (a, b) {\n      return String(a.fechaRequerida)']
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
