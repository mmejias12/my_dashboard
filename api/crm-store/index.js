// ============================================================================
//  api/crm-store  ·  persistencia del CRM del area comercial
//
//  QUE PROBLEMA RESUELVE. El CRM que armo el area guardaba todo en
//  `localStorage` bajo `crm-redtec-datos-v2`. Eso significa un equipo, un
//  navegador: cada ejecutivo veia su propia copia y nadie veia la del otro. Un
//  CRM asi no sirve para lo unico que justifica tener un CRM, que es que el
//  lider mire el embudo completo y que la informacion sobreviva a que una
//  persona no este. Aca la cartera vive en Azure Blob, la ve todo el equipo y
//  tiene respaldo automatico.
//
//  LA DIFERENCIA CON pallet-verde-store, Y ES LA RAZON DE QUE ESTE ARCHIVO
//  EXISTA EN VEZ DE COPIAR AQUEL: alla se guarda EL LIBRO ENTERO en cada
//  escritura, porque lo edita una persona a la vez. Aca hay cuatro personas
//  trabajando sobre la misma cartera al mismo tiempo. Si cada guardado
//  mandara el store completo, el ultimo en apretar pisaria el trabajo de los
//  otros tres sin que nadie se entere: no hay error, no hay aviso, la ficha
//  del cliente simplemente vuelve a como estaba. Por eso la escritura es POR
//  OPERACION —un documento, una operacion— y se aplica sobre el estado que
//  hay en el blob EN ESE MOMENTO, no sobre el que el navegador tenia cargado.
//  Dos personas en fichas distintas no se tocan; dos personas en la MISMA
//  ficha siguen siendo ultimo-gana, que es lo que el CRM original ya hacia y
//  lo que el area espera.
//
//  ACCIONES
//    GET                        -> el store completo
//    GET  ?rev=N                -> {sinCambios:true} si nadie escribio desde N
//    GET  ?respaldos=1          -> lista de respaldos (exige rol de edicion)
//    POST {ops:[...]}           -> aplica operaciones (respalda antes)
//    POST {restaurar:"<id>"}    -> restaura un respaldo (respalda antes)
//    POST {reemplazar:{...}}    -> carga una cartera completa (respalda antes)
//
//  EL SONDEO ES LA RAZON DE ?rev=. La pantalla pregunta cada pocos segundos si
//  cambio algo. Sin ese parametro, cada pregunta bajaria la cartera entera; con
//  el, la respuesta son treinta bytes mientras nadie escriba. Importa porque
//  este portal esta en medio de una discusion de trafico con el proveedor de
//  infraestructura y una pantalla que sondea es justo lo que no se puede
//  defender si baja megabytes por nada.
//
//  VARIABLES DE ENTORNO
//    BLOB_CONNECTION_STRING  (requerida)
//    BLOB_CONTAINER          (opcional, default "redtec-store")
//    CRM_ROLES               (opcional, default "admin,crm"). Se acepta el
//                            nombre viejo CRM_EDIT_ROLES por compatibilidad.
//    CRM_MAX_RESPALDOS       (opcional, default 90)
//    CRM_MAX_BYTES           (opcional, default 8000000)
//    CRM_MAX_OPS             (opcional, default 200)
// ============================================================================

'use strict';

const B = require('../shared/blob-json.js');

const CONTENEDOR = process.env.BLOB_CONTAINER || 'redtec-store';
const BLOB = 'crm.json';
const PREFIJO = 'respaldos/crm/';
/* EL ROL DEL CRM ES PROPIO, NO EL DEL AREA.
   Estar en comercial no da acceso a la cartera: son cosas distintas. Quien
   entra al CRM lleva el rol «crm» en su perfil del portal, o es administrador. */
const ROLES_OMISION = 'admin,crm';

/* Las colecciones del CRM. La lista es CERRADA a proposito: el adaptador del
   navegador manda el nombre de la coleccion y sin esta lista una pantalla con
   un error de tipeo escribiria una coleccion nueva que nadie lee nunca mas, o
   peor, un nombre con barra que termina escribiendo donde no debe. */
