#!/usr/bin/env node
// ============================================================================
//  scripts/test-planillas-walmart.js
//
//  Pruebas de api/shared/planillas-walmart.js, con arnés de mutaciones.
//
//  Lo que protegen: la secuencia de apariciones de una cita en los reportes de
//  Walmart. Es el único lugar donde queda escrito que el 10-07 decían 9 y el
//  14-07 decían 20. El archivo de Walmart no guarda historia y el de mañana
//  reemplaza al de hoy: si esto se pierde o se ordena mal, la pregunta "¿desde
//  cuándo lo sabíamos?" deja de tener respuesta y no hay de dónde recuperarla.
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'api', 'shared', 'planillas-walmart.js');
const FUENTE = fs.readFileSync(RUTA, 'utf8');

process.env.PLANILLAS_STORAGE_CONN = process.env.PLANILLAS_STORAGE_CONN || 'FALSA';

let ESCRITO = [];
let LEER = {};                       // ruta -> texto del blob
function blobQueGuarda() {
  return { BlobServiceClient: { fromConnectionString: function () {
    return { getContainerClient: function () {
      return {
        createIfNotExists: async function () {},
        getAppendBlobClient: function (ruta) {
          return { createIfNotExists: async function () {},
                   appendBlock: async function (b) { ESCRITO.push({ ruta: ruta, bloque: b }); } };
        },
        getBlobClient: function (ruta) {
          return { download: async function () {
            if (!(ruta in LEER)) { const e = new Error('BlobNotFound'); e.statusCode = 404; throw e; }
            return { readableStreamBody: [Buffer.from(LEER[ruta], 'utf8')] };
          } };
        }
      };
    } };
  } } };
}
function blobQueFalla() {
  return { BlobServiceClient: { fromConnectionString: function () {
    return { getContainerClient: function () {
      return { createIfNotExists: async function () { throw new Error('AuthorizationFailure'); } };
    } };
  } } };
}

function compilar(fuente, blobFalso) {
  const m = new Module(RUTA, null);
  m.filename = RUTA;
  m.paths = Module._nodeModulePaths(path.dirname(RUTA));
  const propio = Module.prototype.require.bind(m);
  const falso = blobFalso || blobQueGuarda();
  m.require = function (p) { return /storage-blob/.test(p) ? falso : propio(p); };
  m._compile(fuente, RUTA);
  return m.exports;
}

let ok = 0, fallos = [];
const pendientes = [];
function prueba(n, fn) { try { fn(); ok++; } catch (e) { fallos.push(n + ' -> ' + (e && e.message ? e.message : String(e))); } }
function pruebaAsync(n, fn) { pendientes.push([n, fn]); }
function igual(a, b, m) { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error((m || '') + ' esperaba ' + y + ' y vino ' + x); }
function cierto(v, m) { if (!v) throw new Error(m || 'esperaba verdadero'); }
function falso(v, m) { if (v) throw new Error(m || 'esperaba falso'); }

// Una aparición ya armada, como la devuelve armarFila.
const ap = (dia, cita, extra) => Object.assign({
  ts: dia + 'T10:00:00.000Z', dia: dia, archivo: 'r-' + dia + '.xlsx', quien: 'mmejias',
  cita: cita, po: '8651142003', rut: '92091000-9', cliente: 'UNILEVER CHILE LIMITADA',
  cd: '6009', recepcion: '1', fecha: dia, total: 20, malos: 0, canje: 20,
  folio: 4149330, bandeja: 'porConfirmar'
}, extra || {});

