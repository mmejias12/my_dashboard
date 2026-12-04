// ============================================================================
//  scripts/test-redlink-red.js  ·  la capa de RED de redlink-fetch, sin red
//
//  QUE SE PRUEBA Y POR QUE. El 3-dic-2026 la corrida de "Operaciones intradia"
//  murio con el mensaje completo "Error: terminated" — nada mas. Ese texto es
//  de undici (el fetch de Node) y significa que el cuerpo de la respuesta se
//  corto DESPUES de empezar; el motivo real (BODY_TIMEOUT, ECONNRESET, "other
//  side closed") viaja en e.cause y el codigo lo tiraba a la basura. Con el log
//  mudo no se puede decidir entre acortar el tramo y reintentar, que son
//  arreglos distintos. Estas pruebas fijan las tres cosas que se agregaron:
//  que la causa se nombre, que un corte de red se reintente y que un HTTP con
//  codigo NO se reintente (repetirlo solo carga mas al servidor del portal).
//
//  No toca la red: se reemplaza globalThis.fetch por un doble que cuenta
//  llamadas por URL. Correr:  node scripts/test-redlink-red.js
// ============================================================================
'use strict';

process.env.REDLINK_CLIENT_SECRET = 'secreto-de-prueba';
process.env.REDLINK_USER          = 'usuario-de-prueba';
process.env.REDLINK_PASS          = 'clave-de-prueba';
process.env.REDLINK_REINTENTOS    = '2';
process.env.REDLINK_ESPERA_MS     = '1';     // las pruebas no esperan de verdad
process.env.REDLINK_TIMEOUT_MS    = '5000';

const path = require('path');
const RL = require(path.join(__dirname, '..', 'api', 'shared', 'redlink-fetch.js'));

let pasaron = 0, fallaron = 0;
function es(id, que, esperado, obtenido) {
  const ok = JSON.stringify(esperado) === JSON.stringify(obtenido);
  if (ok) { pasaron++; console.log(`  ok   ${id}  ${que}`); }
  else { fallaron++; console.log(`  FALLA ${id}  ${que}\n       esperado: ${JSON.stringify(esperado)}\n       obtenido: ${JSON.stringify(obtenido)}`); }
}
function esVerdad(id, que, cond) { es(id, que, true, !!cond); }

/* ---- doble de fetch -------------------------------------------------------
   guion: arreglo de funciones; la i-esima llamada al endpoint de DATOS usa la
   i-esima. El endpoint de TOKEN siempre contesta bien salvo que se diga.      */
