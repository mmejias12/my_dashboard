// backfill/test-backfill-gps.js
// Prueba backfill-gps.js contra un proxy FALSO que habla como el de verdad.
// No toca el proveedor, no toca el storage y no necesita credenciales.
//   node backfill/test-backfill-gps.js

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');

const SCRIPT = path.join(__dirname, 'backfill-gps.js');
const FLOTA = ['AAAA11', 'BBBB22', 'CCCC33'];

let ok = 0, fallos = 0;

function servidor(handler) {
  return new Promise((res) => {
    const s = http.createServer((req, r) => handler(req, r));
    s.listen(0, '127.0.0.1', () => res({ s, url: 'http://127.0.0.1:' + s.address().port }));
  });
}

function correr(env, args) {
  return new Promise((res) => {
    const p = spawn(process.execPath, [SCRIPT].concat(args || []), {
      env: Object.assign({}, process.env, { GPS_GAP_MS: '10' }, env)
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });
}

function prueba(nombre, cond, detalle) {
  if (cond) { ok++; console.log('  ✔ ' + nombre + (detalle ? '  → ' + detalle : '')); }
  else { fallos++; console.log('  ✘ ' + nombre + (detalle ? '  → ' + detalle : '')); }
}

/* Proxy falso. `respuesta(plate)` decide qué devuelve cada patente, para poder
   simular el límite del proveedor sin esperar 20 segundos de verdad. */
function proxyFalso(respuesta, opciones) {
  const o = opciones || {};
  const vistas = [];
  return {
    vistas,
    handler(req, res) {
      const u = new URL(req.url, 'http://x');
      res.setHeader('Content-Type', 'application/json');
      if (u.searchParams.get('diag') === '1') {
        res.end(JSON.stringify(o.diag || { ok: true, credenciales: 'cargadas desde Application Settings', flota: FLOTA }));
        return;
      }
      const plate = u.searchParams.get('plate');
      vistas.push({ plate, desde: u.searchParams.get('desde'), hasta: u.searchParams.get('hasta') });
      res.end(JSON.stringify(respuesta(plate)));
    }
  };
}

const buena = (plate) => ({
  ok: true, total: 40,
  cache: { usado: true, faltan_cerrados: 0, dias_desde_cache: 3, dias_guardados: 7 },
  placas: [{ plate, estado: 'con_datos', paradas: 40 }],
  pendientes: []
});

async function main() {
  console.log('backfill-gps\n');

  // 1 ─ sin OS_SITIO no corre, y lo dice
  {
    const r = await correr({ OS_SITIO: '' });
    prueba('sin OS_SITIO aborta', r.code === 1 && /falta OS_SITIO/.test(r.out), 'exit ' + r.code);
  }

  // 2 ─ camino feliz: una llamada por patente, con el rango convertido
  {
    const fp = proxyFalso(buena);
    const { s, url } = await servidor(fp.handler);
    const r = await correr({ OS_SITIO: url }, ['2026-12-01', '2026-12-10']);
    s.close();
    prueba('camino feliz termina en 0', r.code === 0, 'exit ' + r.code);
    prueba('consulta UNA vez por patente', fp.vistas.length === FLOTA.length, fp.vistas.length + ' llamadas');
    prueba('convierte el rango al formato del proveedor',
      fp.vistas[0] && fp.vistas[0].desde === '2026/12/01 00:00:00' && fp.vistas[0].hasta === '2026/12/10 23:59:59',
      fp.vistas[0] && fp.vistas[0].desde + ' → ' + fp.vistas[0].hasta);
    prueba('suma los días guardados de todas', /21 días guardados/.test(r.out), '3 × 7');
    prueba('la flota la decide el proxy, no el script',
      FLOTA.every((p) => fp.vistas.some((v) => v.plate === p)));
  }

  // 3 ─ el proxy sin credenciales no se intenta igual
  {
    const fp = proxyFalso(buena, { diag: { ok: false, credenciales: 'FALTAN', faltan: ['GPS_PASSWORD'], flota: FLOTA } });
    const { s, url } = await servidor(fp.handler);
    const r = await correr({ OS_SITIO: url });
    s.close();
    prueba('proxy sin credenciales aborta antes de consultar',
      r.code === 1 && fp.vistas.length === 0 && /configuración incompleta/.test(r.out), 'exit ' + r.code);
  }

  // 4 ─ caché apagado: la corrida NO puede verse verde
  {
    const fp = proxyFalso((plate) => ({
      ok: true, total: 40,
      cache: { usado: false, faltan_cerrados: -1, error: 'sin storage' },
      placas: [{ plate, estado: 'con_datos' }], pendientes: []
    }));
    const { s, url } = await servidor(fp.handler);
    const r = await correr({ OS_SITIO: url });
    s.close();
    prueba('caché apagado falla aunque el proxy responda',
      r.code === 1 && /no se guardó nada/.test(r.out), 'exit ' + r.code);
  }

  // 5 ─ límite del proveedor en UNA patente: avisa pero no rompe
  {
    const fp = proxyFalso((plate) => plate === 'BBBB22'
      ? { ok: true, total: 0, cache: { usado: true, faltan_cerrados: 2, dias_desde_cache: 0, dias_guardados: 0 },
          placas: [{ plate, estado: 'limite_proveedor' }], pendientes: [] }
      : buena(plate));
    const { s, url } = await servidor(fp.handler);
    const r = await correr({ OS_SITIO: url });
    s.close();
    prueba('una patente limitada avisa sin romper',
      r.code === 0 && /::warning::/.test(r.out) && /BBBB22 \(limite_proveedor\)/.test(r.out), 'exit ' + r.code);
    prueba('un rechazo NO se cuenta como día guardado', /14 días guardados/.test(r.out), '2 × 7');
  }

  // 6 ─ todas fallan: eso sí es un fracaso
  {
    const fp = proxyFalso((plate) => ({
      ok: true, total: 0, cache: { usado: true, faltan_cerrados: 5, dias_guardados: 0, dias_desde_cache: 0 },
      placas: [{ plate, estado: 'sin_respuesta' }], pendientes: []
    }));
    const { s, url } = await servidor(fp.handler);
    const r = await correr({ OS_SITIO: url });
    s.close();
    prueba('si fallan todas, termina en error', r.code === 1 && /fallaron TODAS/.test(r.out), 'exit ' + r.code);
  }

  // 7 ─ una patente que el proxy deja pendiente por presupuesto
  {
    const fp = proxyFalso((plate) => plate === 'CCCC33'
      ? { ok: true, total: 0, cache: { usado: true, faltan_cerrados: 1, dias_guardados: 0, dias_desde_cache: 0 },
          placas: [], pendientes: ['CCCC33'] }
      : buena(plate));
    const { s, url } = await servidor(fp.handler);
    const r = await correr({ OS_SITIO: url });
    s.close();
    prueba('una patente pendiente se reporta', r.code === 0 && /CCCC33 \(pendiente\)/.test(r.out), 'exit ' + r.code);
  }

  // 8 ─ fechas: validación y tope
  {
    const fp = proxyFalso(buena);
    const { s, url } = await servidor(fp.handler);
    const mal = await correr({ OS_SITIO: url }, ['01-12-2026', '2026-12-10']);
    prueba('rechaza fechas que no son AAAA-MM-DD', mal.code === 1 && /fechas inválidas/.test(mal.out));
    const alReves = await correr({ OS_SITIO: url }, ['2026-12-10', '2026-12-01']);
    prueba('rechaza el rango al revés', alReves.code === 1 && /posterior al término/.test(alReves.out));
    const tope = await correr({ OS_SITIO: url }, ['--dias=4000']);
    prueba('recorta un --dias desmedido', tope.code === 0 && /excede el tope de 400/.test(tope.out));
    s.close();
  }

  // 9 ─ el proxy caído no se lee como "sin actividad"
  {
    const fp = proxyFalso(() => { throw new Error('nunca llega'); });
    const { s, url } = await servidor((req, res) => {
      const u = new URL(req.url, 'http://x');
      if (u.searchParams.get('diag') === '1') {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, flota: FLOTA }));
        return;
      }
      res.statusCode = 502; res.end('Bad Gateway');
    });
    const r = await correr({ OS_SITIO: url });
    s.close();
    prueba('un 502 del proxy cuenta como fallo, no como día vacío',
      r.code === 1 && /fallaron TODAS/.test(r.out), 'exit ' + r.code);
    void fp;
  }

  console.log('\n' + ok + ' ok, ' + fallos + ' fallos');
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
