#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/armar-planta-indices.js
 *
 *  SOLO LEE los dos Excel de SAP que deja Marcelo y escribe UN JSON compacto.
 *  No toca SAP, ni Redlink, ni el storage.
 *
 *  PARA QUE EXISTE
 *  Marcelo deja todos los dias la continuidad de dos informes de SAP en
 *  M3DATA\Planta. De ahi salen los tres indices que definio:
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
 *    node scripts/armar-planta-indices.js --carpeta="C:\...\M3DATA\Planta"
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

/*  Las fechas del informe vienen como dd/mm/aaaa. Se convierte a ISO para poder
 *  ordenar y comparar; lo que no tenga esa forma NO se adivina. */
function fechaIso(v) {
  const s = String(v == null ? '' : v).trim();
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return m[3] + '-' + m[2] + '-' + m[1];
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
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

/*  Agrega una linea del informe de OT sobre el acumulado. Devuelve true si la
 *  linea aporto algo, para poder contar las ignoradas en vez de perderlas en
 *  silencio. */
function sumarLineaOt(acum, fila, vistos) {
  const padre = String(fila.padre || '');
  const planta = PLANTA_REP[padre] || PLANTA_PIN[padre] || PLANTA_INSP[padre] || null;
  if (!planta) return false;
  const dia = fechaIso(fila.cierre) || fechaIso(fila.inicio);
  if (!dia) return false;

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
  return true;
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

/*  El Excel mas nuevo de cada tipo que haya en la carpeta. Marcelo deja la
 *  continuidad en el MISMO archivo, pero si algun dia deja uno nuevo al lado,
 *  esto toma el ultimo por fecha de modificacion en vez de fallar o, peor,
 *  tomar el viejo en silencio. */
function elegirArchivos(carpeta) {
  const hay = fs.readdirSync(carpeta)
    .filter(f => /\.xlsx$/i.test(f) && !/^~\$/.test(f))
    .map(f => ({ f: f, t: fs.statSync(path.join(carpeta, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  const ot = hay.find(x => /OT.*asiento|asiento.*OT/i.test(x.f));
  const insp = hay.find(x => /inspec/i.test(x.f));
  return { ot: ot ? path.join(carpeta, ot.f) : null,
           insp: insp ? path.join(carpeta, insp.f) : null,
           todos: hay.map(x => x.f) };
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
  const carpeta = path.resolve(String(o.carpeta ||
    'C:/Users/dell/OneDrive - REDTEC SOCIEDAD ANONIMA/Documents/M3DATA/Planta'));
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
  if (!arch.ot) {
    console.error('No se encontro el informe de OT con asientos en la carpeta.');
    console.error('Archivos vistos: ' + arch.todos.join(' | '));
    process.exit(3);
  }
  console.log('  OT       ' + path.basename(arch.ot));
  console.log('  insp     ' + (arch.insp ? path.basename(arch.insp) : '(no esta; se omite el origen)'));

  console.log('');
  console.log('  leyendo el informe de OT…');
  const t0 = Date.now();
  const filas = leerHoja(XLSX, arch.ot);
  console.log('  ' + mil(filas.length) + ' filas en ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');

  const acum = Object.create(null);
  const vistos = Object.create(null);
  let usadas = 0, padresFuera = Object.create(null);
  for (const f of filas) {
    const ok = sumarLineaOt(acum, {
      padre: f['Artículo Padre'], doc: f['Número de documento'],
      plan: f['Cantidad Planificada'], cierre: f['Fecha de cierre'],
      inicio: f['Fecha de inicio'], comp: f['Componente'],
      consumido: f['Cantidad Consumida']
    }, vistos);
    if (ok) usadas++;
    else {
      const p = String(f['Artículo Padre'] || '(vacio)');
      padresFuera[p] = (padresFuera[p] || 0) + 1;
    }
  }
  console.log('  lineas usadas: ' + mil(usadas) + '   ·   fuera del alcance: ' +
              mil(filas.length - usadas));

  //  El origen de los pallets inspeccionados, del segundo informe. No entra en
  //  ningun indice: es contexto de donde vuelven los pallets.
  const origenes = Object.create(null);
  if (arch.insp) {
    console.log('  leyendo el informe de inspeccion…');
    const fi = leerHoja(XLSX, arch.insp);
    for (const f of fi) {
      const dia = fechaIso(f['Fecha_Entrada_Mercancia']) || fechaIso(f['Fecha']);
      const org = String(f['Nombre_Ubicacion_Origen'] || '').trim();
      if (!dia || !org) continue;
      const k = dia + '|' + org;
      if (!origenes[k]) origenes[k] = { dia: dia, origen: org, tipo: String(f['Tipo'] || ''), pallets: 0, docs: 0 };
      origenes[k].pallets += numCrudo(f['Cant_Transferida']);
      origenes[k].docs++;
    }
    console.log('  ' + mil(fi.length) + ' filas de inspeccion   ·   ' +
                mil(Object.keys(origenes).length) + ' cruces dia-origen');
  }

  const dias = Object.keys(acum).map(k => acum[k])
    .sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : (a.planta < b.planta ? -1 : 1)));
  const fechas = dias.map(d => d.dia).sort();

  const out = {
    _que_es: 'Indices de planta por dia y planta, agregados del informe de OT de SAP. ' +
             'Sin datos de personas.',
    generado: new Date().toISOString(),
    fuente: {
      ot: path.basename(arch.ot), inspeccion: arch.insp ? path.basename(arch.insp) : null,
      filas_ot: filas.length, lineas_usadas: usadas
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
      'de componente y sumarla por linea la multiplicaria.'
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

  fs.mkdirSync(path.dirname(salida), { recursive: true });
  fs.writeFileSync(salida, JSON.stringify(out));
  const salidaOrg = salida.replace(/indices\.json$/, 'origenes.json');
  fs.writeFileSync(salidaOrg, JSON.stringify({
    _que_es: 'De donde vuelven los pallets que entran a inspeccion. Contexto, no indice.',
    generado: out.generado, rango: out.rango, filas: listaOrigenes
  }));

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

  console.log('');
  console.log('  escrito ' + salida + '   ·  ' + mil(fs.statSync(salida).size) + ' bytes, ' +
              mil(dias.length) + ' filas dia-planta');
  console.log('  escrito ' + salidaOrg + '   ·  ' + mil(fs.statSync(salidaOrg).size) + ' bytes, ' +
              mil(listaOrigenes.length) + ' filas dia-origen');
  const fuera = Object.keys(padresFuera).sort((a, b) => padresFuera[b] - padresFuera[a]).slice(0, 6);
  if (fuera.length) {
    console.log('');
    console.log('  OT fuera del alcance de los indices (no son reparacion, pintura ni');
    console.log('  inspeccion de pallet rojo), por si falta alguna:');
    for (const p of fuera) console.log('    ' + mil(padresFuera[p]).padStart(8) + '   ' + p.slice(0, 40));
  }
}

module.exports = {
  main, args, elegirArchivos,
  fechaIso, num, numCrudo, nuevoDia, sumarLineaOt, indicesDe, totalizar,
  camposProhibidos, mil,
  PLANTA_REP, PLANTA_PIN, PLANTA_INSP, MADERA, CLAVO, TINTA, PROHIBIDOS
};

if (require.main === module) main();
