/* correo-walmart.js — el correo al cliente de las confirmaciones de Walmart.
 *
 * QUE RESUELVE. Logística pide que al cliente le llegue un correo cuando el
 * reporte de Walmart muestra una diferencia, con lo confirmado y las
 * diferencias, en el formato que ya aprobaron (`correo_confirmaciones_walmart.html`,
 * carpeta wallmart): Nro Pedido, Cita, PO, Fecha recepción, CD recepción,
 * Pallets, Aceptados, Rechazados, y fila de Total.
 *
 * QUE NO HACE: no envía. Devuelve el HTML armado para copiar y pegar en
 * Outlook. El envío automático es una decisión aparte y necesita un emisor y
 * una libreta de casillas que hoy no existen; mientras no estén, un correo que
 * sale solo hacia un cliente es un riesgo sin red.
 *
 * DE DONDE SALEN LOS DATOS. Del resultado de `cruzar()` del núcleo más las
 * filas crudas del reporte. A propósito NO se toca `walmart-nucleo.js`: lo
 * único que falta ahí es la HORA de recepción (el núcleo corta el serial de
 * Excel al día porque para cruzar el día basta), y eso se saca de las filas
 * crudas que la página ya tiene en la mano. Un campo nuevo en el núcleo
 * obligaba a revisar sus 41 pruebas para una columna que sólo usa el correo.
 *
 * UNA CITA = UNA FILA. El reporte manda varias filas por cita (POs distintas
 * en la misma visita) y Redlink tiene UNA transferencia por cita. El correo
 * habla el idioma del cliente, que es la cita, así que se agrupa igual que el
 * cruce: comparar fila por fila inventa diferencias que no existen.
 */
(function (raiz) {
'use strict';

/* ── el logo, el mismo del formato aprobado ───────────────────────────────── */
const LOGO = 'data:image/png;base64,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';

/* ── los centros de distribución ──────────────────────────────────────────── */

// El reporte trae el CD como código (`po_dc_nbr`) y el cliente lo reconoce por
// nombre. MEDIDO sobre 1.461 filas de 20 reportes (23-oct a 22-nov-2026): los
// códigos son exactamente TRES. Mientras logística no confirme cuál es cuál,
// el correo muestra el código con su rótulo y no un nombre adivinado — un CD
// equivocado en un correo al cliente es peor que un número.
const CENTROS = {
  '6009': '',
  '6011': '',
  '6020': ''
};

// Un código que no esté en la tabla sale con su número A LA VISTA. Nunca en
// blanco: una celda vacía en el correo se lee como que el dato no existe.
function nombreCentro(codigo) {
  const c = String(codigo === null || codigo === undefined ? '' : codigo).trim();
  if (!c) return 'Sin CD';
  return CENTROS[c] || ('CD ' + c);
}

/* ── fechas ───────────────────────────────────────────────────────────────── */

// `rcvr_final_ts` es un serial de Excel CON hora en la parte decimal:
// 46347.379953703705 = 21-11-2026 09:07. Se lee en UTC, igual que
// `serialAFecha` del núcleo, para que el día que salga acá sea el mismo día
// que usó el cruce. Leerlo en hora local haría que una recepción de las 23:40
// apareciera con fecha distinta en el correo y en la lista.
function fechaHoraDeSerial(n) {
  const v = Number(n);
  if (!isFinite(v) || v <= 0) return '';
  const iso = new Date(Math.round((v - 25569) * 86400000)).toISOString();
  return iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) + ' ' + iso.slice(11, 16);
}

// YYYY-MM-DD -> DD-MM-YYYY. Sin Date de por medio: `new Date('2026-11-21')`
// es medianoche UTC y en Chile eso es el día anterior.
function fechaChilena(iso) {
  const s = String(iso || '');
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
  return s.slice(8, 10) + '-' + s.slice(5, 7) + '-' + s.slice(0, 4);
}

/* ── texto seguro ─────────────────────────────────────────────────────────── */

// Todo lo que viene del reporte pasa por acá antes de entrar al HTML. Una
// razón social con "&" o un PO con "<" rompen el correo, y un nombre de
// cliente es texto de un tercero: no se interpola crudo.
function esc(v) {
  return String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }

// Miles con punto, como se lee en Chile.
function miles(n) {
  const v = Math.round(num(n));
  return String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, '.').replace(/^/, v < 0 ? '-' : '');
}

/* ── las citas del reporte, indexadas ─────────────────────────────────────── */

