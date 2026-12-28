// ============================================================================
//  scripts/saldo-sistema-retail.js  ·  M3DATA
//  Cuántos pallets hay en la UBICACIÓN DE SISTEMA de una bodega, día por día.
//
//  POR QUE EXISTE. Marcelo y M2LINK publican el saldo de RETAIL descontando la
//  ubicación de sistema; el tablero propio no lo descuenta, y por eso al
//  27-12-2026 el m3link decía 588.270 donde Marcelo decía 570.018: 18.252 de
//  diferencia que no es un error de cálculo sino un concepto que ellos restan
//  y nosotros no. Mientras exista esa brecha los dos informes no se pueden
//  consolidar, y el que pierde la discusión es el nuevo.
//
//  QUE ES LA UBICACION DE SISTEMA. Cuando aparecen pallets en un centro de
//  distribución que no está registrado —y no hay cómo saber cómo llegaron— se
//  crean en esa ubicación para poder emitir el documento de retiro. Es un
//  instrumento de recuperación: no vuelven a la rotación.
//
//  POR QUE HACE FALTA UNA SEMILLA, y esto es lo primero que hay que entender
//  antes de usar esto. El saldo POR UBICACION (la tabla OIBQ de SAP) no es
//  accesible para REDTEC: llega como corte manual de TI (ver
//  scripts/importar-oibq.js). Lo que sí tenemos en los blobs binmov/ es el
//  MOVIMIENTO por ubicación. Entonces esto no mide un nivel: mide la
//  VARIACION, y la encadena desde un nivel conocido. Sin --semilla informa la
//  variación y dice que el nivel no se puede afirmar, en vez de inventarlo.
//
//  LA SEMILLA QUE HAY HOY vale 17.890 y está MEDIDA EL 26-10-2026, escrita a
//  mano en data/tablero-extra.json. Lleva dos meses congelada: el propósito de
//  este script es justamente dejar de arrastrar ese número a ciegas.
//
//  SOLO LEE. No escribe en SAP ni en los blobs; su única salida es un archivo
//  local.
//
//  USO
//    node scripts/saldo-sistema-retail.js --bodega=RETAIL \
//         --meses=2026-10,2026-11,2026-12 --semilla=17890 --al=2026-10-26 \
//         --json=data/sistema-retail.json
//
//    --bodega=   bodega del binmaestro (por omisión RETAIL)
//    --meses=    meses de binmov/ separados por coma
//    --semilla=  nivel conocido en una fecha; sin esto sólo informa variación
//    --al=       la fecha de ese nivel (obligatoria si hay semilla)
//    --json=     dónde escribir la serie (opcional)
'use strict';

/* ── lo puro: nada de red, para que la suite pueda probarlo ───────────────── */

/** Las ubicaciones de sistema de una bodega, según el maestro.
 *
 *  OJO CON EL FILTRO DE BODEGA: el maestro se arma desde los SOCIOS y un socio
 *  puede tener ubicaciones en más de una bodega, así que una ubicación de
 *  sistema de OTRA bodega no cuenta acá. Si la ubicación no trae el campo
 *  Warehouse no se adivina: se cuenta aparte y se declara, porque excluirla en
 *  silencio sería el mismo error al revés. */
function binsDeSistema(json, whs) {
  const bins = new Set();
  const objetivo = whs == null ? null : String(whs).trim();
  let deOtra = 0, sinCampo = 0, noSistema = 0;
  const detalle = [];
  for (const u of ((json && json.ubicaciones) || [])) {
    if (!u || u.AbsEntry == null) continue;
    const esSis = (u.IsSystemBin === 'tYES' || u.IsSystemBin === true);
    if (!esSis) { noSistema++; continue; }
    const w = u.Warehouse == null ? null : String(u.Warehouse).trim();
    if (objetivo && w && w !== objetivo) { deOtra++; continue; }
    if (objetivo && !w) sinCampo++;
    bins.add(u.AbsEntry);
    detalle.push({ AbsEntry: u.AbsEntry, BinCode: u.BinCode || null,
                   Description: u.Description || null, Warehouse: w });
  }
  return { bins, total: bins.size, deOtra, sinCampo, noSistema, detalle };
}

