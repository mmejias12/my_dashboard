// ============================================================================
//  backfill/armar-cartola-sap.js  ·  M3DATA 09122026
//  Arma la cartola de arriendo de pallet rojo DESDE SAP, para dejar de pedirla
//  al portal del proveedor.
//
//  POR DEFECTO NO ESCRIBE NADA. Imprime lo que haria. Para escribir hace falta
//  --escribir, y aun asi escribe en el prefijo cartola-sap/ y NUNCA en
//  cartola/, que es donde vive la cartola rescatada del portal. Las dos quedan
//  lado a lado para poder contrastarlas con comparar-cartola-sap.js.
//
//  POR QUE SE PUEDE ARMAR
//  Medido sobre 2026 con comparar-cartola-sap.js: las 39 semanas completas
//  cuadran en +0,5% contra la cartola del portal ($5.145.336.240 contra
//  $5.170.648.864). El concepto de la cartola es el ItemCode de la linea de la
//  OV y el set de items calza exacto con los conceptos del portal.
//
//  EL GRANO ES SEMANAL, Y ESO NO ES UNA LIMITACION DEL SCRIPT
//  La cartola del portal trae una fila por DIA. La orden de venta declara un
//  PERIODO (U_HX_PeriodoDesde / U_HX_PeriodoHasta) y cobra la semana completa.
//  Para ARRIENDO DIAS PALLET se podria repartir el monto entre los siete dias,
//  pero TRANSFERENCIA, EMISION, DEVOLUCION y TRASPASO son eventos de un dia
//  puntual y la OV no dice cual. Repartirlos parejo seria inventar el dia.
//  Asi que este script emite UNA FILA POR SEMANA, CLIENTE Y CONCEPTO, que es
//  exactamente lo que el documento sabe. El dia tendria que salir de los
//  movimientos (Redlink / StockTransfers), que es otra fuente.
//
//  QUE NO SE SUPONE
//    - El nombre del concepto NO esta escrito a mano: sale de la descripcion
//      mas frecuente de cada ItemCode. SERV-DIAS-PALLET viene como "ARRIENDO
//      DIAS PALLET" en 266 lineas y "DIAS PALLET ARRIENDO" en 4; gana la
//      primera y las dos quedan en el mapa que se imprime.
//    - El IVA no se calcula: se usa LineTotal, que YA es el neto de linea.
//      (Medido: DocTotal/LineTotal da 1,1900 exacto en los 46 cruces.)
//    - La UF no se inventa. Si el TC no aparece en el documento, tarifaUF y
//      netoUF quedan en null y el script dice en cuantas filas paso.
//    - Los documentos anulados quedan fuera: una OV anulada no se cobro. Con
//      --con-anulados se incluyen, y el conteo se informa siempre.
//
//  MESES INCOMPLETOS
//  Una semana que arranca a fin de mes se factura con una OV del mes
//  siguiente. Asi que un mes de salida solo esta completo si se leyeron los
//  blobs de ese mes Y del siguiente. Los que no, se marcan y no se escriben
//  salvo que se pida --parciales.
//
//  CREDENCIALES SOLO POR VARIABLE DE ENTORNO. Falla cerrado nombrando la que
//  falta y nunca su valor:
//      OS_STORAGE_CONN          obligatoria
//      OS_SAP_CONTAINER         opcional, por defecto redtec-os-sap
//      OS_CARTOLA_CONTAINER     opcional, por defecto redtec-os-cartola
//      OS_CARTOLA_SAP_PREFIJO   opcional, por defecto cartola-sap/. Si apunta a
//                               cartola/ o a algo debajo, el script se niega:
//                               ahi vive la cartola del portal, que es la unica
//                               fuente contra la que se puede contrastar.
//
//    node backfill/armar-cartola-sap.js                      (ensayo, no escribe)
//    node backfill/armar-cartola-sap.js --mes=2026-09
//    node backfill/armar-cartola-sap.js --desde=2026-01 --escribir
//    node backfill/armar-cartola-sap.js --entidad=invoices --escribir
// ============================================================================
'use strict';

const CONT_SAP = process.env.OS_SAP_CONTAINER || 'redtec-os-sap';
const CONT_CAR = process.env.OS_CARTOLA_CONTAINER || 'redtec-os-cartola';
const PREF_PROHIBIDO = 'cartola/';     // la del portal. Nunca se toca.

