#!/usr/bin/env node
'use strict';
// ============================================================================
//  backfill/armar-cuadre-rojos.js  ·  M3DATA · el cuadre del pool, en blobs
//
//  QUE HACE. Lo que la sonda mide, esto lo GUARDA: toma las lineas de bodega
//  de SAP que ya extrae backfill-sap-bin.js, arma el cuadre del mes con los
//  conceptos del negocio, y lo deja en `cuadre/YYYY-MM.json` para que el
//  cockpit del pool lo lea sin pasar por el API del proveedor.
//
//  NO VUELVE A MEDIR NADA. Usa las mismas funciones de sonda-cuadre-rojos.js
//  —clasificar, los netos, el espejo, la ley del campo, las reglas fijas—. Si
//  tuviera su propia copia de la clasificacion, el dia que alguien corrija la
//  sonda el blob seguiria escribiendose con la regla vieja y nadie se daria
//  cuenta: el numero sigue saliendo, sigue cuadrando contra si mismo, y es
//  otro.
//
//  LA GUARDA QUE IMPORTA: NO SE PUBLICA UN CUADRE QUE NO CUADRA. Antes de
//  escribir se corren los dos controles que no necesitan al proveedor —el
//  espejo entre las patas y la ley del campo— y si alguno falla el mes NO se
//  escribe. Un blob con un cuadre roto es peor que no tener blob: el cockpit
//  lo muestra con la misma cara de siempre y nadie sabe que mirar.
//
//  POR OMISION NO ESCRIBE. Hay que pasar --escribir. Mismo criterio que
//  armar-detalle-diario.js.
//
//  GUARDA EL MES Y EL DIA A DIA. El mes es lo que se contrasta; el dia a dia
//  es lo que deja dibujar una serie en el cockpit sin volver a leer SAP.
//
//  LO QUE NO GUARDA SON LOS SALDOS. Esto mide FLUJOS, que es lo que esta
//  demostrado contra el proveedor (nov-2026: reversa y retiros exactos,
//  emision +0,07%, devolucion +0,95%, transferencias +0,004%). El saldo de un
//  mes se despeja encadenando desde el ancla de hoy, que es trabajo de
//  saldo-pool.js y no de aca. Guardar un saldo calculado por dos caminos
//  distintos es como terminan dos cifras que no coinciden.
//
//  Credenciales SOLO por variable de entorno:
//      OS_STORAGE_CONN   (requerida)
//      OS_SAP_CONTAINER  (opcional, default "redtec-os-sap")
//
//  Uso (PowerShell):
//    node backfill/armar-cuadre-rojos.js --mes=2026-11
//    node backfill/armar-cuadre-rojos.js --mes=2026-11 --escribir
//    node backfill/armar-cuadre-rojos.js --desde=2026-01 --hasta=2026-11 --escribir
//    node backfill/armar-cuadre-rojos.js --mes=2026-11 --salida=data/cuadre-rojos.json
// ============================================================================

const S = require('./sonda-cuadre-rojos.js');

const CONT = process.env.OS_SAP_CONTAINER || 'redtec-os-sap';
const PREFIJO_CUADRE = 'cuadre/';
const PREFIJO_RESPALDO = 'respaldos/cuadre/';

const args = process.argv.slice(2);
const OPCIONES = ['mes', 'desde', 'hasta', 'item', 'mapa', 'salida', 'consolidar', 'ancla'];
const BANDERAS = ['escribir', 'forzar'];

function opcion(nombre, porOmision) {
  const pre = '--' + nombre + '=';
  for (const a of args) if (a.startsWith(pre)) return a.slice(pre.length);
  return porOmision;
}
function bandera(n) { return args.indexOf('--' + n) >= 0; }

/* ── lo puro ────────────────────────────────────────────────────────────── */

function esMes(s) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s || '')); }

