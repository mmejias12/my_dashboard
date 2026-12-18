#!/usr/bin/env node
// ============================================================================
//  scripts/test-detalle-cliente.js
//
//  Pruebas de api/shared/detalle-cliente.js, con arnés de mutaciones.
//
//  Qué protegen: el detalle que Isabel y Almendra le muestran al cliente. Las
//  formas de equivocarse acá son caras y silenciosas — contar como confirmado
//  un documento que después se anuló, mostrarle a un cliente los movimientos
//  de otro porque el nombre se parece, o mirar el lado equivocado en emisiones
//  y llenar la tabla con la planta de REDTEC.
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'api', 'shared', 'detalle-cliente.js');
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
function igual(a, b, m) {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error((m || '') + ' esperaba ' + y + ' y vino ' + x);
}

// Una operación en contrato RDT, como la sirve el cold store.
const op = (extra) => Object.assign({
  nroPedido: 4150000, formHeaderiD: 700001, operacion: 'Transferencias',
  etapaOperacion: 'Transferencia Confirmada',
  clienteOrigenStr: 'EMPRESAS DEMARIA SA', clienteDestinoStr: 'CD WM LO AGUIRRE',
  bodegaOrigenStr: 'BOD CLIENTE', bodegaDestinoStr: 'ZWM6009',
  nroCita: '42790100', nroDocumento: '12345',
  cantidadSolicitada: 20, cantidadDespachada: 20, cantidadConfirmada: 20, cantidadPendiente: 0,
  fechaRequerida: '2026-12-02', fechaDespacho: '2026-12-02', fechaConfirmacion: '2026-12-03'
}, extra || {});

const DEM = { concepto: 'transferencias', grafias: ['EMPRESAS DEMARIA SA'] };
const folios = (r) => r.filas.map(x => x.folio);

