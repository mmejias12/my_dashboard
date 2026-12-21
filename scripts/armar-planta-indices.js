#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/armar-planta-indices.js
 *
 *  SOLO LEE los dos Excel de SAP que deja Marcelo y escribe UN JSON compacto.
 *  No toca SAP, ni Redlink, ni el storage.
 *
 *  PARA QUE EXISTE
 *  Marcelo deja la continuidad de dos informes de SAP en su carpeta. De ahi
 *  salen los tres indices que definio:
 *
 *    ICC = piezas de madera cambiadas / produccion (incluye rechazo)
 *          Las cinco piezas: tabla superficie, tabla traviesa, tabla piso,
 *          taco chico y taco grande.
 *    IUC = (rollo chico x 300 + rollo mediano x 300 + rollo grande x 225)
 *          / produccion. Los multiplicadores son las unidades por rollo y
 *          salen de la propia descripcion del articulo en SAP.
 *    IUP = pallets pintados / litros de tinta roja.  OJO: va al reves que los
 *          otros dos. Mas alto es mejor.
 *
 *  POR QUE UN JSON Y NO EL EXCEL DIRECTO
 *  El informe de OT son 32 MB y 225.283 filas. Servirlo a la pagina seria 32 MB
 *  por visita y el lector de Excel del navegador se ahoga. Este script lo agrega
 *  a dia y planta: del orden de tres mil filas, que la pagina lee de una.
 *  Medido: leer el Excel toma 14,6 s y 1,35 GB de memoria. Si el Node de la
 *  maquina se queda corto, correrlo con
 *      node --max-old-space-size=3000 scripts/armar-planta-indices.js
 *
 *  LA CONTINUIDAD LLEGA EN ARCHIVOS SEPARADOS, NO EN EL MISMO
 *  Lo acordado era que Marcelo dejara los dias nuevos en el MISMO archivo. No
 *  es lo que pasa: deja un archivo aparte con los dias nuevos al lado del
 *  historico. Asi que este script lee TODOS los .xlsx de cada tipo que haya en
 *  la carpeta, del mas nuevo al mas viejo, y los fusiona.
 *
 *  LA REGLA DE LA FUSION, MEDIDA SOBRE LOS ARCHIVOS REALES (18-dic-2026)
 *  Los archivos se traslapan y el nuevo NO es solo "dias que faltaban":
 *    - 2026-12-15 trae 242 lineas en el incremental y 221 en el historico; el
 *      historico se extrajo a mitad del dia.
 *    - 12 de las 18 OT comunes tienen 10 lineas en el historico y 12 en el
 *      incremental, y las 10 del historico estan IGUALES en el incremental,
 *      con las mismas cantidades. El nuevo es un superconjunto del viejo.
 *  De ahi la regla: se deduplica POR OT y gana el archivo mas nuevo que la
 *  tenga; todas las lineas de una OT salen de UN solo archivo.
 *    - Sumar las dos versiones duplicaria las 10 lineas comunes.
 *    - Quedarse con el historico perderia las 2 lineas nuevas.
 *    - Reemplazar POR DIA perderia datos: el incremental no trae 14 de las 30
 *      OT que el historico tiene en 2026-12-15.
 *  Lo mismo en el informe de inspeccion, deduplicando por Num_Transferencia:
 *  las 20 transferencias comunes coinciden exactas en cantidad, dia y origen, y
 *  el incremental no trae 6 de las 24 del historico en 2026-12-15.
 *
 *  UNA TRANSFERENCIA DE INSPECCION SE CUENTA UNA VEZ, NO POR LINEA
 *  El informe de inspeccion repite la transferencia una vez por cada linea de
 *  componente: entre 2 y 9 filas por transferencia, 3,57 en promedio. Sumar
 *  Cant_Transferida por fila daba 13.580.844 pallets cuando son 3.803.187.
 *  Medido: ninguna transferencia tiene cantidades distintas entre sus filas, ni
 *  mas de un dia, ni mas de un origen, asi que Num_Transferencia identifica la
 *  transferencia sin ambiguedad.
 *
 *  PRODUCCION SE CUENTA POR OT, NO POR LINEA
 *  `Cantidad Planificada` es de la OT y se REPITE en cada linea de componente.
 *  Sumarla por linea la multiplicaria por la cantidad de componentes: una OT de
 *  320 pallets con 8 componentes daria 2.560. Se cuenta una vez por numero de
 *  documento.
 *
 *  LO QUE NO SALE: el informe trae `Nombre Operario` y `Codigo Operario`, que es
 *  el RUT. Ninguno de los dos entra al JSON. La pagina queda abierta a todo
 *  usuario autenticado y eso es nomina.
 *
 *  DECISIONES TOMADAS A FALTA DE CONFIRMACION DE MARCELO, y declaradas en el
 *  propio JSON para que la pagina las muestre:
 *    - Los clavos tienen DOS codigos por calibre, el normal y uno con "R". Se
 *      cuentan los dos. Medido: los "R" son 11,3 de los 14,5 millones de clavos
 *      (78%); excluirlos baja el IUC de ~17 a ~4.
 *    - La tinta cambio de codigo en abril de 2026: hasta marzo 48114211110
 *      (TINTA ROJA DILUIDA) y desde abril 47114211110 (TINTA PALLETS ROJO),
 *      con marzo de transicion. Se suman como litros equivalentes. Si un litro
 *      de diluida no rinde lo mismo, no se pueden sumar y el IUP cambia.
 *
 *  Uso:
 *    npm i xlsx --no-save
 *    node scripts/armar-planta-indices.js
 *    node scripts/armar-planta-indices.js --carpeta="C:\...\carpeta de Marcelo"
 *    node scripts/armar-planta-indices.js --solo-leer     (no escribe nada)
 * ------------------------------------------------------------------------- */
