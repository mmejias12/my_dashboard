#!/usr/bin/env node
'use strict';
// ============================================================================
//  backfill/sonda-cuadre-rojos.js  ·  M3DATA · el cuadre del pool, desde SAP
//
//  QUE CONTESTA. Si podemos reproducir con nuestros propios datos el desglose
//  que hoy nos entrega el proveedor en `cuadrerojos{clientes,retail}` — el
//  mismo que muestra el "Informe de Cuadre" de M2LINK — para poder consumirlo
//  directo y dejar de depender de apirdt1.
//
//  LOS CONCEPTOS NO SE ADIVINAN, SE MIDEN. La tentacion es escribir la tabla
//  de equivalencias de memoria y declarar que cuadra. Esta sonda hace lo
//  contrario: clasifica por el PAR DE BODEGAS de cada linea, suma, y pone el
//  resultado al lado del oficial concepto por concepto. Lo que no calza sale
//  con nombre y volumen en vez de repartirse en "otros".
//
//  LA COMPROBACION QUE NO NECESITA AL PROVEEDOR. Tres conceptos son el MISMO
//  movimiento visto de los dos lados, y por eso tienen que ser identicos y de
//  signo opuesto entre las dos patas:
//      transferencias           clientes (-)  =  retail (+)
//      salidaPalletReconfirmar  clientes (-)  =  retail (+)
//      entradaPalletReversa     clientes (+)  =  retail (-)
//  Medido en el informe del 01->07-dic-2026: 24.566 / 31 / 3.483 en los dos
//  lados. Si nuestra reconstruccion rompe ese espejo, esta mal, y se sabe sin
//  preguntarle nada a nadie. Por eso la fase C corre aunque no haya llave del
//  proveedor.
//
//  LO QUE YA SABEMOS QUE NO SE SEPARA POR BODEGAS: `transferencias` y
//  `salidaPalletReconfirmar` van las dos de CLIENTES a RETAIL, asi que el par
//  de bodegas no alcanza para distinguirlas. La sonda las informa SUMADAS y lo
//  dice; separarlas necesita un campo del documento que todavia no esta
//  medido. Un total que calza escondiendo esa mezcla seria exactamente el tipo
//  de cuadratura falsa que este archivo existe para evitar.
//
//  SOLO LEE. No escribe en SAP ni en el storage. Con --json escribe un archivo
//  local, que es lo que se le pidio, no un efecto de costado.
//
//  Credenciales SOLO por variable de entorno:
//      OS_STORAGE_CONN     (requerida)  los blobs de lineas de bodega
//      OS_SAP_CONTAINER    (opcional, default "redtec-os-sap")
//      REDTEC_API_KEY      (solo para la fase C contra el proveedor)
//      OS_OPS_HOST         (opcional, default "apirdt1.azurewebsites.net")
//
//  Uso (PowerShell):
//    node backfill/sonda-cuadre-rojos.js --desde=2026-12-01 --hasta=2026-12-07
//    node backfill/sonda-cuadre-rojos.js --desde=... --hasta=... --sin-oficial
//    node backfill/sonda-cuadre-rojos.js --desde=... --hasta=... --json=cuadre.json
//    node backfill/sonda-cuadre-rojos.js --desde=... --hasta=... --mapa=mapa-bodegas.json
// ============================================================================

const https = require('https');

const CONT = process.env.OS_SAP_CONTAINER || 'redtec-os-sap';
const PREFIJO_LINEAS = 'lineasbod/';
const API_HOST = process.env.OS_OPS_HOST || 'apirdt1.azurewebsites.net';

/*  EL PALLET ROJO. Mismo codigo que usa sonda-oinm-bodega.js. Va declarado y
 *  no deducido: un informe de pallet rojo que sume otro articulo no se nota
 *  mirando el total, se nota meses despues. */
const ITEM_DEF = '11111111110';

const args = process.argv.slice(2);
const OPCIONES = ['desde', 'hasta', 'item', 'mapa', 'json', 'reglas', 'fecha'];

/*  CON QUE FECHA SE UBICA UNA LINEA EN EL CALENDARIO.
 *
 *  Por omision la del documento (DocDate). La extraccion guarda tambien
 *  CreaDate, la de creacion, y las dos no coinciden: un documento se puede
 *  crear un dia y fecharse otro.
 *
 *  SE PROBO Y QUEDO DESCARTADA. Medido el 23-dic sobre noviembre completo:
 *      DocDate    16 dias con brecha, suma en valor absoluto  3.524
 *      CreaDate   26 dias con brecha, suma en valor absoluto 12.404
 *  El neto del mes no se mueve (+80 con las dos), porque es el mismo conjunto
 *  de documentos; lo unico que cambia es como se reparten en dias, y con
 *  CreaDate se reparte PEOR. Transferencias tambien empeora: de +5 en un solo
 *  dia a -38 repartido.
 *
 *  CONCLUSION: **DocDate es la fecha correcta.** La opcion se deja porque la
 *  medicion vale mas escrita que repetida, no porque haya algo que probar. */
