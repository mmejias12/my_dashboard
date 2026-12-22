#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/extraer-catalogos-transporte.js
 *
 *  Saca el tarifario y la flota spot de transportes-pagos.html a un JSON, para
 *  entregarlos fuera de REDTEC sin copiarlos a mano. Lee los catalogos del
 *  PROPIO modulo: si manana cambia una tarifa, el archivo que se entrega sale
 *  del mismo lugar que el que calcula los pagos y no se pueden desincronizar.
 *
 *  LA COLUMNA CHOFER QUEDA FUERA a proposito. Son nombres de personas y no
 *  entran en el calculo: para reproducir un monto basta patente -> capacidad y
 *  bodega + capacidad -> tarifa. OJO igual con `razonSocial`: cuatro de los
 *  transportistas son personas naturales y su razon social es su nombre.
 *
 *  Tambien deriva los casos que hacen que un total no cuadre -bodegas con mas
 *  de una fila, tarifas sin precio para una capacidad, patentes sin razon
 *  social- en vez de escribirlos a mano, para que aparezcan solos cuando el
 *  catalogo cambie.
 *
 *  SOLO LEE. No toca el repo, ni SAP, ni Redlink, ni el storage.
 *
 *  Uso:
 *    node scripts/extraer-catalogos-transporte.js transportes-pagos.html salida.json
 *    python3 scripts/armar-excel-transporte.py salida.json entrega.xlsx
 * ------------------------------------------------------------------------- */
'use strict';
const fs = require('fs');
const path = require('path');

const [origen, salida] = process.argv.slice(2);
const html = fs.readFileSync(origen, 'utf8');
const saca = (re, nombre) => {
  const m = html.match(re);
  if (!m) { console.error('No se encontro ' + nombre + ' en ' + path.basename(origen)); process.exit(2); }
  return m[0];
};
const CAMIONES = new Function(saca(/const CAMIONES = \{[\s\S]*?\n\};/, 'CAMIONES')
  .replace('const CAMIONES', 'var CAMIONES') + '; return CAMIONES;')();
const TARIFAS = new Function(saca(/const TARIFAS = \[[\s\S]*?\n*\];/, 'TARIFAS')
  .replace('const TARIFAS', 'var TARIFAS') + '; return TARIFAS;')();

const datos = {
  generado: new Date().toISOString(),
  tarifas: TARIFAS.map(t => ({
    bodega: t.key, nombre: t.nombre, recinto: t.recinto,
    comuna: t.comuna, region: t.region, zona: t.zona,
    t252: t.t252, t540: t.t540
  })),
  flota: Object.keys(CAMIONES).sort().map(p => ({
    patente: p, capacidad: CAMIONES[p].capacidad, razonSocial: CAMIONES[p].razonSocial || ''
  }))
};

/*  Los casos que hacen que un total no cuadre. Se derivan del catalogo, no se
 *  escriben a mano: si manana aparece otro recinto repetido, sale solo. */
const porClave = {};
datos.tarifas.forEach(t => (porClave[t.bodega] = porClave[t.bodega] || []).push(t));
datos.repetidos = Object.keys(porClave).filter(k => porClave[k].length > 1)
  .map(k => ({ bodega: k, filas: porClave[k] }));
datos.incompletos = datos.tarifas.filter(t => t.t252 == null || t.t540 == null);
datos.sinRazonSocial = datos.flota.filter(c => !c.razonSocial);

fs.writeFileSync(salida, JSON.stringify(datos, null, 1));
console.log('tarifario   ' + datos.tarifas.length + ' filas · ' +
            Object.keys(porClave).length + ' bodegas · ' +
            new Set(datos.tarifas.map(t => t.zona)).size + ' zonas');
console.log('flota       ' + datos.flota.length + ' patentes');
console.log('repetidos   ' + datos.repetidos.length);
console.log('incompletos ' + datos.incompletos.length);
console.log('sin razon social ' + datos.sinRazonSocial.length);