// Lo que el cruce no arrastra y el correo necesita: la HORA de recepción y los
// PO de la cita. Una cita con dos PO muestra las dos, separadas por coma: el
// cliente las busca por PO y esconder una lo manda a preguntar.
function indicePorCita(filasWM) {
  const ix = Object.create(null);
  (filasWM || []).forEach(function (f) {
    const c = String(f.cita || '');
    if (!c) return;
    if (!ix[c]) ix[c] = { cita: c, ts: 0, pos: [], cd: '', cliente: '', rut: '' };
    const g = ix[c];
    const t = num(f.cuandoTs || f.ts || 0);
    if (t > 0 && (g.ts === 0 || t < g.ts)) g.ts = t;
    const po = String(f.po || '').trim();
    if (po && g.pos.indexOf(po) < 0) g.pos.push(po);
    if (!g.cd && f.cd) g.cd = String(f.cd);
    if (!g.cliente && f.cliente) g.cliente = String(f.cliente);
    if (!g.rut && f.rut) g.rut = String(f.rut);
  });
  return ix;
}

/* ── todas las citas del cruce, sin repetir ───────────────────────────────── */

// `cruzar()` reparte cada cita en UNA de tres bandejas —porConfirmar,
// reconfirmar, excepciones— y `avisar` es una lista ADEMAS, con copias de
// filas que ya están en otra. Unir las tres da todas las citas una sola vez;
// sumar `avisar` duplicaría las que tienen diferencia, que son justo las que
// el correo tiene que mostrar bien.
function todasLasCitas(cruce) {
  const c = cruce || {};
  const out = [];
  ['porConfirmar', 'reconfirmar', 'excepciones'].forEach(function (k) {
    (Array.isArray(c[k]) ? c[k] : []).forEach(function (f) {
      out.push(Object.assign({}, f, { bandeja: k }));
    });
  });
  return out;
}

/* ── una fila del correo ──────────────────────────────────────────────────── */

// CONFIRMADO es lo que quedó escrito en Redlink, no lo que Walmart aceptó. Son
// cosas distintas justo cuando importa: si Walmart dice 15 y el cliente
// despachó 10, lo confirmado es 10 y los otros 5 son el aviso. Mostrar 15 como
// confirmado le diría al cliente que está cubierto cuando no lo está.
function filaDeCorreo(f, ix) {
  const g = ix[String(f.cita || '')] || { ts: 0, pos: [], cd: '' };
  const despachado = num(f.despachada);
  const aceptados = num(f.canjeWM);
  const rechazados = num(f.malosWM);
  const pallets = num(f.totalWM);
  const yaConf = num(f.yaConfirmada || f.confirmada);
  const confirmado = yaConf > 0 ? yaConf : num(f.aConfirmar);
  // DOS cosas distintas que antes estaban juntas. `sin-match` es que la cita no
  // existe en Redlink: eso va al aviso al cliente, porque no hay respaldo. Que
  // la operación no traiga folio es otra cosa —la transferencia existe— y sólo
  // impide mostrar el número de pedido. Contarlas juntas le diría al cliente
  // que tiene citas sin transferencia cuando sí las tiene.
  const sinTransferencia = (f.clave === 'sin-match');
  const pedido = (f.folio === null || f.folio === undefined) ? '' : String(f.folio);

  return {
    cita: String(f.cita || ''),
    pedido: pedido,
    po: (g.pos && g.pos.length ? g.pos.join(', ') : String(f.po || '')),
    cuando: fechaHoraDeSerial(g.ts) || fechaChilena(f.fecha),
    cd: nombreCentro(g.cd || f.cd),
    pallets: pallets,
    aceptados: aceptados,
    rechazados: rechazados,
    despachado: despachado,
    confirmado: confirmado,
    // La POSITIVA: Walmart declara más de lo que respalda la transferencia.
    // Es la que deja pallets de REDTEC en Walmart sin documento y la que el
    // cliente tiene que regularizar emitiendo otra transferencia.
    porAvisar: num(f.porAvisar),
    sinTransferencia: sinTransferencia,
    clave: String(f.clave || ''),
    bandeja: String(f.bandeja || '')
  };
}

/* ── el agrupado por cliente ──────────────────────────────────────────────── */

// Se agrupa por la razón social DEL REPORTE, no por la de Redlink: es la que
// el cliente reconoce y la que va en el encabezado del correo. Si el reporte
// no la trae se usa la de Redlink antes de dar la cita por huérfana.
function nombreCliente(f) {
  return String(f.cliente || f.clienteRedlink || '').trim();
}