const CAMPOS_FECHA = ['DocDate', 'CreaDate'];
const BANDERAS = ['sin-oficial', 'detalle', 'por-bodega', 'sin-reglas-fijas', 'por-dia'];

function opcion(nombre, porOmision) {
  const pre = '--' + nombre + '=';
  for (const a of args) if (a.startsWith(pre)) return a.slice(pre.length);
  return porOmision;
}
function bandera(nombre) { return args.indexOf('--' + nombre) >= 0; }

/* ── los universos del pool ─────────────────────────────────────────────── */

/*  TRES UNIVERSOS Y NADA MAS, porque son los tres que el cuadre distingue:
 *  lo que esta en manos de CLIENTES, lo que esta en RETAIL, y lo que esta
 *  dentro de REDTEC (planta, inspeccion, reparacion, pintura, disponible...).
 *
 *  REDTEC se reconoce por el PREFIJO del codigo de bodega (RT13 Santiago,
 *  RT07 Talca, RT04 Coquimbo). Una planta nueva con otro prefijo NO cae en
 *  REDTEC por omision: cae en desconocido y se informa, que es como se ve que
 *  apareció en vez de quedar invisible dentro de un total. */
const MAPA_BASE = {
  CLIENTES: 'CLIENTES',
  RETAIL: 'RETAIL',
  RETAILERS: 'RETAIL'
};
const PREFIJO_REDTEC = /^RT\d{2}-/i;

function universoDe(codigo, mapa) {
  const c = String(codigo == null ? '' : codigo).trim().toUpperCase();
  if (!c) return null;                       // una punta que el documento no tiene
  const m = mapa || MAPA_BASE;
  if (Object.prototype.hasOwnProperty.call(m, c)) return m[c];
  if (PREFIJO_REDTEC.test(c)) return 'REDTEC';
  return '?';                                // desconocido, y se informa
}

/*  EL CONCEPTO SALE DEL PAR DE UNIVERSOS, no del tipo de documento.
 *
 *  `transferencias` y `salidaPalletReconfirmar` comparten par (CLIENTES ->
 *  RETAIL) y por eso devuelven la MISMA clave: no se pueden separar con lo que
 *  hay en la linea. La separacion exige un campo del documento que todavia no
 *  esta medido, y hasta entonces la sonda informa la suma y lo declara. */
const PARES = {
  'REDTEC>CLIENTES': 'emision',
  'CLIENTES>REDTEC': 'devolucion',
  'CLIENTES>RETAIL': 'transferencias+reconfirmar',
  'RETAIL>CLIENTES': 'entradaPalletReversa',
  'RETAIL>REDTEC': 'retiros',
  'REDTEC>RETAIL': 'otrasEntradas'
};

function conceptoDePar(desde, hacia) {
  if (!desde || !hacia) return null;         // una sola punta: no es un par
  if (desde === hacia) return 'interno';     // netea dentro del mismo universo
  return PARES[desde + '>' + hacia] || null;
}

/*  REGLAS POR PAR DE BODEGAS CONCRETAS, para probar una hipotesis sin tocar
 *  codigo. La llave es "DESDE > HACIA" con los codigos REALES de bodega —no
 *  los universos— y el valor es el concepto al que va esa linea, o "fuera"
 *  para dejarla fuera del cuadre.
 *
 *  POR QUE EXISTE. La primera corrida contra el proveedor dejo dos brechas, y
 *  las dos se explican por pares concretos: CLIENTES > RT13-105 valia 540, que
 *  es EXACTAMENTE la brecha de devolucion. Cambiar la tabla PARES para probar
 *  eso significaria recompilar la idea de "devolucion" para todas las bodegas;
 *  una regla por par deja probar la hipotesis, verla cuadrar o no, y recien
 *  entonces decidir si se vuelve definitiva.
 *
 *  LO QUE UNA REGLA NO PUEDE HACER es inventar un concepto que el cuadre sume:
 *  un destino que no sea uno de los conceptos conocidos manda la linea a
 *  `reclasificadas`, que se informa aparte y NO entra en ninguna pata. Asi una
 *  regla mal puesta se nota por un total que baja, no por uno que cuadra. */
const CONCEPTOS_VALIDOS = ['emision', 'devolucion', 'transferencias+reconfirmar',
                           'entradaPalletReversa', 'retiros', 'otrasEntradas'];

