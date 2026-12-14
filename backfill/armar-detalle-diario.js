#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  backfill/armar-detalle-diario.js
 *
 *  POR DEFECTO NO ESCRIBE NADA. Hay que pasar --escribir.
 *  Nunca toca SAP. Nunca toca Redlink en vivo. Lee el cold store que ya existe.
 *
 *  QUE HACE
 *  Reparte el monto SEMANAL de la cartola entre los DIAS de la semana, usando
 *  los movimientos del cold store y el precio unitario de la propia orden de
 *  venta:  monto del dia = cantidad del dia x precioCLP.
 *
 *  POR QUE EN UN ARCHIVO APARTE Y NO DENTRO DE LA CARTOLA
 *  `cartola-sap/YYYY-MM.json` es lo que SAP dice, y se puede volver a construir
 *  desde SAP cuando sea, con el mismo resultado. El cold store NO es estable:
 *  es una foto con ventana movil de 45 dias, y las confirmaciones tardias lo
 *  mueven. Si el dia se escribiera adentro de la cartola, el artefacto dejaria
 *  de ser reproducible desde su fuente y nadie sabria por que cambio. Asi que
 *  el dia vive en `cartola-dias/YYYY-MM.json`, se le pega a la cartola al
 *  servirla, y borrar ese blob devuelve la vista a grano semanal sin tocar nada
 *  mas.
 *
 *  LA REGLA QUE NO SE NEGOCIA: SI NO CUADRA, NO HAY DIA.
 *  Una semana se abre en dias SOLO si la suma de las cantidades diarias es
 *  EXACTAMENTE la cantidad facturada. Si no lo es, la fila se queda entera y se
 *  informa por que. Repartir un monto entre dias que no explican ese monto es
 *  inventar el dia, y un numero inventado que se ve preciso es peor que un
 *  numero grueso que se ve grueso.
 *  Eso deja afuera solo a los conceptos NETEADOS (transferencias, Walmart,
 *  traspasos), donde la cantidad facturada es confirmaciones menos
 *  transferencias y no el movimiento. No es una falla del cruce: es como se
 *  factura. Medido en noviembre 2026: emisiones 151 de 153 y devoluciones 20
 *  de 20; transferencias 9 de 147.
 *
 *  Y LA PLATA DE LOS DIAS SUMA EXACTO LA DE LA SEMANA.
 *  El reparto es por resto mayor sobre enteros (pesos, y diezmilesimas de UF),
 *  no `round()` dia por dia: redondear cada dia por su cuenta deja la suma
 *  descuadrada contra el total facturado, y entonces la pantalla muestra dos
 *  numeros que no conversan.
 *
 *  VARIABLES DE ENTORNO (ninguna credencial va escrita en el codigo)
 *      OS_STORAGE_CONN            obligatoria
 *      OS_CARTOLA_CONTAINER       opcional, por defecto redtec-os-cartola
 *      OS_CARTOLA_SAP_PREFIJO     opcional, por defecto cartola-sap/   (entrada)
 *      OS_CARTOLA_DIAS_PREFIJO    opcional, por defecto cartola-dias/  (salida)
 *      OS_OPS_HIST_CONTAINER      opcional, por defecto redtec-os-operaciones
 *
 *  USO
 *      node backfill/armar-detalle-diario.js --mes=2026-11
 *      node backfill/armar-detalle-diario.js --mes=2026-11 --escribir
 *      node backfill/armar-detalle-diario.js --desde=2026-01 --hasta=2026-11 --escribir
 * ------------------------------------------------------------------------- */

'use strict';

/*  Se reutiliza la sonda entera en vez de volver a escribir el cruce: el mapa
 *  de conceptos, la llave de cliente y el corte por periodo tienen que ser LOS
 *  MISMOS con que se midio, o lo que se escribe no es lo que se valido. */
const sonda = require('./sonda-detalle-diario.js');
const mov   = require('../api/shared/movimientos.js');

const CONT_CAR = process.env.OS_CARTOLA_CONTAINER || 'redtec-os-cartola';
const CONT_OPS = process.env.OS_OPS_HIST_CONTAINER || 'redtec-os-operaciones';
const PREF_OPS = 'operaciones/';

function prefijoEntrada() {
  const v = String(process.env.OS_CARTOLA_SAP_PREFIJO || 'cartola-sap/');
  return v.endsWith('/') ? v : v + '/';
}
function prefijoSalida() {
  const v = String(process.env.OS_CARTOLA_DIAS_PREFIJO || 'cartola-dias/');
  return v.endsWith('/') ? v : v + '/';
}