/** Los meses de un extremo al otro, los dos incluidos. */
function rangoMeses(desde, hasta) {
  if (!esMes(desde) || !esMes(hasta) || desde > hasta) return [];
  const out = [];
  let a = Number(desde.slice(0, 4)), m = Number(desde.slice(5, 7));
  const aF = Number(hasta.slice(0, 4)), mF = Number(hasta.slice(5, 7));
  while (a < aF || (a === aF && m <= mF)) {
    out.push(a + '-' + String(m).padStart(2, '0'));
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

/** El último día de un mes, sin depender de la zona horaria del equipo. */
function finDeMes(mes) {
  const a = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7));
  const d = new Date(Date.UTC(a, m, 0));
  return mes + '-' + String(d.getUTCDate()).padStart(2, '0');
}

/** Los días de un mes, en orden. */
function diasDelMes(mes) {
  const ultimo = Number(finDeMes(mes).slice(8, 10));
  const out = [];
  for (let d = 1; d <= ultimo; d++) out.push(mes + '-' + String(d).padStart(2, '0'));
  return out;
}

/*  EL VEREDICTO, y es lo que decide si se escribe.
 *
 *  Los dos controles son internos: no preguntan nada al proveedor, así que
 *  siguen valiendo el día que ese API se dé de baja —que es justamente el
 *  motivo de todo esto—. */
function veredicto(r) {
  const esp = S.espejo(r.clientes, r.retail);
  const ley = S.leyDelCampo(r.clientes, r.retail);
  const motivos = [];
  esp.forEach(e => { if (!e.cuadra) motivos.push('espejo roto en ' + e.concepto + ' (brecha ' + e.brecha + ')'); });
  if (!ley.cuadra) motivos.push('la ley del campo no cierra (brecha ' + ley.brecha + ')');
  if (r.sinPar && r.sinPar.length) {
    motivos.push(r.sinPar.length + ' línea(s) con un par que no es ningún concepto');
  }
  return { ok: motivos.length === 0, motivos: motivos, espejo: esp, ley: ley };
}

/*  LA SERIE QUE CONSUME EL COCKPIT.
 *
 *  Los blobs `cuadre/YYYY-MM.json` son el archivo: uno por mes, con su día a
 *  día y su veredicto. Para dibujar no hace falta todo eso, y bajar doce
 *  blobs completos en cada armado de la página es trabajo de más. Esto los
 *  resume en una serie: un renglón por mes con los conceptos y los netos.
 *
 *  LOS MESES QUE NO CUADRARON NO ENTRAN. Si un blob trae `controles.ok` en
 *  falso no se dibuja: el cockpit no puede mostrar con la misma cara un mes
 *  que pasó los controles y uno que no. Se listan aparte para que se vea que
 *  faltan, que es distinto de que valgan cero. */
function consolidar(blobs) {
  const serie = [], excluidos = [];
  (blobs || []).forEach(function (b) {
    if (!b || !b.mes) return;
    if (!b.controles || b.controles.ok !== true) {
      excluidos.push({ mes: b.mes, motivos: (b.controles && b.controles.motivos) || ['sin veredicto'] });
      return;
    }
    serie.push({
      mes: b.mes,
      clientes: b.clientes,
      retail: b.retail,
      neto: b.neto,
      dias: Object.keys(b.dias || {}).length
    });
  });
  serie.sort((a, b) => a.mes.localeCompare(b.mes));
  const acum = { clientes: 0, retail: 0 };
  serie.forEach(function (m) {
    acum.clientes += m.neto.clientes;
    acum.retail += m.neto.retail;
    m.acumulado = { clientes: acum.clientes, retail: acum.retail };
  });
  return { serie: serie, excluidos: excluidos, total: acum };
}

/*  EL ANCLA: el punto de partida desde el que se encadenan los saldos.
 *
 *  Este modulo mide FLUJOS. Un saldo a una fecha pasada se obtiene tomando un
 *  saldo CONOCIDO y restando los flujos hacia atras. El saldo conocido es el
 *  de hoy, que SAP ya calculo y que sonda-oinm-bodega.js deja en
 *  bodegas-hoy.json. Guardarlo como ancla no es "calcular el saldo por dos
 *  caminos": es guardar el unico punto medido, igual que saldo-pool.js hace
 *  con su semilla. Todo lo demas se deriva de los flujos, que es lo que esta
 *  demostrado contra el proveedor.
 *
 *  SI UNA BODEGA NO ESTA, NO SE INVENTA EN CERO: el ancla sale null y quien
 *  la lea sabra que no puede encadenar. Un cero se suma como si fuera un dato
 *  y deja un saldo que parece medido. */
