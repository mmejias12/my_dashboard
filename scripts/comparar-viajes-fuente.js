/**
 * comparar-viajes-fuente.js — contrasta las DOS fuentes de Pagos SPOT antes de
 * cambiar la que está en producción.
 *
 * POR QUÉ EXISTE. transportes-pagos.html calcula lo que se le paga a los
 * transportistas spot. El proxy hoy pide el rango completo en vivo a Redlink y
 * eso dejó de caber en el corte de 45 s de Static Web Apps (HTTP 500). La
 * salida es leer el almacén frío, pero frío y vivo NO son el mismo conjunto
 * por construcción: el frío se archiva por fechaRequerida y acá se paga por
 * fechaConfirmacion. Cambiar la fuente sin medir es cambiar plata sin medir.
 *
 * QUÉ COMPARA. No los dos universos crudos —serían distintos a propósito—
 * sino las filas que la vista PAGARÍA: confirmadas dentro del período, con
 * patente, no anuladas. Si ese conjunto calza, la prefactura no puede cambiar.
 *
 * LÍMITE, dicho acá para que nadie lo lea de más: la regla de abajo es una
 * RÉPLICA de la de la vista, no la vista misma. Sirve para decidir si vale la
 * pena pasar a producción; la validación final es abrir la pantalla con la
 * fuente nueva y comparar contra una prefactura ya emitida.
 *
 * USO
 *   node scripts/comparar-viajes-fuente.js 2026-11-01 2026-11-30
 *   node scripts/comparar-viajes-fuente.js 2026-11-01 2026-11-30 --detalle
 *
 * VARIABLES (las mismas que ya usa el backfill; no se imprimen nunca)
 *   REDLINK_CLIENT_SECRET, REDLINK_USER, REDLINK_PASS   → la fuente vieja
 *   OS_STORAGE_CONN                                     → el almacén frío
 *   OPS_ORIGEN=redlink                                  → lo que hay en producción
 */
'use strict';

const path = require('path');
const BASE = path.join(__dirname, '..', 'api', 'shared');
const RL     = require(path.join(BASE, 'redlink-fetch.js'));
const transp = require(path.join(BASE, 'consulta-transporte.js'));

const RETIRO_BUFFER_DIAS = 30;   // el mismo que transportes-pagos.html

const args = process.argv.slice(2);
const DETALLE = args.includes('--detalle');
const [desde, hasta] = args.filter(a => !a.startsWith('--'));

if (!/^\d{4}-\d{2}-\d{2}$/.test(desde || '') || !/^\d{4}-\d{2}-\d{2}$/.test(hasta || '')) {
  console.error('Uso: node scripts/comparar-viajes-fuente.js <desde> <hasta> [--detalle]');
  console.error('Ejemplo: node scripts/comparar-viajes-fuente.js 2026-11-01 2026-11-30');
  process.exit(2);
}

const addDias = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dia = v => (v ? String(v).slice(0, 10) : '');
const mb  = n => (n / 1048576).toFixed(1) + ' MB';
const seg = ms => (ms / 1000).toFixed(1) + ' s';

/* RÉPLICA de lo que la vista considera pagable. Cada condición sale del
   archivo, no de la intuición:
     · el buffer de 30 días existe para pescar pedidos anteriores al período
       confirmados DENTRO de él → el corte es por fechaConfirmacion;
     · sin patente no hay camión al que pagarle (la vista lo cuenta aparte
       como "confirmadas sin camión asignado");
     · las anuladas se excluyen por defecto, con casilla para incluirlas;
     · se paga sobre cantidadConfirmada. */