/*  GUARDIA DE ESCRITURA. El prefijo de salida se lee en cada llamada, no al
 *  cargar el modulo, para que se pueda apuntar a otra parte en una prueba y la
 *  guardia sea alcanzable. Una guardia que no puede dispararse no es guardia. */
function pisaOtraCosa(salida, entrada) {
  const limpio = s => String(s || '').replace(/^\/+|\/+$/g, '');
  const sal = limpio(salida);
  const prohibidos = [limpio(entrada), 'cartola'];
  for (const p of prohibidos) {
    if (!p) continue;
    if (sal === p) return p + '/';
    if (sal.startsWith(p + '/')) return p + '/';
  }
  return null;
}

/* ----------------------------------------------------------------- utiles -- */

const mil    = n => Math.round(Number(n) || 0).toLocaleString('es-CL');
const plata  = v => '$' + mil(v);
const plural = (n, a, b) => (Math.abs(Number(n)) === 1 ? a : b);
const pct    = (a, b) => (b ? (a / b * 100).toFixed(1) + '%' : '-');
const entero = sonda.entero;
const fecha10 = sonda.fecha10;

/*  REPARTO POR RESTO MAYOR, sobre enteros.
 *  Devuelve un arreglo que suma EXACTAMENTE `total`. Cada bucket recibe la
 *  parte entera de lo que le toca, y los pesos que sobran del redondeo se dan
 *  de a uno a los que tenian la fraccion mas grande. Empate: gana el indice
 *  menor, que aca es el dia mas temprano, para que dos corridas den lo mismo.
 *
 *  Por que no `Math.round(total * p / suma)` dia por dia: eso no suma total.
 *  Con 7 dias el desvio llega a 3 o 4 pesos, y la pantalla terminaria mostrando
 *  una semana cuyos dias no dan la semana. */