// Una razón social escrita de dos maneras es el mismo cliente. Se compara en
// mayúsculas, sin acentos y sin puntuación; los puntos se BORRAN en vez de
// volverse espacio, porque "S.A." tiene que quedar "SA" y no "S A".
function llaveNombre(v) {
  return String(v == null ? '' : v).toUpperCase()
    .replace(/[\u00C1\u00C0\u00C4\u00C2]/g, 'A').replace(/[\u00C9\u00C8\u00CB\u00CA]/g, 'E')
    .replace(/[\u00CD\u00CC\u00CF\u00CE]/g, 'I').replace(/[\u00D3\u00D2\u00D6\u00D4]/g, 'O')
    .replace(/[\u00DA\u00D9\u00DC\u00DB]/g, 'U').replace(/\u00D1/g, 'N')
    .replace(/[.'\u2019\u0060]+/g, '')
    .replace(/[^A-Z0-9]+/g, ' ').trim();
}

// La misma llave sin la forma societaria del final. "DEMARIA SPA" y "DEMARIA
// S.P.A." y "DEMARIA" son el mismo cliente escrito por tres personas
// distintas. Se saca sólo del FINAL: "LTDA" en medio de un nombre es parte
// del nombre.
const FORMAS = /\s+(S\s*A\s*C|S\s*A|SPA|S\s*P\s*A|LTDA|LIMITADA|E\s*I\s*R\s*L|SACI|SAIC|INC|CORP)$/;
function llaveCorta(v) {
  let k = llaveNombre(v);
  for (let i = 0; i < 3 && FORMAS.test(k); i++) k = k.replace(FORMAS, '').trim();
  return k;
}

// De la razón social de REDLINK a la del REPORTE, aprendida de las citas que sí
// cruzaron. Las transferencias que Walmart nunca declaró traen sólo el nombre
// de Redlink, y sin este puente abrirían un correo aparte para un cliente que
// ya tiene el suyo — dos correos el mismo día al mismo cliente, con la mitad
// de la información cada uno.
function mapaNombres(cruce) {
  const exacto = Object.create(null), corto = Object.create(null);
  todasLasCitas(cruce).forEach(function (f) {
    const rl = String(f.clienteRedlink || '').trim();
    const rep = String(f.cliente || '').trim();
    const k = llaveNombre(rl);
    if (!k || !rep) return;
    if (!exacto[k]) exacto[k] = rep;
    const c = llaveCorta(rl);
    if (!corto[c]) corto[c] = Object.create(null);
    corto[c][rep] = 1;
  });
  return { exacto: exacto, corto: corto };
}

// El puente, en dos pasos y con freno. Primero la llave exacta; si no está, la
// corta — pero SÓLO si lleva a un único cliente. Dos clientes que comparten
// nombre y se diferencian por la forma societaria ("X SPA" y "X LTDA") no se
// juntan: antes que mandarle a uno el correo del otro, cada uno queda con el
// nombre que trae Redlink y se ve en pantalla que son dos.
function nombreDeRedlink(rl, mapa) {
  const m = mapa || {}, ex = m.exacto || {}, co = m.corto || {};
  const crudo = String(rl == null ? '' : rl).trim();
  const k = llaveNombre(crudo);
  if (ex[k]) return ex[k];
  const cand = co[llaveCorta(crudo)];
  if (cand) {
    const ns = Object.keys(cand);
    if (ns.length === 1) return ns[0];
  }
  return crudo;
}

// Las dos listas del cruce al revés, repartidas al cliente que les corresponde.
// `campo` dice en qué bandeja del grupo caen, porque la acción es distinta:
// reclamar la POD a Walmart no es lo mismo que registrar el número de cita.
function repartirSinCita(sinCita, porCliente, mapa, periodo) {
  const s = sinCita || {};
  [['podPendiente', 'sinDeclarar'], ['sinCitaRegistrada', 'sinCitaRedlink']].forEach(function (par) {
    (Array.isArray(s[par[0]]) ? s[par[0]] : []).forEach(function (f) {
      const nombre = nombreDeRedlink(f.cliente, mapa);
      const clave = nombre || '(sin cliente)';
      if (!porCliente[clave]) {
        porCliente[clave] = { cliente: nombre, rut: '', filas: [], fechas: Object.create(null),
                              sinDeclarar: [], sinCitaRedlink: [], periodo: periodo };
      }
      const g = porCliente[clave];
      (g[par[1]] = g[par[1]] || []).push(f);
    });
  });
}

function agrupar(cruce, filasWM, opciones) {
  const o = opciones || {};
  const ix = indicePorCita(filasWM);
  const porCliente = Object.create(null);
  // El período del correo es el del REPORTE, siempre. Un cliente que este
  // período no tuvo ninguna cita pero sí transferencias huérfanas necesita un
  // encabezado con fecha, y la fecha de despacho de esas transferencias no es
  // el período del reporte: mezclarlas diría que Walmart recibió en días en
  // que no recibió nada.
  const periodo = o.periodo || periodoDe(filasWM);

  todasLasCitas(cruce).forEach(function (f) {
    const fila = filaDeCorreo(f, ix);
    const nombre = nombreCliente(f) || (ix[fila.cita] || {}).cliente || '';
    const clave = nombre || '(sin cliente)';
    if (!porCliente[clave]) {
      porCliente[clave] = { cliente: nombre, rut: String(f.rut || (ix[fila.cita] || {}).rut || ''),
                            filas: [], fechas: Object.create(null),
                            sinDeclarar: [], sinCitaRedlink: [], periodo: periodo };
    }
    const g = porCliente[clave];
    g.filas.push(fila);
    if (f.fecha) g.fechas[String(f.fecha)] = 1;
    if (!g.rut && f.rut) g.rut = String(f.rut);
  });

  repartirSinCita(o.sinCita, porCliente, mapaNombres(cruce), periodo);

  return Object.keys(porCliente).sort(function (a, b) { return a.localeCompare(b); })
    .map(function (k) { return cerrar(porCliente[k]); });
}

// El período que cubre el reporte. Se calcula una vez y se guarda en cada
// grupo, para que el encabezado de un cliente sin citas no quede en blanco.
function periodoDe(filasWM) {
  const f = (filasWM || []).map(function (x) { return String((x && x.fecha) || ''); })
    .filter(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d); }).sort();
  return f.length ? { desde: f[0], hasta: f[f.length - 1] } : { desde: '', hasta: '' };
}

