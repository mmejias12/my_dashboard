// backfill/backfill-gps.js
// Mantiene CALIENTE el histórico de paradas del GPS Condor.
//
// POR QUÉ EXISTE
// El caché de paradas (api/shared/cache-gps.js) guarda los días ya CERRADOS y
// no se los vuelve a preguntar al proveedor: una semana vencida se abre en 3
// segundos en vez de 4 minutos, y el año completo de la flota en 7. Pero el
// caché se llena SOLO cuando alguien consulta ese día. Como la pantalla se usa
// casi siempre para ver hoy, el pasado quedaba frío y el ahorro no aparecía:
// medido el 22-dic-2026, un día cerrado de hacía cuatro días seguía sin
// guardar y hubo que ir al proveedor igual.
// Este backfill cierra ese hueco: cada madrugada deja guardados los días que
// acaban de cerrar, para que nadie pague la espera en horario de trabajo.
//
// POR QUÉ LLAMA AL PROXY Y NO AL PROVEEDOR
// api/gps-stops-proxy ya tiene las credenciales en Application Settings, ya
// espera los 21 s que exige el proveedor, ya distingue "no llegó el dato" de
// "el camión no se movió", y ya escribe los blobs. Duplicar eso acá significaría
// una SEGUNDA copia de la clave del GPS —ahora en secrets de Actions— y dos
// parseos de XML que se irían separando con el tiempo. Llamando al proxy hay una
// sola implementación y la clave sigue viviendo en un solo lugar.
// La flota tampoco se escribe acá: se le pregunta al propio proxy (?diag=1), así
// que un camión nuevo entra en los dos lados a la vez.
//
// EL LÍMITE QUE MANDA
// El proveedor rechaza consultas separadas por menos de 20 segundos (código
// 109) y responde ese rechazo con HTTP 200 y cuerpo vacío — por eso un rechazo
// NO se puede leer como "sin actividad". Se va de a una patente, con GAP_MS
// entre medio. Once patentes son unos 4 minutos.
//
// Requiere en el entorno:
//   OS_SITIO   URL del sitio, sin barra final. Sin esto no corre.
// Opcionales:
//   GPS_DIAS_ATRAS   días hacia atrás a cubrir (por omisión 10)
//   GPS_GAP_MS       espera entre patentes (por omisión 21000)
//
// Uso:
//   node backfill/backfill-gps.js                    # últimos 10 días → ayer
//   node backfill/backfill-gps.js 2026-01-01 2026-12-20
//   node backfill/backfill-gps.js --dias=30

const SITIO    = String(process.env.OS_SITIO || '').trim().replace(/\/+$/, '');
const GAP_MS   = Math.max(1000, parseInt(process.env.GPS_GAP_MS || '21000', 10) || 21000);
const DIAS_DEF = Math.max(1, parseInt(process.env.GPS_DIAS_ATRAS || '10', 10) || 10);

// Tope duro: un --dias=4000 de madrugada no se puede llevar la ventana de
// mantenimiento ni castigar al proveedor. La carga inicial del histórico se
// hace a mano, no desde el cron.
const DIAS_TOPE = 400;

const args    = process.argv.slice(2);
const posic   = args.filter((a) => a.indexOf('--') !== 0);
const argDias = (args.find((a) => a.indexOf('--dias=') === 0) || '').split('=')[1];

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function p2(n) { return n < 10 ? '0' + n : '' + n; }
function iso(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function hoyChile() {
  // El día del proveedor es el de Chile, no el del runner (que corre en UTC).
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Santiago' }));
}
function menosDias(isoStr, n) {
  const d = new Date(isoStr + 'T12:00:00'); d.setDate(d.getDate() - n); return iso(d);
}
function ayerChile() { const d = hoyChile(); d.setDate(d.getDate() - 1); return iso(d); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pedirJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs || 120000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch (e) { /* se reporta abajo como cuerpo no-JSON */ }
    if (!j) throw new Error('HTTP ' + r.status + ' con cuerpo no-JSON: ' + txt.slice(0, 120));
    return j;
  } finally { clearTimeout(t); }
}

async function flotaDelProxy() {
  const d = await pedirJson(SITIO + '/api/gps-stops-proxy?diag=1', 30000);
  if (d && d.ok === false) {
    throw new Error('el proxy reporta configuración incompleta — faltan: ' + JSON.stringify(d.faltan || []));
  }
  if (!d || !Array.isArray(d.flota) || !d.flota.length) {
    throw new Error('el proxy no devolvió la flota: ' + JSON.stringify(d).slice(0, 160));
  }
  return d.flota;
}

