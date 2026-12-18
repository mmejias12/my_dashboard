#!/usr/bin/env node
// ============================================================================
//  scripts/test-hist-clientes.js
//
//  Pruebas de api/shared/hist-clientes.js, con arnés de mutaciones.
//
//  Qué protegen: el informe histórico por cliente que pidió Juan Carlos. Es un
//  informe que alguien va a mirar para decir "a este cliente le movimos tanto
//  en 2024", y las dos formas de equivocarse son silenciosas: contar el lado
//  que no corresponde (en emisiones el cliente es el DESTINO; con origen
//  saldría la planta de REDTEC en todas las filas) y juntar o partir clientes
//  por cómo está escrito su nombre.
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'api', 'shared', 'hist-clientes.js');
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
function cierto(v, m) { if (!v) throw new Error(m || 'esperaba verdadero'); }

// Un día de hist/YYYY-MM-DD.json, con sólo lo que este módulo mira.
const dia = (fecha, detalle) => ({ fecha: fecha, detalle: detalle });
const tr = (mapa) => ({ transferencias: { clienteOrigen: mapa, clienteDestino: {} } });
const dv = (mapa) => ({ devoluciones:   { clienteOrigen: mapa, clienteDestino: {} } });
const em = (mapa) => ({ emisiones:      { clienteDestino: mapa, clienteOrigen: {} } });
const nombres = (r, c) => (r.conceptos[c] || {}).clientes.map(x => x.cliente);
const totales = (r, c) => (r.conceptos[c] || {}).clientes.map(x => [x.cliente, x.total]);