function correr(D) {
  ok = 0; fallos = [];

  prueba('D01 trae sólo las filas de ese cliente', function () {
    const r = D.detalle([
      op({ nroPedido: 1 }),
      op({ nroPedido: 2, clienteOrigenStr: 'OTRO CLIENTE S A' })
    ], DEM);
    igual(folios(r), [1]);
    igual(r.modo, 'grafias');
  });

  prueba('D02 las grafías son EXACTAS, no parecidas', function () {
    // Es lo que hace que el detalle cuadre con el agregado del que se vino.
    // El caso que muerde es el de un nombre CONTENIDO en otro: pedir
    // "DEMARIA SA" por parecido se llevaría también "EMPRESAS DEMARIA SA",
    // que es otra razón social, y el cliente vería movimientos ajenos.
    const r = D.detalle([
      op({ nroPedido: 1, clienteOrigenStr: 'DEMARIA SA' }),
      op({ nroPedido: 2, clienteOrigenStr: 'EMPRESAS DEMARIA SA' })
    ], { concepto: 'transferencias', grafias: ['DEMARIA SA'] });
    igual(folios(r), [1]);
  });

  /* VARIOS CONCEPTOS EN UNA PASADA (18-dic-2026): la pantalla baja el detalle
     completo de un cliente y pedirlo concepto por concepto releía los mismos
     blobs una vez por concepto. */
  prueba('D13 varios conceptos salen en la misma pasada', function () {
    const r = D.detalle([
      op({ nroPedido: 1 }),
      op({ nroPedido: 2, operacion: 'Retiro', etapaOperacion: 'Confirmado' }),
      op({ nroPedido: 3, operacion: 'Devolucion', etapaOperacion: 'Confirmado' }),
      op({ nroPedido: 4, operacion: 'Relocalizacion' })      // no es de los pedidos
    ], { conceptos: ['transferencias', 'retiros', 'devoluciones'],
         grafias: ['EMPRESAS DEMARIA SA'] });
    igual(folios(r).sort(), [1, 2, 3]);
    igual(r.conceptos, ['transferencias', 'retiros', 'devoluciones']);
  });

  prueba('D14 cada fila dice de qué concepto es', function () {
    const r = D.detalle([
      op({ nroPedido: 1 }),
      op({ nroPedido: 2, operacion: 'Retiro', etapaOperacion: 'Confirmado' })
    ], { conceptos: ['transferencias', 'retiros'], grafias: ['EMPRESAS DEMARIA SA'] });
    const porFolio = {};
    r.filas.forEach(function (x) { porFolio[x.folio] = x.concepto; });
    igual(porFolio, { 1: 'transferencias', 2: 'retiros' },
          'sin esto el Excel junta cuatro conceptos sin poder separarlos:');
  });

  /* EL LADO SE RESUELVE POR LA FILA, no por lo pedido. En emisiones el cliente
     es el DESTINO y en los demás el ORIGEN: con varios conceptos, mirar el
     lado del primero deja fuera justo las emisiones del cliente. */
  prueba('D15 cada concepto mira SU lado del cliente', function () {
    const r = D.detalle([
      // Transferencia: el cliente es el origen.
      op({ nroPedido: 1, clienteOrigenStr: 'CAROZZI', clienteDestinoStr: 'CD RETAIL' }),
      // Emisión: el cliente es el destino, y el origen es REDTEC.
      op({ nroPedido: 2, operacion: 'Emision', etapaOperacion: 'Confirmado',
           clienteOrigenStr: 'REDTEC S A', clienteDestinoStr: 'CAROZZI' })
    ], { conceptos: ['transferencias', 'emisiones'], grafias: ['CAROZZI'] });
    igual(folios(r).sort(), [1, 2], 'las dos tienen que entrar:');
  });

  prueba('D16 pedir un solo concepto sigue funcionando igual', function () {
    const r = D.detalle([
      op({ nroPedido: 1 }),
      op({ nroPedido: 2, operacion: 'Retiro', etapaOperacion: 'Confirmado' })
    ], DEM);
    igual(folios(r), [1]);
    igual(r.concepto, 'transferencias');
    igual(r.conceptos, ['transferencias']);
  });

  prueba('D17 un concepto inventado no abre la puerta a todo', function () {
    const r = D.detalle([
      op({ nroPedido: 1 }),
      op({ nroPedido: 2, operacion: 'Retiro', etapaOperacion: 'Confirmado' })
    ], { conceptos: ['inventado'], grafias: ['EMPRESAS DEMARIA SA'] });
    igual(r.conceptos, ['transferencias'], 'cae en el de siempre, no en "todos":');
    igual(folios(r), [1]);
  });

  prueba('D18 un concepto repetido no duplica filas', function () {
    const r = D.detalle([op({ nroPedido: 1 })],
      { conceptos: ['transferencias', 'transferencias'], grafias: ['EMPRESAS DEMARIA SA'] });
    igual(folios(r), [1]);
    igual(r.conceptos, ['transferencias']);
  });

  prueba('D03 varias grafías del mismo cliente entran todas', function () {
    const r = D.detalle([
      op({ nroPedido: 1, clienteOrigenStr: 'PERNORD RICARD CHILE' }),
      op({ nroPedido: 2, clienteOrigenStr: 'PERNORD RICARD CHILE S A' })
    ], { concepto: 'transferencias',
         grafias: ['PERNORD RICARD CHILE', 'PERNORD RICARD CHILE S A'] });
    igual(r.total, 2);
  });

  prueba('D04 el término libre busca por parecido y lo dice', function () {
    const r = D.detalle([
      op({ nroPedido: 1 }),
      op({ nroPedido: 2, clienteOrigenStr: 'OTRO CLIENTE S A' })
    ], { concepto: 'transferencias', q: 'demaria' });
    igual([folios(r), r.modo], [[1], 'parecido'], 'el modo queda declarado:');
  });

  prueba('D05 ANULADA gana sobre confirmada', function () {
    // Un documento confirmado y después anulado tiene que contar como anulado.
    // Si el cubo de confirmada se mirara primero, el cliente vería como bueno
    // algo que no lo es.
    igual(D.cuboDe('Transferencia Anulada'), 'anulada');
    igual(D.cuboDe('Confirmada Anulada'), 'anulada', 'una etapa con las dos palabras:');
    igual(D.cuboDe('Transferencia Reversada'), 'reversada');
    igual(D.cuboDe('Pendiente de Confirmación'), 'pendiente');
    igual(D.cuboDe('Pendiente Adjuntar Respaldo'), 'pendiente');
    igual(D.cuboDe('Transferencia Confirmada'), 'confirmada');
    igual(D.cuboDe('Transferencia Reconfirmada'), 'confirmada');
    igual(D.cuboDe('Transferencia Cerrada'), 'confirmada', 'el nombre viejo también:');
    igual(D.cuboDe('Generando Prefactura'), 'otro');
    igual(D.cuboDe(''), 'sin-etapa', 'sin etapa NO es "otro": no sabemos, no es raro');
  });

  prueba('D06 EN EMISIONES el cliente es el DESTINO', function () {
    // Con origen saldría la planta de REDTEC en todas las filas.
    const e = op({ operacion: 'Emision', clienteOrigenStr: 'REDTEC PLANTA SANTIAGO',
                   clienteDestinoStr: 'EMPRESAS DEMARIA SA', nroPedido: 7 });
    igual(folios(D.detalle([e], { concepto: 'emisiones',
                                  grafias: ['EMPRESAS DEMARIA SA'] })), [7]);
    igual(D.detalle([e], { concepto: 'emisiones',
                           grafias: ['REDTEC PLANTA SANTIAGO'] }).total, 0,
          'y el origen NO es el cliente en emisiones');
  });

  prueba('D07 el concepto filtra', function () {
    const r = D.detalle([
      op({ nroPedido: 1 }),
      op({ nroPedido: 2, operacion: 'Retiro' })
    ], DEM);
    igual(folios(r), [1], 'un retiro no entra en transferencias');
    const t = D.detalle([op({ nroPedido: 2, operacion: 'Retiro' })],
                        { concepto: 'retiros', grafias: ['EMPRESAS DEMARIA SA'] });
    igual(folios(t), [2]);
  });

  prueba('D08 de la más nueva a la más vieja, con desempate por folio', function () {
    // Los dos del 05 entran con el folio MENOR primero: si no hubiera
    // desempate, el orden estable los dejaría tal cual y la prueba no mordería.
    const r = D.detalle([
      op({ nroPedido: 1, fechaRequerida: '2026-12-01' }),
      op({ nroPedido: 2, fechaRequerida: '2026-12-05' }),
      op({ nroPedido: 3, fechaRequerida: '2026-12-05' })
    ], DEM);
    igual(folios(r), [3, 2, 1]);
  });

  prueba('D09 el resumen suma por cubo', function () {
    const r = D.detalle([
      op({ nroPedido: 1, etapaOperacion: 'Pendiente de Confirmación',
           cantidadDespachada: 30, cantidadConfirmada: 0, cantidadPendiente: 30 }),
      op({ nroPedido: 2, etapaOperacion: 'Pendiente Adjuntar Respaldo',
           cantidadDespachada: 12, cantidadConfirmada: 0, cantidadPendiente: 12 }),
      op({ nroPedido: 3, cantidadDespachada: 20, cantidadConfirmada: 20, cantidadPendiente: 0 })
    ], DEM);
    igual(r.resumen.pendiente,
          { operaciones: 2, despachados: 42, confirmados: 0, pendientes: 42 });
    igual(r.resumen.confirmada,
          { operaciones: 1, despachados: 20, confirmados: 20, pendientes: 0 });
    igual(r.resumen.anulada.operaciones, 0, 'un cubo vacío igual existe, en cero');
  });

  prueba('D10 la fila lleva lo que el área necesita', function () {
    const r = D.detalle([op({ nroPedido: 4150412 })], DEM);
    const f = r.filas[0];
    igual([f.folio, f.cita, f.estado], [4150412, '42790100', 'confirmada']);
    igual([f.despachada, f.confirmada, f.pendiente], [20, 20, 0]);
    igual(f.fechaConfirmacion, '2026-12-03', 'y cuándo se confirmó');
  });

  prueba('D11 una fila sin cliente no entra, y sin filas no revienta', function () {
    igual(D.detalle([op({ clienteOrigenStr: '' }), null], DEM).total, 0);
    igual(D.detalle(null, DEM).filas, []);
    igual(D.detalle([op()], {}).total, 0, 'sin cliente pedido no devuelve todo');
  });

  prueba('D12 un concepto inventado cae en transferencias, no revienta', function () {
    const r = D.detalle([op({ nroPedido: 1 })],
                        { concepto: 'basura', grafias: ['EMPRESAS DEMARIA SA'] });
    igual([r.concepto, r.total], ['transferencias', 1]);
  });

  return { ok, fallos };
}