'use strict';

const fs = require('fs');
const path = require('path');

const mil = n => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/*  Campos que NO pueden viajar al JSON. Se comprueba sobre el resultado ya
 *  armado y, si aparece uno, el script se detiene sin escribir nada. */
const PROHIBIDOS = ['Nombre Operario', 'Código Operario', 'Codigo Operario',
                    'operario', 'rut', 'Nombre_Operario'];

/*  La OT padre dice en que planta se hizo. No se deduce de la bodega del
 *  componente: una OT de Talca puede consumir de una bodega de transito. */
const PLANTA_REP = {
  'REP-PAL-ROJOS': 'Santiago',
  'REP-PAL-ROJOS-PLANTA2': 'Santiago P2',
  'REP-PAL-ROJOS-TALCA': 'Talca'
};
const PLANTA_PIN = {
  'PIN-PAL-ROJOS': 'Santiago',
  'PIN-PAL-ROJOS-TALCA': 'Talca'
};
const PLANTA_INSP = {
  'INSP-PAL-ROJOS': 'Santiago'
};

/*  Las cinco piezas del ICC, con el nombre con que las pidio Marcelo. */
const MADERA = {
  '21111111110': 'tabla superficie',
  '21112111110': 'tabla traviesa',
  '21111611110': 'tabla piso',
  '22112411110': 'taco chico',
  '22112811110': 'taco grande'
};

/*  Los clavos, con las unidades por rollo que dice la descripcion del articulo
 *  en SAP: "ROLLO CLAVO CHICO 2.2 x 40 x 300 UNDS". Dos codigos por calibre. */
const CLAVO = {
  '30113911110': { calibre: 'chico',    unidades: 300 },
  '30113901110': { calibre: 'chico',    unidades: 300 },
  '30114011110': { calibre: 'mediano',  unidades: 300 },
  '30114001110': { calibre: 'mediano',  unidades: 300 },
  '30114111110': { calibre: 'grande',   unidades: 225 },
  '30114101110': { calibre: 'grande',   unidades: 225 }
};

/*  La tinta roja, los dos codigos. */
const TINTA = ['47114211110', '48114211110'];

/* ------------------------------------------------------------ utilidades -- */

/*  Las fechas llegan de DOS formas segun como Marcelo exporte el informe, y hay
 *  que aguantar las dos en el mismo lote:
 *    - el historico las trae como texto dd/mm/aaaa  ("17/07/2023")
 *    - el incremental las trae como numero de serie de Excel  (46371)
 *  Costo de no verlo: el incremental entero se descarta por "sin fecha", y como
 *  la fusion ya le habia dado sus OT, esos dias se PIERDEN en vez de quedarse
 *  con la version vieja. Paso de verdad la primera vez que se corrio.
 *
 *  El serial cuenta dias desde el 30-12-1899 y se arma en UTC a proposito: con
 *  setDate local, los 8 cambios de hora de Chile entre 2024 y 2027 corren la
 *  fecha un dia.
 *  La reja de 20000 a 60000 (1954 a 2064) es para que una cantidad nunca se lea
 *  como fecha: sin ella, un stock de 1.854 se convertiria en una fecha de 1905.
 *  Lo que no entre en ninguna de las dos formas NO se adivina. */
function fechaIso(v) {
  const s = String(v == null ? '' : v).trim();
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return m[3] + '-' + m[2] + '-' + m[1];
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    const n = Number(s.replace(',', '.'));
    if (Number.isFinite(n) && n >= 20000 && n <= 60000) {
      return new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000)
             .toISOString().slice(0, 10);
    }
  }
  return '';
}

