#!/usr/bin/env node
// ============================================================================
//  scripts/arnes-pallet-verde.js  ·  arnes de mutaciones del modulo pallet verde
//
//  PARA QUE SIRVE. Una suite verde no prueba que las pruebas sirvan: prueba que
//  no fallaron. Este arnes rompe el codigo a proposito, una rotura a la vez, y
//  exige que la suite se ponga roja. Una mutacion que SOBREVIVE es una linea de
//  codigo que nadie esta mirando.
//
//  Cubre los tres archivos del modulo:
//    data/pallet-verde-nucleo.js     el motor de tarifa ponderada
//    api/shared/blob-json.js         la firma Shared Key y el control de rol
//    api/pallet-verde-store/index.js el guardado, el respaldo y la restauracion
//
//  Uso:  node scripts/arnes-pallet-verde.js
//
//  Dos mutaciones quedaron documentadas como EQUIVALENTES y no estan en las
//  listas; cada una lleva su explicacion donde correspondia.
// ============================================================================
'use strict';
const fs = require('fs'), cp = require('child_process'), path = require('path'), os = require('os');

const RAIZ = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arnes-pv-'));

const GRUPOS = [
  {
    nombre: 'data/pallet-verde-nucleo.js',
    fuente: path.join(RAIZ, 'data', 'pallet-verde-nucleo.js'),
    suite:  path.join(__dirname, 'test-pallet-verde-nucleo.js'),
    // La suite pide ../data/<modulo>: se reproduce esa forma en el temporal.
    destino: d => path.join(d, 'data', 'pallet-verde-nucleo.js'),
    copia:   d => [[path.join(__dirname, 'test-pallet-verde-nucleo.js'), path.join(d, 'scripts', 't.js')]],
    correr:  d => path.join(d, 'scripts', 't.js'),
    carpetas: ['data', 'scripts'],
    M: [
 ["M01 tarifa divide por otra cosa","* p.pD) / 100","* p.pD) / 10"],
 ["M02 tarifa confunde bueno con por reparar","Number(b || 0) * p.pB","Number(b || 0) * p.pR"],
 ["M03 parametros no completa los faltantes","? DEF[k] : n","? n : n"],
 ["M04 parametros descarta el cero","v === '' || isNaN(n)","v === '' || !n"],
 ["M05 unidades ignora lo guardado","if (u !== null && u !== undefined && !isNaN(Number(u))) return Number(u);",""],
 ["M06 pendiente cuenta como inspeccionado","m.tipo === 'compra' && !m.pend","m.tipo === 'compra'"],
 ["M07 inspeccion sin fecha propia no cae al dia de llegada","(m && m.fi) || (m && m.fecha)","(m && m.fi) || ''"],
 ["M08 orden del dia: la venta antes de la compra","ev.push({ k: 'venta', f: m.fecha, o: 2, m: m })","ev.push({ k: 'venta', f: m.fecha, o: -1, m: m })"],
 ["M09 orden del dia: inspeccion antes de recepcion","if (esInspeccionado(m)) ev.push({ k: 'insp', f: fechaInspeccion(m), o: 1, m: m })","if (esInspeccionado(m)) ev.push({ k: 'insp', f: fechaInspeccion(m), o: -1, m: m })"],
 ["M10 desempate por id al reves","a.m.id - b.m.id","b.m.id - a.m.id"],
 ["M11 la recepcion entra al saldo inspeccionado","if (e.k === 'rec') { sP += m.cant;","if (e.k === 'rec') { sI += m.cant;"],
 ["M12 la recepcion no cuenta los pallets comprados","{ sP += m.cant; compr += m.cant; nC++; }","{ sP += m.cant; nC++; }"],
 ["M13 la inspeccion vuelve a contar la compra","else if (e.k === 'insp') { sP -= m.cant;","else if (e.k === 'insp') { compr += m.cant; sP -= m.cant;"],
 ["M14 la inspeccion no saca del saldo pendiente","{ sP -= m.cant; out.tLote = entraInsp(m); }","{ out.tLote = entraInsp(m); }"],
 ["M15 la venta sale a la tarifa del ultimo lote y no a la ponderada","const tVig = sI > 0 ? valor / sI : 0;","const tVig = tLast;"],
 ["M16 no detecta la venta sobregirada","if (m.cant > sI + 1e-9) errores.push(m.id);",""],
// M17 (quitar el Math.min de la venta) es un MUTANTE EQUIVALENTE y por eso no
// esta en la lista: si la venta excede el saldo, el saldo queda en cero o en
// negativo y en ambos casos entra al reinicio, que lo deja igual. La guarda se
// conserva igual, porque es la que mantiene el invariante "el saldo no baja de
// cero" legible en el propio codigo.
 ["M18 el total neto olvida el precio de compra","Math.round(m.cant * (p.pC + tVig))","Math.round(m.cant * tVig)"],
 ["M57 el neto de venta queda con decimales","out.totalNeto = Math.round(m.cant * (p.pC + tVig));","out.totalNeto = m.cant * (p.pC + tVig);"],
 ["M19 el saldo agotado no reinicia la ponderacion","if (sI < 1e-9) { sI = 0; valor = 0; uB = uR = uD = 0; }",""],
 ["M20 el FIFO descuenta del lote mas nuevo","for (const l of fifo)","for (const l of fifo.slice().reverse())"],
 ["M21 un lote sin inspeccionar reporta tarifa","esInspeccionado(m) ? (z => tarifaLote(z.b, z.r, z.d, p))(mezcla(m)) : null","(z => tarifaLote(z.b, z.r, z.d, p))(mezcla(m))"],
 ["M22 los lotes no se ordenan por fecha",").sort((a, b) => a.fecha !== b.fecha ? (a.fecha < b.fecha ? -1 : 1) : a.id - b.id)",")"],
 ["M23 inspSaldo incluye lotes agotados","l.insp && l.rest > 0","l.insp"],
 ["M24 sumaDias no suma","d.setUTCDate(d.getUTCDate() + Math.round(Number(n) || 0))","d.setUTCDate(d.getUTCDate())"],
 ["M25 sumaDias acepta una fecha invalida","if (isNaN(d.getTime())) return '';",""],
 ["M26 difDias al reves","Math.round((x - y) / 864e5)","Math.round((y - x) / 864e5)"],
 ["M27 difDias devuelve NaN en vez de null","if (isNaN(x) || isNaN(y)) return null;",""],
 ["M28 el IVA se aplica dos veces en los pagos","  const iva = 1 + p.pI / 100;\n  const ev = [];","  const iva = (1 + p.pI / 100) * (1 + p.pI / 100);\n  const ev = [];"],
 ["M29 el pago usa el plazo de venta","tipo: 'pago', plazo: p.dPC, vence: sumaDias(m.fecha, p.dPC)","tipo: 'pago', plazo: p.dPV, vence: sumaDias(m.fecha, p.dPV)"],
 ["M30 el cobro usa el plazo de compra","tipo: 'cobro', plazo: p.dPV, vence: sumaDias(m.fecha, p.dPV)","tipo: 'cobro', plazo: p.dPC, vence: sumaDias(m.fecha, p.dPC)"],
 ["M31 el pago no lleva IVA","total: Math.round(Math.round(m.cant * p.pC) * iva)","total: Math.round(m.cant * p.pC)"],
 ["M55 el monto por pagar queda con decimales","neto: Math.round(m.cant * p.pC), total: Math.round(Math.round(m.cant * p.pC) * iva)","neto: m.cant * p.pC, total: m.cant * p.pC * iva"],
 ["M56 el monto por cobrar queda con decimales","neto: Math.round(m.totalNeto), total: Math.round(Math.round(m.totalNeto) * iva)","neto: m.totalNeto, total: m.totalNeto * iva"],
 ["M32 la venta tambien genera cuenta por pagar","if (m.k === 'rec' || m.k === 'ci')","if (m.k === 'rec' || m.k === 'ci' || m.k === 'venta')"],
 ["M33 el flujo no ordena por vencimiento","a.vence !== b.vence ? (a.vence < b.vence ? -1 : 1)","false ? 0"],
 ["M34 a igual vencimiento el cobro va antes","(a.tipo === 'pago' ? -1 : 1)","(a.tipo === 'pago' ? 1 : -1)"],
 ["M35 lo pagado sigue sumando al pendiente","if (pg) T.pHecho += e.total; else T.cHecho += e.total;","if (pg) { T.pHecho += e.total; T.pPend += e.total; } else T.cHecho += e.total;"],
 ["M36 lo pagado entra al acumulado de caja","e.acum = null;","e.acum = acum;"],
 ["M37 no distingue vencidos","if (e.dias < 0) T.pVenc += e.total;","if (false) T.pVenc += e.total;"],
 ["M38 el corte ignora si el documento ya existia","e.origen <= c &&","true &&"],
 ["M39 el corte ignora la fecha de pago","(!e.pag || !e.fPag || e.fPag > c)","!e.pag"],
 ["M40 el neto resta al reves","neto: T.cPend - T.pPend","neto: T.pPend - T.cPend"],
 ["M41 el valor de compra usa un solo precio","comprV: a.comprV + d.r.compr * d.p.pC","comprV: a.comprV + d.r.compr * DEF.pC"],
 ["M42 el resumen no descarta hojas invalidas",").filter(esHoja).map(s => {",").map(s => {"],
 ["M43 el precio sugerido olvida la tarifa","pv: p.pC + r.tVig","pv: p.pC"],
 ["M44 ult toma el primer movimiento","r.rows[r.rows.length - 1].fEv","r.rows[0].fEv"],
 ["M45 nombreLibre distingue mayusculas",".trim().toLowerCase() === x",".trim() === x"],
 ["M46 nombreLibre acepta el vacio","if (!x) return false;",""],
 ["M47 nombreLibre ignora la excepcion al renombrar","s.id !== exceptoId &&","true &&"],
 ["M48 el reparto no completa el total","let resto = t - piso.reduce((a, b) => a + b, 0);","let resto = 0;"],
 ["M49 el reparto usa techo en vez de piso","const piso = ideal.map(x => Math.floor(x));","const piso = ideal.map(x => Math.ceil(x));"],
 ["M50 el sobrante va a la fraccion mas chica","(a, b) => b.frac - a.frac || a.i - b.i","(a, b) => a.frac - b.frac || a.i - b.i"],
 ["M51 el desempate del reparto no es estable","b.frac - a.frac || a.i - b.i","b.frac - a.frac || b.i - a.i"],
 ["M52 el reparto no escala al total","v.map(x => x * t / suma)","v.map(x => x)"],
 ["M53 el reparto acepta negativos","Math.max(0, Number(x) || 0)","(Number(x) || 0)"],
 ["M54 el reparto no se protege del total cero","if (!(suma > 0) || t <= 0) return v.map(() => 0);",""],

 // ---- importar un respaldo. Importar PISA el libro: una revision que no
 // ---- revisa no deja un hueco, borra lo que habia.
 ["M55 un archivo roto se traduce a libro vacio en vez de rechazarse","catch (e) { return falla('El archivo no es un JSON valido.'); }","catch (e) { p = { sheets: [] }; }"],
 ["M56 un archivo sin sheets pasa igual","if (!Array.isArray(p.sheets)) return falla('El archivo no trae la lista de hojas (\"sheets\").');",""],
 ["M57 un archivo sin ninguna hoja pasa igual","if (!p.sheets.length) return falla('El archivo no trae ninguna hoja.');",""],
 ["M58 un arreglo se acepta como libro","if (!p || typeof p !== 'object' || Array.isArray(p)) return falla('El archivo no contiene un libro.');","if (!p) return falla('El archivo no contiene un libro.');"],
 ["M59 se importa aunque haya problemas","if (r.problemas.length) return r;",""],
 ["M60 un tipo mal escrito pasa como venta","if (m.tipo !== 'compra' && m.tipo !== 'venta') {","if (false) {"],
 ["M61 solo se acepta compra y la venta queda fuera","m.tipo !== 'compra' && m.tipo !== 'venta'","m.tipo !== 'compra'"],
 ["M62 cualquier fecha pasa","if (!esFecha(m.fecha)) { r.problemas.push(q + ': la fecha \"' + String(m.fecha) + '\" no es aaaa-mm-dd.'); return; }",""],
 ["M63 la reja de la fecha acepta cualquier cosa","const FECHA_ISO = /^\\d{4}-\\d{2}-\\d{2}$/;","const FECHA_ISO = /\\d/;"],
 ["M64 la fecha se acepta con cola pegada","/^\\d{4}-\\d{2}-\\d{2}$/","/^\\d{4}-\\d{2}-\\d{2}/"],
 ["M65 una cantidad de texto pasa","if (!isFinite(cant) || cant <= 0) {","if (false) {"],
 ["M66 el cero se acepta como cantidad","!isFinite(cant) || cant <= 0","!isFinite(cant) || cant < 0"],
 ["M67 la cantidad no se guarda convertida","movs.push(Object.assign({}, m, { id: mid, cant: cant,","movs.push(Object.assign({}, m, { id: mid,"],
 ["M68 inspeccionar antes de llegar pasa","if (String(m.fi) < String(m.fecha)) {","if (false) {"],
 ["M69 la comparacion de fi se hace al reves","String(m.fi) < String(m.fecha)","String(m.fi) > String(m.fecha)"],
 ["M70 una fi invalida pasa","if (!esFecha(m.fi)) { r.problemas.push(q + ': la fecha de inspeccion \"' + String(m.fi) + '\" no es aaaa-mm-dd.'); return; }",""],
 ["M71 una fi vacia se trata como fecha","if (m.fi !== null && m.fi !== undefined && m.fi !== '') {","if (true) {"],
 ["M72 ids de movimiento repetidos pasan","if (idsMov[mid]) { r.problemas.push(q + ': el id ' + mid + ' esta repetido en la hoja.'); return; }",""],
 ["M73 ids de hoja repetidos pasan","if (idsHoja[id]) { r.problemas.push(donde + ': el id ' + id + ' esta repetido.'); return; }",""],
 ["M74 un id de movimiento que no es numero pasa","if (!isFinite(mid)) { r.problemas.push(q + ': el id no es un numero.'); return; }",""],
 ["M75 un id de hoja que no es numero pasa","if (!isFinite(id)) { r.problemas.push(donde + ': el id no es un numero.'); return; }",""],
 ["M76 una hoja sin nombre pasa","if (!nombre) r.problemas.push(donde + ': no tiene nombre.');",""],
 ["M77 el nombre no se recorta y los espacios cuentan","String(s.nombre == null ? '' : s.nombre).trim()","String(s.nombre == null ? '' : s.nombre)"],
 ["M78 movs que no es arreglo pasa","if (!Array.isArray(s.movs)) { r.problemas.push(donde + ' (' + (nombre || id) + '): no trae movimientos.'); return; }",""],
 ["M79 params que es arreglo pasa","if (!s.params || typeof s.params !== 'object' || Array.isArray(s.params))","if (!s.params)"],
 ["M80 los parametros no se completan al importar","params: parametros(s.params),","params: s.params,"],
 ["M81 seqH puede quedar bajo los ids que ya existen","seqH: Math.max(Number(p.seqH) || 1, 1 + hojas.reduce((a, h) => Math.max(a, h.id), 0))","seqH: Number(p.seqH) || 1"],
 ["M82 seq de la hoja puede quedar bajo los ids de movimiento","seq: Math.max(Number(s.seq) || 1, 1 + movs.reduce((a, m) => Math.max(a, m.id), 0))","seq: Number(s.seq) || 1"],
 ["M83 active puede apuntar a una hoja que no existe","const act = hojas.some(h => h.id === p.active) ? p.active : hojas[0].id;","const act = p.active;"],
 ["M84 el libro se arma con las hojas crudas y no con las revisadas","r.libro = { sheets: hojas, active: act,","r.libro = { sheets: p.sheets, active: act,"],
 ["M85 no se cuentan los movimientos importados","r.movs += movs.length;",""],
 ["M86 no se cuentan las hojas importadas","r.hojas = hojas.length;",""],

 // ---- la mezcla de un movimiento. Un movimiento con solo unidades daba
 // ---- tarifa CERO en silencio, y de esa tarifa sale el precio de venta.
 ["M87 la mezcla no se deriva de las unidades","  const c = Number(m.cant) || 0;\n  if (!c) return { b: 0, r: 0, d: 0 };","  return { b: 0, r: 0, d: 0 };\n  // eslint-disable-next-line"],
 ["M88 el porcentaje declarado pierde contra las unidades","  if (b || r || d) return { b: b, r: r, d: d };",""],
 ["M89 una mezcla declarada toda en cero bloquea la derivada","  if (b || r || d) return { b: b, r: r, d: d };","  if (b !== undefined) return { b: b, r: r, d: d };"],
 ["M90 la mezcla divide por cero","  if (!c) return { b: 0, r: 0, d: 0 };",""],
 ["M91 la derivada no escala a porcentaje","(Number(m.ub) || 0) * 100 / c","(Number(m.ub) || 0) / c"],
 ["M92 calc vuelve a leer el porcentaje crudo","    const z = mezcla(m);\n    const tl = tarifaLote(z.b, z.r, z.d, p);","    const z = mezcla(m);\n    const tl = tarifaLote(m.b, m.r, m.d, p);"],
 ["M93 las unidades acumuladas usan el porcentaje crudo","    uB += m.cant * z.b / 100; uR += m.cant * z.r / 100; uD += m.cant * z.d / 100;","    uB += m.cant * m.b / 100; uR += m.cant * m.r / 100; uD += m.cant * m.d / 100;"],
 ["M94 el lote del reporte usa el porcentaje crudo","    tLote: esInspeccionado(m) ? (z => tarifaLote(z.b, z.r, z.d, p))(mezcla(m)) : null,","    tLote: esInspeccionado(m) ? tarifaLote(m.b, m.r, m.d, p) : null,"],
 ["M95 el importador no completa la mezcla","        b: z.b, r: z.r, d: z.d, ub: ent('b'), ur: ent('r'), ud: ent('d') }));","        }));"],
 ["M96 el importador pisa las unidades que si venian","                         ? Math.round(cant * z[k] / 100) : Number(v); };","                         ? Math.round(cant * z[k] / 100) : Math.round(cant * z[k] / 100); };"],

 // ---- el reporte: el formato lo fijo la calculadora anterior y las cifras
 // ---- estan comparadas contra el reporte que emitio para esta misma hoja.
 ["M97 la mezcla del saldo no se reparte y no cuadra con el saldo","  const [uB, uR, uD] = repartirEnteros([r.uB, r.uR, r.uD], r.saldoI);","  const [uB, uR, uD] = [r.uB, r.uR, r.uD].map(Math.round);"],
 ["M98 los porcentajes del saldo salen sobre el stock total","  const [pB, pR, pD] = porcentajes([uB, uR, uD], r.saldoI);","  const [pB, pR, pD] = porcentajes([uB, uR, uD], r.saldo + 1);"],
 ["M99 el precio de la siguiente venta olvida la compra","    precio: { tarifa: r.tVig, compra: p.pC, neto: p.pC + r.tVig,","    precio: { tarifa: r.tVig, compra: p.pC, neto: r.tVig,"],
 ["M100 el precio con IVA se queda en neto","              conIva: Math.round((p.pC + r.tVig) * iva) },","              conIva: Math.round(p.pC + r.tVig) },"],
 ["M101 el IVA del reporte se aplica como fraccion y no como recargo","  const iva = 1 + p.pI / 100;\n\n  /*  La mezcla del saldo","  const iva = p.pI / 100;\n\n  /*  La mezcla del saldo"],
 ["M102 el valor del saldo se calcula sobre el stock total","             valor: Math.round(r.saldoI * (p.pC + r.tVig)) },","             valor: Math.round(r.saldo * (p.pC + r.tVig) + 1) },"],
 ["M103 el valor del saldo olvida la tarifa","             valor: Math.round(r.saldoI * (p.pC + r.tVig)) },","             valor: Math.round(r.saldoI * p.pC) },"],
 ["M104 el total de compra usa el precio de venta","               totalCompra: Math.round(r.compr * p.pC),","               totalCompra: Math.round(r.compr * (p.pC + r.tVig)),"],
 ["M105 el IVA de la compra se calcula sobre el neto sin redondear","               totalCompraIva: Math.round(Math.round(r.compr * p.pC) * iva),","               totalCompraIva: Math.round(r.compr * p.pC * iva) + 1,"],
 ["M106 la tarifa media vendida es el promedio simple","{ palletsVendidos += m.cant; tarifaVendida += m.cant * (m.tVenta || 0); }","{ palletsVendidos += 1; tarifaVendida += (m.tVenta || 0); }"],
 ["M107 la tarifa media no se protege de la division por cero","               tarifaMedia: palletsVendidos ? tarifaVendida / palletsVendidos : 0 },","               tarifaMedia: tarifaVendida / palletsVendidos },"],
 ["M108 la recepcion muestra una mezcla que todavia no se conoce","    const sabeMezcla = m.k === 'insp' || m.k === 'ci';","    const sabeMezcla = m.k !== 'venta';"],
 ["M109 la inspeccion deja de mostrar la mezcla","    const sabeMezcla = m.k === 'insp' || m.k === 'ci';","    const sabeMezcla = false;"],
 ["M110 la venta no resta del stock","    const signo = (m.k === 'rec' || m.k === 'ci') ? 1 : (esVenta ? -1 : 0);","    const signo = (m.k === 'rec' || m.k === 'ci') ? 1 : 0;"],
 ["M111 la inspeccion suma al stock y lo duplica","    const signo = (m.k === 'rec' || m.k === 'ci') ? 1 : (esVenta ? -1 : 0);","    const signo = esVenta ? -1 : 1;"],
 ["M112 el precio con IVA de cada fila se queda en neto","      precio: m.precio, precioIva: Math.round(m.precio * iva),","      precio: m.precio, precioIva: Math.round(m.precio),"],
 ["M113 el periodo parte en el ultimo evento","    desde: movs.length ? movs[0].fecha : '',","    desde: movs.length ? movs[movs.length - 1].fecha : '',"],
 ["M114 el periodo termina en el primero","    hasta: movs.length ? movs[movs.length - 1].fecha : '',","    hasta: movs.length ? movs[0].fecha : '',"],
 ["M115 el reporte acepta cualquier cosa como hoja","  if (!esHoja(hoja)) return null;",""],
 ["M116 los porcentajes no se protegen del total cero","  return (partes || []).map(x => t ? (Number(x) || 0) * 100 / t : 0);","  return (partes || []).map(x => (Number(x) || 0) * 100 / t);"],
 ["M117 el saldo de cada lote sale de lo recibido y no de lo que queda","             ub: ub, ur: ur, ud: ud, pb: qb, pr: qr, pd: qd,\n             tLote: m.tLote, rest: Number(m.rest) || 0 };","             ub: ub, ur: ur, ud: ud, pb: qb, pr: qr, pd: qd,\n             tLote: m.tLote, rest: Number(m.cant) || 0 };"],
]
  },
  {
    nombre: 'api/shared/blob-json.js',
    fuente: path.join(RAIZ, 'api', 'shared', 'blob-json.js'),
    destino: d => path.join(d, 'api', 'shared', 'blob-json.js'),
    copia:   d => [[path.join(__dirname, 'test-blob-json.js'), path.join(d, 'scripts', 't.js')]],
    correr:  d => path.join(d, 'scripts', 't.js'),
    carpetas: ['api/shared', 'scripts'],
    M: [
 ["M01 corta la llave en todos los iguales","const i = kv.indexOf('=');","const i = kv.lastIndexOf('=');"],
 ["M02 no recorta espacios","out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();","out[kv.slice(0, i)] = kv.slice(i + 1);"],
 ["M03 sufijo por omision distinto","|| 'core.windows.net'","|| ''"],
 ["M04 protocolo por omision distinto","|| 'https'","|| 'http'"],
 ["M05 no falla cerrado sin llave","if (!cfg.account || !cfg.key) {","if (false) {"],
 ["M06 el mensaje de error filtra la cadena","'La cadena de conexion del storage no trae AccountName o AccountKey.'","'Cadena invalida: ' + conn"],
 ["M07 PUT no declara el tipo de blob","const ms = metodo === 'PUT' ? 'x-ms-blob-type:BlockBlob\\n' : '';","const ms = '';"],
 ["M08 GET tambien declara el tipo de blob","metodo === 'PUT' ? 'x-ms-blob-type:BlockBlob\\n' : ''","'x-ms-blob-type:BlockBlob\\n'"],
 ["M09 el largo va siempre","const cl = largo ? String(largo) : '';","const cl = String(largo || 0);"],
 ["M10 falta un campo vacio en la cadena del blob","return [metodo, '', '', cl, '', ct, '', '', '', '', '', '', canon + recurso].join('\\n');","return [metodo, '', '', cl, '', ct, '', '', '', '', '', canon + recurso].join('\\n');"],
 ["M11 el recurso del blob se arma mal","'/' + cuenta + '/' + contenedor + '/' + blob","'/' + contenedor + '/' + blob"],
 ["M12 version y fecha invertidas en la cadena","'x-ms-date:' + cab['x-ms-date'] + '\\n' +\n    'x-ms-version:' + cab['x-ms-version'] + '\\n';\n  const recurso = '/' + cuenta + '/' + contenedor + '/' + blob;","'x-ms-version:' + cab['x-ms-version'] + '\\n' +\n    'x-ms-date:' + cab['x-ms-date'] + '\\n';\n  const recurso = '/' + cuenta + '/' + contenedor + '/' + blob;"],
 ["M13 no ordena los parametros del contenedor","const ps = (parametros || []).slice().sort();","const ps = (parametros || []).slice();"],
 ["M14 agrega salto de linea sin parametros","(ps.length ? '\\n' + ps.join('\\n') : '')","('\\n' + ps.join('\\n'))"],
 ["M15 la firma no nombra la cuenta","return 'SharedKey ' + cuenta + ':' + sig;","return 'SharedKey ' + sig;"],
 ["M16 la llave no se decodifica de base64","Buffer.from(llave, 'base64')","Buffer.from(llave, 'utf8')"],
 ["M17 la firma expone la llave","return 'SharedKey ' + cuenta + ':' + sig;","return 'SharedKey ' + cuenta + ':' + sig + llave;"],
 ["M18 la url del contenedor deja barra colgando","(blob ? '/' + blob : '')","('/' + blob)"],
 ["M19 el listado se ordena al reves","(a.id < b.id ? 1 : a.id > b.id ? -1 : 0)","(a.id < b.id ? -1 : a.id > b.id ? 1 : 0)"],
 ["M20 el listado no se ordena","items.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));",""],
 ["M21 el sello conserva los dos puntos",".replace(/[:.]/g, '-')",".replace(/[.]/g, '-')"],
 ["M22 un principal corrupto revienta en vez de ser anonimo","catch (e) { return null; }","catch (e) { throw e; }"],
 ["M23 no lee la cabecera en mayusculas","h['x-ms-client-principal'] || h['X-MS-CLIENT-PRINCIPAL']","h['x-ms-client-principal']"],
 ["M24 los roles no se normalizan",".map(s => s.trim().toLowerCase()).filter(Boolean)",".map(s => s.trim()).filter(Boolean)"],
 ["M25 los roles vacios cuentan",".filter(Boolean)",""],
 ["M26 los roles del usuario no se normalizan","((p.userRoles || [])).map(r => String(r).toLowerCase())","((p.userRoles || []))"],
 ["M27 un anonimo pasa el control de rol","if (!p) return false;",""],
 ["M28 cualquier rol sirve","return (permitidos || []).some(r => suyos.includes(r));","return suyos.length > 0;"],
]
  },
  {
    nombre: 'api/pallet-verde-store/index.js',
    fuente: path.join(RAIZ, 'api', 'pallet-verde-store', 'index.js'),
    destino: d => path.join(d, 'api', 'pallet-verde-store', 'index.js'),
    // El store pide ../shared/blob-json.js al cargarse; la suite lo sustituye
    // por un doble en memoria, pero la ruta tiene que existir igual.
    copia:   d => [[path.join(__dirname, 'test-pallet-verde-store.js'), path.join(d, 'scripts', 't.js')]],
    correr:  d => path.join(d, 'scripts', 't.js'),
    carpetas: ['api/shared', 'api/pallet-verde-store', 'scripts'],
    semilla: d => fs.writeFileSync(path.join(d, 'api', 'shared', 'blob-json.js'), 'module.exports = {};'),
    M: [
 ["M01 el id de hoja puede ser texto","(typeof s.id === 'number' && isFinite(s.id))","(s.id !== undefined)"],
 ["M02 movs puede no ser arreglo","&& Array.isArray(s.movs);","&& true;"],
 ["M03 params puede ser arreglo","&& !Array.isArray(s.params)",""],
// M04 (quitar el Array.isArray del libro) es un MUTANTE EQUIVALENTE y por eso
// no esta en la lista: un arreglo no tiene propiedad `sheets`, asi que lo frena
// igual el control siguiente. La comprobacion se conserva porque deja escrito
// que un arreglo NO es un libro — que es justo como guardaba la version vieja.
 ["M05 una hoja mala no invalida el libro","return x.sheets.every(hojaValida);","return true;"],
 ["M06 un JSON roto revienta","try { p = JSON.parse(txt); } catch (e) { return Object.assign({}, LIBRO_VACIO); }","p = JSON.parse(txt);"],
 ["M07 un libro invalido se devuelve igual","if (!libroValido(p)) return Object.assign({}, LIBRO_VACIO);",""],
 ["M08 seqH no se corrige contra los ids existentes","Math.max(Number(p.seqH) || 1, 1 + p.sheets.reduce((a, s) => Math.max(a, s.id), 0))","Number(p.seqH) || 1"],
 ["M09 seqH no deja espacio para el id siguiente","1 + p.sheets.reduce((a, s) => Math.max(a, s.id), 0)","p.sheets.reduce((a, s) => Math.max(a, s.id), 0)"],
 ["M10 la caida brusca se alarma con una sola hoja","antes >= 2 &&","antes >= 0 &&"],
 ["M11 la caida brusca nunca se detecta","despues < antes * 0.5","false"],
 ["M12 el respaldo acepta rutas fuera de su carpeta","s.startsWith(PREFIJO) &&","true &&"],
 ["M13 el respaldo acepta '..'","s.indexOf('..') === -1 &&","true &&"],
 ["M14 el respaldo acepta cualquier extension","s.endsWith('.json')","true"],
 ["M15 el respaldo se hace DESPUES de pisar el blob","const respaldo = await respaldar(cfg, context);\n\n      if (caidaBrusca","const respaldo = null;\n\n      if (caidaBrusca"],
 ["M16 restaurar no respalda lo que va a pisar","const previo = await respaldar(cfg, context);","const previo = null;"],
 ["M17 el fallo del respaldo tumba el guardado","catch (e) {\n    context.log.error('pallet-verde-store: fallo el respaldo: ' + (e && e.message));\n    return null;","catch (e) {\n    throw e;"],
 ["M18 la poda borra los mas nuevos","const sobran = lista.slice(max);","const sobran = lista.slice(0, Math.max(0, lista.length - max));"],
 ["M19 la poda borra todo","lista.slice(max)","lista.slice(0)"],
 ["M20 cualquiera puede escribir","if (!puedeEscribir) {\n        context.log.warn","if (false) {\n        context.log.warn"],
 ["M21 cualquiera ve los respaldos","if (!puedeEscribir) return responder(403, { error: 'no tienes permiso para ver los respaldos' });",""],
 ["M22 estar autenticado alcanza","const puedeEscribir = B.tieneRol(p, roles);","const puedeEscribir = !!p;"],
 ["M23 el rol por omision abre a todos","const ROLES_OMISION = 'admin,comercial';","const ROLES_OMISION = 'authenticated';"],
 ["M24 no valida la forma antes de escribir","if (!libroValido(payload.libro)) return responder(400, { error: 'el libro enviado no tiene la forma esperada' });",""],
 ["M25 no hay tope de tamaño","if (Buffer.byteLength(texto) > tope) {","if (false) {"],
 ["M26 un respaldo inexistente se trata como vacio","if (txt == null) return responder(404, { error: 'ese respaldo ya no existe' });",""],
 ["M27 la respuesta se puede cachear","'Cache-Control': 'no-store'","'Cache-Control': 'max-age=60'"],
 ["M28 OPTIONS no responde 204","if (req.method === 'OPTIONS') { context.res = { status: 204, headers: headers }; return; }",""],
 ["M29 un metodo raro responde 200","return responder(405, { error: 'metodo no permitido' });","return responder(200, { error: 'metodo no permitido' });"],
 ["M30 sin cadena de conexion no falla cerrado","const cfg = B.configuracion(process.env.BLOB_CONNECTION_STRING);","const cfg = { account: 'x', key: 'y' };"],
 ["M31 el rechazo de escritura no se registra","context.log.warn('pallet-verde-store: escritura rechazada para ' +","context.log.info('pallet-verde-store: escritura rechazada para ' +"],
 ["M32 la advertencia de caida no nombra al usuario","' hojas (usuario: ' + p.userDetails + '). Respaldo: ' + respaldo","' hojas. Respaldo: ' + respaldo"],
]
  }
];

