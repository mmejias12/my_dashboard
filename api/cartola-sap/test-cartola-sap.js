// ============================================================================
//  api/cartola-sap/test-cartola-sap.js
//  Pruebas del endpoint. No toca el storage ni necesita @azure/storage-blob:
//  el cliente entra por module.exports._cliente y el SDK se carga diferido.
//
//      node api/cartola-sap/test-cartola-sap.js
// ============================================================================
'use strict';

const H = require('./index.js');
const T = H._test;

let ok = 0, mal = 0;
function es(nom, got, esp) {
  const a = JSON.stringify(got), b = JSON.stringify(esp);
  if (a === b) ok++;
  else { mal++; console.log('FALLA  ' + nom + '\n   esperado ' + b + '\n   obtuvo   ' + a); }
}
function cierto(nom, v) { es(nom, !!v, true); }

// =============================================================== 1. utilidades

es('fecha10 recorta el timestamp', T.fecha10('2026-11-03T00:00:00Z'), '2026-11-03');
es('fecha10 rechaza lo que no es fecha', T.fecha10('ayer'), null);
es('fecha10 con null', T.fecha10(null), null);

/*  "NO EXISTE" POR CODIGO, NUNCA POR EL TEXTO: un mes que todavia no se armo y
 *  una credencial mala son dos problemas distintos y no pueden verse iguales. */
cierto('esNoExiste por statusCode', T.esNoExiste({ statusCode: 404 }));
cierto('esNoExiste por code', T.esNoExiste({ code: 'BlobNotFound' }));
cierto('esNoExiste por details.errorCode', T.esNoExiste({ details: { errorCode: 'ContainerNotFound' } }));
es('esNoExiste NO por el texto del mensaje',
  T.esNoExiste({ statusCode: 403, message: 'The specified blob does not exist.' }), false);

/*  Los mismos nombres de parametro que api/cartola-proxy, para que cambiar la
 *  fuente en la pagina sea cambiar una URL y nada mas. */
es('lee fechainicial/fechafinal',
  T.leerRango({ fechainicial: '2026-01-01', fechafinal: '2026-01-31' }), { d1: '2026-01-01', d2: '2026-01-31' });
es('acepta fechaInicio/fechaFin',
  T.leerRango({ fechaInicio: '2026-01-01', fechaFin: '2026-01-31' }), { d1: '2026-01-01', d2: '2026-01-31' });
es('acepta desde/hasta',
  T.leerRango({ desde: '2026-01-01', hasta: '2026-01-31' }), { d1: '2026-01-01', d2: '2026-01-31' });
es('da vuelta el rango invertido',
  T.leerRango({ desde: '2026-01-31', hasta: '2026-01-01' }), { d1: '2026-01-01', d2: '2026-01-31' });
es('sin fechas devuelve null', T.leerRango({}), null);
es('con una sola fecha devuelve null', T.leerRango({ desde: '2026-01-01' }), null);
es('con fecha mal formada devuelve null', T.leerRango({ desde: '01-01-2026', hasta: '2026-01-31' }), null);

/*  El prefijo se normaliza con barra: sin eso, OS_CARTOLA_SAP_PREFIJO=cartola-sap
 *  pediria el blob "cartola-sap2026-11.json", que no existe, y el endpoint
 *  devolveria un arreglo vacio sin error. Un vacio silencioso es el peor modo
 *  de fallar de los tres. */
es('el prefijo por defecto', (() => { const v = process.env.OS_CARTOLA_SAP_PREFIJO;
  delete process.env.OS_CARTOLA_SAP_PREFIJO; const r = T.prefijo();
  if (v !== undefined) process.env.OS_CARTOLA_SAP_PREFIJO = v; return r; })(), 'cartola-sap/');
es('al prefijo sin barra se le agrega', (() => { const v = process.env.OS_CARTOLA_SAP_PREFIJO;
  process.env.OS_CARTOLA_SAP_PREFIJO = 'cartola-sap'; const r = T.prefijo();
  if (v === undefined) delete process.env.OS_CARTOLA_SAP_PREFIJO; else process.env.OS_CARTOLA_SAP_PREFIJO = v;
  return r; })(), 'cartola-sap/');