async function correr(S, fuente) {
  pendientes.length = 0;
  ok = 0; fallos = [];
  ESCRITO = []; LEER = {};

  /* ---- armarFila: lo que entra al archivo ------------------------------ */

  prueba('P01 una fila del reporte queda con las columnas que sirven', function () {
    const f = S.armarFila({ cita: '42751929', po: '8651142003', rut: '92091000-9',
      cliente: 'UNILEVER', cd: '6009', recepcion: '7703', fecha: '2026-11-10',
      total: 20, malos: 2, canje: 18, folio: 4149330, bandeja: 'porConfirmar' },
      { ts: '2026-11-11T12:30:00.000Z', archivo: 'rep.xlsx', quien: 'mmejias' });
    igual(f.dia, '2026-11-11', 'el día sale del ts');
    igual([f.cita, f.po, f.cd, f.total, f.malos, f.canje], ['42751929', '8651142003', '6009', 20, 2, 18]);
    igual([f.folio, f.bandeja], [4149330, 'porConfirmar'], 'lo que resolvió el cruce');
    igual(f.archivo, 'rep.xlsx');
  });

  prueba('P02 sin ts se usa la hora de ahora y el día cuadra con ella', function () {
    const f = S.armarFila({ cita: '42751929' }, {});
    igual(f.dia, String(f.ts).slice(0, 10), 'el día tiene que salir del mismo ts');
    cierto(/^\d{4}-\d{2}-\d{2}T/.test(f.ts), 'el ts tiene que ser ISO');
  });

  prueba('P03 una cantidad ausente queda en 0, no en null', function () {
    const f = S.armarFila({ cita: '42751929' }, {});
    igual([f.total, f.malos, f.canje], [0, 0, 0]);
  });

  prueba('P04 el folio ausente queda en null y NO en 0', function () {
    // Un 0 acá se leería como "folio 0", que es un folio. null es "no sabemos".
    const f = S.armarFila({ cita: '42751929' }, {});
    igual(f.folio, null, 'folio');
  });

  prueba('P05 un objeto en una columna no se escribe como [object Object]', function () {
    const f = S.armarFila({ cita: '42751929', cliente: { a: 1 }, total: { b: 2 } }, {});
    igual([f.cliente, f.total], ['', 0]);
  });

  prueba('P06 un texto larguísimo se corta', function () {
    const f = S.armarFila({ cita: '42751929', cliente: 'x'.repeat(500) }, {});
    cierto(f.cliente.length <= 120, 'quedó en ' + f.cliente.length);
  });

  prueba('P07 los saltos de línea se limpian: una fila es una línea del jsonl', function () {
    const f = S.armarFila({ cita: '42751929', cliente: 'UNI\nLEVER\tS.A.' }, {});
    falso(/[\n\t]/.test(f.cliente), 'quedó ' + JSON.stringify(f.cliente));
  });

  prueba('P08 una cantidad decimal se redondea a entero', function () {
    igual(S.armarFila({ cita: '42751929', total: 19.6 }, {}).total, 20);
  });

  /* ---- registrar -------------------------------------------------------- */

  pruebaAsync('P09 se escriben las filas con cita y se descartan las otras', async function () {
    const r = await S.registrar([{ cita: '42751929', total: 5 }, { cita: 'xx', total: 9 },
                                 { total: 3 }, null], { ts: '2026-11-11T10:00:00.000Z' });
    igual([r.ok, r.escritos], [true, 1], 'sólo la cita válida');
    igual(ESCRITO.length, 1, 'un appendBlock');
    igual(ESCRITO[0].ruta, 'planillas/2026-11.jsonl');
  });

  pruebaAsync('P10 cada fila es una línea de JSON que se puede volver a leer', async function () {
    await S.registrar([{ cita: '42751929' }, { cita: '42751936' }], { ts: '2026-11-11T10:00:00.000Z' });
    const lineas = ESCRITO[0].bloque.split('\n').filter(Boolean);
    igual(lineas.length, 2, 'dos líneas');
    igual(JSON.parse(lineas[1]).cita, '42751936');
    cierto(/\n$/.test(ESCRITO[0].bloque), 'el bloque tiene que cerrar con salto');
  });

  pruebaAsync('P11 filas de meses distintos van a archivos distintos', async function () {
    await S.registrar([{ cita: '42751929' }], { ts: '2026-10-31T23:00:00.000Z' });
    await S.registrar([{ cita: '42751936' }], { ts: '2026-11-01T01:00:00.000Z' });
    igual(ESCRITO.map(e => e.ruta), ['planillas/2026-10.jsonl', 'planillas/2026-11.jsonl']);
  });

  pruebaAsync('P12 sin filas útiles no se toca el blob', async function () {
    const r = await S.registrar([], {});
    igual([r.ok, r.escritos, ESCRITO.length], [true, 0, 0]);
  });

  pruebaAsync('P13 un reporte absurdamente grande se acota', async function () {
    const muchas = [];
    for (let i = 0; i < S.MAX_FILAS + 50; i++) muchas.push({ cita: '4275' + String(1000 + (i % 9000)) });
    const r = await S.registrar(muchas, { ts: '2026-11-11T10:00:00.000Z' });
    cierto(r.escritos <= S.MAX_FILAS, 'escribió ' + r.escritos);
  });

  pruebaAsync('P14 si el blob falla, registrar NO lanza: avisa y devuelve el motivo', async function () {
    const T = compilar(FUENTE_ACTUAL, blobQueFalla());
    const r = await T.registrar([{ cita: '42751929' }], { ts: '2026-11-11T10:00:00.000Z' });
    igual(r.ok, false, 'ok');
    cierto(/AuthorizationFailure/.test(r.motivo), 'motivo: ' + r.motivo);
  });

  pruebaAsync('P14b sin filas y sin almacenamiento, no guardar nada no es un fallo', async function () {
    // Importa el orden: primero "no hay nada que escribir", después "no hay
    // dónde escribir". Al revés, un cruce sin citas nuevas aparecería en
    // pantalla como un problema de almacenamiento que no existe.
    const antes = process.env.PLANILLAS_STORAGE_CONN;
    const otros = ['CONFIRMACIONES_STORAGE_CONN', 'BLOB_CONNECTION_STRING',
                   'OS_STORAGE_CONN', 'ANDEN_STORAGE_CONN'];
    const guardados = otros.map(k => process.env[k]);
    delete process.env.PLANILLAS_STORAGE_CONN;
    otros.forEach(k => { delete process.env[k]; });
    try {
      const T = compilar(FUENTE_ACTUAL);
      falso(T.hayStorage(), 'el módulo tiene que verse sin almacenamiento');
      igual(await T.registrar([], {}), { ok: true, escritos: 0, motivo: '' }, 'sin filas');
      const r = await T.registrar([{ cita: '42751929' }], { ts: '2026-11-11T10:00:00.000Z' });
      igual(r.ok, false, 'con filas y sin almacenamiento SÍ es un fallo');
    } finally {
      process.env.PLANILLAS_STORAGE_CONN = antes;
      otros.forEach((k, i) => { if (guardados[i] !== undefined) process.env[k] = guardados[i]; });
    }
  });

  /* ---- leerMes ---------------------------------------------------------- */

  pruebaAsync('P15 un mes que no existe todavía se lee como vacío', async function () {
    igual(await S.leerMes('2020-01'), []);
  });

  pruebaAsync('P16 una línea corrupta no bota el mes entero', async function () {
    LEER['planillas/2026-11.jsonl'] =
      JSON.stringify(ap('2026-11-10', '42751929')) + '\n{roto\n' +
      JSON.stringify(ap('2026-11-11', '42751936')) + '\n';
    const f = await S.leerMes('2026-11');
    igual(f.length, 2, 'las dos buenas');
  });

  /* ---- apariciones ------------------------------------------------------ */

  prueba('P17 las apariciones salen de la más nueva a la más vieja', function () {
    const a = S.apariciones([ap('2026-07-10', '42510877'), ap('2026-07-14', '42510877'),
                             ap('2026-07-12', '42510877')], []);
    igual(a.map(x => x.dia), ['2026-07-14', '2026-07-12', '2026-07-10']);
  });

  prueba('P18 el mismo archivo con los mismos números es UNA aparición', function () {
    // Dos personas suben el mismo reporte y ninguna sabe de la otra.
    const f = ap('2026-11-11', '42751929');
    igual(S.apariciones([f, JSON.parse(JSON.stringify(f))], []).length, 1);
  });

  prueba('P19 el mismo archivo con otra cantidad son DOS apariciones', function () {
    // Esto es un cambio real, no un duplicado: no se puede perder.
    const a = ap('2026-11-11', '42751929');
    const b = ap('2026-11-11', '42751929', { canje: 9 });
    igual(S.apariciones([a, b], []).length, 2);
  });

  prueba('P19b dos reportes distintos del mismo día son DOS apariciones', function () {
    // El reporte de Walmart llega más de una vez al día. Que dos archivos
    // digan lo mismo no es un duplicado: son dos veces que lo dijeron, y la
    // trazabilidad muestra el nombre del archivo de cada una.
    const a = ap('2026-11-11', '42751929', { archivo: 'mañana.xlsx', ts: '2026-11-11T09:00:00.000Z' });
    const b = ap('2026-11-11', '42751929', { archivo: 'tarde.xlsx',  ts: '2026-11-11T17:00:00.000Z' });
    igual(S.apariciones([a, b], []).map(x => x.archivo), ['tarde.xlsx', 'mañana.xlsx']);
  });

  prueba('P20 pedir unas citas deja fuera las demás', function () {
    const a = S.apariciones([ap('2026-11-11', '42751929'), ap('2026-11-11', '42751936')], ['42751936']);
    igual(a.map(x => x.cita), ['42751936']);
  });

  prueba('P21 sin citas pedidas vienen todas', function () {
    igual(S.apariciones([ap('2026-11-11', '42751929'), ap('2026-11-11', '42751936')], []).length, 2);
  });

  prueba('P22 una fila sin cita válida no entra', function () {
    igual(S.apariciones([ap('2026-11-11', 'xx'), { cita: '42751929' }, null], []).length, 1);
  });

  prueba('P23 dos citas del mismo día salen en orden estable', function () {
    const a = S.apariciones([ap('2026-11-11', '42751936'), ap('2026-11-11', '42751929')], []);
    igual(a.map(x => x.cita), ['42751929', '42751936'], 'desempate por cita');
  });

  prueba('P23b manda la fecha de recepción del reporte, no cuándo se subió', function () {
    // El 19-nov-2026 se cargaron los dos reportes de la cita 42768970 de
    // CAMBIASO fuera de orden: el del 17 a las 14:06 y el del 16 a las 16:53.
    // Ordenando por el día de carga, "lo último que dijo Walmart" resultaba ser
    // el del 16 —donde los 31 pallets venían rechazados— y la alarma marcaba
    // "sobran 8" sobre una cita que estaba correcta.
    const del16 = ap('2026-11-19', '42768970', { fecha: '2026-11-16', archivo: 'Reporte-RedTec14.xlsx',
                                                 ts: '2026-11-19T16:53:17.088Z',
                                                 total: 54, malos: 31, canje: 23 });
    const del17 = ap('2026-11-19', '42768970', { fecha: '2026-11-17', archivo: 'Reporte-RedTec15.xlsx',
                                                 ts: '2026-11-19T14:06:53.225Z',
                                                 total: 31, malos: 0, canje: 31 });
    const a = S.apariciones([del16, del17], []);
    igual(a.map(x => x.fecha), ['2026-11-17', '2026-11-16'], 'primero la recepción más nueva');
    igual(a[0].canje, 31, 'y es la que la alarma toma como lo último declarado');
  });

  prueba('P23c una fila sin fecha se ordena por el día de carga', function () {
    // Las filas guardadas antes de que existiera `fecha` no pueden caerse de la
    // lista ni irse todas al final. El respaldo es `dia`, que está en la misma
    // escala YYYY-MM-DD, así que la comparación no mezcla formatos.
    const vieja = ap('2026-11-10', '42751929', { fecha: '' });
    const nueva = ap('2026-11-12', '42751929', { fecha: '', canje: 7 });
    igual(S.apariciones([vieja, nueva], []).map(x => x.dia), ['2026-11-12', '2026-11-10']);
    igual(S.cuando(vieja), '2026-11-10', 'cae al día de carga');
    igual(S.cuando({}), '', 'y sin nada no inventa una fecha');
  });

  prueba('P23d dos cargas de la misma recepción desempatan por hora', function () {
    const temprano = ap('2026-11-19', '42751929', { fecha: '2026-11-17', archivo: 'a.xlsx',
                                                    ts: '2026-11-19T09:00:00.000Z', canje: 10 });
    const tarde    = ap('2026-11-19', '42751929', { fecha: '2026-11-17', archivo: 'b.xlsx',
                                                    ts: '2026-11-19T17:00:00.000Z', canje: 12 });
    igual(S.apariciones([temprano, tarde], []).map(x => x.archivo), ['b.xlsx', 'a.xlsx']);
  });

  /* ---- cambios: el caso que trajo logística ----------------------------- */

  prueba('P24 Walmart dijo 9 y después 20: queda escrito el salto', function () {
    const c = S.cambios(S.apariciones([
      ap('2026-07-10', '42510877', { total: 9, canje: 9 }),
      ap('2026-07-14', '42510877', { total: 20, canje: 20 })], []));
    igual(c.length, 1);
    igual([c[0].de, c[0].a, c[0].canjeAntes, c[0].canjeAhora, c[0].diferencia],
          ['2026-07-10', '2026-07-14', 9, 20, 11]);
  });

  prueba('P24b el salto se informa con las fechas de recepción', function () {
    // Es el caso real de MOLINO PUENTE ALTO, cita 42766335: Walmart declaró 24
    // el 17 y 28 el 18, y los dos reportes se cargaron el mismo 19. Si el aviso
    // dijera "19 → 19" no se entendería nada.
    const c = S.cambios(S.apariciones([
      ap('2026-11-19', '42766335', { fecha: '2026-11-17', total: 24, canje: 24,
                                     archivo: 'r15.xlsx', ts: '2026-11-19T10:00:00.000Z' }),
      ap('2026-11-19', '42766335', { fecha: '2026-11-18', total: 28, canje: 28,
                                     archivo: 'r16.xlsx', ts: '2026-11-19T10:00:01.000Z' })
    ], []));
    igual(c.length, 1);
    igual([c[0].de, c[0].a], ['2026-11-17', '2026-11-18'], 'y no el 19, que es cuándo se cargaron');
    igual(c[0].diferencia, 4);
  });

  prueba('P25 la misma cantidad en dos reportes NO es un cambio', function () {
    igual(S.cambios(S.apariciones([ap('2026-11-10', '42751929'), ap('2026-11-11', '42751929')], [])), []);
  });

  prueba('P26 bajar la cantidad también es un cambio, con diferencia negativa', function () {
    const c = S.cambios(S.apariciones([
      ap('2026-11-10', '42751929', { total: 20, canje: 20 }),
      ap('2026-11-11', '42751929', { total: 9, canje: 9 })], []));
    igual([c.length, c[0].diferencia], [1, -11]);
  });

  prueba('P27 tres apariciones dan dos cambios, en el orden en que pasaron', function () {
    const c = S.cambios(S.apariciones([
      ap('2026-11-09', '42751929', { total: 5, canje: 5 }),
      ap('2026-11-10', '42751929', { total: 12, canje: 12 }),
      ap('2026-11-11', '42751929', { total: 20, canje: 20 })], []));
    igual(c.map(x => [x.de, x.a, x.diferencia]),
          [['2026-11-10', '2026-11-11', 8], ['2026-11-09', '2026-11-10', 7]], 'el más nuevo primero');
  });

  prueba('P28 cambia el total pero no el canje: también se reporta', function () {
    // Walmart puede mover rechazados sin mover el canje; el par entero importa.
    const c = S.cambios(S.apariciones([
      ap('2026-11-10', '42751929', { total: 20, malos: 0, canje: 20 }),
      ap('2026-11-11', '42751929', { total: 22, malos: 2, canje: 20 })], []));
    igual([c.length, c[0].totalAntes, c[0].totalAhora, c[0].diferencia], [1, 20, 22, 0]);
  });

  prueba('P28b cambia el canje pero no el total: también se reporta', function () {
    // Mismo total de 20, pero Walmart movió 2 a rechazados: lo que vamos a
    // confirmar cambió de 20 a 18 sin que el total se moviera un pallet.
    const c = S.cambios(S.apariciones([
      ap('2026-11-10', '42751929', { total: 20, malos: 0, canje: 20 }),
      ap('2026-11-11', '42751929', { total: 20, malos: 2, canje: 18 })], []));
    igual([c.length, c[0].canjeAntes, c[0].canjeAhora, c[0].diferencia], [1, 20, 18, -2]);
  });

  prueba('P29 dos citas distintas no se mezclan entre ellas', function () {
    const c = S.cambios(S.apariciones([
      ap('2026-11-10', '42751929', { total: 9, canje: 9 }),
      ap('2026-11-11', '42751936', { total: 20, canje: 20 })], []));
    igual(c, [], 'cada cita es su propia historia');
  });

  prueba('P30 una sola aparición no genera cambios', function () {
    igual(S.cambios(S.apariciones([ap('2026-11-11', '42751929')], [])), []);
  });

  /* ---- meses ------------------------------------------------------------ */

  prueba('P31 los meses recientes incluyen el actual y van del viejo al nuevo', function () {
    igual(S.mesesRecientes('2026-11-11', 3), ['2026-09', '2026-10', '2026-11']);
  });

  prueba('P32 el salto de año no se rompe', function () {
    igual(S.mesesRecientes('2026-01-15', 3), ['2025-11', '2025-12', '2026-01']);
  });

  /* ---- varios ----------------------------------------------------------- */

  prueba('P33 una cita es de ocho dígitos y nada más', function () {
    igual([S.esCita('42751929'), S.esCita('4275192'), S.esCita('427519299'),
           S.esCita(' 42751929 '), S.esCita('4275192a'), S.esCita(null)],
          [true, false, false, true, false, false]);
  });

  prueba('P34 un 404 del blob se distingue de un error de permisos', function () {
    const e404 = new Error('x'); e404.statusCode = 404;
    cierto(S.esNoExiste(e404));
    cierto(S.esNoExiste(new Error('BlobNotFound')));
    falso(S.esNoExiste(new Error('AuthorizationFailure')), 'un 403 NO es "todavía no existe"');
  });

  for (const [n, fn] of pendientes) {
    // Cada prueba asíncrona arranca con el blob limpio: si no, la que corre
    // segunda ve lo que escribió la primera y pasa (o falla) por el motivo
    // equivocado.
    ESCRITO = []; LEER = {};
    try { await fn(); ok++; } catch (e) { fallos.push(n + ' -> ' + (e && e.message ? e.message : String(e))); }
  }
  /* ---- el universo de citas (para el cruce al revés) ------------------ */

  prueba('P40 el universo son las citas sin repetir y ordenadas', function () {
    const u = S.universoCitas([{ cita: '42800002', fecha: '2026-11-10' },
                               { cita: '42800001', fecha: '2026-10-23' },
                               { cita: '42800002', fecha: '2026-11-12' }]);
    igual(u.citas, ['42800001', '42800002']);
    igual(u.total, 2);
  });

  prueba('P41 el piso es la recepción MÁS VIEJA que tenemos guardada', function () {
    // Es un freno: antes de esa fecha no saber nada es ignorancia nuestra, no
    // un incumplimiento de Walmart.
    const u = S.universoCitas([{ cita: '42800002', fecha: '2026-11-10' },
                               { cita: '42800001', fecha: '2026-10-23' }]);
    igual(u.desdeHistoria, '2026-10-23');
  });

  prueba('P42 el piso usa la fecha de recepción, no la de carga', function () {
    // `dia` es cuándo alguien subió el archivo y los reportes no se suben en
    // orden; `fecha` es cuándo Walmart recibió.
    const u = S.universoCitas([{ cita: '42800001', fecha: '2026-11-10', dia: '2026-10-01' }]);
    igual(u.desdeHistoria, '2026-11-10');
  });

  prueba('P43 sin fecha de recepción sirve el día de carga', function () {
    const u = S.universoCitas([{ cita: '42800001', dia: '2026-11-05' }]);
    igual(u.desdeHistoria, '2026-11-05');
  });

  prueba('P44 lo que no es cita no entra al universo', function () {
    const u = S.universoCitas([{ cita: '7', fecha: '2026-01-01' },
                               { cita: '', fecha: '2026-01-02' }, null]);
    igual([u.citas.length, u.desdeHistoria], [0, '']);
  });

  prueba('P45 sin filas no revienta ni inventa piso', function () {
    igual(S.universoCitas(null), { citas: [], desdeHistoria: '', total: 0 });
  });

  prueba('P49 armarFila guarda el serial con hora, y un cero si no viene', function () {
    // El correo al cliente muestra la hora de recepción igual que el formato
    // aprobado; `fecha` la corta al día porque para cruzar basta.
    igual(S.armarFila({ cita: '42800001', cuandoTs: 46347.379953703705 }, {}).cuandoTs,
          46347.379953703705);
    igual(S.armarFila({ cita: '42800001' }, {}).cuandoTs, 0, 'sin el campo, cero');
    igual(S.armarFila({ cita: '42800001', cuandoTs: 'x' }, {}).cuandoTs, 0, 'basura, cero');
    igual(S.armarFila({ cita: '42800001', cuandoTs: -3 }, {}).cuandoTs, 0, 'un serial negativo no existe');
  });

  /* ---- la cobertura: qué días tenemos y cuáles faltan ----------------- */

  const cb = (cita, fecha, archivo, ts) => ({ cita: cita, fecha: fecha, archivo: archivo, ts: ts });

  prueba('P50 agrupa por fecha de RECEPCIÓN y ordena', function () {
    // TRES fechas y en desorden a propósito: con dos, invertir el arreglo y
    // ordenarlo dan el mismo resultado y la prueba no distingue nada.
    const c = S.coberturaPorFecha([cb('42800003', '2026-12-09', 'r3.xlsx', '2026-12-10T09:00:00Z'),
                                   cb('42800001', '2026-12-07', 'r1.xlsx', '2026-12-08T14:06:00Z'),
                                   cb('42800002', '2026-12-08', 'r2.xlsx', '2026-12-09T09:00:00Z')]);
    igual(c.map(function (g) { return g.fecha; }), ['2026-12-07', '2026-12-08', '2026-12-09']);
  });

  prueba('P51 una cita repetida entre archivos cuenta UNA vez en su día', function () {
    // Dos personas pueden subir el mismo reporte, y una cita trae varias filas
    // cuando tiene POs distintas en la misma visita.
    const c = S.coberturaPorFecha([cb('42800001', '2026-12-07', 'r1.xlsx', '2026-12-08T14:06:00Z'),
                                   cb('42800001', '2026-12-07', 'r2.xlsx', '2026-12-09T10:00:00Z'),
                                   cb('42800002', '2026-12-07', 'r1.xlsx', '2026-12-08T14:06:00Z')]);
    igual([c[0].citas, c[0].filas], [2, 3], 'dos citas en tres filas:');
  });

  prueba('P52 nombra todos los archivos que cubren el día, sin repetir', function () {
    const c = S.coberturaPorFecha([cb('42800001', '2026-12-07', 'r2.xlsx', '2026-12-09T10:00:00Z'),
                                   cb('42800002', '2026-12-07', 'r1.xlsx', '2026-12-08T14:06:00Z'),
                                   cb('42800003', '2026-12-07', 'r1.xlsx', '2026-12-08T14:06:00Z')]);
    igual(c[0].archivos, ['r1.xlsx', 'r2.xlsx'], 'ordenados y una vez cada uno:');
  });

  prueba('P53 guarda la primera y la última carga, que no es la fecha del día', function () {
    // Los reportes no se suben en orden: el 19-nov se cargó el del 17 a las
    // 14:06 y el del 16 a las 16:53.
    // El orden de las filas importa para que la prueba muerda: con la carga
    // más nueva PRIMERO, un "asignar siempre" termina dejando la más vieja y
    // acierta por casualidad. Con la más vieja primero, no.
    const c = S.coberturaPorFecha([cb('42800002', '2026-12-07', 'r2.xlsx', '2026-12-08T14:06:00Z'),
                                   cb('42800001', '2026-12-07', 'r1.xlsx', '2026-12-09T10:00:00Z')]);
    igual([c[0].primeraCarga, c[0].ultimaCarga], ['2026-12-08T14:06:00Z', '2026-12-09T10:00:00Z']);
  });

  prueba('P54 sin fecha de recepción sirve el día de carga', function () {
    const c = S.coberturaPorFecha([{ cita: '42800001', dia: '2026-12-07', archivo: 'r.xlsx' }]);
    igual(c.map(function (g) { return g.fecha; }), ['2026-12-07']);
  });

  prueba('P55 lo que no es cita no cuenta como cobertura', function () {
    igual(S.coberturaPorFecha([cb('7', '2026-12-07', 'r.xlsx', ''), null]), []);
    igual(S.coberturaPorFecha(null), []);
  });

  prueba('P56 el interno de deduplicar no se filtra a la respuesta', function () {
    const c = S.coberturaPorFecha([cb('42800001', '2026-12-07', 'r.xlsx', '')]);
    falso('_vistas' in c[0], 'el mapa de vistas es interno y no va en el JSON');
  });

  prueba('P57 los días que faltan salen nombrados', function () {
    const c = S.coberturaPorFecha([cb('42800001', '2026-12-07', 'r.xlsx', ''),
                                   cb('42800002', '2026-12-09', 'r.xlsx', '')]);
    igual(S.diasFaltantes(c, '2026-12-07', '2026-12-10'), ['2026-12-08', '2026-12-10']);
  });

  prueba('P58 sin huecos la lista viene vacía', function () {
    const c = S.coberturaPorFecha([cb('42800001', '2026-12-07', 'r.xlsx', ''),
                                   cb('42800002', '2026-12-08', 'r.xlsx', '')]);
    igual(S.diasFaltantes(c, '2026-12-07', '2026-12-08'), []);
  });

  prueba('P59 los huecos cruzan fin de mes y año bisiesto', function () {
    igual(S.diasFaltantes([], '2024-02-28', '2024-03-01'), ['2024-02-28', '2024-02-29', '2024-03-01']);
    igual(S.diasFaltantes([], '2024-12-31', '2025-01-01'), ['2024-12-31', '2025-01-01']);
  });

  prueba('P60 un rango inválido o al revés no inventa huecos', function () {
    igual(S.diasFaltantes([], 'x', '2026-12-10'), []);
    igual(S.diasFaltantes([], '2026-12-10', '2026-12-07'), []);
  });

  /* ---- los archivos cargados (punto 3 de Juan Carlos) ------------------ */

  const ar = (cita, fecha, archivo, ts, quien) => ({
    cita: cita, fecha: fecha, archivo: archivo, ts: ts, quien: quien || 'mmejias',
    dia: String(ts || '').slice(0, 10) });

  prueba('P70 agrupa por archivo con sus citas y sus filas', function () {
    const r = S.archivosCargados([ar('42800001', '2026-12-07', 'r7.xlsx', '2026-12-08T14:06:00Z'),
                                   ar('42800002', '2026-12-07', 'r7.xlsx', '2026-12-08T14:06:00Z'),
                                   ar('42800002', '2026-12-07', 'r7.xlsx', '2026-12-08T14:06:00Z')]);
    igual(r.length, 1);
    igual([r[0].archivo, r[0].citas, r[0].filas], ['r7.xlsx', 2, 3], 'dos citas en tres filas:');
  });

  prueba('P71 guarda el RANGO de recepción que cubre el archivo', function () {
    // La "fecha interna del documento" de JC: lo que el reporte dice de sí
    // mismo, no cuándo se subió.
    // El orden importa para que la prueba muerda: con la fecha MÁS NUEVA
    // primero, un "asignar sólo la primera vez" acierta por casualidad.
    const r = S.archivosCargados([ar('42800002', '2026-12-05', 'r.xlsx', '2026-12-10T10:00:00Z'),
                                   ar('42800001', '2026-12-07', 'r.xlsx', '2026-12-10T10:00:00Z')]);
    igual([r[0].recepcionDesde, r[0].recepcionHasta], ['2026-12-05', '2026-12-07']);
  });

  prueba('P72 la carga y la recepción son DOS fechas distintas', function () {
    // Un reporte del 17 se sube el 19. Mostrar una sola hace que alguien
    // revise contra su archivo y crea que el dato está mal.
    const r = S.archivosCargados([ar('42800001', '2026-11-17', 'r15.xlsx', '2026-11-19T14:06:00Z')]);
    igual([r[0].recepcionDesde, r[0].primeraCarga], ['2026-11-17', '2026-11-19T14:06:00Z']);
  });

  prueba('P73 la primera y la última carga del mismo archivo', function () {
    // Dos personas suben el mismo reporte sin saber una de la otra.
    const r = S.archivosCargados([ar('42800001', '2026-12-07', 'r.xlsx', '2026-12-08T14:06:00Z', 'ana'),
                                   ar('42800003', '2026-12-07', 'r.xlsx', '2026-12-08T14:10:00Z', 'ana'),
                                   ar('42800002', '2026-12-07', 'r.xlsx', '2026-12-09T09:00:00Z', 'luis')]);
    igual([r[0].primeraCarga, r[0].ultimaCarga], ['2026-12-08T14:06:00Z', '2026-12-09T09:00:00Z']);
    // 'ana' viene en DOS filas: un archivo de verdad trae decenas, así que sin
    // deduplicar la lista sale con el mismo nombre tantas veces como citas.
    igual(r[0].quien, ['ana', 'luis'], 'sin repetir y ordenados');
  });

  prueba('P74 ordena de la carga MÁS NUEVA a la más vieja', function () {
    // Lo último que se subió es lo que alguien viene a revisar.
    const r = S.archivosCargados([ar('42800001', '2026-12-01', 'viejo.xlsx', '2026-12-02T10:00:00Z'),
                                   ar('42800002', '2026-12-09', 'nuevo.xlsx', '2026-12-10T10:00:00Z'),
                                   ar('42800003', '2026-12-05', 'medio.xlsx', '2026-12-06T10:00:00Z')]);
    igual(r.map(function (g) { return g.archivo; }), ['nuevo.xlsx', 'medio.xlsx', 'viejo.xlsx']);
  });

  prueba('P75 un archivo sin nombre igual se lista, nombrado', function () {
    const r = S.archivosCargados([ar('42800001', '2026-12-07', '', '2026-12-08T10:00:00Z')]);
    igual(r.map(function (g) { return g.archivo; }), ['(sin nombre)']);
  });

  prueba('P76 el interno de deduplicar no se filtra a la respuesta', function () {
    const r = S.archivosCargados([ar('42800001', '2026-12-07', 'r.xlsx', '2026-12-08T10:00:00Z')]);
    falso('_vistas' in r[0], 'el mapa de vistas es interno');
  });

  prueba('P77 lo que no es cita no cuenta, y sin filas no revienta', function () {
    igual(S.archivosCargados([ar('7', '2026-12-07', 'r.xlsx', '2026-12-08T10:00:00Z'), null]), []);
    igual(S.archivosCargados(null), []);
  });

  /* ---- el contenido de un reporte (punto 5 de Juan Carlos) ------------- */

  const af = (cita, fecha, archivo, extra) => Object.assign({
    cita: cita, fecha: fecha, archivo: archivo, ts: '2026-12-10T10:00:00Z',
    dia: '2026-12-10', quien: 'mmejias', po: '2851158713', rut: '91438000-6',
    cliente: 'CAMBIASO HNOS S A C', cd: '6020', recepcion: '363653',
    total: 10, malos: 2, canje: 8, folio: 4150412, bandeja: 'porConfirmar' }, extra || {});

  prueba('P80 devuelve s\u00f3lo las filas de ESE archivo', function () {
    const r = S.filasDeArchivo([af('42800001', '2026-12-07', 'r.xlsx'),
                                af('42800002', '2026-12-07', 'r.xlsx'),
                                af('42800003', '2026-12-07', 'otro.xlsx')], 'r.xlsx');
    cierto(r.hallado, 'lo encuentra');
    igual(r.filas.map(f => f.cita), ['42800001', '42800002']);
    igual([r.total, r.citas], [2, 2], 'filas y citas:');
  });

  prueba('P81 el detalle y la tarjeta dicen LO MISMO', function () {
    // Si la tarjeta dijera 3 filas y el detalle mostrara 2, nadie volver\u00eda a
    // creerle a ninguna de las dos. Por eso el resumen sale de
    // `archivosCargados`, no de una cuenta propia.
    const filas = [af('42800001', '2026-12-07', 'r.xlsx'),
                   af('42800001', '2026-12-07', 'r.xlsx', { po: '999' }),
                   af('42800002', '2026-12-06', 'r.xlsx'),
                   af('42800003', '2026-12-06', 'otro.xlsx')];
    const tarjeta = S.archivosCargados(filas).filter(g => g.archivo === 'r.xlsx')[0];
    const det = S.filasDeArchivo(filas, 'r.xlsx');
    igual([det.total, det.citas], [tarjeta.filas, tarjeta.citas], 'filas y citas calzan:');
    igual([det.recepcionDesde, det.recepcionHasta],
          [tarjeta.recepcionDesde, tarjeta.recepcionHasta], 'y el rango de recepci\u00f3n:');
    igual(det.filas.length, tarjeta.filas, 'y hay tantas filas como dice la tarjeta');
  });

  prueba('P82 de la recepci\u00f3n m\u00e1s nueva a la m\u00e1s vieja', function () {
    // TRES fechas: con dos, invertir el arreglo y ordenarlo dan lo mismo y la
    // prueba no muerde.
    const r = S.filasDeArchivo([af('42800001', '2026-12-05', 'r.xlsx'),
                                af('42800002', '2026-12-07', 'r.xlsx'),
                                af('42800003', '2026-12-06', 'r.xlsx')], 'r.xlsx');
    igual(r.filas.map(f => f.fecha), ['2026-12-07', '2026-12-06', '2026-12-05']);
  });

  prueba('P83 dentro de un d\u00eda, por cita y por PO', function () {
    // Las dos filas de una misma visita (dos POs) tienen que quedar juntas.
    const r = S.filasDeArchivo([af('42800009', '2026-12-07', 'r.xlsx', { po: 'B' }),
                                af('42800001', '2026-12-07', 'r.xlsx', { po: 'B' }),
                                af('42800009', '2026-12-07', 'r.xlsx', { po: 'A' })], 'r.xlsx');
    igual(r.filas.map(f => f.cita + ':' + f.po),
          ['42800001:B', '42800009:A', '42800009:B']);
  });

  prueba('P84 suma los pallets del reporte', function () {
    const r = S.filasDeArchivo([af('42800001', '2026-12-07', 'r.xlsx', { total: 10, malos: 2, canje: 8 }),
                                af('42800002', '2026-12-07', 'r.xlsx', { total: 5, malos: 1, canje: 4 })],
                               'r.xlsx');
    igual(r.pallets, { total: 15, malos: 3, canje: 12 });
  });

  prueba('P85 el archivo sin nombre tambi\u00e9n se puede abrir', function () {
    // La tarjeta lo lista como "(sin nombre)": si ac\u00e1 no se tradujera igual,
    // esa fila ser\u00eda la \u00fanica que no se puede abrir.
    const r = S.filasDeArchivo([af('42800001', '2026-12-07', '')], '(sin nombre)');
    cierto(r.hallado, 'lo encuentra igual');
    igual(r.total, 1);
  });

  prueba('P86 lo que no existe no se inventa', function () {
    falso(S.filasDeArchivo([af('42800001', '2026-12-07', 'r.xlsx')], 'otro.xlsx').hallado,
          'un archivo que no est\u00e1');
    falso(S.filasDeArchivo([af('42800001', '2026-12-07', 'r.xlsx')], '').hallado, 'sin nombre');
    igual(S.filasDeArchivo(null, 'r.xlsx').filas, [], 'sin filas no revienta');
  });

  prueba('P87 lo que no es cita no entra, igual que en la tarjeta', function () {
    const r = S.filasDeArchivo([af('42800001', '2026-12-07', 'r.xlsx'),
                                af('7', '2026-12-07', 'r.xlsx')], 'r.xlsx');
    // Hay que mirar LAS FILAS y no s\u00f3lo la cuenta: la cuenta sale de
    // `archivosCargados`, que ya filtra por su lado, as\u00ed que seguir\u00eda diciendo
    // 1 aunque el detalle mostrara la fila mala.
    igual(r.total, 1, 'la cuenta deja fuera la fila sin cita v\u00e1lida');
    igual(r.filas.map(f => f.cita), ['42800001'], 'y la tabla tampoco la muestra');
  });

  return { ok, fallos };
}

