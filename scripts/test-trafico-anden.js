/**
 * test-trafico-anden.js — pruebas del arreglo de consumo del 10-dic-2026. ok
 *
 * Qué se prueba, y por qué cada una existe:
 *   1. La ventana larga es UN tramo. Dos tramos con presupuesto corto es la
 *      causa raíz: el primero nunca se revisaba contra el presupuesto.
 *   2. La caché negativa. Sin ella una ventana que falla se reintenta a cada
 *      pasada del andén; con ella, una vez cada PROG_FALLA_MS.
 *   3. El corte del request no sobrevive al presupuesto (antes: 120 s dentro
 *      de un presupuesto de 22 s).
 *   4. El contador de bytes ve TODO, incluidos los cuerpos de error.
 *
 * No toca Redlink: el origen se reemplaza en require.cache y fetch se stubea.
 */
'use strict';
const path = require('path');
const BASE = path.join(__dirname, '..', 'api', 'shared');

let ok = 0, malo = 0;
function af(cond, nombre, extra) {
  if (cond) { ok++; console.log('  ok   ' + nombre); }
  else { malo++; console.log('  FALLA ' + nombre + (extra ? '  -> ' + extra : '')); }
}
function igual(a, b, nombre) { af(a === b, nombre, 'esperaba ' + JSON.stringify(b) + ', vino ' + JSON.stringify(a)); }

// ===================================================================
console.log('\n1. La ventana larga tiene que ser UN tramo');
// ===================================================================
{
  const RL = require(path.join(BASE, 'redlink-fetch.js'));
  const moverDia = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const hasta = '2026-12-10';

  for (const [dias, esperados] of [[7, 1], [10, 1], [30, 1], [31, 2], [35, 2]]) {
    const desde = moverDia(hasta, -dias);
    const n = RL.tramos(RL.validarIso(desde), RL.validarIso(hasta)).length;
    igual(n, esperados, 'ventana de ' + dias + ' dias -> ' + esperados + ' tramo(s)');
  }

  // El valor que quedó en el código tiene que caer del lado bueno.
  delete require.cache[require.resolve(path.join(BASE, 'guias-fetch.js'))];
  {
    const p = require.resolve(path.join(BASE, 'cold-operaciones.js'));
    require.cache[p] = { id: p, filename: p, loaded: true, children: [], paths: [],
      exports: { getContainer: () => 'x', leerRango: async () => ({ ops: [], dias: 0 }) } };
  }
  const G = require(path.join(BASE, 'guias-fetch.js'));
  const desde = moverDia(hasta, -G.PROG_DIAS);
  const n = RL.tramos(RL.validarIso(desde), RL.validarIso(hasta)).length;
  igual(G.PROG_DIAS, 7, 'PROG_DIAS por defecto');
  igual(n, 1, 'la ventana por defecto es un tramo unico');
  af(G.PROG_DIAS + 1 <= RL.TRAMO, 'ventana (' + (G.PROG_DIAS + 1) + ' d) <= REDLINK_TRAMO_DIAS (' + RL.TRAMO + ' d)');
  af(G.PROG_FALLA_MS > 0, 'PROG_FALLA_MS definido (' + G.PROG_FALLA_MS + ' ms)');
}

// ===================================================================
console.log('\n2. Cache negativa: una ventana que falla NO se reintenta a cada pasada');
// ===================================================================
/* cold-operaciones se reemplaza por un doble: necesita @azure/storage-blob y
   traerProgramadas no lo toca. Lo que se prueba acá es la ventana larga. */
function stubCold() {
  const p = require.resolve(path.join(BASE, 'cold-operaciones.js'));
  require.cache[p] = { id: p, filename: p, loaded: true, children: [], paths: [],
    exports: { getContainer: () => 'x', leerRango: async () => ({ ops: [], dias: 0 }) } };
}
function cargarGuiasCon(impl, env) {
  for (const k of ['guias-fetch.js', 'ops-fetch.js'])
    delete require.cache[require.resolve(path.join(BASE, k))];
  Object.assign(process.env, env || {});
  stubCold();
  const ops = require(path.join(BASE, 'ops-fetch.js'));
  ops.consultarOps = impl;
  ops.origenActivo = () => 'redlink';
  return require(path.join(BASE, 'guias-fetch.js'));
}

