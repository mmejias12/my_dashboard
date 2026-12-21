/* ===========================================================================
 *  data/crm-db.js  ·  la cartera compartida del CRM, para el navegador
 *
 *  QUE ES. El CRM que armo el area comercial no habla con el almacenamiento
 *  directamente: habla con una interfaz chica —`collection`, `doc`,
 *  `onSnapshot`, `set`, `delete`— y nada mas. La version suelta en HTML traia
 *  una implementacion de esa interfaz sobre `localStorage`, o sea una copia
 *  por navegador que nadie mas veia. Este archivo es OTRA implementacion de la
 *  MISMA interfaz, contra `/api/crm-store`, para que los cuatro del area
 *  trabajen sobre una sola cartera.
 *
 *  POR ESO NO SE TOCA UNA LINEA DEL CRM. Si manana el area cambia la pantalla,
 *  este archivo sigue sirviendo; si hay que cambiar donde viven los datos, se
 *  cambia aca y la pantalla no se entera. Esa frontera ya existia y lo unico
 *  sensato era usarla en vez de reescribir 215 KB de aplicacion.
 *
 *  TRES DECISIONES QUE CONVIENE NO REVERTIR SIN PENSARLAS:
 *
 *  1. LA ESCRITURA SE AGRUPA. Guardar una ficha dispara varias escrituras
 *     seguidas (la cuenta, su oportunidad, su actividad). Una llamada por cada
 *     una son tres viajes y tres respaldos en el servidor. Se juntan en una
 *     ventana corta y van en una sola llamada.
 *
 *  2. LA PROMESA SE RESUELVE CUANDO EL SERVIDOR CONFIRMA, no antes. La
 *     pantalla pinta de inmediato con la copia en memoria —por eso se siente
 *     instantanea— pero el `await` que hace el CRM espera de verdad. Resolver
 *     optimista seria mas rapido y le diria "guardado" a alguien cuyo trabajo
 *     se perdio.
 *
 *  3. EL SONDEO PREGUNTA POR LA REVISION, NO POR LOS DATOS. `?rev=N` contesta
 *     treinta bytes mientras nadie escriba. Una pantalla que baja la cartera
 *     entera cada diez segundos es exactamente el patron de consumo que este
 *     portal esta discutiendo con su proveedor de infraestructura.
 * =========================================================================== */

