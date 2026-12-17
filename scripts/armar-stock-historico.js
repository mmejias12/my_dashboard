#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/armar-stock-historico.js
 *
 *  SOLO LEE los informes de stock de SAP y escribe UN JSON compacto. No toca
 *  SAP, ni Redlink, ni el storage.
 *
 *  QUE RESUELVE
 *  La sabana de stock que arma scripts/sabana-stock.js cubre solo 2026, porque
 *  es lo que construye el cierre diario. El informe de stock de SAP llega al
 *  16 de julio de 2023: 1.245 dias. Este script lo convierte en la serie
 *  historica por socio y por dia, para los tres mundos:
 *      CLIENTES   el stock en bodega de cliente
 *      RETAIL     el stock en los CD del retail
 *      REDTEC     las bodegas propias (Santiago y Talca)
 *  Se le pasan los archivos que haya; los que falten se agregan despues sin
 *  tocar nada.
 *
 *  SE LEE POR POSICION Y NO POR NOMBRE DE COLUMNA
 *  El informe repite el encabezado "Fecha" en las dos primeras columnas —la
 *  segunda es el nivel de la jerarquia—, asi que leer por nombre se queda con
 *  una sola y pierde la otra. Las columnas de la hoja "Stock Detalle" son, en
 *  orden: fecha, nivel, nombre del socio, bodega, descripcion, producto,
 *  entrada, salida, stock.
 *
 *  POR QUE SE AGREGA A DIA x SOCIO
 *  A grano dia x bodega son 423.300 filas solo de clientes: 340 bodegas por
 *  1.245 dias. Eso no se le puede servir al navegador. Agregado a dia x socio
 *  quedan 93.375, y guardadas como arreglos posicionales con diccionarios
 *  aparte pesan del orden de 2,5 MB en vez de 8,9. El detalle por bodega sale
 *  en CSV con --detalle, para quien lo necesite, y la pagina no lo carga.
 *
 *  EL STOCK ES UN NIVEL Y LAS ENTRADAS SON UN FLUJO
 *  Sumar el stock de las bodegas de un socio en un dia es correcto: son
 *  posiciones distintas del mismo dia. Sumar el stock de dos DIAS no significa
 *  nada. Por eso el agregado guarda el stock del dia y la pagina, sobre un
 *  rango, muestra apertura y cierre, nunca una suma.
 *
 *  Uso:
 *    npm i xlsx --no-save
 *    node scripts/armar-stock-historico.js --carpeta="C:\...\M3DATA"
 *    node scripts/armar-stock-historico.js --carpeta=... --detalle=salida\bodegas.csv
 * ------------------------------------------------------------------------- */
'use strict';

const fs = require('fs');
const path = require('path');

const mil = n => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/*  Las columnas de "Stock Detalle", por posicion. */
const COL = { fecha: 0, nivel: 1, socio: 2, bodega: 3, desc: 4, producto: 5,
              entrada: 6, salida: 7, stock: 8 };

/*  De que mundo es un archivo. Sale del nombre, que es como SAP los exporta:
 *  stock_CLIENTES_..., stock_RETAIL_... Si no se reconoce NO se adivina: el
 *  archivo se informa y queda fuera, porque mezclar mundos suma stock de
 *  bodegas distintas y el total deja de significar nada. */
function mundoDe(nombre) {
  const n = String(nombre || '').toUpperCase();
  if (/_CLIENTES_|^CLIENTES/.test(n)) return 'CLIENTES';
  if (/_RETAIL_|^RETAIL/.test(n)) return 'RETAIL';
  if (/_REDTEC_|_PLANTA_|SANTIAGO|TALCA/.test(n)) return 'REDTEC';
  return null;
}

/*  La fecha puede llegar de cuatro formas y las cuatro aparecen de verdad:
 *    - numero de serie de Excel (lo que devuelve SheetJS con raw:true)
 *    - objeto Date (si se lee con cellDates)
 *    - texto ISO
 *    - texto dd/mm/aaaa
 *  El numero de serie se cuenta desde el 30-12-1899, que es el origen que usa
 *  Excel arrastrando su error del anio 1900. MEDIDO: 45123 es el 16-07-2023,
 *  el primer dia del informe.
 *
 *  EL RANGO DEL NUMERO NO ES UN DETALLE: en la misma fila hay cantidades que
 *  tambien son numeros. Sin el rango, un stock de 1.854 se convertiria en una
 *  fecha de 1905 y la serie quedaria llena de dias inventados. Se aceptan solo
 *  numeros entre 20.000 y 60.000, o sea entre 1954 y 2064. */
