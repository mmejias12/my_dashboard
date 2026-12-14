// ============================================================================
//  api/cartola-sap  ·  M3DATA
//  Sirve la cartola de arriendo ARMADA DESDE SAP, que es la que escribe
//  backfill/armar-cartola-sap.js en el contenedor redtec-os-cartola bajo el
//  prefijo cartola-sap/. Reemplaza a api/cartola-proxy, que sale a RDTOut.
//
//  SOLO LEE. No escribe en el storage ni sale a ninguna API del proveedor.
//
//  DEVUELVE UN ARREGLO PLANO, a proposito: cartola-financiera.html hace
//  `Array.isArray(data) ? data : []`, y los campos que consume —cardCode,
//  cardName, operacion, fecha, cantidad, netoCLP, netoUF, docNum— son los
//  mismos nombres que trae la fila armada desde SAP. Asi la pagina no necesita
//  saber de donde viene el dato.
//
//  EL GRANO ES SEMANAL Y ESO CAMBIA EL FILTRO POR FECHAS
//  La cartola del proveedor traia una fila por dia; esta trae una por semana,
//  cliente y concepto, porque la orden de venta declara un PERIODO y no un dia
//  (ver la cabecera de armar-cartola-sap.js). Entonces una semana a caballo del
//  borde del rango pedido se incluye COMPLETA: partirla significaria repartir
//  el monto entre dias que el documento no distingue, o sea inventar el dia.
//  El rango EFECTIVO —que puede ser mas ancho que el pedido— va en las
//  cabeceras X-Cartola-Desde / X-Cartola-Hasta.
//
//  SI FALTA UN MES, SE DICE
//  Una cartola financiera que devuelve menos plata de la que existe, en
//  silencio, es peor que una que falla: el numero se ve bien y esta incompleto.
//  Los meses sin blob van en X-Cartola-Faltan, y con ?estricto=1 la respuesta
//  es 502 en vez de datos parciales.
//
//  CREDENCIALES SOLO POR VARIABLE DE ENTORNO, nunca en el codigo:
//      OS_STORAGE_CONN          obligatoria
//      OS_CARTOLA_CONTAINER     opcional, por defecto redtec-os-cartola
//      OS_CARTOLA_SAP_PREFIJO   opcional, por defecto cartola-sap/
// ============================================================================
/*  El SDK se carga DENTRO del handler, no al cargar el modulo. Dos razones:
 *  las funciones puras de abajo se pueden probar sin tener el paquete
 *  instalado, y si el paquete faltara en el deploy el resultado es un 502 con
 *  mensaje en vez de que la Function app entera no levante. */
function clienteBlob() {
  if (module.exports && module.exports._cliente) return module.exports._cliente;
  const { BlobServiceClient } = require('@azure/storage-blob');
  return BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN);
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type'
};

function contenedor() { return process.env.OS_CARTOLA_CONTAINER || 'redtec-os-cartola'; }
/*  EL DETALLE DIARIO VIVE EN OTRO BLOB, a proposito. `cartola-sap/` es lo que
 *  SAP dice y se reconstruye desde SAP con el mismo resultado; el dia sale del
 *  cold store, que es una foto movil. Separados, borrar `cartola-dias/`
 *  devuelve la vista a grano semanal sin tocar la cartola. */
function prefijoDias() {
  const v = String(process.env.OS_CARTOLA_DIAS_PREFIJO || 'cartola-dias/');
  return v.endsWith('/') ? v : v + '/';
}

function prefijo() {
  const v = String(process.env.OS_CARTOLA_SAP_PREFIJO || 'cartola-sap/');
  return v.endsWith('/') ? v : v + '/';
}

/*  "NO EXISTE" SE RECONOCE POR CODIGO, NUNCA POR EL TEXTO DEL MENSAJE. El SDK
 *  manda `code` y `statusCode`, pero un `message` en prosa que cambia entre
 *  versiones. Mirar el texto hace que unas credenciales malas se vean iguales a
 *  un mes que todavia no se ha armado, y son dos problemas muy distintos:
 *  el primero hay que gritarlo, el segundo es normal. */
function esNoExiste(e) {
  if (!e) return false;
  if (e.statusCode === 404 || e.status === 404) return true;
  if (e.code === 'BlobNotFound' || e.code === 'ContainerNotFound') return true;
  const d = e.details && e.details.errorCode;
  return d === 'BlobNotFound' || d === 'ContainerNotFound';
}

