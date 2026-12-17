#!/usr/bin/env node
// Prueba de backfill/sonda-cambios-sap.js · nucleo puro, sin red.
'use strict';
const path = require('path'), Module = require('module');

// La sonda requiere ./backfill-sap.js. En la prueba se le entrega un doble que
// vive en memoria: asi la suite corre sin red, sin credenciales y sin depender
// de @azure/storage-blob, que el modulo real carga al abrirse.
const falso = path.join(__dirname, '__doble-backfill-sap.js');
const real = Module._resolveFilename;
Module._resolveFilename = function (req, ...r) {
  if (req === './backfill-sap.js') return falso;
  return real.call(this, req, ...r);
};
const doble = new Module(falso, null);
doble.filename = falso;
doble.loaded = true;
doble.exports = {
  camposUsuario: function (obj) {
    const o = {};
    for (const k of Object.keys(obj || {})) {
      if (k.indexOf('U_') !== 0) continue;
      const v = obj[k];
      if (v === null || typeof v === 'object') continue;
      o[k] = v;
    }
    return o;
  },
  crearSesion: () => ({}),
  raizDatos: x => x,
  conReintentos: f => f()
};
require.cache[falso] = doble;

const A = require('./sonda-cambios-sap.js');

let ok = 0, mal = 0;
const t = (c, n) => { if (c) ok++; else { mal++; console.log('FALLA ' + n); } };
const ig = (a, b, n) => t(JSON.stringify(a) === JSON.stringify(b), n + ' -> vino ' + JSON.stringify(a));

/* ---- el filtro va sobre CreateDate, no sobre DocDate ------------------- */
ig(A.filtroCreados('2026-12-15', '2026-12-17'),
   "CreateDate ge '2026-12-15' and CreateDate le '2026-12-17'",
   'F01 filtra por fecha de CREACION');
t(A.filtroCreados('2026-12-15', '2026-12-17').indexOf('DocDate') < 0,
  'F02 el filtro NO toca la fecha contable');
ig(A.filtroCreados('2026-12-15', '2026-12-17', 'UpdateDate'),
   "UpdateDate ge '2026-12-15' and UpdateDate le '2026-12-17'",
   'F03 se puede pedir por otro campo');

/* ---- la antiguedad, que es la medida que decide ------------------------ */
ig(A.antiguedadDias('2024-10-08', '2026-12-16'), 799, 'A01 dos años de distancia');
ig(A.antiguedadDias('2026-12-16', '2026-12-16'), 0, 'A02 mismo dia');
ig(A.antiguedadDias('2024-10-08T00:00:00Z', '2026-12-16T13:00:00Z'), 799,
   'A03 tolera la hora pegada a la fecha');
ig(A.antiguedadDias('', '2026-12-16'), null, 'A04 sin fecha contable da null');
t(A.antiguedadDias('2026-12-16', null) === null, 'A05 sin fecha de creacion da null, NO NaN');
t(A.antiguedadDias('2026-12-16', 'basura') === null, 'A05b una fecha ilegible da null, NO NaN');
t(A.antiguedadDias('2026-12-20', '2026-12-16') === -4, 'A06 contable futura da negativo, no se esconde');

