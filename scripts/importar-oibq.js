/**
 * importar-oibq.js — mete un corte de saldo por ubicacion en el cockpit.
 *
 * QUE RESUELVE. El cockpit calcula el nivel de cada socio como
 * semilla(31-12-2025) + movimientos, y la semilla es POR SOCIO: la ubicacion
 * se suelta al agregar. Entonces "¿en que bodegas estan los 8.033 de Demaria?"
 * no sale de lo nuestro. El reparto real lo tiene SAP en el saldo por
 * ubicacion (OIBQ), y ese acceso todavia no es de REDTEC, asi que el corte
 * llega como archivo de TI.
 *
 * ENTRADA. CSV con cabecera. Sirve tal cual el "Informe de bodegas" que manda
 * TI guardado como CSV: busca una columna de nombre de bodega y una de
 * cantidad por su encabezado, sin depender del orden ni del idioma exacto.
 *
 * USO
 *   node scripts/importar-oibq.js corte.csv --socio=C90727000-9 \
 *        --nom="EMPRESAS DEMARIA S.A." --corte=2026-12-10
 *
 *   --salida=data/ubicaciones-socio.json   (por defecto)
 *   --reemplazar                           borra los otros socios del archivo
 *
 * NO BORRA LO QUE YA ESTABA: por defecto MEZCLA, asi que importar el corte de
 * un cliente no deja a los demas sin desglose. Para partir de cero hay que
 * pedirlo con --reemplazar, que lo anuncia.
 *
 * SOLO LEE SAP a traves del archivo. No toca la red.
 */
'use strict';
const fs = require('fs');

const args = process.argv.slice(2);
const opcion = (n, d) => {
  const a = args.find(x => x.indexOf('--' + n + '=') === 0);
  return a ? a.slice(n.length + 3) : d;
};
const bandera = n => args.includes('--' + n);

/* Separa una linea de CSV respetando las comillas: un nombre de bodega con
   coma adentro ("DEMARIA, PLANTA 2") partiria la fila en dos. */
function partir(linea, sep) {
  const out = []; let act = '', dentro = false;
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (c === '"') {
      if (dentro && linea[i + 1] === '"') { act += '"'; i++; }
      else dentro = !dentro;
    } else if (c === sep && !dentro) { out.push(act); act = ''; }
    else act += c;
  }
  out.push(act);
  return out.map(x => x.trim());
}

/* Excel en Chile guarda CSV con punto y coma. Se decide por la cabecera, no
   por el contenido: una linea de datos puede no tener ningun separador. */
const separador = cab => (cab.split(';').length > cab.split(',').length ? ';' : ',');

const norm = t => String(t || '').toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/* La columna se busca por lo que DICE el encabezado. Fijar la posicion haria
   que un informe con una columna mas entre silenciosamente datos corridos. */
function columnas(cab) {
  const n = cab.map(norm);
  const buscar = (...claves) => {
    for (const k of claves) { const i = n.findIndex(x => x.indexOf(k) >= 0); if (i >= 0) return i; }
    return -1;
  };
  return {
    bodega: buscar('nombre bodega', 'nombre de bodega', 'bodega', 'almacen', 'ubicacion'),
    cant:   buscar('cantidad en almacen', 'cantidad', 'saldo', 'stock', 'pallets')
  };
}

function leerCsv(ruta) {
  const txt = fs.readFileSync(ruta, 'utf8').replace(/^﻿/, '');
  const lineas = txt.split(/\r?\n/).filter(l => l.trim());
  if (!lineas.length) throw new Error('el archivo esta vacio');
  const sep = separador(lineas[0]);
  const cab = partir(lineas[0], sep);
  const col = columnas(cab);
  if (col.bodega < 0 || col.cant < 0) {
    throw new Error('no encuentro las columnas de bodega y cantidad.\n' +
      'Encabezados leidos: ' + cab.join(' | '));
  }
  const bodegas = [];
  let descartadas = 0;
  for (let i = 1; i < lineas.length; i++) {
    const f = partir(lineas[i], sep);
    const nom = (f[col.bodega] || '').trim();
    if (!nom) { descartadas++; continue; }
    const crudo = (f[col.cant] || '0').replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
    const q = Math.round(Number(crudo) || 0);
    bodegas.push({ nom: nom, pallets: q });
  }
  bodegas.sort((a, b) => (b.pallets - a.pallets) || a.nom.localeCompare(b.nom));
  return { bodegas, descartadas, cab };
}