let FUENTE_ACTUAL = FUENTE;

const MUTACIONES = [
  ['X70 los archivos no deduplican la cita',       /if \(!g\._vistas\[f\.cita\]\) \{ g\._vistas\[f\.cita\] = 1; g\.citas\+\+; \}\n    const d = cuando\(f\);/, 'g.citas++;\n    const d = cuando(f);'],
  ['X71 los archivos no cuentan las filas',        /    g\.filas\+\+;\n    \/\/ Una cita trae varias filas/, '    // Una cita trae varias filas'],
  ['X72 el rango de recepcion queda al reves',     /if \(!g\.recepcionDesde \|\| d < g\.recepcionDesde\) g\.recepcionDesde = d;/, 'if (!g.recepcionDesde || d > g.recepcionDesde) g.recepcionDesde = d;'],
  ['X73 el fin del rango se queda en el inicio',   /if \(!g\.recepcionHasta \|\| d > g\.recepcionHasta\) g\.recepcionHasta = d;/, 'if (!g.recepcionHasta) g.recepcionHasta = d;'],
  ['X74 la primera carga se pisa con la ultima',   /if \(!g\.primeraCarga \|\| t < g\.primeraCarga\) g\.primeraCarga = t;\n      if \(!g\.ultimaCarga  \|\| t > g\.ultimaCarga\)  g\.ultimaCarga  = t;\n    \}\n    const q = texto\(f\.quien\);/, 'g.primeraCarga = t;\n      if (!g.ultimaCarga  || t > g.ultimaCarga)  g.ultimaCarga  = t;\n    }\n    const q = texto(f.quien);'],
  ['X75 quien subio se repite',                    /if \(q && g\.quien\.indexOf\(q\) < 0\) g\.quien\.push\(q\);/, 'if (q) g.quien.push(q);'],
  ['X76 los archivos salen del mas viejo al mas nuevo', /return String\(y\.ultimaCarga\)\.localeCompare\(String\(x\.ultimaCarga\)\) \|\|/, 'return String(x.ultimaCarga).localeCompare(String(y.ultimaCarga)) ||'],
  ['X77 el interno se filtra al JSON',             /    delete g\._vistas;\n    g\.quien\.sort\(\);/, '    g.quien.sort();'],
  ['X78 un archivo sin nombre se pierde',          /const a = texto\(f\.archivo\) \|\| '\(sin nombre\)';/, 'const a = texto(f.archivo);'],
  ['X79 los archivos aceptan lo que no es cita',   /if \(!f \|\| !esCita\(f\.cita\)\) return;\n    const a = texto\(f\.archivo\)/, 'if (!f) return;\n    const a = texto(f.archivo)'],

  ['X48 el serial con hora no se guarda',          /cuandoTs: \(function \(v\) \{ const n = Number\(v\); return Number\.isFinite\(n\) && n > 0 \? n : 0; \}\)\(\(f \|\| \{\}\)\.cuandoTs\),/, 'cuandoTs: 0,'],
  ['X49 un serial basura entra como NaN',          /return Number\.isFinite\(n\) && n > 0 \? n : 0;/, 'return n;'],

  ['X50 la cobertura no deduplica la cita del día', /if \(!g\._vistas\[f\.cita\]\) \{ g\._vistas\[f\.cita\] = 1; g\.citas\+\+; \}/, 'g.citas++;'],
  ['X51 la cobertura no cuenta las filas',         /    g\.filas\+\+;/, ''],
  ['X52 la cobertura no ordena los días',          /return Object\.keys\(porFecha\)\.sort\(\)\.map/, 'return Object.keys(porFecha).reverse().map'],
  ['X53 el archivo se repite en la lista',         /if \(a && g\.archivos\.indexOf\(a\) < 0\) g\.archivos\.push\(a\);/, 'if (a) g.archivos.push(a);'],
  ['X54 la primera carga queda con la última',     /if \(!g\.primeraCarga \|\| t < g\.primeraCarga\) g\.primeraCarga = t;/, 'g.primeraCarga = t;'],
  ['X55 la última carga queda con la primera',     /if \(!g\.ultimaCarga  \|\| t > g\.ultimaCarga\)  g\.ultimaCarga  = t;/, 'if (!g.ultimaCarga) g.ultimaCarga = t;'],
  ['X56 el mapa interno se filtra al JSON',        /    delete g\._vistas;/, ''],
  ['X57 la cobertura acepta lo que no es cita',    /if \(!f \|\| !esCita\(f\.cita\)\) return;\n    const d = cuando\(f\);/, 'if (!f) return;\n    const d = cuando(f);'],
  ['X58 los huecos no se detectan',                /if \(!hay\[iso\]\) out\.push\(iso\);/, ''],
  ['X59 los huecos salen al reves',                /if \(!hay\[iso\]\) out\.push\(iso\);/, 'if (hay[iso]) out.push(iso);'],
  ['X60 el ultimo dia del rango no se mira',       /  while \(d <= fin\) \{/, '  while (d < fin) {'],

  ['X40 el universo repite las citas',             /set\[String\(f\.cita\)\.trim\(\)\] = 1;/, 'set[String(f.cita).trim() + Math.random()] = 1;'],
  ['X41 el universo no ordena',                    /const citas = Object\.keys\(set\)\.sort\(\);/, 'const citas = Object.keys(set).reverse();'],
  ['X42 el piso queda en la recepción más nueva',  /if \(\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(d\) && \(!desde \|\| d < desde\)\) desde = d;/, "if (/^\\d{4}-\\d{2}-\\d{2}$/.test(d) && (!desde || d > desde)) desde = d;"],
  ['X43 el piso no se calcula',                    /if \(\/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(d\) && \(!desde \|\| d < desde\)\) desde = d;/, ''],
  ['X44 lo que no es cita entra al universo',      /if \(!f \|\| !esCita\(f\.cita\)\) return;\n    set\[String/, 'if (!f) return;\n    set[String'],

  ['X01 el día no sale del ts',                   /dia: String\(ts\)\.slice\(0, 10\)/, "dia: '2026-01-01'"],
  ['X02 las cantidades ausentes quedan en null',  /total: entero\(\(f \|\| \{\}\)\.total\) \|\| 0/, 'total: entero((f || {}).total)'],
  ['X03 el folio ausente queda en 0',             /folio: entero\(\(f \|\| \{\}\)\.folio\)/, 'folio: entero((f || {}).folio) || 0'],
  ['X04 los textos no se acotan',                 /return String\(v\)\.replace\(\/\[\\u0000-\\u001f\]\+\/g, ' '\)\.trim\(\)\.slice\(0, LARGO\);/, 'return String(v);'],
  ['X05 los saltos de línea pasan',               /\.replace\(\/\[\\u0000-\\u001f\]\+\/g, ' '\)/, ''],
  ['X06 un objeto se escribe como objeto',        /if \(typeof v === 'object'\) return '';/, ''],
  ['X07 los decimales no se redondean',           /return Number\.isFinite\(n\) \? Math\.round\(n\) : null;/, 'return Number.isFinite(n) ? n : null;'],
  ['X08 se guardan filas sin cita',               /\.filter\(function \(f\) \{ return esCita\(f\.cita\); \}\)/, ''],
  ['X09 no se acota el tamaño del reporte',       /\.slice\(0, MAX_FILAS\)/, ''],
  ['X10 se escribe aunque no haya nada',          /if \(!fs\.length\) return \{ ok: true, escritos: 0, motivo: '' \};/, ''],
  ['X11 todo va a un solo mes',                   /const m = String\(f\.ts\)\.slice\(0, 7\);/, "const m = '2026-11';"],
  ['X12 las líneas se pegan sin separador',       /const bloque = porMes\[m\]\.join\('\\n'\) \+ '\\n';/, "const bloque = porMes[m].join('');"],
  ['X13 un fallo del blob lanza',                 /\} catch \(e\) \{\n    return \{ ok: false, escritos: 0, motivo:/, '} catch (e) { throw e; return { ok: false, escritos: 0, motivo:'],
  ['X14 una línea corrupta bota el mes',          /try \{ return JSON\.parse\(l\); \} catch \(e\) \{ return null; \}/, 'return JSON.parse(l);'],
  ['X15 un 404 al leer el mes lanza',             /if \(esNoExiste\(e\)\) return \[\];/, ''],
  ['X16 un 403 se trata como "no existe"',        /return !!e && \(e\.statusCode === 404/, 'return !!e && (true'],
  ['X17 las apariciones salen de la vieja a la nueva', /return cuando\(b\)\.localeCompare\(cuando\(a\)\) \|\|/, 'return cuando(a).localeCompare(cuando(b)) ||'],
  ['X17b las apariciones se ordenan por el día de CARGA', /    return cuando\(b\)\.localeCompare\(cuando\(a\)\) \|\|\n           String\(b\.ts \|\| ''\)\.localeCompare\(String\(a\.ts \|\| ''\)\) \|\|/, "    return String(b.ts || '').localeCompare(String(a.ts || '')) ||"],
  ['X17c el desempate por ts desaparece',          /           String\(b\.ts \|\| ''\)\.localeCompare\(String\(a\.ts \|\| ''\)\) \|\|\n           String\(a\.cita\)/, '           String(a.cita)'],
  ['X17d cuando() usa el día de carga primero',    /return String\(\(f && f\.fecha\) \|\| \(f && f\.dia\) \|\| ''\);/, "return String((f && f.dia) || (f && f.fecha) || '');"],
  ['X17e cuando() se queda sin respaldo',          /\|\| \(f && f\.dia\) \|\| ''\);/, "|| '');"],
  ['X17f cambios informa el día de carga',         /out\.push\(\{ cita: c, de: cuando\(a\), a: cuando\(b\),/, 'out.push({ cita: c, de: a.dia, a: b.dia,'],
  ['X18 no hay desempate entre citas del mismo día', /String\(a\.cita\)\.localeCompare\(String\(b\.cita\)\);/, '0;'],
  ['X19 la llave de dedup ignora las cantidades', /const llave = \[f\.cita, f\.archivo, f\.dia, f\.total, f\.malos, f\.canje, f\.recepcion\]\.join\('\|'\);/, "const llave = [f.cita, f.archivo, f.dia].join('|');"],
  ['X20 la llave de dedup ignora el archivo',     /\[f\.cita, f\.archivo, f\.dia, f\.total/, '[f.cita, f.dia, f.total'],
  ['X21 no se deduplica nada',                    /if \(vistas\[llave\]\) return;/, ''],
  ['X22 el filtro por cita no filtra',            /if \(hay && !quiero\[String\(f\.cita\)\]\) return;/, ''],
  ['X23 pedir citas vacías deja todo fuera',      /const hay = Object\.keys\(quiero\)\.length;/, 'const hay = 1;'],
  ['X24 filas sin cita válida entran a apariciones', /if \(!f \|\| !esCita\(f\.cita\)\) return;/, ''],
  ['X25 cambios compara al revés en el tiempo',   /const lista = porCita\[c\]\.slice\(\)\.reverse\(\);/, 'const lista = porCita[c].slice();'],
  ['X26 cambios ignora el total',                 /if \(a\.canje === b\.canje && a\.total === b\.total\) continue;/, 'if (a.canje === b.canje) continue;'],
  ['X27 cambios ignora el canje',                 /if \(a\.canje === b\.canje && a\.total === b\.total\) continue;/, 'if (a.total === b.total) continue;'],
  ['X28 cambios reporta todo como cambio',        /if \(a\.canje === b\.canje && a\.total === b\.total\) continue;\n/, ''],
  ['X29 la diferencia va al revés',               /diferencia: b\.canje - a\.canje/, 'diferencia: a.canje - b.canje'],
  ['X30 cambios mezcla citas distintas',          /\(porCita\[f\.cita\] = porCita\[f\.cita\] \|\| \[\]\)\.push\(f\);/, "(porCita['x'] = porCita['x'] || []).push(f);"],
  ['X31 los cambios salen del más viejo primero', /return out\.sort\(function \(x, y\) \{ return String\(y\.a\)\.localeCompare\(String\(x\.a\)\); \}\);/, 'return out;'],
  ['X32 los meses salen del nuevo al viejo',      /return out\.reverse\(\);/, 'return out;'],
  ['X33 los meses recientes no incluyen el actual', /out\.push\(y \+ '-' \+ String\(m\)\.padStart\(2, '0'\)\);\n    m--;/, "m--;\n    out.push(y + '-' + String(m).padStart(2, '0'));"],
  ['X34 el salto de año no baja el año',          /if \(m < 1\) \{ m = 12; y--; \}/, 'if (m < 1) { m = 12; }'],
  ['X35 una cita de cualquier largo vale',        /const esCita = \(v\) => \/\^\\d\{8\}\$\/\.test/, 'const esCita = (v) => /^\\d+$/.test'],
  ['X36 la cita no se recorta antes de validar',  /: v\)\.trim\(\)\);/, ': v));'],
  ['X40 el detalle no filtra por archivo',        /return f && esCita\(f\.cita\) && \(texto\(f\.archivo\) \|\| '\(sin nombre\)'\) === n;/, 'return !!f;'],
  ['X41 el archivo sin nombre no se traduce',     /\(texto\(f\.archivo\) \|\| '\(sin nombre\)'\) === n/, 'texto(f.archivo) === n'],
  ['X42 el detalle entran filas sin cita',        /return f && esCita\(f\.cita\) && \(texto/, 'return f && (texto'],
  ['X43 el detalle cuenta citas donde van filas', /\{ total: cuantas, filas: orden, pallets: pallets \}/, '{ total: resumen.citas, filas: orden, pallets: pallets }'],
  ['X44 el detalle sale del viejo al nuevo',      /return String\(cuando\(b\)\)\.localeCompare\(String\(cuando\(a\)\)\) \|\|\n           String\(a\.cita\)/, 'return String(cuando(a)).localeCompare(String(cuando(b))) ||\n           String(a.cita)'],
  ['X45 el detalle no desempata por cita',        /String\(a\.cita\)\.localeCompare\(String\(b\.cita\)\) \|\|\n           String\(a\.po \|\| ''\)/, "String(a.po || '')"],
  ['X46 el detalle no desempata por PO',          /\|\|\n           String\(a\.po \|\| ''\)\.localeCompare\(String\(b\.po \|\| ''\)\);/, ';'],
  ['X47 los pallets suman el canje como total',   /a\.total \+= entero\(f\.total\) \|\| 0;/, 'a.total += entero(f.canje) || 0;'],
  ['X48 un archivo que no existe sale hallado',   /  if \(!mias\.length\) return vacio;/, '']
];

async function mutar() {
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(FUENTE)) { noAplican.push(nombre); continue; }
    const mutado = FUENTE.replace(busca, pone);
    if (mutado === FUENTE) { noAplican.push(nombre); continue; }
    FUENTE_ACTUAL = mutado;
    let r;
    try { r = await correr(compilar(mutado), mutado); } catch (e) { muertas++; FUENTE_ACTUAL = FUENTE; continue; }
    FUENTE_ACTUAL = FUENTE;
    if (r.fallos.length) muertas++; else vivas.push(nombre);
  }
  return { vivas, muertas, noAplican, total: MUTACIONES.length };
}

(async function () {
  FUENTE_ACTUAL = FUENTE;
  const r = await correr(compilar(FUENTE), FUENTE);
  console.log('\nPruebas: ' + r.ok + ' pasan, ' + r.fallos.length + ' fallan');
  for (const f of r.fallos) console.log('  FALLA ' + f);
  if (!r.fallos.length || process.argv.indexOf('--mutaciones') >= 0) {
    const m = await mutar();
    console.log('\nMutaciones: ' + m.muertas + ' de ' + m.total + ' mueren');
    for (const n of m.noAplican) console.log('  NO APLICA  ' + n);
    for (const n of m.vivas)     console.log('  SOBREVIVE  ' + n);
    if (m.vivas.length || m.noAplican.length) process.exit(1);
  }
  process.exit(r.fallos.length ? 1 : 0);
})();
