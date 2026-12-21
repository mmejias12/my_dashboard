// ============================================================================
//  data/pallet-verde-nucleo.js  ·  motor de tarifa ponderada de pallet verde
//
//  DE DONDE VIENE. El area comercial construyo `calculadora_pallets_clientes_v6.5`
//  y ese motor ya estaba bien hecho: separado del render y documentado en el
//  propio codigo. Aca se extrae TAL CUAL, con una sola diferencia de fondo: en
//  el original las funciones leian `state.params` y `hoy()` desde el ambiente
//  global, asi que no se podian probar. Aca todo entra por argumento.
//
//  QUE RESUELVE. Redtec compra pallets verdes en lotes de calidad mixta, los
//  repara y los vende. El precio de venta de un pallet no depende del lote del
//  que salio sino de la TARIFA PONDERADA del saldo reparado al momento de la
//  venta. Este modulo es el que pondera.
//
//  LAS TRES REGLAS DEL MOTOR, que vienen del area y no se tocan:
//    1. Recepcion de un lote  -> entra al saldo POR INSPECCIONAR. No mueve la
//       tarifa: todavia no se sabe en que estado vienen los pallets.
//    2. Inspeccion de un lote -> pasa al saldo INSPECCIONADO y recien ahi se
//       pondera contra lo que ya habia.
//    3. Venta -> sale del saldo inspeccionado a la tarifa VIGENTE, y descuenta
//       por lote en orden FIFO para poder mostrar el saldo que queda de cada uno.
//
//  Cuando el saldo inspeccionado llega a cero, la ponderacion se reinicia: no
//  queda tarifa arrastrada de un ciclo al siguiente.
//
//  NO HACE RED, NO LEE EL DOM, NO LEE EL RELOJ. La fecha de referencia se pasa
//  como argumento, asi que dos corridas con los mismos datos dan lo mismo.
// ============================================================================
'use strict';

/* Todo va dentro de una clausura. El archivo se carga en la pagina con
   <script src>, o sea en el ambito global compartido con el resto del codigo:
   sin esto, un nombre repetido entre el motor y la pantalla tumba la pagina
   entera con un SyntaxError. Hacia afuera sale una sola cosa: PalletVerde. */
