#!/usr/bin/env node
// ============================================================================
//  scripts/revisar-pendientes-walmart.js
//
//  QUE PREGUNTA. La alarma de "citas sin transferencia" sólo sube y nunca
//  baja. Hay dos explicaciones y son muy distintas:
//
//    A) el cliente de verdad nunca emitió esas transferencias, o
//    B) algunas SI existen hoy en Redlink y el re-cruce no las encuentra.
//
//  La (B) es posible por cómo está armado el re-cruce de la página: las citas
//  pendientes se vuelven a cruzar contra `S.ops`, que son las operaciones de
//  la ventana del reporte que se está cargando (sus fechas ±20 días). Una
//  cita de hace cinco semanas se busca entonces en una ventana que ya no la
//  contiene, y aunque su transferencia exista no aparece: la cita se queda
//  abierta para siempre.
//
//  Este script contesta cuál de las dos es, buscando CADA cita pendiente en
//  una ventana que cubre SU propia fecha, no la del último reporte.
//
//  NO ESCRIBE NADA. Ni en Redlink ni en el blob de pendientes. Sólo lee y
//  cuenta, para poder decidir con dato antes de tocar la página.
//
//  Uso:   node scripts/revisar-pendientes-walmart.js [--margen 45] [--tramo 10]
//  Pide:  la conexión del blob de pendientes (PENDIENTES_STORAGE_CONN u
//         OS_STORAGE_CONN) y las credenciales de lectura que ya usa el
//         backfill. Las mismas de siempre: no hay que cargar nada nuevo.
// ============================================================================
'use strict';

const path = require('path');
const pendientes = require(path.join(__dirname, '..', 'api', 'shared', 'pendientes-cruce.js'));
const ops = require(path.join(__dirname, '..', 'api', 'shared', 'ops-fetch.js'));
const N = require(path.join(__dirname, '..', 'data', 'walmart-nucleo.js'));

function arg(nombre, def) {
  const i = process.argv.indexOf('--' + nombre);
  if (i < 0 || !process.argv[i + 1]) return def;
  const v = parseInt(process.argv[i + 1], 10);
  return isFinite(v) ? v : def;
}

const MARGEN = Math.max(1, arg('margen', 45));   // días a cada lado de la fecha de la cita
const TRAMO  = Math.max(1, arg('tramo', 10));    // tamaño de cada consulta, en días
const HOY    = new Date().toISOString().slice(0, 10);

