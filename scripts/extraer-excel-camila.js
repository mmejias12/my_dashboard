#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/extraer-excel-camila.js
 *
 *  SOLO LEE. No escribe en SAP, ni en Talana, ni en el storage. Lo unico que
 *  escribe es un JSON local con lo extraido.
 *
 *  PARA QUE EXISTE
 *  Camila pidio un archivo con todo 2026: ICC (uso de componentes), pool de
 *  pallets, retailers y su stock, tiempos en punto, carga de camiones y
 *  dotacion de RRHH.
 *
 *  DE ESAS SEIS, EL POOL Y LOS RETAILERS YA ESTAN en el repo: `data/
 *  stock-retail.json`, `data/stock-clientes.json` y `data/planta.json` los
 *  regenera el cierre diario y ya traen el cierre de cada mes de 2026. No hay
 *  que extraer nada para esas dos.
 *
 *  Este script trae las DOS que faltan y que si viven fuera del repo:
 *    - DOTACION RRHH, del snapshot de Talana en el storage.
 *    - CARGA DE CAMIONES, del cold store de operaciones.
 *  Y de paso MIDE el hueco del ICC: que meses de 2026 tienen lineas de bodega
 *  extraidas de SAP y cuales habria que volver a bajar.
 *
 *  POR QUE INFORMA EN VEZ DE DECIDIR
 *  De la dotacion historica no se sabe de antemano que trae el snapshot (si el
 *  empleado guarda fecha de ingreso y de termino, o solo su estado de hoy), y
 *  de las ausencias no se sabe que tipos existen. En vez de suponerlo, el
 *  script VUELCA los nombres de campo y los tipos que encuentra, con sus
 *  conteos. Despues se arma el Excel sobre lo que hay, no sobre lo que uno
 *  cree que hay.
 *
 *  VARIABLES DE ENTORNO (ninguna credencial va escrita en el codigo)
 *      OS_STORAGE_CONN          obligatoria
 *      OS_TALANA_CONTAINER      opcional, por defecto redtec-talana
 *      OS_OPS_HIST_CONTAINER    opcional, por defecto redtec-os-operaciones
 *      OS_SAP_CONTAINER         opcional, por defecto redtec-os-sap
 *
 *  USO
 *      node scripts/extraer-excel-camila.js
 *      node scripts/extraer-excel-camila.js --desde=2026-01 --hasta=2026-12
 *      node scripts/extraer-excel-camila.js --icc=inventorygenexits/
 *          Lee y agrega un prefijo del contenedor de SAP, mes a mes, y dice
 *          que ItemCodes viven ahi. Sin valor usa lineasbod/, que YA SE MIDIO
 *          y trae un solo articulo (el pallet rojo): no sirve para el ICC.
 *      node scripts/extraer-excel-camila.js --salida=data/excel-camila.json
 * ------------------------------------------------------------------------- */

'use strict';

const fs   = require('fs');
const path = require('path');

/*  Los modulos del ops path se cargan PEREZOSAMENTE, dentro de la funcion que
 *  los usa. Arrastran el SDK de Azure y media cadena de requires, y asi las
 *  partes puras de este archivo —fechas, volcado de campos, conteos— se pueden
 *  probar sin instalar nada ni tener credenciales. Es el mismo patron que usa
 *  backfill-sap.js con su preflight. */
const cargarOps = () => ({
  cold: require('../api/shared/cold-operaciones.js'),
  tr:   require('../api/shared/consulta-transporte.js')
});

const CONT_TALANA = process.env.OS_TALANA_CONTAINER   || 'redtec-talana';
const CONT_OPS    = process.env.OS_OPS_HIST_CONTAINER || 'redtec-os-operaciones';
const CONT_SAP    = process.env.OS_SAP_CONTAINER      || 'redtec-os-sap';

/* ----------------------------------------------------------------- utiles -- */

