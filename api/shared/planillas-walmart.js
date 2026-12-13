// ============================================================================
//  api/shared/planillas-walmart.js  ·  Cada aparición de una cita en un reporte
//
//  POR QUÉ EXISTE. El reporte de Walmart llega casi a diario y la misma cita
//  aparece en varios. Esa secuencia es el dato que explica el caso que trajo
//  logística el 10-nov: Walmart declara 9 un día y 20 cuatro días después. Sin
//  guardar cada aparición, lo único que se puede decir es lo que dice el último
//  archivo — y la pregunta "¿desde cuándo lo sabíamos?" no tiene respuesta.
//
//  Hasta ahora sólo se guardaban las filas de las citas que NO cruzan
//  (pendientes-cruce.js). Las que cruzan bien no dejaban rastro del reporte,
//  así que el folio confirmado no se podía reconstruir hacia atrás.
//
//  QUÉ NO ES. No es una copia del .xlsx. Se guardan las columnas que sirven
//  para trazar —cita, PO, cliente, CD, cantidades, recepción— y nada más.
//
//  APPEND-ONLY. Una aparición ocurrió: no se edita ni se borra. La misma cita
//  en el mismo archivo se deduplica al LEER, no al escribir, porque dos
//  navegadores pueden subir el mismo reporte y ninguno sabe del otro.
//
//  Blob:  contenedor PLANILLAS_CONTAINER (def. 'redtec-confirmaciones')
//         planillas/YYYY-MM.jsonl
// ============================================================================
'use strict';

const { BlobServiceClient } = require('@azure/storage-blob');

const CONN = process.env.PLANILLAS_STORAGE_CONN
          || process.env.CONFIRMACIONES_STORAGE_CONN
          || process.env.BLOB_CONNECTION_STRING
          || process.env.OS_STORAGE_CONN
          || process.env.ANDEN_STORAGE_CONN;
const CONTAINER = process.env.PLANILLAS_CONTAINER || 'redtec-confirmaciones';

// Cuántas filas acepta un cruce. Un reporte diario trae decenas; miles
// significaría que algo se rompió aguas arriba y no hay por qué escribirlo.
const MAX_FILAS = Math.max(1, parseInt(process.env.PLANILLAS_MAX || '3000', 10) || 3000);
const MESES_ATRAS = Math.max(1, parseInt(process.env.PLANILLAS_MESES || '6', 10) || 6);

function contenedor() { return BlobServiceClient.fromConnectionString(CONN).getContainerClient(CONTAINER); }
function blobMes(mes) { return 'planillas/' + mes + '.jsonl'; }
function hayStorage() { return !!CONN; }

async function streamToString(readable) {
  const chunks = [];
  for await (const c of readable) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8');
}
function esNoExiste(e) {
  const cod = String((e && (e.code || e.errorCode)) || '');
  const msg = String((e && e.message) || '');
  return !!e && (e.statusCode === 404
    || /BlobNotFound|ContainerNotFound/i.test(cod)
    || /BlobNotFound|ContainerNotFound|does not exist|not found/i.test(msg));
}

const LARGO = 120;
function texto(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return '';
  return String(v).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, LARGO);
}
function entero(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' && !v.trim()) return null;
  if (typeof v === 'boolean' || typeof v === 'object') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}
const esCita = (v) => /^\d{8}$/.test(String(v == null ? '' : v).trim());

function armarFila(f, ctx) {
  const c = ctx || {};
  const ts = c.ts || new Date().toISOString();
  return {
    ts: ts, dia: String(ts).slice(0, 10),
    archivo: texto(c.archivo), quien: texto(c.quien),
    cita: texto((f || {}).cita),
    po: texto((f || {}).po),
    rut: texto((f || {}).rut),
    cliente: texto((f || {}).cliente),
    cd: texto((f || {}).cd),
    recepcion: texto((f || {}).recepcion),
    fecha: texto((f || {}).fecha),          // fecha de recepción en el CD
    // El serial de Excel CON HORA (`rcvr_final_ts`). `fecha` lo corta al día
    // porque para cruzar basta, pero el correo al cliente muestra la hora igual
    // que el formato aprobado. Se guarda desde el 13-dic-2026: las apariciones
    // anteriores no lo traen y un correo armado sobre ellas muestra el día
    // solo, que es mejor que inventarle una hora.
    cuandoTs: (function (v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; })((f || {}).cuandoTs),
    total: entero((f || {}).total) || 0,
    malos: entero((f || {}).malos) || 0,
    canje: entero((f || {}).canje) || 0,
    // Lo que el cruce resolvió para esa cita ese día. Sin esto la trazabilidad
    // muestra qué dijo Walmart pero no qué hicimos nosotros con eso.
    folio: entero((f || {}).folio),
    bandeja: texto((f || {}).bandeja)       // porConfirmar | avisar | reconfirmar | excepcion
  };
}