/* `kreg` y `kmes` entraron con el modulo de KPIs (dic-2026). Van aca porque la
   lista es cerrada: sin ellas el CRM guarda los KPIs contra un 400 que la
   pantalla no muestra, y el area ve el modulo funcionando hasta que recarga. */
const COLS = ['cuentas', 'opps', 'acts', 'cots', 'fc', 'fcl', 'kreg', 'kmes', 'config'];

function storeVacio() {
  const c = {};
  COLS.forEach(k => { c[k] = {}; });
  return { version: 1, rev: 0, cols: c };
}

/* ── validacion, pura y probada aparte ─────────────────────────────────── */

function colValida(c) {
  return COLS.indexOf(String(c)) >= 0;
}

/* El id viaja desde el navegador y termina siendo una llave del JSON. No puede
   estar vacio, ni traer barras o puntos de ruta (ese id se usa tambien como
   `coleccion/id` en el adaptador), ni ser tan largo que infle el archivo. */
function idValido(id) {
  const s = String(id == null ? '' : id);
  return s.length > 0 && s.length <= 120 &&
         s.indexOf('/') < 0 && s.indexOf('\\') < 0 && s !== '.' && s !== '..';
}

function opValida(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
  if (!colValida(o.col) || !idValido(o.id)) return false;
  if (o.borrar) return true;
  return !!o.data && typeof o.data === 'object' && !Array.isArray(o.data);
}

/* Lo que vuelve del blob puede ser cualquier cosa: un JSON roto, una version
   vieja, o nada. Todo eso se traduce a un store vacio en vez de dejar que el
   modulo se caiga con la cartera del area adentro.

   LAS COLECCIONES QUE FALTAN SE COMPLETAN, no se descartan: una version vieja
   sin `fcl` tiene que poder leerse igual, y la coleccion ausente es un objeto
   vacio, no un undefined que reviente en la primera iteracion. */
function comoStore(txt) {
  if (txt == null) return storeVacio();
  let p = null;
  try { p = JSON.parse(txt); } catch (e) { return storeVacio(); }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return storeVacio();
  const base = storeVacio();
  const fuente = (p.cols && typeof p.cols === 'object' && !Array.isArray(p.cols)) ? p.cols : p;
  COLS.forEach(k => {
    const v = fuente[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) base.cols[k] = v;
  });
  const rev = Number(p.rev);
  base.rev = (isFinite(rev) && rev >= 0) ? rev : 0;
  if (p._guardado) base._guardado = p._guardado;
  return base;
}

/* Aplica las operaciones sobre un store y devuelve cuantos documentos toco.
   NO muta el store recibido: el llamador decide si se queda con el resultado,
   y una prueba que compara antes y despues necesita que el antes siga intacto. */
function aplicarOps(store, ops) {
  const base = comoStore(JSON.stringify(store));
  let escritos = 0, borrados = 0;
  (ops || []).forEach(o => {
    const col = base.cols[o.col];
    if (!col) return;
    if (o.borrar) {
      if (Object.prototype.hasOwnProperty.call(col, o.id)) { delete col[o.id]; borrados++; }
      return;
    }
    col[o.id] = JSON.parse(JSON.stringify(o.data));
    escritos++;
  });
  return { store: base, escritos: escritos, borrados: borrados };
}

function contar(store) {
  const n = {};
  COLS.forEach(k => { n[k] = Object.keys((store.cols || {})[k] || {}).length; });
  return n;
}

function totalDocs(store) {
  const n = contar(store);
  return COLS.reduce((a, k) => a + n[k], 0);
}

/* Una caida brusca de documentos casi siempre es un error de la pantalla, no
   una decision. No se bloquea (el area puede estar limpiando de verdad) pero
   queda registrada, porque es lo que permite volver atras sabiendo adonde. */
