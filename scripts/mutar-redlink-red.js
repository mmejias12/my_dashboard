// ============================================================================
//  scripts/mutar-redlink-red.js  ·  arnes de mutaciones de la capa de red
//
//  Una prueba que pasa no dice nada: hay que ver que FALLE cuando el codigo
//  se rompe. Cada mutacion de abajo es un error plausible — el que habriamos
//  cometido escribiendo esto. Si alguna SOBREVIVE, la prueba que deberia
//  haberla mordido no existe todavia.
//
//  Correr:  node scripts/mutar-redlink-red.js
// ============================================================================
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

const OBJ   = path.join(__dirname, '..', 'api', 'shared', 'redlink-fetch.js');
const SUITE = path.join(__dirname, 'test-redlink-red.js');
const original = fs.readFileSync(OBJ, 'utf8');

// ---- RED DE SEGURIDAD -------------------------------------------------------
// Este arnes escribe el archivo MUTADO, corre las pruebas y lo restaura. Si el
// proceso muere en el medio —Ctrl-C, un timeout del que lo invoca, una
// excepcion— el archivo queda mutado en disco y la siguiente persona commitea
// una version rota sin enterarse. PASO DE VERDAD el 3-dic-2026.
// Por eso: restaurar pase lo que pase, y avisar que se restauro.
function restaurar(motivo) {
  try {
    if (fs.readFileSync(OBJ, 'utf8') !== original) {
      fs.writeFileSync(OBJ, original);
      console.error('\n[arnes] archivo restaurado tras ' + motivo + ': ' + OBJ);
    }
  } catch (e) { console.error('[arnes] NO SE PUDO RESTAURAR ' + OBJ + ': ' + e.message); }
}
process.on('exit', () => restaurar('salida'));
['SIGINT', 'SIGTERM', 'SIGHUP'].forEach(s =>
  process.on(s, () => { restaurar(s); process.exit(130); }));
process.on('uncaughtException', e => { restaurar('excepcion'); throw e; });


