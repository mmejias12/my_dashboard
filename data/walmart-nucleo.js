/* ===========================================================================
   data/walmart-nucleo.js · el cruce Walmart ↔ Redlink, una sola vez

   Lo usan dos consumidores: la vista confirmaciones-walmart.html (en el
   navegador) y las pruebas de Node. UNA sola copia de la lógica, porque dos
   copias de la misma regla se separan sin que nadie se entere y después nadie
   sabe cuál de las dos es la que corrió.

   Sin dependencias. El .xlsx se lee con DecompressionStream, que existe en
   Chrome desde 2020 y en Node desde la 18: un .xlsx es un ZIP con XML adentro
   y eso se puede abrir sin traer una librería.
   =========================================================================== */
(function (raiz) {
'use strict';

/* ── el .xlsx, que es un ZIP ──────────────────────────────────────────────── */

// El directorio central del ZIP dice dónde empieza cada archivo, pero los
// largos de nombre y extra del ENCABEZADO LOCAL son otros. Usar los del
// directorio para saltar el encabezado es el error clásico, y deja el dato
// corrido unos bytes sin que nada avise.
function entradasZip(buf) {
  const dv = new DataView(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength);
  const u8 = new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength);
  let fin = -1;
  for (let i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new Error('No parece un .xlsx: no se encontró el final del ZIP');
  const cuantos = dv.getUint16(fin + 10, true);
  let p = dv.getUint32(fin + 16, true);
  const out = [];
  for (let i = 0; i < cuantos; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const metodo = dv.getUint16(p + 10, true);
    const comp   = dv.getUint32(p + 20, true);
    const nLargo = dv.getUint16(p + 28, true);
    const eLargo = dv.getUint16(p + 30, true);
    const cLargo = dv.getUint16(p + 32, true);
    const local  = dv.getUint32(p + 42, true);
    const nombre = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nLargo));
    const ln = dv.getUint16(local + 26, true);
    const le = dv.getUint16(local + 28, true);
    const dato = local + 30 + ln + le;
    out.push({ nombre: nombre, metodo: metodo, inicio: dato, largo: comp });
    p += 46 + nLargo + eLargo + cLargo;
  }
  return { u8: u8, entradas: out };
}

