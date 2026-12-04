// ============================================================================
//  scripts/mutar-sonda-portal.js  ·  mutaciones de la sonda de latencia
//
//  Esta sonda va a usarse como evidencia frente a un proveedor. Una medicion
//  que miente a favor es peor que no medir: por eso cada mutacion de abajo es
//  una forma de que el informe se vea bien estando mal.
//
//  Correr:  node scripts/mutar-sonda-portal.js
// ============================================================================
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

const OBJ   = path.join(__dirname, 'sonda-portal.js');
const SUITE = path.join(__dirname, 'test-sonda-portal.js');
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
  ['el p90 se vuelve promedio (los episodios de lentitud desaparecen)',
   '  return o[Math.min(o.length - 1, Math.floor(o.length * p))];',
   '  return Math.round(o.reduce((a, b) => a + b, 0) / o.length);'],

  ['una caida entra al ttfb como si fuera un tiempo bueno',
   "      if (!d.ok || d.ttfb === null || d.ttfb === undefined) g.fallas++;",
   '      if (false) g.fallas++;'],

  ['una respuesta sin ttfb se cuela como medicion valida',
   "      if (!d.ok || d.ttfb === null || d.ttfb === undefined) g.fallas++;",
   '      if (!d.ok) g.fallas++;'],

  ['el informe deja de decir cuantas muestras se usaron de verdad',
   '      n: g.n, fallas: g.fallas, usadas: g.ttfb.length,',
   '      n: g.n, fallas: 0, usadas: g.n,'],

  ['deja de separar por origen (no se puede comparar adentro contra afuera)',
   "      const clave = [m.origen || '-', nombre].join(' · ');",
   "      const clave = nombre;"],

  ['deja de separar por destino (la app y el login se mezclan)',
   "    for (const nombre in (m.destinos || {})) {",
   "    for (const nombre of ['todo']) {"],

  ['se va el desglose por hora (no se puede cruzar con nuestras corridas)',
   '        g.porHora[hora] = g.porHora[hora] || [];',
   '        g.porHora[hora] = [];'],

  ['el p90 por hora se calcula sobre otra cosa',
   "      horas[h] = { n: g.porHora[h].length, p90: pct(g.porHora[h], 0.9) };",
   "      horas[h] = { n: g.porHora[h].length, p90: 0 };"],

  ['una linea con basura tumba el informe entero',
   '    let m; try { m = JSON.parse(l); } catch (e) { continue; }',
   '    let m = JSON.parse(l);'],

  ['medir() deja de marcar el ttfb (se pierde "la aplicacion pensando")',
   '      marcas.ttfb = Date.now() - t0;',
   '      ;'],

  ['un destino caido se informa como exitoso',
   "    req.on('error', e => cerrar({ ok: false, error: String(e.code || e.message || e) }));",
   "    req.on('error', e => cerrar({ ok: true, estado: 200 }));"],

  ['una URL invalida lanza en vez de devolver',
   "    } catch (e) { return cerrar({ ok: false, error: String(e.message || e) }); }",
   '    } catch (e) { throw e; }'],

  ['el timeout deja de cortar (la sonda se cuelga y no mide nada)',
   "    req.setTimeout(timeoutMs, () => { req.destroy(); cerrar({ ok: false, error: 'timeout ' + timeoutMs + ' ms' }); });",
   '    ;'],

  ['la sonda empieza a pegarle al endpoint de token (abre sesiones: seria parte del problema)',
   "{ nombre: 'accounts', url: process.env.SONDA_ACC_URL   || 'https://accounts.portalredtec.cl/realms/Redtec/.well-known/openid-configuration' }",
   "{ nombre: 'accounts', url: 'https://accounts.portalredtec.cl/realms/Redtec/protocol/openid-connect/token' }"],

  ['las dos sondas vuelven a compartir archivo y se pisan muestras',
   "  return PREFIJO + limpio + '/' + cuando.slice(0, 7) + cola + '.jsonl';",
   "  return PREFIJO + cuando.slice(0, 7) + cola + '.jsonl';"],

  ['la continuacion pisa el blob original (se perderian muestras al llenarse)',
   "  const cola = (intento && intento > 1) ? '-' + intento : '';",
   "  const cola = '';"],

  ['el origen deja de limpiarse (una etiqueta puede salirse de la carpeta)',
   "  const limpio = String(origen || 'sin-etiqueta').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 40);",
   "  const limpio = String(origen || 'sin-etiqueta');"],

  ['vuelve a informar el ttfb crudo (afuera siempre se veria mas lento por geografia)',
   "      p50: pct(g.espera, 0.5), p90: pct(g.espera, 0.9), p99: pct(g.espera, 0.99),",
   "      p50: pct(g.ttfb, 0.5), p90: pct(g.ttfb, 0.9), p99: pct(g.ttfb, 0.99),"],

  ['el max vuelve al ttfb crudo',
   "      max: g.espera.length ? Math.max.apply(null, g.espera) : null,",
   "      max: g.ttfb.length ? Math.max.apply(null, g.ttfb) : null,"],

  ['la conexion deja de descontarse del todo',
   "        g.espera.push(Math.max(0, d.ttfb - conectar));",
   "        g.espera.push(d.ttfb);"],

  ['se descuenta el TCP en vez del TLS (sobreestima la espera del servidor)',
   "        const conectar = (d.tls !== null && d.tls !== undefined) ? d.tls\n                       : (d.tcp !== null && d.tcp !== undefined) ? d.tcp",
   "        const conectar = (d.tcp !== null && d.tcp !== undefined) ? d.tcp\n                       : (d.tls !== null && d.tls !== undefined) ? d.tls"],

  ['una marca incoherente produce una espera negativa',
   "        g.espera.push(Math.max(0, d.ttfb - conectar));\n",
   "        g.espera.push(d.ttfb - conectar);\n"],

  ['el desglose por hora vuelve al ttfb crudo',
   "        g.porHora[hora].push(Math.max(0, d.ttfb - conectar));",
   "        g.porHora[hora].push(d.ttfb);"],

  ['la conexion vuelve a informarse solo con la mediana (se esconde el pico)',
   "      conexionMax: g.conexion.length ? Math.max.apply(null, g.conexion) : null,",
   "      conexionMax: pct(g.conexion, 0.5),"],

  ['el informe deja de mostrar el maximo de conexion',
   "      c(g.conexion).padStart(6) + c(g.conexion90).padStart(6) + c(g.conexionMax).padStart(6) + '        |');",
   "      c(g.conexion).padStart(6) + '              |');"],

  ['la red y el handshake se vuelven a sumar (no se distingue camino de punta)',
   "        if (hayTls && hayTcp) g.handshake.push(Math.max(0, d.tls - d.tcp));",
   "        if (hayTls && hayTcp) g.handshake.push(d.tls);"],

  ['la red se mide desde cero en vez de desde el DNS (la infla)',
   "        if (hayTcp && hayDns) g.red.push(Math.max(0, d.tcp - d.dns));",
   "        if (hayTcp) g.red.push(d.tcp);"],

  ['el handshake inventa un cero cuando no hay TLS',
   "        if (hayTls && hayTcp) g.handshake.push(Math.max(0, d.tls - d.tcp));",
   "        g.handshake.push(hayTls && hayTcp ? Math.max(0, d.tls - d.tcp) : 0);"],

  ['el informe deja de mostrar el maximo del handshake (se esconde el pico)',
   "      (c(g.handshake) + ' / ' + c(g.handshakeMax)).padStart(16) + fac(g.handshake, g.handshakeMax));",
   "      c(g.handshake).padStart(16));"],

  ['el filtro de periodo deja pasar lo de antes (contamina la comparacion)',
   "    if (desde && dia < desde) continue;",
   "    if (false) continue;"],

  ['el filtro de periodo deja pasar lo de despues',
   "    if (hasta && dia > hasta) continue;",
   "    if (false) continue;"],

  ['el informe deja de decir que horas cubre (se comparan periodos no comparables)',
   "    out.push('HORAS CUBIERTAS (UTC): ' + (lista.length ? lista.join(' ') : 'ninguna'));",
   "    ;"],

  ['el informe no declara que periodo esta mostrando',
   "    out.push('PERIODO: ' + (desde || 'inicio') + ' a ' + (hasta || 'hoy'));",
   "    ;"],

  ['la sonda deja de declarar su propio trafico',
   "      g.bytes += Number(d.bytes) || 0;",
   "      ;"],

  ['el informe esconde cuanto genero la sonda',
   "  out.push('TRÁFICO GENERADO POR ESTA SONDA: ' + totB.toLocaleString('es-CL') + ' bytes (' +",
   "  out.push('' + ("],

  ['se pierde el costo de red (no se puede explicar la diferencia entre origenes)',
   "      conexion: pct(g.conexion, 0.5),",
   "      conexion: null,"],

  ['queda un solo destino (no se distingue app lenta de login lento)',
   "  { nombre: 'api',      url: process.env.SONDA_API_URL   || 'https://api.portalredtec.cl/api/formheader/historico/433' },",
   '  '],
];

let muertas = 0, vivas = [];
for (const [nombre, busca, pone] of mutaciones) {
  if (!original.includes(busca)) { console.log(`  ?? ANCLA PERDIDA  ${nombre}`); vivas.push(nombre + ' (ancla)'); continue; }
  fs.writeFileSync(OBJ, original.replace(busca, pone));
  let murio = false;
  try { execFileSync(process.execPath, [SUITE], { stdio: 'pipe' }); } catch (e) { murio = true; }
  fs.writeFileSync(OBJ, original);
  if (murio) { muertas++; console.log(`  muerta  ${nombre}`); }
  else { vivas.push(nombre); console.log(`  VIVA    ${nombre}  <-- falta una prueba`); }
}
console.log(`\n${muertas}/${mutaciones.length} mutaciones muertas`);
if (vivas.length) { console.log('Sobrevivieron:'); vivas.forEach(v => console.log('  - ' + v)); }
process.exit(vivas.length ? 1 : 0);