/*  El prefijo de salida se lee en cada llamada y no al cargar el modulo, para
 *  que la guarda de abajo sea de verdad alcanzable: una guarda que no puede
 *  dispararse nunca no protege nada, solo tranquiliza. */
function prefijoSalida() {
  const v = String(process.env.OS_CARTOLA_SAP_PREFIJO || 'cartola-sap/');
  return v.endsWith('/') ? v : v + '/';
}

function opcion(nombre, porDefecto) {
  const a = process.argv.slice(2).find(x => x.indexOf('--' + nombre + '=') === 0);
  return a ? a.slice(nombre.length + 3) : porDefecto;
}
function flag(n) { return process.argv.indexOf('--' + n) >= 0; }
function mil(v) { return (Number(v) || 0).toLocaleString('es-CL'); }
function plata(v) { return '$' + Math.round(Number(v) || 0).toLocaleString('es-CL'); }
function plural(n, uno, varios) { return Number(n) === 1 ? uno : varios; }

function esNoExiste(e) {
  if (!e) return false;
  if (e.statusCode === 404 || e.status === 404) return true;
  if (e.code === 'BlobNotFound' || e.code === 'ContainerNotFound') return true;
  const d = e.details && e.details.errorCode;
  return d === 'BlobNotFound' || d === 'ContainerNotFound';
}

function sacarFilas(j) {
  if (Array.isArray(j)) return { llave: '(raiz)', filas: j };
  for (const k of Object.keys(j || {})) {
    const v = j[k];
    if (Array.isArray(v) && v.length && typeof v[0] === 'object') return { llave: k, filas: v };
  }
  return { llave: null, filas: [] };
}

function fecha10(v) {
  const t = String(v == null ? '' : v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
}

function esCancelado(f) {
  if (f == null || f.Cancelled == null) return false;
  const v = String(f.Cancelled);
  return v !== 'tNO' && v.toLowerCase() !== 'false' && v !== 'N';
}

/*  GUARDA DE ESCRITURA. La cartola rescatada del portal es la UNICA fuente
 *  contra la que se puede contrastar lo que arma este script; sobrescribirla
 *  con una version derivada de si misma seria perderla. Vale tanto para el
 *  prefijo exacto como para cualquiera que caiga DEBAJO de el. */
function pisaLaDelPortal(salida, prohibido) {
  const a = String(salida), b = String(prohibido);
  return a === b || a.indexOf(b) === 0;
}

function mesSiguiente(mes) {
  const a = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7));
  return m === 12 ? (a + 1) + '-01' : a + '-' + String(m + 1).padStart(2, '0');
}

/*  EL SEPARADOR DECIMAL NO SE SUPONE, SE DEDUCE.
 *  Defecto encontrado el 3-dic-2026 mirando la pagina en produccion: el TC
 *  viene escrito de dos formas en los documentos de SAP, "40.883" en unos y
 *  "40926.41" en otros. La version anterior quitaba TODOS los puntos por
 *  considerarlos separadores de miles, asi que leyo 40926.41 como 4.092.641 —
 *  cien veces mas grande— y dejo 813 de las 1.024 filas de septiembre con la
 *  UF cien veces mas chica. Los pesos nunca se vieron afectados porque salen
 *  de LineTotal, pero una UF equivocada se ve igual de bien que una correcta,
 *  que es justo lo que la hace peligrosa.
 *
 *  La regla, sin heuristicas de rango ni valores de UF escritos a mano:
 *    - si estan el punto Y la coma, el que aparece ULTIMO es el decimal
 *      (40.926,41 en es-CL y 40,926.41 en en-US dan los dos 40926.41);
 *    - si esta uno solo y aparece una vez seguido de 1 o 2 digitos, es decimal;
 *    - si lo siguen exactamente 3 digitos, o aparece varias veces, es miles. */
