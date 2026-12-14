#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  backfill/sonda-detalle-diario.js
 *
 *  SOLO LEE. No escribe en SAP ni en el storage. No consulta Redlink en vivo:
 *  lee el cold store que ya tenemos.
 *
 *  PARA QUE EXISTE
 *  La cartola armada desde SAP tiene grano SEMANAL: la orden de venta declara
 *  un periodo (U_HX_PeriodoDesde / U_HX_PeriodoHasta) y cobra la semana
 *  completa. El dia NO esta en el documento. Para mostrar el detalle diario
 *  tiene que salir de los MOVIMIENTOS, que son otra fuente.
 *
 *  Antes de construir eso hay una pregunta que se puede medir: la cantidad que
 *  SAP factura en una semana, es la misma que los movimientos registran en esa
 *  semana. Si lo es, el dia es un dato MEDIDO y basta repartir el monto con el
 *  precio unitario de la propia OV, con lo que la semana sigue sumando
 *  exactamente lo facturado. Si no lo es, repartir el monto seria inventar el
 *  dia, y eso no se hace.
 *
 *  LO QUE NO SE SUPONE, Y POR QUE
 *  Tres cosas que serian faciles de dar por sabidas se MIDEN:
 *    1. QUE CONCEPTO de movimiento corresponde a cada ItemCode de la cartola.
 *    2. QUE LADO del movimiento es el cliente (origen o destino).
 *    3. QUE CANTIDAD factura SAP (solicitada / despachada / confirmada /
 *       pendiente) y con QUE FECHA se corta el periodo (requerida / despacho /
 *       confirmacion).
 *  La fase A descubre 1 y 2 mirando el dato; la fase B prueba las doce
 *  combinaciones de 3 e informa cual cuadra. Suponer en vez de deducir fue
 *  exactamente el error del separador decimal del TC, que estuvo en produccion
 *  con la UF cien veces chica.
 *
 *  UN CRUCE QUE NO ENCUENTRA NADA NO ES UN CRUCE QUE NO CUADRA
 *  Se separan cosas que es facil mezclar en un solo porcentaje y que llevan a
 *  conclusiones opuestas: (a) el concepto no tiene movimiento por definicion
 *  -ARRIENDO DIAS PALLET se devenga toda la semana, no es un evento de un dia-,
 *  (b) el cliente no empato con ningun nombre del cold store, (c) empato y las
 *  cantidades difieren. Solo (c) habla de la calidad del dato.
 *
 *  VARIABLES DE ENTORNO (ninguna credencial va escrita en el codigo)
 *      OS_STORAGE_CONN           obligatoria
 *      OS_CARTOLA_CONTAINER      opcional, por defecto redtec-os-cartola
 *      OS_CARTOLA_SAP_PREFIJO    opcional, por defecto cartola-sap/
 *      OS_OPS_HIST_CONTAINER     opcional, por defecto redtec-os-operaciones
 *
 *  USO
 *      node backfill/sonda-detalle-diario.js --mes=2026-11
 *      node backfill/sonda-detalle-diario.js --desde=2026-09 --hasta=2026-11
 *      node backfill/sonda-detalle-diario.js --mes=2026-11 --margen=60
 *      node backfill/sonda-detalle-diario.js --mes=2026-11 --detalle=20
 * ------------------------------------------------------------------------- */

'use strict';

/*  Se reutilizan los criterios que ya viven en el ops path en vez de volver a
 *  escribirlos: dos reglas distintas para el mismo cliente o el mismo concepto
 *  es como se termina atribuyendole pallets a otro.
 *    - movimientos.conceptoDe : el concepto sale del texto libre `operacion`,
 *      con prioridad declarada (ojo: 'Retiro - Reparacion' NO es retiro).
 *    - hist.partirNombre      : la llave de cliente ignora acentos, puntos y
 *      la forma societaria. */
const mov  = require('../api/shared/movimientos.js');
const hist = require('../api/shared/hist-clientes.js');

const CONT_CAR = process.env.OS_CARTOLA_CONTAINER || 'redtec-os-cartola';
const CONT_OPS = process.env.OS_OPS_HIST_CONTAINER || 'redtec-os-operaciones';
const PREF_OPS = 'operaciones/';