function repartir(total, pesos) {
  const n = pesos.length;
  if (!n) return [];
  const suma = pesos.reduce((a, b) => a + b, 0);
  if (!suma) return pesos.map(() => 0);
  const signo = total < 0 ? -1 : 1;
  const T = Math.abs(Math.round(total));
  const exacto = pesos.map(p => T * p / suma);
  const base = exacto.map(x => Math.floor(x));
  let resto = T - base.reduce((a, b) => a + b, 0);
  if (resto < 0) resto = 0;
  if (resto > n) resto = n;
  const orden = exacto
    .map((x, i) => ({ i, frac: x - Math.floor(x) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < resto; k++) base[orden[k].i]++;
  return base.map(v => v * signo);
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
    if (sonda.esNoExiste(e)) return null;
    throw e;
  }
}

/* ------------------------------------------------------------- el reparto -- */

const LLAVE = f => [fecha10(f.periodoDesde), String(f.cardCode || ''), String(f.itemCode || '')].join('|');

/*  Agrupa las filas de cartola por su llave de negocio (semana, cliente,
 *  concepto). Normalmente cae UNA fila por llave, pero el armador agrupa
 *  tambien por docEntry, asi que un cliente con DOS ordenes de venta de la
 *  misma semana y el mismo concepto deja dos filas. En ese caso no se puede
 *  decir que movimiento pertenece a cual documento, asi que no se abre en dias
 *  y se informa. Partirlo a prorrata seria inventar a que documento fue cada
 *  pallet. */
function agrupar(filas) {
  const g = Object.create(null);
  for (const f of filas) {
    const k = LLAVE(f);
    (g[k] || (g[k] = [])).push(f);
  }
  return g;
}

/*  Los movimientos de esa semana/cliente/concepto, agrupados POR DIA segun el
 *  campo de fecha que la fase A descubrio. */
function diasDe(fila, idx, regla) {
  const base = sonda.llaveNombre(fila.cardName);
  const cand = idx[base + '|' + regla.lado];
  if (!cand || !cand.length) return null;
  const desde = fecha10(fila.periodoDesde), hasta = fecha10(fila.periodoHasta);
  if (!desde || !hasta) return null;

  const porDia = Object.create(null);
  let total = 0, docs = 0;
  for (const g of cand) {
    if (mov.conceptoDe(g.operacion) !== regla.concepto) continue;
    const d = fecha10(g[regla.campoFecha]);
    if (!d || d < desde || d > hasta) continue;
    const q = entero(g[regla.campoCant]);
    const a = porDia[d] || (porDia[d] = { fecha: d, cantidad: 0, docs: 0 });
    a.cantidad += q;
    a.docs++;
    total += q;
    docs++;
  }
  if (!docs) return null;
  return { dias: Object.values(porDia).sort((a, b) => a.fecha.localeCompare(b.fecha)), total, docs };
}

/*  El resultado para UNA fila de cartola: o los dias, o el motivo por el que
 *  se queda entera. Los motivos se separan a proposito — "no tiene movimiento"
 *  y "tiene movimiento que no cuadra" llevan a acciones distintas. */
function abrirFila(fila, idx, mapa) {
  const item = String(fila.itemCode || '');
  const regla = mapa[item];
  if (!regla) return { motivo: 'sin regla de movimiento para ' + item };

  const r = diasDe(fila, idx, regla);
  if (!r) return { motivo: 'sin movimiento del cliente en el periodo' };

  const q = entero(fila.cantidad);
  if (r.total !== q) {
    return { motivo: 'la cantidad no cuadra', facturada: q, movida: r.total, docs: r.docs };
  }
  if (r.dias.length === 1) {
    // Un solo dia: no hay nada que repartir y el monto es el de la fila.
    return { dias: [{ fecha: r.dias[0].fecha, cantidad: q, docs: r.dias[0].docs,
                      netoCLP: Math.round(entero(fila.netoCLP)),
                      netoUF: fila.netoUF == null ? null : fila.netoUF }] };
  }

  const pesos = r.dias.map(d => d.cantidad);
  const clp = repartir(Math.round(entero(fila.netoCLP)), pesos);
  const hayUF = fila.netoUF != null && Number.isFinite(Number(fila.netoUF));
  const uf = hayUF ? repartir(Math.round(Number(fila.netoUF) * 1e4), pesos) : null;

  return {
    dias: r.dias.map((d, i) => ({
      fecha: d.fecha,
      cantidad: d.cantidad,
      docs: d.docs,
      netoCLP: clp[i],
      netoUF: uf ? Math.round(uf[i]) / 1e4 : null
    }))
  };
}

/*  Arma el payload de un mes. No escribe: devolver y escribir son pasos
 *  distintos para que el modo sin --escribir recorra exactamente el mismo
 *  camino que el modo que escribe. */
function armarMes(mes, filasCartola, idx, mapa) {
  const grupos = agrupar(filasCartola);
  const salida = [];
  const est = {
    filas: filasCartola.length, llaves: 0, abiertas: 0, dias: 0,
    clpAbierto: 0, clpTotal: 0,
    duplicadas: 0, clpDuplicadas: 0,
    motivos: Object.create(null), clpMotivos: Object.create(null)
  };

  for (const [k, filas] of Object.entries(grupos)) {
    est.llaves++;
    const clp = filas.reduce((a, f) => a + entero(f.netoCLP), 0);
    est.clpTotal += clp;

    if (filas.length > 1) {
      est.duplicadas++;
      est.clpDuplicadas += clp;
      continue;
    }
    const r = abrirFila(filas[0], idx, mapa);
    if (!r.dias) {
      const m = r.motivo;
      est.motivos[m] = (est.motivos[m] || 0) + 1;
      est.clpMotivos[m] = (est.clpMotivos[m] || 0) + clp;
      continue;
    }
    est.abiertas++;
    est.dias += r.dias.length;
    est.clpAbierto += clp;
    salida.push({ k, itemCode: filas[0].itemCode, dias: r.dias });
  }

  const regla = {};
  for (const [item, m] of Object.entries(mapa)) {
    if (!m) continue;
    regla[item] = { concepto: m.concepto, lado: m.lado, cantidad: m.campoCant, fecha: m.campoFecha };
  }

  return {
    mes, grano: 'diario sobre semanal',
    llave: 'periodoDesde|cardCode|itemCode',
    regla,
    filas: salida,
    _filas: salida.length,
    _dias: est.dias,
    _clp_con_dia: est.clpAbierto,
    _clp_total: est.clpTotal,
    _guardado: new Date().toISOString(),
    _fuente: 'cold store de operaciones + precio unitario de la OV'
  };
}

/*  CONTROL DE CORDURA antes de escribir: la plata de los dias de cada fila
 *  tiene que dar EXACTAMENTE la de su semana. Si alguna no da, no se escribe
 *  nada. Esto no deberia fallar nunca —el reparto es por resto mayor— y
 *  justamente por eso se comprueba: un descuadre aca significa que el reparto
 *  dejo de hacer lo que dice. */
function revisarCuadre(payload, filasCartola) {
  const porLlave = Object.create(null);
  for (const f of filasCartola) {
    const k = LLAVE(f);
    (porLlave[k] || (porLlave[k] = [])).push(f);
  }
  const malas = [];
  for (const fila of payload.filas) {
    const orig = (porLlave[fila.k] || [])[0];
    if (!orig) { malas.push({ k: fila.k, motivo: 'la fila no existe en la cartola' }); continue; }
    const clp = fila.dias.reduce((a, d) => a + entero(d.netoCLP), 0);
    const esperado = Math.round(entero(orig.netoCLP));
    if (clp !== esperado) malas.push({ k: fila.k, motivo: 'CLP ' + clp + ' contra ' + esperado });
    if (orig.netoUF != null && fila.dias.every(d => d.netoUF != null)) {
      const uf = Math.round(fila.dias.reduce((a, d) => a + Math.round(Number(d.netoUF) * 1e4), 0));
      const espUF = Math.round(Number(orig.netoUF) * 1e4);
      if (uf !== espUF) malas.push({ k: fila.k, motivo: 'UF ' + uf + ' contra ' + espUF });
    }
    const cant = fila.dias.reduce((a, d) => a + entero(d.cantidad), 0);
    if (cant !== entero(orig.cantidad))
      malas.push({ k: fila.k, motivo: 'cantidad ' + cant + ' contra ' + entero(orig.cantidad) });
  }
  return malas;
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
  const margen   = Number(o.margen || 45);
  const escribir = !!o.escribir;

  const PREF_IN  = prefijoEntrada();
  const PREF_OUT = prefijoSalida();
  const pisa = pisaOtraCosa(PREF_OUT, PREF_IN);
  if (pisa) {
    console.error('El prefijo de salida (' + PREF_OUT + ') pisa ' + pisa + '. No se escribe nada.');
    return 1;
  }

  const { BlobServiceClient } = require('@azure/storage-blob');
  const svc = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN);
  const contCar = svc.getContainerClient(CONT_CAR);
  const contOps = svc.getContainerClient(CONT_OPS);

  const meses = sonda.mesesEntre(desde, hasta);
  console.log('');
  console.log('DETALLE DIARIO DE LA CARTOLA  ·  ' + desde + '..' + hasta +
              (escribir ? '   (ESCRIBE en ' + PREF_OUT + ')' : '   (SIN --escribir: no escribe nada)'));

  // 1) La cartola de cada mes, por separado: el blob de salida es por mes.
  const porMes = Object.create(null);
  for (const m of meses) {
    const j = await leerJson(contCar, PREF_IN + m + '.json');
    if (!j) { console.log('  ' + m + ': sin blob de cartola, se salta.'); continue; }
    const arr = Array.isArray(j) ? j : (Array.isArray(j.filas) ? j.filas : []);
    porMes[m] = arr.filter(f => !f.anulado);
  }
  const todas = [].concat(...Object.values(porMes));
  if (!todas.length) { console.error('No se leyo ninguna fila de cartola.'); return 1; }

  // 2) Los movimientos que cubren esos periodos, con margen a los dos lados.
  let minD = null, maxD = null;
  for (const f of todas) {
    const d = fecha10(f.periodoDesde), h = fecha10(f.periodoHasta);
    if (d && (!minD || d < minD)) minD = d;
    if (h && (!maxD || h > maxD)) maxD = h;
  }
  if (!minD || !maxD) { console.error('Las filas de cartola no traen periodo.'); return 1; }

  const dias = sonda.rangoDias(sonda.sumarDias(minD, -margen), sonda.sumarDias(maxD, margen));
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
  const { filas: unicas } = sonda.dedupPorPedido(ops);
  const idx = sonda.indexar(unicas);
  const h = sonda.huecosReales(dias, faltantes);
  console.log('  movimientos: ' + mil(unicas.length) + ' unicas, ' +
              (dias.length - faltantes.length) + ' de ' + dias.length + ' dias con blob');
  if (h.habiles.length)
    console.log('  OJO: ' + h.habiles.length + plural(h.habiles.length, ' dia habil', ' dias habiles') +
                ' sin blob DENTRO de la serie (' + h.habiles.slice(0, 6).join(' ') +
                (h.habiles.length > 6 ? ' ...' : '') + '). Una semana puede quedar corta y NO abrirse en dias.');

  // 3) La regla por concepto, descubierta del dato con TODO el rango junto.
  const desc = sonda.descubrir(todas, idx);
  console.log('');
  console.log('  REGLA POR CONCEPTO (descubierta, no declarada)');
  for (const item of Object.keys(desc.mapa).sort()) {
    const m = desc.mapa[item];
    console.log('    ' + item.padEnd(22) +
      (m ? m.concepto + ' / ' + m.lado.replace('cliente', '').replace('Str', '').toLowerCase() +
           ' · ' + m.campoCant.replace('cantidad', '') + ' x ' + m.campoFecha.replace('fecha', '')
         : 'sin movimiento asociado'));
  }

  // 4) Mes por mes.
  let totAbiertas = 0, totDias = 0, totClpAbierto = 0, totClpTotal = 0;
  const aEscribir = [];
  for (const m of meses) {
    const filas = porMes[m];
    if (!filas || !filas.length) continue;
    const payload = armarMes(m, filas, idx, desc.mapa);
    const malas = revisarCuadre(payload, filas);
    if (malas.length) {
      console.error('');
      console.error('  ' + m + ': ' + malas.length + ' ' + plural(malas.length, 'fila', 'filas') +
                    ' donde los dias NO suman la semana. No se escribe nada.');
      malas.slice(0, 5).forEach(x => console.error('    ' + x.k + '  ' + x.motivo));
      return 1;
    }
    totAbiertas += payload._filas;
    totDias += payload._dias;
    totClpAbierto += payload._clp_con_dia;
    totClpTotal += payload._clp_total;
    aEscribir.push({ mes: m, payload, filas });

    console.log('');
    console.log('  ' + m + ': ' + mil(payload._filas) + ' de ' + mil(filas.length) +
                plural(filas.length, ' fila', ' filas') + ' se abren en ' + mil(payload._dias) +
                plural(payload._dias, ' dia', ' dias') + '  ·  ' +
                plata(payload._clp_con_dia) + ' de ' + plata(payload._clp_total) +
                ' (' + pct(payload._clp_con_dia, payload._clp_total) + ')');
  }

  // 5) Por que NO se abrieron las demas, con su plata. Las razones se separan
  //    porque llevan a acciones distintas: un nombre que no empata se arregla;
  //    una cantidad neteada no.
  const motivos = Object.create(null), clpMotivos = Object.create(null);
  let dup = 0, clpDup = 0;
  for (const { payload, filas } of aEscribir) {
    const g = agrupar(filas);
    for (const [k, fs] of Object.entries(g)) {
      const clp = fs.reduce((a, f) => a + entero(f.netoCLP), 0);
      if (fs.length > 1) { dup++; clpDup += clp; continue; }
      if (payload.filas.some(x => x.k === k)) continue;
      const r = abrirFila(fs[0], idx, desc.mapa);
      const m = r.motivo || 'sin motivo';
      motivos[m] = (motivos[m] || 0) + 1;
      clpMotivos[m] = (clpMotivos[m] || 0) + clp;
    }
  }
  if (Object.keys(motivos).length || dup) {
    console.log('');
    console.log('  LAS QUE SE QUEDAN EN SEMANA');
    for (const [m, n] of Object.entries(motivos).sort((a, b) => clpMotivos[b[0]] - clpMotivos[a[0]]))
      console.log('    ' + String(n).padStart(5) + '  ' + plata(clpMotivos[m]).padStart(16) + '  ' + m);
    if (dup)
      console.log('    ' + String(dup).padStart(5) + '  ' + plata(clpDup).padStart(16) +
                  '  dos ordenes de venta para la misma semana, cliente y concepto');
  }

  console.log('');
  console.log('  TOTAL: ' + mil(totAbiertas) + plural(totAbiertas, ' fila', ' filas') + ' con dia, ' +
              mil(totDias) + plural(totDias, ' dia', ' dias') + ', ' +
              plata(totClpAbierto) + ' de ' + plata(totClpTotal) +
              ' (' + pct(totClpAbierto, totClpTotal) + ')');

  if (!escribir) {
    console.log('');
    console.log('  No se escribio nada. Para escribir, repetir con --escribir.');
    console.log('');
    return 0;
  }

  for (const { mes, payload } of aEscribir) {
    const nombre = PREF_OUT + mes + '.json';
    const body = JSON.stringify(payload);
    await contCar.getBlockBlobClient(nombre).upload(body, Buffer.byteLength(body),
      { blobHTTPHeaders: { blobContentType: 'application/json' } });
    console.log('  escrito ' + nombre + '  (' + mil(Buffer.byteLength(body)) + ' bytes)');
  }
  console.log('');
  return 0;
}

if (require.main === module) {
  main().then(c => process.exit(c)).catch(e => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = {
  main, repartir, abrirFila, diasDe, agrupar, armarMes, revisarCuadre,
  pisaOtraCosa, prefijoEntrada, prefijoSalida, LLAVE
};