(function () {

/* Parametros por omision del area comercial:
     pB  tarifa de reparacion de un pallet BUENO
     pR  tarifa de un pallet POR REPARAR
     pD  tarifa de un pallet para DESARME
     pC  precio de compra del pallet
     pI  IVA en porcentaje
     dPC plazo de pago de las COMPRAS en dias
     dPV plazo de pago de las VENTAS en dias                                */
const DEF = { pB: 990, pR: 2000, pD: 4400, pC: 1800, pI: 19, dPC: 30, dPV: 30 };

/* Una hoja guardada puede venir de una version vieja y no traer todos los
   parametros. Se completan con los de omision en vez de propagar undefined,
   que convertiria cualquier total en NaN sin avisar. */
function parametros(p) {
  const o = {};
  for (const k of Object.keys(DEF)) {
    const v = p ? p[k] : undefined;
    const n = Number(v);
    o[k] = (v === null || v === undefined || v === '' || isNaN(n)) ? DEF[k] : n;
  }
  return o;
}

const esHoja = s => !!(s && s.params && Array.isArray(s.movs));

function hojaNueva(id, nombre, params) {
  return { id: id, nombre: nombre, params: parametros(params), movs: [], seq: 1 };
}

/* La tarifa de UN lote sale de su propia mezcla de calidades, en porcentaje. */
function tarifaLote(b, r, d, params) {
  const p = parametros(params);
  return (Number(b || 0) * p.pB + Number(r || 0) * p.pR + Number(d || 0) * p.pD) / 100;
}

/* Unidades por calidad. Los movimientos nuevos las guardan derecho (`ub`,
   `ur`, `ud`); los viejos solo guardaban el porcentaje y hay que reconstruirlas. */
function unidades(m, k) {
  if (!m) return 0;
  const u = m['u' + k];
  if (u !== null && u !== undefined && !isNaN(Number(u))) return Number(u);
  return Math.round(Number(m.cant || 0) * Number(m[k] || 0) / 100);
}

/* Los porcentajes de la mezcla de un movimiento. Puede traer el porcentaje
   (`b`,`r`,`d`), las unidades (`ub`,`ur`,`ud`) o las dos cosas: la pantalla
   guarda ambas, los movimientos viejos solo el porcentaje, y un respaldo de
   otra procedencia podria traer solo las unidades.
   IMPORTA PORQUE ES PLATA: `tarifaLote` trabaja con porcentajes, asi que un
   movimiento con solo unidades daba tarifa CERO, sin error y sin aviso, y de
   esa tarifa sale el precio de venta. */
function mezcla(m) {
  if (!m) return { b: 0, r: 0, d: 0 };
  const val = k => { const v = m[k]; return (v === null || v === undefined || v === '' || isNaN(Number(v))) ? 0 : Number(v); };
  const b = val('b'), r = val('r'), d = val('d');
  /*  Basta con que UNO sea distinto de cero. Una mezcla declarada entera en
   *  cero no describe ningun lote -todo lote es de alguna calidad- y tomarla
   *  por buena deja la tarifa en cero teniendo las unidades al lado. */
  if (b || r || d) return { b: b, r: r, d: d };
  const c = Number(m.cant) || 0;
  if (!c) return { b: 0, r: 0, d: 0 };
  return { b: (Number(m.ub) || 0) * 100 / c,
           r: (Number(m.ur) || 0) * 100 / c,
           d: (Number(m.ud) || 0) * 100 / c };
}

/* Una compra queda inspeccionada salvo que este marcada como pendiente. */
const esInspeccionado = m => !!m && m.tipo === 'compra' && !m.pend;

/* Si no se anoto fecha de inspeccion, se inspecciono el mismo dia que llego. */
const fechaInspeccion = m => (m && m.fi) || (m && m.fecha) || '';

/* ── el motor ──────────────────────────────────────────────────────────── */

function calc(movs, params) {
  const p = parametros(params);
  const L = Array.isArray(movs) ? movs.filter(Boolean) : [];

  /* Cada movimiento se abre en los eventos que provoca. `o` es el orden
     dentro de un mismo dia: primero lo que entra por inspeccionar, despues
     lo que se inspecciona y al final lo que sale vendido. Sin ese orden una
     venta del mismo dia podria quedar sin saldo contra el cual descontarse. */
  const ev = [];
  L.forEach(m => {
    if (m.tipo === 'compra') {
      if (esInspeccionado(m) && fechaInspeccion(m) === m.fecha) {
        ev.push({ k: 'ci', f: m.fecha, o: 0, m: m });        // llega e inspecciona el mismo dia
      } else {
        ev.push({ k: 'rec', f: m.fecha, o: 0, m: m });
        if (esInspeccionado(m)) ev.push({ k: 'insp', f: fechaInspeccion(m), o: 1, m: m });
      }
    } else {
      ev.push({ k: 'venta', f: m.fecha, o: 2, m: m });
    }
  });
  ev.sort((a, b) => a.f !== b.f ? (a.f < b.f ? -1 : 1) : (a.o !== b.o ? a.o - b.o : a.m.id - b.m.id));

  let sI = 0, valor = 0, uB = 0, uR = 0, uD = 0, sP = 0, tLast = 0;
  let compr = 0, nC = 0, vend = 0, nV = 0, fact = 0;
  const errores = [];
  const fifo = [];          // saldo inspeccionado por lote, para el detalle
  const lotRest = {};

  const entraInsp = m => {
    const z = mezcla(m);
    const tl = tarifaLote(z.b, z.r, z.d, p);
    valor += m.cant * tl; sI += m.cant;
    uB += m.cant * z.b / 100; uR += m.cant * z.r / 100; uD += m.cant * z.d / 100;
    const q = { id: m.id, rest: m.cant };
    fifo.push(q); lotRest[m.id] = q;
    return tl;
  };

  const rows = ev.map(e => {
    const m = e.m;
    const out = Object.assign({}, m, { k: e.k, fEv: e.f });
    if (e.k === 'rec') { sP += m.cant; compr += m.cant; nC++; }
    else if (e.k === 'insp') { sP -= m.cant; out.tLote = entraInsp(m); }
    else if (e.k === 'ci') { compr += m.cant; nC++; out.tLote = entraInsp(m); }
    else {
      // La venta sale a la tarifa vigente ANTES de descontarse a si misma.
      const tVig = sI > 0 ? valor / sI : 0;
      if (m.cant > sI + 1e-9) errores.push(m.id);   // se vendio mas de lo que habia
      const q = Math.min(m.cant, sI), f = sI > 0 ? q / sI : 0;
      valor -= q * tVig; uB -= uB * f; uR -= uR * f; uD -= uD * f; sI -= q;
      let rest = q;
      for (const l of fifo) { if (rest <= 0) break; const t = Math.min(l.rest, rest); l.rest -= t; rest -= t; }
      out.tVenta = tVig;
      // Al peso: es el neto de un documento tributario, y ademas asi la suma
      // de la columna coincide con el total de la tarjeta en vez de bailar un
      // peso por el redondeo de cada fila.
      out.totalNeto = Math.round(m.cant * (p.pC + tVig));
      vend += m.cant; nV++; fact += out.totalNeto;
    }
    // Saldo agotado: se reinicia la ponderacion en vez de arrastrar residuos.
    if (sI < 1e-9) { sI = 0; valor = 0; uB = uR = uD = 0; }
    out.sI = sI; out.sP = sP;
    out.tPond = e.k === 'venta' ? out.tVenta : (sI > 0 ? valor / sI : tLast);
    if (sI > 0) tLast = valor / sI;
    out.precio = p.pC + out.tPond;
    return out;
  });

  const lotes = L.filter(m => m.tipo === 'compra').map(m => Object.assign({}, m, {
    insp: esInspeccionado(m),
    tLote: esInspeccionado(m) ? (z => tarifaLote(z.b, z.r, z.d, p))(mezcla(m)) : null,
    rest: esInspeccionado(m) ? (lotRest[m.id] ? lotRest[m.id].rest : 0) : m.cant
  })).sort((a, b) => a.fecha !== b.fecha ? (a.fecha < b.fecha ? -1 : 1) : a.id - b.id);

  const pend = lotes.filter(l => !l.insp);
  const inspSaldo = lotes.filter(l => l.insp && l.rest > 0);
  const tVig = sI > 0 ? valor / sI : tLast;

  return {
    rows: rows, saldo: sI + sP, saldoI: sI, saldoP: sP, tVig: tVig,
    uB: uB, uR: uR, uD: uD, compr: compr, nC: nC, vend: vend, nV: nV,
    fact: fact, errores: errores, lotes: lotes, pend: pend, inspSaldo: inspSaldo
  };
}

/* Reparte un total entero entre varias partes fraccionarias por el metodo del
   resto mayor. EXISTE POR UN DEFECTO VISIBLE: el saldo inspeccionado es un
   entero, pero su mezcla por calidad sale fraccionaria (69,55 / 36,73 / 23,73).
   Redondeando cada parte por separado da 70 + 37 + 24 = 131 al lado de un saldo
   de 130, y quien mira la pantalla tiene razon en desconfiar. Asi las partes
   suman el total, siempre. */
function repartirEnteros(valores, total) {
  const v = (Array.isArray(valores) ? valores : []).map(x => Math.max(0, Number(x) || 0));
  const suma = v.reduce((a, b) => a + b, 0);
  const t = Math.round(Number(total) || 0);
  if (!(suma > 0) || t <= 0) return v.map(() => 0);
  const ideal = v.map(x => x * t / suma);
  const piso = ideal.map(x => Math.floor(x));
  let resto = t - piso.reduce((a, b) => a + b, 0);
  // El sobrante va a las partes con mayor fraccion pendiente; a igual fraccion,
  // a la primera, para que dos corridas iguales repartan igual.
  const orden = ideal.map((x, i) => ({ i: i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < orden.length && resto > 0; k++, resto--) piso[orden[k].i]++;
  return piso;
}

/* ── fechas ────────────────────────────────────────────────────────────── */

/* Mediodia UTC a proposito: con T00:00 un corrimiento de zona horaria puede
   devolver el dia anterior, y un vencimiento mal corrido mueve plata. */
function sumaDias(f, n) {
  const d = new Date(f + 'T12:00:00Z');
  if (isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + Math.round(Number(n) || 0));
  return d.toISOString().slice(0, 10);
}

function difDias(a, b) {
  const x = Date.parse(a + 'T12:00:00Z'), y = Date.parse(b + 'T12:00:00Z');
  if (isNaN(x) || isNaN(y)) return null;
  return Math.round((x - y) / 864e5);
}

/* ── pagos y cobros ────────────────────────────────────────────────────── */

/* Cada recepcion de lote genera una cuenta POR PAGAR al proveedor y cada
   venta una cuenta POR COBRAR al cliente, con el plazo de la hoja. El monto
   por pagar usa el precio de compra; el por cobrar, el total neto que ya
   calculo el motor a la tarifa vigente de esa venta.

   LOS MONTOS SE REDONDEAN AL PESO, documento por documento. Son dos razones y
   las dos importan: en Chile un documento tributario se emite en pesos enteros
   y el IVA se redondea en el documento, no al final; y si se guardan con
   decimales, la suma por cliente deja de cuadrar con el total de la pantalla
   por uno o dos pesos — basta para que alguien deje de creerle al tablero. */
function eventosPago(hoja) {
  if (!esHoja(hoja)) return [];
  const p = parametros(hoja.params);
  const r = calc(hoja.movs, p);
  const iva = 1 + p.pI / 100;
  const ev = [];
  r.rows.forEach(m => {
    const o = hoja.movs.find(x => x && x.id === m.id) || {};
    const base = {
      sid: hoja.id, cli: hoja.nombre, id: m.id, ref: m.ref || '', cant: m.cant,
      origen: m.fecha, pag: !!o.pag, fPag: o.fPag || '', iva: p.pI
    };
    if (m.k === 'rec' || m.k === 'ci') {
      ev.push(Object.assign({}, base, {
        tipo: 'pago', plazo: p.dPC, vence: sumaDias(m.fecha, p.dPC),
        unit: p.pC, neto: Math.round(m.cant * p.pC), total: Math.round(Math.round(m.cant * p.pC) * iva)
      }));
    } else if (m.k === 'venta') {
      ev.push(Object.assign({}, base, {
        tipo: 'cobro', plazo: p.dPV, vence: sumaDias(m.fecha, p.dPV),
        unit: m.cant ? m.totalNeto / m.cant : 0,
        neto: Math.round(m.totalNeto), total: Math.round(Math.round(m.totalNeto) * iva)
      }));
    }
  });
  return ev;
}

/* `hoy` entra por argumento: de eso dependen "vencido" y el saldo acumulado,
   y una funcion que lee el reloj no se puede probar ni reproducir. */
function flujo(hojas, corte, hoy) {
  const h = hoy || corte || '';
  const c = corte || h;
  const ev = (Array.isArray(hojas) ? hojas : []).filter(esHoja).reduce(
    (a, s) => a.concat(eventosPago(s)), []);

  // Por fecha de vencimiento; dentro del mismo dia los pagos antes que los
  // cobros, para que el acumulado muestre el peor momento de caja y no el mejor.
  ev.sort((a, b) => a.vence !== b.vence ? (a.vence < b.vence ? -1 : 1)
    : (a.tipo !== b.tipo ? (a.tipo === 'pago' ? -1 : 1) : (a.sid - b.sid || a.id - b.id)));

  const T = {
    pagos: 0, cobros: 0, pPend: 0, cPend: 0, pVenc: 0, cVenc: 0,
    pHecho: 0, cHecho: 0, pCorte: 0, cCorte: 0, pCorteV: 0, cCorteV: 0, nP: 0, nC: 0
  };
  let acum = 0;

  ev.forEach(e => {
    e.signo = e.tipo === 'cobro' ? 1 : -1;
    e.dias = difDias(e.vence, h);
    const pg = e.tipo === 'pago';
    if (pg) T.pagos += e.total; else T.cobros += e.total;

    if (e.pag) {
      // Lo ya pagado o cobrado no entra al acumulado: no es caja futura.
      if (pg) T.pHecho += e.total; else T.cHecho += e.total;
      e.acum = null;
    } else {
      acum += e.signo * e.total;
      e.acum = acum;
      if (pg) { T.pPend += e.total; T.nP++; if (e.dias < 0) T.pVenc += e.total; }
      else { T.cPend += e.total; T.nC++; if (e.dias < 0) T.cVenc += e.total; }
    }

    // Saldo a una fecha de corte: existia ese dia y seguia abierto ese dia.
    e.pendCorte = e.origen <= c && (!e.pag || !e.fPag || e.fPag > c);
    e.diasCorte = difDias(e.vence, c);
    if (e.pendCorte) {
      const v = e.vence < c;
      if (pg) { T.pCorte += e.total; if (v) T.pCorteV += e.total; }
      else { T.cCorte += e.total; if (v) T.cCorteV += e.total; }
    }
  });

  return Object.assign({ ev: ev }, T, {
    neto: T.cPend - T.pPend, netoCorte: T.cCorte - T.pCorte, corte: c
  });
}

/* ── resumen de todas las hojas ────────────────────────────────────────── */

function datosResumen(hojas) {
  return (Array.isArray(hojas) ? hojas : []).filter(esHoja).map(s => {
    const p = parametros(s.params);
    const r = calc(s.movs, p);
    return {
      s: s, r: r, p: p, iva: 1 + p.pI / 100, pv: p.pC + r.tVig,
      ult: r.rows.length ? r.rows[r.rows.length - 1].fEv : ''
    };
  });
}

function totalesResumen(D) {
  return (Array.isArray(D) ? D : []).reduce((a, d) => ({
    saldoI: a.saldoI + d.r.saldoI,
    saldoP: a.saldoP + d.r.saldoP,
    compr: a.compr + d.r.compr,
    comprV: a.comprV + d.r.compr * d.p.pC,
    vend: a.vend + d.r.vend,
    fact: a.fact + d.r.fact
  }), { saldoI: 0, saldoP: 0, compr: 0, comprV: 0, vend: 0, fact: 0 });
}

/* ── nombres de hoja ───────────────────────────────────────────────────── */

/* Dos hojas con el mismo nombre serian dos verdades para el mismo cliente. */
function nombreLibre(hojas, n, exceptoId) {
  const x = String(n || '').trim().toLowerCase();
  if (!x) return false;
  return !(Array.isArray(hojas) ? hojas : []).some(
    s => s && s.id !== exceptoId && String(s.nombre || '').trim().toLowerCase() === x);
}

/* ── el reporte de una hoja ────────────────────────────────────────────── */

/*  PARA QUE EXISTE
 *  El formato de reporteria lo fijo la calculadora original y hay que
 *  mantenerlo: tres tarjetas arriba (precio de la siguiente venta, saldo en
 *  stock, acumulado del periodo), la linea de parametros, el saldo de lotes
 *  recibidos y el detalle de transacciones. Esta funcion arma TODAS las cifras
 *  de ese reporte; la pagina solo las pinta. Asi se pueden comprobar contra el
 *  reporte original sin abrir un navegador.
 *
 *  POR QUE LAS CIFRAS NO SE CALCULAN EN LA PAGINA
 *  Son del orden de cuarenta numeros derivados unos de otros, y en papel no hay
 *  forma de notar que uno esta mal: el reporte se ve igual de prolijo con la
 *  cifra equivocada. Aca quedan en una funcion pura, comparada numero por
 *  numero contra el reporte que emitio la calculadora anterior.
 *
 *  DOS REGLAS DE PRESENTACION QUE NO SON OBVIAS
 *    - La mezcla por calidad se reparte con `repartirEnteros` sobre el saldo:
 *      el saldo es entero y su mezcla sale fraccionaria, y redondear cada parte
 *      por separado da una suma que no cuadra con el saldo de al lado.
 *    - Los porcentajes de cada lote salen de las UNIDADES que se muestran, no
 *      del porcentaje guardado. Asi lo que se lee en la fila siempre concuerda
 *      consigo mismo, incluso en un movimiento viejo que solo guardo el
 *      porcentaje y cuyas unidades se reconstruyen redondeando.             */

function porcentajes(partes, total) {
  const t = Number(total) || 0;
  return (partes || []).map(x => t ? (Number(x) || 0) * 100 / t : 0);
}

function reporteHoja(hoja) {
  if (!esHoja(hoja)) return null;
  const p = parametros(hoja.params);
  const r = calc(hoja.movs, p);
  const iva = 1 + p.pI / 100;

  /*  La mezcla del saldo, en enteros que suman el saldo. */
  const [uB, uR, uD] = repartirEnteros([r.uB, r.uR, r.uD], r.saldoI);
  const [pB, pR, pD] = porcentajes([uB, uR, uD], r.saldoI);

  const lote = m => {
    const ub = unidades(m, 'b'), ur = unidades(m, 'r'), ud = unidades(m, 'd');
    const [qb, qr, qd] = porcentajes([ub, ur, ud], m.cant);
    return { ref: m.ref || '', fecha: m.fecha, cant: Number(m.cant) || 0,
             insp: !!m.insp, fi: m.insp ? fechaInspeccion(m) : '',
             ub: ub, ur: ur, ud: ud, pb: qb, pr: qr, pd: qd,
             tLote: m.tLote, rest: Number(m.rest) || 0 };
  };

  const movs = r.rows.map((m, i) => {
    const esVenta = m.k === 'venta';
    /*  La mezcla por calidad solo se muestra donde SE CONOCE: al inspeccionar.
     *  En la fila de recepcion el lote todavia no se revisa, y ponerle la
     *  mezcla ahi diria que se supo al llegar. En la venta no corresponde:
     *  sale del saldo mezclado, no de un lote. */
    const sabeMezcla = m.k === 'insp' || m.k === 'ci';
    const ub = sabeMezcla ? unidades(m, 'b') : null;
    const ur = sabeMezcla ? unidades(m, 'r') : null;
    const ud = sabeMezcla ? unidades(m, 'd') : null;
    const q = sabeMezcla ? porcentajes([ub, ur, ud], m.cant) : [0, 0, 0];
    /*  El signo dice que le pasa al stock: entra con la recepcion, sale con la
     *  venta, y la inspeccion no mueve el total, solo lo cambia de lado. */
    const signo = (m.k === 'rec' || m.k === 'ci') ? 1 : (esVenta ? -1 : 0);
    return {
      n: i + 1, fecha: m.fEv, k: m.k, ref: m.ref || '',
      cant: Number(m.cant) || 0, signo: signo,
      ub: ub, ur: ur, ud: ud, pb: q[0], pr: q[1], pd: q[2],
      /*  La tarifa del lote solo existe cuando se inspecciona: antes de eso el
       *  lote no tiene mezcla conocida. */
      tLote: m.tLote == null ? null : m.tLote,
      sI: m.sI, sP: m.sP, tPond: m.tPond,
      precio: m.precio, precioIva: Math.round(m.precio * iva),
      totalNeto: esVenta ? m.totalNeto : null
    };
  });

  /*  La tarifa media de lo vendido se pondera por pallets, no es el promedio
   *  de las tarifas: dos ventas de 10 y de 1.000 no pesan igual. */
  let palletsVendidos = 0, tarifaVendida = 0;
  r.rows.forEach(m => { if (m.k === 'venta') { palletsVendidos += m.cant; tarifaVendida += m.cant * (m.tVenta || 0); } });

  return {
    nombre: hoja.nombre, params: p, iva: p.pI,
    desde: movs.length ? movs[0].fecha : '',
    hasta: movs.length ? movs[movs.length - 1].fecha : '',
    precio: { tarifa: r.tVig, compra: p.pC, neto: p.pC + r.tVig,
              conIva: Math.round((p.pC + r.tVig) * iva) },
    stock: { total: r.saldo, insp: r.saldoI, pend: r.saldoP,
             uB: uB, uR: uR, uD: uD, pB: pB, pR: pR, pD: pD,
             /*  Lo que vale el saldo si se vendiera hoy a la tarifa vigente.
              *  Sale del saldo y no de sumar los lotes: una venta descuenta
              *  FIFO y deja lotes a medio salir. */
             valor: Math.round(r.saldoI * (p.pC + r.tVig)) },
    periodo: { compr: r.compr, nC: r.nC,
               totalCompra: Math.round(r.compr * p.pC),
               totalCompraIva: Math.round(Math.round(r.compr * p.pC) * iva),
               vend: r.vend, nV: r.nV, fact: r.fact,
               factIva: Math.round(r.fact * iva),
               tarifaMedia: palletsVendidos ? tarifaVendida / palletsVendidos : 0 },
    lotes: r.lotes.map(lote),
    totLotes: {
      nInsp: r.lotes.filter(l => l.insp).length,
      saldoInsp: r.saldoI,
      nPend: r.pend.length,
      saldoPend: r.saldoP,
      total: r.saldo
    },
    movs: movs,
    totMovs: { entra: r.compr, sale: r.vend, sI: r.saldoI, sP: r.saldoP,
               tPond: r.tVig, precio: p.pC + r.tVig,
               precioIva: Math.round((p.pC + r.tVig) * iva), fact: r.fact },
    errores: r.errores
  };
}

/* ── importar un respaldo ──────────────────────────────────────────────── */

/*  PARA QUE EXISTE
 *  El modulo arranco en blanco y la calculadora anterior guardaba todo en el
 *  localStorage del navegador del area. El unico puente entre las dos es el
 *  respaldo JSON que esa calculadora exporta, y hasta ahora no habia como
 *  meterlo: "Respaldos" solo lista los que el propio servidor fue guardando.
 *
 *  POR QUE VALIDA MAS QUE EL SERVIDOR
 *  `api/pallet-verde-store` acepta cualquier hoja con id numerico, nombre de
 *  texto, params objeto y movs arreglo, y cuando el blob viene roto lo traduce
 *  a un libro vacio. Eso esta bien ahi: mas vale una pantalla vacia que una
 *  caida. Aca seria lo peor posible, porque importar PISA el libro: un archivo
 *  equivocado traducido a "libro vacio" borraria lo que habia. Entonces aca un
 *  archivo que no se entiende NO se importa, y se dice por que.
 *
 *  QUE SE REVISA Y POR QUE CADA COSA
 *    - `tipo` solo puede ser compra o venta. El motor trata como VENTA todo lo
 *      que no sea 'compra', asi que un tipo mal escrito no falla: resta del
 *      saldo en silencio.
 *    - la fecha tiene que ser aaaa-mm-dd. El motor ordena los eventos
 *      comparando las fechas como texto; con otro formato el orden se mezcla y
 *      una venta puede quedar antes de la compra que la abastece.
 *    - `cant` tiene que ser un numero mayor que cero. Un texto se propaga como
 *      NaN y deja la tarifa ponderada en blanco.
 *    - ids repetidos, de hoja o de movimiento. `eventosPago` busca el
 *      movimiento por id (`movs.find`) y con un id repetido toma el primero:
 *      los montos por pagar saldrian del movimiento equivocado.
 *    - `fi` anterior a la fecha de llegada. Se inspeccionaria un lote que
 *      todavia no llega y el saldo pasa por negativo.
 *  Devuelve el libro ya normalizado y el detalle, para poder mostrar que entra
 *  ANTES de pisar nada. */
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const esFecha = v => FECHA_ISO.test(String(v == null ? '' : v));

function revisarLibro(texto) {
  const r = { ok: false, libro: null, hojas: 0, movs: 0, problemas: [] };
  const falla = m => { r.problemas.push(m); return r; };

  let p = null;
  try { p = JSON.parse(String(texto == null ? '' : texto)); }
  catch (e) { return falla('El archivo no es un JSON valido.'); }

  if (!p || typeof p !== 'object' || Array.isArray(p)) return falla('El archivo no contiene un libro.');
  if (!Array.isArray(p.sheets)) return falla('El archivo no trae la lista de hojas ("sheets").');
  if (!p.sheets.length) return falla('El archivo no trae ninguna hoja.');

  const idsHoja = Object.create(null);
  const hojas = [];
  p.sheets.forEach((s, i) => {
    const donde = 'hoja ' + (i + 1);
    if (!s || typeof s !== 'object' || Array.isArray(s)) { r.problemas.push(donde + ': no es una hoja.'); return; }
    const id = Number(s.id);
    if (!isFinite(id)) { r.problemas.push(donde + ': el id no es un numero.'); return; }
    if (idsHoja[id]) { r.problemas.push(donde + ': el id ' + id + ' esta repetido.'); return; }
    idsHoja[id] = 1;
    const nombre = String(s.nombre == null ? '' : s.nombre).trim();
    if (!nombre) r.problemas.push(donde + ': no tiene nombre.');
    if (!s.params || typeof s.params !== 'object' || Array.isArray(s.params))
      r.problemas.push(donde + ' (' + (nombre || id) + '): no trae parametros.');
    if (!Array.isArray(s.movs)) { r.problemas.push(donde + ' (' + (nombre || id) + '): no trae movimientos.'); return; }

    const idsMov = Object.create(null);
    const movs = [];
    s.movs.forEach((m, j) => {
      const q = (nombre || id) + ', movimiento ' + (j + 1);
      if (!m || typeof m !== 'object' || Array.isArray(m)) { r.problemas.push(q + ': no es un movimiento.'); return; }
      const mid = Number(m.id);
      if (!isFinite(mid)) { r.problemas.push(q + ': el id no es un numero.'); return; }
      if (idsMov[mid]) { r.problemas.push(q + ': el id ' + mid + ' esta repetido en la hoja.'); return; }
      idsMov[mid] = 1;
      if (m.tipo !== 'compra' && m.tipo !== 'venta') {
        r.problemas.push(q + ': el tipo "' + String(m.tipo) + '" no es compra ni venta.'); return;
      }
      if (!esFecha(m.fecha)) { r.problemas.push(q + ': la fecha "' + String(m.fecha) + '" no es aaaa-mm-dd.'); return; }
      const cant = Number(m.cant);
      if (!isFinite(cant) || cant <= 0) { r.problemas.push(q + ': la cantidad "' + String(m.cant) + '" no es un numero mayor que cero.'); return; }
      if (m.fi !== null && m.fi !== undefined && m.fi !== '') {
        if (!esFecha(m.fi)) { r.problemas.push(q + ': la fecha de inspeccion "' + String(m.fi) + '" no es aaaa-mm-dd.'); return; }
        if (String(m.fi) < String(m.fecha)) { r.problemas.push(q + ': se inspecciona el ' + m.fi + ', antes de llegar el ' + m.fecha + '.'); return; }
      }
      /*  Se guarda la mezcla en las DOS formas. El respaldo puede traer solo
       *  una, y dejarlo a medias arrastra el problema a todo lo que se calcule
       *  despues con ese movimiento. */
      const z = mezcla(Object.assign({}, m, { cant: cant }));
      const ent = k => { const v = m['u' + k]; return (v === null || v === undefined || isNaN(Number(v)))
                         ? Math.round(cant * z[k] / 100) : Number(v); };
      movs.push(Object.assign({}, m, { id: mid, cant: cant,
        b: z.b, r: z.r, d: z.d, ub: ent('b'), ur: ent('r'), ud: ent('d') }));
    });

    hojas.push({ id: id, nombre: nombre,
                 params: parametros(s.params),
                 movs: movs,
                 seq: Math.max(Number(s.seq) || 1, 1 + movs.reduce((a, m) => Math.max(a, m.id), 0)) });
    r.movs += movs.length;
  });

  if (r.problemas.length) return r;
  if (!hojas.length) return falla('No quedo ninguna hoja utilizable.');

  r.hojas = hojas.length;
  /*  `active` tiene que apuntar a una hoja que exista, o la pantalla abre sin
   *  hoja seleccionada. `seqH` es el proximo id: si viene mas bajo que los ids
   *  que ya hay, la proxima hoja que se cree pisaria a una de estas. */
  const act = hojas.some(h => h.id === p.active) ? p.active : hojas[0].id;
  r.libro = { sheets: hojas, active: act,
              seqH: Math.max(Number(p.seqH) || 1, 1 + hojas.reduce((a, h) => Math.max(a, h.id), 0)) };
  r.ok = true;
  return r;
}

const NUCLEO = {
  DEF: DEF, parametros: parametros, esHoja: esHoja, hojaNueva: hojaNueva,
  tarifaLote: tarifaLote, unidades: unidades, esInspeccionado: esInspeccionado,
  fechaInspeccion: fechaInspeccion, mezcla: mezcla, calc: calc, repartirEnteros: repartirEnteros,
  sumaDias: sumaDias, difDias: difDias,
  eventosPago: eventosPago, flujo: flujo, datosResumen: datosResumen,
  totalesResumen: totalesResumen, nombreLibre: nombreLibre,
  revisarLibro: revisarLibro, esFecha: esFecha,
  reporteHoja: reporteHoja, porcentajes: porcentajes
};

// Sirve al navegador y a node con el mismo archivo: la pagina lo carga con
// <script src> y la suite con require, sin duplicar el motor en dos lados.
if (typeof module !== 'undefined' && module.exports) module.exports = NUCLEO;
if (typeof window !== 'undefined') window.PalletVerde = NUCLEO;

})();