// Los totales y el veredicto, una sola vez y acá, para que la plantilla sólo
// pinte. Un total calculado dentro del HTML no se puede probar.
function cerrar(g) {
  g.filas.sort(function (a, b) {
    return (Number(a.pedido) || 0) - (Number(b.pedido) || 0) || a.cita.localeCompare(b.cita);
  });
  const t = { pallets: 0, aceptados: 0, rechazados: 0, despachado: 0, confirmado: 0, porAvisar: 0 };
  g.filas.forEach(function (f) {
    t.pallets += f.pallets; t.aceptados += f.aceptados; t.rechazados += f.rechazados;
    t.despachado += f.despachado; t.confirmado += f.confirmado; t.porAvisar += f.porAvisar;
  });
  const dias = Object.keys(g.fechas).sort();
  const per = g.periodo || { desde: '', hasta: '' };
  const sinDeclarar = Array.isArray(g.sinDeclarar) ? g.sinDeclarar : [];
  const sinCitaRedlink = Array.isArray(g.sinCitaRedlink) ? g.sinCitaRedlink : [];
  const pallets = function (l) {
    return l.reduce(function (a, f) { return a + (Number(f.despachada) || 0); }, 0);
  };
  return {
    cliente: g.cliente, rut: g.rut,
    filas: g.filas, totales: t,
    sinDeclarar: sinDeclarar, sinCitaRedlink: sinCitaRedlink,
    palletsSinDeclarar: pallets(sinDeclarar), palletsSinCitaRedlink: pallets(sinCitaRedlink),
    desde: dias[0] || per.desde || '', hasta: dias[dias.length - 1] || per.hasta || '',
    diferencias: g.filas.filter(function (f) { return f.porAvisar > 0; }),
    sinTransferencia: g.filas.filter(function (f) { return f.sinTransferencia; }),
    rechazadas: g.filas.filter(function (f) { return f.rechazados > 0; })
  };
}

/* ── ¿se le escribe o no? ─────────────────────────────────────────────────── */

// EL DISPARADOR, en un solo lugar y nombrado. Hay tres motivos para escribirle
// y los tres dejan algo abierto del lado del cliente:
//   1. Walmart declaró MAS de lo despachado: faltan pallets por documentar.
//   2. Walmart rechazó pallets: los tiene que gestionar con el retail.
//   3. La cita no tiene transferencia en Redlink: tampoco hay respaldo.
// Una recepción que calza exacto no genera correo: avisar de lo que está bien
// entrena al cliente a no leerlos.
function corresponde(grupo) {
  const g = grupo || {};
  return (g.diferencias || []).length > 0 ||
         (g.rechazadas || []).length > 0 ||
         (g.sinTransferencia || []).length > 0 ||
         (g.sinDeclarar || []).length > 0 ||
         (g.sinCitaRedlink || []).length > 0;
}

