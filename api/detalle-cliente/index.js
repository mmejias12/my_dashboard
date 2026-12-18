// ============================================================================
//  api/detalle-cliente
//
//  GET  los movimientos de UN cliente, documento por documento, con su estado
//       y lo que queda pendiente, leyendo el cold store. No llama a Redlink.
//
//  Parámetros: desde, hasta, concepto, y para elegir el cliente una de dos:
//    · grafias=A|B   las grafías exactas, tal como las trae el informe
//                    agregado. Es el camino de la pantalla y el que garantiza
//                    que los totales cuadren con el agregado.
//    · q=texto       búsqueda por parecido, para entrar directo.
//
//  DEVUELVE LA FRESCURA, y no es un adorno: el cold es una foto. La ventana
//  diaria refresca los últimos 45 días; más atrás queda el estado del último
//  reproceso. `frescura.masViejo` dice cuándo se escribió el día más desactua-
//  lizado del rango, para que la pantalla lo declare en vez de que alguien
//  reporte una foto creyendo que es el dato vivo.
// ============================================================================
'use strict';

const cold = require('../shared/cold-operaciones.js');
const detalle = require('../shared/detalle-cliente.js');
const hist = require('../shared/hist-clientes.js');

const ROLES = ['admin', 'logistica', 'jefatura', 'comercial'];
const TOPE_DIAS = 400;
const MAX_FILAS = 4000;
/* Tope de la DESCARGA. La pantalla recorta la tabla a MAX_FILAS para no
   congelar el diálogo, pero bajar un Excel recortado en silencio es peor que
   no bajarlo: con `tope` se pide más, y la respuesta sigue diciendo
   `recortado` si ni así alcanzó. El techo existe para que un parámetro mal
   puesto no intente devolver un período entero en un solo JSON. */
const MAX_DESCARGA = 60000;
const LOTE = 24;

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

// Recorre los días en lotes y FILTRA EN CADA DÍA: un rango de tres meses son
// decenas de miles de operaciones y de un cliente suelen quedar unos cientos.
// Acumular todo para filtrar al final revienta la memoria de la Function.
async function recorrer(container, fechas, opciones, leerDia) {
  const traer = leerDia || cold.leerDia;
  const filas = [], faltantes = [];
  let masViejo = '', dias = 0;
  for (let i = 0; i < fechas.length; i += LOTE) {
    const grupo = fechas.slice(i, i + LOTE);
    const r = await Promise.all(grupo.map(f =>
      traer(container, f, { sinRl: true, conMeta: true })
        .then(d => ({ f, d })).catch(() => ({ f, d: null }))));
    r.forEach(function (x) {
      if (!x.d) { faltantes.push(x.f); return; }
      dias++;
      const g = String(x.d.guardado || '');
      if (g && (!masViejo || g < masViejo)) masViejo = g;
      const parte = detalle.detalle(x.d.operaciones || [], opciones);
      for (const fila of parte.filas) filas.push(fila);
    });
  }
  return { filas, faltantes, dias, masViejo };
}

module.exports = async function (context, req) {
  const cab = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const salir = (status, cuerpo) => { context.res = { status: status, headers: cab, body: cuerpo }; };

  if (req.method === 'OPTIONS') return salir(204, '');

  const q = quien(req);
  if (!q.roles.some(r => ROLES.indexOf(r) >= 0)) {
    return salir(403, { error: 'no tienes permiso para ver el detalle por cliente' });
  }

  const p = req.query || {};
  if (!esFecha(p.desde) || !esFecha(p.hasta)) {
    return salir(400, { error: 'hay que mandar desde y hasta en formato AAAA-MM-DD' });
  }
  if (String(p.desde) > String(p.hasta)) return salir(400, { error: 'el rango está al revés' });

  const grafias = String(p.grafias || '').split('|')
    .map(function (x) { return x.trim(); }).filter(Boolean);
  const termino = String(p.q || '').trim();
  // Sin cliente no hay detalle: devolver TODO sería otra cosa y además pesada.
  if (!grafias.length && termino.length < 3) {
    return salir(400, { error: 'hay que decir de qué cliente: manda grafias= o un q= de al menos 3 letras' });
  }

  const fechas = cold.rangoDias(String(p.desde), String(p.hasta));
  if (fechas.length > TOPE_DIAS) {
    return salir(400, { error: 'el rango no puede pasar de ' + TOPE_DIAS + ' días; pide por tramos' });
  }

  if (!cold.hayStorage()) {
    return salir(200, { almacenamiento: false, desde: String(p.desde), hasta: String(p.hasta),
      filas: [], total: 0, resumen: {}, faltantes: [], diasLeidos: 0, diasTotal: fechas.length,
      aviso: 'el api no tiene almacenamiento configurado: no hay histórico que leer' });
  }

  /* `conceptos=a,b` pide varios en UNA pasada sobre los blobs. Se mantiene
     `concepto=` para quien ya lo usaba. */
  const pedidos = String(p.conceptos || p.concepto || '')
    .split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  const conceptos = detalle.listaConceptos({ conceptos: pedidos });

  // Cuántas filas puede devolver esta llamada. Por omisión la de la tabla.
  const topePedido = Math.floor(Number(p.tope) || 0);
  const tope = topePedido > 0 ? Math.min(topePedido, MAX_DESCARGA) : MAX_FILAS;

  try {
    const opciones = { conceptos: conceptos, grafias: grafias, q: termino };
    const r = await recorrer(cold.getContainer(), fechas, opciones);
    // El resumen se arma sobre el resultado YA filtrado, con la misma función
    // que agrupó cada día: una sola regla de cubos para todo.
    const arm = detalle.detalle([], opciones);
    const resumen = arm.resumen;
    r.filas.forEach(function (x) {
      const c = resumen[x.estado] || (resumen[x.estado] =
        { operaciones: 0, despachados: 0, confirmados: 0, pendientes: 0 });
      c.operaciones++;
      c.despachados += x.despachada;
      c.confirmados += x.confirmada;
      c.pendientes += x.pendiente;
    });
    r.filas.sort(function (a, b) {
      return String(b.fechaRequerida).localeCompare(String(a.fechaRequerida)) ||
             String(b.folio).localeCompare(String(a.folio));
    });

    const recortado = r.filas.length > tope;
    return salir(200, {
      almacenamiento: true,
      desde: String(p.desde), hasta: String(p.hasta),
      concepto: conceptos[0], conceptos: conceptos, tope: tope, modo: arm.modo,
      diasTotal: fechas.length, diasLeidos: r.dias, faltantes: r.faltantes,
      total: r.filas.length,
      // Se recorta la TABLA, nunca el resumen: las cifras de arriba siguen
      // siendo las de todo el período aunque abajo se muestre una parte.
      recortado: recortado,
      filas: recortado ? r.filas.slice(0, tope) : r.filas,
      resumen: resumen,
      frescura: { masViejo: r.masViejo }
    });
  } catch (e) {
    context.log.error('detalle-cliente: ' + ((e && e.message) || e));
    return salir(502, { error: 'no se pudo leer el detalle; revisar el log de la función' });
  }
};

module.exports.recorrer = recorrer;
module.exports.TOPE_DIAS = TOPE_DIAS;
module.exports.MAX_FILAS = MAX_FILAS;
module.exports.MAX_DESCARGA = MAX_DESCARGA;
module.exports.MAX_FILAS = MAX_FILAS;
module.exports.ROLES = ROLES;