const mil    = n => Math.round(Number(n) || 0).toLocaleString('es-CL');
const plural = (n, a, b) => (Math.abs(Number(n)) === 1 ? a : b);
const num    = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

function fecha10(v) {
  if (!v) return '';
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function mesesEntre(desde, hasta) {
  const out = [];
  let [a, m] = desde.split('-').map(Number);
  const [fa, fm] = hasta.split('-').map(Number);
  let tope = 0;
  while ((a < fa || (a === fa && m <= fm)) && tope++ < 400) {
    out.push(a + '-' + String(m).padStart(2, '0'));
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

const ultimoDia = mes => {
  const [a, m] = mes.split('-').map(Number);
  return mes + '-' + String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0');
};

/*  "no existe" por CODIGO, nunca por el texto del mensaje: el SDK de Azure
 *  cambia la redaccion entre versiones, y ahi ademas se confunde una
 *  credencial mala con un archivo que no esta. */
function esNoExiste(e) {
  if (!e) return false;
  const cod = e.statusCode || (e.response && e.response.status);
  if (cod === 404) return true;
  const nom = e.code || (e.details && e.details.errorCode);
  return nom === 'BlobNotFound' || nom === 'ContainerNotFound';
}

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

/*  Los nombres de campo de una muestra de registros, con en cuantos aparece
 *  cada uno. Sirve para armar el informe sobre lo que el dato TIENE y no sobre
 *  lo que uno supone que tiene. */
function camposDe(filas, tope) {
  const cuenta = Object.create(null);
  const muestra = filas.slice(0, tope || 400);
  for (const f of muestra) {
    if (!f || typeof f !== 'object') continue;
    for (const k of Object.keys(f)) cuenta[k] = (cuenta[k] || 0) + 1;
  }
  return Object.entries(cuenta)
    .sort((a, b) => b[1] - a[1])
    .map(([campo, n]) => ({ campo, en: n, de: muestra.length }));
}

/*  Cuenta valores distintos de un campo, para ver que tipos existen de verdad. */
function valoresDe(filas, campo, tope) {
  const cuenta = Object.create(null);
  for (const f of filas) {
    const v = f && f[campo];
    const k = (v === null || v === undefined || v === '') ? '(vacio)' : String(v);
    cuenta[k] = (cuenta[k] || 0) + 1;
  }
  return Object.entries(cuenta).sort((a, b) => b[1] - a[1]).slice(0, tope || 40)
    .map(([valor, n]) => ({ valor, n }));
}

/* ----------------------------------------------------------- DOTACION RRHH -- */

async function traerRRHH(svc, meses) {
  const cont = svc.getContainerClient(CONT_TALANA);
  const maestros = await leerJson(cont, 'talana/maestros.json');

  const out = { contenedor: CONT_TALANA, hay_maestros: !!maestros };
  if (!maestros) {
    out.motivo = 'no existe talana/maestros.json: el sincronizador todavia no lo escribio';
    return out;
  }

  const emps = (maestros.empleados && maestros.empleados.data) ||
               maestros.empleados || [];
  out.empleados_total = emps.length;
  out.empleados_campos = camposDe(emps);
  // Que estados existen, con su nombre real: "vigentes y no vigentes" se arma
  // sobre esto, no sobre un valor supuesto.
  for (const campo of ['employeeStatus', 'estado', 'activo', 'status']) {
    if (emps.some(e => e && campo in e)) out['valores_' + campo] = valoresDe(emps, campo);
  }
  // Fechas que permitirian reconstruir la dotacion MES A MES. Si no estan, la
  // dotacion historica no sale del snapshot y hay que decirlo.
  out.campos_fecha = (out.empleados_campos || [])
    .filter(c => /fecha|date|ingreso|termino|contrat/i.test(c.campo))
    .map(c => c.campo);
  out.empleados = emps;

  // Ausencias mes a mes: estan guardadas por mes, asi que 2026 sale completo.
  out.ausencias = [];
  for (const mes of meses) {
    const b = await leerJson(cont, 'talana/ausencias/' + mes + '.json');
    if (!b) { out.ausencias.push({ mes, hay: false }); continue; }
    const filas = Array.isArray(b.ausencias) ? b.ausencias : [];
    out.ausencias.push({
      mes, hay: true, total: filas.length,
      guardado: b._guardado || b.guardado || '',
      campos: camposDe(filas, 200),
      // El bloque guardado ya viene normalizado, asi que el campo NO se llama
      // igual que en la API de Talana. Se busca entre los que existen.
      campo_tipo: campoTipoAusencia(filas),
      tipos: valoresDe(filas, campoTipoAusencia(filas)),
      filas
    });
  }
  return out;
}

/*  Que prefijo leer: el que pidio el usuario con --icc=<prefijo>, o el que se
 *  encontro listando el contenedor. `--icc` a secas llega como true, que NO es
 *  un prefijo: si se pasara tal cual, la clave del blob quedaria "true2026-01".
 *  Se normaliza la barra final, porque la clave se arma concatenando. */
function prefijoICC(pedido, hallado) {
  const p = typeof pedido === 'string' && pedido ? pedido : (hallado || '');
  if (!p) return '';
  return /\/$/.test(p) ? p : p + '/';
}

/*  La flota propia: las patentes que viajan CON capacidad, agregadas por
 *  patente y ordenadas por lo que movieron. Una patente sin capacidad es de un
 *  tercero y queda fuera. */
function flotaDe(filasPatenteMes) {
  const flota = Object.create(null);
  for (const r of filasPatenteMes || []) {
    if (!r || !r.capacidad) continue;
    const f = flota[r.patente] || (flota[r.patente] = {
      patente: r.patente, capacidad: r.capacidad, razonSocial: r.razonSocial,
      operaciones: 0, pallets: 0, meses: 0
    });
    f.operaciones += r.operaciones || 0;
    f.pallets += r.pallets || 0;
    f.meses++;
  }
  return Object.values(flota).sort((x, y) => y.pallets - x.pallets ||
                                             (x.patente < y.patente ? -1 : 1));
}

/*  Cual de los nombres posibles trae el tipo de ausencia. Devuelve el primero
 *  que EXISTE en las filas, no el primero de la lista. */
function campoTipoAusencia(filas) {
  const cand = ['permissionTypeName', 'tipoAusencia', 'tipo', 'permissionType',
                'nombreTipo', 'glosa'];
  for (const c of cand) if (filas.some(f => f && f[c] != null && f[c] !== '')) return c;
  return null;
}

/* ------------------------------------------------------ CARGA DE CAMIONES -- */

/*  Mes por mes, para no tener el anio entero en memoria: un anio de
 *  operaciones son ~180 mil filas. Se agrega al vuelo y se suelta el mes. */
async function traerCamiones(svc, meses) {
  const { cold, tr } = cargarOps();
  const cont = cold.hayStorage() ? cold.getContainer() : svc.getContainerClient(CONT_OPS);
  const porMes = [], porPatente = Object.create(null);
  const sinPatente = { filas: 0, pallets: 0 };

  for (const mes of meses) {
    const desde = mes + '-01', hasta = ultimoDia(mes);
    let filas = [];
    try {
      const r = await cold.leerRango(cont, desde, hasta, { sinRl: true });
      filas = r.ops || [];
    } catch (e) {
      porMes.push({ mes, error: (e.message || '').slice(0, 200) });
      continue;
    }
    // Deduplicar por nroPedido: un documento se archiva en varios dias.
    const visto = Object.create(null);
    const unicas = [];
    for (const f of filas) {
      const id = String(f.nroPedido == null ? '' : f.nroPedido);
      if (id) { if (visto[id]) continue; visto[id] = 1; }
      unicas.push(f);
    }

    const m = { mes, operaciones: 0, pallets: 0, patentes: 0, capacidadOfrecida: 0 };
    const patentesMes = Object.create(null);
    for (const raw of unicas) {
      const d = fecha10(raw.fechaConfirmacion || raw.fechaDespacho || raw.fechaRequerida);
      if (!d || d < desde || d > hasta) continue;
      const v = tr.procesarViaje(raw);
      if (!v.patente) { sinPatente.filas++; sinPatente.pallets += v.cantidad; continue; }
      m.operaciones++;
      m.pallets += v.cantidad;
      if (v.capacidad) m.capacidadOfrecida += v.capacidad;
      patentesMes[v.patente] = 1;

      const k = v.patente + '|' + mes;
      const a = porPatente[k] || (porPatente[k] = {
        patente: v.patente, mes, chofer: v.chofer, razonSocial: v.razonSocial,
        capacidad: v.capacidad, operaciones: 0, pallets: 0, lineas: Object.create(null)
      });
      a.operaciones++;
      a.pallets += v.cantidad;
      a.lineas[v.linea] = (a.lineas[v.linea] || 0) + v.cantidad;
    }
    m.patentes = Object.keys(patentesMes).length;
    porMes.push(m);
  }

  //  La tabla de camiones del modulo no se exporta, asi que la flota propia se
  //  reconoce por la unica marca que SI viaja en la fila: la capacidad. Una
  //  patente de un tercero no la trae.
  const filasPat = Object.values(porPatente);
  const flota = flotaDe(filasPat);
  return {
    contenedor: CONT_OPS,
    porMes,
    porPatenteMes: filasPat,
    sinPatente,
    flota,
    patentes_distintas: new Set(filasPat.map(r => r.patente)).size,
    camiones_tabla: (tr.CAMIONES && Object.keys(tr.CAMIONES).length) || 0
  };
}

/* ------------------------------------------------------- EL HUECO DEL ICC -- */

/*  No se adivina el prefijo: se LISTA lo que hay en el contenedor de SAP y se
 *  informa. Si el prefijo cambio de nombre, esto lo muestra en vez de concluir
 *  que faltan todos los meses. */
async function medirICC(svc, meses) {
  const cont = svc.getContainerClient(CONT_SAP);
  const out = { contenedor: CONT_SAP, prefijos: [], meses: [] };
  try {
    for await (const p of cont.listBlobsByHierarchy('/')) {
      if (p.kind === 'prefix') out.prefijos.push(p.name);
      if (out.prefijos.length > 60) break;
    }
  } catch (e) {
    out.error = (e.message || '').slice(0, 200);
    return out;
  }
  // El prefijo de lineas de bodega, elegido entre los que EXISTEN.
  const cand = out.prefijos.find(p => /lineasbod/i.test(p));
  out.prefijo_lineas = cand || null;
  if (!cand) { out.motivo = 'no hay ningun prefijo que se parezca a lineasbod/'; return out; }

  for (const mes of meses) {
    let hay = false, bytes = 0;
    try {
      const props = await cont.getBlobClient(cand + mes + '.json').getProperties();
      hay = true; bytes = props.contentLength || 0;
    } catch (e) { if (!esNoExiste(e)) throw e; }
    out.meses.push({ mes, hay, bytes });
  }
  return out;
}

/*  Las lineas de bodega de verdad, agregadas. Son ~3,8 MB por mes, asi que se
 *  lee un mes, se agrega y se suelta: el anio entero nunca esta en memoria.
 *  No se asume como se llaman los campos: se buscan entre los que EXISTEN y se
 *  informa cual se uso, para que el numero sea auditable. */
function primerCampo(filas, cand) {
  for (const c of cand) if (filas.some(f => f && f[c] != null && f[c] !== '')) return c;
  return null;
}

function arregloDeLineas(b) {
  if (Array.isArray(b)) return { clave: '(raiz)', filas: b };
  for (const k of Object.keys(b || {})) {
    if (Array.isArray(b[k]) && b[k].length && typeof b[k][0] === 'object') {
      return { clave: k, filas: b[k] };
    }
  }
  return { clave: null, filas: [] };
}

/*  Que campo de la linea cumple cada papel. MEDIDO: en inventorygenexits/ la
 *  descripcion viene en ItemDescription y la bodega en WarehouseCode. La
 *  primera version de estas listas no los tenia y la corrida devolvio la
 *  descripcion vacia en las 40.635 filas, aunque backfill-sap.js los proyecta
 *  explicitamente. Los nombres de SAP se escriben como SAP los manda, no como
 *  uno se acuerda. */
function camposUsados(filas) {
  return {
    item: primerCampo(filas, ['ItemCode', 'itemCode', 'codigo', 'articulo', 'Item']),
    cant: primerCampo(filas, ['Quantity', 'cantidad', 'cant', 'qty', 'Cantidad']),
    bodega: primerCampo(filas, ['WarehouseCode', 'WhsCode', 'bodega', 'Warehouse', 'almacen']),
    desc: primerCampo(filas, ['ItemDescription', 'Dscription', 'ItemName', 'descripcion', 'nombre']),
    monto: primerCampo(filas, ['LineTotal', 'monto', 'total'])
  };
}

/*  Acumula las lineas de un mes sobre `acum`, con la llave articulo|mes.
 *  Devuelve cuantas filas entraron. Es la parte con reglas, asi que va aparte
 *  del acceso al storage para poder probarla. */
function acumularLineas(acum, filas, mes, u) {
  if (!u || !u.item || !u.cant) return 0;
  let n = 0;
  for (const f of filas || []) {
    if (!f) continue;
    const it = String(f[u.item] == null ? '' : f[u.item]).trim();
    if (!it) continue;
    const k = it + '|' + mes;
    const r = acum[k] || (acum[k] = {
      item: it, mes, descripcion: '', cantidad: 0, monto: 0, lineas: 0,
      bodegas: Object.create(null)
    });
    //  La descripcion se toma de la primera fila que SI la trae: una linea
    //  suelta sin descripcion no puede dejar al articulo sin nombre.
    if (!r.descripcion && u.desc && f[u.desc]) r.descripcion = String(f[u.desc]).slice(0, 60);
    const q = Number(f[u.cant]) || 0;
    r.cantidad += q;
    if (u.monto) r.monto += Number(f[u.monto]) || 0;
    if (u.bodega && f[u.bodega]) {
      const b = String(f[u.bodega]);
      r.bodegas[b] = (r.bodegas[b] || 0) + q;
    }
    r.lineas++;
    n++;
  }
  return n;
}

async function agregarICC(svc, meses, prefijo) {
  const cont = svc.getContainerClient(CONT_SAP);
  const out = { prefijo, meses: [], campos: null, usando: null, porItem: [] };
  const acum = Object.create(null);

  for (const mes of meses) {
    const b = await leerJson(cont, prefijo + mes + '.json');
    if (!b) { out.meses.push({ mes, hay: false }); continue; }
    const { clave, filas } = arregloDeLineas(b);
    if (!filas.length) { out.meses.push({ mes, hay: true, filas: 0, clave }); continue; }

    if (!out.campos) {
      out.campos = camposDe(filas, 500);
      out.clave_arreglo = clave;
      out.usando = camposUsados(filas);
    }
    const u = out.usando || {};
    if (!u.item || !u.cant) { out.meses.push({ mes, hay: true, filas: filas.length, sin_campos: true }); continue; }

    const n = acumularLineas(acum, filas, mes, u);
    out.meses.push({ mes, hay: true, filas: filas.length, usadas: n });
  }
  out.porItem = Object.values(acum);
  return out;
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
  const desde = String(o.desde || '2026-01');
  const hasta = String(o.hasta || '2026-12');
  if (!/^\d{4}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}$/.test(hasta)) {
    console.error('--desde y --hasta van como YYYY-MM.');
    return 1;
  }
  const salida = String(o.salida || 'data/excel-camila.json');
  const meses = mesesEntre(desde, hasta);

  const { BlobServiceClient } = require('@azure/storage-blob');
  const svc = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN);

  console.log('');
  console.log('EXTRACCION PARA EL EXCEL DE CAMILA  ·  ' + desde + '..' + hasta + '   (SOLO LEE)');

  console.log('');
  console.log('  1/3  dotacion RRHH (snapshot de Talana)');
  const rrhh = await traerRRHH(svc, meses);
  if (!rrhh.hay_maestros) {
    console.log('       OJO: ' + rrhh.motivo);
  } else {
    console.log('       ' + mil(rrhh.empleados_total) + ' empleados en el snapshot');
    console.log('       campos de fecha disponibles: ' +
      (rrhh.campos_fecha.length ? rrhh.campos_fecha.join(', ') : 'NINGUNO'));
    if (!rrhh.campos_fecha.length)
      console.log('       (sin fechas de ingreso/termino la dotacion MES A MES no sale del snapshot)');
    const conAus = rrhh.ausencias.filter(a => a.hay);
    console.log('       ausencias: ' + conAus.length + ' de ' + meses.length +
                plural(meses.length, ' mes', ' meses') + ' con bloque guardado, ' +
                mil(conAus.reduce((s, a) => s + a.total, 0)) + ' registros');
    const tipos = Object.create(null);
    conAus.forEach(a => a.tipos.forEach(t => { tipos[t.valor] = (tipos[t.valor] || 0) + t.n; }));
    const lista = Object.entries(tipos).sort((a, b) => b[1] - a[1]).slice(0, 12);
    if (lista.length) {
      console.log('       tipos de ausencia encontrados:');
      lista.forEach(([t, n]) => console.log('         ' + String(n).padStart(6) + '  ' + t));
    }
  }

  console.log('');
  console.log('  2/3  carga de camiones (cold store de operaciones)');
  const camiones = await traerCamiones(svc, meses);
  const tot = camiones.porMes.reduce((s, m) => s + (m.operaciones || 0), 0);
  const pal = camiones.porMes.reduce((s, m) => s + (m.pallets || 0), 0);
  console.log('       ' + mil(tot) + ' operaciones con patente, ' + mil(pal) + ' pallets');
  console.log('       ' + camiones.porPatenteMes.length + ' cruces patente-mes');
  if (camiones.sinPatente.filas)
    console.log('       ' + mil(camiones.sinPatente.filas) + ' operaciones SIN patente (' +
                mil(camiones.sinPatente.pallets) + ' pallets): no entran al informe de camiones');
  const malos = camiones.porMes.filter(m => m.error);
  malos.forEach(m => console.log('       OJO ' + m.mes + ': ' + m.error));

  console.log('');
  console.log('  3/3  hueco del ICC (lineas de bodega extraidas de SAP)');
  const icc = await medirICC(svc, meses);
  if (icc.error) {
    console.log('       OJO: ' + icc.error);
  } else if (!icc.prefijo_lineas) {
    console.log('       ' + icc.motivo);
    console.log('       prefijos que SI existen: ' + icc.prefijos.join(' '));
  } else {
    const con = icc.meses.filter(m => m.hay).map(m => m.mes);
    const sin = icc.meses.filter(m => !m.hay).map(m => m.mes);
    console.log('       prefijo: ' + icc.prefijo_lineas);
    console.log('       CON datos (' + con.length + '): ' + (con.join(' ') || '-'));
    console.log('       FALTAN  (' + sin.length + '): ' + (sin.join(' ') || '-'));
    if (sin.length)
      console.log('       ~' + Math.round(sin.length * 15) + ' minutos de extraccion contra SAP de produccion');
  }

  //  Las lineas de verdad solo se leen si se piden: son ~3,8 MB por mes.
  let iccDetalle = null;
  if (o.icc) {
    //  MEDIDO el 15-12-2026: lineasbod/ NO es consumo de componentes. Trae un
    //  solo ItemCode, 11111111110, que es el pallet rojo, con tipo/desde/hacia:
    //  son los movimientos de bin del pallet, la extraccion de M3DATA. El
    //  consumo de tablas, tacos, clavos y pintura no esta en ese prefijo. Por
    //  eso el prefijo se pasa por parametro: para poder apuntar al que sea sin
    //  volver a suponer que el nombre dice lo que hay adentro.
    const pref = prefijoICC(o.icc, icc.prefijo_lineas);
    if (!pref) {
      console.log('       no hay prefijo que leer; pasa --icc=<prefijo>/');
    } else {
    console.log('');
    console.log('[4/4] leyendo y agregando el prefijo ' + pref);
    iccDetalle = await agregarICC(svc, meses, pref);
    console.log('       arreglo: ' + (iccDetalle.clave_arreglo || '-'));
    console.log('       campos usados: ' + JSON.stringify(iccDetalle.usando || {}));
    if (iccDetalle.campos) {
      console.log('       campos que trae la linea:');
      for (const c of iccDetalle.campos.slice(0, 40))
        console.log('         ' + c.campo.padEnd(22) + c.en + ' de ' + c.de + ' filas');
    }
    for (const m of iccDetalle.meses)
      console.log('       ' + m.mes + '  filas=' + (m.filas == null ? '-' : m.filas) +
                  '  usadas=' + (m.usadas == null ? '-' : m.usadas) +
                  (m.sin_campos ? '  OJO: no se reconocio item/cantidad' : ''));
    const porItem = Object.create(null);
    for (const r of iccDetalle.porItem)
      porItem[r.item] = (porItem[r.item] || 0) + r.cantidad;
    const top = Object.keys(porItem).sort((x, y) => porItem[y] - porItem[x]).slice(0, 25);
    console.log('       items con mas movimiento en el anio:');
    for (const it of top) {
      const d = (iccDetalle.porItem.find(r => r.item === it && r.descripcion) || {}).descripcion || '';
      console.log('         ' + it.padEnd(22) + String(Math.round(porItem[it])).padStart(12) +
                  (d ? '   ' + d : ''));
    }
    console.log('       items distintos: ' + Object.keys(porItem).length);
    if (Object.keys(porItem).length <= 2) {
      console.log('       OJO: con uno o dos items esto NO es consumo de');
      console.log('            componentes, es el movimiento de un articulo.');
    }
    }
  } else if (!o.icc) {
    console.log('       (las lineas no se leyeron: agrega --icc para bajarlas y agregarlas)');
  }

  const payload = {
    _que_es: 'Insumo para el Excel 2026 de Camila. Lo generó scripts/extraer-excel-camila.js, que SOLO LEE.',
    generado: new Date().toISOString(),
    rango: { desde, hasta, meses },
    rrhh, camiones, icc, iccDetalle
  };
  fs.mkdirSync(path.dirname(salida), { recursive: true });
  fs.writeFileSync(salida, JSON.stringify(payload));
  console.log('');
  console.log('  escrito ' + salida + '  (' + mil(fs.statSync(salida).size) + ' bytes)');
  console.log('');
  return 0;
}

if (require.main === module) {
  main().then(c => process.exit(c)).catch(e => { console.error(e && e.message ? e.message : e); process.exit(1); });
}

module.exports = {
  main, mesesEntre, ultimoDia, esNoExiste, fecha10, camposDe, valoresDe, num,
  campoTipoAusencia, primerCampo, arregloDeLineas, flotaDe, prefijoICC,
  acumularLineas, camposUsados
};