async function main() {
  if (!SITIO) {
    console.error('[backfill-gps] ABORTA: falta OS_SITIO.');
    console.error('  → Es la URL del sitio, sin barra final. Ejemplo:');
    console.error('    OS_SITIO=https://mi-sitio.azurestaticapps.net node backfill/backfill-gps.js');
    process.exit(1);
  }

  const hasta = posic[1] || ayerChile();
  let dias = argDias ? parseInt(argDias, 10) : DIAS_DEF;
  if (!Number.isFinite(dias) || dias < 1) dias = DIAS_DEF;
  if (dias > DIAS_TOPE) {
    console.warn('[backfill-gps] --dias=' + dias + ' excede el tope de ' + DIAS_TOPE + '; se recorta.');
    dias = DIAS_TOPE;
  }
  const desde = posic[0] || menosDias(hasta, dias - 1);

  if (!ISO.test(desde) || !ISO.test(hasta)) {
    console.error('[backfill-gps] ABORTA: fechas inválidas (' + desde + ' → ' + hasta + '). Se espera AAAA-MM-DD.');
    process.exit(1);
  }
  if (desde > hasta) {
    console.error('[backfill-gps] ABORTA: el inicio (' + desde + ') es posterior al término (' + hasta + ').');
    process.exit(1);
  }

  let flota;
  try { flota = await flotaDelProxy(); }
  catch (e) {
    console.error('[backfill-gps] ABORTA: no se pudo leer la flota. ' + e.message);
    console.error('  → Revisa que OS_SITIO apunte al sitio correcto y que el proxy responda.');
    process.exit(1);
  }

  console.log('[backfill-gps] ' + desde + ' → ' + hasta + '  ·  ' + flota.length +
              ' patentes  ·  gap ' + (GAP_MS / 1000) + 's  ·  estimado ~' +
              Math.ceil(flota.length * GAP_MS / 60000) + ' min');

  // El proxy espera el formato del proveedor: AAAA/MM/DD HH:MM:SS
  const d1 = desde.replace(/-/g, '/') + ' 00:00:00';
  const d2 = hasta.replace(/-/g, '/') + ' 23:59:59';

  let guardados = 0, yaEstaban = 0, paradas = 0, sinStorage = 0;
  const fallidas = [];
  const t0 = Date.now();

  for (let i = 0; i < flota.length; i++) {
    const p = flota[i];
    const url = SITIO + '/api/gps-stops-proxy?plate=' + encodeURIComponent(p) +
                '&desde=' + encodeURIComponent(d1) + '&hasta=' + encodeURIComponent(d2) + '&time=15';
    try {
      const d = await pedirJson(url, 120000);
      const c = d.cache || {};
      const est = (d.placas || []).find((x) => x && x.plate === p) || (d.placas || [])[0] || {};

      if (c.usado === false || c.faltan_cerrados === -1) sinStorage++;
      guardados += (c.dias_guardados || 0);
      yaEstaban += (c.dias_desde_cache || 0);
      paradas   += (d.total || 0);

      // Una patente rechazada por el proveedor NO es una patente sin actividad:
      // se anota aparte para poder reintentarla, no se da por buena.
      const malEstado = est.estado && est.estado !== 'con_datos';
      const quedoPendiente = Array.isArray(d.pendientes) && d.pendientes.indexOf(p) !== -1;
      if (malEstado || quedoPendiente) fallidas.push(p + ' (' + (est.estado || 'pendiente') + ')');

      console.log('  ' + String(p).padEnd(8) +
                  ' paradas:'     + String(d.total || 0).padStart(5) +
                  '  guardados:'  + String(c.dias_guardados || 0).padStart(4) +
                  '  ya estaban:' + String(c.dias_desde_cache || 0).padStart(4) +
                  (c.faltan_cerrados > 0 ? '  faltaban:' + c.faltan_cerrados : '') +
                  (malEstado ? '  [' + est.estado + ']' : ''));
    } catch (e) {
      fallidas.push(p + ' (' + String(e.message).slice(0, 60) + ')');
      console.warn('  ' + String(p).padEnd(8) + ' FALLÓ: ' + String(e.message).slice(0, 110));
    }
    if (i < flota.length - 1) await sleep(GAP_MS);
  }

  const seg = Math.round((Date.now() - t0) / 1000);
  console.log('[backfill-gps] listo en ' + seg + 's  ·  ' + guardados + ' días guardados  ·  ' +
              yaEstaban + ' ya estaban  ·  ' + paradas + ' paradas');

  // Sin storage no se guardó NADA: la corrida se vería verde y el caché seguiría
  // vacío. Eso tiene que fallar, no pasar piola.
  if (sinStorage) {
    console.error('::error::[backfill-gps] el proxy respondió pero el caché no está activo en ' +
                  sinStorage + ' de ' + flota.length + ' consultas: no se guardó nada. ' +
                  'Revisar OS_STORAGE_CONN en las Application Settings del sitio.');
    process.exit(1);
  }

  if (fallidas.length) {
    if (fallidas.length === flota.length) {
      console.error('::error::[backfill-gps] fallaron TODAS las patentes: ' + fallidas.join(', '));
      process.exit(1);
    }
    // Parcial: se avisa, no se rompe. Que una patente choque con el límite del
    // proveedor es normal; lo que no puede pasar es que nadie se entere de que
    // el histórico quedó cojo justo en esos días.
    console.log('::warning::[backfill-gps] sin confirmar: ' + fallidas.join(', ') +
                ' — esos días se vuelven a pedir al proveedor cuando alguien los consulte.');
  }
}

main().catch(function (e) { console.error('[backfill-gps] ' + ((e && e.stack) || e)); process.exit(1); });