const SERIE_MIN = 20000, SERIE_MAX = 60000;

function fechaIso(v) {
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && Number.isFinite(v)) {
    if (v < SERIE_MIN || v > SERIE_MAX) return '';
    const ms = Date.UTC(1899, 11, 30) + Math.round(v) * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(v == null ? '' : v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return m[3] + '-' + m[2] + '-' + m[1];
  //  Un texto que es solo un numero de serie, por si el informe sale con las
  //  fechas como texto.
  if (/^\d{4,5}(\.\d+)?$/.test(s)) return fechaIso(Number(s));
  return '';
}

function num(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/* ------------------------------------------------------------ agregado -- */

/*  Agrega las filas de un archivo sobre el acumulado, por dia y socio. Las
 *  bodegas de un mismo socio se suman: son posiciones distintas del mismo dia.
 *  Devuelve cuantas filas entraron. */
function agregar(acum, filas, mundo, bodegas) {
  let n = 0;
  for (const f of (filas || [])) {
    if (!f) continue;
    const dia = fechaIso(f[COL.fecha]);
    if (!dia) continue;
    const socio = String(f[COL.socio] == null ? '' : f[COL.socio]).trim();
    if (!socio) continue;
    const k = dia + '\u0000' + mundo + '\u0000' + socio;
    const a = acum[k] || (acum[k] = { dia: dia, mundo: mundo, socio: socio,
                                      entradas: 0, salidas: 0, stock: 0, bodegas: 0 });
    a.entradas += num(f[COL.entrada]);
    a.salidas += num(f[COL.salida]);
    a.stock += num(f[COL.stock]);
    a.bodegas++;
    if (bodegas) {
      const bod = String(f[COL.bodega] == null ? '' : f[COL.bodega]).trim();
      bodegas.push({ dia: dia, mundo: mundo, socio: socio, bodega: bod,
                     descripcion: String(f[COL.desc] == null ? '' : f[COL.desc]).trim(),
                     entradas: num(f[COL.entrada]), salidas: num(f[COL.salida]),
                     stock: num(f[COL.stock]) });
    }
    n++;
  }
  return n;
}

/*  Comprime el agregado a indices y arreglos posicionales. Un objeto por fila
 *  con sus nombres repetidos 93 mil veces pesa cuatro veces mas que el mismo
 *  dato con los nombres en un diccionario aparte. */
function comprimir(acum) {
  const filas = Object.keys(acum).map(k => acum[k])
    .sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 :
                     a.mundo < b.mundo ? -1 : a.mundo > b.mundo ? 1 :
                     a.socio < b.socio ? -1 : a.socio > b.socio ? 1 : 0));
  const dias = [], socios = [], mundos = [];
  const iDia = Object.create(null), iSoc = Object.create(null), iMun = Object.create(null);
  const out = [];
  for (const f of filas) {
    if (iDia[f.dia] === undefined) { iDia[f.dia] = dias.length; dias.push(f.dia); }
    if (iSoc[f.socio] === undefined) { iSoc[f.socio] = socios.length; socios.push(f.socio); }
    if (iMun[f.mundo] === undefined) { iMun[f.mundo] = mundos.length; mundos.push(f.mundo); }
    out.push([iDia[f.dia], iMun[f.mundo], iSoc[f.socio],
              Math.round(f.entradas), Math.round(f.salidas), Math.round(f.stock), f.bodegas]);
  }
  return { dias: dias, mundos: mundos, socios: socios, filas: out };
}

/*  Los dias del calendario que NO estan en el archivo. Un dia sin fila no es un
 *  dia en cero: es un dia que el informe no trae, y si el archivo se usa para
 *  cuadrar hay que saberlo. Medido el 17-12-2026: el informe de clientes trae
 *  1.245 dias del 16-07-2023 al 11-12-2026, que es exactamente el calendario
 *  inclusive, sin huecos. */
