// ============================================================================
//  api/hist-clientes
//
//  GET  el movimiento por CLIENTE de un rango de fechas, mes a mes, leyendo
//       NUESTROS agregados diarios (hist/YYYY-MM-DD.json). No llama a Redlink.
//
//  POR QUÉ EXISTE. Juan Carlos pidió el histórico de transferencias de 2024 a
//  la fecha con el detalle por cliente, porque a varios se les reprocesó ese
//  histórico en diciembre y quieren ver cómo quedó. El dato ya estaba: cada
//  blob diario guarda el detalle completo por contraparte, y los 1.075 días
//  con blob se reconstruyeron el 13-dic desde el cold store. Esto sólo lo lee
//  y lo suma.
//
//  POR QUÉ NO TOCA REDLINK. Pedirle a Redlink tres años de operaciones no es
//  una opción: tarda segundos por tramo, a veces devuelve 502 y el proveedor
//  se está dando de baja. Además, lo que hay que mostrar es lo que NOSOTROS
//  tenemos después del reproceso, que es exactamente lo que vive acá.
//
//  CÓMO AGUANTA TRES AÑOS EN UNA LLAMADA. Son más de mil blobs y la función
//  tiene 45 s y memoria acotada, así que NO se juntan todos los días en un
//  arreglo: se leen en lotes, cada lote se agrega al tiro y se fusiona con lo
//  que va corriendo. La memoria queda plana en un lote y el tiempo es el de
//  ~45 idas al blob, que es lo mismo que ya hace cache-dia.leerRango para sus
//  comparaciones anuales.
//
//  SI ALGÚN DÍA ESTO SE PONE LENTO, el paso siguiente es guardar el informe
//  mensual ya sumado (hist/clientes/YYYY-MM.json) y leer 36 blobs en vez de
//  1.100. No se hizo ahora porque un agregado guardado se desactualiza con
//  cada reproceso y había que acordarse de refrescarlo; leyendo los días, el
//  informe siempre está al día con lo que se reprocesó.
// ============================================================================
'use strict';

const cache = require('../shared/cache-dia.js');
const hist = require('../shared/hist-clientes.js');

const ROLES = ['admin', 'logistica', 'jefatura', 'comercial'];
// Tres años y medio: el histórico que pidió JC entra entero en una llamada.
const TOPE_DIAS = 1300;
const LOTE = 24;              // el mismo tamaño de lote que usa cache-dia

function quien(req) {
  const b64 = (req.headers && (req.headers['x-ms-client-principal'] ||
                               req.headers['X-MS-CLIENT-PRINCIPAL'])) || '';
  if (!b64) return { nombre: '', roles: [] };
  try {
    const p = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    return { nombre: String(p.userDetails || p.userId || ''),
             roles: Array.isArray(p.userRoles) ? p.userRoles.map(String) : [] };
  } catch (e) { return { nombre: '', roles: [] }; }
}

const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

// Lee los días en lotes y AGREGA SOBRE LA MARCHA: nunca se tienen más de un
// lote de blobs en memoria.
//
// UN DÍA SIN BLOB NO ES CERO: se devuelve en `faltantes` para que la pantalla
// lo diga. Si no, un hueco de la ingesta se vería como "ese mes se movió
// menos", que es la peor forma de equivocarse en un informe.
async function recorrer(container, fechas, opciones, leerDia) {
  const traer = leerDia || cache.leerDia;
  const faltantes = [];
  let informe = null, leidos = 0;
  for (let i = 0; i < fechas.length; i += LOTE) {
    const grupo = fechas.slice(i, i + LOTE);
    const r = await Promise.all(grupo.map(f =>
      traer(container, f).then(d => ({ f, d })).catch(() => ({ f, d: null }))));
    const dias = [];
    r.forEach(function (x) { if (x.d) dias.push(x.d); else faltantes.push(x.f); });
    leidos += dias.length;
    if (!dias.length) continue;
    informe = hist.fusionar(informe, hist.porClienteMes(dias, opciones));
  }
  // Sin un solo día no hay informe: se devuelve la forma vacía, con los
  // conceptos pedidos, para que la pantalla no tenga que adivinar.
  if (!informe) informe = hist.porClienteMes([], opciones);
  return { informe, faltantes, leidos };
}

module.exports = async function (context, req) {
  const cab = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const salir = (status, cuerpo) => { context.res = { status: status, headers: cab, body: cuerpo }; };

  if (req.method === 'OPTIONS') return salir(204, '');

  const q = quien(req);
  if (!q.roles.some(r => ROLES.indexOf(r) >= 0)) {
    return salir(403, { error: 'no tienes permiso para ver el histórico por cliente' });
  }

  const p = req.query || {};
  if (!esFecha(p.desde) || !esFecha(p.hasta)) {
    return salir(400, { error: 'hay que mandar desde y hasta en formato AAAA-MM-DD' });
  }
  if (String(p.desde) > String(p.hasta)) {
    return salir(400, { error: 'el rango está al revés' });
  }

  const fechas = cache.rangoDias(String(p.desde), String(p.hasta));
  if (fechas.length > TOPE_DIAS) {
    return salir(400, { error: 'el rango no puede pasar de ' + TOPE_DIAS + ' días; pide por tramos' });
  }

  if (!process.env.OS_STORAGE_CONN) {
    return salir(200, { almacenamiento: false, desde: String(p.desde), hasta: String(p.hasta),
      meses: [], conceptos: {}, faltantes: [], diasTotal: fechas.length, diasLeidos: 0,
      aviso: 'el api no tiene almacenamiento configurado: no hay agregados que leer' });
  }

  // `conceptos=transferencias,retiros` acota; sin el parámetro van los tres.
  const pedidos = String(p.conceptos || '').split(',')
    .map(function (x) { return x.trim(); })
    .filter(function (x) { return hist.CONCEPTOS.indexOf(x) >= 0; });

  try {
    const container = cache.getContainer();
    const r = await recorrer(container, fechas, { conceptos: pedidos });
    const informe = r.informe;
    return salir(200, {
      almacenamiento: true,
      desde: String(p.desde), hasta: String(p.hasta),
      diasTotal: fechas.length, diasLeidos: r.leidos, faltantes: r.faltantes,
      meses: informe.meses,
      // Qué lado del cliente se contó en cada concepto. Va en la respuesta
      // para que la pantalla lo pueda declarar en vez de que alguien lo
      // suponga: en emisiones el cliente es el DESTINO, no el origen.
      lado: hist.LADO,
      conceptos: informe.conceptos
    });
  } catch (e) {
    context.log.error('hist-clientes: ' + ((e && e.message) || e));
    return salir(502, { error: 'no se pudo leer el histórico; revisar el log de la función' });
  }
};

module.exports.recorrer = recorrer;
module.exports.TOPE_DIAS = TOPE_DIAS;
module.exports.ROLES = ROLES;