function caidaBrusca(antes, despues) {
  return antes >= 10 && despues < antes * 0.5;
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
    context.log.error('crm-store: fallo el respaldo: ' + (e && e.message));
    return null;                                 // el respaldo no bloquea el guardado
  }
}

async function podar(cfg, context) {
  try {
    const max = Number(process.env.CRM_MAX_RESPALDOS || 90);
    const lista = await B.listar(cfg, CONTENEDOR, PREFIJO);
    const sobran = lista.slice(max);             // la lista viene del mas nuevo al mas viejo
    for (const x of sobran) await B.borrar(cfg, CONTENEDOR, x.id);
    if (sobran.length) context.log.info('crm-store: podados ' + sobran.length + ' respaldos');
  } catch (e) {
    context.log.error('crm-store: fallo la poda: ' + (e && e.message));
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
    const roles = B.rolesDe(process.env.CRM_ROLES || process.env.CRM_EDIT_ROLES, ROLES_OMISION);
    const p = B.principal(req);
    /* Con un solo porton esto es true para todo el que llego hasta aca. Sigue
       viajando en la respuesta porque la pantalla lo lee, y porque el dia que
       haya un perfil de solo lectura este es el lugar donde se decide. */
    const puedeEscribir = B.tieneRol(p, roles);

    /* UN SOLO PORTON, Y ESTA AQUI.
       Antes habia dos chequeos mas abajo, uno en POST y otro en los respaldos.
       Con el porton arriba quedaron inalcanzables: el arnes de mutaciones los
       delato -romperlos no cambiaba nada- y se sacaron. Un control de acceso
       que no se puede alcanzar no protege, solo tranquiliza.

       LEER TAMBIEN PIDE EL ROL.
       La regla de ruta de staticwebapp.config.json ya frena al que no lo
       tiene, pero esa regla se perdio una vez en un merge y nadie lo noto:
       la cartera entera quedo legible para cualquier autenticado del portal.
       El endpoint no depende de ella. */
    if (!puedeEscribir) {
      context.log.warn('crm-store: acceso rechazado para ' +
        (p ? p.userDetails : 'anonimo') + ' (roles: ' + (p ? (p.userRoles || []).join('|') : 'ninguno') + ')');
      return responder(403, {
        error: 'no tienes acceso al CRM comercial. Solicita el rol «crm» al administrador.'
      });
    }

    if (req.method === 'GET') {
      if (req.query && req.query.respaldos) {
        return responder(200, { respaldos: await B.listar(cfg, CONTENEDOR, PREFIJO) });
      }
      const store = comoStore(await B.leerTexto(cfg, CONTENEDOR, BLOB));

      /* EL SONDEO BARATO. Con ?rev= igual a la del blob se contesta sin cuerpo:
         la pantalla pregunta cada pocos segundos y mientras nadie escriba la
         respuesta pesa decenas de bytes en vez de la cartera completa. */
      if (req.query && req.query.rev !== undefined && String(req.query.rev) === String(store.rev)) {
        return responder(200, { ok: true, sinCambios: true, rev: store.rev });
      }

      return responder(200, {
        ok: true, rev: store.rev, datos: store.cols, conteo: contar(store),
        guardado: store._guardado || null, puedeEscribir: puedeEscribir,
        yo: p ? { id: p.userId || '', nombre: p.userDetails || '' } : null
      });
    }

    if (req.method === 'POST') {
      const payload = req.body || {};
      await B.asegurarContenedor(cfg, CONTENEDOR);

      if (payload.restaurar) {
        if (!respaldoValido(payload.restaurar)) return responder(400, { error: 'identificador de respaldo invalido' });
        const txt = await B.leerTexto(cfg, CONTENEDOR, String(payload.restaurar));
        if (txt == null) return responder(404, { error: 'ese respaldo ya no existe' });
        const anterior = comoStore(await B.leerTexto(cfg, CONTENEDOR, BLOB));
        const store = comoStore(txt);
        /* La rev NO se hereda del respaldo: tiene que seguir subiendo, o las
           pantallas que estan sondeando con una rev mas alta no se enterarian
           de que la cartera volvio atras. */
        store.rev = anterior.rev + 1;
        store._guardado = new Date().toISOString();
        const previo = await respaldar(cfg, context);
        await B.escribirTexto(cfg, CONTENEDOR, BLOB, JSON.stringify(store, null, 1));
        await podar(cfg, context);
        context.log.info('crm-store: ' + p.userDetails + ' restauro desde ' + payload.restaurar);
        return responder(200, {
          ok: true, restaurado: payload.restaurar, rev: store.rev,
          conteo: contar(store), respaldoPrevio: previo
        });
      }

      const actual = comoStore(await B.leerTexto(cfg, CONTENEDOR, BLOB));
      let nuevo = null, resumen = null;

      if (payload.reemplazar) {
        const cargado = comoStore(JSON.stringify({ cols: payload.reemplazar }));
        cargado.rev = actual.rev + 1;
        nuevo = cargado;
        resumen = { reemplazado: true };
      } else {
        const ops = payload.ops;
        if (!Array.isArray(ops) || !ops.length) {
          return responder(400, { error: 'no se enviaron operaciones' });
        }
        const tope = Number(process.env.CRM_MAX_OPS || 200);
        if (ops.length > tope) {
          return responder(413, { error: 'demasiadas operaciones en una sola llamada (maximo ' + tope + ')' });
        }
        const mala = ops.findIndex(o => !opValida(o));
        if (mala >= 0) {
          return responder(400, { error: 'operacion invalida en la posicion ' + mala });
        }
        /* LAS OPERACIONES SE APLICAN SOBRE `actual`, que se acaba de leer del
           blob, y NO sobre el estado que el navegador tenia. Esa linea es todo
           el control de concurrencia de este modulo. */
        const r = aplicarOps(actual, ops);
        nuevo = r.store;
        nuevo.rev = actual.rev + 1;
        resumen = { escritos: r.escritos, borrados: r.borrados };
      }

      nuevo._guardado = new Date().toISOString();
      const texto = JSON.stringify(nuevo, null, 1);
      const tope = Number(process.env.CRM_MAX_BYTES || 8000000);
      if (Buffer.byteLength(texto) > tope) {
        return responder(413, { error: 'la cartera supera el tamaño maximo permitido (' + tope + ' bytes)' });
      }

      const respaldo = await respaldar(cfg, context);
      const antes = totalDocs(actual), despues = totalDocs(nuevo);
      if (caidaBrusca(antes, despues)) {
        context.log.warn('crm-store: ATENCION - la cartera pasa de ' + antes + ' a ' + despues +
          ' documentos (usuario: ' + p.userDetails + '). Respaldo: ' + respaldo);
      }

      await B.escribirTexto(cfg, CONTENEDOR, BLOB, texto);
      await podar(cfg, context);
      context.log.info('crm-store: ' + p.userDetails + ' escribio rev ' + nuevo.rev +
        ' (' + JSON.stringify(resumen) + ')');

      return responder(200, Object.assign({
        ok: true, rev: nuevo.rev, conteo: contar(nuevo), anterior: antes, respaldo: respaldo
      }, resumen));
    }

    return responder(405, { error: 'metodo no permitido' });

  } catch (e) {
    context.log.error('crm-store error: ' + (e && e.message));
    return responder(500, { error: String((e && e.message) || e) });
  }
};

// Partes puras, expuestas para la suite. No forman parte del contrato HTTP.
module.exports.interno = {
  COLS: COLS, BLOB: BLOB, PREFIJO: PREFIJO, ROLES_OMISION: ROLES_OMISION,
  storeVacio: storeVacio, colValida: colValida, idValido: idValido, opValida: opValida,
  comoStore: comoStore, aplicarOps: aplicarOps, contar: contar, totalDocs: totalDocs,
  caidaBrusca: caidaBrusca, respaldoValido: respaldoValido
};