async function registrar(filas, ctx) {
  const fs = (Array.isArray(filas) ? filas : []).slice(0, MAX_FILAS)
    .map(function (f) { return armarFila(f, ctx); })
    .filter(function (f) { return esCita(f.cita); });
  if (!fs.length) return { ok: true, escritos: 0, motivo: '' };
  if (!CONN) return { ok: false, escritos: 0, motivo: 'no hay almacenamiento configurado' };
  try {
    const c = contenedor();
    await c.createIfNotExists();
    const porMes = Object.create(null);
    fs.forEach(function (f) {
      const m = String(f.ts).slice(0, 7);
      (porMes[m] = porMes[m] || []).push(JSON.stringify(f));
    });
    for (const m of Object.keys(porMes)) {
      const ab = c.getAppendBlobClient(blobMes(m));
      await ab.createIfNotExists();
      const bloque = porMes[m].join('\n') + '\n';
      await ab.appendBlock(bloque, Buffer.byteLength(bloque));
    }
    return { ok: true, escritos: fs.length, motivo: '' };
  } catch (e) {
    return { ok: false, escritos: 0, motivo: (e && e.message) ? e.message : String(e) };
  }
}

async function leerMes(mes) {
  if (!CONN) return [];
  try {
    const dl = await contenedor().getBlobClient(blobMes(mes)).download();
    const txt = await streamToString(dl.readableStreamBody);
    return txt.split('\n').filter(Boolean)
      .map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } })
      .filter(Boolean);
  } catch (e) {
    if (esNoExiste(e)) return [];
    throw e;
  }
}

function mesesRecientes(hoy, cuantos) {
  const base = String(hoy || new Date().toISOString().slice(0, 10)).slice(0, 7);
  let y = Number(base.slice(0, 4)), m = Number(base.slice(5, 7));
  const out = [];
  for (let i = 0; i < Math.max(1, cuantos || MESES_ATRAS); i++) {
    out.push(y + '-' + String(m).padStart(2, '0'));
    m--; if (m < 1) { m = 12; y--; }
  }
  return out.reverse();
}

// Las apariciones de unas citas, de la MÁS NUEVA a la más vieja — igual que la
// trazabilidad de M2LINK, porque lo último que dijo Walmart es lo que manda.
//
// Se deduplica acá y no al escribir: dos personas pueden subir el mismo reporte
// y ninguna sabe de la otra. Dos filas del mismo archivo, misma cita y mismas
// cantidades son la misma aparición contada dos veces.
function apariciones(filas, citas) {
  const quiero = Object.create(null);
  (citas || []).forEach(function (c) { quiero[String(c).trim()] = 1; });
  const hay = Object.keys(quiero).length;
  const vistas = Object.create(null);
  const out = [];
  (filas || []).forEach(function (f) {
    if (!f || !esCita(f.cita)) return;
    if (hay && !quiero[String(f.cita)]) return;
    const llave = [f.cita, f.archivo, f.dia, f.total, f.malos, f.canje, f.recepcion].join('|');
    if (vistas[llave]) return;
    vistas[llave] = 1;
    out.push(f);
  });
  return out.sort(function (a, b) {
    return cuando(b).localeCompare(cuando(a)) ||
           String(b.ts || '').localeCompare(String(a.ts || '')) ||
           String(a.cita).localeCompare(String(b.cita));
  });
}