/*  Los numeros pueden venir con coma decimal. Lo que no sea numero vale 0, no
 *  NaN: un NaN se propaga y deja el indice entero en blanco. */
function num(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/*  Para los campos que ya vienen como numero de Excel, sin separadores. */
function numCrudo(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : num(v);
}

/* --------------------------------------------------------- el agregado -- */

function nuevoDia(dia, planta) {
  return {
    dia: dia, planta: planta,
    produccion: 0, maderas: {}, piezas: 0,
    rollos: {}, clavos: 0,
    pintados: 0, litros: 0,
    inspeccionados: 0
  };
}

/*  Agrega una linea del informe de OT sobre el acumulado. Devuelve:
 *    'ok'        la linea entro
 *    'fuera'     la OT no es de reparacion, pintura ni inspeccion de pallet
 *                rojo. Es lo normal: el informe trae tambien pallet blanco.
 *    'sin-fecha' la OT SI es del alcance pero no se pudo leer su fecha. Esto no
 *                es normal y no puede tratarse igual que 'fuera': con la fusion
 *                por OT, una linea que no entra aqui se lleva consigo los datos
 *                que el archivo mas viejo si tenia. Por eso van separadas. */
function sumarLineaOt(acum, fila, vistos) {
  const padre = String(fila.padre || '');
  const planta = PLANTA_REP[padre] || PLANTA_PIN[padre] || PLANTA_INSP[padre] || null;
  if (!planta) return 'fuera';
  const dia = fechaIso(fila.cierre) || fechaIso(fila.inicio);
  if (!dia) return 'sin-fecha';

  const k = dia + '|' + planta;
  const a = acum[k] || (acum[k] = nuevoDia(dia, planta));

  //  La produccion se cuenta UNA vez por OT: la cantidad planificada se repite
  //  en cada linea de componente.
  const doc = String(fila.doc == null ? '' : fila.doc);
  if (doc && !vistos[doc]) {
    vistos[doc] = 1;
    const plan = numCrudo(fila.plan);
    if (PLANTA_REP[padre]) a.produccion += plan;
    else if (PLANTA_PIN[padre]) a.pintados += plan;
    else if (PLANTA_INSP[padre]) a.inspeccionados += plan;
  }

  const comp = String(fila.comp || '');
  const cons = numCrudo(fila.consumido);

  if (PLANTA_REP[padre] && MADERA[comp]) {
    const p = MADERA[comp];
    a.maderas[p] = (a.maderas[p] || 0) + cons;
    a.piezas += cons;
  }
  if (PLANTA_REP[padre] && CLAVO[comp]) {
    const c = CLAVO[comp];
    a.rollos[c.calibre] = (a.rollos[c.calibre] || 0) + cons;
    a.clavos += cons * c.unidades;
  }
  if (PLANTA_PIN[padre] && TINTA.indexOf(comp) >= 0) {
    a.litros += cons;
  }
  return 'ok';
}

/*  Los tres indices de un acumulado ya sumado. Se devuelven como null cuando el
 *  denominador es cero: un indice con denominador cero NO es cero, es que no se
 *  puede calcular, y mostrarlo como 0 haria pensar que no se gasto nada. */
function indicesDe(t) {
  const prod = Number(t && t.produccion) || 0;
  const lit = Number(t && t.litros) || 0;
  return {
    icc: prod ? (Number(t.piezas) || 0) / prod : null,
    iuc: prod ? (Number(t.clavos) || 0) / prod : null,
    iup: lit ? (Number(t.pintados) || 0) / lit : null
  };
}

/*  Suma varios dias en un solo total, para el resumen del rango. */
function totalizar(dias) {
  const t = nuevoDia('', '');
  for (const d of (dias || [])) {
    if (!d) continue;
    t.produccion += d.produccion || 0;
    t.piezas += d.piezas || 0;
    t.clavos += d.clavos || 0;
    t.pintados += d.pintados || 0;
    t.litros += d.litros || 0;
    t.inspeccionados += d.inspeccionados || 0;
    for (const k of Object.keys(d.maderas || {})) t.maderas[k] = (t.maderas[k] || 0) + d.maderas[k];
    for (const k of Object.keys(d.rollos || {})) t.rollos[k] = (t.rollos[k] || 0) + d.rollos[k];
  }
  return t;
}

function camposProhibidos(obj, prohibidos) {
  const lista = prohibidos || PROHIBIDOS;
  const malos = [];
  const visto = new Set();
  (function hurgar(v) {
    if (v === null || typeof v !== 'object') return;
    if (visto.has(v)) return;
    visto.add(v);
    if (Array.isArray(v)) { for (const x of v) hurgar(x); return; }
    for (const k of Object.keys(v)) {
      if (lista.indexOf(k) >= 0 && malos.indexOf(k) < 0) malos.push(k);
      hurgar(v[k]);
    }
  })(obj);
  return malos;
}

/* ------------------------------------------------------------------ io --- */

/*  Clasifica un nombre de archivo en 'ot', 'insp' o null. El informe de OT se
 *  reconoce por "asiento" junto a "OT", y el de inspeccion por "inspec". Se
 *  prueba PRIMERO el de OT: "Informe de Inspeccion con OT ..." tambien dice OT,
 *  pero no dice asiento, asi que no colisionan.
 *  OJO con la tilde: Marcelo manda "Inspección" en unos archivos e "Inspeccion"
 *  en otros. La comparacion se hace sobre el nombre sin tildes para que los dos
 *  entren. */
function sinTildes(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function tipoDeArchivo(nombre) {
  const n = sinTildes(nombre);
  if (!/\.xlsx$/i.test(n) || /^~\$/.test(n)) return null;
  if (/OT[\s_].*asiento|asiento.*OT/i.test(n)) return 'ot';
  if (/inspec/i.test(n)) return 'insp';
  return null;
}

/*  El ultimo dia que cubre un archivo, sacado de su propio nombre. Marcelo los
 *  nombra con el rango: "... 15122026 al 18122026.xlsx" cubre hasta el 18 de
 *  diciembre de 2026. Se toma la ULTIMA fecha ddmmaaaa del nombre.
 *  Devuelve un numero comparable (aaaammdd) o 0 si el nombre no trae fecha. */
function hastaDelNombre(nombre) {
  const n = sinTildes(nombre);
  const todas = n.match(/\b(\d{2})(\d{2})(20\d{2})\b/g);
  if (!todas || !todas.length) return 0;
  const u = /^(\d{2})(\d{2})(20\d{2})$/.exec(todas[todas.length - 1]);
  const dd = Number(u[1]), mm = Number(u[2]), aaaa = Number(u[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return 0;
  return aaaa * 10000 + mm * 100 + dd;
}

/*  TODOS los Excel de cada tipo que haya en la carpeta, ordenados del que cubre
 *  hasta mas adelante al que cubre hasta mas atras. El orden ES la regla: la
 *  fusion le da cada OT al PRIMER archivo de la lista que la tenga.
 *
 *  POR QUE EL NOMBRE Y NO LA FECHA DE MODIFICACION
 *  La carpeta esta en OneDrive y una resincronizacion le cambia la fecha de
 *  modificacion a cualquier archivo. Si el historico quedara con fecha mas nueva
 *  que el incremental, le ganaria las OT del traslape y los dias compartidos
 *  volverian cortados, sin que nada falle. El rango del nombre lo escribe la
 *  propia exportacion de SAP y no se mueve.
 *  La fecha de modificacion queda de desempate, para un archivo sin rango en el
 *  nombre.
 *  Se devuelve tambien lo que no se pudo clasificar, para avisarlo en vez de
 *  dejarlo fuera en silencio: un archivo renombrado seria un dia perdido. */
function elegirArchivos(carpeta) {
  const hay = fs.readdirSync(carpeta)
    .filter(f => /\.xlsx$/i.test(f) && !/^~\$/.test(f))
    .map(f => ({ f: f, t: fs.statSync(path.join(carpeta, f)).mtimeMs,
                 hasta: hastaDelNombre(f), tipo: tipoDeArchivo(f) }))
    .sort((a, b) => (b.hasta - a.hasta) || (b.t - a.t));
  return {
    ot:   hay.filter(x => x.tipo === 'ot').map(x => path.join(carpeta, x.f)),
    insp: hay.filter(x => x.tipo === 'insp').map(x => path.join(carpeta, x.f)),
    sinClasificar: hay.filter(x => x.tipo === null).map(x => x.f),
    todos: hay.map(x => x.f)
  };
}

/*  El corazon de la fusion. `dueno` recuerda que archivo se quedo con cada
 *  clave. Recorriendo los archivos del mas nuevo al mas viejo, el primero que
 *  pide una clave se la queda y los siguientes quedan fuera; dentro del MISMO
 *  archivo la misma clave se sigue aceptando, porque una OT tiene muchas lineas.
 *  Sin clave devuelve false: una fila que no se puede identificar tampoco se
 *  puede deduplicar, y meterla a ciegas es exactamente el duplicado que esto
 *  evita. Esas filas se cuentan aparte y se avisan. */
function reclamar(dueno, clave, idx) {
  const k = String(clave == null ? '' : clave).trim();
  if (!k) return false;
  if (dueno[k] === undefined) { dueno[k] = idx; return true; }
  return dueno[k] === idx;
}

/*  Una fila del informe de inspeccion sobre el acumulado de origenes. La
 *  cantidad se suma UNA vez por transferencia, no por fila: el informe repite
 *  la transferencia por cada linea de componente. `vistasTr` lleva las
 *  transferencias ya contadas. Devuelve 'nueva', 'repetida' o '' si no sirve. */
function sumarTransferencia(origenes, fila, vistasTr) {
  const dia = fechaIso(fila.fechaEntrada) || fechaIso(fila.fecha);
  const org = String(fila.origen == null ? '' : fila.origen).trim();
  if (!dia || !org) return '';
  const tr = String(fila.transferencia == null ? '' : fila.transferencia).trim();
  if (tr && vistasTr[tr]) return 'repetida';
  if (tr) vistasTr[tr] = 1;
  const k = dia + '|' + org;
  if (!origenes[k]) origenes[k] = { dia: dia, origen: org,
                                    tipo: String(fila.tipo || ''), pallets: 0, docs: 0 };
  origenes[k].pallets += numCrudo(fila.cantidad);
  origenes[k].docs++;
  return 'nueva';
}

/*  Lee una hoja como lista de objetos usando la fila 1 como encabezado. Se usa
 *  `dense` porque con 225 mil filas la forma normal arma un objeto por celda. */
function leerHoja(XLSX, archivo) {
  const wb = XLSX.readFile(archivo, { dense: true, cellStyles: false, cellHTML: false });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(ws, { defval: null, raw: true });
}

function args(argv) {
  const o = {};
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) o[m[1]] = m[2] === undefined ? true : m[2];
  }
  return o;
}

function main(argv) {
  const o = args(argv || process.argv.slice(2));
  /*  Por defecto, la carpeta compartida donde Marcelo deja los informes. Antes
   *  se esperaba que los dejara en M3DATA\\Planta y en el mismo archivo; no es
   *  lo que hace, asi que el defecto apunta a su carpeta y se leen todos los
   *  archivos que haya. Con --carpeta=<ruta> se puede apuntar a otra. */
  const carpeta = path.resolve(String(o.carpeta ||
    'C:/Users/dell/REDTEC SOCIEDAD ANONIMA/Marcelo Mes\u00edas - Informe de producci\u00f3n de sap OT_Inspecci\u00f3n'));
  const salida = path.resolve(String(o.salida || 'data/planta-indices.json'));

  if (!fs.existsSync(carpeta)) {
    console.error('No existe la carpeta ' + carpeta + '\nPasa --carpeta=<ruta>.');
    process.exit(2);
  }
  let XLSX;
  try { XLSX = require('xlsx'); }
  catch (e) {
    console.error('Falta la libreria para leer Excel. Corre:  npm i xlsx --no-save');
    process.exit(2);
  }

  const arch = elegirArchivos(carpeta);
  console.log('');
  console.log('INDICES DE PLANTA   (SOLO LEE)');
  console.log('');
  console.log('  carpeta  ' + carpeta);
  if (!arch.ot.length) {
    console.error('No se encontro ningun informe de OT con asientos en la carpeta.');
    console.error('Archivos vistos: ' + arch.todos.join(' | '));
    process.exit(3);
  }
  console.log('  informes de OT          ' + arch.ot.length +
              '   (ordenados por el rango de su nombre, el mas reciente primero)');
  arch.ot.forEach((a, i) => console.log('    ' + (i + 1) + '. ' + path.basename(a)));
  console.log('  informes de inspeccion  ' + arch.insp.length);
  arch.insp.forEach((a, i) => console.log('    ' + (i + 1) + '. ' + path.basename(a)));
  if (!arch.insp.length) console.log('    (ninguno; se omite el origen de los inspeccionados)');
  if (arch.sinClasificar.length) {
    console.log('');
    console.log('  AVISO: hay .xlsx en la carpeta que no se reconocen como informe de OT');
    console.log('  ni de inspeccion, asi que NO se leyeron. Si alguno trae dias nuevos,');
    console.log('  se estan perdiendo:');
    for (const f of arch.sinClasificar) console.log('    ' + f);
  }

  //  ----- informes de OT, fusionados por numero de documento ----------------
  const acum = Object.create(null);
  const vistos = Object.create(null);     //  produccion una vez por OT
  const duenoOt = Object.create(null);    //  cada OT pertenece a un solo archivo
  const porArchivoOt = [];
  let usadas = 0, totalFilasOt = 0, sinDoc = 0, desplazadas = 0, sinFecha = 0;
  const padresFuera = Object.create(null);
  const otSinFecha = Object.create(null);

  console.log('');
  for (let i = 0; i < arch.ot.length; i++) {
    const a = arch.ot[i];
    console.log('  leyendo ' + path.basename(a) + '…');
    const t0 = Date.now();
    const filas = leerHoja(XLSX, a);
    totalFilasOt += filas.length;
    let propias = 0, ajenas = 0, usadasAqui = 0, sinFechaAqui = 0;
    for (const f of filas) {
      const doc = f['Número de documento'];
      if (doc == null || String(doc).trim() === '') { sinDoc++; continue; }
      if (!reclamar(duenoOt, doc, i)) { ajenas++; desplazadas++; continue; }
      propias++;
      const r = sumarLineaOt(acum, {
        padre: f['Artículo Padre'], doc: doc,
        plan: f['Cantidad Planificada'], cierre: f['Fecha de cierre'],
        inicio: f['Fecha de inicio'], comp: f['Componente'],
        consumido: f['Cantidad Consumida']
      }, vistos);
      if (r === 'ok') { usadas++; usadasAqui++; }
      else if (r === 'sin-fecha') {
        sinFecha++; sinFechaAqui++;
        const k = path.basename(a);
        (otSinFecha[k] = otSinFecha[k] || []).push(String(doc));
      } else {
        const p = String(f['Artículo Padre'] || '(vacio)');
        padresFuera[p] = (padresFuera[p] || 0) + 1;
      }
    }
    porArchivoOt.push({ archivo: path.basename(a), filas: filas.length,
                        propias: propias, desplazadas: ajenas, usadas: usadasAqui,
                        sin_fecha: sinFechaAqui });
    console.log('    ' + mil(filas.length) + ' filas en ' + ((Date.now() - t0) / 1000).toFixed(1) +
                's   ·   suyas ' + mil(propias) + '   ·   ya traidas por un archivo mas nuevo ' +
                mil(ajenas) + '   ·   usadas ' + mil(usadasAqui) +
                (sinFechaAqui ? '   ·   SIN FECHA ' + mil(sinFechaAqui) : ''));
  }

  /*  Un archivo que se queda con OT y despues no aporta ninguna linea no es un
   *  archivo vacio: le quito esas OT al archivo mas viejo, que si las tenia. Es
   *  perdida de datos, no un hueco. Se detiene antes de escribir. */
  const mudos = porArchivoOt.filter(x => x.propias > 0 && x.usadas === 0);
  if (mudos.length) {
    console.error('');
    console.error('SE DETUVO: hay archivos que se quedaron con OT y no aportaron ninguna linea.');
    console.error('Como la fusion le da cada OT a un solo archivo, esas OT quedan fuera del');
    console.error('resultado aunque el archivo mas viejo si las tenga. Antes de escribir hay');
    console.error('que entender por que ese archivo no se pudo leer:');
    for (const m of mudos) console.error('  ' + m.archivo + '   filas ' + mil(m.filas) +
                                         '   suyas ' + mil(m.propias) + '   usadas 0');
    process.exit(5);
  }
  if (sinFecha) {
    console.error('');
    console.error('SE DETUVO: ' + mil(sinFecha) + ' lineas son de una OT del alcance (reparacion,');
    console.error('pintura o inspeccion de pallet rojo) pero no se pudo leer su fecha, asi que');
    console.error('no se pueden ubicar en ningun dia. Con la fusion por OT eso no deja un hueco:');
    console.error('borra lo que el archivo mas viejo si tenia de esa OT.');
    for (const k of Object.keys(otSinFecha)) {
      const l = otSinFecha[k];
      console.error('  ' + k + ': ' + mil(l.length) + ' lineas, OT ' +
                    l.slice(0, 5).join(', ') + (l.length > 5 ? '…' : ''));
    }
    console.error('Revisa el formato de "Fecha de cierre" y "Fecha de inicio" en ese archivo.');
    process.exit(6);
  }
  console.log('');
  console.log('  OT distintas: ' + mil(Object.keys(duenoOt).length) +
              '   ·   lineas usadas: ' + mil(usadas) +
              '   ·   fuera del alcance: ' +
              mil(totalFilasOt - usadas - desplazadas - sinDoc - sinFecha));
  if (sinDoc) {
    console.log('  AVISO: ' + mil(sinDoc) + ' filas sin numero de documento quedaron fuera.');
    console.log('  Sin ese numero no se pueden deduplicar entre archivos y meterlas a ciegas');
    console.log('  duplicaria consumo en los dias que se traslapan.');
  }

  //  ----- informe de inspeccion, fusionado por numero de transferencia ------
  //  El origen de los pallets inspeccionados. No entra en ningun indice: es
  //  contexto de donde vuelven los pallets.
  const origenes = Object.create(null);
  const duenoTr = Object.create(null);
  const vistasTr = Object.create(null);
  let filasInsp = 0, trDesplazadas = 0, trRepetidas = 0, trSinNumero = 0;
  for (let i = 0; i < arch.insp.length; i++) {
    const a = arch.insp[i];
    console.log('  leyendo ' + path.basename(a) + '…');
    const fi = leerHoja(XLSX, a);
    filasInsp += fi.length;
    for (const f of fi) {
      const tr = f['Num_Transferencia'];
      if (tr == null || String(tr).trim() === '') { trSinNumero++; continue; }
      if (!reclamar(duenoTr, tr, i)) { trDesplazadas++; continue; }
      const r = sumarTransferencia(origenes, {
        fechaEntrada: f['Fecha_Entrada_Mercancia'], fecha: f['Fecha'],
        origen: f['Nombre_Ubicacion_Origen'], tipo: f['Tipo'],
        transferencia: tr, cantidad: f['Cant_Transferida']
      }, vistasTr);
      if (r === 'repetida') trRepetidas++;
    }
  }
  if (arch.insp.length) {
    console.log('  ' + mil(filasInsp) + ' filas de inspeccion   ·   ' +
                mil(Object.keys(duenoTr).length) + ' transferencias distintas   ·   ' +
                mil(trRepetidas) + ' filas repetidas de la misma transferencia (no se suman)   ·   ' +
                mil(trDesplazadas) + ' ya traidas por un archivo mas nuevo');
    console.log('  ' + mil(Object.keys(origenes).length) + ' cruces dia-origen');
    if (trSinNumero) console.log('  AVISO: ' + mil(trSinNumero) + ' filas sin numero de transferencia, fuera.');
  }

  const dias = Object.keys(acum).map(k => acum[k])
    .sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : (a.planta < b.planta ? -1 : 1)));
  const fechas = dias.map(d => d.dia).sort();

  const out = {
    _que_es: 'Indices de planta por dia y planta, agregados del informe de OT de SAP. ' +
             'Sin datos de personas.',
    generado: new Date().toISOString(),
    fuente: {
      ot: arch.ot.map(a => path.basename(a)),
      inspeccion: arch.insp.map(a => path.basename(a)),
      por_archivo_ot: porArchivoOt,
      filas_ot: totalFilasOt, lineas_usadas: usadas,
      ot_distintas: Object.keys(duenoOt).length,
      lineas_desplazadas: desplazadas, lineas_sin_fecha: sinFecha,
      transferencias: Object.keys(duenoTr).length
    },
    rango: { desde: fechas[0] || '', hasta: fechas[fechas.length - 1] || '' },
    definiciones: {
      icc: 'piezas de madera cambiadas / produccion (incluye rechazo). Mas bajo es mejor.',
      iuc: '(rollo chico x 300 + mediano x 300 + grande x 225) / produccion. Mas bajo es mejor.',
      iup: 'pallets pintados / litros de tinta roja. MAS ALTO es mejor: va al reves que los otros dos.'
    },
    avisos: [
      'Los clavos tienen dos codigos por calibre, el normal y uno con "R". Se cuentan los ' +
      'dos; los "R" son el 78% del total y excluirlos bajaria el IUC de ~17 a ~4. Pendiente ' +
      'de confirmar con Marcelo.',
      'La tinta cambio de codigo en abril de 2026: hasta marzo 48114211110 (TINTA ROJA ' +
      'DILUIDA) y desde abril 47114211110 (TINTA PALLETS ROJO), con marzo de transicion. Se ' +
      'suman como litros equivalentes; si un litro de diluida no rinde lo mismo, el IUP cambia.',
      'La pintura se entrega a planta por tandas y no por pallet, asi que el IUP diario es ' +
      'ruido: mirarlo acumulado o en media movil. Marzo de 2026 tiene un consumo diez veces ' +
      'mayor al normal.',
      'Produccion se cuenta una vez por OT. La cantidad planificada se repite en cada linea ' +
      'de componente y sumarla por linea la multiplicaria.',
      'La carpeta tiene varios archivos por informe: el historico y los incrementales con los ' +
      'dias nuevos. Se leen todos y se fusionan deduplicando por numero de OT; cuando una OT ' +
      'esta en mas de un archivo gana el mas nuevo, porque trae la version completa del dia. ' +
      'El informe de inspeccion se fusiona igual, por numero de transferencia.',
      'Los pallets que entran a inspeccion se cuentan una vez por transferencia. El informe ' +
      'repite la transferencia por cada linea de componente (3,57 filas en promedio) y sumarla ' +
      'por fila multiplicaba el total por mas de tres.'
    ],
    piezas: Object.keys(MADERA).map(k => MADERA[k]).filter((v, i, a) => a.indexOf(v) === i),
    calibres: ['chico', 'mediano', 'grande'],
    dias: dias,
    //  El origen de los pallets inspeccionados va en ARCHIVO APARTE: son 12.198
    //  cruces dia-origen, el 77% del peso, y no entra en ningun indice. La
    //  pagina lo pide solo si se abre esa seccion, en vez de cargarlo siempre.
    origenes_aparte: true,
    origenes_filas: Object.keys(origenes).length
  };
  const listaOrigenes = Object.keys(origenes).map(k => origenes[k])
    .sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));

  const malos = camposProhibidos(out);
  if (malos.length) {
    console.error('');
    console.error('SE DETUVO: el resultado trae campos que no pueden publicarse: ' + malos.join(', '));
    process.exit(4);
  }

  if (o['solo-leer']) {
    console.log('');
    console.log('  --solo-leer: no se escribio nada. Serian ' + mil(dias.length) +
                ' filas dia-planta y ' + mil(listaOrigenes.length) + ' dia-origen.');
  }
  const salidaOrg = salida.replace(/indices\.json$/, 'origenes.json');
  if (!o['solo-leer']) {
  fs.mkdirSync(path.dirname(salida), { recursive: true });
  fs.writeFileSync(salida, JSON.stringify(out));
  fs.writeFileSync(salidaOrg, JSON.stringify({
    _que_es: 'De donde vuelven los pallets que entran a inspeccion. Contexto, no indice. ' +
             'Los pallets se cuentan una vez por transferencia, no por linea de componente.',
    generado: out.generado, rango: out.rango, filas: listaOrigenes
  }));
  }

  const T = totalizar(dias);
  const ix = indicesDe(T);
  console.log('');
  console.log('  TODO EL ARCHIVO   ' + out.rango.desde + ' a ' + out.rango.hasta);
  console.log('    produccion      ' + mil(T.produccion));
  console.log('    piezas madera   ' + mil(T.piezas) + '      ICC ' +
              (ix.icc === null ? '-' : ix.icc.toFixed(2)));
  console.log('    clavos          ' + mil(T.clavos) + '      IUC ' +
              (ix.iuc === null ? '-' : ix.iuc.toFixed(2)));
  console.log('    pintados        ' + mil(T.pintados) + '      IUP ' +
              (ix.iup === null ? '-' : ix.iup.toFixed(2)) + '  (pallets por litro)');
  console.log('    litros tinta    ' + mil(T.litros));
  console.log('    inspeccionados  ' + mil(T.inspeccionados));

  const plantas = {};
  for (const d of dias) (plantas[d.planta] = plantas[d.planta] || []).push(d);
  console.log('');
  console.log('    planta           produccion      ICC      IUC');
  for (const pl of Object.keys(plantas).sort()) {
    const t = totalizar(plantas[pl]); const i = indicesDe(t);
    console.log('    ' + pl.padEnd(16) + mil(t.produccion).padStart(11) +
                (i.icc === null ? '        -' : ('     ' + i.icc.toFixed(2))) +
                (i.iuc === null ? '        -' : ('    ' + i.iuc.toFixed(2))));
  }

  if (!o['solo-leer']) {
    console.log('');
    console.log('  escrito ' + salida + '   ·  ' + mil(fs.statSync(salida).size) + ' bytes, ' +
                mil(dias.length) + ' filas dia-planta');
    console.log('  escrito ' + salidaOrg + '   ·  ' + mil(fs.statSync(salidaOrg).size) + ' bytes, ' +
                mil(listaOrigenes.length) + ' filas dia-origen');
  }
  const fuera = Object.keys(padresFuera).sort((a, b) => padresFuera[b] - padresFuera[a]).slice(0, 6);
  if (fuera.length) {
    console.log('');
    console.log('  OT fuera del alcance de los indices (no son reparacion, pintura ni');
    console.log('  inspeccion de pallet rojo), por si falta alguna:');
    for (const p of fuera) console.log('    ' + mil(padresFuera[p]).padStart(8) + '   ' + p.slice(0, 40));
  }
}

module.exports = {
  main, args, elegirArchivos, tipoDeArchivo, sinTildes, hastaDelNombre,
  reclamar, sumarTransferencia,
  fechaIso, num, numCrudo, nuevoDia, sumarLineaOt, indicesDe, totalizar,
  camposProhibidos, mil,
  PLANTA_REP, PLANTA_PIN, PLANTA_INSP, MADERA, CLAVO, TINTA, PROHIBIDOS
};

if (require.main === module) main();
