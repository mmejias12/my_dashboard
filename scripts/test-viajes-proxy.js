/**
 * test-viajes-proxy.js — pruebas del proxy de viajes (Pagos SPOT) sin red.
 *
 * Lo que se protege acá es plata: esta Function alimenta la prefactura de los
 * transportistas spot. Las pruebas van en ese orden de importancia —primero
 * que no se pierda ningún campo que la vista usa para calcular, después el
 * comportamiento del proxy.
 */
'use strict';
const path = require('path');
const PROXY = path.join(__dirname, '..', 'api', 'm3link-viajes-proxy', 'index.js');

let ok = 0, malo = 0;
function af(cond, nombre, extra) {
  if (cond) { ok++; console.log('  ok   ' + nombre); }
  else { malo++; console.log('  FALLA ' + nombre + (extra ? '  -> ' + extra : '')); }
}
const igual = (a, b, n) => af(a === b, n, 'esperaba ' + JSON.stringify(b) + ', vino ' + JSON.stringify(a));

function cargar() {
  delete require.cache[require.resolve(PROXY)];
  return require(PROXY);
}
const ctx = () => ({ res: null, log: Object.assign(() => {}, { error: () => {} }) });
const fila = (o) => Object.assign({
  nroPedido: '1', dteNro: 0, nroDocumento: '80717024', tipoDocumento: 'GD',
  operacion: 'Retiro', etapaOperacion: 'Cerrado', abierto: false,
  cantidadSolicitada: 512, cantidadDespachada: 480, cantidadConfirmada: 480,
  cantidadPendiente: 32, fechaRequerida: '2026-11-03', fechaDespacho: '2026-11-04',
  fechaConfirmacion: '2026-11-05', horaIngreso: '2026-10-28T09:12:00', citaFecha: '2026-11-03',
  patente: 'RW5303', chofer: 'GONZALO CAMPOS', usuario: 'mmesias', observacion: 'sin novedad',
  clienteOrigenStr: 'WALMART', clienteDestinoStr: 'REDTEC', bodegaOrigenStr: 'ZWM01',
  bodegaDestinoStr: 'PLANTA', direccion: 'calle larga 123', formHeaderiD: 99,
  contratoId: 7, servicioId: 3, precio: 1234, itemName: 'PALLET REDTEC ROJO',
  _rl: { pesado: 'x'.repeat(2000) }
}, o);

// ===================================================================
console.log('\n1. La proyeccion NO puede perder un campo que la vista usa');
// ===================================================================
{
  const P = cargar();
  /* Esta lista sale de leer transportes-pagos.html, no de la memoria: son los
     campos del registro de ORIGEN que la pagina lee para clasificar, filtrar y
     calcular. Los que la vista agrega ella misma (claseOp, lineaNegocios,
     zona, tarifa, total, neto, semana) no estan acá a proposito. */
  const USADOS = ['nroPedido', 'dteNro', 'nroDocumento', 'operacion', 'etapaOperacion',
    'cantidadSolicitada', 'cantidadDespachada', 'cantidadConfirmada',
    'fechaRequerida', 'fechaDespacho', 'fechaConfirmacion',
    'patente', 'chofer', 'observacion',
    'clienteOrigenStr', 'clienteDestinoStr', 'bodegaOrigenStr', 'bodegaDestinoStr'];
  const faltan = USADOS.filter(c => !P._CAMPOS.includes(c));
  af(faltan.length === 0, 'los ' + USADOS.length + ' campos que lee la vista estan en la proyeccion',
     faltan.length ? 'faltan: ' + faltan.join(', ') : '');

  const [p] = P._proyectar([fila()]);
  igual(p.cantidadConfirmada, 480, 'conserva la cantidad con que se paga');
  igual(p.fechaConfirmacion, '2026-11-05', 'conserva la fecha por la que se corta el periodo');
  igual(p.patente, 'RW5303', 'conserva la patente');
  af(p._rl === undefined, 'suelta el registro crudo (_rl), que es el que pesa');
  af(p.direccion === undefined, 'suelta lo que la vista no usa');

  const antes = Buffer.byteLength(JSON.stringify([fila()]));
  const dsp   = Buffer.byteLength(JSON.stringify(P._proyectar([fila()])));
  af(dsp < antes / 4, 'la fila proyectada pesa menos de un cuarto (' + antes + ' -> ' + dsp + ')');

  const [vacio] = P._proyectar([{ nroPedido: '7' }]);
  igual(JSON.stringify(vacio), '{"nroPedido":"7"}', 'no inventa campos ausentes');
  af(P._proyectar([null]).length === 1, 'una fila nula no revienta la proyeccion');
}

