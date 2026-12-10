#!/usr/bin/env node
// ============================================================================
//  scripts/test-etapas.js
//
//  Pruebas de api/shared/etapas.js, con arnés de mutaciones.
//
//  Lo que protegen: la tabla que traduce el catálogo VIEJO de etapas de Redlink
//  al vigente. Es un módulo chico y peligroso: traduce lo que una persona de
//  logística le reporta a un cliente. Un mapeo de más convierte un dato viejo
//  —que al menos se nota— en un dato falso creíble, y un mapeo de menos deja el
//  78% del histórico con un rótulo que ya no existe.
//  Las tres cosas que tienen que estar bien: que traduzca SÓLO lo verificado,
//  que deje constancia de lo que tradujo, y que no toque el registro crudo.
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'api', 'shared', 'etapas.js');
const FUENTE = fs.readFileSync(RUTA, 'utf8');

function compilar(fuente) {
  const m = new Module(RUTA, null);
  m.filename = RUTA;
  m.paths = Module._nodeModulePaths(path.dirname(RUTA));
  m._compile(fuente, RUTA);
  return m.exports;
}

let ok = 0, fallos = [];
function prueba(n, fn) { try { fn(); ok++; } catch (e) { fallos.push(n + ' -> ' + (e && e.message ? e.message : String(e))); } }
function igual(a, b, m) { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error((m || '') + ' esperaba ' + y + ' y vino ' + x); }
function cierto(v, m) { if (!v) throw new Error(m || 'esperaba verdadero'); }
function falso(v, m) { if (v) throw new Error(m || 'esperaba falso'); }

const fila = (etapa, extra) => Object.assign({
  nroPedido: 4118259, etapaOperacion: etapa, cantidadConfirmada: 2,
  fechaConfirmacion: '2026-09-21T00:00:00',
  _rl: { etapaOperacion: etapa, nroPedido: 4118259 }
}, extra || {});