function fecha10(v) {
  const t = String(v == null ? '' : v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
}

/*  Acepta los mismos nombres de parametro que api/cartola-proxy, para que
 *  cambiar la fuente en la pagina sea cambiar una URL y nada mas. */
function leerRango(query) {
  const q = query || {};
  const d1 = fecha10(q.fechainicial || q.fechaInicio || q.desde || '');
  const d2 = fecha10(q.fechafinal || q.fechaFin || q.hasta || '');
  if (!d1 || !d2) return null;
  return d1 <= d2 ? { d1, d2 } : { d1: d2, d2: d1 };
}

function mesDe(f) { return f.slice(0, 7); }
function mesAnterior(mes) {
  const a = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7));
  return m === 1 ? (a - 1) + '-12' : a + '-' + String(m - 1).padStart(2, '0');
}

/*  Se lee UN MES ANTES del rango: una semana que arranca el 26 de octubre vive
 *  en el blob de octubre y puede solapar un rango que empieza el 1 de
 *  noviembre. Sin ese mes, esa semana se perderia sin que nadie lo note. */
function mesesDelRango(d1, d2) {
  const out = [];
  let m = mesAnterior(mesDe(d1));
  const fin = mesDe(d2);
  for (let n = 0; m <= fin && n < 240; n++) {
    out.push(m);
    const a = Number(m.slice(0, 4)), mm = Number(m.slice(5, 7));
    m = mm === 12 ? (a + 1) + '-01' : a + '-' + String(mm + 1).padStart(2, '0');
  }
  return out;
}

/*  Una fila entra si su PERIODO solapa el rango pedido, no si su fecha cae
 *  dentro. Con grano semanal las dos cosas son distintas y la segunda perderia
 *  la semana del borde. */
function solapa(fila, d1, d2) {
  const a = fecha10(fila.periodoDesde) || fecha10(fila.fecha);
  const b = fecha10(fila.periodoHasta) || a;
  if (!a) return false;
  return b >= d1 && a <= d2;
}

function filtrar(blobs, d1, d2) {
  const filas = [];
  for (const j of blobs) {
    const arr = j && Array.isArray(j.filas) ? j.filas : [];
    for (const f of arr) if (solapa(f, d1, d2)) filas.push(f);
  }
  filas.sort((x, y) => {
    const a = String(x.periodoDesde || x.fecha || ''), b = String(y.periodoDesde || y.fecha || '');
    if (a !== b) return a < b ? -1 : 1;
    const ca = String(x.cardCode || ''), cb = String(y.cardCode || '');
    if (ca !== cb) return ca < cb ? -1 : 1;
    return String(x.itemCode || '') < String(y.itemCode || '') ? -1 : 1;
  });
  return filas;
}

/*  El rango EFECTIVO de lo que se devuelve. Puede ser mas ancho que el pedido
 *  porque las semanas del borde entran completas, y quien lee la cifra tiene
 *  derecho a saberlo. */
function rangoEfectivo(filas) {
  let min = null, max = null;
  for (const f of filas) {
    const a = fecha10(f.periodoDesde) || fecha10(f.fecha);
    const b = fecha10(f.periodoHasta) || a;
    if (a && (min === null || a < min)) min = a;
    if (b && (max === null || b > max)) max = b;
  }
  return { desde: min, hasta: max };
}

function resumen(filas) {
  const periodos = new Set(), clientes = new Set();
  let clp = 0, incompletos = 0;
  for (const f of filas) {
    periodos.add(String(f.periodoDesde || f.fecha || '') + '|' + String(f.periodoHasta || ''));
    clientes.add(String(f.cardCode || ''));
    clp += Number(f.netoCLP) || 0;
    if (f.netoUF == null) incompletos++;
  }
  return { periodos: periodos.size, clientes: clientes.size,
           neto: Math.round(clp), sin_uf: incompletos };
}

/*  La misma llave que escribe el armador de dias. Si las dos se separan, el
 *  pegado falla en silencio y la pantalla vuelve a semana sin decir por que,
 *  asi que la respuesta informa cuantas filas quedaron con dia. */
function llaveFila(f) {
  return [fecha10(f.periodoDesde), String(f.cardCode == null ? '' : f.cardCode),
          String(f.itemCode == null ? '' : f.itemCode)].join('|');
}

/*  PEGAR LOS DIAS, VERIFICANDO.
 *  Los dos blobs pueden quedar desfasados: la cartola se puede rehacer desde
 *  SAP mientras el detalle diario sigue siendo el de antes. Un dia viejo
 *  pegado a una semana nueva se veria perfectamente creible y estaria mal, asi
 *  que antes de pegar se exige que los dias sumen EXACTAMENTE la cantidad y el
 *  monto de la fila. Los que no cuadran se descartan y se cuentan. */