function pagables(filas, d1, d2) {
  const m = new Map();
  for (const f of filas || []) {
    if (!f) continue;
    const fc = dia(f.fechaConfirmacion);
    if (!fc || fc < d1 || fc > d2) continue;
    const pat = String(f.patente || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!pat) continue;
    if (/anulad/i.test(String(f.etapaOperacion || ''))) continue;
    const id = String(f.nroPedido || '');
    if (!id || m.has(id)) continue;
    m.set(id, {
      id, patente: pat, fc,
      op: String(f.operacion || '').trim(),
      etapa: String(f.etapaOperacion || '').trim(),
      conf: Number(f.cantidadConfirmada) || 0,
      desp: Number(f.cantidadDespachada) || 0,
      sol:  Number(f.cantidadSolicitada) || 0,
      bodOri: String(f.bodegaOrigenStr || ''),
      bodDes: String(f.bodegaDestinoStr || '')
    });
  }
  return m;
}

const CLAVES_PLATA = ['patente', 'fc', 'op', 'etapa', 'conf', 'desp', 'sol', 'bodOri', 'bodDes'];

/* FAMILIA DE LA OPERACIÓN — la pregunta que decide si esto toca plata.
   Pagos SPOT agrupa POR PREFIJO (regla del repo, corregida en sep-2026 porque
   el `===` dejaba fuera 'Emision LD', 'Retiro LD', etc.) y lo que no cae en
   emisión/retiro/devolución va a un grupo propio "Sin clasificar", que la
   prefactura muestra aparte. Una diferencia en transferencias no mueve lo que
   se le paga a un transportista; una en retiros sí. */
function familia(op) {
  const o = String(op || '').trim().toLowerCase();
  if (o.indexOf('relocaliz') >= 0) return 'relocalizacion';
  if (o.startsWith('emision')) return 'emision';
  if (o.startsWith('retiro')) return 'retiro';
  if (o.startsWith('devolucion')) return 'devolucion';
  if (o.startsWith('transferencia') || o.startsWith('trans ')) return 'transferencia';
  return 'otro';
}
const PAGABLES = ['emision', 'retiro', 'devolucion'];

function porFamilia(ids, m) {
  const t = {};
  for (const k of ids) {
    const v = m.get(k), f = familia(v.op);
    (t[f] = t[f] || { n: 0, pal: 0 }).n++;
    t[f].pal += v.conf || 0;
  }
  return t;
}
function pintarFamilias(titulo, t) {
  const fams = Object.keys(t).sort();
  if (!fams.length) return;
  console.log('     ' + titulo + ': ' + fams.map(f =>
    f + ' ' + t[f].n + ' (' + t[f].pal + ' pal)').join(' · '));
}