es('el contenedor por defecto', (() => { const v = process.env.OS_CARTOLA_CONTAINER;
  delete process.env.OS_CARTOLA_CONTAINER; const r = T.contenedor();
  if (v !== undefined) process.env.OS_CARTOLA_CONTAINER = v; return r; })(), 'redtec-os-cartola');

es('mesAnterior normal', T.mesAnterior('2026-03'), '2026-02');
es('mesAnterior cruza el anio', T.mesAnterior('2026-01'), '2025-12');

/*  Se lee UN MES ANTES del rango: la semana del 26 de octubre vive en el blob
 *  de octubre y puede solapar un rango que arranca el 1 de noviembre. */
es('el rango incluye el mes anterior',
  T.mesesDelRango('2026-11-01', '2026-11-30'), ['2026-10', '2026-11']);
es('un rango de varios meses',
  T.mesesDelRango('2026-02-15', '2026-04-10'), ['2026-01', '2026-02', '2026-03', '2026-04']);
es('un rango cruzando el anio',
  T.mesesDelRango('2026-01-05', '2026-01-20'), ['2025-12', '2026-01']);
es('un rango de un dia', T.mesesDelRango('2026-05-05', '2026-05-05'), ['2026-04', '2026-05']);

// ====================================================== 2. el filtro semanal

/*  Con grano semanal, "la fila cae en el rango" y "el periodo solapa el rango"
 *  son cosas distintas, y la primera pierde la semana del borde. */
const sem = { periodoDesde: '2026-10-26', periodoHasta: '2026-11-01', netoCLP: 100 };
cierto('la semana a caballo entra si el rango arranca en noviembre',
  T.solapa(sem, '2026-11-01', '2026-11-30'));
cierto('y tambien si el rango termina en octubre',
  T.solapa(sem, '2026-10-01', '2026-10-31'));
cierto('entra si el rango la contiene', T.solapa(sem, '2026-10-01', '2026-11-30'));
es('no entra si el rango es posterior', T.solapa(sem, '2026-11-02', '2026-11-30'), false);
es('no entra si el rango es anterior', T.solapa(sem, '2026-10-01', '2026-10-25'), false);
cierto('entra si el rango toca justo el ultimo dia', T.solapa(sem, '2026-11-01', '2026-11-01'));
cierto('entra si el rango toca justo el primer dia', T.solapa(sem, '2026-10-26', '2026-10-26'));

/*  Si la fila no trae periodo —una cartola vieja, diaria— se cae a `fecha`. */
cierto('sin periodo usa la fecha', T.solapa({ fecha: '2026-11-03' }, '2026-11-01', '2026-11-30'));
es('sin periodo ni fecha no entra', T.solapa({ netoCLP: 1 }, '2026-11-01', '2026-11-30'), false);

const BLOBS = [
  { mes: '2026-10', filas: [
    { periodoDesde: '2026-10-19', periodoHasta: '2026-10-25', cardCode: 'C1', itemCode: 'A', netoCLP: 10, netoUF: 1 },
    { periodoDesde: '2026-10-26', periodoHasta: '2026-11-01', cardCode: 'C2', itemCode: 'A', netoCLP: 20, netoUF: 2 },
    { periodoDesde: '2026-10-26', periodoHasta: '2026-11-01', cardCode: 'C1', itemCode: 'B', netoCLP: 5, netoUF: null }
  ]},
  { mes: '2026-11', filas: [
    { periodoDesde: '2026-11-02', periodoHasta: '2026-11-08', cardCode: 'C1', itemCode: 'A', netoCLP: 30, netoUF: 3 }
  ]}
];
const f = T.filtrar(BLOBS, '2026-11-01', '2026-11-30');
es('el filtro trae la semana del borde y la de noviembre', f.length, 3);
es('y deja fuera la que termina antes del rango',
  f.every(x => x.periodoDesde !== '2026-10-19'), true);
es('ordena por periodo y despues por cliente',
  f.map(x => x.periodoDesde + '/' + x.cardCode + '/' + x.itemCode),
  ['2026-10-26/C1/B', '2026-10-26/C2/A', '2026-11-02/C1/A']);
es('un blob sin filas no revienta', T.filtrar([{ mes: '2026-11' }], '2026-11-01', '2026-11-30'), []);
es('sin blobs devuelve vacio', T.filtrar([], '2026-11-01', '2026-11-30'), []);