(function () {
  'use strict';

  var API = '/api/crm-store';
  var COLS = ['cuentas', 'opps', 'acts', 'cots', 'fc', 'fcl', 'config'];

  var AGRUPAR_MS = 250;      // ventana para juntar escrituras seguidas
  var SONDEO_MS = 15000;     // cada cuanto se pregunta si alguien mas escribio
  var SONDEO_LENTO_MS = 60000; // cuando la pestana no esta a la vista

  /* ── estado ──────────────────────────────────────────────────────────── */

  var store = null;          // {cuentas:{},opps:{}, ...}
  var rev = -1;
  var listos = false;
  var puedeEscribir = false;
  var yo = null;

  var escuchasCol = {};      // coleccion -> [fn]
  var escuchasDoc = {};      // "col/id"   -> [fn]

  var cola = [];             // operaciones pendientes de mandar
  var esperando = [];        // {ok, ko} de las promesas de esas operaciones
  var timer = null;
  var enVuelo = false;

  function copia(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

  function vacio() {
    var s = {};
    COLS.forEach(function (c) { s[c] = {}; });
    return s;
  }

  /* ── avisos a la pantalla ────────────────────────────────────────────── */

  /* El adaptador no dibuja nada: avisa. Quien quiera mostrar el estado escucha
     `crm-estado` en `window`. Asi esta capa no depende del HTML de la pagina. */
  function avisar(tipo, detalle) {
    try {
      window.CRM_ESTADO = Object.assign({ tipo: tipo }, detalle || {});
      window.dispatchEvent(new CustomEvent('crm-estado', { detail: window.CRM_ESTADO }));
    } catch (e) { /* un navegador sin CustomEvent no puede tumbar el guardado */ }
  }

  /* ── emision a los escuchas ──────────────────────────────────────────── */

  function snapCol(c) {
    var o = (store && store[c]) || {};
    return {
      docs: Object.keys(o).map(function (id) {
        return { id: id, data: function () { return copia(o[id]); } };
      })
    };
  }

  function snapDoc(c, id) {
    var o = ((store && store[c]) || {})[id];
    return { exists: !!o, data: function () { return copia(o); } };
  }

  function emitir(c) {
    (escuchasCol[c] || []).forEach(function (f) {
      try { f(snapCol(c)); } catch (e) { console.error(e); }
    });
    Object.keys(escuchasDoc).forEach(function (ruta) {
      var p = ruta.split('/');
      if (p[0] !== c) return;
      (escuchasDoc[ruta] || []).forEach(function (f) {
        try { f(snapDoc(p[0], p.slice(1).join('/'))); } catch (e) { console.error(e); }
      });
    });
  }

  function emitirTodo() { COLS.forEach(emitir); }

  /* ── el id de un documento nuevo ─────────────────────────────────────── */

  /* Mismo alfabeto y largo que usaba la version local, para que un respaldo
     viejo cargado aca no tenga ids con otra forma. 20 caracteres de 36 son
     mas de 100 bits: con cuatro personas creando fichas no hay colision. */
  function gid() {
    var a = 'abcdefghijklmnopqrstuvwxyz0123456789', s = '';
    var r = (window.crypto && window.crypto.getRandomValues)
      ? window.crypto.getRandomValues(new Uint32Array(20)) : null;
    for (var i = 0; i < 20; i++) {
      s += a[(r ? r[i] : Math.floor(Math.random() * 4294967296)) % 36];
    }
    return s;
  }

  /* ── lectura ─────────────────────────────────────────────────────────── */

  async function pedir(opciones) {
    var r = await fetch(API + ((opciones && opciones.query) || ''), {
      method: (opciones && opciones.metodo) || 'GET',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: opciones && opciones.cuerpo ? JSON.stringify(opciones.cuerpo) : undefined
    });
    var j = null;
    try { j = await r.json(); } catch (e) { j = null; }
    if (!r.ok) {
      var e2 = new Error((j && j.error) || ('HTTP ' + r.status));
      e2.status = r.status;
      throw e2;
    }
    return j || {};
  }

  async function cargar() {
    var j = await pedir({});
    store = vacio();
    COLS.forEach(function (c) { if (j.datos && j.datos[c]) store[c] = j.datos[c]; });
    rev = Number(j.rev) || 0;
    puedeEscribir = !!j.puedeEscribir;
    yo = j.yo || null;
    listos = true;
    return j;
  }

  /* El sondeo pregunta por la revision. Si cambio, recien ahi baja la cartera
     y reemite TODAS las colecciones: no se sabe cual toco el otro, y emitir de
     mas solo repinta. */
  async function sondear() {
    if (!listos || enVuelo) return;
    try {
      var j = await pedir({ query: '?rev=' + encodeURIComponent(rev) });
      if (j.sinCambios) return;
      await cargar();
      emitirTodo();
      avisar('refrescado', { rev: rev });
    } catch (e) {
      avisar('sin-conexion', { mensaje: (e && e.message) || String(e) });
    }
  }

  /* ── escritura ───────────────────────────────────────────────────────── */

  function encolar(op) {
    return new Promise(function (ok, ko) {
      cola.push(op);
      esperando.push({ ok: ok, ko: ko });
      if (timer) clearTimeout(timer);
      timer = setTimeout(vaciarCola, AGRUPAR_MS);
    });
  }

  async function vaciarCola() {
    timer = null;
    if (enVuelo || !cola.length) return;
    var ops = cola; cola = [];
    var pend = esperando; esperando = [];
    enVuelo = true;
    avisar('guardando', { operaciones: ops.length });
    try {
      var j = await pedir({ metodo: 'POST', cuerpo: { ops: ops } });
      rev = Number(j.rev) || rev;
      avisar('guardado', { rev: rev, escritos: j.escritos || 0, borrados: j.borrados || 0 });
      pend.forEach(function (p) { p.ok(j); });
    } catch (e) {
      /* NO SE REVIERTE LA COPIA EN MEMORIA. Si el servidor rechazo, lo que la
         persona escribio sigue en pantalla y puede volver a intentar; borrarlo
         en silencio seria perder su trabajo por un error de red. El aviso es
         lo que impide que alguien cierre la pestana creyendo que guardo. */
      avisar('error-guardando', { mensaje: (e && e.message) || String(e) });
      pend.forEach(function (p) { p.ko(e); });
    } finally {
      enVuelo = false;
      if (cola.length) timer = setTimeout(vaciarCola, 0);
    }
  }

  function escribir(c, id, data) {
    if (!store[c]) store[c] = {};
    store[c][id] = copia(data);
    setTimeout(function () { emitir(c); }, 0);
    return encolar({ col: c, id: id, data: copia(data) });
  }

  function eliminar(c, id) {
    if (store[c]) delete store[c][id];
    setTimeout(function () { emitir(c); }, 0);
    return encolar({ col: c, id: id, borrar: true });
  }

  /* ── la interfaz que consume el CRM ──────────────────────────────────── */

  var db = {
    collection: function (c) {
      return {
        onSnapshot: function (f) {
          (escuchasCol[c] = escuchasCol[c] || []).push(f);
          setTimeout(function () { if (listos) f(snapCol(c)); }, 0);
          return function () {
            escuchasCol[c] = (escuchasCol[c] || []).filter(function (x) { return x !== f; });
          };
        },
        doc: function (id) {
          var i = id || gid();
          return {
            id: i,
            set: function (d) { return escribir(c, i, d); },
            delete: function () { return eliminar(c, i); }
          };
        }
      };
    },
    doc: function (ruta) {
      var p = String(ruta).split('/');
      var c = p[0], id = p.slice(1).join('/');
      return {
        onSnapshot: function (f) {
          (escuchasDoc[ruta] = escuchasDoc[ruta] || []).push(f);
          setTimeout(function () { if (listos) f(snapDoc(c, id)); }, 0);
          return function () {
            escuchasDoc[ruta] = (escuchasDoc[ruta] || []).filter(function (x) { return x !== f; });
          };
        },
        set: function (d) { return escribir(c, id, d); }
      };
    }
  };

  /* Descarga de archivos. Igual que en la version local: se arma un blob y se
     dispara el enlace. No toca la red ni el store. */
  var descargas = {
    save: async function (o) {
      var b = (o.data instanceof Blob) ? o.data
        : new Blob([o.data], {
            type: typeof o.data === 'string' ? 'text/plain;charset=utf-8' : 'application/octet-stream'
          });
      var u = URL.createObjectURL(b), a = document.createElement('a');
      a.href = u; a.download = o.filename || 'archivo';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(u); a.remove(); }, 1500);
    }
  };

  /* ── arranque ────────────────────────────────────────────────────────── */

  /* LA SIEMBRA VA UNA SOLA VEZ Y SOLO SI LA CARTERA ESTA VACIA DE VERDAD. Se
     mira `config`, no el total: una cartera a la que el area le borro todos
     los clientes a proposito no puede volver a sembrarse sola, porque eso
     reviviria el equipo y los ajustes que acababan de cambiar. */
  async function sembrarSiHaceFalta(semilla) {
    if (!semilla || !puedeEscribir) return false;
    var hayConfig = store.config && Object.keys(store.config).length > 0;
    var hayDatos = COLS.some(function (c) { return Object.keys(store[c] || {}).length > 0; });
    if (hayConfig || hayDatos) return false;
    var ops = [];
    COLS.forEach(function (c) {
      var o = semilla[c];
      if (!o || typeof o !== 'object') return;
      Object.keys(o).forEach(function (id) { ops.push({ col: c, id: id, data: o[id] }); });
    });
    if (!ops.length) return false;
    var j = await pedir({ metodo: 'POST', cuerpo: { ops: ops } });
    rev = Number(j.rev) || rev;
    await cargar();
    return true;
  }

  var arranque = (async function () {
    await cargar();
    try {
      await sembrarSiHaceFalta(window.CRM_SEMILLA);
    } catch (e) {
      avisar('error-guardando', { mensaje: 'no se pudo preparar la cartera: ' + ((e && e.message) || e) });
    }
    emitirTodo();

    var lento = false;
    var id = setInterval(sondear, SONDEO_MS);
    document.addEventListener('visibilitychange', function () {
      var oculto = document.visibilityState === 'hidden';
      if (oculto === lento) return;
      lento = oculto;
      clearInterval(id);
      id = setInterval(sondear, lento ? SONDEO_LENTO_MS : SONDEO_MS);
      if (!lento) sondear();   // al volver a la pestana, mirar de inmediato
    });

    /* Una escritura en vuelo cuando se cierra la pestana se pierde. Avisar es
       lo unico que se puede hacer desde aca sin inventar un guardado
       sincronico que el navegador ya no permite. */
    window.addEventListener('beforeunload', function (ev) {
      if (!cola.length && !enVuelo) return;
      ev.preventDefault();
      ev.returnValue = '';
    });

    return true;
  })();

  /* ── lo que se expone ────────────────────────────────────────────────── */

  window.claude = {
    use: async function (k) {
      await arranque;
      return k === 'db' ? db : k === 'downloads' ? descargas : null;
    }
  };

  /* Para la pantalla: quien soy segun la sesion del portal, si puedo escribir,
     y una via de respaldo/carga que no pasa por la interfaz del CRM. */
  window.CRM_DB = {
    listo: function () { return arranque; },
    rev: function () { return rev; },
    yo: function () { return yo; },
    puedeEscribir: function () { return puedeEscribir; },
    datos: function () { return copia(store); },
    refrescar: async function () { await cargar(); emitirTodo(); return rev; },
    reemplazar: async function (data) {
      var j = await pedir({ metodo: 'POST', cuerpo: { reemplazar: data } });
      await cargar(); emitirTodo();
      return j;
    },
    respaldos: function () { return pedir({ query: '?respaldos=1' }); },
    restaurar: async function (idResp) {
      var j = await pedir({ metodo: 'POST', cuerpo: { restaurar: idResp } });
      await cargar(); emitirTodo();
      return j;
    }
  };

  // Para probar las partes puras en node, sin navegador.
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { COLS: COLS, gid: gid, vacio: vacio };
  }
})();