/* ---- el reparto -------------------------------------------------------- */
const docs = [
  { DocNum: 1, DocDate: '2026-12-16', CreateDate: '2026-12-16', U_HX_FOLIO: '9001' },
  { DocNum: 2, DocDate: '2026-12-10', CreateDate: '2026-12-16', U_HX_FOLIO: '9002' },  // 6 d
  { DocNum: 3, DocDate: '2026-11-10', CreateDate: '2026-12-16', U_HX_FOLIO: '9003' },  // 36 d
  { DocNum: 4, DocDate: '2024-10-08', CreateDate: '2026-12-16', U_HX_FOLIO: '3722561', U_HX_TIPO: 'CONF_TRANSF' },
  { DocNum: 5, DocDate: '2025-05-14', CreateDate: '2026-12-16', U_HX_FOLIO: '3842811', U_HX_TIPO: '' },
  { DocNum: 6, DocDate: '', CreateDate: '2026-12-16' },
  // Las dos fronteras exactas: 7 dias sigue siendo "reciente" y 30 sigue
  // siendo "medio". Sin estas dos filas, mover un corte un dia no rompe nada.
  { DocNum: 7, DocDate: '2026-12-09', CreateDate: '2026-12-16', U_HX_FOLIO: '9007' },  // 7 d
  { DocNum: 8, DocDate: '2026-11-16', CreateDate: '2026-12-16', U_HX_FOLIO: '9008', U_HX_TIPO: 'TRANSFERENCIA' },  // 30 d
];
const r = A.repartir(docs);
ig([r.total, r.reciente, r.medio, r.viejo, r.sinFecha], [8, 3, 1, 3, 1], 'R01 reparto por antiguedad, fronteras de 7 y 30 dias incluidas');
ig(r.porAnio, { '2026': 1, '2024': 1, '2025': 1 }, 'R02 los viejos por año de la fecha contable');
ig(r.viejos.map(x => x.doc.DocNum), [4, 5, 3], 'R03 el mas antiguo primero');
ig(A.repartir(null).total, 0, 'R04 tolera entrada vacia');
ig(A.repartir([null, undefined]).total, 0, 'R05 tolera huecos');

/* ---- los campos de usuario se DESCUBREN, no se adivinan ---------------- */
const cu = A.camposUsuarioResumen(docs);
ig(cu.map(c => c.campo), ['U_HX_FOLIO', 'U_HX_TIPO'], 'U01 lista los campos U_ ordenados por cuantos vienen llenos');
ig(cu[0].llenos, 7, 'U02 cuenta los que traen valor');
ig([cu[1].veces, cu[1].llenos], [3, 2], 'U03 un campo vacio cuenta como visto pero no como lleno');
ig(cu[1].ejemplo, 'CONF_TRANSF', 'U04 el ejemplo es el PRIMER valor no vacio, no el ultimo');
ig(A.camposUsuarioResumen([{ DocNum: 1 }]), [], 'U05 un documento sin campos U_ no inventa ninguno');

// El campo que mas veces viene lleno va primero AUNQUE alfabeticamente sea el
// ultimo: el nombre del folio se reconoce porque viene en todas las filas.
const orden = A.camposUsuarioResumen([
  { U_AAA: '', U_ZZZ: '1' }, { U_AAA: '', U_ZZZ: '2' }, { U_AAA: 'x', U_ZZZ: '3' },
]);
ig(orden.map(c => c.campo), ['U_ZZZ', 'U_AAA'], 'U06 ordena por llenos, no alfabetico');
ig([orden[0].llenos, orden[1].llenos], [3, 1], 'U07 con su cuenta de llenos');

/* ---- la ventana y su guarda -------------------------------------------- */
ig(A.ventana('2026-12-17', 3), { desde: '2026-12-15', hasta: '2026-12-17', dias: 3 }, 'V01 tres dias incluyen hoy');
ig(A.ventana('2026-12-17', 1), { desde: '2026-12-17', hasta: '2026-12-17', dias: 1 }, 'V02 un dia es hoy');
ig(A.ventana('2026-12-17', 3, '2026-12-01', '2026-12-05'),
   { desde: '2026-12-01', hasta: '2026-12-05', dias: 5 }, 'V03 las fechas a mano mandan');
t(!!A.ventana('2026-12-17', 3, '2026-12-05', '2026-12-01').error, 'V04 rango al reves se rechaza');
t(!!A.ventana('2026-12-17', 400).error, 'V05 una ventana enorme se rechaza: es sonda, no carga historica');
t(A.ventana('2026-12-17', A.DIAS_TOPE).dias === A.DIAS_TOPE, 'V06 el tope mismo pasa');
ig(A.ventana('2026-12-17', 3, 'ayer').desde, '2026-12-15', 'V07 una fecha invalida cae al calculo por dias');
ig(A.restar('2026-01-01', 1), '2025-12-31', 'V08 restar cruza el año');

console.log('\n' + ok + ' ok · ' + mal + ' fallas');
process.exit(mal ? 1 : 0);