function motivos(grupo) {
  const g = grupo || {}, m = [];
  if ((g.diferencias || []).length) m.push('diferencia por regularizar');
  if ((g.rechazadas || []).length) m.push('pallets rechazados');
  if ((g.sinTransferencia || []).length) m.push('sobrantes sin transferencia');
  if ((g.sinDeclarar || []).length) m.push('transferencias que Walmart no declar\u00f3');
  if ((g.sinCitaRedlink || []).length) m.push('transferencias sin n\u00famero de cita');
  return m;
}

function asunto(grupo) {
  const g = grupo || {};
  const r = g.desde === g.hasta ? fechaChilena(g.desde) : fechaChilena(g.desde) + ' al ' + fechaChilena(g.hasta);
  return 'Confirmaciones de transferencias Walmart - ' + (g.cliente || 'cliente') + ' - ' + r;
}

/* ── el HTML ──────────────────────────────────────────────────────────────── */

const ROJO = '#C00000', BORDE = '#DDDDDD', TINTA = '#222222', SUAVE = '#FFF2F2';

function th(txt, ancho) {
  return '<th style="background:' + ROJO + ';color:#FFFFFF;padding:8px 6px;font-size:12px;text-align:center;' +
         'border:1px solid ' + BORDE + ';font-weight:bold;' + (ancho ? 'width:' + ancho + ';' : '') + '">' + esc(txt) + '</th>';
}

function td(txt, o) {
  const op = o || {};
  return '<td style="background:' + (op.fondo || '#FFFFFF') + ';padding:7px 6px;font-size:12px;border:1px solid ' + BORDE +
         ';text-align:' + (op.al || 'center') + ';color:' + (op.color || TINTA) + ';' +
         (op.fuerte ? 'font-weight:bold;' : '') + '">' + esc(txt) + '</td>';
}

// Tabla 1: LO CONFIRMADO. Las ocho columnas del formato aprobado, en su orden,
// más la de confirmado que es lo que pidió logística. Se muestran TODAS las
// citas del cliente, no sólo las que tienen diferencia: el cliente cuadra el
// día completo y una tabla recortada lo obliga a pedir el resto.
function tablaConfirmado(g) {
  const h = ['<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">',
    '<thead><tr>', th('Nro Pedido'), th('Cita'), th('PO'), th('Fecha recepción'), th('CD recepción'),
    th('Pallets'), th('Aceptados'), th('Rechazados'), th('Confirmado'), '</tr></thead><tbody>'];

  g.filas.forEach(function (f, i) {
    const fondo = i % 2 ? SUAVE : '#FFFFFF';
    h.push('<tr>',
      td(f.pedido || (f.sinTransferencia ? 'Sin transferencia' : '-'),
         { fondo: fondo, color: f.pedido ? TINTA : ROJO }),
      td(f.cita, { fondo: fondo }),
      td(f.po || '-', { fondo: fondo }),
      td(f.cuando || 'Sin confirmar', { fondo: fondo, al: 'left' }),
      td(f.cd, { fondo: fondo, al: 'left' }),
      td(miles(f.pallets), { fondo: fondo }),
      td(miles(f.aceptados), { fondo: fondo }),
      td(miles(f.rechazados), { fondo: fondo, color: f.rechazados > 0 ? ROJO : TINTA }),
      td(f.sinTransferencia ? '-' : miles(f.confirmado), { fondo: fondo, fuerte: true }),
      '</tr>');
  });

  h.push('<tr>',
    '<td colspan="5" style="background:#F2F2F2;padding:7px 6px;font-size:12px;border:1px solid ' + BORDE +
      ';font-weight:bold;text-align:left;">Total</td>',
    td(miles(g.totales.pallets), { fondo: '#F2F2F2', fuerte: true }),
    td(miles(g.totales.aceptados), { fondo: '#F2F2F2', fuerte: true }),
    td(miles(g.totales.rechazados), { fondo: '#F2F2F2', fuerte: true }),
    td(miles(g.totales.confirmado), { fondo: '#F2F2F2', fuerte: true }),
    '</tr></tbody></table>');
  return h.join('');
}