const mutaciones = [
  ['no reintenta nunca (intentos = 1)',
   'const intentos  = (opts.reintentos === undefined ? REINTENTOS : Math.max(0, opts.reintentos)) + 1;',
   'const intentos  = 1;'],

  ['reintenta TAMBIEN los HTTP con codigo (carga al portal al vicio)',
   'if (e.httpStatus) return false;             // lo marcamos nosotros mas abajo',
   'if (e.httpStatus) return true;'],

  ['el mensaje vuelve a ser solo "terminated" (se pierde la causa)',
   "' tras ' + intentos + ' intento(s) en ' + (Date.now() - t0) + ' ms: ' +\n    detalleCausa(ultimo));",
   "'');"],

  ['detalleCausa deja de mirar la cadena de cause',
   '    c = c.cause; vistos++;',
   '    c = null; vistos++;'],

  ['detalleCausa no corta la cadena circular',
   'while (c && vistos < 5) {',
   'while (c) {'],

  ['se va el corte propio (vuelve el cuelgue de 300 s de undici)',
   '    signal: AbortSignal.timeout(cortarEnMs)',
   '    signal: undefined'],

  ['el presupuesto deja de frenar el reintento',
   'const alcanza = !restante || (Date.now() - t0) + ESPERA_MS + 1000 < restante;',
   'const alcanza = true;'],

  ['el error de DATOS pierde el httpStatus (un 400 se ve como fallo de red)',
   "      aIso(t.desde) + '..' + aIso(t.hasta) + ' ' + cuerpo.slice(0, 150));\n    e.httpStatus = r.status;",
   "      aIso(t.desde) + '..' + aIso(t.hasta) + ' ' + cuerpo.slice(0, 150));\n    e.httpStatus = undefined;"],

  ['el error del TOKEN pierde el httpStatus',
   "    const e = new Error('No se pudo obtener el token (HTTP ' + r.status + ') ' + t.slice(0, 120));\n    e.httpStatus = r.status;",
   "    const e = new Error('No se pudo obtener el token (HTTP ' + r.status + ') ' + t.slice(0, 120));\n    e.httpStatus = undefined;"],

  ['el error ya no dice en que ventana fue',
   "  e.tramo = { desde: aIso(t.desde), hasta: aIso(t.hasta) };",
   '  e.tramo = undefined;'],

  ['el 401 de token vencido deja de renovar',
   '    tk = await token(true);',
   '    tk = await token(false);'],

  ['el troceo se rompe (un solo tramo gigante)',
   '  const lista = tramos(desde, hasta, opts.tramoDias);',
   '  const lista = [{ desde: desde, hasta: hasta }];'],

  ['las peticiones vuelven a ser anonimas (no se distingue que componente llama)',
   "    headers: { Authorization: 'Bearer ' + clave, Accept: 'application/json',\n               'User-Agent': agente },",
   "    headers: { Authorization: 'Bearer ' + clave, Accept: 'application/json' },"],

  ['el agente deja de limpiarse (una etiqueta puede inyectar en la cabecera)',
   "    .replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 40);",
   "    ;"],

  ['consultarRedlink no propaga el agente al tramo',
   "      agente:     opts.agente,",
   "      agente:     undefined,"],

  ['la forma { value: [...] } deja de reconocerse',
   '  return (data && (data.value || data.data)) || [];',
   '  return [];'],

  // ---- sesiones de Keycloak (lo medido el 3-dic en la consola del portal) ----
  ['vuelve el password grant en cada renovacion (una sesion por minuto)',
   '  if (_tok.refresco && Date.now() < _tok.refrescoVence) {',
   '  if (false) {'],

  ['el refresh rechazado deja de caer al login (la corrida se rompe sola)',
   "      _tok.refresco = null; _tok.refrescoVence = 0;\n    }\n  }",
   '      throw e;\n    }\n  }'],

  ['se va el candado: N llamadas en paralelo = N sesiones',
   '  if (_enVuelo) return await _enVuelo;',
   '  if (false) return null;'],

  ['el refresh_token no se guarda (nunca se puede renovar ni cerrar)',
   '  _tok.refresco = j.refresh_token || null;',
   '  _tok.refresco = null;'],

  ['cerrarSesion deja de avisarle a Keycloak',
   '  if (!rt) return false;',
   '  return false;'],

  ['cerrarSesion vuelve a poder lanzar y rompe la corrida al final',
   '  } catch (e) { return false; }',
   '  } catch (e) { throw e; }'],

  ['el contador de sesiones deja de contar (no se puede demostrar la mejora)',
   '  _tok.sesiones++;             // ESTA es la que abre sesion en Keycloak',
   '  ;'],

  // ---- contador de bytes (la discusion del trafico) ------------------------
  ['no se miden los bytes del cuerpo',
   "    opts.onMedida({ bytes: Buffer.byteLength(texto, 'utf8'), bytesRed: largoRed });",
   '    opts.onMedida({ bytes: 0, bytesRed: largoRed });'],

  ['los bytes se pisan en vez de sumarse',
   '      onMedida: m => { bytes += m.bytes; bytesRed += m.bytesRed; }',
   '      onMedida: m => { bytes = m.bytes; bytesRed = m.bytesRed; }'],

  ['el total del rango no suma los tramos',
   '  const totBytes    = medidas.reduce((a, m) => a + (m.bytes || 0), 0);',
   '  const totBytes    = 0;'],

  ['el cuerpo de un error deja de contarse (una racha de 500 = trafico cero)',
   "    if (opts && opts.onMedida) opts.onMedida({ bytes: Buffer.byteLength(cuerpo, 'utf8'), bytesRed: 0 });",
   '    ;'],

  ['content-length se confunde con los bytes del JSON',
   "  const largoRed = Number(r.headers && r.headers.get ? r.headers.get('content-length') : 0) || 0;",
   "  const largoRed = Buffer.byteLength(texto, 'utf8');"],

  ['una respuesta que no es JSON vuelve a reventar sin decir que paso',
   "    const err = new Error('Redlink devolvio algo que no es JSON en ' +\n      aIso(t.desde) + '..' + aIso(t.hasta) + ': ' + texto.slice(0, 120));",
   "    const err = e;"],
];

let muertas = 0, vivas = [];
for (const [nombre, busca, pone] of mutaciones) {
  if (!original.includes(busca)) { console.log(`  ?? ANCLA PERDIDA  ${nombre}`); vivas.push(nombre + ' (ancla)'); continue; }
  fs.writeFileSync(OBJ, original.replace(busca, pone));
  let murio = false;
  try { execFileSync(process.execPath, [SUITE], { stdio: 'pipe' }); }
  catch (e) { murio = true; }
  fs.writeFileSync(OBJ, original);
  if (murio) { muertas++; console.log(`  muerta  ${nombre}`); }
  else { vivas.push(nombre); console.log(`  VIVA    ${nombre}  <-- falta una prueba`); }
}

console.log(`\n${muertas}/${mutaciones.length} mutaciones muertas`);
if (vivas.length) { console.log('Sobrevivieron:'); vivas.forEach(v => console.log('  - ' + v)); }
process.exit(vivas.length ? 1 : 0);