/*  El rango EFECTIVO puede ser mas ancho que el pedido, y quien lee la cifra
 *  tiene derecho a saberlo. */
es('el rango efectivo se ensancha hacia atras',
  T.rangoEfectivo(f), { desde: '2026-10-26', hasta: '2026-11-08' });
es('el rango efectivo de nada es nulo', T.rangoEfectivo([]), { desde: null, hasta: null });

es('el resumen cuenta periodos, clientes y plata',
  T.resumen(f), { periodos: 2, clientes: 2, neto: 55, sin_uf: 1 });

// ================================================ 3. el handler, de punta a punta

function fakeStorage(porRuta) {
  const pedidas = [];
  return { pedidas, getContainerClient() { return {
    getBlobClient(ruta) {
      pedidas.push(ruta);
      return { async downloadToBuffer() {
        if (!porRuta[ruta]) {
          const e = new Error('The specified blob does not exist.');
          e.statusCode = 404; e.code = 'BlobNotFound'; throw e;
        }
        return Buffer.from(JSON.stringify(porRuta[ruta]), 'utf8');
      } };
    } }; } };
}

async function llamar(query, porRuta, metodo) {
  const connViejo = process.env.OS_STORAGE_CONN;
  process.env.OS_STORAGE_CONN = 'de-mentira';
  const st = porRuta === null ? null : fakeStorage(porRuta || {});
  H._cliente = st;
  const ctx = { res: null, log: { error() {} } };
  try { await H(ctx, { method: metodo || 'GET', query }); }
  finally {
    H._cliente = null;
    if (connViejo === undefined) delete process.env.OS_STORAGE_CONN;
    else process.env.OS_STORAGE_CONN = connViejo;
  }
  return { res: ctx.res, pedidas: st ? st.pedidas : [] };
}