async function inflar(u8, metodo) {
  if (metodo === 0) return new TextDecoder().decode(u8);
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Este navegador no puede descomprimir el archivo. Usa Chrome o Edge actualizados.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([u8]).stream().pipeThrough(ds);
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

async function leerXlsx(buf) {
  const z = entradasZip(buf);
  const buscar = (n) => z.entradas.find(e => e.nombre === n);
  const hoja = buscar('xl/worksheets/sheet1.xml');
  if (!hoja) throw new Error('El archivo no trae hoja de cálculo');
  const sstE = buscar('xl/sharedStrings.xml');
  const sst = sstE ? leerSharedStrings(await inflar(z.u8.subarray(sstE.inicio, sstE.inicio + sstE.largo), sstE.metodo)) : [];
  return leerHoja(await inflar(z.u8.subarray(hoja.inicio, hoja.inicio + hoja.largo), hoja.metodo), sst);
}

function desescapar(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
}

// Un texto puede venir partido en varios <t> (Excel parte en los formatos).
// Quedarse con el primero corta el valor por la mitad.
function leerSharedStrings(xml) {
  const out = [];
  const re = /<si[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) {
    const t = m[1].match(/<t[^>]*>[\s\S]*?<\/t>/g) || [];
    out.push(t.map(x => desescapar(x.replace(/<t[^>]*>/, '').replace(/<\/t>/, ''))).join(''));
  }
  return out;
}

// La referencia de celda manda. Apilar las celdas en orden ignora las vacías,
// que Excel simplemente no escribe, y corre todo hacia la izquierda.
function columnaANumero(ref) {
  const letras = String(ref).replace(/\d+/g, '');
  let n = 0;
  for (let i = 0; i < letras.length; i++) n = n * 26 + (letras.charCodeAt(i) - 64);
  return n - 1;
}

function leerHoja(xml, sst) {
  const filas = [];
  const reFila = /<row[^>]*>([\s\S]*?)<\/row>/g;
  let f;
  while ((f = reFila.exec(xml))) {
    const celdas = [];
    // La celda AUTOCERRADA va primero en la alternancia. Al revés, <c r="B1"/>
    // lo muerde la primera rama (el "/" entra en [^>]*) y el cuerpo se come la
    // celda siguiente: la fila queda corrida sin que nada avise.
    const reC = /<c([^>]*)\/>|<c([^>]*)>([\s\S]*?)<\/c>/g;
    let c;
    while ((c = reC.exec(f[1]))) {
      const attrs = c[1] !== undefined ? c[1] : (c[2] || '');
      const cuerpo = c[3] || '';
      const ref = (attrs.match(/r="([A-Z]+\d+)"/) || [])[1];
      const tipo = (attrs.match(/t="([^"]+)"/) || [])[1];
      const col = ref ? columnaANumero(ref) : celdas.length;
      let v = null;
      const mv = cuerpo.match(/<v[^>]*>([\s\S]*?)<\/v>/);
      const mis = cuerpo.match(/<is[^>]*>([\s\S]*?)<\/is>/);
      if (tipo === 's' && mv) v = sst[Number(mv[1])];
      else if (tipo === 'inlineStr' && mis) v = desescapar((mis[1].match(/<t[^>]*>([\s\S]*?)<\/t>/) || [])[1] || '');
      else if (mv) { const n = Number(mv[1]); v = isNaN(n) ? desescapar(mv[1]) : n; }
      while (celdas.length < col) celdas.push(null);
      celdas[col] = v;
    }
    filas.push(celdas);
  }
  return filas;
}

// Los seriales de Excel cuentan días desde 1900 con el bisiesto fantasma que
// Lotus se inventó: 25569 es el desfase contra la época de Unix.
function serialAFecha(n) {
  const ms = Math.round((n - 25569) * 86400000);
  return new Date(ms).toISOString().slice(0, 10);
}

/* ── las columnas del reporte, por NOMBRE ─────────────────────────────────── */

// Columnas OPCIONALES: su ausencia no invalida el reporte. El PO sirve para el
// informe al cliente, pero un reporte sin esa columna sigue siendo un reporte
// válido y confirmable — exigirla haría que un archivo bueno se rechace entero
// por una columna que no decide nada.
const COLUMNAS_OPCIONALES = { po: 'po_nbr' };

const COLUMNAS = {
  cita: 'appt_nbr', rut: 'Rut', cliente: 'Razon Social', cd: 'po_dc_nbr',
  recepcion: 'rcvr_nbr', cuando: 'rcvr_final_ts', tipo: 'cntnr_type_desc',
  total: 'pallet_tot_qty', malos: 'pallet_bad_qty', canje: 'pallet_exch_qty',
  valido: 'valido'
};

// Por nombre y no por posición: el día que Walmart agregue una columna al
// medio, un lector por coordenadas lee otra cosa y no avisa.
function filasWalmart(matriz) {
  if (!matriz.length) throw new Error('La hoja vino vacía');
  const cab = matriz[0].map(x => (x === null || x === undefined) ? '' : String(x).trim());
  const idx = {};
  Object.keys(COLUMNAS).forEach(function (k) {
    const i = cab.indexOf(COLUMNAS[k]);
    if (i < 0) throw new Error('Al reporte le falta la columna "' + COLUMNAS[k] + '"');
    idx[k] = i;
  });
  Object.keys(COLUMNAS_OPCIONALES).forEach(function (k) {
    idx[k] = cab.indexOf(COLUMNAS_OPCIONALES[k]);   // -1 cuando no viene
  });
  const out = [];
  for (let r = 1; r < matriz.length; r++) {
    const f = matriz[r];
    if (!f || f[idx.cita] === null || f[idx.cita] === undefined || f[idx.cita] === '') continue;
    out.push({
      cita: String(Math.round(Number(f[idx.cita]))),
      // El PO va en el informe al cliente, y como todo lo que viene del reporte
      // no existe en Redlink: si no se arrastra desde acá, después no hay de
      // dónde sacarlo salvo volver a cruzar el .xlsx.
      po: idx.po < 0 ? '' : String(f[idx.po] === null || f[idx.po] === undefined ? '' : f[idx.po]).trim(),
      rut: String(f[idx.rut] || '').trim(),
      cliente: String(f[idx.cliente] || '').trim(),
      cd: String(f[idx.cd] === null ? '' : Math.round(Number(f[idx.cd]))),
      recepcion: String(f[idx.recepcion] === null ? '' : Math.round(Number(f[idx.recepcion]))),
      fecha: typeof f[idx.cuando] === 'number' ? serialAFecha(f[idx.cuando]) : String(f[idx.cuando] || '').slice(0, 10),
      // El MISMO dato sin cortar. `fecha` se queda con el día porque es lo
      // único que el cruce necesita, pero `rcvr_final_ts` trae la hora en el
      // decimal del serial (46347.3799537 = 21-11-2026 09:07) y el correo al
      // cliente la muestra. Guardarlo acá evita que la página vuelva a abrir
      // la matriz para buscar una columna que este módulo ya leyó.
      cuandoTs: typeof f[idx.cuando] === 'number' ? f[idx.cuando] : 0,
      total: Number(f[idx.total]) || 0,
      malos: Number(f[idx.malos]) || 0,
      canje: Number(f[idx.canje]) || 0
    });
  }
  return out;
}

/* ── el cruce ─────────────────────────────────────────────────────────────── */

const norm = (v) => (v === null || v === undefined) ? '' : String(v).trim();

// El campo de cita es libre y trae de todo: "42704805-42710381",
// "42713735 - 42716539", "42710724.". Las citas de verdad son de OCHO dígitos.
function citasDeTexto(v) { return Array.from(new Set(String(v || '').match(/\d{8}/g) || [])); }

// El reporte trae de vez en cuando filas de resumen con un número corto en la
// columna de cita y sin cliente (38046, 38044). No son citas: nombrarlas como
// "sin coincidencia en Redlink" manda a alguien a buscar en Redlink algo que
// nunca existió.
function esCita(v) { return /^\d{8}$/.test(String(v || '')); }

// Una misma cita puede venir en VARIAS filas del reporte, una por recepción.
// Del lado de Redlink esa cita es UNA transferencia, así que comparar fila por
// fila inventa diferencias que no existen.
function agruparPorCita(filas) {
  const m = new Map();
  (filas || []).forEach(function (f) {
    if (!m.has(f.cita)) m.set(f.cita, { cita: f.cita, filas: 0, total: 0, malos: 0, canje: 0,
                                        cliente: f.cliente, rut: f.rut, cd: f.cd, fecha: f.fecha,
                                        po: f.po || '', recepciones: [] });
    const g = m.get(f.cita);
    g.filas++; g.total += f.total; g.malos += f.malos; g.canje += f.canje;
    if (f.recepcion) g.recepciones.push(f.recepcion);
    if (f.fecha && (!g.fecha || f.fecha < g.fecha)) g.fecha = f.fecha;
  });
  return Array.from(m.values());
}

function indexar(ops) {
  const porCita = new Map(), conObs = [];
  (ops || []).forEach(function (o) {
    citasDeTexto(o.nroCita).forEach(function (c) {
      if (!porCita.has(c)) porCita.set(c, []);
      porCita.get(c).push(o);
    });
    if (norm(o.observacion)) conObs.push(o);
  });
  return { porCita: porCita, conObs: conObs };
}

function clasificar(grupo, idx) {
  const exactas = idx.porCita.get(grupo.cita) || [];
  if (exactas.length === 1) return { estado: 'exacta', ops: exactas };
  if (exactas.length > 1) return { estado: 'duplicada', ops: exactas };
  const porObs = idx.conObs.filter(o => norm(o.observacion).indexOf(grupo.cita) >= 0);
  if (porObs.length === 1) return { estado: 'por-observacion', ops: porObs };
  if (porObs.length > 1) return { estado: 'duplicada-observacion', ops: porObs };
  return { estado: 'sin-match', ops: [] };
}

/* ── las reglas, confirmadas por el área el 9-nov-2026 ─────────────────────── */

// CUANTO SE CONFIRMA: si Walmart recibió menos, lo recibido; si recibió más, lo
// despachado, porque no se puede confirmar más de lo que salió.
// RECONFIRMAR: la misma cita vuelve con MÁS de lo que ya está confirmado.
//
// El caso real, de los que trae logística: Walmart recibe 9 de 20, se confirma
// por 9, y días después la misma cita vuelve en el reporte diciendo 20. Los 11
// que faltan tienen que confirmarse, pero la transferencia en Redlink ya está
// en etapa confirmada — así que el cruce la mandaba a "ya confirmada" junto a
// otras cincuenta excepciones y nadie la miraba nunca. Once pallets perdidos
// en silencio, por cita.
//
// El objetivo se calcula con reglaCantidad, la MISMA de siempre: nunca más de
// lo despachado. Lo único nuevo es compararlo contra lo que Redlink ya tiene
// confirmado en vez de contra cero.
//
// El caso inverso también se nombra: si Walmart ahora declara MENOS de lo que
// ya está confirmado, no se puede desconfirmar, pero tampoco puede quedar
// callado — significa que se confirmó de más.
function reglaReconfirmacion(despachada, recibidaWM, confirmada) {
  const objetivo = reglaCantidad(despachada, recibidaWM).aConfirmar;
  const c = Number(confirmada) || 0;
  return {
    objetivo: objetivo,
    yaConfirmada: c,
    faltan: objetivo > c ? objetivo - c : 0,
    sobran: c > objetivo ? c - objetivo : 0
  };
}

// QUE SE LE AVISA AL CLIENTE: las POSITIVAS. Si despachó 10 y Walmart dice 15,
// se confirman 10 y hay que avisarle para que emita otra transferencia por los
// 5 que faltan — esos pallets están en Walmart sin respaldo.
function reglaCantidad(despachada, recibidaWM) {
  const d = Number(despachada) || 0, a = Number(recibidaWM) || 0;
  return { aConfirmar: a < d ? a : d, diferencia: a - d, porAvisar: a > d ? a - d : 0 };
}

// Las dos etapas desde las que SÍ se confirma en el circuito masivo de
// Walmart: 44 "Pendiente de Confirmación" y 43 "Pendiente Adjuntar Respaldo".
// La tabla FormMetapa marca Confirmar=true sólo en la 44, y por eso durante
// días se trató la 43 como un paso pendiente del cliente. Lo resolvió Marcelo
// el 9-nov-2026: en las confirmaciones MASIVAS de Walmart no corresponde
// adjuntar respaldo — ese paso existe para que logística no vaya documento por
// documento; por el camino masivo se confirma de una.
// Lista explícita y corta: la 46 y la 49 ya están confirmadas y la 47 está
// anulada. Y empezar con "Pendiente" no alcanza, porque las dos empiezan igual.
const ETAPAS_CONFIRMABLES = [/pendiente\s+de\s+confirmaci/i, /pendiente\s+adjuntar\s+respaldo/i];
const RE_ANULADA = /anulad/i;
// Los servicios que van a Walmart por el circuito de transferencia, por NOMBRE
// exacto y no por un regex que adivine. Medido en vivo el 9-nov sobre 14.430
// operaciones: "Transferencias" (servicioId 28, 731 a bodegas ZWM*) y
// "Trans Diferenciada" (servicioId 70, 1.061 a ZWM*) usan la MISMA máquina de
// etapas —43 Pendiente Respaldo, 44 Pendiente de Confirmación, 46 Confirmada,
// 47 Anulada, 49 Reconfirmada— y "Trans Diferenciada" ya acumulaba 698
// confirmadas por 12.519 pallets. Un regex /transferenc/i dejaba fuera a la
// más grande de las dos.
// Lista explícita a propósito: cuando aparezca un servicio nuevo tiene que
// salir como excepción CON SU NOMBRE, no colarse ni desaparecer en silencio.
const SERVICIOS_TRANSFERENCIA = ['transferencia', 'transferencias', 'trans diferenciada'];
const etapaDe = (op) => String((op && op.etapaOperacion) || '');
const etapaConfirmable = (op) => { const e = etapaDe(op); return ETAPAS_CONFIRMABLES.some(re => re.test(e)); };
const esAnulada = (op) => RE_ANULADA.test(etapaDe(op));
const esTransferencia = (op) => {
  const n = norm(op && op.operacion).toLowerCase();
  return !n || SERVICIOS_TRANSFERENCIA.indexOf(n) >= 0;
};

// Dos señales independientes, porque con una sola ya nos equivocamos: una
// operación en etapa "Pendiente" puede traer fecha de confirmación con la
// cantidad en cero.
function estaConfirmada(op) {
  const n = Number(op && op.cantidadConfirmada) || 0;
  return n > 0 && !/^\s*pendiente/i.test(etapaDe(op));
}

/* ── el resultado: tres bandejas ──────────────────────────────────────────── */

// Nada desaparece en silencio. Toda cita entra a alguna bandeja con su motivo,
// porque una fila que falta en una lista que alguien va a ejecutar no se nota
// hasta que el cliente reclama.
function cruzar(filasWM, ops, opciones) {
  const o = opciones || {};
  const grupos = agruparPorCita(filasWM);
  const idx = indexar(ops);
  const porConfirmar = [], excepciones = [], avisar = [], reconfirmar = [];
  const vistos = Object.create(null);

  grupos.forEach(function (g) {
    const c = clasificar(g, idx);
    const base = { cita: g.cita, cliente: g.cliente, rut: g.rut, cd: g.cd, fecha: g.fecha,
                   po: g.po || '',
                   recepciones: g.recepciones, totalWM: g.total, canjeWM: g.canje, malosWM: g.malos };

    if (!esCita(g.cita)) { excepciones.push(Object.assign(base, { clave: 'cita-invalida', motivo: 'el número de cita no tiene 8 dígitos: no es una cita de Walmart' })); return; }
    if (c.estado === 'sin-match') { excepciones.push(Object.assign(base, { clave: 'sin-match', motivo: 'sin coincidencia en Redlink' })); return; }
    if (c.ops.length !== 1) {
      excepciones.push(Object.assign(base, { clave: 'cita-ambigua', motivo: 'la cita cae en ' + c.ops.length + ' operaciones' }));
      return;
    }
    const op = c.ops[0];
    const fila = Object.assign(base, {
      folio: op.nroPedido, etapa: etapaDe(op), operacion: op.operacion || '',
      docId: op.formHeaderiD, clienteRedlink: op.clienteOrigenStr || '',
      servicio: norm(op.operacion),
      despachada: Number(op.cantidadDespachada) || 0,
      confirmada: Number(op.cantidadConfirmada) || 0,
      bodega: op.bodegaDestinoStr || '', via: c.estado
    });
    const r = reglaCantidad(fila.despachada, g.canje);
    fila.aConfirmar = r.aConfirmar;
    fila.diferencia = r.diferencia;
    fila.porAvisar = r.porAvisar;

    if (r.porAvisar > 0) avisar.push(fila);

    if (esAnulada(op))            { excepciones.push(Object.assign({}, fila, { clave: 'anulada', motivo: 'transferencia anulada' })); return; }
    if (!esTransferencia(op))     { excepciones.push(Object.assign({}, fila, { clave: 'no-transferencia', motivo: 'la operación no es una transferencia: ' + fila.operacion })); return; }
    if (estaConfirmada(op)) {
      // Ya está confirmada, pero ¿por cuánto? Si Walmart ahora declara más,
      // esto no es una excepción: es trabajo pendiente.
      const rc = reglaReconfirmacion(fila.despachada, g.canje, fila.confirmada);
      fila.yaConfirmada = rc.yaConfirmada;
      fila.objetivo = rc.objetivo;
      fila.faltanPorConfirmar = rc.faltan;
      if (rc.faltan > 0) {
        reconfirmar.push(Object.assign({}, fila, { clave: 'reconfirmar',
          motivo: 'confirmada por ' + rc.yaConfirmada + ' y Walmart ahora declara ' + rc.objetivo +
                  ': faltan ' + rc.faltan }));
        return;
      }
      if (rc.sobran > 0) {
        excepciones.push(Object.assign({}, fila, { clave: 'confirmada-de-mas',
          motivo: 'confirmada por ' + rc.yaConfirmada + ' y Walmart ahora declara ' + rc.objetivo +
                  ': ' + rc.sobran + ' de más' }));
        return;
      }
      excepciones.push(Object.assign({}, fila, { clave: 'ya-confirmada', motivo: 'ya estaba confirmada' }));
      return;
    }
    if (o.exigirEtapa && !etapaConfirmable(op)) {
      excepciones.push(Object.assign({}, fila, { clave: 'etapa', motivo: 'etapa "' + fila.etapa + '": todavía no es confirmable' }));
      return;
    }
    if (!(r.aConfirmar > 0))      { excepciones.push(Object.assign({}, fila, { clave: 'cantidad-cero', motivo: 'la cantidad a confirmar da cero' })); return; }
    if (fila.folio == null)       { excepciones.push(Object.assign({}, fila, { clave: 'sin-folio', motivo: 'la operación no trae folio' })); return; }

    vistos[fila.folio] = (vistos[fila.folio] || 0) + 1;
    porConfirmar.push(fila);
  });

  // Dos citas que caen en el mismo folio confirmarían dos veces la misma
  // transferencia. No se suman ni se elige una: salen las dos, nombradas.
  const limpias = [];
  porConfirmar.forEach(function (f) {
    if (vistos[f.folio] > 1) excepciones.push(Object.assign({}, f, { clave: 'folio-repetido', motivo: 'el mismo folio sale de ' + vistos[f.folio] + ' citas' }));
    else limpias.push(f);
  });
  limpias.sort((a, b) => Number(a.folio) - Number(b.folio));
  avisar.sort((a, b) => b.porAvisar - a.porAvisar);
  excepciones.sort((a, b) => String(a.motivo).localeCompare(String(b.motivo)));

  return { porConfirmar: limpias, excepciones: excepciones, avisar: avisar,
           reconfirmar: reconfirmar, citas: grupos.length };
}

/* ── el corte semanal ─────────────────────────────────────────────────────── */

// LA REGLA, tal como la pidió Juan Carlos el 11-dic-2026: "confirmación Walmart
// debe tener corte semana anterior a la ya vencida, ejemplo: el 21 de diciembre
// mando la info de la semana 7-13". O sea NO la semana que acaba de cerrar, sino
// la anterior a ésa.
//
// Está medido que la regla aguanta: sobre los 20 reportes de oct-nov (1.435
// citas) el 99,4% de las citas se declara UNA sola vez y nunca vuelve, y el
// máximo entre la primera y la última declaración de una misma cita son 7 días.
// Con una semana de colchón, el corte cubre el 100% de lo observado.
//
// La semana va de LUNES a DOMINGO. El cálculo es uno solo y se lee: el lunes de
// la semana en curso, menos dos semanas.
//   · lunes 21-dic → lunes de su semana 21-dic → menos 14 → 7-dic .. 13-dic ✓
//   · lunes 14-dic → 30-nov .. 6-dic
//   · domingo 13-dic → su semana arranca el lunes 7 → 23-nov .. 29-nov, que es
//     correcto: el domingo 13 la semana 7-13 todavía no cerró
// Correr una fecha en días, en UTC y anclando al mediodía. UTC a propósito y
// no hora local: el corte semanal se calcula igual lo corra el navegador de
// alguien en Santiago o un script en un runner en otro huso. El mediodía evita
// que un cambio de horario de verano mueva el día.
function masDias(iso, n) {
  const d = new Date(String(iso) + 'T12:00:00Z');
  if (isNaN(d)) return '';
  d.setUTCDate(d.getUTCDate() + Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function lunesDe(iso) {
  const d = new Date(String(iso) + 'T12:00:00Z');
  if (isNaN(d)) return '';
  // getUTCDay da 0 para domingo; acá la semana arranca el LUNES, así que el
  // domingo tiene que valer 6 y no 0 — si no, el domingo saltaría a la semana
  // siguiente y el corte se correría siete días.
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

function semanaCorte(hoy, semanasAtras) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(String(hoy || '')) ? String(hoy) : '';
  if (!base) return null;
  const atras = Number.isFinite(Number(semanasAtras)) ? Number(semanasAtras) : 2;
  const lun = lunesDe(base);
  if (!lun) return null;
  const desde = masDias(lun, -7 * atras);
  const hasta = masDias(desde, 6);
  return { desde: desde, hasta: hasta, semanasAtras: atras };
}

/* ── armar el reporte de una semana desde el historial ────────────────────── */

// POR QUÉ ESTO EXISTE. El .xlsx de Walmart cubre UN día, así que un correo
// semanal son cinco a siete archivos. Pedirle al operador que los cargue juntos
// es frágil: si falta uno, el correo sale corto y nadie se entera. El historial
// de planillas ya tiene cada fila de cada reporte cargado, con su fecha de
// recepción, así que la semana se arma de ahí y el correo sale con un botón.
//
// DOS COSAS QUE HAY QUE HACER BIEN O EL CORREO MIENTE:
//
// 1. DEDUPLICAR. `agruparPorCita` SUMA total/malos/canje de las filas de una
//    cita, así que si el mismo reporte se cargó dos veces —y pasa: dos personas
//    lo suben sin saber una de la otra— las cantidades saldrían al doble. La
//    llave de identidad de una recepción es cita + recepción + PO: dos filas
//    con esa misma llave son la misma recepción contada de nuevo.
//
// 2. QUE GANE LA MÁS NUEVA. Cuando una cita vuelve con otra cantidad (el caso
//    9→20 que trajo logística), la declaración que vale es la ÚLTIMA. Se ordena
//    por fecha de RECEPCIÓN y recién después por `ts`: los reportes no se suben
//    en orden —el 19-nov se cargó el del 17 a las 14:06 y el del 16 a las
//    16:53— y ordenar por carga ya nos costó una falsa alarma.
const cuandoDe = (f) => String((f && f.fecha) || (f && f.dia) || '');

function filasDeHistorial(filas, desde, hasta) {
  const d1 = String(desde || ''), d2 = String(hasta || '');
  // La guarda es explícita aunque el filtro de abajo ya dejaría todo afuera con
  // un rango inválido o dado vuelta: se lee mejor que deducir un vacío, y de
  // paso evita recorrer el historial entero para nada. Por lo mismo no lleva
  // mutación: no se puede matar.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d1) || !/^\d{4}-\d{2}-\d{2}$/.test(d2) || d2 < d1) {
    return { filas: [], apariciones: 0, repetidas: 0, reemplazadas: 0, archivos: [] };
  }
  const mejor = new Map();
  const archivos = [];
  let apariciones = 0, repetidas = 0, reemplazadas = 0;

  (filas || []).forEach(function (f) {
    if (!f || !esCita(f.cita)) return;
    const cu = cuandoDe(f);
    if (cu < d1 || cu > d2) return;
    apariciones++;
    const a = norm(f.archivo);
    if (a && archivos.indexOf(a) < 0) archivos.push(a);

    const llave = [String(f.cita), norm(f.recepcion), norm(f.po)].join('|');
    const previa = mejor.get(llave);
    if (!previa) { mejor.set(llave, f); return; }
    repetidas++;
    const mas = cu > cuandoDe(previa) ||
                (cu === cuandoDe(previa) && String(f.ts || '') > String(previa.ts || ''));
    if (mas) { mejor.set(llave, f); reemplazadas++; }
  });

  // A la forma que devuelve filasWalmart, que es lo que comen cruzar() y el
  // correo. `cuandoTs` es el serial con HORA del .xlsx: el historial sólo lo
  // guarda desde el 13-dic-2026, así que para semanas viejas el correo muestra
  // el día sin hora en vez de inventarla.
  const salida = [...mejor.values()].map(function (f) {
    return { cita: String(f.cita), po: norm(f.po), rut: norm(f.rut), cliente: norm(f.cliente),
             cd: norm(f.cd), recepcion: norm(f.recepcion), fecha: cuandoDe(f),
             total: Number(f.total) || 0, malos: Number(f.malos) || 0, canje: Number(f.canje) || 0,
             cuandoTs: Number(f.cuandoTs) || 0 };
  }).sort(function (a, b) {
    return a.fecha.localeCompare(b.fecha) || a.cita.localeCompare(b.cita) ||
           a.recepcion.localeCompare(b.recepcion);
  });

  archivos.sort();
  return { filas: salida, apariciones: apariciones, repetidas: repetidas,
           reemplazadas: reemplazadas, archivos: archivos };
}

/* ── el cruce al revés: transferencias que Walmart nunca declaró ──────────── */

// POR QUÉ EXISTE. `cruzar()` camina las citas del reporte hacia Redlink y
// nunca al revés. Una transferencia que SALIÓ de la bodega del cliente y que
// Walmart jamás declaró no aparece en ninguna de las cuatro bandejas, porque
// no hay cita que la nombre: no es que esté mal clasificada, es que no existe
// en el recorrido. Son los pallets que quedaron en el retail sin respaldo, y
// es el punto que pidió Juan Carlos el 11-dic-2026: "todo lo que Walmart
// indica que no recibió es lo que el cliente debe gestionar con Walmart
// (recuperar la POD)".
//
// EL UNIVERSO, acotado a propósito. Entra a la revisión sólo lo que va a un CD
// de Walmart (ZWM*): ese es el único descarte que se hace en silencio, porque
// las emisiones y los retiros del resto del portal no tienen nada que ver con
// este circuito y serían miles de filas. Ya adentro, NADA desaparece sin
// nombre — igual que en `cruzar`, cada transferencia sale en alguna lista con
// su motivo. Si mañana aparece un servicio nuevo hacia ZWM, sale nombrado.
//
// LA MADUREZ es la regla que hace que la lista sirva. Una transferencia
// despachada ayer todavía no tiene por qué estar en un reporte, y decirle al
// cliente que Walmart no la recibió sería mentirle. Medido el 11-dic-2026
// sobre los 20 reportes guardados (1.461 filas, 1.435 citas, del 23-oct al
// 22-nov): el 99,4% de las citas se declara UNA vez y nunca vuelve, y la
// separación máxima entre dos apariciones de la misma cita fue de 7 días. De
// ahí el 7 por defecto — no de una corazonada.
//
// EL CORTE contra el que se mide es la fecha más nueva del reporte, no "hoy".
// Un reporte que se cruza una semana después no puede exigirle a Walmart que
// hubiera declarado algo que todavía estaba fresco cuando el reporte se cerró.
//
// LO YA CONFIRMADO NO ES HUÉRFANO. Si Redlink trae cantidadConfirmada > 0,
// alguien la confirmó contra un reporte — probablemente anterior al historial
// de planillas, que empezó en noviembre de 2026. Meterlas inundaría el correo
// con casos cerrados hace semanas.
//
// DOS LISTAS, NO UNA. La transferencia que SÍ trae número de cita y ese número
// no aparece en ningún reporte es un reclamo con número en mano: el cliente le
// pide la POD a Walmart por esa cita. La que no trae cita en ninguna parte es
// otra cosa — no se puede reclamar lo que no tiene número — y la acción es del
// cliente en el portal, no en Walmart. Juntarlas mandaría al cliente a
// reclamar con las manos vacías.
//
// EL PISO DEL HISTORIAL. Antes de la primera planilla guardada no sabemos qué
// dijo Walmart, así que todo lo anterior se vería huérfano por ignorancia
// nuestra. `desdeHistoria` corta ahí, y lo que queda afuera sale con su motivo.
const RE_BODEGA_WM = /^\s*ZWM/i;
const GRACIA_DIAS = 7;

function esDestinoWalmart(op, re) {
  return (re instanceof RegExp ? re : RE_BODEGA_WM).test(norm(op && op.bodegaDestinoStr));
}

// La fecha con la que se mide la espera, en orden y nombrada: el despacho es
// el hecho que importa (el pallet salió de la bodega); si la operación no lo
// trae, la fecha requerida; y al final la hora de ingreso, que siempre está.
// Sin este orden una transferencia sin fechaDespacho quedaría sin medir y se
// iría a la lista de excluidas por un campo vacío.
function fechaDeSalida(op) {
  const o = op || {};
  const cands = [o.fechaDespacho, o.fechaRequerida, o.horaIngreso];
  for (let i = 0; i < cands.length; i++) {
    const d = norm(cands[i]).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  }
  return '';
}

function diasEntre(a, b) {
  const t0 = new Date(String(a) + 'T12:00:00').getTime();
  const t1 = new Date(String(b) + 'T12:00:00').getTime();
  if (!isFinite(t0) || !isFinite(t1)) return null;
  return Math.round((t1 - t0) / 86400000);
}

const esIso = (v) => /^\d{4}-\d{2}-\d{2}$/.test(norm(v));

function transferenciasSinCita(ops, filasWM, opciones) {
  const o = opciones || {};
  const re = o.bodega instanceof RegExp ? o.bodega : RE_BODEGA_WM;
  const gracia = Number.isFinite(Number(o.diasGracia)) ? Number(o.diasGracia) : GRACIA_DIAS;
  const fechas = (filasWM || []).map(f => norm(f && f.fecha)).filter(esIso).sort();
  const hasta = esIso(o.hasta) ? norm(o.hasta) : (fechas.length ? fechas[fechas.length - 1] : '');
  const piso  = esIso(o.desdeHistoria) ? norm(o.desdeHistoria) : '';

  // Todas las citas que Walmart declaró alguna vez: las del reporte que se
  // está cruzando MÁS las del historial. Con sólo las de hoy, cada
  // transferencia de la semana pasada saldría huérfana.
  const conocidas = Object.create(null);
  (filasWM || []).forEach(function (f) { const c = norm(f && f.cita); if (esCita(c)) conocidas[c] = 1; });
  (o.citasConocidas || []).forEach(function (v) { const c = norm(v); if (esCita(c)) conocidas[c] = 1; });

  const podPendiente = [], sinCitaRegistrada = [], excluidas = [];
  let universo = 0;

  (ops || []).forEach(function (op) {
    if (!op) return;
    if (!esDestinoWalmart(op, re)) return;
    universo++;

    const fila = {
      folio: (op.nroPedido === null || op.nroPedido === undefined) ? null : op.nroPedido,
      docId: op.formHeaderiD,
      cliente: norm(op.clienteOrigenStr),
      bodega: norm(op.bodegaDestinoStr),
      operacion: norm(op.operacion),
      etapa: etapaDe(op),
      despachada: Number(op.cantidadDespachada) || 0,
      confirmada: Number(op.cantidadConfirmada) || 0,
      citas: Array.from(new Set(citasDeTexto(op.nroCita).concat(citasDeTexto(op.observacion)))),
      salida: fechaDeSalida(op),
      dias: null
    };
    const sumar = function (lista, clave, motivo) {
      lista.push(Object.assign({}, fila, { clave: clave, motivo: motivo }));
    };

    if (!esTransferencia(op))   return sumar(excluidas, 'no-transferencia', 'la operación no es una transferencia: ' + (fila.operacion || '(sin nombre)'));
    if (esAnulada(op))          return sumar(excluidas, 'anulada', 'transferencia anulada');
    if (!(fila.despachada > 0)) return sumar(excluidas, 'sin-despacho', 'no despachó pallets');
    if (fila.confirmada > 0)    return sumar(excluidas, 'ya-confirmada', 'confirmada por ' + fila.confirmada + ': el respaldo existe');
    if (!fila.salida)           return sumar(excluidas, 'sin-fecha', 'la operación no trae fecha de despacho');
    if (piso && fila.salida < piso) return sumar(excluidas, 'fuera-de-historia', 'despachada antes del primer reporte guardado (' + piso + ')');
    if (!hasta)                 return sumar(excluidas, 'sin-corte', 'no hay fecha de corte para medir la espera');
    fila.dias = diasEntre(fila.salida, hasta);
    if (fila.dias < gracia)     return sumar(excluidas, 'reciente', 'despachada hace ' + fila.dias + ' día(s): todavía puede aparecer en un reporte');

    if (!fila.citas.length)     return sumar(sinCitaRegistrada, 'sin-cita', 'la transferencia no tiene número de cita registrado');
    const faltan = fila.citas.filter(function (c) { return !conocidas[c]; });
    if (!faltan.length) return;
    sumar(podPendiente, 'no-reportada', 'la cita ' + faltan.join(', ') + ' no aparece en ningún reporte de Walmart');
  });

  // Por folio, que es el número con el que logística y el cliente hablan.
  const porFolio = function (a, b) { return (Number(a.folio) || 0) - (Number(b.folio) || 0); };
  podPendiente.sort(porFolio);
  sinCitaRegistrada.sort(porFolio);
  excluidas.sort(function (a, b) { return String(a.motivo).localeCompare(String(b.motivo)) || porFolio(a, b); });

  // Los totales acá y no en la plantilla: un total calculado dentro del HTML
  // no se puede probar.
  const suma = function (l) { return l.reduce(function (a, f) { return a + (Number(f.despachada) || 0); }, 0); };
  return { podPendiente: podPendiente, sinCitaRegistrada: sinCitaRegistrada,
           excluidas: excluidas, universo: universo,
           palletsPod: suma(podPendiente), palletsSinCita: suma(sinCitaRegistrada),
           corte: hasta, diasGracia: gracia, pisoHistoria: piso };
}

const FAMILIAS = {
  'ya-confirmada':   'ya confirmadas',
  'confirmada-de-mas': 'confirmadas por MÁS de lo que Walmart declara hoy',
  'sin-match':       'sin coincidencia en Redlink',
  'etapa':           'esperan respaldo',
  'anulada':         'anuladas',
  'no-transferencia':'no son transferencias',
  'cita-ambigua':    'la cita cae en varias operaciones',
  'folio-repetido':  'el folio sale de varias citas',
  'cita-invalida':   'el número no es una cita',
  'cantidad-cero':   'la cantidad da cero',
  'sin-folio':       'la operación no trae folio',
  // las del cruce al revés (transferenciasSinCita)
  'no-reportada':    'Walmart nunca las declaró',
  'sin-cita':        'no tienen número de cita registrado',
  'sin-despacho':    'no despacharon pallets',
  'sin-fecha':       'no traen fecha de despacho',
  'reciente':        'todavía pueden aparecer en un reporte',
  'fuera-de-historia': 'despachadas antes del primer reporte guardado',
  'sin-corte':       'sin fecha de corte para medir la espera'
};

// De mayor a menor, y con empate resuelto por nombre para que dos corridas del
// mismo reporte no muestren el mismo resumen en distinto orden.
function resumenMotivos(excepciones) {
  const cuenta = new Map();
  (excepciones || []).forEach(function (e) {
    const k = e && e.clave ? e.clave : 'otro';
    cuenta.set(k, (cuenta.get(k) || 0) + 1);
  });
  return Array.from(cuenta.entries())
    .map(([clave, n]) => ({ clave: clave, n: n, texto: FAMILIAS[clave] || clave }))
    .sort((a, b) => (b.n - a.n) || a.texto.localeCompare(b.texto));
}

// Partir la ventana de consulta en tramos. Medido el 10-nov-2026: con Redlink
// lento, 2 días responden en 1 segundo y 10 días mueren a los 21 con un 502
// del proxy. La página pedía ~40 días de una, así que en un día malo no
// funcionaba. El umbral no es fijo: depende de cómo esté el servidor.
function ventanasDe(desde, hasta, dias) {
  const paso = Math.max(1, parseInt(dias, 10) || 5);
  const d0 = new Date(String(desde) + 'T12:00:00'), d1 = new Date(String(hasta) + 'T12:00:00');
  // Explícito aunque el for tampoco correría: una guarda que se lee vale más
  // que un vacío que hay que deducir.
  if (isNaN(d0) || isNaN(d1) || d1 < d0) return [];
  const DIA = 86400000, out = [];
  for (let t = d0.getTime(); t <= d1.getTime(); t += paso * DIA) {
    const fin = Math.min(t + (paso - 1) * DIA, d1.getTime());
    out.push({ desde: new Date(t).toISOString().slice(0, 10),
               hasta: new Date(fin).toISOString().slice(0, 10) });
  }
  return out;
}

// ¿Dos rangos de fecha se pisan? Sirve para decidir si un tramo que no se pudo
// traer importa o no: /proxy/ops sirve los días cerrados desde nuestro blob
// (instantáneo) y sólo los últimos 2 en vivo contra Redlink, que es la parte
// que falla. Un hueco en esa cola viva no afecta a un reporte de Walmart cuyas
// recepciones son de hace días: esas transferencias se despacharon antes y
// salen del blob.
function seSolapan(a, b) {
  if (!a || !b || !a.desde || !a.hasta || !b.desde || !b.hasta) return false;
  return String(a.desde) <= String(b.hasta) && String(b.desde) <= String(a.hasta);
}

function csvDeConfirmar(filas) {
  const out = ['folio;cantRecibida'];
  (filas || []).forEach(f => out.push(String(f.folio) + ';' + String(f.aConfirmar)));
  return out.join('\r\n') + '\r\n';
}
function tsvDeConfirmar(filas) {
  return (filas || []).map(f => String(f.folio) + '\t' + String(f.aConfirmar)).join('\n');
}

// La ventana de operaciones tiene que cubrir las fechas del reporte más un
// margen: una transferencia despachada el día anterior aparece en el reporte
// de hoy, y sin el margen no cruza.
function ventanaDeReporte(filasWM, margen) {
  const m = Number.isFinite(Number(margen)) ? Number(margen) : 20;
  const fechas = (filasWM || []).map(f => f.fecha).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
  if (!fechas.length) return null;
  const corrido = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
  return { desde: corrido(fechas[0], -m), hasta: corrido(fechas[fechas.length - 1], m) };
}

const API = { entradasZip, leerXlsx, leerSharedStrings, leerHoja, columnaANumero, serialAFecha,
              COLUMNAS, COLUMNAS_OPCIONALES, filasWalmart, citasDeTexto, esCita, agruparPorCita, indexar, clasificar,
              SERVICIOS_TRANSFERENCIA, ETAPAS_CONFIRMABLES,
              reglaCantidad, etapaConfirmable, esAnulada, esTransferencia, estaConfirmada,
              cruzar, reglaReconfirmacion, FAMILIAS,
              transferenciasSinCita, esDestinoWalmart, fechaDeSalida, diasEntre,
              semanaCorte, lunesDe, masDias, filasDeHistorial, cuandoDe,
              RE_BODEGA_WM, GRACIA_DIAS, resumenMotivos, csvDeConfirmar, tsvDeConfirmar, ventanaDeReporte,
              ventanasDe, seSolapan };

if (typeof module !== 'undefined' && module.exports) module.exports = API;
else raiz.WalmartNucleo = API;

})(typeof self !== 'undefined' ? self : this);