/** El movimiento neto por día de ese conjunto de ubicaciones. */
function movimientoPorDia(filas, bins) {
  const porDia = new Map();
  let usadas = 0, sinFecha = 0, fuera = 0;
  const vistas = new Set();
  for (const f of (filas || [])) {
    if (!f || !bins || !bins.has || !bins.has(f.BinAbsEntry)) { fuera++; continue; }
    const d = String(f.DocDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { sinFecha++; continue; }
    porDia.set(d, (porDia.get(d) || 0) + (Number(f.delta) || 0));
    vistas.add(f.BinAbsEntry);
    usadas++;
  }
  return { porDia, usadas, sinFecha, fuera, binsConMovimiento: vistas.size };
}

/** La serie de niveles, encadenando desde la semilla.
 *
 *  LA SEMILLA PUEDE QUEDAR EN MEDIO DEL PERIODO, y es el caso normal: el único
 *  nivel conocido es del 26-10 y los blobs empiezan antes. Entonces hacia
 *  adelante se suma y hacia atrás se RESTA, y los dos lados son igual de
 *  válidos. Si no hay semilla no se devuelve ningún nivel: devolver la
 *  variación como si fuera el saldo sería inventar un número. */
function serie(porDia, semilla, al) {
  const dias = [...porDia.keys()].sort();
  const haySem = (semilla !== null && semilla !== undefined && isFinite(Number(semilla)) && !!al);
  const out = [];
  if (!haySem) {
    let acum = 0;
    for (const d of dias) { acum += porDia.get(d); out.push({ dia: d, neto: porDia.get(d), variacion: acum, nivel: null }); }
    return { dias: out, nivelFinal: null, motivo: 'sin semilla no se puede afirmar un nivel, sólo la variación' };
  }
  /* desde la semilla hacia adelante */
  let n = Number(semilla);
  const nivel = new Map();
  for (const d of dias) {
    if (d <= al) continue;
    n += porDia.get(d);
    nivel.set(d, n);
  }
  const nFinal = n;
  /* y hacia atrás: el nivel de un día ANTERIOR es el de la semilla menos todo
     lo que se movió después de ese día y hasta la semilla, ambos incluidos. */
  let m = Number(semilla);
  for (let i = dias.length - 1; i >= 0; i--) {
    const d = dias[i];
    if (d > al) continue;
    nivel.set(d, m);
    m -= porDia.get(d);
  }
  let acum = 0;
  for (const d of dias) { acum += porDia.get(d); out.push({ dia: d, neto: porDia.get(d), variacion: acum, nivel: nivel.has(d) ? nivel.get(d) : null }); }
  return { dias: out, nivelFinal: nFinal, motivo: null };
}

/*  ¿LA SEMILLA PEGA CON LO QUE SE LEYO?
 *
 *  EL HUECO QUE ESTO TAPA. La semilla vale 17.890 al 26-10-2026. Si alguien
 *  corre esto con --meses=2026-12 solamente, el script sumaría al 17.890 nada
 *  más que diciembre y daría un número que parece bueno: entre el 26-10 y el
 *  1-12 hubo movimiento que NADIE contó. Un día de hueco es un día de
 *  movimientos que nadie sumó, y el resultado no avisa solo.
 *
 *  Por eso la fecha de la semilla tiene que caer DENTRO de lo cubierto por
 *  los blobs leídos, o a lo sumo el mismo día en que empiezan. */
function semillaPega(mesesLeidos, al) {
  if (!al) return { ok: true, motivo: null };
  const ms = (mesesLeidos || []).filter(m => /^\d{4}-\d{2}$/.test(String(m))).sort();
  if (!ms.length) return { ok: false, motivo: 'no se leyó ningún blob: no hay con qué encadenar' };
  const primero = ms[0] + '-01';
  if (al < primero) {
    return { ok: false, motivo: 'la semilla es del ' + al + ' y los blobs leídos empiezan el ' +
             primero + ': entremedio hay movimiento que nadie contó' };
  }
  return { ok: true, motivo: null };
}

/** Cuánto se movió desde la fecha de la semilla: si es ~0 el número viejo
 *  sigue sirviendo; si no, estaba mintiendo y hay que decir cuánto. */
function derivaDesde(porDia, al) {
  let n = 0, d = 0;
  for (const [dia, v] of porDia) if (dia > al) { n += v; d++; }
  return { neto: n, dias: d };
}

module.exports = { binsDeSistema, movimientoPorDia, serie, derivaDesde, semillaPega };

/* ── la corrida ───────────────────────────────────────────────────────────── */
if (require.main === module) (async () => {
  const fs = require('fs');
  const args = process.argv.slice(2);
  const opcion = (n, d) => { const a = args.find(x => x.indexOf('--' + n + '=') === 0); return a ? a.slice(n.length + 3) : d; };
  const mil = n => Number(n).toLocaleString('es-CL', { maximumFractionDigits: 0 });
  const signo = n => (Number(n) > 0 ? '+' : '') + mil(n);

  const conocidas = ['bodega', 'meses', 'semilla', 'al', 'json'];
  const rara = args.find(a => a.indexOf('--') === 0 && !conocidas.some(k => a.indexOf('--' + k + '=') === 0));
  if (rara) { console.error('Opción que no conozco: ' + rara + '\nConozco: --' + conocidas.join(' --')); process.exit(2); }

  const bodega = opcion('bodega', 'RETAIL');
  const meses = String(opcion('meses', '')).split(',').map(x => x.trim()).filter(Boolean);
  if (!meses.length) { console.error('Hace falta --meses=2026-10,2026-11,...'); process.exit(2); }
  const semilla = opcion('semilla', null);
  const al = opcion('al', null);
  if (semilla !== null && !al) { console.error('--semilla necesita --al=AAAA-MM-DD: un nivel sin fecha no se puede encadenar.'); process.exit(2); }

  const conn = process.env.OS_STORAGE_CONN || process.env.BLOB_CONNECTION_STRING;
  if (!conn) { console.error('Falta OS_STORAGE_CONN en el entorno.'); process.exit(2); }
  const { BlobServiceClient } = require('@azure/storage-blob');
  const cc = BlobServiceClient.fromConnectionString(conn)
    .getContainerClient(process.env.OS_SAP_CONTAINER || 'redtec-os-sap');
  const leer = async (n) => { const b = cc.getBlobClient(n); if (!(await b.exists())) return null; return JSON.parse((await b.downloadToBuffer()).toString('utf8')); };

  const maestro = await leer('binmaestro/' + bodega + '.json');
  if (!maestro) { console.error('Falta binmaestro/' + bodega + '.json'); process.exit(1); }
  const bs = binsDeSistema(maestro, bodega);
  console.log('Bodega     : ' + bodega);
  console.log('Ubicaciones: ' + mil(bs.total) + ' de sistema' +
              (bs.deOtra ? '   ·  ' + mil(bs.deOtra) + ' de sistema pero de OTRA bodega, no cuentan' : '') +
              (bs.sinCampo ? '   ·  ' + mil(bs.sinCampo) + ' sin campo Warehouse: entran igual' : '') +
              '   ·  ' + mil(bs.noSistema) + ' normales');
  if (!bs.total) { console.error('\nEl maestro no trae ninguna ubicación de sistema de ' + bodega + '. Nada que medir.'); process.exit(1); }
  for (const u of bs.detalle.slice(0, 8)) console.log('             ' + String(u.AbsEntry).padEnd(8) + String(u.BinCode || '').slice(0, 40).padEnd(42) + (u.Description || ''));

  const filas = [], con = [], sin = [];
  for (const m of meses) {
    const j = await leer('binmov/' + m + '.json');
    if (!j) { sin.push(m); continue; }
    con.push(m);
    for (const f of (j.filas || [])) filas.push(f);
  }
  if (!con.length) { console.error('No hay ningún blob binmov de ' + meses.join(', ')); process.exit(1); }
  console.log('Binmov     : ' + con.join(' + ') + ' · ' + mil(filas.length) + ' filas' + (sin.length ? '   (sin blob: ' + sin.join(', ') + ')' : ''));

  const mv = movimientoPorDia(filas, bs.bins);
  console.log('Movimiento : ' + mil(mv.usadas) + ' filas son de ubicación de sistema, en ' + mv.binsConMovimiento + ' ubicación(es)' +
              (mv.sinFecha ? '   ·  ' + mil(mv.sinFecha) + ' sin fecha usable' : ''));
  if (!mv.usadas) { console.log('\nNINGUNA fila del período toca una ubicación de sistema: el saldo no se movió, y el número que haya vale igual que ayer.'); }

  /*  LA GUARDA VA ANTES DE CALCULAR NADA: un nivel mal encadenado publicado
      es peor que no publicar ninguno, porque nadie lo va a cuestionar. */
  const pega = semillaPega(con, al);
  if (!pega.ok) {
    console.error('\nLA SEMILLA NO PEGA CON LO LEIDO: ' + pega.motivo + '.');
    console.error('Agrega los meses que faltan a --meses, o mueve la semilla a una fecha');
    console.error('que caiga dentro de ellos. No se calcula ningún nivel.');
    process.exit(1);
  }

  const s = serie(mv.porDia, semilla, al);
  console.log('');
  if (s.motivo) {
    console.log('NIVEL NO AFIRMABLE: ' + s.motivo + '.');
    const ult = s.dias[s.dias.length - 1];
    console.log('Variación del período: ' + signo(ult ? ult.variacion : 0) + ' en ' + s.dias.length + ' día(s) con movimiento.');
    console.log('Para el nivel hace falta --semilla=<pallets> --al=<fecha>. El único valor conocido');
    console.log('hoy es 17.890 al 2026-10-26, escrito a mano en data/tablero-extra.json.');
  } else {
    const d = derivaDesde(mv.porDia, al);
    console.log('Semilla    : ' + mil(semilla) + ' al ' + al);
    console.log('Desde ahí  : ' + signo(d.neto) + ' en ' + d.dias + ' día(s) con movimiento');
    console.log('NIVEL HOY  : ' + mil(s.nivelFinal));
    if (d.neto === 0) console.log('             (no se movió: la semilla sigue siendo el número correcto)');
    else console.log('             (la semilla llevaba ' + signo(-d.neto) + ' de atraso)');
  }

  const salida = opcion('json', null);
  if (salida) {
    const doc = {
      _que_es: 'Saldo en la ubicación de sistema de la bodega ' + bodega + ', día por día. ' +
               'NO es una lectura de SAP: es el movimiento de binmov/ encadenado desde una semilla, ' +
               'porque el saldo por ubicación (OIBQ) no es accesible para REDTEC.',
      generado: new Date().toISOString(),
      bodega: bodega, meses: con, sinBlob: sin,
      ubicaciones: bs.total, detalle: bs.detalle,
      semilla: semilla === null ? null : Number(semilla), semillaAl: al,
      nivelFinal: s.nivelFinal, motivo: s.motivo,
      dias: s.dias,
    };
    fs.writeFileSync(salida, JSON.stringify(doc, null, 2));
    console.log('\nEscrito: ' + salida);
  }
})().catch(e => { console.error(e && e.message ? e.message : e); process.exit(1); });