function correr(H) {
  ok = 0; fallos = [];

  prueba('H01 suma por cliente y reparte por mes', function () {
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'PERNORD RICARD CHILE': 10, 'CAMBIASO HNOS S A C': 5 })),
      dia('2024-03-02', tr({ 'PERNORD RICARD CHILE': 7 })),
      dia('2024-04-01', tr({ 'PERNORD RICARD CHILE': 3 }))
    ]);
    igual(r.conceptos.transferencias.total, 25);
    const p = r.conceptos.transferencias.clientes[0];
    igual([p.cliente, p.total], ['PERNORD RICARD CHILE', 20]);
    igual(p.meses, { '2024-03': 17, '2024-04': 3 }, 'el reparto por mes:');
  });

  prueba('H02 EL LADO depende del concepto', function () {
    // Es el error que daría un informe que se ve bien y está mal: en emisiones
    // el pallet SALE de la planta, así que el cliente es el destino. Con
    // origen saldría "REDTEC PLANTA" en todas las filas.
    const d = dia('2024-05-02', {
      emisiones: { clienteOrigen: { 'REDTEC PLANTA SANTIAGO': 900 },
                   clienteDestino: { 'TAK S A': 100 } },
      retiros:   { clienteOrigen: { 'TAK S A': 40 },
                   clienteDestino: { 'REDTEC PLANTA SANTIAGO': 900 } },
      transferencias: { clienteOrigen: { 'TAK S A': 20 },
                        clienteDestino: { 'CD WM LO AGUIRRE': 900 } }
    });
    const r = H.porClienteMes([d]);
    igual(totales(r, 'emisiones'), [['TAK S A', 100]], 'emisiones por DESTINO:');
    igual(totales(r, 'retiros'), [['TAK S A', 40]], 'retiros por ORIGEN:');
    igual(totales(r, 'transferencias'), [['TAK S A', 20]], 'transferencias por ORIGEN:');
  });

  prueba('H03 junta las grafías del mismo cliente', function () {
    // Redlink escribe el nombre a mano: el mismo cliente llega con y sin la
    // forma societaria. Partirlo en dos filas hace dudar del informe entero.
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'PERNORD RICARD CHILE': 10 })),
      dia('2024-03-02', tr({ 'PERNORD RICARD CHILE S.A.': 7 })),
      dia('2024-03-03', tr({ 'Pernord Ricard Chile S A': 3 }))
    ]);
    igual(r.conceptos.transferencias.clientes.length, 1, 'una sola fila:');
    igual(r.conceptos.transferencias.clientes[0].total, 20);
    igual(r.conceptos.transferencias.clientes[0].grafias,
          ['PERNORD RICARD CHILE', 'PERNORD RICARD CHILE S A'],
          'y muestra las grafías que junto:');
  });

  prueba('H04 NO junta dos formas societarias distintas', function () {
    // "X SPA" y "X LTDA" son dos razones sociales y pueden ser dos clientes de
    // verdad. Juntarlas le atribuiría a uno los pallets del otro.
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'ACME SPA': 4, 'ACME LTDA': 6 }))
    ]);
    igual(nombres(r, 'transferencias'), ['ACME LTDA', 'ACME SPA'], 'dos filas:');
  });

  prueba('H05 el nombre visible es la grafía que más movió', function () {
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'ZETA': 2 })),
      dia('2024-03-02', tr({ 'ZETA LIMITADA': 90 }))
    ]);
    igual(nombres(r, 'transferencias'), ['ZETA LIMITADA'], 'la que pesa, no la primera:');
  });

  prueba('H06 ordena de mayor a menor, con desempate alfabético', function () {
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'BETA': 5, 'ALFA': 5, 'GAMMA': 9 }))
    ]);
    igual(nombres(r, 'transferencias'), ['GAMMA', 'ALFA', 'BETA'],
          'empatados en 5, manda el alfabeto:');
  });

  prueba('H07 un día sin detalle no rompe ni inventa', function () {
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'ALFA': 5 })), dia('2024-03-02', null), null,
      { fecha: '2024-03-03' }
    ]);
    igual(totales(r, 'transferencias'), [['ALFA', 5]]);
    igual(H.porClienteMes(null).conceptos.transferencias.clientes, [], 'sin días tampoco:');
  });

  prueba('H08 los meses salen ordenados y sin repetir', function () {
    const r = H.porClienteMes([
      dia('2024-05-01', tr({ 'ALFA': 1 })), dia('2024-03-01', tr({ 'ALFA': 1 })),
      dia('2024-03-02', tr({ 'ALFA': 1 })), dia('2024-04-01', tr({ 'ALFA': 1 }))
    ]);
    igual(r.meses, ['2024-03', '2024-04', '2024-05']);
  });

  prueba('H09 se puede pedir un solo concepto', function () {
    const r = H.porClienteMes([dia('2024-03-01', tr({ 'ALFA': 5 }))],
                              { conceptos: ['transferencias'] });
    igual(Object.keys(r.conceptos), ['transferencias']);
    const t = H.porClienteMes([dia('2024-03-01', tr({ 'ALFA': 5 }))], { conceptos: [] });
    igual(Object.keys(t.conceptos), H.CONCEPTOS, 'una lista vacía trae los tres:');
  });

  prueba('H10 un cero no crea una fila', function () {
    // El agregado guarda ceros de días sin movimiento de ese cliente. Si cada
    // cero abriera fila, el informe tendría cientos de clientes en cero.
    const r = H.porClienteMes([dia('2024-03-01', tr({ 'ALFA': 0, 'BETA': 3 }))]);
    igual(nombres(r, 'transferencias'), ['BETA']);
  });

  prueba('H11 un nombre vacío no entra', function () {
    const r = H.porClienteMes([dia('2024-03-01', tr({ '': 9, '  ': 4, 'BETA': 3 }))]);
    igual(totales(r, 'transferencias'), [['BETA', 3]]);
  });

  /* Devoluciones: el area las pidio junto a los otros tres el 18-dic-2026.
     El dato ya estaba guardado en los blobs; lo que faltaba era mostrarlo. */
  prueba('H16 devoluciones entran y cuentan por ORIGEN', function () {
    const r = H.porClienteMes([
      dia('2024-03-01', { devoluciones: { clienteOrigen: { 'CAROZZI': 40 },
                                          clienteDestino: { 'REDTEC S A': 40 } } })
    ]);
    igual(nombres(r, 'devoluciones'), ['CAROZZI'], 'una devolucion vuelve DESDE el cliente:');
    igual(r.conceptos.devoluciones.total, 40);
    cierto(H.CONCEPTOS.indexOf('devoluciones') >= 0, 'devoluciones esta en la lista por omision');
  });

  prueba('H17 los cuatro conceptos salen en la misma llamada', function () {
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'CAROZZI': 10 })),
      dia('2024-03-01', dv({ 'CAROZZI': 20 })),
      dia('2024-03-01', em({ 'CAROZZI': 30 })),
      dia('2024-03-01', { retiros: { clienteOrigen: { 'CAROZZI': 40 }, clienteDestino: {} } })
    ]);
    igual(Object.keys(r.conceptos).sort(),
          ['devoluciones', 'emisiones', 'retiros', 'transferencias']);
    igual([r.conceptos.transferencias.total, r.conceptos.devoluciones.total,
           r.conceptos.emisiones.total, r.conceptos.retiros.total], [10, 20, 30, 40]);
  });

  /* LA LLAVE ES UNA SOLA PARA TODOS LOS CONCEPTOS. Desde que la pantalla puede
     sumar varios, un mapa de llaves por concepto partiria al mismo cliente en
     dos filas al combinarlos. */
  prueba('H18 la ambiguedad de UN concepto separa en TODOS', function () {
    const r = H.porClienteMes([
      // En transferencias DEMARIA SA viene sola: por si misma se agruparia
      // bajo la base "DEMARIA".
      dia('2024-03-01', tr({ 'DEMARIA SA': 10 })),
      // Pero en emisiones aparece ademas DEMARIA LTDA, que es otra razon
      // social. Con un mapa por concepto, la de transferencias quedaria bajo
      // "DEMARIA" y la de emisiones bajo "DEMARIA SA": dos filas, un cliente.
      dia('2024-03-01', em({ 'DEMARIA SA': 5, 'DEMARIA LTDA': 7 }))
    ]);
    const t = r.conceptos.transferencias.clientes;
    igual(t.length, 1);
    igual(t[0].llave, 'DEMARIA SA', 'la llave de transferencias mira tambien los otros conceptos:');
    const e = r.conceptos.emisiones.clientes.map(x => x.llave).sort();
    igual(e, ['DEMARIA LTDA', 'DEMARIA SA']);
    // La misma llave en los dos conceptos es lo que permite sumarlos sin
    // partir al cliente.
    cierto(t[0].llave === 'DEMARIA SA' && e.indexOf('DEMARIA SA') >= 0,
           'la llave calza entre conceptos');
  });

  prueba('H19 sin ambiguedad en ningun concepto, se agrupa igual que antes', function () {
    const r = H.porClienteMes([
      dia('2024-03-01', tr({ 'PERNORD RICARD CHILE S A': 10 })),
      dia('2024-03-01', em({ 'PERNORD RICARD CHILE': 5 }))
    ]);
    igual(r.conceptos.transferencias.clientes[0].llave, 'PERNORD RICARD CHILE');
    igual(r.conceptos.emisiones.clientes[0].llave, 'PERNORD RICARD CHILE');
  });

  prueba('H20 pedir un solo concepto no arrastra los nombres de los otros', function () {
    // Con `conceptos` acotado, el mapa de llaves se arma solo con lo pedido:
    // de lo contrario el informe de un concepto cambiaria segun lo que haya
    // en otro que nadie pidio.
    const dias = [
      dia('2024-03-01', tr({ 'DEMARIA SA': 10 })),
      dia('2024-03-01', em({ 'DEMARIA SA': 5, 'DEMARIA LTDA': 7 }))
    ];
    const r = H.porClienteMes(dias, { conceptos: ['transferencias'] });
    igual(r.conceptos.transferencias.clientes[0].llave, 'DEMARIA');
  });

  prueba('H12 fusionar suma dos tramos', function () {
    // La pantalla pide por trimestres: los tramos se juntan con esta regla y
    // no con una copia hecha en el navegador.
    const a = H.porClienteMes([dia('2024-03-01', tr({ 'ALFA': 5, 'BETA': 1 }))]);
    // El segundo tramo PISA un mes del primero a propósito: dos trimestres
    // seguidos comparten el mes del borde, y si se pisa en vez de sumar el
    // informe pierde justo ahí sin avisar.
    const b = H.porClienteMes([dia('2024-03-31', tr({ 'ALFA': 2 })),
                               dia('2024-06-01', tr({ 'ALFA': 7 }))]);
    const r = H.fusionar(a, b);
    igual(totales(r, 'transferencias'), [['ALFA', 14], ['BETA', 1]]);
    igual(r.conceptos.transferencias.clientes[0].meses, { '2024-03': 7, '2024-06': 7 },
          'el mes compartido se SUMA:');
    igual(r.meses, ['2024-03', '2024-06']);
  });

  prueba('H13 fusionar con nada devuelve lo que había', function () {
    const a = H.porClienteMes([dia('2024-03-01', tr({ 'ALFA': 5 }))]);
    igual(totales(H.fusionar(a, null), 'transferencias'), [['ALFA', 5]]);
    igual(H.fusionar(null, null).conceptos, {});
  });

  prueba('H14 la llave ignora acentos, puntos y mayúsculas', function () {
    igual(H.llaveCliente('Compañía  Cervecerías   S.A.'), 'COMPANIA CERVECERIAS');
    igual(H.llaveCliente(''), '');
    igual(H.llaveCliente(null), '');
  });

  prueba('H15 una forma societaria suelta se reconoce igual', function () {
    // Redlink la escribe "S A C", "S.A.C." y "SAC": las tres son la misma.
    igual(H.partirNombre('EXPORTADORA X S A C').forma, 'SAC');
    igual(H.partirNombre('EXPORTADORA X S.A.C.').forma, 'SAC');
    igual(H.partirNombre('EXPORTADORA X SAC').base, 'EXPORTADORA X');
  });

  prueba('H16 un nombre que es SOLO la forma no se vacía', function () {
    // Si se le quitara la forma quedaría llave vacía y la fila desaparecería.
    const r = H.porClienteMes([dia('2024-03-01', tr({ 'SPA': 4 }))]);
    igual(totales(r, 'transferencias'), [['SPA', 4]]);
  });

  return { ok, fallos };
}