/*  LAS DOS REGLAS CONFIRMADAS, con el numero que las confirma.
 *
 *  Nacieron como hipotesis del desglose por bodega del 01->07-dic y se
 *  probaron contra NOVIEMBRE CERRADO, que es donde la consolidada del
 *  proveedor ya esta al dia y las dos fuentes coinciden:
 *
 *    CLIENTES > RT13-105   saca 3.124 y la brecha de devolucion pasa de
 *                          +3.244 a +120. RT13-105 es DISPONIBLE, el final
 *                          del recorrido de planta: un pallet que vuelve ahi
 *                          desde un cliente es una emision revertida, no una
 *                          devolucion recibida.
 *    RT04-160 > CLIENTES   saca 3.164 y la brecha de emision pasa de +3.244
 *                          a +80. RT04-160 (Coquimbo) recibe de RETAIL y
 *                          entrega a CLIENTES el MISMO volumen: es transito.
 *                          El retiro que lo alimenta SI se cuenta —retiros
 *                          cuadra exacto—, asi que contar tambien la salida
 *                          seria contar el mismo pallet dos veces.
 *
 *  SE PUEDEN APAGAR con --sin-reglas-fijas, que es como se vuelve a ver el
 *  efecto sin tener que acordarse de los numeros. */
const REGLAS_FIJAS = {
  'CLIENTES > RT13-105': 'fuera',
  'RT04-160 > CLIENTES': 'fuera'
};

function reglaDe(reglas, desde, hacia) {
  if (!reglas) return null;
  const k = String(desde == null ? '' : desde).trim().toUpperCase() + ' > ' +
            String(hacia == null ? '' : hacia).trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(reglas, k) ? reglas[k] : null;
}

/* ── clasificar nuestras lineas ─────────────────────────────────────────── */

const CERO_CLIENTES = () => ({
  emision: 0, devolucion: 0, 'transferencias+reconfirmar': 0, entradaPalletReversa: 0
});
const CERO_RETAIL = () => ({
  'transferencias+reconfirmar': 0, entradaPalletReversa: 0, retiros: 0, otrasEntradas: 0
});

/*  Agrupa las lineas del rango en los conceptos del cuadre.
 *
 *  UNA LINEA CON UNA SOLA PUNTA (salida o entrada de mercancias) NO es un par
 *  y no entra en ningun concepto: son los documentos de produccion, que mueven
 *  el pool total pero no mueven pallets entre universos. Se cuentan aparte en
 *  `unaPunta` en vez de descartarse en silencio, porque si ese numero crece
 *  significa que algo dejo de registrarse como traspaso. */
function clasificar(lineas, mapa, reglas) {
  const cl = CERO_CLIENTES(), re = CERO_RETAIL();
  const interno = {}, sinPar = [], bodegas = {}, pares = {}, reclasificadas = {};
  let unaPunta = 0, palletsUnaPunta = 0, usadas = 0;

  /*  EL DESGLOSE POR PAR REAL DE BODEGAS. Cuando un concepto no cuadra contra
   *  el oficial, la pregunta siguiente es siempre la misma: que bodega sobra.
   *  Sin esto hay que ir a mano al blob; con esto la culpable se ve sola. */
  const anotar = (concepto, d, h, q) => {
    const k = String(d).trim().toUpperCase() + ' > ' + String(h).trim().toUpperCase();
    if (!pares[concepto]) pares[concepto] = {};
    pares[concepto][k] = (pares[concepto][k] || 0) + q;
  };

  (lineas || []).forEach(function (l) {
    if (!l) return;
    const q = Number(l.cantidad);
    if (!isFinite(q) || q === 0) return;
    const uD = universoDe(l.desde, mapa), uH = universoDe(l.hacia, mapa);

    [[l.desde, uD], [l.hacia, uH]].forEach(function (p) {
      if (p[0] == null) return;
      const k = String(p[0]).trim().toUpperCase();
      if (!bodegas[k]) bodegas[k] = { universo: p[1], lineas: 0, pallets: 0 };
      bodegas[k].lineas++; bodegas[k].pallets += q;
    });

    if (!uD || !uH) { unaPunta++; palletsUnaPunta += q; return; }

    /*  La regla del par concreto manda sobre la del universo: es mas
     *  especifica y es la que se esta probando. */
    const forzado = reglaDe(reglas, l.desde, l.hacia);
    if (forzado && CONCEPTOS_VALIDOS.indexOf(forzado) < 0) {
      const k = String(l.desde).trim().toUpperCase() + ' > ' +
                String(l.hacia).trim().toUpperCase() + ' -> ' + forzado;
      reclasificadas[k] = (reclasificadas[k] || 0) + q;
      return;
    }
    const c = forzado || conceptoDePar(uD, uH);
    if (c === 'interno') {
      const k = uD + '>' + uH;
      interno[k] = (interno[k] || 0) + q;
      return;
    }
    if (!c) { sinPar.push({ desde: uD, hacia: uH, cantidad: q }); return; }

    usadas++;
    anotar(c, l.desde, l.hacia, q);
    // El mismo movimiento toca las dos patas, cada una por su lado.
    if (c === 'emision') cl.emision += q;
    else if (c === 'devolucion') cl.devolucion += q;
    else if (c === 'transferencias+reconfirmar') {
      cl['transferencias+reconfirmar'] += q;
      re['transferencias+reconfirmar'] += q;
    } else if (c === 'entradaPalletReversa') {
      cl.entradaPalletReversa += q;
      re.entradaPalletReversa += q;
    } else if (c === 'retiros') re.retiros += q;
    else if (c === 'otrasEntradas') re.otrasEntradas += q;
  });

  return {
    clientes: cl, retail: re, interno: interno, sinPar: sinPar, pares: pares,
    reclasificadas: reclasificadas,
    bodegas: bodegas, unaPunta: unaPunta, palletsUnaPunta: palletsUnaPunta, usadas: usadas
  };
}