function corrido(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function miles(n) { return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }

(async function () {
  if (!pendientes.hayStorage()) {
    console.error('Falta la conexión del blob (PENDIENTES_STORAGE_CONN u OS_STORAGE_CONN).');
    process.exit(2);
  }

  // PRIMERO decir de dónde se está leyendo. Un "0 citas" sin esto es
  // indistinguible de estar mirando otra cuenta de almacenamiento, que es
  // justo lo que pasó la primera vez que se corrió.
  const d = pendientes.diagnostico();
  console.log('Leyendo de: cuenta "' + d.cuenta + '", contenedor "' + d.contenedor +
              '", variable ' + d.variable);
  console.log('Ventana de reconstrucción: ' + d.meses + ' meses, umbral ' + d.dias + ' días\n');

  // Cuántos eventos crudos trae cada mes. Si todos dan cero, el problema no es
  // que no haya pendientes: es que no se está leyendo el blob correcto.
  const meses = pendientes.mesesRecientes(HOY, d.meses);
  let crudos = 0;
  for (const m of meses) {
    const ev = await pendientes.leerMes(m);
    crudos += ev.length;
    console.log('  ' + m + ': ' + ev.length + ' evento(s)');
  }
  console.log('');
  if (!crudos) {
    console.log('NO HAY NINGUN EVENTO en ' + d.meses + ' meses. Si la pantalla sí muestra');
    console.log('citas pendientes, entonces el api de producción está escribiendo en otra');
    console.log('cuenta o en otro contenedor: compara el valor de arriba contra las');
    console.log('Application Settings del Static Web App.');
    return;
  }

  const estados = await pendientes.leerEstado(HOY);
  const abiertas = estados.filter(e => e.estado === 'abierta');
  const cerradasYa = estados.length - abiertas.length;
  console.log('Citas en el registro: ' + estados.length + ' (' + abiertas.length +
              ' abiertas, ' + cerradasYa + ' ya resueltas)');
  const pallets = abiertas.reduce((a, e) => a + (e.pallets || 0), 0);
  const urgentes = abiertas.filter(e => e.urgente).length;

  console.log('PENDIENTES ABIERTAS: ' + miles(abiertas.length) + ' citas, ' + miles(pallets) +
              ' pallets, ' + miles(urgentes) + ' sobre el umbral de días');
  if (!abiertas.length) { console.log('No hay nada que revisar.'); return; }

  // La ventana a consultar: desde la fecha más vieja de las citas pendientes
  // menos el margen, hasta hoy. Es el punto del ejercicio: NO la ventana del
  // último reporte.
  const fechas = [];
  abiertas.forEach(function (c) {
    (c.filas || []).forEach(function (f) { if (/^\d{4}-\d{2}-\d{2}$/.test(f.fecha)) fechas.push(f.fecha); });
    if (/^\d{4}-\d{2}-\d{2}$/.test(c.fechaReporte)) fechas.push(c.fechaReporte);
  });
  fechas.sort();
  if (!fechas.length) { console.error('Las citas pendientes no traen fecha: no hay ventana que armar.'); process.exit(3); }

  const desde = corrido(fechas[0], -MARGEN);
  const hasta = HOY;
  console.log('Ventana a consultar: ' + desde + ' → ' + hasta +
              '  (origen: ' + ops.origenActivo() + ', tramos de ' + TRAMO + ' días)\n');

  const tramos = N.ventanasDe(desde, hasta, TRAMO);
  const todas = [];
  const fallaron = [];
  for (let i = 0; i < tramos.length; i++) {
    const t = tramos[i];
    process.stdout.write('  [' + (i + 1) + '/' + tramos.length + '] ' + t.desde + '..' + t.hasta + ' ');
    try {
      const filas = await ops.consultarOps(t.desde, t.hasta);
      todas.push.apply(todas, filas);
      console.log('-> ' + miles(filas.length));
    } catch (e) {
      // Un tramo que falla NO invalida el ejercicio, pero sí lo deja incompleto:
      // se nombra, para que nadie lea el resultado como si estuviera completo.
      fallaron.push(t.desde + '..' + t.hasta + ': ' + ((e && e.message) || e));
      console.log('-> FALLÓ');
    }
  }
  console.log('\nOperaciones leídas: ' + miles(todas.length) +
              (fallaron.length ? '  (ATENCIÓN: ' + fallaron.length + ' tramo(s) fallaron)' : ''));
  fallaron.forEach(f => console.log('   FALLÓ ' + f));

  // El mismo cruzar() de la página, con las mismas reglas.
  const filasWM = [];
  abiertas.forEach(function (c) { (c.filas || []).forEach(function (f) { filasWM.push(f); }); });
  const r = N.cruzar(filasWM, todas);

  const siCruzan = Object.create(null);
  r.porConfirmar.forEach(f => { siCruzan[f.cita] = { folio: f.folio, motivo: 'por confirmar' }; });
  r.reconfirmar.forEach(f => { siCruzan[f.cita] = { folio: f.folio, motivo: 'reconfirmar' }; });
  r.excepciones.forEach(function (f) {
    if (f.clave !== 'sin-match' && f.clave !== 'cita-invalida') {
      siCruzan[f.cita] = { folio: f.folio || null, motivo: f.clave };
    }
  });

  const resueltas = abiertas.filter(c => siCruzan[c.cita]);
  const deVerdad  = abiertas.filter(c => !siCruzan[c.cita]);
  const palletsResueltos = resueltas.reduce((a, e) => a + (e.pallets || 0), 0);

  console.log('\n================== RESULTADO ==================');
  console.log('YA TIENEN TRANSFERENCIA EN REDLINK: ' + miles(resueltas.length) + ' de ' +
              miles(abiertas.length) + ' citas (' + miles(palletsResueltos) + ' pallets)');
  console.log('SIGUEN SIN TRANSFERENCIA:           ' + miles(deVerdad.length) + ' citas (' +
              miles(pallets - palletsResueltos) + ' pallets)');

  if (resueltas.length) {
    console.log('\nLas que el re-cruce no estaba encontrando (primeras 25):');
    resueltas.slice(0, 25).forEach(function (c) {
      const s = siCruzan[c.cita];
      console.log('  cita ' + c.cita + '  ' + (c.cliente || '').slice(0, 32).padEnd(32) +
                  '  folio ' + (s.folio || '-') + '  ' + s.motivo + '  (' + c.dias + ' días abierta)');
    });
    console.log('\n-> Estas se cierran solas en cuanto el re-cruce mire la ventana correcta.');
  } else {
    console.log('\n-> Ninguna cruza. La alarma está diciendo la verdad: son transferencias');
    console.log('   que el cliente nunca emitió, y hay que pedírselas.');
  }

  const viejas = deVerdad.slice().sort((a, b) => b.dias - a.dias).slice(0, 10);
  if (viejas.length) {
    console.log('\nLas más antiguas sin transferencia:');
    viejas.forEach(function (c) {
      console.log('  cita ' + c.cita + '  ' + (c.cliente || '').slice(0, 32).padEnd(32) +
                  '  ' + miles(c.pallets) + ' pallets  ' + c.dias + ' días  desde ' + c.desde);
    });
  }

  const porCl = pendientes.porCliente(deVerdad);
  if (porCl.length) {
    console.log('\nPor cliente, lo que de verdad falta (top 10 por pallets):');
    porCl.slice(0, 10).forEach(function (x) {
      console.log('  ' + miles(x.pallets).padStart(6) + ' pallets  ' + String(x.citas).padStart(4) +
                  ' citas  ' + x.cliente);
    });
  }
})().catch(function (e) {
  console.error('\nERROR: ' + ((e && e.message) || e));
  process.exit(1);
});