// Tabla 2: LAS DIFERENCIAS. Sólo las positivas, que son las que dejan algo que
// hacer. Va aparte y no como columna de la primera porque lo que el cliente
// tiene que ACCIONAR no se puede quedar escondido en una tabla de nueve
// columnas con treinta filas.
// Sin guard a propósito: el único que llama es bloqueDiferencias y ahí se
// decide si el bloque existe. Un segundo `if` acá es código al que no se puede
// llegar, y el arnés de mutaciones lo delató.
function tablaDiferencias(g) {
  const h = ['<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">',
    '<thead><tr>', th('Nro Pedido'), th('Cita'), th('PO'), th('Despachado'),
    th('Informado por Walmart'), th('Confirmado'), th('Por regularizar'), '</tr></thead><tbody>'];
  g.diferencias.forEach(function (f, i) {
    const fondo = i % 2 ? SUAVE : '#FFFFFF';
    h.push('<tr>',
      td(f.pedido || 'Sin transferencia', { fondo: fondo }),
      td(f.cita, { fondo: fondo }),
      td(f.po || '-', { fondo: fondo }),
      td(miles(f.despachado), { fondo: fondo }),
      td(miles(f.aceptados), { fondo: fondo }),
      td(miles(f.confirmado), { fondo: fondo }),
      td(miles(f.porAvisar), { fondo: fondo, color: ROJO, fuerte: true }),
      '</tr>');
  });
  const tot = g.diferencias.reduce(function (a, f) { return a + f.porAvisar; }, 0);
  h.push('<tr>',
    '<td colspan="6" style="background:#F2F2F2;padding:7px 6px;font-size:12px;border:1px solid ' + BORDE +
      ';font-weight:bold;text-align:left;">Total por regularizar</td>',
    td(miles(tot), { fondo: '#F2F2F2', color: ROJO, fuerte: true }),
    '</tr></tbody></table>');
  return h.join('');
}

// EL BLOQUE COMPLETO de diferencias, o nada. La decisión vive UNA vez: con el
// `if` repetido en armarHtml, el guard de la tabla quedaba inalcanzable y un
// error ahí no lo detectaba ninguna prueba.
function bloqueDiferencias(g) {
  if (!g.diferencias.length) return '';
  return bloque(subtitulo('Diferencias por regularizar') + tablaDiferencias(g), '18px 28px 8px 28px') +
         bloque(recuadro('En las citas del cuadro anterior Walmart informó <b>' + miles(g.totales.porAvisar) +
           '</b> pallet(s) más de los que respalda la transferencia emitida. Se confirmó la cantidad despachada y, ' +
           'para regularizar el saldo, se debe emitir una nueva transferencia por la diferencia.'), '10px 28px 6px 28px');
}

// EL SOBRANTE. Walmart declara una cita que no tiene transferencia en el
// portal: los pallets están en el retail y no hay documento que los respalde.
//
// Lo que decía antes este bloque —"deben gestionarse directamente con
// Walmart"— mandaba al cliente al lugar equivocado. Lo corrigió Juan Carlos el
// 11-dic-2026: "los pallets recibidos por Walmart (citas sin tf para asociar)
// se debe informar en el mismo correo como un SOBRANTE para que el cliente
// registre la transferencia pendiente". La recepción no está en duda —Walmart
// la declaró—; lo que falta es el documento, y ese lo emite el cliente.
function bloqueSinTransferencia(g) {
  if (!g.sinTransferencia.length) return '';
  const pallets = g.sinTransferencia.reduce(function (a, f) { return a + (Number(f.aceptados) || 0); }, 0);
  return bloque(subtitulo('Sobrantes: recepciones sin transferencia') +
    recuadro('Walmart informa <b>' + miles(g.sinTransferencia.length) + '</b> cita(s) por <b>' + miles(pallets) +
    '</b> pallet(s) aceptado(s) que no tienen una transferencia registrada en el portal. Al no existir el ' +
    'documento no fue posible confirmarlas: se debe <b>registrar la transferencia pendiente</b> por esa ' +
    'cantidad para regularizarlas.'), '14px 28px 8px 28px');
}

/* ── el cruce al revés en el correo ───────────────────────────────────────── */

