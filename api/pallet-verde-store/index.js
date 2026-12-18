// ============================================================================
//  api/pallet-verde-store  ·  persistencia del modulo de pallet verde
//
//  QUE PROBLEMA RESUELVE. La calculadora que hizo el area comercial guardaba
//  todo en `localStorage` del navegador, bajo `redtec_ponderado_hojas_v1`. Eso
//  significa un equipo, un navegador: limpiar datos del sitio, abrir una
//  ventana de incognito o cambiar de PC y no queda nada. Para cuentas por pagar
//  y por cobrar con proveedores eso no es aceptable. Aca el libro de hojas vive
//  en Azure Blob, lo ve todo el equipo y tiene respaldo automatico.
//
//  ACCIONES
//    GET                       -> el libro guardado (o uno vacio si no existe)
//    GET  ?respaldos=1         -> lista de respaldos (exige rol de edicion)
//    POST {libro:{...}}        -> sobrescribe (respalda antes)
//    POST {restaurar:"<id>"}   -> restaura un respaldo (respalda antes)
//
//  PROTECCION DE DATOS, misma disciplina que api/clientes-store:
//    1. La escritura exige rol. La regla de staticwebapp.config.json es la
//       primera barrera; esta es la segunda, para que la Function siga
//       protegida aunque la config cambie.
//    2. Respaldo automatico antes de CADA sobrescritura.
//    3. Restauracion desde respaldo, que tambien respalda lo que va a pisar.
//    4. Una caida brusca de hojas no se bloquea pero queda registrada con el
//       usuario y el respaldo, para poder volver atras sabiendo a donde.
//
//  POR QUE ESTE MODULO LLEVA PRECIOS DE COMPRA Y MARGENES: la tarifa ponderada
//  se calcula contra el precio al que Redtec compro los pallets. Por eso el rol
//  por omision es admin + comercial y no `authenticated`.
//
//  VARIABLES DE ENTORNO
//    BLOB_CONNECTION_STRING      (requerida)
//    BLOB_CONTAINER              (opcional, default "redtec-store")
//    PALLET_VERDE_EDIT_ROLES     (opcional, default "admin,comercial")
//    PALLET_VERDE_MAX_RESPALDOS  (opcional, default 60)
//    PALLET_VERDE_MAX_BYTES      (opcional, default 4000000)
// ============================================================================

'use strict';

const B = require('../shared/blob-json.js');

const CONTENEDOR = process.env.BLOB_CONTAINER || 'redtec-store';
const BLOB = 'pallet-verde.json';
const PREFIJO = 'respaldos/pallet-verde/';
const ROLES_OMISION = 'admin,comercial';

/* Un libro vacio no es un error: es como arranca el modulo antes de que el
   area cargue su primer cliente. */
const LIBRO_VACIO = { sheets: [], active: null, seqH: 1 };

/* ── validacion, pura y probada aparte ─────────────────────────────────── */

/* La validacion vive aca y no en data/pallet-verde-nucleo.js a proposito: la
   carpeta api se despliega sola y no puede depender de archivos de afuera. */
function hojaValida(s) {
  return !!s
    && (typeof s.id === 'number' && isFinite(s.id))
    && typeof s.nombre === 'string'
    && !!s.params && typeof s.params === 'object' && !Array.isArray(s.params)
    && Array.isArray(s.movs);
}

function libroValido(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  if (!Array.isArray(x.sheets)) return false;
  return x.sheets.every(hojaValida);
}

/* Lo que vuelve del blob puede ser cualquier cosa: un JSON roto, un array de
   una version vieja, o nada. Todo eso se traduce a un libro vacio en vez de
   dejar que el modulo se caiga con los datos del area adentro. */
function comoLibro(txt) {
  if (txt == null) return Object.assign({}, LIBRO_VACIO);
  let p = null;
  try { p = JSON.parse(txt); } catch (e) { return Object.assign({}, LIBRO_VACIO); }
  if (!libroValido(p)) return Object.assign({}, LIBRO_VACIO);
  return {
    sheets: p.sheets,
    active: p.active === undefined ? null : p.active,
    // seqH es el proximo id de hoja. Si viene mas bajo que los ids que ya
    // existen, la proxima hoja pisaria a una anterior.
    seqH: Math.max(Number(p.seqH) || 1, 1 + p.sheets.reduce((a, s) => Math.max(a, s.id), 0))
  };
}

/* Una caida brusca de hojas casi siempre es un error de la pantalla, no una
   decision. No se bloquea (el area puede estar limpiando de verdad) pero se
   registra, porque es lo que permite volver atras. */
function caidaBrusca(antes, despues) {
  return antes >= 2 && despues < antes * 0.5;
}

/* Un id de respaldo solo puede apuntar dentro de la carpeta de respaldos de
   ESTE modulo. Sin esta guarda, un id con ".." leeria otros blobs del
   contenedor, incluidos los de otras areas. */
function respaldoValido(id) {
  const s = String(id || '');
  return s.startsWith(PREFIJO) && s.indexOf('..') === -1 && s.endsWith('.json');
}

/* ── respaldos ─────────────────────────────────────────────────────────── */

async function respaldar(cfg, context) {
  try {
    const actual = await B.leerTexto(cfg, CONTENEDOR, BLOB);
    if (actual == null) return null;            // todavia no hay nada que respaldar
    const id = PREFIJO + B.sello() + '.json';
    await B.escribirTexto(cfg, CONTENEDOR, id, actual);
    return id;
  } catch (e) {
    context.log.error('pallet-verde-store: fallo el respaldo: ' + (e && e.message));
    return null;                                 // el respaldo no bloquea el guardado
  }
}