function pegarDias(filas, blobsDias) {
  const idx = Object.create(null);
  for (const b of blobsDias) {
    for (const f of (b && Array.isArray(b.filas) ? b.filas : [])) {
      if (f && f.k && Array.isArray(f.dias)) idx[f.k] = f.dias;
    }
  }
  let pegadas = 0, descartadas = 0;
  for (const fila of filas) {
    const dias = idx[llaveFila(fila)];
    if (!dias || !dias.length) continue;
    const cant = dias.reduce((a, d) => a + (Number(d.cantidad) || 0), 0);
    const clp = dias.reduce((a, d) => a + (Number(d.netoCLP) || 0), 0);
    if (cant !== (Number(fila.cantidad) || 0) ||
        clp !== Math.round(Number(fila.netoCLP) || 0)) { descartadas++; continue; }
    fila.dias = dias;
    pegadas++;
  }
  return { pegadas, descartadas };
}

async function leerBlob(cc, ruta) {
  try {
    const buf = await cc.getBlobClient(ruta).downloadToBuffer();
    return JSON.parse(buf.toString('utf8'));
  } catch (e) {
    if (esNoExiste(e)) return null;
    throw e;
  }
}

module.exports = async function (context, req) {
  if (req.method === 'OPTIONS') { context.res = { status: 204, headers: CORS }; return; }

  const faltaConn = !process.env.OS_STORAGE_CONN;
  if (faltaConn) {
    /*  Falla cerrado nombrando la variable que falta y NUNCA su valor. */
    context.res = { status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'falta la variable de entorno OS_STORAGE_CONN' }) };
    return;
  }

  const rango = leerRango(req.query);
  if (!rango) {
    context.res = { status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'faltan fechainicial y fechafinal en formato YYYY-MM-DD' }) };
    return;
  }
  const estricto = String((req.query || {}).estricto || '') === '1';

  try {
    const cc = clienteBlob().getContainerClient(contenedor());
    const pref = prefijo();

    const meses = mesesDelRango(rango.d1, rango.d2);
    const blobs = [], faltan = [];
    for (const mes of meses) {
      const j = await leerBlob(cc, pref + mes + '.json');
      if (j) blobs.push(j); else faltan.push(mes);
    }

    /*  El mes anterior al rango se lee por si aporta la semana del borde; que
     *  no exista no es un hueco del rango pedido. */
    const faltanDelRango = faltan.filter(m => m >= mesDe(rango.d1));

    if (estricto && faltanDelRango.length) {
      context.res = { status: 502, headers: { ...CORS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'la cartola no esta armada para todo el rango',
                               faltan: faltanDelRango }) };
      return;
    }

    const filas = filtrar(blobs, rango.d1, rango.d2);

    /*  El detalle diario es OPCIONAL: que no exista no es un error, la vista
     *  simplemente muestra la semana. `?dias=0` lo apaga sin desplegar nada. */
    let dias = { pegadas: 0, descartadas: 0 };
    if (String((req.query || {}).dias || '') !== '0') {
      const prefD = prefijoDias();
      // En paralelo: son blobs chicos y en serie agregarian una vuelta por mes
      // a una respuesta que ya tiene su propio techo de 45 s.
      const leidos = await Promise.all(meses.map(m => leerBlob(cc, prefD + m + '.json')));
      const blobsDias = leidos.filter(Boolean);
      if (blobsDias.length) dias = pegarDias(filas, blobsDias);
    }

    const ef = rangoEfectivo(filas);
    const rs = resumen(filas);

    context.res = {
      status: 200,
      headers: {
        ...CORS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
        'X-Cartola-Fuente': 'sap',
        'X-Cartola-Grano': 'semanal',
        'X-Cartola-Pedido': rango.d1 + '..' + rango.d2,
        'X-Cartola-Desde': ef.desde || '',
        'X-Cartola-Hasta': ef.hasta || '',
        'X-Cartola-Filas': String(filas.length),
        'X-Cartola-Periodos': String(rs.periodos),
        'X-Cartola-Clientes': String(rs.clientes),
        'X-Cartola-Neto-CLP': String(rs.neto),
        'X-Cartola-Sin-UF': String(rs.sin_uf),
        'X-Cartola-Faltan': faltanDelRango.join(','),
        'X-Cartola-Con-Dia': String(dias.pegadas),
        'X-Cartola-Dia-Descartado': String(dias.descartadas)
      },
      body: JSON.stringify(filas)
    };
  } catch (err) {
    context.log.error('cartola-sap: ' + err.message);
    context.res = {
      status: 502,
      headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'no se pudo leer la cartola', detail: err.message })
    };
  }
};

/*  Las funciones puras quedan colgadas del handler para poder probarlas sin
 *  storage ni runtime de Functions. El runtime solo usa el handler. */
module.exports._cliente = null;   // la prueba inyecta aca un storage de mentira
module.exports._test = { esNoExiste, fecha10, leerRango, mesDe, mesAnterior,
                         mesesDelRango, solapa, filtrar, rangoEfectivo, resumen,
                         contenedor, prefijo, prefijoDias, llaveFila, pegarDias };