function huecosDeCalendario(dias) {
  const ds = (dias || []).slice().sort();
  if (ds.length < 2) return [];
  const hay = Object.create(null);
  for (const d of ds) hay[d] = 1;
  const out = [];
  let x = new Date(ds[0] + 'T00:00:00Z');
  const fin = new Date(ds[ds.length - 1] + 'T00:00:00Z');
  let tope = 0;
  while (x <= fin && tope++ < 40000) {
    const s = x.toISOString().slice(0, 10);
    if (!hay[s]) out.push(s);
    x.setUTCDate(x.getUTCDate() + 1);
  }
  return out;
}

function celdaCsv(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v).replace('.', ',');
  const s = String(v);
  if (/[;"\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function aCsv(filas, columnas) {
  const lineas = [columnas.join(';')];
  for (const f of (filas || [])) lineas.push(columnas.map(c => celdaCsv(f[c])).join(';'));
  return lineas.join('\r\n');
}

/* ------------------------------------------------------------------ io --- */

/*  Los informes de stock que haya en la carpeta, el mas nuevo de cada mundo. */
function elegirArchivos(carpeta) {
  const vistos = fs.readdirSync(carpeta)
    .filter(f => /\.xlsx$/i.test(f) && !/^~\$/.test(f) && /stock/i.test(f))
    .map(f => ({ f: f, mundo: mundoDe(f), t: fs.statSync(path.join(carpeta, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  const porMundo = {};
  const sinMundo = [];
  for (const v of vistos) {
    if (!v.mundo) { sinMundo.push(v.f); continue; }
    //  Un mundo puede venir en varios archivos (uno por cliente, por ejemplo).
    //  Se toman TODOS: el informe de un solo cliente no reemplaza al de todos,
    //  y agregarlos dos veces se evita porque el dedupe es por dia+socio y el
    //  stock no se suma dos veces... salvo que el mismo socio venga en dos
    //  archivos del mismo mundo. Por eso se toma solo el MAS NUEVO por mundo y
    //  los demas se informan: duplicar un socio inflaria su stock al doble.
    if (!porMundo[v.mundo]) porMundo[v.mundo] = [];
    porMundo[v.mundo].push(v);
  }
  return { porMundo: porMundo, sinMundo: sinMundo, todos: vistos.map(v => v.f) };
}

function leerDetalle(XLSX, archivo) {
  const wb = XLSX.readFile(archivo, { dense: true, cellStyles: false, cellHTML: false });
  const nombre = wb.SheetNames.find(n => /detalle/i.test(n)) || wb.SheetNames[0];
  const ws = wb.Sheets[nombre];
  //  header:1 devuelve arreglos y NO objetos: el encabezado repite "Fecha" y
  //  leer por nombre perderia una de las dos columnas.
  const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  return { hoja: nombre, filas: filas.slice(1), cabecera: filas[0] || [] };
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
    'C:/Users/dell/OneDrive - REDTEC SOCIEDAD ANONIMA/Documents/M3DATA'));
  const salida = path.resolve(String(o.salida || 'data/stock-hist.json'));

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
  console.log('STOCK HISTORICO   (SOLO LEE)');
  console.log('');
  console.log('  carpeta  ' + carpeta);
  const mundos = Object.keys(arch.porMundo);
  if (!mundos.length) {
    console.error('No se reconocio ningun informe de stock en la carpeta.');
    console.error('Archivos vistos: ' + (arch.todos.join(' | ') || '(ninguno)'));
    process.exit(3);
  }
  for (const m of mundos) {
    const lista = arch.porMundo[m];
    console.log('  ' + m.padEnd(10) + lista[0].f);
    for (const extra of lista.slice(1)) {
      console.log('             (se omite, hay uno mas nuevo del mismo mundo) ' + extra.f);
    }
  }
  if (arch.sinMundo.length) {
    console.log('');
    console.log('  NO se reconocio el mundo de estos y quedan fuera, porque mezclarlos');
    console.log('  sumaria stock de bodegas distintas:');
    for (const f of arch.sinMundo) console.log('    ' + f);
  }

  const acum = Object.create(null);
  const bodegas = o.detalle ? [] : null;
  const porArchivo = [];
  for (const m of mundos) {
    const a = arch.porMundo[m][0];
    const ruta = path.join(carpeta, a.f);
    console.log('');
    console.log('  leyendo ' + m + '…');
    const t0 = Date.now();
    const d = leerDetalle(XLSX, ruta);
    const n = agregar(acum, d.filas, m, bodegas);
    porArchivo.push({ mundo: m, archivo: a.f, hoja: d.hoja, filas: d.filas.length, usadas: n });
    console.log('    hoja "' + d.hoja + '"   ·   ' + mil(d.filas.length) + ' filas   ·   ' +
                mil(n) + ' usadas   ·   ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
    if (d.filas.length !== n) {
      console.log('    ' + mil(d.filas.length - n) + ' filas sin fecha o sin socio: no entran');
    }
  }

  const C = comprimir(acum);
  const huecos = huecosDeCalendario(C.dias);

  const out = {
    _que_es: 'Stock historico por dia y socio, de los informes de stock de SAP. ' +
             'Arreglos posicionales: filas = [dia, mundo, socio, entradas, salidas, stock, bodegas], ' +
             'con los indices en dias/mundos/socios.',
    generado: new Date().toISOString(),
    fuente: porArchivo,
    rango: { desde: C.dias[0] || '', hasta: C.dias[C.dias.length - 1] || '' },
    dias: C.dias, mundos: C.mundos, socios: C.socios, filas: C.filas,
    huecos: huecos,
    avisos: [
      'El stock es un NIVEL: sobre un rango se mira apertura y cierre, nunca una suma. ' +
      'Las entradas y las salidas si son flujo y se suman.',
      'Las bodegas de un mismo socio se suman dentro del dia: son posiciones distintas de ' +
      'la misma fecha. La columna "bodegas" dice cuantas aportaron.',
      huecos.length
        ? ('Faltan ' + huecos.length + ' dias dentro del rango. Un dia sin fila NO es un dia ' +
           'en cero: si el archivo se usa para cuadrar, el total sale corto.')
        : 'No faltan dias dentro del rango: el informe trae el calendario completo.'
    ]
  };

  fs.mkdirSync(path.dirname(salida), { recursive: true });
  fs.writeFileSync(salida, JSON.stringify(out));

  console.log('');
  console.log('  COBERTURA   ' + out.rango.desde + ' a ' + out.rango.hasta);
  console.log('    dias            ' + mil(C.dias.length));
  console.log('    socios          ' + mil(C.socios.length));
  console.log('    mundos          ' + C.mundos.join(' · '));
  console.log('    filas dia-socio ' + mil(C.filas.length));
  console.log('    dias faltantes  ' + mil(huecos.length) +
              (huecos.length ? '   ' + huecos.slice(0, 10).join(' ') +
               (huecos.length > 10 ? ' …' : '') : '   (el calendario esta completo)'));

  //  El cierre del ultimo dia por mundo, que es la cifra con la que se compara
  //  contra el tablero.
  const ultimo = C.dias.length - 1;
  const porMundoUlt = {};
  for (const f of C.filas) if (f[0] === ultimo) {
    porMundoUlt[C.mundos[f[1]]] = (porMundoUlt[C.mundos[f[1]]] || 0) + f[5];
  }
  console.log('');
  console.log('    cierre al ' + out.rango.hasta + ':');
  for (const m of Object.keys(porMundoUlt).sort()) {
    console.log('      ' + m.padEnd(10) + mil(porMundoUlt[m]).padStart(12) + ' pallets');
  }

  console.log('');
  console.log('  escrito ' + salida + '   ·  ' + mil(fs.statSync(salida).size) + ' bytes');

  if (bodegas) {
    const dest = path.resolve(String(o.detalle === true ? 'salida/stock-hist-bodegas.csv' : o.detalle));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, '\ufeff' + aCsv(bodegas,
      ['dia', 'mundo', 'socio', 'bodega', 'descripcion', 'entradas', 'salidas', 'stock']), 'utf8');
    console.log('  escrito ' + dest + '   ·  ' + mil(bodegas.length) + ' filas dia-bodega, ' +
                mil(fs.statSync(dest).size) + ' bytes');
    console.log('  (el detalle por bodega NO lo carga la pagina: son cientos de miles de filas)');
  }
}

module.exports = {
  main, args, elegirArchivos, leerDetalle,
  mundoDe, fechaIso, num, agregar, comprimir, huecosDeCalendario,
  celdaCsv, aCsv, mil, COL, SERIE_MIN, SERIE_MAX
};

if (require.main === module) main();