function prefijoCartola() {
  const v = String(process.env.OS_CARTOLA_SAP_PREFIJO || 'cartola-sap/');
  return v.endsWith('/') ? v : v + '/';
}

/*  Los unicos ItemCodes que NO se miden contra movimientos, y el motivo. No es
 *  una falla del cruce: es una diferencia de negocio, y se informa aparte para
 *  que nadie lea "no cuadra" donde dice "esto no se mide asi". */
const SIN_MOVIMIENTO = {
  'SERV-DIAS-PALLET': 'arriendo devengado en la semana, no es evento de un dia',
  'SERV-COMP-LOGI':   'compensacion logistica, no tiene movimiento asociado'
};

const CANTIDADES = ['cantidadSolicitada', 'cantidadDespachada', 'cantidadConfirmada', 'cantidadPendiente'];
const FECHAS     = ['fechaRequerida', 'fechaDespacho', 'fechaConfirmacion'];
const LADOS      = ['clienteOrigenStr', 'clienteDestinoStr'];

/* ----------------------------------------------------------------- utiles -- */

function mil(n) { return Math.round(Number(n) || 0).toLocaleString('es-CL'); }
function plata(v) { return '$' + mil(v); }
function plural(n, uno, varios) { return Math.abs(Number(n)) === 1 ? uno : varios; }
function pct(a, b) { return b ? (a / b * 100).toFixed(1) + '%' : '-'; }