(async () => {
  const fechaInicial = addDias(desde, -RETIRO_BUFFER_DIAS);

  console.log('');
  console.log('PERÍODO QUE SE PAGA : ' + desde + ' .. ' + hasta);
  console.log('LO QUE PIDE LA VISTA: ' + fechaInicial + ' .. ' + hasta +
              '  (' + RETIRO_BUFFER_DIAS + ' días de buffer de retiros)');
  console.log('');

  const faltan = RL.faltantes();
  if (faltan.length) {
    console.error('Faltan variables de entorno: ' + faltan.join(', '));
    process.exit(2);
  }

  // ── FUENTE VIEJA: Redlink en vivo, el rango completo ─────────────────────
  console.log('── fuente ACTUAL (Redlink en vivo, lo que hace producción hoy)');
  let viejaFilas = [], viejaMs = 0, viejaBytes = 0, viejaError = null;
  {
    const t0 = Date.now();
    try {
      const r = await RL.consultarRedlink(fechaInicial, hasta, { agente: 'comparar-viajes' });
      viejaFilas = r.filas; viejaBytes = r.bytes;
      for (const t of r.tramos) {
        console.log('   ' + t.desde + ' .. ' + t.hasta + '  ' +
          String(t.registros).padStart(6) + ' ops  ' +
          (t.bytes / 1048576).toFixed(1).padStart(6) + ' MB  (' + seg(t.ms) + ')');
      }
    } catch (e) {
      viejaError = e.message;
      console.log('   FALLÓ: ' + e.message);
      console.log('   (esto es precisamente lo que el área ve como HTTP 500)');
    }
    viejaMs = Date.now() - t0;
    if (!viejaError) {
      console.log('   total: ' + viejaFilas.length + ' filas · ' + mb(viejaBytes) +
                  ' bajados del portal · ' + seg(viejaMs));
    }
  }

  // ── FUENTE NUEVA: frío + cola viva ───────────────────────────────────────
  console.log('');
  console.log('── fuente NUEVA (almacén frío + cola viva)');
  const t1 = Date.now();
  const nueva = await transp.traerViajes(fechaInicial, hasta);
  const nuevaMs = Date.now() - t1;
  const f = nueva.fuente || {};
  console.log('   frío: ' + (f.frio_dias || 0) + ' días (margen ' +
              (f.frio_margen_dias || 0) + ' a cada lado) · vivo: ' +
              (f.vivo_filas || 0) + ' filas');
  if (f.error_frio) console.log('   error_frio: ' + f.error_frio);
  if (f.error_vivo) console.log('   error_vivo: ' + f.error_vivo);
  console.log('   total: ' + nueva.filas.length + ' filas · ' + seg(nuevaMs) +
              ' · 0 MB del portal' + ((f.vivo_filas || 0) ? ' salvo la cola viva' : ''));

  // Tamaño de la respuesta, que es el OTRO techo de 45 s (el de analisis-cliente)
  const proxy = require(path.join(__dirname, '..', 'api', 'm3link-viajes-proxy', 'index.js'));
  const crudoBytes = Buffer.byteLength(JSON.stringify(nueva.filas), 'utf8');
  const proyBytes  = Buffer.byteLength(JSON.stringify(proxy._proyectar(nueva.filas)), 'utf8');
  console.log('   respuesta al navegador: ' + mb(crudoBytes) + ' cruda → ' +
              mb(proyBytes) + ' proyectada a ' + proxy._CAMPOS.length + ' campos' +
              ' (' + (100 - proyBytes / Math.max(1, crudoBytes) * 100).toFixed(0) + '% menos)');

  if (viejaError) {
    console.log('');
    console.log('La fuente actual no pudo responder, así que no hay contra qué comparar.');
    console.log('Vuelve a correrlo con un período más corto para obtener la comparación,');
    console.log('o usa un período ya pagado cuyos números conozcas.');
    process.exit(1);
  }

  // ── LO QUE SE PAGA ───────────────────────────────────────────────────────
  const A = pagables(viejaFilas, desde, hasta);
  const B = pagables(nueva.filas, desde, hasta);

  const soloA = [...A.keys()].filter(k => !B.has(k));
  const soloB = [...B.keys()].filter(k => !A.has(k));
  const comunes = [...A.keys()].filter(k => B.has(k));

  const difieren = [];
  for (const k of comunes) {
    const a = A.get(k), b = B.get(k);
    const campos = CLAVES_PLATA.filter(c => a[c] !== b[c]);
    if (campos.length) difieren.push({ id: k, campos, a, b });
  }

  const sum = (m, ks) => ks.reduce((s, k) => s + (m.get(k).conf || 0), 0);

  console.log('');
  console.log('══ VIAJES QUE SE PAGARÍAN EN ' + desde + ' .. ' + hasta + ' ══');
  console.log('   fuente actual : ' + A.size + ' viajes · ' + sum(A, [...A.keys()]) + ' pallets confirmados');
  console.log('   fuente nueva  : ' + B.size + ' viajes · ' + sum(B, [...B.keys()]) + ' pallets confirmados');
  console.log('   en ambas      : ' + comunes.length);
  console.log('   sólo en la actual : ' + soloA.length + (soloA.length ? ' · ' + sum(A, soloA) + ' pallets que DEJARÍAN de pagarse' : ''));
  console.log('   sólo en la nueva  : ' + soloB.length + (soloB.length ? ' · ' + sum(B, soloB) + ' pallets que SE PAGARÍAN de más' : ''));
  console.log('   en ambas con algún campo distinto: ' + difieren.length);

  // ── LO QUE DECIDE: ¿las diferencias caen en operaciones que se pagan? ─────
  console.log('');
  console.log('══ LAS DIFERENCIAS, POR FAMILIA DE OPERACIÓN ══');
  const famA = porFamilia(soloA, A);
  const famB = porFamilia(soloB, B);
  const famD = porFamilia(difieren.map(d => d.id), A);
  pintarFamilias('sólo en la actual', famA);
  pintarFamilias('sólo en la nueva ', famB);
  pintarFamilias('campos distintos ', famD);

  const impacto = (t) => PAGABLES.reduce((s, f) => s + ((t[f] && t[f].n) || 0), 0);
  const palImp  = (t) => PAGABLES.reduce((s, f) => s + ((t[f] && t[f].pal) || 0), 0);
  const nPaga = impacto(famA) + impacto(famB) + impacto(famD);
  const pPaga = palImp(famA) + palImp(famB) + palImp(famD);

  console.log('');
  console.log('   En emisión / retiro / devolución —las que Pagos SPOT factura—:');
  console.log('     ' + nPaga + ' viaje(s) con diferencia · ' + pPaga + ' pallet(s)');

  const limpio = !soloA.length && !soloB.length && !difieren.length;
  console.log('');
  if (limpio) {
    console.log('✓ VEREDICTO: las dos fuentes pagan exactamente lo mismo en este período.');
  } else if (nPaga === 0) {
    console.log('✓ VEREDICTO: hay ' + (soloA.length + soloB.length + difieren.length) +
                ' diferencia(s), pero NINGUNA en operaciones que se pagan.');
    console.log('  Todas caen en transferencias y relocalizaciones, que la prefactura');
    console.log('  agrupa aparte. El monto a pagar no cambia.');
  } else {
    console.log('⚠ VEREDICTO: ' + nPaga + ' diferencia(s) SÍ caen en operaciones que se pagan.');
    console.log('  NO pasar a producción sin entender cada una.');
  }

  if (!limpio || DETALLE) {
    const muestra = (titulo, ids, m) => {
      if (!ids.length) return;
      console.log('');
      console.log('   ' + titulo + (ids.length > 20 ? '  (primeros 20 de ' + ids.length + ')' : ''));
      for (const k of ids.slice(0, 20)) {
        const v = m.get(k);
        console.log('     ' + k.padEnd(10) + ' ' + v.patente.padEnd(8) + ' ' + v.fc +
                    ' ' + String(v.conf).padStart(5) + ' pal  ' + v.op + ' · ' + v.etapa);
      }
    };
    muestra('SÓLO EN LA FUENTE ACTUAL', soloA, A);
    muestra('SÓLO EN LA FUENTE NUEVA', soloB, B);
    if (difieren.length) {
      console.log('');
      console.log('   CAMPOS DISTINTOS' + (difieren.length > 20 ? '  (primeros 20 de ' + difieren.length + ')' : ''));
      for (const d of difieren.slice(0, 20)) {
        console.log('     ' + d.id + '  ' + d.campos.map(c =>
          c + ': ' + JSON.stringify(d.a[c]) + ' → ' + JSON.stringify(d.b[c])).join(' · '));
      }
    }
  }

  // Tamaño real de lo que viajaría al navegador, ya con el recorte por ventana
  const recortadas = proxy._recortarVentana(nueva.filas, fechaInicial, hasta);
  const finBytes = Buffer.byteLength(JSON.stringify(proxy._proyectar(recortadas)), 'utf8');
  console.log('');
  console.log('RESPUESTA AL NAVEGADOR, con recorte por ventana + proyección:');
  console.log('   ' + nueva.filas.length + ' filas leídas del frío → ' +
              recortadas.length + ' en la ventana → ' + mb(finBytes));
  console.log('   (cruda sin recortar eran ' + mb(crudoBytes) + ')');

  console.log('');
  console.log('Tráfico al portal: la fuente actual bajó ' + mb(viejaBytes) +
              ' · la nueva ' + ((f.vivo_filas || 0) ? 'sólo la cola viva' : '0 MB') + '.');
  console.log('');

  await RL.cerrarSesion();
  process.exit(limpio ? 0 : 1);
})().catch(e => {
  console.error('');
  console.error('ERROR: ' + e.message);
  process.exit(1);
});