// CUÁNDO pasó lo que cuenta esta aparición: la fecha de recepción que trae el
// propio reporte de Walmart, no `dia`, que es cuándo alguien subió el archivo.
//
// Ordenar por el día de carga parece lo mismo y no lo es: los reportes no se
// suben en orden. El 19-nov-2026 se cargó el del 17 a las 14:06 y el del 16 a
// las 16:53, y la alarma tomó el del 16 como "lo último que dijo Walmart".
// Resultado: la cita 42768970 de CAMBIASO salió con "sobran 8" cuando estaba
// correcta — los 31 pallets venían rechazados el 16 y aceptados el 17.
//
// `ts` queda de desempate para dos cargas del mismo día de recepción, y `dia`
// de respaldo para las filas viejas que se guardaron sin `fecha`. Los tres
// valores son YYYY-MM-DD al compararse, así que el respaldo no mezcla escalas.
function cuando(f) {
  return String((f && f.fecha) || (f && f.dia) || '');
}

// EL UNIVERSO de citas que Walmart declaró alguna vez, y desde cuándo lo
// sabemos. Es lo que necesita el cruce al revés de walmart-nucleo.js: sin esto,
// cada transferencia de la semana pasada se vería huérfana sólo porque el
// reporte de hoy no la nombra.
//
// `desdeHistoria` es la recepción MÁS VIEJA que tenemos guardada, y es un
// freno, no un dato de adorno: una transferencia despachada antes de esa fecha
// se recibió antes de que empezáramos a guardar reportes, así que no saber
// nada de ella es ignorancia nuestra y no un incumplimiento de Walmart.
// Acusarla sería mandarle al cliente a pelear una POD de hace meses.
function universoCitas(filas) {
  const set = Object.create(null);
  let desde = '';
  (filas || []).forEach(function (f) {
    if (!f || !esCita(f.cita)) return;
    set[String(f.cita).trim()] = 1;
    const d = cuando(f);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!desde || d < desde)) desde = d;
  });
  const citas = Object.keys(set).sort();
  return { citas: citas, desdeHistoria: desde, total: citas.length };
}

// LA COBERTURA: qué días de recepción tenemos guardados, con qué archivo y
// cuándo se subió. Responde dos preguntas distintas con el mismo dato.
//
// 1. Si se puede armar el correo SEMANAL desde el historial. El reporte de
//    Walmart cubre UN día, así que una semana son cinco a siete archivos; si
//    falta uno, el correo sale incompleto y nadie lo nota. Antes de confiar en
//    un período hay que poder ver qué días tiene.
// 2. El punto 3 de Juan Carlos: "mostrar el detalle de lo cargado para fechas
//    Walmart y cuándo se subió". Es la misma tabla.
//
// LAS DOS FECHAS NO SON LA MISMA y por eso van las dos: `fecha` es cuándo
// Walmart recibió —la que manda para el período del correo— y `ts` es cuándo
// alguien subió el archivo. Los reportes no se suben en orden: el 19-nov se
// cargó el del 17 a las 14:06 y el del 16 a las 16:53. Mostrar sólo una de las
// dos ya nos costó una falsa alarma.
function coberturaPorFecha(filas) {
  const porFecha = Object.create(null);
  (filas || []).forEach(function (f) {
    if (!f || !esCita(f.cita)) return;
    const d = cuando(f);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
    if (!porFecha[d]) porFecha[d] = { fecha: d, citas: 0, filas: 0, archivos: [],
                                      primeraCarga: '', ultimaCarga: '', _vistas: Object.create(null) };
    const g = porFecha[d];
    g.filas++;
    // Una cita puede traer varias filas (POs distintas en la misma visita) y
    // puede repetirse entre archivos: se cuenta UNA vez por día.
    if (!g._vistas[f.cita]) { g._vistas[f.cita] = 1; g.citas++; }
    const a = texto(f.archivo);
    if (a && g.archivos.indexOf(a) < 0) g.archivos.push(a);
    const t = String(f.ts || '');
    if (t) {
      if (!g.primeraCarga || t < g.primeraCarga) g.primeraCarga = t;
      if (!g.ultimaCarga  || t > g.ultimaCarga)  g.ultimaCarga  = t;
    }
  });
  return Object.keys(porFecha).sort().map(function (d) {
    const g = porFecha[d];
    delete g._vistas;
    g.archivos.sort();
    return g;
  });
}