function correr(S) {
  ok = 0; fallos = [];

  /* ---- la traducción ---------------------------------------------------- */

  prueba('P01 la etapa que ya no existe se traduce a la vigente', function () {
    igual(S.normalizar('Transferencia Cerrada'), 'Transferencia Confirmada');
  });

  prueba('P02 la comparación ignora mayúsculas, tildes y espacios de más', function () {
    // El Excel de logística traía "Transferencia Reversada " con espacio al final.
    igual(S.normalizar('  TRANSFERENCIA   CERRADA  '), 'Transferencia Confirmada');
    igual(S.normalizar('Transferéncia Cerráda'), 'Transferencia Confirmada', 'con tildes de más');
  });

  prueba('P03 una etapa VIGENTE no se toca', function () {
    ['Transferencia Confirmada', 'Transferencia Anulada', 'Transferencia Reversada',
     'Transferencia Reconfirmada', 'Pendiente Adjuntar Respaldo', 'Pendiente de Confirmación',
     'Confirma Relocaliza', 'Relocaliza Confirmado', 'Traspaso Confirma', 'Traspaso Cerrado',
     'Retiro Cerrado', 'Cerrado', 'Anulado', 'Generando Prefactura', 'Solicitud'
    ].forEach(function (e) { igual(S.normalizar(e), e, 'no debería tocarse: ' + e); });
  });

  prueba('P04 "Cerrado" a secas NO es "Transferencia Cerrada"', function () {
    // Son etapas distintas y las dos siguen vivas. Confundirlas renombraría
    // operaciones que no son transferencias.
    igual(S.normalizar('Cerrado'), 'Cerrado');
    igual(S.normalizar('Traspaso Cerrado'), 'Traspaso Cerrado');
    igual(S.normalizar('Retiro Cerrado'), 'Retiro Cerrado');
  });

  prueba('P05 lo que no está en la tabla sale TAL CUAL, sin limpiar', function () {
    igual(S.normalizar('  Etapa Rara  '), '  Etapa Rara  ', 'este módulo traduce, no limpia texto');
  });

  prueba('P06 vacío, null e indefinido no revientan', function () {
    igual([S.normalizar(''), S.normalizar(null), S.normalizar(undefined)], ['', null, undefined]);
  });

  prueba('P07 esRenombrada distingue vieja de vigente', function () {
    cierto(S.esRenombrada('Transferencia Cerrada'));
    falso(S.esRenombrada('Transferencia Confirmada'));
    falso(S.esRenombrada('Transferencia Anulada'));
  });

  /* ---- lo que NO se mapea, a propósito ---------------------------------- */

  prueba('P08 las etapas sin resolver NO se traducen', function () {
    // Se vieron en el blob y ya no aparecen en vivo, pero no sabemos en qué
    // se convirtieron. Adivinar sería peor que dejarlas.
    S.SIN_RESOLVER.forEach(function (e) { igual(S.normalizar(e), e, e); });
    cierto(S.SIN_RESOLVER.length > 0, 'la lista existe para que no se cuelen a RENOMBRES');
  });

  prueba('P09 la tabla tiene SOLO la entrada verificada', function () {
    igual(Object.keys(S.RENOMBRES), ['transferencia cerrada'],
          'cada entrada nueva necesita evidencia: misma cantidad y misma fecha');
  });

  /* ---- la fila ---------------------------------------------------------- */

  prueba('P10 al traducir una fila queda constancia del nombre viejo', function () {
    const f = fila('Transferencia Cerrada');
    cierto(S.aplicarAFila(f), 'tiene que avisar que cambió');
    igual(f.etapaOperacion, 'Transferencia Confirmada');
    igual(f.etapaOrigen, 'Transferencia Cerrada', 'sin esto no hay cómo auditarlo');
  });

  prueba('P11 el registro crudo _rl NO se toca', function () {
    const f = fila('Transferencia Cerrada');
    S.aplicarAFila(f);
    igual(f._rl.etapaOperacion, 'Transferencia Cerrada',
          '_rl es la copia textual de Redlink y tiene que seguir siendo textual');
  });

  prueba('P12 una fila vigente no se marca ni se toca', function () {
    const f = fila('Transferencia Anulada');
    falso(S.aplicarAFila(f));
    igual(f.etapaOperacion, 'Transferencia Anulada');
    igual(f.etapaOrigen, undefined, 'no se inventa etapaOrigen donde no hubo cambio');
  });

  prueba('P13 no se tocan los demás campos de la fila', function () {
    const f = fila('Transferencia Cerrada');
    S.aplicarAFila(f);
    igual([f.nroPedido, f.cantidadConfirmada, f.fechaConfirmacion],
          [4118259, 2, '2026-09-21T00:00:00'],
          'renombrar la etapa no puede mover cantidad ni fecha');
  });

  prueba('P14 una fila nula o sin etapa no revienta', function () {
    falso(S.aplicarAFila(null));
    falso(S.aplicarAFila({}));
    falso(S.aplicarAFila(undefined));
  });

  /* ---- el lote ---------------------------------------------------------- */

  prueba('P15 aplicar() cuenta cuántas tradujo', function () {
    const f = [fila('Transferencia Cerrada'), fila('Transferencia Confirmada'),
               fila('Transferencia Cerrada'), fila('Transferencia Anulada')];
    igual(S.aplicar(f), 2, 'el conteo es lo que se publica en el diag');
    igual(f.map(x => x.etapaOperacion),
          ['Transferencia Confirmada', 'Transferencia Confirmada',
           'Transferencia Confirmada', 'Transferencia Anulada']);
  });

  prueba('P16 aplicar() tolera huecos y lo que no es arreglo', function () {
    igual(S.aplicar([null, fila('Transferencia Cerrada'), undefined]), 1);
    igual(S.aplicar(null), 0);
    igual(S.aplicar('no soy un arreglo'), 0);
  });

  prueba('P17 aplicar() dos veces no cuenta dos veces', function () {
    const f = [fila('Transferencia Cerrada')];
    igual(S.aplicar(f), 1);
    igual(S.aplicar(f), 0, 'ya está traducida: no vuelve a contar');
    igual(f[0].etapaOrigen, 'Transferencia Cerrada', 'y la constancia se conserva');
  });

  return { ok: ok, fallos: fallos };
}

