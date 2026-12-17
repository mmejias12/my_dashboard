// ============================================================================
//  backfill/sonda-cambios-sap.js  ·  ¿SAP sabe QUÉ CAMBIÓ y CUÁNDO?
//
//  POR QUE EXISTE. Redlink no tiene marca de modificación: para saber qué
//  transferencias cambiaron hay que releer el período, y eso costó 2,84 GB en
//  el reproceso de diciembre. Marcelo propuso el camino corto: mirar los
//  MOVIMIENTOS EJECUTADOS DEL DIA y compararlos con nuestro histórico, porque
//  una transferencia de 2024 confirmada ayer queda registrada ayer.
//
//  LA PREGUNTA QUE RESPONDE, y es una sola: ¿SAP crea documentos HOY cuyo
//  movimiento pertenece a una operación VIEJA? Si sí, `CreateDate` es el feed
//  de cambios que a Redlink le falta, y el detector se puede construir.
//
//  NO BUSCA UNA "FECHA DE CONFIRMACION": no hace falta que SAP guarde la fecha
//  de Redlink. Hace falta que SAP haya CREADO el registro ese día, y eso es
//  `CreateDate` — el sello del propio SAP, que la aplicación no puede
//  retrodatar como sí puede hacer con la fecha contable.
//
//  TAMPOCO ADIVINA EL NOMBRE DEL CAMPO del folio del portal: lista TODOS los
//  campos de usuario que trae cada tipo de documento, con un ejemplo. El
//  nombre se descubre mirando, no suponiendo — misma regla que sonda-sap-tabla.
//
//  SOLO LEE. No escribe en SAP ni en el storage y no pide OS_STORAGE_CONN.
//  Credenciales SOLO por entorno, falla cerrado nombrando la que falta y nunca
//  su valor.
//      SAP_LOGIN_URL · SAP_USER · SAP_PASS · SAP_DB
//
//  Uso (PowerShell, desde la raíz del repo):
//    node backfill/sonda-cambios-sap.js                       # últimos 3 días
//    node backfill/sonda-cambios-sap.js --dias=7
//    node backfill/sonda-cambios-sap.js --desde=2026-12-15 --hasta=2026-12-16
//    node backfill/sonda-cambios-sap.js --entidades=StockTransfers
//    node backfill/sonda-cambios-sap.js --folio=3722561 --campo=U_HX_FOLIO
// ============================================================================
'use strict';

const S = require('./backfill-sap.js');

/* Los tipos de documento donde puede caer el movimiento de una transferencia.
   Se prueban TODOS por omisión: cuál de ellos recibe la confirmación es
   justamente lo que no sabemos, y un 404 o un cero también es respuesta. */
const ENTIDADES_DEF = ['StockTransfers', 'InventoryGenExits', 'InventoryGenEntries'];

/* Más de esto y ya no es "lo que cambió ayer": es una carga histórica.
   La guarda existe para que un --dias=400 de madrugada no se lleve el día. */
const DIAS_TOPE = 31;

const args = process.argv.slice(2);
const opcion = (n, d) => {
  const a = args.find(x => x.startsWith('--' + n + '='));
  return a ? a.slice(a.indexOf('=') + 1) : d;
};

const esFecha = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const dia = (v) => String(v === null || v === undefined ? '' : v).slice(0, 10);

function restar(fecha, n) {
  return new Date(Date.parse(fecha + 'T00:00:00Z') - n * 86400000).toISOString().slice(0, 10);
}

/* ── núcleo, puro y probable sin red ───────────────────────────────────── */

// El filtro va sobre CreateDate, NO sobre DocDate: queremos los documentos
// ESCRITOS en la ventana, sea cual sea el período al que pertenecen. Misma
// sintaxis de fecha entre comillas que ya usa traerMes en backfill-sap.
function filtroCreados(desde, hasta, campo) {
  const c = campo || 'CreateDate';
  return c + " ge '" + desde + "' and " + c + " le '" + hasta + "'";
}