function fecha10(v) {
  if (!v) return '';
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function entero(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function mesesEntre(desde, hasta) {
  const out = [];
  let [a, m] = desde.split('-').map(Number);
  const [fa, fm] = hasta.split('-').map(Number);
  let tope = 0;
  while ((a < fa || (a === fa && m <= fm)) && tope++ < 600) {
    out.push(a + '-' + String(m).padStart(2, '0'));
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

function sumarDias(fecha, n) {
  const d = new Date(fecha + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function rangoDias(desde, hasta) {
  const out = [];
  let d = desde, tope = 0;
  while (d <= hasta && tope++ < 4000) { out.push(d); d = sumarDias(d, 1); }
  return out;
}

/*  UN DIA SIN BLOB DESPUES DEL ULTIMO CON DATO NO ES UN HUECO.
 *  El cold se archiva por fechaRequerida, que puede estar EN EL FUTURO (una
 *  operacion se pide para dentro de una semana), asi que el borde del dato no
 *  se decide con el reloj sino con el dato: el ultimo dia que SI tiene blob.
 *  Antes de esto la sonda avisaba "23 dias habiles sin blob" nombrando dias de
 *  fin de diciembre que todavia no han llegado — una alarma que no era nada y
 *  que tapaba la que si importa: un hueco EN MEDIO de la serie, que deja una
 *  semana corta sin decirlo. */
function huecosReales(dias, faltantes) {
  const sin = Object.create(null);
  for (const f of faltantes) sin[f] = 1;
  let ultimo = '';
  for (const d of dias) if (!sin[d]) ultimo = d;
  const huecos = faltantes.filter(f => f < ultimo);
  const habiles = huecos.filter(f => {
    const w = new Date(f + 'T00:00:00Z').getUTCDay();
    return w !== 0 && w !== 6;
  });
  return { ultimo, huecos, habiles, porDelante: faltantes.length - huecos.length };
}

/*  "no existe" se reconoce POR CODIGO y no por el texto del mensaje. El SDK de
 *  Azure manda el motivo en prosa y cambia la redaccion entre versiones. Asi
 *  esta escrito hoy en cache-dia / cold-operaciones / cache-ops, y ahi ademas
 *  se traga AuthenticationFailed como si fuera un dia vacio: unas credenciales
 *  malas se ven igual que un dia sin movimiento. */
function esNoExiste(e) {
  if (!e) return false;
  const cod = e.statusCode || (e.response && e.response.status);
  if (cod === 404) return true;
  const nom = e.code || (e.details && e.details.errorCode);
  return nom === 'BlobNotFound' || nom === 'ContainerNotFound';
}

/* ------------------------------------------------- lectura (solo lectura) -- */

async function texto(stream) {
  const trozos = [];
  for await (const t of stream) trozos.push(t);
  return Buffer.concat(trozos).toString('utf8');
}

async function leerJson(cont, clave) {
  try {
    const dl = await cont.getBlobClient(clave).download();
    return JSON.parse(await texto(dl.readableStreamBody));
  } catch (e) {
    if (esNoExiste(e)) return null;
    throw e;
  }
}

/* ------------------------------------------------------------ el cruce ---- */

function llaveNombre(nombre) {
  return hist.partirNombre(nombre).base;
}

/*  Un documento se archiva en varios blobs de dia; contarlo dos veces
 *  convertiria un cruce sano en uno que "no cuadra". Se deduplica por
 *  nroPedido, el mismo criterio de todo el ops path. Una fila sin folio no se
 *  puede deduplicar y se deja pasar: perderla seria peor que repetirla, y se
 *  informa cuantas son. */
function dedupPorPedido(ops) {
  const visto = Object.create(null);
  const out = [];
  let sinFolio = 0;
  for (const f of ops) {
    const id = String(f.nroPedido == null ? '' : f.nroPedido);
    if (!id) { sinFolio++; out.push(f); continue; }
    if (visto[id]) continue;
    visto[id] = 1;
    out.push(f);
  }
  return { filas: out, sinFolio };
}

/*  Indice por llave de cliente, con las DOS puntas: una misma fila entra por
 *  su cliente de origen y por el de destino. Cual de las dos es "el cliente"
 *  depende del concepto, y eso es justamente lo que descubre la fase A. */
function indexar(filas) {
  const idx = Object.create(null);
  for (const f of filas) {
    for (const lado of LADOS) {
      const base = llaveNombre(f[lado]);
      if (!base) continue;
      const k = base + '|' + lado;
      (idx[k] || (idx[k] = [])).push(f);
    }
  }
  return idx;
}

function enPeriodo(f, desde, hasta, campoFecha) {
  if (campoFecha) {
    const d = fecha10(f[campoFecha]);
    return !!d && d >= desde && d <= hasta;
  }
  // Sin campo: vale cualquiera de las tres fechas. Se usa solo para DESCUBRIR,
  // donde conviene no perder filas; el cuadre fino siempre nombra la fecha.
  return FECHAS.some(c => {
    const d = fecha10(f[c]);
    return !!d && d >= desde && d <= hasta;
  });
}

/*  FASE A - descubrir, por ItemCode, que concepto de movimiento y que lado del
 *  cliente le corresponden.
 *
 *  LA SENIAL ES LA CANTIDAD FACTURADA, NO EL VOLUMEN.
 *  La primera version elegia el concepto que mas pallets movia, y estaba mal:
 *  todos los ItemCode de un mismo cliente y semana ven EXACTAMENTE el mismo
 *  monton de movimientos, asi que el mas grande ganaba siempre y SERV-EMISIONES
 *  terminaba mapeado a transferencias. Lo que de verdad ata un ItemCode a un
 *  concepto es cual de las combinaciones REPRODUCE la cantidad que la OV cobro.
 *  Asi que se busca sobre (concepto, lado, cantidad, fecha) y gana la que mas
 *  veces da el numero exacto; los empates los rompe el error relativo medio. */
function puntuar(filasItem, idx, concepto, lado, campoCant, campoFecha) {
  let exactas = 0, errorRel = 0, conDato = 0;
  for (const f of filasItem) {
    const base = llaveNombre(f.cardName);
    const cand = idx[base + '|' + lado];
    if (!cand) continue;
    const desde = fecha10(f.periodoDesde), hasta = fecha10(f.periodoHasta);
    if (!desde || !hasta) continue;
    let suma = 0, docs = 0;
    for (const g of cand) {
      if (mov.conceptoDe(g.operacion) !== concepto) continue;
      if (!enPeriodo(g, desde, hasta, campoFecha)) continue;
      suma += entero(g[campoCant]);
      docs++;
    }
    if (!docs) continue;
    conDato++;
    const q = entero(f.cantidad);
    if (suma === q) exactas++;
    errorRel += q ? Math.abs(suma - q) / Math.abs(q) : (suma ? 1 : 0);
  }
  return { exactas, conDato, error: conDato ? errorRel / conDato : Infinity };
}

/*  Los (concepto, lado) que de verdad aparecen para esos clientes y semanas.
 *  Buscar sobre los seis conceptos por si acaso seria barrer el vacio. */
function candidatos(filasItem, idx) {
  const set = Object.create(null);
  for (const f of filasItem) {
    const base = llaveNombre(f.cardName);
    const desde = fecha10(f.periodoDesde), hasta = fecha10(f.periodoHasta);
    if (!base || !desde || !hasta) continue;
    for (const lado of LADOS) {
      for (const g of (idx[base + '|' + lado] || [])) {
        if (!enPeriodo(g, desde, hasta, null)) continue;
        const c = mov.conceptoDe(g.operacion);
        if (c) set[c + '|' + lado] = 1;
      }
    }
  }
  return Object.keys(set);
}

function descubrir(filasCartola, idx) {
  const porItem = Object.create(null);
  for (const f of filasCartola) {
    const item = String(f.itemCode || '');
    if (SIN_MOVIMIENTO[item]) continue;
    (porItem[item] || (porItem[item] = [])).push(f);
  }

  const mapa = Object.create(null);
  for (const [item, filasItem] of Object.entries(porItem)) {
    let mejor = null;
    const podio = [];
    for (const k of candidatos(filasItem, idx)) {
      const [concepto, lado] = k.split('|');
      for (const campoCant of CANTIDADES) {
        for (const campoFecha of FECHAS) {
          const p = puntuar(filasItem, idx, concepto, lado, campoCant, campoFecha);
          if (!p.conDato) continue;
          const cand = { concepto, lado, campoCant, campoFecha, exactas: p.exactas,
                         conDato: p.conDato, error: p.error };
          podio.push(cand);
          if (!mejor || cand.exactas > mejor.exactas ||
              (cand.exactas === mejor.exactas && cand.error < mejor.error)) mejor = cand;
        }
      }
    }
    if (!mejor) { mapa[item] = null; continue; }
    podio.sort((a, b) => b.exactas - a.exactas || a.error - b.error);
    mejor.filas = filasItem.length;
    // Una alternativa por (concepto, lado): las variantes de cantidad y fecha
    // del mismo par son la misma noticia repetida.
    const vistoPar = Object.create(null);
    vistoPar[mejor.concepto + '|' + mejor.lado] = 1;
    mejor.alternativas = podio.filter(function (c) {
      const k = c.concepto + '|' + c.lado;
      if (vistoPar[k]) return false;
      vistoPar[k] = 1;
      return true;
    }).slice(0, 2);
    mapa[item] = mejor;
  }
  return { mapa, porItem };
}

/*  FASE B - con el mapa descubierto, cuanto cuadra cada combinacion de
 *  (cantidad, fecha). */
function clasificar(fila, idx, mapa, campoCant, campoFecha, tolerancia) {
  const item = String(fila.itemCode || '');
  if (SIN_MOVIMIENTO[item]) return { clase: 'sin-movimiento' };

  const m = mapa[item];
  if (!m) return { clase: 'sin-concepto' };

  const base = llaveNombre(fila.cardName);
  const candidatas = idx[base + '|' + m.lado];
  if (!candidatas || !candidatas.length) return { clase: 'sin-cliente' };

  const desde = fecha10(fila.periodoDesde), hasta = fecha10(fila.periodoHasta);
  let suma = 0, docs = 0;
  for (const g of candidatas) {
    if (mov.conceptoDe(g.operacion) !== m.concepto) continue;
    if (!enPeriodo(g, desde, hasta, campoFecha)) continue;
    suma += entero(g[campoCant]);
    docs++;
  }
  if (!docs) return { clase: 'sin-fecha' };

  const q = entero(fila.cantidad);
  const dif = suma - q;
  const rel = q === 0 ? (suma === 0 ? 0 : 1) : Math.abs(dif) / Math.abs(q);
  if (dif === 0) return { clase: 'cuadra', suma, dif: 0, docs };
  if (rel <= tolerancia) return { clase: 'cerca', suma, dif, docs };
  return { clase: 'difiere', suma, dif, docs };
}

const CLASES = ['cuadra', 'cerca', 'difiere', 'sin-cliente', 'sin-fecha', 'sin-movimiento', 'sin-concepto'];

/*  FASE C - el resumen que de verdad decide.
 *  La matriz global de la fase B obliga a UNA sola combinacion para todos los
 *  conceptos, y eso esconde la respuesta: cada concepto se factura distinto
 *  (devoluciones por despachada, emisiones por confirmada) y el promedio de
 *  los dos no describe a ninguno. Aca cada ItemCode se mide con la combinacion
 *  que la fase A le descubrio, y se informa la PLATA, que es lo que se podria
 *  mostrar con dia medido. */
function porConcepto(filasCartola, idx, mapa, tolerancia) {
  const porItem = Object.create(null);
  for (const f of filasCartola) {
    const item = String(f.itemCode || '');
    (porItem[item] || (porItem[item] = [])).push(f);
  }
  const out = [];
  for (const [item, filas] of Object.entries(porItem)) {
    const m = mapa[item];
    const cuenta = {}, dinero = {};
    CLASES.forEach(c => { cuenta[c] = 0; dinero[c] = 0; });
    for (const f of filas) {
      const r = clasificar(f, idx, mapa,
                           m ? m.campoCant : CANTIDADES[0],
                           m ? m.campoFecha : FECHAS[0], tolerancia);
      cuenta[r.clase]++;
      dinero[r.clase] += entero(f.netoCLP);
    }
    const medibles = cuenta.cuadra + cuenta.cerca + cuenta.difiere;
    out.push({ item, mapa: m || null, filas: filas.length, cuenta, dinero, medibles,
               tasa: medibles ? cuenta.cuadra / medibles : 0,
               total: filas.reduce((a, f) => a + entero(f.netoCLP), 0),
               medido: dinero.cuadra + dinero.cerca });
  }
  out.sort((a, b) => b.total - a.total);
  return out;
}

function evaluar(filasCartola, idx, mapa, tolerancia) {
  const out = [];
  for (const campoCant of CANTIDADES) {
    for (const campoFecha of FECHAS) {
      const cuenta = {}, dinero = {};
      CLASES.forEach(c => { cuenta[c] = 0; dinero[c] = 0; });
      for (const f of filasCartola) {
        const r = clasificar(f, idx, mapa, campoCant, campoFecha, tolerancia);
        cuenta[r.clase]++;
        dinero[r.clase] += entero(f.netoCLP);
      }
      const medibles = cuenta.cuadra + cuenta.cerca + cuenta.difiere;
      out.push({ campoCant, campoFecha, cuenta, dinero, medibles,
                 tasa: medibles ? cuenta.cuadra / medibles : 0 });
    }
  }
  out.sort((a, b) => b.tasa - a.tasa || b.cuenta.cuadra - a.cuenta.cuadra);
  return out;
}

/* ------------------------------------------------------------- impresion -- */

function imprimirMapa(desc) {
  console.log('');
  console.log('FASE A  ·  QUE MOVIMIENTO ES CADA CONCEPTO DE LA CARTOLA');
  console.log('  (se elige la combinacion que REPRODUCE la cantidad facturada,');
  console.log('   no la que mueve mas pallets)');
  console.log('');
  const items = Object.keys(desc.mapa).sort();
  if (!items.length) { console.log('  Ninguno: no hubo filas medibles.'); return; }
  for (const item of items) {
    const m = desc.mapa[item];
    if (!m) { console.log('  ' + item.padEnd(22) + 'sin ningun movimiento asociado'); continue; }
    const lado = m.lado.replace('cliente', '').replace('Str', '').toLowerCase();
    console.log('  ' + item.padEnd(22) +
      (m.concepto + ' / ' + lado).padEnd(26) +
      (m.campoCant.replace('cantidad', '') + ' x ' + m.campoFecha.replace('fecha', '')).padEnd(26) +
      m.exactas + ' de ' + m.conDato + ' exactas');
    for (const a of m.alternativas)
      console.log('      le sigue: ' + a.concepto + ' / ' +
        a.lado.replace('cliente', '').replace('Str', '').toLowerCase() +
        '  (' + a.exactas + ' de ' + a.conDato + ')');
  }
  for (const [item, motivo] of Object.entries(SIN_MOVIMIENTO))
    console.log('  ' + item.padEnd(22) + 'no se mide: ' + motivo);
}

function imprimirMatriz(res) {
  console.log('');
  console.log('FASE B  ·  QUE CANTIDAD Y QUE FECHA RECONSTRUYEN LA SEMANA FACTURADA');
  console.log('  (ordenado por tasa de cuadre; solo cuentan las filas medibles)');
  console.log('');
  console.log('  cantidad        fecha            cuadra    cerca  difiere     tasa');
  console.log('  ' + '-'.repeat(64));
  for (const r of res) {
    console.log('  ' +
      r.campoCant.replace('cantidad', '').padEnd(16) +
      r.campoFecha.replace('fecha', '').padEnd(17) +
      String(r.cuenta.cuadra).padStart(6) +
      String(r.cuenta.cerca).padStart(9) +
      String(r.cuenta.difiere).padStart(9) +
      (r.medibles ? (r.tasa * 100).toFixed(1) + '%' : '-').padStart(9));
  }
}

function imprimirMejor(mejor, filasCartola) {
  const c = mejor.cuenta, d = mejor.dinero;
  console.log('');
  console.log('LA MEJOR COMBINACION: ' + mejor.campoCant + ' cortada por ' + mejor.campoFecha);
  console.log('');
  const fila = (rot, cl) => console.log('  ' + rot.padEnd(34) + String(c[cl]).padStart(5) + '   ' + plata(d[cl]));
  fila('cuadra exacto', 'cuadra');
  fila('cerca (dentro de la tolerancia)', 'cerca');
  fila('difiere', 'difiere');
  console.log('  ' + '-'.repeat(56));
  fila('sin movimiento (por definicion)', 'sin-movimiento');
  fila('cliente sin empate', 'sin-cliente');
  fila('sin fecha dentro del periodo', 'sin-fecha');
  fila('concepto sin movimiento asociado', 'sin-concepto');

  const total = filasCartola.reduce((s, f) => s + entero(f.netoCLP), 0);
  const ok = d.cuadra + d.cerca;
  console.log('');
  console.log('  De ' + plata(total) + ' de cartola, con dia MEDIDO se podria mostrar ' +
              plata(ok) + ' (' + pct(ok, total) + ').');
}

function imprimirPorConcepto(res, filasCartola) {
  console.log('');
  console.log('FASE C  ·  CADA CONCEPTO CON SU PROPIA COMBINACION');
  console.log('  (la matriz de arriba obliga una sola regla para todos; esta no)');
  console.log('');
  console.log('  concepto              regla                                 cuadra   plata con dia medido');
  console.log('  ' + '-'.repeat(95));
  let medido = 0, total = 0;
  for (const r of res) {
    total += r.total;
    medido += r.medido;
    const regla = r.mapa
      ? (r.mapa.concepto + ' ' + r.mapa.campoCant.replace('cantidad', '') + '/' +
         r.mapa.campoFecha.replace('fecha', ''))
      : 'no se mide';
    console.log('  ' + r.item.padEnd(22) + regla.padEnd(38) +
      (r.medibles ? (r.cuenta.cuadra + '/' + r.medibles) : '-').padStart(9) +
      plata(r.medido).padStart(20) + ' de ' + plata(r.total));
  }
  console.log('  ' + '-'.repeat(95));
  console.log('  ' + 'TOTAL'.padEnd(60) + plata(medido).padStart(20) + ' de ' + plata(total) +
              '   (' + pct(medido, total) + ')');
}

function imprimirClientes(filasCartola, idx, mapa) {
  const vistos = Object.create(null);
  const huerfanos = [];
  let empatan = 0, no = 0;
  for (const f of filasCartola) {
    const item = String(f.itemCode || '');
    if (SIN_MOVIMIENTO[item] || !mapa[item]) continue;
    const base = llaveNombre(f.cardName);
    if (!base || vistos[base]) continue;
    vistos[base] = 1;
    const hay = LADOS.some(l => (idx[base + '|' + l] || []).length);
    if (hay) empatan++; else { no++; huerfanos.push(f.cardName); }
  }
  console.log('');
  console.log('EL PUENTE DE NOMBRES SAP <-> REDLINK');
  console.log('  ' + empatan + ' de ' + (empatan + no) + ' clientes de la cartola empataron con un nombre del cold store.');
  if (huerfanos.length) {
    console.log('  Sin empate (' + huerfanos.length + '), que es lo primero a revisar a mano:');
    huerfanos.slice(0, 15).forEach(n => console.log('    - ' + n));
    if (huerfanos.length > 15) console.log('    ... y ' + (huerfanos.length - 15) + ' mas');
  }
}

function imprimirLejanas(filasCartola, idx, mapa, mejor, cuantos) {
  const malos = [];
  for (const f of filasCartola) {
    const r = clasificar(f, idx, mapa, mejor.campoCant, mejor.campoFecha, 0);
    if (r.clase === 'difiere' || r.clase === 'cerca')
      malos.push({ f, r, rel: Math.abs(r.dif) / (Math.abs(entero(f.cantidad)) || 1) });
  }
  if (!malos.length) return;
  malos.sort((a, b) => b.rel - a.rel);
  console.log('');
  console.log('LAS QUE MAS SE ALEJAN (' + Math.min(cuantos, malos.length) + ' de ' + malos.length + ')');
  console.log('');
  for (const m of malos.slice(0, cuantos)) {
    console.log('  ' + m.f.periodoDesde + '..' + m.f.periodoHasta + '  ' +
      String(m.f.itemCode).padEnd(21) + String(m.f.cardName || '').slice(0, 26).padEnd(27) +
      'OV ' + String(mil(m.f.cantidad)).padStart(8) +
      '   mov ' + String(mil(m.r.suma)).padStart(8) +
      '   dif ' + String(mil(m.r.dif)).padStart(8) +
      '   ' + m.r.docs + plural(m.r.docs, ' doc', ' docs'));
  }
}

/* ----------------------------------------------------------------- main --- */

function args(argv) {
  const o = {};
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) o[m[1]] = m[2] === undefined ? true : m[2];
  }
  return o;
}

async function main(argv) {
  const o = args(argv || process.argv.slice(2));

  if (!process.env.OS_STORAGE_CONN) {
    console.error('Falta OS_STORAGE_CONN en el entorno.');
    return 1;
  }
  const desde = String(o.desde || o.mes || '');
  const hasta = String(o.hasta || o.mes || desde);
  if (!/^\d{4}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}$/.test(hasta)) {
    console.error('Falta --mes=YYYY-MM (o --desde=YYYY-MM --hasta=YYYY-MM).');
    return 1;
  }
  const margen     = Number(o.margen || 45);
  const tolerancia = Number(o.tolerancia || 0.01);
  const cuantos    = Number(o.detalle || 12);

  const { BlobServiceClient } = require('@azure/storage-blob');
  const svc = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN);
  const contCar = svc.getContainerClient(CONT_CAR);
  const contOps = svc.getContainerClient(CONT_OPS);

  // 1) La cartola armada desde SAP.
  const filasCartola = [];
  const sinBlob = [];
  for (const m of mesesEntre(desde, hasta)) {
    const j = await leerJson(contCar, prefijoCartola() + m + '.json');
    if (!j) { sinBlob.push(m); continue; }
    const arr = Array.isArray(j) ? j : (Array.isArray(j.filas) ? j.filas : []);
    for (const f of arr) if (!f.anulado) filasCartola.push(f);
  }
  if (sinBlob.length) console.log('OJO: sin blob de cartola para ' + sinBlob.join(', ') + '.');
  if (!filasCartola.length) {
    console.error('No se leyo ninguna fila de cartola en ' + desde + '..' + hasta + '.');
    return 1;
  }

  // 2) Los movimientos que cubren esos periodos, con margen a los dos lados: un
  //    documento se archiva por fechaRequerida, asi que si el corte se prueba
  //    por fechaConfirmacion la fila vive en el blob de otro dia.
  let minD = null, maxD = null;
  for (const f of filasCartola) {
    const d = fecha10(f.periodoDesde), h = fecha10(f.periodoHasta);
    if (d && (!minD || d < minD)) minD = d;
    if (h && (!maxD || h > maxD)) maxD = h;
  }
  if (!minD || !maxD) { console.error('Las filas de cartola no traen periodo.'); return 1; }

  const dias = rangoDias(sumarDias(minD, -margen), sumarDias(maxD, margen));
  const ops = [], faltantes = [];
  const LOTE = 24;
  for (let i = 0; i < dias.length; i += LOTE) {
    const grupo = dias.slice(i, i + LOTE);
    const res = await Promise.all(grupo.map(f =>
      leerJson(contOps, PREF_OPS + f + '.json').then(j => ({ f, j }))));
    for (const { f, j } of res) {
      const arr = j && Array.isArray(j.operaciones) ? j.operaciones : null;
      if (arr) ops.push(...arr); else faltantes.push(f);
    }
  }

  const { filas: unicas, sinFolio } = dedupPorPedido(ops);
  const idx = indexar(unicas);

  const totalCartola = filasCartola.reduce((s, f) => s + entero(f.netoCLP), 0);
  console.log('');
  console.log('SONDA DE DETALLE DIARIO  ·  ' + desde + '..' + hasta + '   (SOLO LEE)');
  console.log('  cartola: ' + mil(filasCartola.length) + plural(filasCartola.length, ' fila', ' filas') +
              ' de semana/cliente/concepto, ' + plata(totalCartola));
  console.log('  movimientos: ' + mil(ops.length) + ' leidas, ' + mil(unicas.length) +
              ' unicas por nroPedido, de ' + (dias.length - faltantes.length) + ' de ' + dias.length +
              ' dias con blob (margen ' + margen + plural(margen, ' dia', ' dias') + ')');
  if (sinFolio)
    console.log('  OJO: ' + mil(sinFolio) + plural(sinFolio, ' fila', ' filas') +
                ' sin nroPedido: no se pueden deduplicar y pueden estar repetidas.');
  // Un dia sin blob NO es un dia sin movimiento.
  if (faltantes.length) {
    const h = huecosReales(dias, faltantes);
    console.log('  dias sin blob: ' + faltantes.length + ', de los cuales ' + h.porDelante +
                ' van por delante del ultimo dia con dato (' + h.ultimo + ') y no son huecos');
    if (h.habiles.length)
      console.log('  OJO: ' + h.habiles.length + plural(h.habiles.length, ' dia habil', ' dias habiles') +
                  ' sin blob DENTRO de la serie: ' + h.habiles.slice(0, 8).join(' ') +
                  (h.habiles.length > 8 ? ' ...' : '') +
                  '.  Un hueco de la ingesta deja la semana corta sin avisar.');
    else
      console.log('  Sin huecos habiles dentro de la serie.');
  }

  const desc = descubrir(filasCartola, idx);
  imprimirMapa(desc);

  const res = evaluar(filasCartola, idx, desc.mapa, tolerancia);
  imprimirMatriz(res);
  imprimirMejor(res[0], filasCartola);
  imprimirPorConcepto(porConcepto(filasCartola, idx, desc.mapa, tolerancia), filasCartola);
  imprimirClientes(filasCartola, idx, desc.mapa);
  imprimirLejanas(filasCartola, idx, desc.mapa, res[0], cuantos);

  console.log('');
  console.log('COMO SE LEE ESTO');
  console.log('  Si una combinacion cuadra en la gran mayoria de las filas medibles, el dia es');
  console.log('  reconstruible: monto del dia = cantidad del dia x precio unitario de la OV, y la');
  console.log('  semana sigue sumando exactamente lo facturado.');
  console.log('  Si ninguna pasa de una tasa baja, el dia NO se puede medir, y repartir el monto');
  console.log('  seria inventarlo. En ese caso la semana se queda como esta.');
  console.log('');
  return 0;
}

if (require.main === module) {
  main().then(c => process.exit(c)).catch(e => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = {
  main, clasificar, evaluar, porConcepto, huecosReales, descubrir, puntuar, candidatos, indexar, dedupPorPedido, enPeriodo,
  llaveNombre, esNoExiste, fecha10, mesesEntre, rangoDias, sumarDias, entero,
  SIN_MOVIMIENTO, CANTIDADES, FECHAS, LADOS, CLASES, prefijoCartola
};