function main() {
  const ruta = args.find(a => a.indexOf('--') !== 0);
  const socio = opcion('socio', '');
  const nom   = opcion('nom', '');
  const corte = opcion('corte', '');
  const salida = opcion('salida', 'data/ubicaciones-socio.json');

  if (!ruta || !socio || !/^\d{4}-\d{2}-\d{2}$/.test(corte)) {
    console.error('Uso: node scripts/importar-oibq.js <archivo.csv> --socio=<RUT> ' +
                  '--nom="<NOMBRE>" --corte=AAAA-MM-DD [--salida=...] [--reemplazar]');
    console.error('El RUT es el que muestra el cockpit bajo el nombre del socio.');
    process.exit(2);
  }

  const { bodegas, descartadas, cab } = leerCsv(ruta);
  if (!bodegas.length) { console.error('No lei ninguna bodega de ' + ruta); process.exit(1); }
  const total = bodegas.reduce((a, b) => a + b.pallets, 0);

  let doc = null;
  if (!bandera('reemplazar') && fs.existsSync(salida)) {
    try { doc = JSON.parse(fs.readFileSync(salida, 'utf8')); } catch (e) { doc = null; }
  }
  if (bandera('reemplazar')) console.log('--reemplazar: se descartan los socios que ya estaban.');
  if (!doc || typeof doc !== 'object') doc = {};
  if (!doc.socios || typeof doc.socios !== 'object') doc.socios = {};

  /*  UN SOLO CORTE POR ARCHIVO. Mezclar cortes de fechas distintas dejaria el
   *  titulo del bloque mintiendo sobre la mitad de los socios. */
  if (doc.corte && doc.corte !== corte && Object.keys(doc.socios).length) {
    console.error('El archivo ya tiene un corte del ' + doc.corte + ' y este es del ' + corte + '.');
    console.error('Importa los cortes de la misma fecha, o usa --reemplazar.');
    process.exit(1);
  }

  doc._que_es = 'Saldo de pallet rojo POR UBICACION para los socios que entrego TI. Es una FOTO ' +
                'a la fecha de corte, no una serie.';
  doc._de_donde_sale = 'SAP Business One, saldo por ubicacion (OIBQ). REDTEC no tiene ese acceso ' +
                       'hoy, asi que el corte lo entrega TI y NO se refresca con el cierre diario.';
  doc.corte = corte;
  doc.generado = new Date().toISOString();
  doc.fuente = 'SAP Business One · saldo por ubicacion · entregado por TI';
  doc.socios[socio] = { nom: nom || socio, total: total, bodegas: bodegas };

  fs.mkdirSync(require('path').dirname(salida), { recursive: true });
  fs.writeFileSync(salida, JSON.stringify(doc, null, 1), 'utf8');

  const conSaldo = bodegas.filter(b => b.pallets > 0).length;
  console.log('Importado en ' + salida);
  console.log('  socio  : ' + socio + (nom ? '  ' + nom : ''));
  console.log('  corte  : ' + corte);
  console.log('  bodegas: ' + bodegas.length + ' (' + conSaldo + ' con saldo, ' +
              (bodegas.length - conSaldo) + ' en cero)');
  console.log('  total  : ' + total);
  if (descartadas) console.log('  ' + descartadas + ' fila(s) sin nombre de bodega, descartadas');
  console.log('  columnas leidas: ' + cab.join(' | '));
  console.log('');
  console.log('Contrastalo contra el cockpit: el total de arriba tiene que ser el mismo');
  console.log('que muestra la tarjeta del socio. Si no calza, no lo publiques.');
  console.log('Despues: node scripts/armar-cockpit-pool.js --ubicaciones=' + salida);
}

module.exports = { partir, separador, columnas, leerCsv };
if (require.main === module) main();