// Los días de recepción que FALTAN en un rango. Es el que decide si un período
// se puede informar: un hueco acá es un día que Walmart recibió y del que no
// tenemos reporte, así que el correo de esa semana saldría corto.
//
// No se filtran domingos ni feriados a propósito: que un día no tenga reporte
// porque no hubo recepción y que no lo tenga porque nadie lo subió se ven
// igual desde acá, y decidir cuál es requiere mirar el calendario del CD. Se
// nombran todos y que quien mire decida.
function diasFaltantes(cobertura, desde, hasta) {
  // Explícita aunque sea inalcanzable, igual que la de `ventanasDe` en
  // walmart-nucleo: una fecha mal escrita ya deja `new Date` inválido y el
  // `while` de abajo no corre, así que el resultado sería vacío de todos
  // modos. Se deja escrita porque una guarda que se lee vale más que un vacío
  // que hay que deducir — y por eso NO lleva mutación: no se puede matar.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(desde)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(hasta))) return [];
  const hay = Object.create(null);
  (cobertura || []).forEach(function (g) { if (g && g.fecha) hay[g.fecha] = 1; });
  const out = [];
  const d = new Date(String(desde) + 'T12:00:00Z');
  const fin = new Date(String(hasta) + 'T12:00:00Z');
  if (isNaN(d) || isNaN(fin)) return [];
  while (d <= fin) {
    const iso = d.toISOString().slice(0, 10);
    if (!hay[iso]) out.push(iso);
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

// LOS ARCHIVOS CARGADOS, uno por fila. Es el punto 3 de Juan Carlos: "mostrar
// el detalle de lo cargado para fechas Walmart y cuándo se subió".
//
// LAS DOS FECHAS, otra vez, porque son justamente la pregunta: la fecha de
// RECEPCIÓN es lo que el reporte dice de sí mismo —la "fecha interna" en
// palabras de JC— y el `ts` es cuándo alguien lo subió acá. Un reporte del 17
// se puede subir el 19, y de hecho pasa: el 19-nov se cargó el del 17 a las
// 14:06 y el del 16 a las 16:53. Mostrar una sola de las dos es lo que hace
// que alguien revise contra su propio archivo y crea que el dato está mal.
//
// `quien` va como lista porque dos personas pueden subir el mismo reporte sin
// saber una de la otra, y cuando eso pasa conviene que se vea.
function archivosCargados(filas) {
  const porArchivo = Object.create(null);
  (filas || []).forEach(function (f) {
    if (!f || !esCita(f.cita)) return;
    const a = texto(f.archivo) || '(sin nombre)';
    if (!porArchivo[a]) porArchivo[a] = { archivo: a, citas: 0, filas: 0,
      recepcionDesde: '', recepcionHasta: '', primeraCarga: '', ultimaCarga: '',
      quien: [], _vistas: Object.create(null) };
    const g = porArchivo[a];
    g.filas++;
    // Una cita trae varias filas cuando la visita cubre varias POs: se cuenta
    // una vez por archivo.
    if (!g._vistas[f.cita]) { g._vistas[f.cita] = 1; g.citas++; }
    const d = cuando(f);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      if (!g.recepcionDesde || d < g.recepcionDesde) g.recepcionDesde = d;
      if (!g.recepcionHasta || d > g.recepcionHasta) g.recepcionHasta = d;
    }
    const t = String(f.ts || '');
    if (t) {
      if (!g.primeraCarga || t < g.primeraCarga) g.primeraCarga = t;
      if (!g.ultimaCarga  || t > g.ultimaCarga)  g.ultimaCarga  = t;
    }
    const q = texto(f.quien);
    if (q && g.quien.indexOf(q) < 0) g.quien.push(q);
  });
  // De la carga MÁS NUEVA a la más vieja: lo último que se subió es lo que
  // alguien viene a revisar.
  return Object.keys(porArchivo).map(function (a) {
    const g = porArchivo[a];
    delete g._vistas;
    g.quien.sort();
    return g;
  }).sort(function (x, y) {
    return String(y.ultimaCarga).localeCompare(String(x.ultimaCarga)) ||
           x.archivo.localeCompare(y.archivo);
  });
}

/* EL CONTENIDO DE UN REPORTE CARGADO. Lo pidió Juan Carlos para contrastar lo
   que la plataforma leyó contra el archivo que él tiene en la mano.

   OJO, Y LA PANTALLA TIENE QUE DECIRLO: el .xlsx original NO se guarda. Esto
   son las filas que extrajimos al cargarlo, que es exactamente lo que entró al
   cruce. Si el lector del .xlsx se hubiera equivocado, acá se ve el error —
   que es justamente para lo que sirve mirar esto.

   Se filtra igual que `archivosCargados` (sólo filas con número de cita) y el
   resumen se calcula LLAMÁNDOLO a él, no repitiendo su cuenta: que la tarjeta
   diga 63 filas y el detalle muestre 61 destruiría la confianza en las dos. */
function filasDeArchivo(filas, nombre) {
  const n = texto(nombre);
  const vacio = { archivo: n, hallado: false, filas: [], total: 0, citas: 0,
                  recepcionDesde: '', recepcionHasta: '', primeraCarga: '', ultimaCarga: '',
                  quien: [], pallets: { total: 0, malos: 0, canje: 0 } };
  // Esta guarda es INALCANZABLE a prop\u00f3sito y por eso no tiene mutaci\u00f3n, con
  // el mismo criterio que `ventanasDe` en el n\u00facleo: el filtro de abajo nunca
  // calza con '' porque un archivo sin nombre se mapea a '(sin nombre)'. Est\u00e1
  // para no recorrer meses de planillas cuando no se pidi\u00f3 ning\u00fan archivo.
  if (!n) return vacio;
  // `archivosCargados` nombra "(sin nombre)" al archivo sin nombre: si acá no
  // se hiciera lo mismo, esa fila de la tabla no se podría abrir nunca.
  const mias = (filas || []).filter(function (f) {
    return f && esCita(f.cita) && (texto(f.archivo) || '(sin nombre)') === n;
  });
  if (!mias.length) return vacio;

  const pallets = mias.reduce(function (a, f) {
    a.total += entero(f.total) || 0;
    a.malos += entero(f.malos) || 0;
    a.canje += entero(f.canje) || 0;
    return a;
  }, { total: 0, malos: 0, canje: 0 });

  // De la recepción más nueva a la más vieja y, dentro de un día, por cita:
  // así las dos filas de una misma visita (dos POs) quedan juntas.
  const orden = mias.slice().sort(function (a, b) {
    return String(cuando(b)).localeCompare(String(cuando(a))) ||
           String(a.cita).localeCompare(String(b.cita)) ||
           String(a.po || '').localeCompare(String(b.po || ''));
  });

  const resumen = archivosCargados(mias)[0];
  const cuantas = resumen.filas;
  delete resumen.filas;
  return Object.assign({ hallado: true }, resumen,
                       { total: cuantas, filas: orden, pallets: pallets });
}

// Lo que cambió entre una aparición y la siguiente. Es la pregunta que trajo
// logística: la misma cita vuelve con otra cantidad.
function cambios(apar) {
  const porCita = Object.create(null);
  (apar || []).forEach(function (f) { (porCita[f.cita] = porCita[f.cita] || []).push(f); });
  const out = [];
  Object.keys(porCita).forEach(function (c) {
    // apariciones() entrega de la más nueva a la más vieja: se recorre al revés
    // para comparar cada una con la anterior en el tiempo.
    const lista = porCita[c].slice().reverse();
    for (let i = 1; i < lista.length; i++) {
      const a = lista[i - 1], b = lista[i];
      if (a.canje === b.canje && a.total === b.total) continue;
      out.push({ cita: c, de: cuando(a), a: cuando(b),
                 canjeAntes: a.canje, canjeAhora: b.canje,
                 totalAntes: a.total, totalAhora: b.total,
                 diferencia: b.canje - a.canje });
    }
  });
  return out.sort(function (x, y) { return String(y.a).localeCompare(String(x.a)); });
}

module.exports = { registrar, leerMes, mesesRecientes, apariciones, cambios, cuando, armarFila,
                   universoCitas, coberturaPorFecha, diasFaltantes, archivosCargados,
                   filasDeArchivo,
                   hayStorage, blobMes, esNoExiste, esCita, texto, entero,
                   MAX_FILAS, MESES_ATRAS, CONTAINER };