function normalizarNumero(txt) {
  const t = String(txt == null ? '' : txt).trim();
  if (!/^[\d.,]+$/.test(t) || !/\d/.test(t)) return NaN;
  const ultPunto = t.lastIndexOf('.'), ultComa = t.lastIndexOf(',');
  let dec = null;
  if (ultPunto >= 0 && ultComa >= 0) {
    dec = ultPunto > ultComa ? '.' : ',';
  } else if (ultPunto >= 0 || ultComa >= 0) {
    const sep = ultPunto >= 0 ? '.' : ',';
    const pos = ultPunto >= 0 ? ultPunto : ultComa;
    const veces = t.split(sep).length - 1;
    const despues = t.length - pos - 1;
    if (veces === 1 && despues >= 1 && despues <= 2) dec = sep;
  }
  let limpio;
  if (dec === null) limpio = t.replace(/[.,]/g, '');
  else {
    const otro = dec === '.' ? ',' : '.';
    limpio = t.split(otro).join('').replace(dec, '.');
  }
  const n = Number(limpio);
  return Number.isFinite(n) ? n : NaN;
}

/*  EL TC NO SE INVENTA. En las OV el tipo de cambio de la UF viene en el texto
 *  del documento ("... TC: 40.926,41"). Si no esta, la UF queda en null: una
 *  tarifa en UF calculada con un TC supuesto es peor que no tenerla. */