let llamadas, guion, tokensPedidos, senalesVistas, grants, logouts, medidas, agentesVistos;
function montarFetch(g, opts) {
  opts = opts || {};
  llamadas = []; guion = g.slice(); tokensPedidos = 0; senalesVistas = [];
  grants = []; logouts = []; medidas = []; agentesVistos = [];
  globalThis.fetch = async (url, init) => {
    llamadas.push(String(url));
    if (String(url).includes('openid-connect/logout')) {
      logouts.push(String((init && init.body) || ''));
      return { ok: true, status: 204, text: async () => '' };
    }
    if (String(url).includes('openid-connect/token')) {
      tokensPedidos++;
      const cuerpo = String((init && init.body) || '');
      const tipo = /grant_type=refresh_token/.test(cuerpo) ? 'refresh' : 'password';
      grants.push(tipo);
      if (opts.refrescoFalla && tipo === 'refresh')
        return { ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' };
      if (opts.tokenFalla) return { ok: false, status: 401, text: async () => '{"error":"invalid_grant"}' };
      return { ok: true, status: 200, json: async () => ({
        access_token: 'tk' + tokensPedidos,
        refresh_token: opts.sinRefresco ? undefined : 'rt' + tokensPedidos,
        expires_in: opts.expiraEn === undefined ? 300 : opts.expiraEn,
        refresh_expires_in: 1800
      }) };
    }
    senalesVistas.push(init && init.signal ? 'si' : 'no');
    agentesVistos.push((init && init.headers && init.headers['User-Agent']) || null);
    const paso = guion.shift();
    if (!paso) throw new Error('el guion se quedo corto: llamada de datos no prevista');
    return await paso();
  };
}
function okJson(filas, largoRed) {
  const texto = JSON.stringify(filas);
  return async () => ({
    ok: true, status: 200,
    text: async () => texto,
    headers: { get: k => (k === 'content-length' ? String(largoRed === undefined ? texto.length : largoRed) : null) }
  });
}
const okTexto = texto => async () => ({
  ok: true, status: 200, text: async () => texto, headers: { get: () => null }
});
const httpMalo = (code, cuerpo) => async () => ({ ok: false, status: code, text: async () => (cuerpo || '') });
function corteDeRed(motivo, codigo) {
  return async () => {
    const e = new TypeError('terminated');
    e.cause = Object.assign(new Error(motivo || 'other side closed'), codigo ? { code: codigo } : {});
    throw e;
  };
}

const T = { desde: new Date(Date.UTC(2026, 8, 27)), hasta: new Date(Date.UTC(2026, 9, 27)) };

(async () => {
console.log('\n== A · detalleCausa: el motivo real sale nombrado ==');
{
  const e = new TypeError('terminated');
  e.cause = Object.assign(new Error('Body Timeout Error'), { code: 'UND_ERR_BODY_TIMEOUT' });
  const d = RL.detalleCausa(e);
  esVerdad('A1', 'nombra el texto de arriba', /terminated/.test(d));
  esVerdad('A2', 'nombra el codigo de la causa', /UND_ERR_BODY_TIMEOUT/.test(d));
  esVerdad('A3', 'nombra el mensaje de la causa', /Body Timeout/.test(d));
}
{
  const e = new Error('igual'); e.cause = new Error('igual');
  es('A4', 'no repite el mismo texto dos veces', 'igual', RL.detalleCausa(e));
}
{
  const a = new Error('uno'); const b = new Error('dos');
  a.cause = b; b.cause = a;                       // cadena circular
  const d = RL.detalleCausa(a);
  esVerdad('A5', 'una cadena circular no cuelga ni crece sin fin', d.length < 200);
}
es('A6', 'un error sin causa devuelve su propio mensaje', 'solo', RL.detalleCausa(new Error('solo')));

console.log('\n== B · esDeRed: que se reintenta y que no ==');
{
  const red = new TypeError('terminated'); red.cause = new Error('other side closed');
  esVerdad('B1', 'un cuerpo cortado es de red', RL.esDeRed(red));
  esVerdad('B2', 'ECONNRESET es de red', RL.esDeRed(Object.assign(new Error('x'), { code: 'ECONNRESET' })));
  esVerdad('B3', 'un timeout es de red', RL.esDeRed(new Error('The operation was aborted due to timeout')));
  const http = Object.assign(new Error('Redlink respondio HTTP 400'), { httpStatus: 400 });
  es('B4', 'un HTTP con codigo NO es de red', false, RL.esDeRed(http));
  es('B5', 'un error de programa NO es de red', false, RL.esDeRed(new TypeError('x is not a function')));
}

console.log('\n== C · traerTramo reintenta el corte de red ==');
await RL.cerrarSesion();
{
  montarFetch([corteDeRed('other side closed'), okJson([{ folio: 1 }])]);
  const filas = await RL.traerTramo('433', T, { timeoutMs: 50 });
  es('C1', 'gana en el segundo intento', 1, filas.length);
  es('C2', 'fueron DOS llamadas de datos', 2, llamadas.filter(u => u.includes('formheader')).length);
}
{
  montarFetch([httpMalo(400, 'fecha mala')]);
  let err = null;
  try { await RL.traerTramo('433', T, { timeoutMs: 50 }); } catch (e) { err = e; }
  es('C3', 'un HTTP 400 NO se reintenta: una sola llamada', 1, llamadas.filter(u => u.includes('formheader')).length);
  es('C4', 'y el error conserva el codigo', 400, err && err.httpStatus);
}
{
  montarFetch([corteDeRed('a'), corteDeRed('b'), corteDeRed('c')]);
  let err = null;
  try { await RL.traerTramo('433', T, { timeoutMs: 50 }); } catch (e) { err = e; }
  es('C5', 'agota los 3 intentos (1 + 2 reintentos)', 3, llamadas.filter(u => u.includes('formheader')).length);
  esVerdad('C6', 'el mensaje nombra la ventana', /2026-09-27\.\.2026-10-27/.test(err.message));
  esVerdad('C7', 'el mensaje nombra cuantos intentos', /3 intento/.test(err.message));
  esVerdad('C8', 'el mensaje nombra el MOTIVO, no solo "terminated"', /other side closed|a$|: .*a/.test(err.message));
  esVerdad('C9', 'el mensaje ya no es solo la palabra terminated', err.message !== 'terminated');
  es('C10', 'el error trae el tramo como dato', { desde: '2026-09-27', hasta: '2026-10-27' }, err.tramo);
}
{
  montarFetch([corteDeRed('x'), okJson([])], {});
  await RL.traerTramo('433', T, { timeoutMs: 50, reintentos: 0 }).catch(() => {});
  es('C11', 'con reintentos 0 hay un solo intento', 1, llamadas.filter(u => u.includes('formheader')).length);
}

console.log('\n== D · el presupuesto manda sobre el reintento ==');
{
  montarFetch([corteDeRed('x'), okJson([{ folio: 9 }])]);
  let err = null;
  try { await RL.traerTramo('433', T, { timeoutMs: 50, restanteMs: 5 }); } catch (e) { err = e; }
  es('D1', 'sin presupuesto no reintenta: una llamada', 1, llamadas.filter(u => u.includes('formheader')).length);
  esVerdad('D2', 'y falla diciendo el motivo', err && /x/.test(err.message));
}

console.log('\n== E · el corte propio existe ==');
{
  montarFetch([okJson([])]);
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  es('E1', 'el GET de datos lleva AbortSignal', ['si'], senalesVistas);
}

console.log('\n== F · el 401 de token vencido se resuelve en el intento ==');
{
  montarFetch([async () => ({ ok: false, status: 401, text: async () => '' }), okJson([{ folio: 7 }])]);
  const filas = await RL.traerTramo('433', T, { timeoutMs: 50 });
  es('F1', 'devuelve el dato tras refrescar el token', 1, filas.length);
  // El token cacheado no se vuelve a pedir; el 401 fuerza UNA renovacion.
  es('F2', 'forzo exactamente una renovacion de token', 1, tokensPedidos);
  es('F3', 'y eso NO consumio un reintento (2 llamadas de datos)', 2, llamadas.filter(u => u.includes('formheader')).length);
}

console.log('\n== G · camino feliz y formas de respuesta ==');
{
  montarFetch([okJson({ value: [{ folio: 1 }, { folio: 2 }] })]);
  es('G1', 'acepta { value: [...] }', 2, (await RL.traerTramo('433', T, { timeoutMs: 50 })).length);
}
{
  montarFetch([okJson({ data: [{ folio: 1 }] })]);
  es('G2', 'acepta { data: [...] }', 1, (await RL.traerTramo('433', T, { timeoutMs: 50 })).length);
}
{
  montarFetch([okJson({ otra: 1 })]);
  es('G3', 'una forma desconocida da vacio, no explota', 0, (await RL.traerTramo('433', T, { timeoutMs: 50 })).length);
}

console.log('\n== H · consultarRedlink sigue entero ==');
{
  montarFetch([okJson([{ folio: 1, fechaRequerida: '2026-10-01', servicioNombre: 'Devolucion ' }])]);
  const r = await RL.consultarRedlink('2026-10-01', '2026-10-05', { timeoutMs: 50 });
  es('H1', 'un tramo, una llamada', 1, llamadas.filter(u => u.includes('formheader')).length);
  es('H2', 'traduce al contrato RDT', 'Devolucion', r.filas[0].operacion);
  es('H3', 'informa el tramo medido', 1, r.tramos.length);
}
{
  montarFetch([okJson([]), okJson([]), okJson([])]);
  const r = await RL.consultarRedlink('2026-09-27', '2026-12-03', { timeoutMs: 50 });
  es('H4', '68 dias se parten en 3 tramos de 31', 3, r.tramos.length);
}
{
  montarFetch([corteDeRed('cae el primero')]);
  let err = null;
  try { await RL.consultarRedlink('2026-10-01', '2026-10-05', { timeoutMs: 50, reintentos: 0 }); } catch (e) { err = e; }
  esVerdad('H5', 'el fallo de un tramo sube nombrando la ventana', err && /2026-10-01\.\.2026-10-05/.test(err.message));
  esVerdad('H6', 'y nombra el motivo', err && /cae el primero/.test(err.message));
}
{
  montarFetch([okJson([])]);
  let err = null;
  try { await RL.consultarRedlink('2026-10-05', '2026-10-01', {}); } catch (e) { err = e; }
  esVerdad('H7', 'rango invertido sigue fallando antes de la red', err && /anterior a fechaInicio/.test(err.message));
}

console.log('\n== I · SESIONES DE KEYCLOAK: una, no una por minuto ==');
{
  // Lo medido el 3-dic en la consola del portal: mmesias abria una sesion por
  // minuto. La causa era repetir el password grant en cada renovacion.
  await RL.cerrarSesion();
  // Los contadores son de por vida del proceso (es lo que imprime el backfill),
  // asi que acá se mide la DIFERENCIA, no el absoluto.
  const base = RL.estadoToken();
  montarFetch([okJson([]), okJson([]), okJson([])], { expiraEn: 16 }); // vence ya (16-15=1s)
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  await new Promise(r => setTimeout(r, 1100));
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  await new Promise(r => setTimeout(r, 1100));
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  es('I1', 'tres bajadas con el token vencido = UN password grant', 1, grants.filter(g => g === 'password').length);
  es('I2', 'las otras dos renovaciones fueron por refresh', 2, grants.filter(g => g === 'refresh').length);
  es('I3', 'el contador suma UNA sesion nueva en este bloque', 1, RL.estadoToken().sesiones - base.sesiones);
  es('I4', 'y dos refrescos', 2, RL.estadoToken().refrescos - base.refrescos);
}
{
  await RL.cerrarSesion();
  montarFetch([okJson([]), okJson([])], { expiraEn: 16, refrescoFalla: true });
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  await new Promise(r => setTimeout(r, 1100));
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  es('I5', 'si el refresh es rechazado, se cae al login y NO falla', 2, grants.filter(g => g === 'password').length);
  esVerdad('I6', 'lo intento por refresh antes de rendirse', grants.includes('refresh'));
}
{
  // El candado: la Function escala y varias llamadas coinciden. Sin candado,
  // N llamadas en paralelo abrian N sesiones.
  await RL.cerrarSesion();
  const base2 = RL.estadoToken();
  montarFetch([okJson([]), okJson([]), okJson([]), okJson([])]);
  await Promise.all([0,1,2,3].map(() => RL.traerTramo('433', T, { timeoutMs: 50 })));
  es('I7', 'cuatro bajadas en paralelo = UN solo login', 1, grants.filter(g => g === 'password').length);
  es('I8', 'y una sola sesion nueva', 1, RL.estadoToken().sesiones - base2.sesiones);
}

console.log('\n== J · cerrar la sesion al terminar ==');
{
  await RL.cerrarSesion();
  montarFetch([okJson([])]);
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  const ok = await RL.cerrarSesion();
  es('J1', 'el logout se llamo una vez', 1, logouts.length);
  esVerdad('J2', 'y llevo el refresh_token', /refresh_token=rt/.test(logouts[0] || ''));
  es('J3', 'informa que cerro', true, ok);
  es('J4', 'y deja el estado limpio', false, RL.estadoToken().tieneRefresco);
}
{
  await RL.cerrarSesion();
  montarFetch([]);
  const ok = await RL.cerrarSesion();
  es('J5', 'sin sesion que cerrar no llama a nadie', 0, logouts.length);
  es('J6', 'y devuelve false sin lanzar', false, ok);
}
{
  await RL.cerrarSesion();
  montarFetch([okJson([])]);
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  globalThis.fetch = async () => { throw new Error('la red se cayo'); };
  let lanzo = false;
  try { await RL.cerrarSesion(); } catch (e) { lanzo = true; }
  es('J7', 'si el logout falla NO lanza (no debe romper una corrida que ya termino)', false, lanzo);
}

console.log('\n== K · CONTADOR DE BYTES: cuanto bajamos del portal ==');
{
  await RL.cerrarSesion();
  const filas = [{ folio: 1 }, { folio: 2 }];
  const largo = JSON.stringify(filas).length;
  montarFetch([okJson(filas, 999)]);
  const r = await RL.consultarRedlink('2026-10-01', '2026-10-05', { timeoutMs: 50 });
  es('K1', 'mide los bytes del JSON que bajo', largo, r.bytes);
  es('K2', 'y los del cable por separado (content-length)', 999, r.bytesRed);
  es('K3', 'el tramo tambien los trae', largo, r.tramos[0].bytes);
}
{
  // El cuerpo de un error tambien viajo por el cable. Si no se cuenta, una
  // racha de 500 del portal se veria como trafico cero de nuestra parte.
  await RL.cerrarSesion();
  montarFetch([httpMalo(500, 'boom boom')]);
  const vistos = [];
  await RL.traerTramo('433', T, { timeoutMs: 50, reintentos: 0, onMedida: m => vistos.push(m.bytes) })
    .catch(() => {});
  es('K4', 'el cuerpo de un HTTP 500 tambien se cuenta', [9], vistos);
}
{
  // Y la suma es acumulativa (+=), no una asignacion que pise la anterior.
  await RL.cerrarSesion();
  montarFetch([okJson([{ a: 1 }]), okJson([{ a: 1 }])]);
  let suma = 0;
  await RL.traerTramo('433', T, { timeoutMs: 50, onMedida: m => { suma += m.bytes; } });
  await RL.traerTramo('433', T, { timeoutMs: 50, onMedida: m => { suma += m.bytes; } });
  es('K4b', 'dos bajadas acumulan', JSON.stringify([{ a: 1 }]).length * 2, suma);
}
{
  await RL.cerrarSesion();
  montarFetch([okJson([{ a: 1 }]), okJson([{ a: 1 }]), okJson([{ a: 1 }])]);
  const r = await RL.consultarRedlink('2026-09-27', '2026-12-03', { timeoutMs: 50 });
  es('K5', 'el total suma los tres tramos', r.tramos.reduce((a, t) => a + t.bytes, 0), r.bytes);
}
{
  await RL.cerrarSesion();
  montarFetch([okTexto('<html>502 Bad Gateway</html>')]);
  let err = null;
  try { await RL.traerTramo('433', T, { timeoutMs: 50, reintentos: 0 }); } catch (e) { err = e; }
  esVerdad('K6', 'una respuesta que no es JSON falla diciendolo, no con "x is not a function"', err && /no es JSON/.test(err.message));
  esVerdad('K7', 'y muestra que llego', err && /502 Bad Gateway/.test(err.message));
}

{
  // Dos medidas dentro de UN tramo: el 401 que bajo y el 200 que vino despues.
  // Es el caso que distingue sumar de pisar.
  await RL.cerrarSesion();
  const filas = [{ a: 1 }];
  montarFetch([async () => ({ ok: false, status: 401, text: async () => 'no autorizado',
                              headers: { get: () => null } }),
               okJson(filas, 0)]);
  const r = await RL.consultarRedlink('2026-10-01', '2026-10-05', { timeoutMs: 50 });
  es('K8', 'el 401 y la respuesta buena SUMAN en el mismo tramo',
     'no autorizado'.length + JSON.stringify(filas).length, r.bytes);
}
{
  await RL.cerrarSesion();
  montarFetch([], { tokenFalla: true });
  let err = null;
  try { await RL.traerTramo('433', T, { timeoutMs: 50, reintentos: 0 }); } catch (e) { err = e; }
  esVerdad('K9', 'un error del TOKEN dice el codigo HTTP', err && /HTTP 401/.test(err.message));
  es('K10', 'y lo lleva como dato, para no confundirlo con un fallo de red', 401,
     err && (err.httpStatus || (err.cause && err.cause.httpStatus)));
}

console.log('\n== M · cada consumidor se identifica en el log del portal ==');
{
  // Lo medido el 3-dic: todas nuestras llamadas salian como "node", asi que
  // cuando aparecio una consulta repetida no hubo forma de saber quien la hacia.
  es('M1', 'arma el agente con el prefijo de la plataforma', 'm3link/ops-colaviva', RL.agenteDe('ops-colaviva'));
  es('M2', 'sin etiqueta no miente: dice desconocido', 'm3link/desconocido', RL.agenteDe(''));
  es('M3', 'una etiqueta con caracteres raros se limpia', 'm3link/a-b-c', RL.agenteDe('a/b c'));
  esVerdad('M4', 'y se acota el largo', RL.agenteDe('x'.repeat(200)).length < 60);
}
{
  await RL.cerrarSesion();
  montarFetch([okJson([])]);
  await RL.traerTramo('433', T, { timeoutMs: 50, agente: 'backfill-operaciones' });
  es('M5', 'el GET de datos lleva el User-Agent del consumidor', ['m3link/backfill-operaciones'], agentesVistos);
}
{
  await RL.cerrarSesion();
  montarFetch([okJson([])]);
  await RL.consultarRedlink('2026-10-01', '2026-10-05', { timeoutMs: 50, agente: 'ops-colaviva' });
  es('M6', 'y consultarRedlink se lo pasa al tramo', ['m3link/ops-colaviva'], agentesVistos);
}
{
  await RL.cerrarSesion();
  montarFetch([okJson([])]);
  await RL.traerTramo('433', T, { timeoutMs: 50 });
  esVerdad('M7', 'sin etiqueta igual va identificado como m3link', /^m3link\//.test(agentesVistos[0] || ''));
}

console.log(`\n${pasaron} pasaron · ${fallaron} fallaron`);
process.exit(fallaron ? 1 : 0);
})();