/*  El neto de cada pata, con los signos del informe. */
function netoClientes(c) {
  return c.emision - c.devolucion - c['transferencias+reconfirmar'] + c.entradaPalletReversa;
}
function netoRetail(r) {
  return r['transferencias+reconfirmar'] + r.otrasEntradas - r.entradaPalletReversa - r.retiros;
}

/*  LA LEY DEL CAMPO. Lo unico que cambia el total en manos de terceros son
 *  las lineas que cruzan la frontera con REDTEC: entra por emision y por
 *  otras entradas, sale por devolucion y por retiros. Todo lo demas se mueve
 *  entre clientes y retail y netea cero entre las dos patas.
 *
 *  OTRAS ENTRADAS ES REDTEC -> RETAIL, asi que TAMBIEN cruza. La primera
 *  version de esta funcion la dejaba fuera y cuadraba igual, porque en el
 *  informe del 01->07-dic valia cero: la identidad se cumplia por casualidad.
 *  Lo encontro una mutacion del arnes, no una lectura del codigo.
 *
 *  Verificado contra el informe del 01->07-dic-2026:
 *      28.299 + 0 - 3.347 - 23.885 = +1.067 = (+3.838) + (-2.771) */
function leyDelCampo(cl, re) {
  const frontera = cl.emision + re.otrasEntradas - cl.devolucion - re.retiros;
  const patas = netoClientes(cl) + netoRetail(re);
  return { frontera: frontera, patas: patas, cuadra: frontera === patas, brecha: patas - frontera };
}

/*  EL ESPEJO. Los conceptos compartidos tienen que valer lo mismo en las dos
 *  patas. Acá eso se cumple POR CONSTRUCCION —la misma linea suma en ambas— y
 *  justamente por eso la comprobacion vale: el dia que alguien separe los dos
 *  caminos, esto lo detecta. */
function espejo(cl, re) {
  const pares = [
    ['transferencias+reconfirmar', cl['transferencias+reconfirmar'], re['transferencias+reconfirmar']],
    ['entradaPalletReversa', cl.entradaPalletReversa, re.entradaPalletReversa]
  ];
  return pares.map(function (p) {
    return { concepto: p[0], clientes: p[1], retail: p[2], cuadra: p[1] === p[2], brecha: p[1] - p[2] };
  });
}

/* ── el contraste contra el oficial ─────────────────────────────────────── */

/*  El oficial separa transferencias de salidaPalletReconfirmar; nosotros no.
 *  Se suman los dos ANTES de comparar y la fila lo dice: comparar nuestra suma
 *  contra una sola de las dos daria una diferencia que no significa nada. */
function contrastar(nuestro, oficial) {
  if (!oficial) return null;
  const o = oficial;
  const filas = [];
  const fila = (concepto, nos, ofi, nota) => filas.push({
    concepto: concepto, nuestro: nos, oficial: ofi, brecha: nos - ofi,
    cuadra: nos === ofi, nota: nota || ''
  });

  if (nuestro.lado === 'clientes') {
    fila('emision', nuestro.c.emision, o.emision);
    fila('devolucion', nuestro.c.devolucion, o.devolucion);
    fila('transferencias + reconfirmar', nuestro.c['transferencias+reconfirmar'],
         o.transferencias + o.salidaPalletReconfirmar, 'el oficial las separa; nosotros no');
    fila('entradaPalletReversa', nuestro.c.entradaPalletReversa, o.entradaPalletReversa);
  } else {
    fila('transferencias + reconfirmar', nuestro.c['transferencias+reconfirmar'],
         o.transferencias + o.salidaPalletReconfirmar, 'el oficial las separa; nosotros no');
    fila('otrasEntradas', nuestro.c.otrasEntradas, o.otrasEntradas);
    fila('entradaPalletReversa', nuestro.c.entradaPalletReversa, o.entradaPalletReversa);
    fila('retiros', nuestro.c.retiros, o.retiros);
    /*  `reubicacionSistema` y `otrasSalidas` NO se comparan: la primera sale
     *  del espejo de ubicaciones que el Service Layer no expone (lo declara la
     *  propia pagina del proveedor), asi que no tenemos con que reproducirla.
     *  Se informa aparte para que su tamaño se vea. */
  }
  return filas;
}