/* ---- mutaciones --------------------------------------------------------- */
const MUTACIONES = [
  ['X01 la tabla queda vacía',                       /'transferencia cerrada': 'Transferencia Confirmada'/, "'xx': 'yy'"],
  ['X02 traduce al revés',                           /'transferencia cerrada': 'Transferencia Confirmada'/, "'transferencia confirmada': 'Transferencia Cerrada'"],
  ['X03 se cuela una etapa sin resolver a la tabla', /const SIN_RESOLVER = \['Inspeccion Retiro', 'Recepcion Devolucion'\];/, "const SIN_RESOLVER = [];\nRENOMBRES['inspeccion retiro'] = 'Retiro Cerrado';"],
  ['X04 la clave distingue mayúsculas',              /\.toLowerCase\(\)\.trim\(\)\.replace\(\/\\s\+\/g, ' '\)/, ".trim().replace(/\\s+/g, ' ')"],
  ['X05 la clave no colapsa espacios internos',      /\.trim\(\)\.replace\(\/\\s\+\/g, ' '\)/, '.trim()'],
  ['X06 la clave no saca tildes',                    /\.normalize\('NFD'\)\.replace\(\/\[\\u0300-\\u036f\]\/g, ''\)/, ''],
  ['X07 normalizar limpia el texto que no traduce',  /\? RENOMBRES\[k\] : etapa;/, '? RENOMBRES[k] : k;'],
  ['X08 usa "contiene" en vez de la tabla exacta',   /Object\.prototype\.hasOwnProperty\.call\(RENOMBRES, k\) \? RENOMBRES\[k\] : etapa/, "/cerrad/.test(k) ? 'Transferencia Confirmada' : etapa"],
  ['X09 no deja constancia del nombre viejo',        /o\.etapaOrigen = o\.etapaOperacion;\n/, ''],
  ['X10 pisa tambien el registro crudo',             /o\.etapaOperacion = normalizar\(o\.etapaOperacion\);\n  return true;/, "o.etapaOperacion = normalizar(o.etapaOperacion);\n  if (o._rl) o._rl.etapaOperacion = o.etapaOperacion;\n  return true;"],
  ['X11 avisa que cambio aunque no cambie nada',     /if \(!o \|\| !esRenombrada\(o\.etapaOperacion\)\) return false;/, 'if (!o) return false;'],
  ['X12 revienta con una fila nula',                 /if \(!o \|\| !esRenombrada/, 'if (!esRenombrada'],
  ['X13 aplicar no cuenta',                          /if \(aplicarAFila\(o\)\) n\+\+;/, 'aplicarAFila(o);'],
  ['X14 aplicar revienta con lo que no es arreglo',  /if \(!Array\.isArray\(filas\)\) return 0;/, ''],
  ['X15 esRenombrada dice que si a todo',            /return Object\.prototype\.hasOwnProperty\.call\(RENOMBRES, clave\(etapa\)\);/, 'return true;']
];

function mutar() {
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(FUENTE)) { noAplican.push(nombre); continue; }
    const mutado = FUENTE.replace(busca, pone);
    if (mutado === FUENTE) { noAplican.push(nombre); continue; }
    let r;
    try { r = correr(compilar(mutado)); } catch (e) { muertas++; continue; }
    if (r.fallos.length) muertas++; else vivas.push(nombre);
  }
  return { vivas, muertas, noAplican, total: MUTACIONES.length };
}

const r = correr(compilar(FUENTE));
console.log('\nPruebas: ' + r.ok + ' pasan, ' + r.fallos.length + ' fallan');
for (const f of r.fallos) console.log('  FALLA ' + f);
if (!r.fallos.length || process.argv.indexOf('--mutaciones') >= 0) {
  const m = mutar();
  console.log('\nMutaciones: ' + m.muertas + ' de ' + m.total + ' mueren');
  for (const n of m.noAplican) console.log('  NO APLICA  ' + n);
  for (const n of m.vivas)     console.log('  SOBREVIVE  ' + n);
  if (m.vivas.length || m.noAplican.length) process.exit(1);
}
process.exit(r.fallos.length ? 1 : 0);