const MUTACIONES = [
  ['M01 emisiones cuentan por origen',        /emisiones: 'clienteDestino'/, "emisiones: 'clienteOrigen'"],
  ['M02 retiros cuentan por destino',         /retiros: 'clienteOrigen'/, "retiros: 'clienteDestino'"],
  ['M03 transferencias cuentan por destino',  /transferencias: 'clienteOrigen',/, "transferencias: 'clienteDestino',"],
  ['M04 no se agrupan las grafias',           /out\[p\.nombre\] = cuantas > 1 \? p\.nombre : p\.base;/, 'out[p.nombre] = p.nombre;'],
  ['M05 se agrupa aunque sea ambiguo',        /out\[p\.nombre\] = cuantas > 1 \? p\.nombre : p\.base;/, 'out[p.nombre] = p.base;'],
  ['M07 devoluciones cuentan por destino',    /devoluciones: 'clienteOrigen'/, "devoluciones: 'clienteDestino'"],
  ['M08 devoluciones fuera de la lista',      /'emisiones', 'devoluciones'\]/, "'emisiones']"],
  // Reproduce el comportamiento ANTERIOR: un mapa de llaves por concepto. Es
  // la mutacion que importa, porque no revienta — devuelve un informe que se
  // ve bien y parte al mismo cliente en dos filas al sumar conceptos.
  ['M09 cada concepto arma su propio mapa de llaves',
   /const filas = porConcepto\[concepto\];/,
   'const filas = porConcepto[concepto];\n    const llaves = llavesDe(filas.map(function (f) { return f.nombre; }));'],
  ['M10 el mapa de llaves ignora los otros conceptos', /todosLosNombres\.push\(nombre\);/, ';'],
  ['M06 el orden va de menor a mayor',        /return b\.total - a\.total \|\| a\.cliente\.localeCompare\(b\.cliente\);/, 'return a.total - b.total || a.cliente.localeCompare(b.cliente);'],
  ['M07 sin desempate alfabetico',            /return b\.total - a\.total \|\| a\.cliente\.localeCompare\(b\.cliente\);/, 'return b.total - a.total;'],
  ['M08 el nombre visible es el alfabetico',  /return g\._grafias\[b\] - g\._grafias\[a\] \|\| a\.localeCompare\(b\);/, 'return a.localeCompare(b);'],
  ['M09 los meses no se ordenan',             /meses: Object\.keys\(meses\)\.sort\(\)/, 'meses: Object.keys(meses)'],
  ['M10 un cero abre fila',                   /if \(!v\) return;\n        filas\.push/, 'filas.push'],
  ['M11 la forma se saca siempre, aunque vacie', /for \(let k = Math\.min\(3, partes\.length - 1\); k >= 1; k--\)/, 'for (let k = Math.min(3, partes.length); k >= 1; k--)'],
  ['M12 los acentos no se normalizan',        /\.normalize\('NFD'\)\.replace\(\/\[\\u0300-\\u036f\]\/g, ''\)/, ''],
  ['M13 los puntos no se limpian',            /\.replace\(\/\\\.\/g, ' '\)/, ''],
  ['M14 fusionar pisa los meses en vez de sumar', /g\.meses\[m\] = \(g\.meses\[m\] \|\| 0\) \+ c\.meses\[m\];/, 'g.meses[m] = c.meses[m];'],
  ['M15 fusionar no suma los totales',        /g\.total \+= c\.total;/, ''],
  ['M16 pedir un concepto trae los tres',     /const quiero = Array\.isArray\(o\.conceptos\) && o\.conceptos\.length \? o\.conceptos : CONCEPTOS;/, 'const quiero = CONCEPTOS;'],
  ['M17 el detalle se lee del lado fijo',     /const mapa = \(d\.detalle\[concepto\] \|\| \{\}\)\[lado\] \|\| \{\};/, "const mapa = (d.detalle[concepto] || {})['clienteOrigen'] || {};"]
];

async function mutar() {
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(FUENTE)) { noAplican.push(nombre); continue; }
    let r;
    try { r = correr(compilar(FUENTE.replace(busca, pone))); }
    catch (e) { muertas++; continue; }          // ni compila: también muere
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