/* ── io ─────────────────────────────────────────────────────────────────── */

function mesesDe(desde, hasta) {
  const out = [];
  let a = Number(desde.slice(0, 4)), m = Number(desde.slice(5, 7));
  const aF = Number(hasta.slice(0, 4)), mF = Number(hasta.slice(5, 7));
  while (a < aF || (a === aF && m <= mF)) {
    out.push(a + '-' + String(m).padStart(2, '0'));
    m++; if (m > 12) { m = 1; a++; }
  }
  return out;
}

function esFecha(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }

/*  Pide el cuadre oficial al proveedor. SIN LLAVE EN DURO: si falta la
 *  variable, la fase C se salta y se dice, en vez de llevar un literal que
 *  sobreviva a la rotacion de la credencial. */
function pedirOficial(universo, desde, hasta) {
  const key = process.env.REDTEC_API_KEY;
  if (!key) return Promise.reject(new Error('Falta REDTEC_API_KEY'));
  const path = '/api/RDTOut/cuadrerojos' + (universo === 'clientes' ? 'clientes' : 'retail') +
               'xrangofechas?desde=' + encodeURIComponent(desde) + '&hasta=' + encodeURIComponent(hasta);
  return new Promise(function (ok, ko) {
    const rq = https.request({
      hostname: API_HOST, port: 443, path: path, method: 'GET',
      headers: { 'Accept': 'application/json', 'X-Api-Key': key }
    }, function (res) {
      const ch = [];
      res.on('data', c => ch.push(c));
      res.on('end', function () {
        const body = Buffer.concat(ch).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return ko(new Error('RDTOut ' + res.statusCode + ': ' + body.slice(0, 160)));
        }
        try {
          const j = JSON.parse(body);
          const d = (j && j.data) ? j.data : j;
          const n = v => { const x = Number(v); return isFinite(x) ? x : 0; };
          ok({
            saldoInicial: n(d.saldoInicial), saldoFinal: n(d.saldoFinal),
            emision: n(d.emision), devolucion: n(d.devolucion),
            transferencias: n(d.transferencias), entradaPalletReversa: n(d.entradaPalletReversa),
            salidaPalletReconfirmar: n(d.salidaPalletReconfirmar), retiros: n(d.retiros),
            otrasEntradas: n(d.otrasEntradas), otrasSalidas: n(d.otrasSalidas),
            reubicacionSistema: n(d.reubicacionSistema)
          });
        } catch (e) { ko(new Error('JSON invalido de RDTOut: ' + body.slice(0, 160))); }
      });
    });
    rq.on('error', ko);
    rq.setTimeout(30000, function () { rq.destroy(); ko(new Error('Timeout RDTOut')); });
    rq.end();
  });
}

/* ── presentacion ───────────────────────────────────────────────────────── */

const mil = n => Number(n).toLocaleString('es-CL', { maximumFractionDigits: 0 });
const sig = n => (Number(n) > 0 ? '+' : '') + mil(n);

function tabla(filas) {
  const anchoC = Math.max(22, ...filas.map(f => f.concepto.length));
  console.log('  ' + 'concepto'.padEnd(anchoC) + '  ' + 'nuestro'.padStart(12) +
              '  ' + 'oficial'.padStart(12) + '  ' + 'brecha'.padStart(10));
  filas.forEach(function (f) {
    console.log('  ' + f.concepto.padEnd(anchoC) + '  ' + mil(f.nuestro).padStart(12) +
                '  ' + mil(f.oficial).padStart(12) + '  ' + sig(f.brecha).padStart(10) +
                (f.cuadra ? '  ok' : '  <-- NO CUADRA') + (f.nota ? '   · ' + f.nota : ''));
  });
}

/* ── main ───────────────────────────────────────────────────────────────── */