async function podar(cfg, context) {
  try {
    const max = Number(process.env.PALLET_VERDE_MAX_RESPALDOS || 60);
    const lista = await B.listar(cfg, CONTENEDOR, PREFIJO);
    const sobran = lista.slice(max);             // la lista viene del mas nuevo al mas viejo
    for (const x of sobran) await B.borrar(cfg, CONTENEDOR, x.id);
    if (sobran.length) context.log.info('pallet-verde-store: podados ' + sobran.length + ' respaldos');
  } catch (e) {
    context.log.error('pallet-verde-store: fallo la poda: ' + (e && e.message));
  }
}

/* ── handler ───────────────────────────────────────────────────────────── */

module.exports = async function (context, req) {
  // Mismo origen: no se emiten cabeceras CORS. Este extremo es del portal y no
  // para consumo externo.
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const responder = (status, body) => { context.res = { status: status, headers: headers, body: JSON.stringify(body) }; };

  if (req.method === 'OPTIONS') { context.res = { status: 204, headers: headers }; return; }

  try {
    const cfg = B.configuracion(process.env.BLOB_CONNECTION_STRING);
    const roles = B.rolesDe(process.env.PALLET_VERDE_EDIT_ROLES, ROLES_OMISION);
    const p = B.principal(req);
    const puedeEscribir = B.tieneRol(p, roles);

    if (req.method === 'GET') {
      if (req.query && req.query.respaldos) {
        if (!puedeEscribir) return responder(403, { error: 'no tienes permiso para ver los respaldos' });
        return responder(200, { respaldos: await B.listar(cfg, CONTENEDOR, PREFIJO) });
      }
      const libro = comoLibro(await B.leerTexto(cfg, CONTENEDOR, BLOB));
      return responder(200, { ok: true, libro: libro, puedeEscribir: puedeEscribir });
    }

    if (req.method === 'POST') {
      if (!puedeEscribir) {
        context.log.warn('pallet-verde-store: escritura rechazada para ' +
          (p ? p.userDetails : 'anonimo') + ' (roles: ' + (p ? (p.userRoles || []).join('|') : 'ninguno') + ')');
        return responder(403, {
          error: 'no tienes permiso para modificar esta informacion. ' +
                 'Solicita el rol correspondiente al administrador.'
        });
      }

      const payload = req.body || {};
      await B.asegurarContenedor(cfg, CONTENEDOR);

      if (payload.restaurar) {
        if (!respaldoValido(payload.restaurar)) return responder(400, { error: 'identificador de respaldo invalido' });
        const txt = await B.leerTexto(cfg, CONTENEDOR, String(payload.restaurar));
        if (txt == null) return responder(404, { error: 'ese respaldo ya no existe' });
        const libro = comoLibro(txt);
        const previo = await respaldar(cfg, context);
        await B.escribirTexto(cfg, CONTENEDOR, BLOB, JSON.stringify(libro, null, 1));
        await podar(cfg, context);
        context.log.info('pallet-verde-store: ' + p.userDetails + ' restauro desde ' + payload.restaurar);
        return responder(200, { ok: true, restaurado: payload.restaurar, hojas: libro.sheets.length, respaldoPrevio: previo });
      }

      if (!libroValido(payload.libro)) return responder(400, { error: 'el libro enviado no tiene la forma esperada' });

      const texto = JSON.stringify(payload.libro, null, 1);
      const tope = Number(process.env.PALLET_VERDE_MAX_BYTES || 4000000);
      if (Buffer.byteLength(texto) > tope) {
        return responder(413, { error: 'el libro supera el tamaño maximo permitido (' + tope + ' bytes)' });
      }

      const antes = comoLibro(await B.leerTexto(cfg, CONTENEDOR, BLOB));
      const respaldo = await respaldar(cfg, context);

      if (caidaBrusca(antes.sheets.length, payload.libro.sheets.length)) {
        context.log.warn('pallet-verde-store: ATENCION - el libro pasa de ' + antes.sheets.length +
          ' a ' + payload.libro.sheets.length + ' hojas (usuario: ' + p.userDetails + '). Respaldo: ' + respaldo);
      }

      await B.escribirTexto(cfg, CONTENEDOR, BLOB, texto);
      await podar(cfg, context);
      context.log.info('pallet-verde-store: ' + p.userDetails + ' guardo ' + payload.libro.sheets.length + ' hoja(s)');
      return responder(200, {
        ok: true, hojas: payload.libro.sheets.length, anterior: antes.sheets.length, respaldo: respaldo
      });
    }

    return responder(405, { error: 'metodo no permitido' });

  } catch (e) {
    context.log.error('pallet-verde-store error: ' + (e && e.message));
    return responder(500, { error: String((e && e.message) || e) });
  }
};

// Partes puras, expuestas para la suite. No forman parte del contrato HTTP.
module.exports.interno = {
  LIBRO_VACIO: LIBRO_VACIO, BLOB: BLOB, PREFIJO: PREFIJO, ROLES_OMISION: ROLES_OMISION,
  hojaValida: hojaValida, libroValido: libroValido, comoLibro: comoLibro,
  caidaBrusca: caidaBrusca, respaldoValido: respaldoValido
};