let total = 0, muertasTotal = 0, vivasTotal = [];

for (const g of GRUPOS) {
  const base = fs.readFileSync(g.fuente, 'utf8');
  const dir = fs.mkdtempSync(path.join(TMP, 'g-'));
  g.carpetas.forEach(c => fs.mkdirSync(path.join(dir, c), { recursive: true }));
  if (g.semilla) g.semilla(dir);
  g.copia(dir).forEach(([de, a]) => fs.copyFileSync(de, a));

  let muertas = 0; const vivas = [];
  for (const [n, a, b] of g.M) {
    const veces = base.split(a).length - 1;
    if (veces !== 1) { vivas.push(n + '  [PATRON ' + (veces ? 'AMBIGUO' : 'AUSENTE') + ']'); continue; }
    fs.writeFileSync(g.destino(dir), base.replace(a, b));
    const r = cp.spawnSync(process.execPath, [g.correr(dir)], { encoding: 'utf8' });
    if (r.status !== 0) muertas++; else vivas.push(n);
  }
  fs.writeFileSync(g.destino(dir), base);   // dejarlo sano por si alguien mira
  total += g.M.length; muertasTotal += muertas;
  vivas.forEach(v => vivasTotal.push(g.nombre + ' :: ' + v));
  console.log(g.nombre.padEnd(34) + muertas + ' de ' + g.M.length + ' mueren');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log('\nTOTAL: ' + muertasTotal + ' de ' + total + ' mutaciones mueren');
if (vivasTotal.length) {
  console.log('\nSOBREVIVEN — hay codigo que ninguna prueba esta mirando:\n  ' + vivasTotal.join('\n  '));
}
process.exit(vivasTotal.length ? 1 : 0);