async function main() {
  const mala = args.find(a => a.startsWith('--') &&
    !OPCIONES.some(o => a.startsWith('--' + o + '=')) && BANDERAS.indexOf(a.slice(2)) < 0);
  if (mala) { console.error('Opcion desconocida: ' + mala); process.exit(1); }

  const desde = opcion('desde', null), hasta = opcion('hasta', null);
  if (!esFecha(desde) || !esFecha(hasta)) {
    console.error('Faltan --desde=AAAA-MM-DD y --hasta=AAAA-MM-DD'); process.exit(1);
  }
  if (desde > hasta) { console.error('El rango esta al reves'); process.exit(1); }
  if (!process.env.OS_STORAGE_CONN) { console.error('Falta OS_STORAGE_CONN'); process.exit(1); }

  const item = opcion('item', ITEM_DEF);
  let mapa = MAPA_BASE;
  const rutaMapa = opcion('mapa', null);
  if (rutaMapa) {
    const extra = JSON.parse(require('fs').readFileSync(rutaMapa, 'utf8'));
    mapa = Object.assign({}, MAPA_BASE, extra);
  }

  console.log('\n== cuadre del pool · ' + desde + ' -> ' + hasta + ' · item ' + item + ' ==\n');

  const { BlobServiceClient } = require('@azure/storage-blob');
  const cc = BlobServiceClient.fromConnectionString(process.env.OS_STORAGE_CONN).getContainerClient(CONT);

  const meses = mesesDe(desde, hasta);
  let lineas = [], faltan = [];
  for (const m of meses) {
    const b = cc.getBlobClient(PREFIJO_LINEAS + m + '.json');
    if (!(await b.exists())) { faltan.push(m); continue; }
    const j = JSON.parse((await b.downloadToBuffer()).toString('utf8'));
    const arr = Array.isArray(j) ? j : (j.filas || j.lineas || []);
    lineas = lineas.concat(arr);
  }
  if (faltan.length) {
    console.log('  OJO · faltan los blobs de ' + faltan.join(', ') +
                '. Sin ellos el rango esta incompleto y lo que siga NO prueba nada.');
    console.log('  Se extraen con: node backfill/backfill-sap-bin.js ' +
                faltan[0] + ' ' + faltan[faltan.length - 1] + ' --forzar\n');
  }

  const campoFecha = opcion('fecha', 'DocDate');
  if (CAMPOS_FECHA.indexOf(campoFecha) < 0) {
    console.error('--fecha tiene que ser uno de: ' + CAMPOS_FECHA.join(', ')); process.exit(1);
  }
  const diaDe = l => String((l && l[campoFecha]) || '').slice(0, 10);
  if (campoFecha !== 'DocDate') {
    console.log('  ubicando cada línea por ' + campoFecha + ' en vez de DocDate.\n');
  }

  const delRango = lineas.filter(l => l && String(l.ItemCode) === String(item) &&
                                      diaDe(l) >= desde && diaDe(l) <= hasta);
  console.log('  lineas leidas: ' + mil(lineas.length) + ' · del item y del rango: ' +
              mil(delRango.length) + '\n');
  if (!delRango.length) {
    console.log('  No hay nada que medir. Revisa el item o el rango.\n'); process.exit(1);
  }

  let reglas = bandera('sin-reglas-fijas') ? {} : Object.assign({}, REGLAS_FIJAS);
  if (bandera('sin-reglas-fijas')) {
    console.log('  --sin-reglas-fijas: las dos reglas confirmadas quedan APAGADAS. ' +
                'Esto NO es el cuadre bueno; sirve para ver cuánto aportan.\n');
  }
  const rutaReglas = opcion('reglas', null);
  if (rutaReglas) {
    const extra = JSON.parse(require('fs').readFileSync(rutaReglas, 'utf8'));
    reglas = Object.assign(reglas, extra);
    console.log('  ' + Object.keys(extra).length + ' regla(s) extra cargadas de ' + rutaReglas +
                '. Lo que salga de acá vale para ESA hipótesis, no es el cuadre por omisión.\n');
  }
  const r = clasificar(delRango, mapa, reglas);

  // ── FASE A · el mapa de bodegas ────────────────────────────────────────
  console.log('-- A · las bodegas que movieron --');
  const bods = Object.keys(r.bodegas).map(k => Object.assign({ cod: k }, r.bodegas[k]))
                     .sort((a, b) => b.pallets - a.pallets);
  bods.slice(0, bandera('detalle') ? bods.length : 15).forEach(function (b) {
    console.log('  ' + b.cod.padEnd(26) + (b.universo || '-').padEnd(10) +
                mil(b.pallets).padStart(12) + ' pallets en ' + mil(b.lineas) + ' lineas');
  });
  const sinU = bods.filter(b => b.universo === '?');
  if (sinU.length) {
    console.log('\n  ' + sinU.length + ' bodega(s) SIN UNIVERSO, y su movimiento no entra en ningun');
    console.log('  concepto. Hay que declararlas antes de creerle al cuadre:');
    sinU.forEach(b => console.log('    ' + b.cod + '  ' + mil(b.pallets) + ' pallets'));
    console.log('  Se declaran en un json y se pasa con --mapa=, por ejemplo:');
    console.log('    { "' + sinU[0].cod + '": "RETAIL" }');
  }

  // ── FASE B · nuestro cuadre ────────────────────────────────────────────
  console.log('\n-- B · nuestro cuadre, por pata --');
  console.log('  CLIENTES');
  console.log('    emision                      ' + sig(r.clientes.emision).padStart(12));
  console.log('    devolucion                   ' + sig(-r.clientes.devolucion).padStart(12));
  console.log('    transferencias + reconfirmar ' + sig(-r.clientes['transferencias+reconfirmar']).padStart(12));
  console.log('    entrada pallet (reversa)     ' + sig(r.clientes.entradaPalletReversa).padStart(12));
  console.log('    neto                         ' + sig(netoClientes(r.clientes)).padStart(12));
  console.log('  RETAIL');
  console.log('    transferencias + reconfirmar ' + sig(r.retail['transferencias+reconfirmar']).padStart(12));
  console.log('    otras entradas               ' + sig(r.retail.otrasEntradas).padStart(12));
  console.log('    entrada pallet (reversa)     ' + sig(-r.retail.entradaPalletReversa).padStart(12));
  console.log('    retiros                      ' + sig(-r.retail.retiros).padStart(12));
  console.log('    neto                         ' + sig(netoRetail(r.retail)).padStart(12));

  if (r.unaPunta) {
    console.log('\n  ' + mil(r.unaPunta) + ' linea(s) de una sola punta (' + mil(r.palletsUnaPunta) +
                ' pallets): son los documentos de produccion. Mueven el pool total,');
    console.log('  no mueven pallets entre universos, y por eso no entran en el cuadre.');
  }
  const internos = Object.keys(r.interno);
  if (internos.length) {
    console.log('  movimiento interno (netea dentro de su universo): ' +
                internos.map(k => k + ' ' + mil(r.interno[k])).join(' · '));
  }
  if (r.sinPar.length) {
    const tot = r.sinPar.reduce((a, x) => a + x.cantidad, 0);
    console.log('  ' + mil(r.sinPar.length) + ' linea(s) con un par que no es ningun concepto (' +
                mil(tot) + ' pallets) <-- MIRAR');
  }

  if (bandera('por-bodega')) {
    console.log('\n  desglose por par real de bodegas:');
    Object.keys(r.pares).forEach(function (c) {
      console.log('    ' + c);
      Object.keys(r.pares[c]).sort((a, b) => r.pares[c][b] - r.pares[c][a]).forEach(function (k) {
        console.log('      ' + k.padEnd(30) + mil(r.pares[c][k]).padStart(12));
      });
    });
  }

  const recl = Object.keys(r.reclasificadas);
  if (recl.length) {
    console.log('\n  sacadas del cuadre por regla:');
    recl.forEach(k => console.log('    ' + k.padEnd(44) + mil(r.reclasificadas[k]).padStart(12)));
  }

  // ── FASE C · el espejo y la ley del campo ──────────────────────────────
  console.log('\n-- C · controles que no necesitan al proveedor --');
  espejo(r.clientes, r.retail).forEach(function (e) {
    console.log('  espejo ' + e.concepto.padEnd(30) + mil(e.clientes).padStart(12) + ' / ' +
                mil(e.retail).padStart(12) + (e.cuadra ? '  ok' : '  <-- ROTO'));
  });
  const ley = leyDelCampo(r.clientes, r.retail);
  console.log('  ley del campo · frontera con REDTEC ' + sig(ley.frontera).padStart(12));
  console.log('                 suma de las dos patas ' + sig(ley.patas).padStart(12) +
              (ley.cuadra ? '  ok' : '  <-- NO CUADRA, brecha ' + sig(ley.brecha)));

  // ── FASE D · contra el oficial ─────────────────────────────────────────
  let oficial = null;
  if (bandera('sin-oficial')) {
    console.log('\n-- D · contra el proveedor: SALTADA por --sin-oficial --');
  } else {
    console.log('\n-- D · contra el proveedor --');
    try {
      const [oc, or_] = await Promise.all([
        pedirOficial('clientes', desde, hasta),
        pedirOficial('retail', desde, hasta)
      ]);
      oficial = { clientes: oc, retail: or_ };
      console.log('\n  CLIENTES');
      tabla(contrastar({ lado: 'clientes', c: r.clientes }, oc));
      console.log('\n  RETAIL');
      tabla(contrastar({ lado: 'retail', c: r.retail }, or_));
      console.log('\n  no comparables (no tenemos con que reproducirlas):');
      console.log('    otrasSalidas        ' + mil(or_.otrasSalidas).padStart(12));
      console.log('    reubicacionSistema  ' + mil(or_.reubicacionSistema).padStart(12) +
                  '   sale del espejo de ubicaciones, que el Service Layer no expone');
      console.log('\n  saldos del oficial · clientes ' + mil(oc.saldoInicial) + ' -> ' + mil(oc.saldoFinal) +
                  ' · retail ' + mil(or_.saldoInicial) + ' -> ' + mil(or_.saldoFinal));
    } catch (e) {
      console.log('  no se pudo consultar al proveedor: ' + (e && e.message));
      console.log('  Las fases A a C siguen valiendo; para correr sin esto usa --sin-oficial.');
    }
  }

  /*  DONDE ESTA LA BRECHA QUE QUEDA. Con el mes entero se sabe cuanto, no
   *  donde. Dia por dia, una brecha concentrada en el primero o el ultimo es
   *  un problema de borde de rango, y una repartida es otra cosa. Son una
   *  llamada por dia, de unos pocos KB: despreciable al lado de los 16,9 MB
   *  que cuesta una consulta de diez dias de operaciones. */
  if (bandera('por-dia') && oficial) {
    console.log('\n-- E · dónde está la brecha, día por día --');
    const dias = [];
    for (let d = new Date(desde + 'T00:00:00Z'); d <= new Date(hasta + 'T00:00:00Z');
         d.setUTCDate(d.getUTCDate() + 1)) dias.push(d.toISOString().slice(0, 10));
    let conBrecha = 0, sumaE = 0, brutoE = 0;
    for (const dia of dias) {
      const rd = clasificar(delRango.filter(l => diaDe(l) === dia), mapa, reglas);
      let od = null;
      try { od = await pedirOficial('clientes', dia, dia); }
      catch (e) { console.log('  ' + dia + '  no se pudo consultar: ' + (e && e.message)); continue; }
      const be = rd.clientes.emision - od.emision;
      const bd = rd.clientes.devolucion - od.devolucion;
      const bt = rd.clientes['transferencias+reconfirmar'] - (od.transferencias + od.salidaPalletReconfirmar);
      if (be || bd || bt) {
        conBrecha++; sumaE += be; brutoE += Math.abs(be);
        console.log('  ' + dia + '  emisión ' + sig(be).padStart(8) +
                    '  devolución ' + sig(bd).padStart(8) + '  transf ' + sig(bt).padStart(8));
      }
    }
    console.log('  ' + conBrecha + ' de ' + dias.length + ' día(s) con brecha' +
                (conBrecha ? '' : ' — el mes cuadra día por día'));
    /*  LA FORMA DE LA BRECHA DICE QUE ES. Una suma de valores absolutos muy
     *  por encima del neto significa que los días se compensan entre sí, y
     *  eso no son documentos de más: son los mismos documentos en días
     *  distintos. Un solo día con brecha es un documento concreto que se
     *  puede ir a mirar. */
    if (conBrecha) {
      const neto = Math.abs(sumaE), bruto = brutoE;
      console.log('  emisión · neto del mes ' + sig(sumaE) + ' · suma de los días en valor absoluto ' +
                  mil(bruto));
      if (bruto > neto * 3) {
        console.log('  Los días se COMPENSAN entre sí: son los mismos documentos repartidos');
        console.log('  distinto, no documentos de más. NO afecta el cuadre del mes.');
        console.log('  La fecha NO lo explica: con --fecha=CreaDate el reparto EMPEORA');
        console.log('  (medido sobre nov-2026: bruto 3.524 con DocDate, 12.404 con CreaDate).');
      }
    }
  } else if (bandera('por-dia')) {
    console.log('\n-- E · día por día: necesita el contraste contra el proveedor --');
  }

  const salida = opcion('json', null);
  if (salida) {
    require('fs').writeFileSync(salida, JSON.stringify({
      generado: new Date().toISOString(), desde: desde, hasta: hasta, item: item,
      campoFecha: campoFecha,
      lineas: delRango.length, mesesFaltantes: faltan,
      nuestro: { clientes: r.clientes, retail: r.retail,
                 netoClientes: netoClientes(r.clientes), netoRetail: netoRetail(r.retail) },
      bodegas: r.bodegas, pares: r.pares, interno: r.interno, sinPar: r.sinPar,
      reglas: reglas, reclasificadas: r.reclasificadas,
      unaPunta: { lineas: r.unaPunta, pallets: r.palletsUnaPunta },
      espejo: espejo(r.clientes, r.retail), leyDelCampo: ley,
      oficial: oficial
    }, null, 1) + '\n', { encoding: 'utf8' });
    console.log('\n  escrito: ' + salida);
  }
  console.log('');
}

if (require.main === module) {
  main().catch(e => { console.error('\nERROR: ' + (e && e.message) + '\n'); process.exit(1); });
}

module.exports = {
  universoDe, conceptoDePar, reglaDe, CONCEPTOS_VALIDOS, REGLAS_FIJAS, clasificar, netoClientes, netoRetail,
  leyDelCampo, espejo, contrastar, mesesDe, esFecha,
  MAPA_BASE, PARES, ITEM_DEF, PREFIJO_LINEAS
};