function anclaDeBodegas(json) {
  const m = {};
  ((json && json.bodegas) || []).forEach(function (b) {
    if (!b || b.whs == null) return;
    const v = Number(b.saldo);
    if (!isFinite(v)) return;
    m[String(b.whs).trim().toUpperCase()] = v;
  });
  const cli = m.CLIENTES;
  const ret = (m.RETAIL !== undefined) ? m.RETAIL : m.RETAILERS;
  if (cli === undefined || ret === undefined) return null;
  return {
    fecha: String((json && json.generado) || '').slice(0, 10) || null,
    clientes: cli, retail: ret,
    item: (json && json.item) || null,
    fuente: 'sonda-oinm-bodega.js · saldo vivo de SAP por bodega'
  };
}

/** El payload de un mes. Separado y puro para poder probarlo. */
function payload(mes, r, porDia, extra) {
  return Object.assign({
    version: 1,
    mes: mes,
    generado: new Date().toISOString(),
    fuente: 'SAP · lineasbod (StockTransfers + InventoryGenExits + InventoryGenEntries)',
    item: (extra && extra.item) || S.ITEM_DEF,
    reglas: S.REGLAS_FIJAS,
    clientes: r.clientes,
    retail: r.retail,
    neto: { clientes: S.netoClientes(r.clientes), retail: S.netoRetail(r.retail) },
    dias: porDia,
    pares: r.pares,
    interno: r.interno,
    unaPunta: { lineas: r.unaPunta, pallets: r.palletsUnaPunta },
    reclasificadas: r.reclasificadas,
    controles: veredicto(r)
  }, extra || {});
}

/* ── io ─────────────────────────────────────────────────────────────────── */