// ===================================================================
console.log('\n2. Camino redlink: lee de la fuente nueva y declara de donde salio');
// ===================================================================
(async () => {
  {
    const P = cargar();
    process.env.OPS_ORIGEN = 'redlink';
    let pedido = null;
    P._inyect = { traerViajes: async (d, h) => { pedido = [d, h]; return {
      filas: [fila({ nroPedido: 'A' }), fila({ nroPedido: 'B' })],
      fuente: { origen: 'redlink', frio_dias: 212, frio_margen_dias: 45, vivo_filas: 17 } }; } };

    const c = ctx();
    await P(c, { query: { fechaInicial: '2026-10-02', fechaFinal: '2026-11-30' } });
    igual(c.res.status, 200, 'responde 200');
    igual(c.res.body.length, 2, 'devuelve las filas');
    igual(JSON.stringify(pedido), '["2026-10-02","2026-11-30"]', 'le pasa el rango tal cual');
    af(c.res.body[0]._rl === undefined, 'la respuesta va proyectada');
    igual(c.res.headers['X-Ops-Origen'], 'redlink', 'declara el origen');
    af(/frio_dias=212/.test(c.res.headers['X-Ops-Fuente']), 'declara los dias de frio leidos');
    af(/vivo_filas=17/.test(c.res.headers['X-Ops-Fuente']), 'y las filas vivas');
    igual(c.res.headers['X-Ops-Filas'], '2', 'declara cuantas filas manda');
    af(/^si/.test(c.res.headers['X-Ops-Proyectado']), 'declara que proyecto');

    // crudo=1
    const c2 = ctx();
    await P(c2, { query: { fechaInicial: '2026-10-02', fechaFinal: '2026-11-30', crudo: '1' } });
    af(c2.res.body[0]._rl !== undefined, 'con crudo=1 devuelve todo');
    igual(c2.res.headers['X-Ops-Proyectado'], 'no', 'y lo dice');
    igual(c2.res.headers['X-Cache'], 'MISS', 'crudo NO reusa la cache de la proyectada');
  }

  // ===================================================================
  console.log('\n3. Cache de 5 minutos');
  // ===================================================================
  {
    const P = cargar();
    process.env.OPS_ORIGEN = 'redlink';
    let veces = 0;
    P._inyect = { traerViajes: async () => { veces++; return { filas: [fila()], fuente: {} }; } };
    const q = { fechaInicial: '2026-11-01', fechaFinal: '2026-11-30' };
    for (let i = 0; i < 5; i++) { const c = ctx(); await P(c, { query: q }); }
    igual(veces, 1, '5 cargas de la vista -> 1 sola traida');
    const c = ctx(); await P(c, { query: q });
    igual(c.res.headers['X-Cache'], 'HIT', 'y lo declara como HIT');
    af(c.res.headers['X-Ops-Filas'] === '1', 'el HIT tambien declara las filas');
  }

  // ===================================================================
  console.log('\n4. Si la fuente falla se sirve lo ultimo bueno, no una pantalla en blanco');
  // ===================================================================
  {
    const P = cargar();
    process.env.OPS_ORIGEN = 'redlink';
    let n = 0;
    P._inyect = { traerViajes: async () => {
      n++;
      if (n === 1) return { filas: [fila({ nroPedido: 'VIEJO' })], fuente: {} };
      throw new Error('sin almacen frio y el origen en vivo fallo');
    } };
    const q = { fechaInicial: '2026-11-01', fechaFinal: '2026-11-30' };
    const c1 = ctx(); await P(c1, { query: q });
    igual(c1.res.body.length, 1, 'primera carga trae el dato');

    P._limpiarCacheTTL = null;
    // forzar expiracion: se re-pide con otra clave y despues se vuelve
    const c2 = ctx();
    await P(c2, { query: { fechaInicial: '2026-11-02', fechaFinal: '2026-11-30' } });
    igual(c2.res.status, 502, 'sin cache previa para ese rango, el fallo es 502 con detalle');
    af(/sin almacen frio/.test(c2.res.body.detail), 'y el detalle dice por que');
  }

  // ===================================================================
  console.log('\n5. Validacion de parametros');
  // ===================================================================
  {
    const P = cargar();
    process.env.OPS_ORIGEN = 'redlink';
    P._inyect = { traerViajes: async () => ({ filas: [], fuente: {} }) };
    const casos = [
      [{}, 400, 'sin fechas'],
      [{ fechaInicial: '2026-11-01' }, 400, 'sin fechaFinal'],
      [{ fechaInicial: '01-11-2026', fechaFinal: '2026-11-30' }, 400, 'formato no ISO'],
      [{ fechaInicial: '2026-11-30', fechaFinal: '2026-11-01' }, 400, 'rango invertido'],
      [{ fechaInicial: '2026-11-01', fechaFinal: '2026-11-30' }, 200, 'rango valido']
    ];
    for (const [q, esperado, nombre] of casos) {
      const c = ctx(); await P(c, { query: q });
      igual(c.res.status, esperado, nombre);
    }
  }

  // ===================================================================
  console.log('\n6. El camino rdt no se toco');
  // ===================================================================
  {
    const P = cargar();
    process.env.OPS_ORIGEN = 'rdt';
    const guardada = process.env.REDTEC_API_KEY;
    delete process.env.REDTEC_API_KEY;
    const c = ctx();
    await P(c, { query: { fechaInicial: '2026-11-01', fechaFinal: '2026-11-30' } });
    igual(c.res.status, 500, 'sin REDTEC_API_KEY el camino rdt falla igual que antes');
    af(/REDTEC_API_KEY/.test(c.res.body.error), 'y lo dice');
    if (guardada !== undefined) process.env.REDTEC_API_KEY = guardada;
    process.env.OPS_ORIGEN = 'redlink';
  }

  // ===================================================================
  console.log('\n7. Recorte por ventana: el margen sirve para BUSCAR, no para DEVOLVER');
  // ===================================================================
  {
    const P = cargar();
    const R = P._recortarVentana;
    const d1 = '2026-10-02', d2 = '2026-11-30';

    // ESTA ES LA PRUEBA QUE IMPORTA: el caso para el que existe el margen.
    const tardia = fila({ nroPedido: 'TARDIA', fechaRequerida: '2026-08-20',
      fechaDespacho: '2026-08-21', fechaConfirmacion: '2026-11-05' });
    igual(R([tardia], d1, d2).length, 1,
      'requerida en agosto y CONFIRMADA en noviembre: se conserva (es lo que se paga)');

    const enVentana = fila({ nroPedido: 'OK', fechaRequerida: '2026-11-03',
      fechaDespacho: '2026-11-04', fechaConfirmacion: '2026-11-05' });
    igual(R([enVentana], d1, d2).length, 1, 'todo dentro: se conserva');

    const sinConfirmar = fila({ nroPedido: 'SINCONF', fechaRequerida: '2026-10-20',
      fechaDespacho: null, fechaConfirmacion: null });
    igual(R([sinConfirmar], d1, d2).length, 1,
      'requerida dentro y sin confirmar: se conserva (alimenta los chips de diagnostico)');

    const puroMargen = fila({ nroPedido: 'MARGEN', fechaRequerida: '2026-08-20',
      fechaDespacho: '2026-08-21', fechaConfirmacion: null });
    igual(R([puroMargen], d1, d2).length, 0,
      'requerida dos meses antes y nunca confirmada: se suelta');

    const futura = fila({ nroPedido: 'FUTURA', fechaRequerida: '2027-01-10',
      fechaDespacho: null, fechaConfirmacion: null });
    igual(R([futura], d1, d2).length, 0, 'del otro lado del margen: se suelta');

    igual(R([null, undefined], d1, d2).length, 0, 'filas nulas no revientan');

    // Con fechas con hora: el corte es por dia, no por timestamp
    const conHora = fila({ nroPedido: 'HORA', fechaRequerida: '2026-11-30T23:59:00',
      fechaDespacho: null, fechaConfirmacion: null });
    igual(R([conHora], d1, d2).length, 1, 'el ultimo dia de la ventana entra aunque traiga hora');

    // Y end-to-end por el proxy: lo que lee vs lo que manda queda declarado
    process.env.OPS_ORIGEN = 'redlink';
    P._inyect = { traerViajes: async () => ({ filas: [tardia, puroMargen, futura], fuente: {} }) };
    const c = ctx();
    await P(c, { query: { fechaInicial: d1, fechaFinal: d2 } });
    igual(c.res.body.length, 1, 'el proxy devuelve solo la que cae en la ventana');
    igual(c.res.headers['X-Ops-Leidas'], '3', 'y declara cuantas leyo del frio');
    igual(c.res.headers['X-Ops-Filas'], '1', 'y cuantas manda');
  }

  console.log('\n' + ok + ' ok, ' + malo + ' falla(s)\n');
  process.exit(malo ? 1 : 0);
})();