function sacarTC(f) {
  for (const campo of ['Comments', 'JournalMemo']) {
    const t = String(f[campo] == null ? '' : f[campo]);
    const m = /TC[:\s]*([\d][\d.,]*)/i.exec(t);
    if (m) {
      const n = normalizarNumero(m[1]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  /*  DocRate solo sirve si el documento declara una moneda distinta de la
   *  local; en CLP suele venir en 0 o 1 y no es un TC de UF. */
  const cur = String(f.DocCurrency == null ? '' : f.DocCurrency).toUpperCase();
  const r = Number(f.DocRate);
  if (cur && cur !== 'CLP' && Number.isFinite(r) && r > 1) return r;
  return null;
}

/*  El nombre del concepto sale de los datos: la descripcion mas usada de cada
 *  ItemCode. Asi las dos escrituras del mismo item no parten el concepto en
 *  dos, y si manana aparece una tercera, gana la que mas se use sin tocar
 *  codigo. */
function mapaConceptos(cuentas) {
  const out = {};
  for (const [code, descs] of Object.entries(cuentas)) {
    const orden = Object.entries(descs).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    out[code] = { nombre: orden.length ? orden[0][0] : code,
                  alternativas: orden.slice(1).map(x => x[0]) };
  }
  return out;
}

function nuevoEstado() {
  return { lineas: [], vistas: new Set(), cuentas: {},
           anulados: new Set(), lineasAnuladas: 0, sinPeriodo: 0, sinPeriodoCLP: 0,
           sinTC: 0, conTC: 0, mesesLeidos: new Set() };
}

/*  Convierte las lineas de una OV en filas de cartola. Una fila por documento,
 *  periodo, cliente e item: si un documento repite el mismo item en dos lineas
 *  se suman, porque en la cartola es un solo concepto cobrado. */
function juntarLineas(j, est, conAnulados) {
  const { filas } = sacarFilas(j);
  const acum = {};
  for (const f of filas) {
    const de = f.DocEntry, ln = f.LineNum;
    if (de != null && ln != null) {
      const id = de + '#' + ln;
      if (est.vistas.has(id)) continue;
      est.vistas.add(id);
    }
    const cancelado = esCancelado(f);
    if (cancelado) {
      est.lineasAnuladas++;
      if (de != null) est.anulados.add(de);
      if (!conAnulados) continue;
    }
    const d = fecha10(f.U_HX_PeriodoDesde), h = fecha10(f.U_HX_PeriodoHasta);
    if (!d || !h) { est.sinPeriodo++; est.sinPeriodoCLP += Number(f.LineTotal) || 0; continue; }

    const code = String(f.ItemCode == null || String(f.ItemCode).trim() === ''
      ? '(sin item)' : f.ItemCode).trim();
    const desc = String(f.ItemDescription == null ? '' : f.ItemDescription).trim();
    const porCode = est.cuentas[code] || (est.cuentas[code] = {});
    if (desc) porCode[desc] = (porCode[desc] || 0) + 1;

    const tc = sacarTC(f);
    if (tc) est.conTC++; else est.sinTC++;

    const k = [de, d, h, String(f.CardCode || ''), code].join('|');
    const a = acum[k] || (acum[k] = {
      periodoDesde: d, periodoHasta: h,
      cardCode: String(f.CardCode == null ? '' : f.CardCode),
      cardName: String(f.CardName == null ? '' : f.CardName),
      itemCode: code, cantidad: 0, netoCLP: 0, precioCLP: null, tc: tc,
      docEntry: de, docNum: f.DocNum == null ? null : f.DocNum,
      folio: f.FolioNumber == null ? null : f.FolioNumber,
      anulado: cancelado || undefined
    });
    a.cantidad += Number(f.Quantity) || 0;
    a.netoCLP += Number(f.LineTotal) || 0;
    const pr = Number(f.Price);
    if (Number.isFinite(pr) && pr > 0 && a.precioCLP == null) a.precioCLP = pr;
    if (a.tc == null && tc) a.tc = tc;
  }
  for (const v of Object.values(acum)) est.lineas.push(v);
}

/*  CUANDO UN MES ESTA COMPLETO.
 *  La primera version miraba si existia el blob del mes siguiente, y eso no
 *  alcanza: el blob de 2026-12 existe pero viene vacio, asi que noviembre se
 *  declaraba completo cuando su ultima semana —la que arranca el 30— todavia
 *  no se facturaba. La prueba de verdad es si la SERIE siguio: si hay algun
 *  periodo que arranca despues de este mes, entonces este mes ya cerro. Eso
 *  sale de los datos y no de la existencia de un archivo. */
function estadoMes(mes, mesesSalida, mesesLeidos, ultimoHasta) {
  if (mesesSalida.some(m => m > mes)) return { completo: true, razon: null };
  /*  SEGUNDA FORMA DE SABER QUE EL MES CERRO, agregada el 9-dic-2026 porque la
   *  primera sola era demasiado estricta. Un tramo que ARRANCA en el mes y
   *  TERMINA en el siguiente prueba que no queda ninguna semana por arrancar:
   *  la proxima ya pertenece al mes que viene.
   *
   *  El caso real: la semana del 30-nov al 6-dic se factura el 7 de diciembre,
   *  pero la del 7 al 13 recien el 14. Entre esas dos fechas noviembre esta
   *  completo de verdad —sus cinco semanas facturadas— y la regla anterior lo
   *  seguia llamando incompleto por una semana entera, porque esperaba ver un
   *  tramo que arrancara en diciembre. */
  if (ultimoHasta && ultimoHasta.slice(0, 7) > mes) return { completo: true, razon: null };
  const sig = mesSiguiente(mes);
  if (!mesesLeidos.has(sig)) return { completo: false, razon: 'falta el blob de ' + sig };
  return { completo: false, razon: 'la ultima semana del mes todavia no se factura' };
}

/*  La fila final, con la forma de la cartola rescatada mas los campos que
 *  permiten volver al documento. `fecha` es el primer dia del periodo para que
 *  el comparador la asigne al mismo tramo que la del portal. `semanaClave` es
 *  ese mismo dia y NO un numero de semana: el portal numera las semanas con una
 *  regla que el documento no declara, y poner un numero ISO seria inventarla. */
function aFila(l, mapa) {
  const c = mapa[l.itemCode];
  const tc = l.tc;
  return {
    fecha: l.periodoDesde,
    periodoDesde: l.periodoDesde,
    periodoHasta: l.periodoHasta,
    semanaClave: l.periodoDesde,
    cardCode: l.cardCode,
    cardName: l.cardName,
    itemCode: l.itemCode,
    operacion: c ? c.nombre : l.itemCode,
    cantidad: Math.round((Number(l.cantidad) || 0) * 1000) / 1000,
    precioCLP: l.precioCLP == null ? null : Math.round(l.precioCLP * 100) / 100,
    netoCLP: Math.round(Number(l.netoCLP) || 0),
    tc: tc == null ? null : tc,
    tarifaUF: (tc && l.precioCLP != null) ? Math.round((l.precioCLP / tc) * 1e6) / 1e6 : null,
    netoUF: tc ? Math.round((Number(l.netoCLP) || 0) / tc * 1e4) / 1e4 : null,
    docEntry: l.docEntry,
    docNum: l.docNum,
    folio: l.folio,
    anulado: l.anulado
  };
}

/*  EL TC DE UNA SEMANA ES UNO SOLO.
 *  Este chequeo existe porque el defecto del separador decimal estuvo en
 *  produccion sin que nada lo gritara: convivian 40.883 y 4.092.641 en el mismo
 *  mes y el script los acepto a los dos. Un periodo con dos TC distintos ya es
 *  raro; con una diferencia de ESCALA entre ellos es, casi siempre, un numero
 *  mal leido. Se reporta sin decidir cual es el bueno: eso lo mira una persona. */
function revisarTC(filas) {
  const porPeriodo = {};
  for (const f of filas) {
    if (f.tc == null) continue;
    const k = f.periodoDesde;
    (porPeriodo[k] || (porPeriodo[k] = new Set())).add(Number(f.tc));
  }
  const varios = [], escalas = [];
  for (const [k, set] of Object.entries(porPeriodo)) {
    if (set.size <= 1) continue;
    const v = [...set].sort((a, b) => a - b);
    const razon = v[v.length - 1] / v[0];
    const caso = { periodo: k, tc: v, razon: Math.round(razon * 100) / 100 };
    if (razon >= 10) escalas.push(caso); else varios.push(caso);
  }
  return { varios, escalas };
}

/*  Agrupa por el mes en que ARRANCA el periodo. Una semana que parte el 26 de
 *  octubre es cobro de octubre aunque su OV se emita en noviembre. */
function porMes(filas) {
  const out = {};
  for (const f of filas) (out[f.periodoDesde.slice(0, 7)] || (out[f.periodoDesde.slice(0, 7)] = [])).push(f);
  return out;
}

function armarBlob(mes, filas, completo, fuente) {
  const conceptos = {}; const clientes = new Set(); const periodos = new Set();
  let clp = 0, sinUF = 0;
  for (const f of filas) {
    conceptos[f.operacion] = (conceptos[f.operacion] || 0) + 1;
    clientes.add(f.cardCode);
    periodos.add(f.periodoDesde + '|' + f.periodoHasta);
    clp += f.netoCLP;
    if (f.netoUF == null) sinUF++;
  }
  const ds = filas.map(f => f.periodoDesde).sort();
  const hs = filas.map(f => f.periodoHasta).sort();
  return {
    mes,
    desde: ds.length ? ds[0] : null,
    hasta: hs.length ? hs[hs.length - 1] : null,
    grano: 'semanal',
    filas,
    _filas: filas.length,
    _periodos: periodos.size,
    _clientes: clientes.size,
    _conceptos: conceptos,
    _neto_clp: Math.round(clp),
    _filas_sin_uf: sinUF,
    _completo: completo,
    _guardado: new Date().toISOString(),
    _fuente: fuente
  };
}

// ---------------------------------------------------------------------- main

async function main(dep) {
  if (!process.env.OS_STORAGE_CONN) {
    console.error('Falta OS_STORAGE_CONN'); process.exit(1);
  }
  const BlobServiceClient = (dep && dep.BlobServiceClient) ||
                            require('@azure/storage-blob').BlobServiceClient;

  const entidad = String(opcion('entidad', 'orders')).toLowerCase();
  const unMes = opcion('mes', null);
  const desde = opcion('desde', null);
  const hasta = opcion('hasta', null);
  const escribir = flag('escribir');
  const conAnulados = flag('con-anulados');
  const parciales = flag('parciales');

  const svc = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN);
  const ccSap = svc.getContainerClient(CONT_SAP);
  const ccCar = svc.getContainerClient(CONT_CAR);

  const PREF_SALIDA = prefijoSalida();
  if (pisaLaDelPortal(PREF_SALIDA, PREF_PROHIBIDO)) {
    console.error('El prefijo de salida (' + PREF_SALIDA + ') pisa la cartola del portal (' +
      PREF_PROHIBIDO + '). No se escribe nada.');
    process.exit(1);
  }

  console.log('Lee    ' + CONT_SAP + '/' + entidad + '/YYYY-MM.json');
  console.log('Salida ' + CONT_CAR + '/' + PREF_SALIDA + 'YYYY-MM.json' +
    (escribir ? '' : '   (ENSAYO: no escribe. Para escribir, --escribir)'));

  let meses = [];
  try {
    for await (const b of ccSap.listBlobsFlat({ prefix: entidad + '/' })) {
      const m = /(\d{4}-\d{2})\.json$/.exec(b.name);
      if (m) meses.push(m[1]);
    }
  } catch (e) {
    if (esNoExiste(e)) { console.error('No existe ' + CONT_SAP + '/' + entidad + '/'); process.exit(1); }
    throw e;
  }
  meses.sort();
  if (!meses.length) { console.error('No hay blobs de ' + entidad + ' que leer.'); process.exit(1); }

  /*  Se LEE un mes mas de lo pedido: la semana que arranca a fin de mes se
   *  factura con una OV del mes siguiente, y sin ese blob el ultimo mes de
   *  salida quedaria cortado sin que nadie lo note. */
  const pedidos = unMes ? [unMes] : meses.filter(m => (!desde || m >= desde) && (!hasta || m <= hasta));
  if (!pedidos.length) { console.error('Ningun mes calza con el filtro pedido.'); process.exit(1); }
  const extra = mesSiguiente(pedidos[pedidos.length - 1]);
  const aLeer = meses.filter(m => pedidos.indexOf(m) >= 0 || m === extra);

  const est = nuevoEstado();
  for (const mes of aLeer) {
    let j;
    try { j = JSON.parse((await ccSap.getBlobClient(entidad + '/' + mes + '.json').downloadToBuffer()).toString('utf8')); }
    catch (e) { if (esNoExiste(e)) continue; throw e; }
    est.mesesLeidos.add(mes);
    juntarLineas(j, est, conAnulados);
  }
  if (!est.mesesLeidos.size) { console.error('No se pudo leer ningun blob del rango.'); process.exit(1); }

  const mapa = mapaConceptos(est.cuentas);
  const filas = est.lineas.map(l => aFila(l, mapa));
  const grupos = porMes(filas);

  console.log('');
  console.log('CONCEPTOS, sacados de la descripcion mas usada de cada item');
  for (const [code, c] of Object.entries(mapa).sort((a, b) => (a[0] < b[0] ? -1 : 1)))
    console.log('  ' + code.padEnd(22) + c.nombre +
      (c.alternativas.length ? '   (tambien escrito: ' + c.alternativas.join(' | ') + ')' : ''));

  console.log('');
  console.log('MES        FILAS  PERIODOS  CLIENTES            NETO   ESTADO');
  console.log('-'.repeat(72));
  const salida = [];
  const mesesSalida = Object.keys(grupos).sort();
  for (const mes of mesesSalida) {
    /*  El ultimo dia que cubre un tramo que arranca en este mes. */
    const ultimoHasta = grupos[mes].reduce((a, f) =>
      (f.periodoHasta && f.periodoHasta > a ? f.periodoHasta : a), '');
    const st = estadoMes(mes, mesesSalida, est.mesesLeidos, ultimoHasta);
    const completo = st.completo;
    const blob = armarBlob(mes, grupos[mes].slice().sort((a, b) =>
      a.periodoDesde < b.periodoDesde ? -1 : a.periodoDesde > b.periodoDesde ? 1
      : (a.cardCode < b.cardCode ? -1 : a.cardCode > b.cardCode ? 1 : (a.itemCode < b.itemCode ? -1 : 1))),
      completo, CONT_SAP + '/' + entidad);
    const pedido = unMes ? mes === unMes : (!desde || mes >= desde) && (!hasta || mes <= hasta);
    salida.push({ mes, blob, completo, pedido });
    console.log(mes.padEnd(10) + String(mil(blob._filas)).padStart(6) +
      String(mil(blob._periodos)).padStart(10) + String(mil(blob._clientes)).padStart(10) +
      plata(blob._neto_clp).padStart(16) + '   ' +
      (!pedido ? 'fuera del rango pedido' : completo ? 'completo' : 'INCOMPLETO, ' + st.razon));
  }
  console.log('-'.repeat(72));

  console.log('');
  if (est.anulados.size)
    console.log((conAnulados ? plural(est.anulados.size, 'INCLUIDO', 'INCLUIDOS')
                            : plural(est.anulados.size, 'Excluido', 'Excluidos')) + ': ' + mil(est.anulados.size) +
      plural(est.anulados.size, ' documento anulado', ' documentos anulados') + ' (' +
      mil(est.lineasAnuladas) + plural(est.lineasAnuladas, ' linea', ' lineas') + ')' +
      (conAnulados ? ', marcados con anulado:true' : '. Para incluirlos: --con-anulados'));
  if (est.sinPeriodo)
    console.log('OJO: ' + mil(est.sinPeriodo) + plural(est.sinPeriodo, ' linea', ' lineas') +
      ' por ' + plata(est.sinPeriodoCLP) + ' sin U_HX_PeriodoDesde/Hasta: no ' +
      plural(est.sinPeriodo, 'entra', 'entran') + ' a la cartola.');
  /*  El chequeo que habria delatado el defecto del separador decimal. */
  const rtc = revisarTC(filas);
  if (rtc.escalas.length) {
    console.log('');
    console.log('TC CON DIFERENCIA DE ESCALA EN EL MISMO PERIODO  -> casi seguro un numero mal leido');
    for (const c of rtc.escalas.slice(0, 10))
      console.log('  ' + c.periodo + '   ' + c.tc.join('  y  ') +
        '   (' + String(c.razon).replace('.', ',') + ' veces)');
    if (rtc.escalas.length > 10) console.log('  ...y ' + (rtc.escalas.length - 10) + ' periodo(s) mas');
    console.log('  La UF de esas filas no es confiable. Los pesos si: salen de LineTotal.');
  }
  if (rtc.varios.length) {
    console.log('');
    console.log('TC distinto dentro del mismo periodo (sin diferencia de escala):');
    for (const c of rtc.varios.slice(0, 5))
      console.log('  ' + c.periodo + '   ' + c.tc.join('  y  '));
  }

  if (est.sinTC)
    console.log('OJO: ' + mil(est.sinTC) + ' de ' + mil(est.sinTC + est.conTC) +
      ' lineas sin TC en el documento. Esas filas quedan con tarifaUF y netoUF en null.');
  else if (est.conTC)
    console.log('TC encontrado en las ' + mil(est.conTC) + ' lineas: la UF queda calculada.');

  const aEscribir = salida.filter(s => s.pedido && (s.completo || parciales));
  const saltados = salida.filter(s => s.pedido && !s.completo && !parciales);
  if (saltados.length)
    console.log('\nNo se ' + plural(saltados.length, 'escribe', 'escriben') + ' ' + saltados.length +
      plural(saltados.length, ' mes', ' meses') +
      ' incompleto' + plural(saltados.length, '', 's') + ': ' + saltados.map(s => s.mes).join(', ') +
      '. Para escribirlos igual: --parciales');

  if (!escribir) {
    console.log('\nENSAYO. Se ' + plural(aEscribir.length, 'escribiria', 'escribirian') + ' ' + aEscribir.length +
      plural(aEscribir.length, ' blob', ' blobs') + ' en ' + CONT_CAR + '/' + PREF_SALIDA +
      ': ' + (aEscribir.map(s => s.mes).join(', ') || '(ninguno)'));
    return;
  }

  let n = 0;
  for (const s of aEscribir) {
    const nombre = PREF_SALIDA + s.mes + '.json';
    const body = JSON.stringify(s.blob);
    await ccCar.getBlockBlobClient(nombre).upload(body, Buffer.byteLength(body),
      { blobHTTPHeaders: { blobContentType: 'application/json' } });
    n++;
    console.log('  escrito ' + nombre + '  ' + mil(s.blob._filas) + ' filas  ' + plata(s.blob._neto_clp));
  }
  console.log('\nListo. ' + n + plural(n, ' blob escrito', ' blobs escritos') + ' en ' + CONT_CAR + '/' + PREF_SALIDA);
  console.log('Para contrastar contra la del portal:');
  console.log('  node backfill/comparar-cartola-sap.js --semanas --sin-anulados');
}

module.exports = { main, pisaLaDelPortal, prefijoSalida, estadoMes, sacarFilas,
                   normalizarNumero, revisarTC, fecha10, esCancelado, sacarTC, mapaConceptos,
                   nuevoEstado, juntarLineas, aFila, porMes, armarBlob, mesSiguiente,
                   esNoExiste, plural };

if (require.main === module) {
  main().catch(e => { console.error('Error: ' + (e && e.message ? e.message : e)); process.exit(1); });
}