async function main() {
  const mala = args.find(a => a.startsWith('--') &&
    !OPCIONES.some(o => a.startsWith('--' + o + '=')) && BANDERAS.indexOf(a.slice(2)) < 0);
  if (mala) { console.error('Opcion desconocida: ' + mala); process.exit(1); }

  const uno = opcion('mes', null);
  const desde = opcion('desde', uno), hasta = opcion('hasta', uno);
  /*  EL ANCLA NO PERTENECE A NINGUN MES: es el punto de partida de todos.
   *  Por eso se puede escribir sola, sin armar nada. Pedir un mes para
   *  escribirla obligaria a rearmar un mes cada vez que cambia el saldo. */
  const soloAncla = !!opcion('ancla', null) && !uno && !opcion('desde', null);
  if (!soloAncla && (!esMes(desde) || !esMes(hasta))) {
    console.error('Falta --mes=AAAA-MM, o --desde=AAAA-MM y --hasta=AAAA-MM'); process.exit(1);
  }
  const meses = soloAncla ? [] : rangoMeses(desde, hasta);
  if (!soloAncla && !meses.length) { console.error('El rango de meses esta al reves'); process.exit(1); }
  if (!process.env.OS_STORAGE_CONN) { console.error('Falta OS_STORAGE_CONN'); process.exit(1); }

  const item = opcion('item', S.ITEM_DEF);
  let mapa = S.MAPA_BASE;
  const rutaMapa = opcion('mapa', null);
  if (rutaMapa) mapa = Object.assign({}, S.MAPA_BASE, JSON.parse(require('fs').readFileSync(rutaMapa, 'utf8')));

  const escribir = bandera('escribir');
  console.log('\n== armar cuadre del pool · ' + (soloAncla ? 'solo el ancla' : meses.join(', ')) + ' ==');
  console.log(escribir ? '   MODO ESCRITURA\n' : '   ensayo: NO se escribe nada (agrega --escribir)\n');

  const { BlobServiceClient } = require('@azure/storage-blob');
  const cc = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN).getContainerClient(CONT);
  const leer = async (n) => {
    const b = cc.getBlobClient(n);
    if (!(await b.exists())) return null;
    return JSON.parse((await b.downloadToBuffer()).toString('utf8'));
  };
  const escribirBlob = async (n, txt) => {
    const b = cc.getBlockBlobClient(n);
    await b.upload(txt, Buffer.byteLength(txt), {
      blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' }
    });
  };

  const resumen = [];
  for (const mes of meses) {
    const j = await leer('lineasbod/' + mes + '.json');
    if (!j) {
      console.log('  ' + mes + '  SIN BLOB de lineasbod · no se escribe' +
                  '\n            se extrae con: node backfill/backfill-sap-bin.js ' + mes + ' ' + mes + ' --forzar');
      resumen.push({ mes: mes, escrito: false, motivo: 'sin blob de lineasbod' });
      continue;
    }
    const arr = Array.isArray(j) ? j : (j.filas || j.lineas || []);
    const ini = mes + '-01', fin = finDeMes(mes);
    const lineas = arr.filter(l => l && String(l.ItemCode) === String(item) &&
                                   l.DocDate >= ini && l.DocDate <= fin);
    if (!lineas.length) {
      console.log('  ' + mes + '  el blob no trae lineas del item en el mes · no se escribe');
      resumen.push({ mes: mes, escrito: false, motivo: 'sin lineas del item' });
      continue;
    }

    const r = S.clasificar(lineas, mapa, S.REGLAS_FIJAS);
    const v = veredicto(r);

    /*  EL DIA A DIA se calcula con la MISMA funcion que el mes, no con una
     *  suma aparte: asi la suma de los dias es el mes por construccion y no
     *  por casualidad. */
    const porDia = {};
    diasDelMes(mes).forEach(function (dia) {
      const rd = S.clasificar(lineas.filter(l => l.DocDate === dia), mapa, S.REGLAS_FIJAS);
      if (!rd.usadas) return;              // un día sin movimiento no ocupa lugar
      porDia[dia] = {
        clientes: rd.clientes, retail: rd.retail,
        neto: { clientes: S.netoClientes(rd.clientes), retail: S.netoRetail(rd.retail) }
      };
    });

    /*  LA SUMA DE LOS DIAS TIENE QUE DAR EL MES. Es una identidad, así que
     *  sólo puede fallar si una línea cayó fuera de todos los días —una fecha
     *  mal formada, por ejemplo—. Vale la pena comprobarlo igual: es gratis y
     *  es exactamente el tipo de hueco que nadie mira. */
    const sumaDias = Object.keys(porDia).reduce(function (a, d) {
      return a + porDia[d].neto.clientes + porDia[d].neto.retail;
    }, 0);
    const netoMes = S.netoClientes(r.clientes) + S.netoRetail(r.retail);
    if (sumaDias !== netoMes) {
      v.ok = false;
      v.motivos.push('la suma de los días (' + sumaDias + ') no da el mes (' + netoMes + ')');
    }

    const p = payload(mes, r, porDia, { item: item, lineas: lineas.length });
    const linea = '  ' + mes + '  clientes ' + String(S.netoClientes(r.clientes)).padStart(9) +
                  '  retail ' + String(S.netoRetail(r.retail)).padStart(9) +
                  '  ' + Object.keys(porDia).length + ' día(s) con movimiento';

    if (!v.ok) {
      console.log(linea + '   <-- NO SE ESCRIBE');
      v.motivos.forEach(m => console.log('            ' + m));
      resumen.push({ mes: mes, escrito: false, motivo: v.motivos.join(' · ') });
      continue;
    }

    if (!escribir) {
      console.log(linea + '   (ensayo)');
      resumen.push({ mes: mes, escrito: false, motivo: 'ensayo' });
      if (opcion('salida', null) && meses.length === 1) {
        require('fs').writeFileSync(opcion('salida', null), JSON.stringify(p, null, 1) + '\n', 'utf8');
        console.log('            escrito local: ' + opcion('salida', null));
      }
      continue;
    }

    // Respaldo de lo que había, antes de pisarlo.
    const previo = await leer(PREFIJO_CUADRE + mes + '.json');
    if (previo) {
      const sello = new Date().toISOString().replace(/[:.]/g, '-');
      await escribirBlob(PREFIJO_RESPALDO + mes + '-' + sello + '.json', JSON.stringify(previo, null, 1));
    }
    await escribirBlob(PREFIJO_CUADRE + mes + '.json', JSON.stringify(p, null, 1) + '\n');
    console.log(linea + '   escrito' + (previo ? ' (con respaldo del anterior)' : ''));
    resumen.push({ mes: mes, escrito: true });

    if (opcion('salida', null) && meses.length === 1) {
      require('fs').writeFileSync(opcion('salida', null), JSON.stringify(p, null, 1) + '\n', 'utf8');
      console.log('            escrito local: ' + opcion('salida', null));
    }
  }

  /*  EL ANCLA se escribe aparte del cuadre y una sola vez: no pertenece a
   *  ningun mes, es el punto de partida de todos. */
  const rutaAncla = opcion('ancla', null);
  if (rutaAncla) {
    const jb = JSON.parse(require('fs').readFileSync(rutaAncla, 'utf8'));
    const an = anclaDeBodegas(jb);
    if (!an) {
      console.log('\n  ANCLA NO ESCRITA: ' + rutaAncla + ' no trae las bodegas CLIENTES y RETAIL.');
      console.log('  Sin ancla el endpoint sirve los flujos pero no puede encadenar saldos.');
    } else if (!escribir) {
      console.log('\n  ancla (ensayo): ' + an.fecha + ' · clientes ' + an.clientes +
                  ' · retail ' + an.retail);
    } else {
      await escribirBlob(PREFIJO_CUADRE + 'ancla.json', JSON.stringify(an, null, 1) + '\n');
      console.log('\n  ancla escrita: ' + an.fecha + ' · clientes ' + an.clientes +
                  ' · retail ' + an.retail);
    }
  }

  /*  EL CONSOLIDADO sale de los BLOBS, no de lo que se acaba de calcular en
   *  memoria: así incluye los meses que ya estaban escritos de antes y es
   *  exactamente lo que hay guardado, no lo que esta corrida creyó escribir. */
  const rutaCons = opcion('consolidar', null);
  if (rutaCons) {
    const blobs = [];
    for (const mes of meses) {
      const b = await leer(PREFIJO_CUADRE + mes + '.json');
      if (b) blobs.push(b);
    }
    const c = consolidar(blobs);
    require('fs').writeFileSync(rutaCons, JSON.stringify({
      version: 1, generado: new Date().toISOString(),
      desde: meses[0], hasta: meses[meses.length - 1],
      fuente: 'blobs ' + PREFIJO_CUADRE, reglas: S.REGLAS_FIJAS,
      serie: c.serie, excluidos: c.excluidos, total: c.total
    }, null, 1) + '\n', 'utf8');
    console.log('\n  consolidado: ' + rutaCons + ' · ' + c.serie.length + ' mes(es)' +
                (c.excluidos.length ? ' · ' + c.excluidos.length + ' EXCLUIDO(S) por no cuadrar' : ''));
    console.log('  total del período · clientes ' + c.total.clientes + ' · retail ' + c.total.retail);
    c.excluidos.forEach(e => console.log('    excluido ' + e.mes + ': ' + e.motivos.join(' · ')));
  }

  const ok = resumen.filter(x => x.escrito).length;
  const no = resumen.length - ok;
  console.log('\n  ' + ok + ' mes(es) escrito(s), ' + no + ' sin escribir');
  if (no && escribir) {
    console.log('  Los que no se escribieron NO quedaron a medias: o no tenían blob, o');
    console.log('  no pasaron los controles. El blob anterior de esos meses sigue intacto.');
  }
  console.log('');
}

if (require.main === module) {
  main().catch(e => { console.error('\nERROR: ' + (e && e.message) + '\n'); process.exit(1); });
}

module.exports = {
  esMes, rangoMeses, finDeMes, diasDelMes, veredicto, payload, consolidar, anclaDeBodegas,
  PREFIJO_CUADRE, PREFIJO_RESPALDO
};