// LA MEDIDA QUE DECIDE TODO: cuántos días pasaron entre el período al que el
// documento pertenece (fecha contable) y el día en que SAP lo escribió.
// Un documento creado ayer con fecha contable de 2024 es exactamente el caso
// que describió Marcelo.
function antiguedadDias(docDate, createDate) {
  const a = Date.parse(dia(docDate) + 'T00:00:00Z');
  const b = Date.parse(dia(createDate) + 'T00:00:00Z');
  if (isNaN(a) || isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

function repartir(docs) {
  const r = { total: 0, sinFecha: 0, reciente: 0, medio: 0, viejo: 0, porAnio: {}, viejos: [] };
  for (const d of (docs || [])) {
    if (!d) continue;
    r.total++;
    const n = antiguedadDias(d.DocDate, d.CreateDate);
    if (n === null) { r.sinFecha++; continue; }
    if (n <= 7)       r.reciente++;
    else if (n <= 30) r.medio++;
    else {
      r.viejo++;
      const anio = dia(d.DocDate).slice(0, 4);
      r.porAnio[anio] = (r.porAnio[anio] || 0) + 1;
      r.viejos.push({ doc: d, dias: n });
    }
  }
  // Los más antiguos primero: si el detector sirve, estos son la evidencia.
  r.viejos.sort((a, b) => b.dias - a.dias);
  return r;
}

/* Qué campos de usuario trae este tipo de documento. No se filtra por nombre
   a propósito: el del folio del portal se reconoce viéndolo. */
function camposUsuarioResumen(docs) {
  const m = {};
  for (const d of (docs || [])) {
    if (!d) continue;
    const u = S.camposUsuario(d);
    for (const k of Object.keys(u)) {
      const v = u[k];
      // Un campo que viene siempre vacío no ayuda a nadie: se cuenta aparte.
      const lleno = !(v === '' || v === null || v === undefined);
      const e = m[k] || (m[k] = { veces: 0, llenos: 0, ejemplo: '' });
      e.veces++;
      if (lleno) { e.llenos++; if (!e.ejemplo) e.ejemplo = String(v); }
    }
  }
  return Object.keys(m).sort((a, b) => m[b].llenos - m[a].llenos || a.localeCompare(b))
    .map(k => ({ campo: k, veces: m[k].veces, llenos: m[k].llenos, ejemplo: m[k].ejemplo }));
}

function ventana(hoy, dias, desde, hasta) {
  const d = esFecha(desde) ? desde : restar(hoy, Math.max(0, dias - 1));
  const h = esFecha(hasta) ? hasta : hoy;
  if (d > h) return { error: 'el rango está al revés: ' + d + ' es posterior a ' + h };
  const n = Math.round((Date.parse(h + 'T00:00:00Z') - Date.parse(d + 'T00:00:00Z')) / 86400000) + 1;
  if (n > DIAS_TOPE) {
    return { error: 'la ventana son ' + n + ' días y el tope es ' + DIAS_TOPE +
                    '. Esto es una sonda de "qué cambió", no una carga histórica.' };
  }
  return { desde: d, hasta: h, dias: n };
}

module.exports = { filtroCreados, antiguedadDias, repartir, camposUsuarioResumen,
                   ventana, restar, dia, ENTIDADES_DEF, DIAS_TOPE };

/* ── cableado ──────────────────────────────────────────────────────────── */
if (require.main === module) (async () => {
  const faltan = ['SAP_LOGIN_URL', 'SAP_USER', 'SAP_PASS', 'SAP_DB'].filter(k => !process.env[k]);
  if (faltan.length) {
    console.error('Faltan variables de entorno: ' + faltan.join(', '));
    console.error('(se nombran, nunca se imprime su valor)');
    process.exit(1);
  }

  const hoy = new Date().toISOString().slice(0, 10);
  const v = ventana(hoy, parseInt(opcion('dias', '3'), 10) || 3, opcion('desde'), opcion('hasta'));
  if (v.error) { console.error('ERROR: ' + v.error); process.exit(1); }

  const entidades = String(opcion('entidades', ENTIDADES_DEF.join(','))).split(',')
    .map(s => s.trim()).filter(Boolean);
  const muestras = Math.max(1, parseInt(opcion('muestras', '8'), 10) || 8);
  const folio = opcion('folio', '');
  const campoFolio = opcion('campo', '');

  if (folio && !campoFolio) {
    console.error('Para buscar por folio hace falta --campo=<U_...>.');
    console.error('Corre la sonda SIN --folio primero: lista los campos de usuario y ahí sale el nombre.');
    process.exit(1);
  }

  console.log('\nSONDA DE CAMBIOS EN SAP  ·  documentos CREADOS entre ' + v.desde + ' y ' + v.hasta +
              '  (' + v.dias + ' día(s))');
  console.log('Solo lee. No escribe en SAP ni en el storage.\n');

  const ses = S.crearSesion();
  const raiz = S.raizDatos(process.env.SAP_LOGIN_URL);

  for (const ent of entidades) {
    let filtro = filtroCreados(v.desde, v.hasta);
    if (folio) filtro += " and " + campoFolio + " eq '" + folio + "'";
    const url = raiz + '/' + ent + '?$filter=' + encodeURIComponent(filtro) +
                '&$orderby=' + encodeURIComponent('DocEntry asc') + '&$top=500';

    let r;
    try { r = await S.conReintentos(() => ses.get(url)); }
    catch (e) { console.log('  ' + ent.padEnd(22) + 'no se pudo consultar: ' + (e && e.message) + '\n'); continue; }

    if (r.status !== 200) {
      // Un 400 acá casi siempre significa que ESA entidad no deja filtrar por
      // CreateDate. Es respuesta, no falla: se dice y se sigue con la próxima.
      console.log('  ' + ent.padEnd(22) + 'HTTP ' + r.status + ' :: ' + String(r.body).slice(0, 160) + '\n');
      continue;
    }
    const docs = (r.json && r.json.value) || [];
    const rep = repartir(docs);

    console.log('── ' + ent + '  ·  ' + rep.total + ' documento(s) creados en la ventana');
    if (!rep.total) { console.log('   (ninguno)\n'); continue; }

    console.log('   ANTIGUEDAD (fecha contable contra fecha de creacion)');
    console.log('     mismo dia o hasta 7 dias   ' + String(rep.reciente).padStart(5));
    console.log('     entre 8 y 30 dias          ' + String(rep.medio).padStart(5));
    console.log('     MAS DE 30 DIAS             ' + String(rep.viejo).padStart(5) +
                (rep.viejo ? '   <-- los que prueban el detector' : ''));
    if (rep.sinFecha) console.log('     sin alguna de las dos fechas ' + String(rep.sinFecha).padStart(3));
    if (rep.viejo) {
      console.log('       por año de la fecha contable: ' +
        Object.keys(rep.porAnio).sort().map(a => a + ' ' + rep.porAnio[a]).join(' · '));
    }

    const cu = camposUsuarioResumen(docs);
    console.log('\n   CAMPOS DE USUARIO de este tipo de documento (' + cu.length + ')');
    if (!cu.length) console.log('     (ninguno: este tipo no trae campos U_)');
    for (const c of cu.slice(0, 15)) {
      console.log('     ' + c.campo.padEnd(26) + String(c.llenos).padStart(4) + '/' + c.veces +
                  (c.ejemplo ? '   ej: ' + c.ejemplo.slice(0, 40) : '   (siempre vacio)'));
    }

    if (rep.viejos.length) {
      console.log('\n   MUESTRA de los mas antiguos (contable vs creado)');
      for (const x of rep.viejos.slice(0, muestras)) {
        const u = S.camposUsuario(x.doc);
        const vistos = Object.keys(u).filter(k => u[k] !== '' && u[k] !== null)
          .slice(0, 3).map(k => k + '=' + String(u[k]).slice(0, 24)).join('  ');
        console.log('     DocNum ' + String(x.doc.DocNum || '-').padEnd(10) +
                    ' contable ' + dia(x.doc.DocDate) +
                    '  creado ' + dia(x.doc.CreateDate) +
                    '  (' + x.dias + ' d)  ' + vistos);
      }
    }
    console.log('');
  }

  console.log('QUE MIRAR: si "MAS DE 30 DIAS" trae documentos con fecha contable de 2024 o 2025,');
  console.log('entonces SAP escribe hoy el movimiento de operaciones viejas y el detector sirve.');
  console.log('Si todo cae en "hasta 7 dias", SAP no esta registrando esos reprocesos y hay que');
  console.log('llevarselo a Marcelo: serian confirmaciones que no llegan al inventario.\n');
})().catch(e => { console.error('ERROR: ' + (e && e.message ? e.message : e)); process.exit(1); });