// Las transferencias que salieron del portal y que Walmart nunca declaró. Es
// el punto que pidió Juan Carlos el 11-dic-2026: "todo lo que Walmart indica
// que no recibió es lo que el cliente debe gestionar con Walmart (recuperar la
// POD)".
//
// Una sola tabla para las dos listas, porque las columnas son las mismas; lo
// que cambia es el texto de arriba, y eso es justo lo que NO se puede
// compartir: con número de cita el cliente reclama la POD, sin número lo
// primero es registrar la cita.
function tablaTransferencias(filas) {
  const h = ['<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">',
    '<thead><tr>', th('Nro Pedido'), th('Cita'), th('CD destino'), th('Fecha despacho'),
    th('D\u00edas'), th('Despachado'), '</tr></thead><tbody>'];
  let tot = 0;
  (filas || []).forEach(function (f, i) {
    const fondo = i % 2 ? SUAVE : '#FFFFFF';
    const citas = Array.isArray(f.citas) ? f.citas : [];
    tot += num(f.despachada);
    h.push('<tr>',
      td(f.folio === null || f.folio === undefined ? '-' : String(f.folio), { fondo: fondo }),
      td(citas.length ? citas.join(', ') : 'Sin registrar',
         { fondo: fondo, color: citas.length ? TINTA : ROJO }),
      td(f.bodega || '-', { fondo: fondo, al: 'left' }),
      td(fechaChilena(f.salida) || '-', { fondo: fondo }),
      td(f.dias === null || f.dias === undefined ? '-' : String(f.dias), { fondo: fondo }),
      td(miles(num(f.despachada)), { fondo: fondo, fuerte: true }),
      '</tr>');
  });
  h.push('<tr>',
    '<td colspan="5" style="background:#F2F2F2;padding:7px 6px;font-size:12px;border:1px solid ' + BORDE +
      ';font-weight:bold;text-align:left;">Total</td>',
    td(miles(tot), { fondo: '#F2F2F2', fuerte: true }),
    '</tr></tbody></table>');
  return h.join('');
}

function bloqueSinDeclarar(g) {
  if (!(g.sinDeclarar || []).length) return '';
  return bloque(subtitulo('Transferencias no informadas por Walmart') + tablaTransferencias(g.sinDeclarar),
                '18px 28px 8px 28px') +
         bloque(recuadro('Las <b>' + miles(g.sinDeclarar.length) + '</b> transferencia(s) del cuadro anterior, por <b>' +
           miles(g.palletsSinDeclarar) + '</b> pallet(s), fueron despachadas desde el portal y Walmart no las ha ' +
           'informado como recibidas. Se deben gestionar directamente con Walmart para <b>recuperar la POD</b> de ' +
           'cada cita y poder respaldar la recepci\u00f3n.'), '10px 28px 6px 28px');
}

function bloqueSinCitaRedlink(g) {
  if (!(g.sinCitaRedlink || []).length) return '';
  return bloque(subtitulo('Transferencias sin n\u00famero de cita') + tablaTransferencias(g.sinCitaRedlink),
                '18px 28px 8px 28px') +
         bloque(recuadro('Las <b>' + miles(g.sinCitaRedlink.length) + '</b> transferencia(s) del cuadro anterior, por <b>' +
           miles(g.palletsSinCitaRedlink) + '</b> pallet(s), fueron despachadas sin el n\u00famero de cita de Walmart ' +
           'registrado en el portal, por lo que no es posible cruzarlas con los reportes de recepci\u00f3n. Se debe ' +
           '<b>registrar la cita</b> en cada transferencia para poder confirmarlas.'), '10px 28px 6px 28px');
}

// La tabla de recepciones, o la línea que explica que no hubo ninguna. Un
// cliente puede entrar al correo sólo por las transferencias huérfanas: en ese
// caso la tabla saldría con el encabezado y una fila de ceros, que se lee como
// si Walmart hubiera recibido cero de algo.
function bloqueConfirmado(g) {
  if ((g.filas || []).length) return bloque(tablaConfirmado(g));
  return bloque(recuadro('En el per\u00edodo informado no registramos recepciones confirmadas por Walmart ' +
    'para este cliente.'), '14px 28px 8px 28px');
}

function recuadro(texto) {
  return '<div style="background:' + SUAVE + ';border-left:4px solid ' + ROJO + ';padding:12px 14px;' +
         'font-size:13px;color:' + TINTA + ';line-height:1.5;">' + texto + '</div>';
}

function bloque(contenido, relleno) {
  return '<tr><td style="padding:' + (relleno || '16px 28px 8px 28px') + ';">' + contenido + '</td></tr>';
}

function subtitulo(txt) {
  return '<div style="font-size:15px;font-weight:bold;color:' + TINTA + ';margin:0 0 10px 0;">' + esc(txt) + '</div>';
}