const MUTACIONES = [
  ['N01 confirmada se mira antes que anulada', /\['anulada',    \/anulad\/i\],\n  \['reversada',  \/revers\/i\],\n  \['pendiente',  \/pendiente\/i\],\n  \['confirmada'/, "['confirmada', /confirmad|reconfirmad|cerrad|relocaliza/i],\n  ['anulada',    /anulad/i],\n  ['reversada',  /revers/i],\n  ['pendiente'"],
  ['N02 sin etapa se rotula "otro"',          /if \(!e\.trim\(\)\) return 'sin-etapa';/, ''],
  ['N03 emisiones miran el origen',           /return lado === 'clienteDestino' \? \(fila \|\| \{\}\)\.clienteDestinoStr : \(fila \|\| \{\}\)\.clienteOrigenStr;/, 'return (fila || {}).clienteOrigenStr;'],
  ['N04 el concepto no filtra',               /if \(!quiero\[c\]\) return;/, ''],
  ['N14 el lado se resuelve por lo PEDIDO y no por la fila',
   /const nombre = nombreDe\(f, c\);/, 'const nombre = nombreDe(f, concepto);'],
  ['N15 un concepto inventado se acepta',
   /if \(hist\.CONCEPTOS\.indexOf\(c\) >= 0 && out\.indexOf\(c\) < 0\) out\.push\(c\);/,
   'if (out.indexOf(c) < 0) out.push(c);'],
  ['N16 sin concepto valido no cae en transferencias',
   /return out\.length \? out : \['transferencias'\];/, 'return out;'],
  ['N17 el concepto no viaja en la fila', /concepto: c,\n      operacion: f\.operacion,/, 'operacion: f.operacion,'],
  ['N05 las grafias se comparan por parecido', /if \(hayExactas \? !exactas\[n\] : \(q && n\.indexOf\(q\) < 0\)\) return;/, 'if (hayExactas ? n.indexOf(Object.keys(exactas)[0]) < 0 : (q && n.indexOf(q) < 0)) return;'],
  ['N06 sin cliente pedido devuelve todo',    /if \(hayExactas \? !exactas\[n\] : \(q && n\.indexOf\(q\) < 0\)\) return;/, ''],
  ['N07 el orden va de la mas vieja a la mas nueva', /return String\(b\.fechaRequerida\)\.localeCompare\(String\(a\.fechaRequerida\)\) \|\|\n           String\(b\.folio\)\.localeCompare\(String\(a\.folio\)\);/, 'return String(a.fechaRequerida).localeCompare(String(b.fechaRequerida)) ||\n           String(b.folio).localeCompare(String(a.folio));'],
  ['N08 sin desempate por folio',             /\|\|\n           String\(b\.folio\)\.localeCompare\(String\(a\.folio\)\);/, ';'],
  ['N09 el resumen no suma pendientes',       /c\.pendientes \+= r\.pendiente;/, ''],
  ['N10 el resumen no suma despachados',      /c\.despachados \+= r\.despachada;/, ''],
  ['N11 los cubos vacios no se declaran',     /\['pendiente', 'confirmada', 'anulada', 'reversada', 'otro', 'sin-etapa'\]\.forEach\(function \(c\) \{\n    resumen\[c\] = \{ operaciones: 0, despachados: 0, confirmados: 0, pendientes: 0 \};\n  \}\);/, ''],
  ['N12 el modo no se declara',               /modo: hayExactas \? 'grafias' : 'parecido',/, "modo: 'grafias',"],
  ['N13 la fila no lleva lo pendiente',       /pendiente: entero\(f\.cantidadPendiente\)/, 'pendiente: 0']
];

async function mutar() {
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(FUENTE)) { noAplican.push(nombre); continue; }
    let r;
    try { r = correr(compilar(FUENTE.replace(busca, pone))); }
    catch (e) { muertas++; continue; }
    if (r.fallos.length) muertas++; else vivas.push(nombre);
  }
  return { vivas, muertas, noAplican, total: MUTACIONES.length };
}

(async () => {
  const r = correr(compilar(FUENTE));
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