(async () => {
  // --- OPTIONS
  const opt = await llamar({}, {}, 'OPTIONS');
  es('OPTIONS responde 204', opt.res.status, 204);
  cierto('con CORS', opt.res.headers['Access-Control-Allow-Origin'] === '*');

  // --- sin fechas
  const sinF = await llamar({}, {});
  es('sin fechas responde 400', sinF.res.status, 400);
  cierto('y explica que falta', /fechainicial y fechafinal/.test(sinF.res.body));

  // --- falta la credencial: se nombra la variable, nunca su valor
  const connViejo = process.env.OS_STORAGE_CONN;
  delete process.env.OS_STORAGE_CONN;
  const ctx = { res: null, log: { error() {} } };
  await H(ctx, { method: 'GET', query: { desde: '2026-11-01', hasta: '2026-11-30' } });
  if (connViejo !== undefined) process.env.OS_STORAGE_CONN = connViejo;
  es('sin credencial responde 500', ctx.res.status, 500);
  cierto('nombrando la variable que falta', /OS_STORAGE_CONN/.test(ctx.res.body));

  // --- camino feliz
  const RUTAS = {
    'cartola-sap/2026-10.json': BLOBS[0],
    'cartola-sap/2026-11.json': BLOBS[1]
  };
  const r = await llamar({ fechainicial: '2026-11-01', fechafinal: '2026-11-30' }, RUTAS);
  es('responde 200', r.res.status, 200);
  const cuerpo = JSON.parse(r.res.body);
  cierto('EL CUERPO ES UN ARREGLO PLANO, que es lo que la pagina espera',
    Array.isArray(cuerpo));
  es('con las filas que solapan el rango', cuerpo.length, 3);
  cierto('las filas traen los campos que consume la pagina',
    cuerpo.every(x => 'cardCode' in x && 'netoCLP' in x));
  es('lee el mes anterior al rango',
    r.pedidas.filter(x => x.startsWith('cartola-sap/')),
    ['cartola-sap/2026-10.json', 'cartola-sap/2026-11.json']);
  es('y busca el detalle diario de los mismos meses',
    r.pedidas.filter(x => x.startsWith('cartola-dias/')).sort(),
    ['cartola-dias/2026-10.json', 'cartola-dias/2026-11.json']);

  es('declara la fuente', r.res.headers['X-Cartola-Fuente'], 'sap');
  es('declara el grano', r.res.headers['X-Cartola-Grano'], 'semanal');
  es('declara el rango pedido', r.res.headers['X-Cartola-Pedido'], '2026-11-01..2026-11-30');
  es('declara el rango EFECTIVO, mas ancho que el pedido',
    [r.res.headers['X-Cartola-Desde'], r.res.headers['X-Cartola-Hasta']],
    ['2026-10-26', '2026-11-08']);
  es('declara el neto', r.res.headers['X-Cartola-Neto-CLP'], '55');
  es('declara cuantas filas no tienen UF', r.res.headers['X-Cartola-Sin-UF'], '1');
  es('sin meses faltantes la cabecera va vacia', r.res.headers['X-Cartola-Faltan'], '');

  // --- un mes del rango sin armar: se dice, no se calla
  const falta = await llamar({ fechainicial: '2026-11-01', fechafinal: '2026-12-31' }, RUTAS);
  es('con un mes sin armar igual responde 200', falta.res.status, 200);
  es('pero lo nombra en la cabecera', falta.res.headers['X-Cartola-Faltan'], '2026-12');

  /*  Que falte el mes ANTERIOR al rango no es un hueco del rango pedido. */
  const soloNov = await llamar({ fechainicial: '2026-11-01', fechafinal: '2026-11-30' },
    { 'cartola-sap/2026-11.json': BLOBS[1] });
  es('el mes anterior ausente no se reporta como falta',
    soloNov.res.headers['X-Cartola-Faltan'], '');
  es('y se devuelve lo que si hay', JSON.parse(soloNov.res.body).length, 1);

  // --- estricto: mejor fallar que devolver plata incompleta en silencio
  const estricto = await llamar(
    { fechainicial: '2026-11-01', fechafinal: '2026-12-31', estricto: '1' }, RUTAS);
  es('con ?estricto=1 un mes sin armar es 502', estricto.res.status, 502);
  cierto('y dice cual falta', /2026-12/.test(estricto.res.body));
  cierto('y no devuelve filas', !/periodoDesde/.test(estricto.res.body));

  const estrictoOk = await llamar(
    { fechainicial: '2026-11-01', fechafinal: '2026-11-30', estricto: '1' }, RUTAS);
  es('con ?estricto=1 y todo armado responde 200', estrictoOk.res.status, 200);

  // --- rango sin datos
  const vacio = await llamar({ fechainicial: '2026-01-01', fechafinal: '2026-01-31' }, RUTAS);
  es('un rango sin filas devuelve un arreglo vacio, no un error', vacio.res.status, 200);
  es('y el arreglo esta vacio', JSON.parse(vacio.res.body), []);

  // --- un error de verdad NO se confunde con un mes ausente
  const roto = { getContainerClient() { return { getBlobClient() { return {
    async downloadToBuffer() { const e = new Error('Server failed to authenticate');
      e.statusCode = 403; e.code = 'AuthenticationFailed'; throw e; } }; } }; } };
  process.env.OS_STORAGE_CONN = 'de-mentira';
  H._cliente = roto;
  const ctx2 = { res: null, log: { error() {} } };
  await H(ctx2, { method: 'GET', query: { desde: '2026-11-01', hasta: '2026-11-30' } });
  H._cliente = null;
  if (connViejo === undefined) delete process.env.OS_STORAGE_CONN;
  else process.env.OS_STORAGE_CONN = connViejo;
  es('una credencial mala es 502 y no un mes ausente', ctx2.res.status, 502);
  cierto('y lo dice', /no se pudo leer la cartola/.test(ctx2.res.body));

  // ------------------------------------- que SOLO LEA y no traiga credenciales
  const src = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  const sinCom = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const prohibido of ['upload', 'uploadData', 'deleteBlob', 'setMetadata', 'getBlockBlobClient'])
    es('el codigo no usa ' + prohibido + ' (SOLO LEE)', sinCom.indexOf(prohibido) >= 0, false);
  cierto('no sale a ninguna API del proveedor',
    !/apirdt1|RDTOut|https?:\/\//.test(sinCom));
  cierto('no trae ninguna llave escrita a mano',
    !/(REDTEC_API_KEY|m2s_live|api[_-]?key)\s*[:=]\s*['"][^'"]+['"]/i.test(sinCom));
  cierto('nunca imprime el valor de OS_STORAGE_CONN',
    sinCom.indexOf('OS_STORAGE_CONN') >= 0 &&
    !/(context\.log|console)\.[a-z]*\([^)]*process\.env\.OS_STORAGE_CONN/.test(sinCom));

  // ======================================================== detalle diario
  /*  LA LLAVE TIENE QUE SER LA MISMA que escribe backfill/armar-detalle-diario.js.
   *  Si las dos se separan, nada falla: simplemente no se pega nada y la
   *  pantalla vuelve a semana sin decir por que. Por eso se fija aca el
   *  literal, y el payload del armador declara el mismo texto. */
  es('la llave de pegado es semana|cliente|concepto',
    T.llaveFila({ periodoDesde: '2026-11-02', cardCode: 'C1', itemCode: 'SERV-EMISIONES' }),
    '2026-11-02|C1|SERV-EMISIONES');
  es('la llave tolera campos ausentes', T.llaveFila({ periodoDesde: '2026-11-02' }), '2026-11-02||');

  const filaBase = () => ({ periodoDesde: '2026-11-02', periodoHasta: '2026-11-08',
                            cardCode: 'C1', itemCode: 'SERV-EMISIONES',
                            cantidad: 100, netoCLP: 100000 });
  const diasOK = [{ fecha: '2026-11-03', cantidad: 60, netoCLP: 60000 },
                  { fecha: '2026-11-05', cantidad: 40, netoCLP: 40000 }];

  let fs1 = [filaBase()];
  let rp = T.pegarDias(fs1, [{ filas: [{ k: '2026-11-02|C1|SERV-EMISIONES', dias: diasOK }] }]);
  es('pega los dias cuando cuadran', rp, { pegadas: 1, descartadas: 0 });
  es('y la fila queda con sus dias', fs1[0].dias.length, 2);

  /*  LOS DOS BLOBS PUEDEN QUEDAR DESFASADOS: la cartola se rehace desde SAP y
   *  el detalle diario sigue siendo el viejo. Un dia viejo pegado a una semana
   *  nueva se ve creible y esta mal, asi que se verifica antes de pegar. */
  fs1 = [filaBase()];
  rp = T.pegarDias(fs1, [{ filas: [{ k: '2026-11-02|C1|SERV-EMISIONES',
    dias: [{ fecha: '2026-11-03', cantidad: 60, netoCLP: 60000 }] }] }]);
  es('descarta los dias cuya cantidad no da la semana', rp, { pegadas: 0, descartadas: 1 });
  cierto('y la fila se queda sin dias', fs1[0].dias === undefined);

  fs1 = [filaBase()];
  rp = T.pegarDias(fs1, [{ filas: [{ k: '2026-11-02|C1|SERV-EMISIONES',
    dias: [{ fecha: '2026-11-03', cantidad: 60, netoCLP: 60000 },
            { fecha: '2026-11-05', cantidad: 40, netoCLP: 39999 }] }] }]);
  es('descarta los dias cuya plata no da la semana', rp, { pegadas: 0, descartadas: 1 });

  /*  El caso que separa los dos controles: la PLATA da justo y la CANTIDAD no.
   *  Con un solo control esto pasaria, y la pantalla mostraria una semana cuyos
   *  dias suman bien en pesos y mal en pallets. */
  fs1 = [filaBase()];
  rp = T.pegarDias(fs1, [{ filas: [{ k: '2026-11-02|C1|SERV-EMISIONES',
    dias: [{ fecha: '2026-11-03', cantidad: 60, netoCLP: 60000 },
            { fecha: '2026-11-05', cantidad: 41, netoCLP: 40000 }] }] }]);
  es('descarta cuando la plata da pero la cantidad no', rp, { pegadas: 0, descartadas: 1 });

  /*  Un detalle VACIO significa "no hay detalle para esta fila", no "hay un
   *  detalle que no cuadra": no se cuenta como descartado. */
  fs1 = [filaBase()];
  rp = T.pegarDias(fs1, [{ filas: [{ k: '2026-11-02|C1|SERV-EMISIONES', dias: [] }] }]);
  es('un detalle vacio no es un descarte', rp, { pegadas: 0, descartadas: 0 });

  fs1 = [filaBase()];
  rp = T.pegarDias(fs1, [{ filas: [{ k: 'otra|llave|distinta', dias: diasOK }] }]);
  es('una llave que no calza no pega nada', rp, { pegadas: 0, descartadas: 0 });
  rp = T.pegarDias([filaBase()], [{}]);
  es('un blob de dias sin filas no revienta', rp, { pegadas: 0, descartadas: 0 });

  // --- de punta a punta, con el blob de dias presente
  const DIAS_BLOB = { mes: '2026-11', filas: [] };
  for (const f of JSON.parse(JSON.stringify(BLOBS[1].filas || BLOBS[1]))) {
    DIAS_BLOB.filas.push({ k: T.llaveFila(f), itemCode: f.itemCode,
      dias: [{ fecha: f.periodoDesde, cantidad: f.cantidad, netoCLP: Math.round(f.netoCLP) }] });
  }
  const RUTAS2 = { 'cartola-sap/2026-10.json': BLOBS[0],
                   'cartola-sap/2026-11.json': BLOBS[1],
                   'cartola-dias/2026-11.json': DIAS_BLOB };
  const rd = await llamar({ fechainicial: '2026-11-01', fechafinal: '2026-11-30' }, RUTAS2);
  es('con detalle diario sigue respondiendo 200', rd.res.status, 200);
  cierto('y declara cuantas filas quedaron con dia',
    Number(rd.res.headers['X-Cartola-Con-Dia']) > 0);
  es('ninguna descartada', rd.res.headers['X-Cartola-Dia-Descartado'], '0');
  cierto('el cuerpo trae los dias', JSON.parse(rd.res.body).some(x => Array.isArray(x.dias)));

  /*  Que el detalle diario NO exista es lo normal mientras no se arme, y no
   *  puede ser un error: la vista muestra la semana y ya. */
  const rs2 = await llamar({ fechainicial: '2026-11-01', fechafinal: '2026-11-30' },
    { 'cartola-sap/2026-10.json': BLOBS[0], 'cartola-sap/2026-11.json': BLOBS[1] });
  es('sin blob de dias responde 200 igual', rs2.res.status, 200);
  es('y declara cero filas con dia', rs2.res.headers['X-Cartola-Con-Dia'], '0');
  cierto('ninguna fila trae dias', !JSON.parse(rs2.res.body).some(x => 'dias' in x));

  /*  Un mes con detalle y otro sin el: se pega lo que hay y no se rompe nada. */
  const rMix = await llamar({ fechainicial: '2026-11-01', fechafinal: '2026-11-30' },
    { 'cartola-sap/2026-10.json': BLOBS[0], 'cartola-sap/2026-11.json': BLOBS[1],
      'cartola-dias/2026-11.json': DIAS_BLOB });
  es('con un mes sin detalle diario sigue respondiendo 200', rMix.res.status, 200);
  cierto('y pega el detalle del mes que si lo tiene',
    Number(rMix.res.headers['X-Cartola-Con-Dia']) > 0);

  /*  Interruptor para volver a semana sin desplegar nada. */
  const rOff = await llamar({ fechainicial: '2026-11-01', fechafinal: '2026-11-30', dias: '0' }, RUTAS2);
  es('con ?dias=0 no pega nada', rOff.res.headers['X-Cartola-Con-Dia'], '0');
  es('y ni siquiera pide los blobs de dias',
    rOff.pedidas.filter(x => x.startsWith('cartola-dias/')), []);

  es('el prefijo de dias por defecto', (() => { const v = process.env.OS_CARTOLA_DIAS_PREFIJO;
    delete process.env.OS_CARTOLA_DIAS_PREFIJO; const r = T.prefijoDias();
    if (v !== undefined) process.env.OS_CARTOLA_DIAS_PREFIJO = v; return r; })(), 'cartola-dias/');
  es('al prefijo de dias sin barra se le agrega', (() => { const v = process.env.OS_CARTOLA_DIAS_PREFIJO;
    process.env.OS_CARTOLA_DIAS_PREFIJO = 'cartola-dias'; const r = T.prefijoDias();
    if (v === undefined) delete process.env.OS_CARTOLA_DIAS_PREFIJO; else process.env.OS_CARTOLA_DIAS_PREFIJO = v;
    return r; })(), 'cartola-dias/');

  console.log('\n' + ok + ' pruebas OK' + (mal ? '   ' + mal + ' FALLAN' : ''));
  process.exit(mal ? 1 : 0);
})().catch(e => { console.error('la suite revento: ' + (e && e.stack || e)); process.exit(1); });