(async () => {
  {
    let llamadas = 0, ultimasOpts = null;
    const G = cargarGuiasCon(async (d, h, o) => { llamadas++; ultimasOpts = o; throw new Error('presupuesto agotado'); },
      { OPS_ORIGEN: 'redlink', GUIAS_HOY: '2026-12-10', GUIAS_PROG_FALLA_MS: '300000' });

    for (let i = 0; i < 12; i++) {
      const r = await G.traerProgramadas('2026-12-10');
      igual(Array.isArray(r) && r.length, 0, 'pasada ' + (i + 1) + ' devuelve vacio sin romper');
    }
    igual(llamadas, 1, '12 pasadas del anden -> 1 sola consulta al portal');
    af(ultimasOpts && ultimasOpts.timeoutMs === G.PROG_PRESUPUESTO_MS,
       'se pasa timeoutMs igual al presupuesto (' + (ultimasOpts && ultimasOpts.timeoutMs) + ')');

    const e = G.estadoProgramadas();
    igual(e.fallas.length, 1, 'estadoProgramadas() reporta la ventana que fallo');
    af(/presupuesto/.test(e.fallas[0].motivo), 'y dice el motivo');
  }

  // ===================================================================
  console.log('\n3. Cache positiva, recuperacion y dato viejo mientras falla');
  // ===================================================================
  {
    let llamadas = 0;
    const G = cargarGuiasCon(async () => { llamadas++; return [{ nroPedido: '1', _rl: { grande: 'x' } }]; },
      { OPS_ORIGEN: 'redlink', GUIAS_HOY: '2026-12-10' });
    for (let i = 0; i < 6; i++) await G.traerProgramadas('2026-12-10');
    igual(llamadas, 1, '6 pasadas con exito -> 1 consulta (memo de 15 min)');
    const r = await G.traerProgramadas('2026-12-10');
    af(r[0] && r[0]._rl === undefined, 'se saca _rl antes de guardar en el memo');
    igual(G.estadoProgramadas().fallas.length, 0, 'sin fallas registradas');
  }
  {
    // falla con PROG_FALLA_MS=1: se puede reintentar enseguida
    let llamadas = 0;
    const G = cargarGuiasCon(async () => { llamadas++; throw new Error('500'); },
      { OPS_ORIGEN: 'redlink', GUIAS_HOY: '2026-12-10', GUIAS_PROG_FALLA_MS: '1' });
    await G.traerProgramadas('2026-12-10');
    await new Promise(r => setTimeout(r, 15));
    await G.traerProgramadas('2026-12-10');
    igual(llamadas, 2, 'vencido PROG_FALLA_MS se reintenta');
  }
  {
    // dato bueno primero, luego fallas: se sigue sirviendo el bueno
    let n = 0;
    const G = cargarGuiasCon(async () => {
      n++;
      if (n === 1) return [{ nroPedido: 'A' }];
      throw new Error('500');
    }, { OPS_ORIGEN: 'redlink', GUIAS_HOY: '2026-12-10', GUIAS_PROG_MS: '1', GUIAS_PROG_FALLA_MS: '1' });
    const a = await G.traerProgramadas('2026-12-10');
    igual(a.length, 1, 'primera pasada trae el dato');
    await new Promise(r => setTimeout(r, 15));
    const b = await G.traerProgramadas('2026-12-10');
    igual(b.length, 1, 'con el portal caido se sigue sirviendo lo ultimo bueno');
  }

  // ===================================================================
  console.log('\n4. El request se aborta en el presupuesto, no en TIMEOUT_MS');
  // ===================================================================
  {
    delete require.cache[require.resolve(path.join(BASE, 'redlink-fetch.js'))];
    Object.assign(process.env, {
      REDLINK_CLIENT_SECRET: 'x-prueba', REDLINK_USER: 'u-prueba', REDLINK_PASS: 'p-prueba'
    });
    const RL = require(path.join(BASE, 'redlink-fetch.js'));
    igual(RL.TIMEOUT_MS, 120000, 'TIMEOUT_MS sigue siendo 120 s (no se toco)');

    const real = global.fetch;
    global.fetch = async (url, opcs) => {
      if (String(url).indexOf('/token') >= 0)
        return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 300 }) };
      // cuerpo que nunca llega: tiene que cortarlo la senal
      return await new Promise((_, rej) => {
        opcs.signal.addEventListener('abort', () => rej(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })));
      });
    };
    /* AbortSignal.timeout() crea un timer SIN ref, asi que no mantiene vivo el
       event loop: sin este latido node se cierra antes del corte y la prueba
       pasa sin ejecutarse. En produccion lo mantiene vivo el request real. */
    const latido = setInterval(() => {}, 100);
    const t0 = Date.now();
    let err = null;
    try {
      await RL.consultarRedlink('2026-12-03', '2026-12-10',
        { presupuestoMs: 1500, reintentos: 0, agente: 'prueba' });
    } catch (e) { err = e; }
    const ms = Date.now() - t0;
    clearInterval(latido);
    global.fetch = real;

    af(!!err, 'una ventana que no cabe falla');
    af(ms < 6000, 'y falla en ' + ms + ' ms, no esperando los 120 s del TIMEOUT_MS');
    af(ms >= 1200, 'pero si agota el presupuesto (' + ms + ' ms >= ~1500)');
  }

  // ===================================================================
  console.log('\n5. El contador de bytes ve todo, exito y error');
  // ===================================================================
  {
    delete require.cache[require.resolve(path.join(BASE, 'redlink-fetch.js'))];
    const RL = require(path.join(BASE, 'redlink-fetch.js'));
    RL.reiniciarTrafico();
    const cuerpo = JSON.stringify([{ nroPedido: '1' }, { nroPedido: '2' }]);
    const real = global.fetch;
    let pedidos = 0;
    global.fetch = async (url) => {
      if (String(url).indexOf('/token') >= 0)
        return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 300 }) };
      pedidos++;
      return { ok: true, status: 200, headers: { get: () => String(Buffer.byteLength(cuerpo)) },
               text: async () => cuerpo };
    };
    const r = await RL.consultarRedlink('2026-12-10', '2026-12-10', { agente: 'prueba' });
    global.fetch = real;

    const t = RL.estadoTrafico();
    igual(r.filas.length, 2, 'devuelve las filas');
    igual(t.llamadas, pedidos, 'cuenta ' + pedidos + ' peticion(es) al portal');
    igual(t.bytes, Buffer.byteLength(cuerpo), 'cuenta los bytes del JSON');
    igual(t.bytesRed, Buffer.byteLength(cuerpo), 'cuenta content-length');
    igual(t.fallidas, 0, 'sin tramos fallidos');
  }
  {
    delete require.cache[require.resolve(path.join(BASE, 'redlink-fetch.js'))];
    const RL = require(path.join(BASE, 'redlink-fetch.js'));
    RL.reiniciarTrafico();
    const err500 = 'Internal Server Error, ' + 'x'.repeat(400);
    const real = global.fetch;
    global.fetch = async (url) => {
      if (String(url).indexOf('/token') >= 0)
        return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 300 }) };
      return { ok: false, status: 500, text: async () => err500 };
    };
    try { await RL.consultarRedlink('2026-12-10', '2026-12-10', { reintentos: 0, agente: 'prueba' }); } catch (e) {}
    global.fetch = real;
    const t = RL.estadoTrafico();
    igual(t.bytes, Buffer.byteLength(err500), 'el cuerpo de un 500 tambien se cuenta');
    igual(t.fallidas, 1, 'y el tramo queda marcado como fallido');
  }

  // ===================================================================
  console.log('\n6. El backfill NO queda con el corte acortado');
  // ===================================================================
  // Esto es la contracara del arreglo y vale una prueba propia: el backfill y
  // los rollups corren de madrugada SIN presupuesto, y acortarles el corte los
  // haria fallar en tramos legitimamente lentos. El tope solo debe aplicar
  // cuando hay un cliente HTTP esperando del otro lado.
  {
    delete require.cache[require.resolve(path.join(BASE, 'redlink-fetch.js'))];
    process.env.REDLINK_TIMEOUT_MS = '4000';
    const RL = require(path.join(BASE, 'redlink-fetch.js'));
    igual(RL.TIMEOUT_MS, 4000, 'corte base de la prueba');

    const real = global.fetch;
    global.fetch = async (url, opcs) => {
      if (String(url).indexOf('/token') >= 0)
        return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 300 }) };
      return await new Promise((_, rej) => {
        opcs.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    };

    async function cuantoTarda(opts) {
      const latido = setInterval(() => {}, 50);
      const t0 = Date.now();
      try { await RL.consultarRedlink('2026-12-10', '2026-12-10', opts); } catch (e) {}
      clearInterval(latido);
      return Date.now() - t0;
    }

    const sinPresup = await cuantoTarda({ reintentos: 0, agente: 'backfill-operaciones' });
    af(sinPresup >= 3800, 'sin presupuesto se respeta TIMEOUT_MS entero (' + sinPresup + ' ms)');

    const conPresup = await cuantoTarda({ reintentos: 0, presupuestoMs: 1200, agente: 'anden' });
    af(conPresup < 2200, 'con presupuesto de 1,2 s corta en ' + conPresup + ' ms');
    af(conPresup < sinPresup - 1000, 'y corta mucho antes que sin presupuesto');

    /* PISO DE 1 SEGUNDO, A PROPOSITO: un presupuesto ya agotado daria
       AbortSignal.timeout(0) y abortaria antes de salir. Si no queda al menos
       un segundo util, el tramo no se intenta "a medias": se le da 1 s y el
       chequeo de presupuesto del tramo siguiente corta el ciclo. */
    const casiNada = await cuantoTarda({ reintentos: 0, presupuestoMs: 50, agente: 'anden' });
    af(casiNada >= 900 && casiNada < 2000, 'con el presupuesto agotado se respeta el piso de 1 s (' + casiNada + ' ms)');

    global.fetch = real;
    delete process.env.REDLINK_TIMEOUT_MS;
  }

  console.log('\n' + ok + ' ok, ' + malo + ' falla(s)\n');
  process.exit(malo ? 1 : 0);
})();