// El pie lleva la fecha de envío igual que el formato aprobado. Se recibe por
// parámetro en vez de leer el reloj acá: una plantilla que mira la hora no se
// puede probar dos veces con el mismo resultado.
function armarHtml(grupo, opciones) {
  const g = grupo || {}, o = opciones || {};
  const rango = g.desde === g.hasta ? fechaChilena(g.desde)
                                    : fechaChilena(g.desde) + ' al ' + fechaChilena(g.hasta);
  const p = [];

  p.push('<!DOCTYPE html>\n<html lang="es">\n<head>\n<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + esc(asunto(g)) + '</title>\n</head>',
    '<body style="margin:0;padding:0;background:#F4F4F4;font-family:Calibri,Arial,Helvetica,sans-serif;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F4F4;padding:24px 0;">',
    '<tr><td align="center">',
    '<table role="presentation" width="760" cellpadding="0" cellspacing="0" style="background:#FFFFFF;max-width:760px;width:100%;border:1px solid ' + BORDE + ';">');

  // encabezado
  p.push('<tr><td style="padding:22px 28px 14px 28px;border-bottom:3px solid ' + ROJO + ';">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>',
    '<td style="vertical-align:middle;"><img src="' + LOGO + '" width="170" height="56" alt="REDTEC" style="display:block;border:0;"></td>',
    '<td align="right" style="vertical-align:middle;font-size:11px;letter-spacing:1px;color:' + ROJO + ';font-weight:bold;">CONFIRMACIONES</td>',
    '</tr></table></td></tr>');

  // entrada
  p.push('<tr><td style="padding:24px 28px 8px 28px;">',
    '<div style="font-size:20px;font-weight:bold;color:#1F1F1F;">Confirmaciones de transferencias — Walmart</div>',
    '<p style="font-size:14px;color:' + TINTA + ';line-height:1.5;margin:16px 0 8px 0;">Estimados,</p>',
    '<p style="font-size:14px;color:' + TINTA + ';line-height:1.5;margin:0;">Informamos las recepciones de pallets confirmadas por Walmart para <b>' +
      esc(g.cliente || '') + '</b> con fecha <b>' + esc(rango) + '</b>:</p>',
    '</td></tr>');

  p.push(bloqueConfirmado(g));

  p.push(bloqueDiferencias(g));
  p.push(bloqueSinTransferencia(g));
  p.push(bloqueSinDeclarar(g));
  p.push(bloqueSinCitaRedlink(g));

  p.push(bloque(recuadro('Las transferencias no confirmadas deben gestionarse directamente con Walmart. ' +
    'Si necesita apoyo o tiene alguna consulta, comuníquese con su ejecutivo de transferencias.'), '10px 28px 6px 28px'));

  // pie
  p.push('<tr><td style="padding:18px 28px 22px 28px;border-top:1px solid ' + BORDE + ';">',
    '<div style="font-size:11px;color:#595959;line-height:1.5;">',
    'Correo enviado automáticamente por <b style="color:' + ROJO + ';">REDTEC</b>, favor no responder.',
    (o.enviado ? '<br>Fecha de envío: ' + esc(o.enviado) + ' hora de Chile.' : ''),
    '</div></td></tr>');

  p.push('</table></td></tr></table>\n</body>\n</html>');
  return p.join('');
}

/* ── la entrada de la página ──────────────────────────────────────────────── */

// Devuelve TODOS los clientes, cada uno con su veredicto, en vez de sólo los
// que corresponden. La pantalla muestra los que van y deja ver los que no:
// "a este cliente no le escribimos y por qué" es información, y filtrarla acá
// la haría imposible de auditar.
function correos(cruce, filasWM, opciones) {
  // Las mismas opciones viajan a `agrupar` (sinCita, periodo) y a `armarHtml`
  // (enviado). Un objeto y no dos: dos listas de parámetros paralelas se
  // desincronizan en el primer cambio.
  return agrupar(cruce, filasWM, opciones).map(function (g) {
    const va = corresponde(g);
    return Object.assign({}, g, {
      corresponde: va,
      motivos: motivos(g),
      asunto: asunto(g),
      html: va ? armarHtml(g, opciones) : ''
    });
  });
}

const API = { correos, agrupar, cerrar, corresponde, motivos, asunto, armarHtml,
              tablaConfirmado, tablaDiferencias, bloqueDiferencias, bloqueSinTransferencia,
              tablaTransferencias, bloqueSinDeclarar, bloqueSinCitaRedlink, bloqueConfirmado,
              llaveNombre, llaveCorta, mapaNombres, nombreDeRedlink, repartirSinCita, periodoDe,
              filaDeCorreo, todasLasCitas, indicePorCita, nombreCliente,
              fechaHoraDeSerial, fechaChilena, nombreCentro, esc, miles,
              CENTROS, LOGO };

if (typeof module !== 'undefined' && module.exports) module.exports = API;
else raiz.CorreoWalmart = API;

})(typeof self !== 'undefined' ? self : this);
