#!/usr/bin/env node
// ============================================================================
//  scripts/test-correo-walmart.js
//
//  Pruebas de data/correo-walmart.js, con arnés de mutaciones.
//
//  Lo que protegen: el correo que SALE HACIA EL CLIENTE. Es el único artefacto
//  de este módulo que lo ve alguien de afuera, y un número mal puesto acá no
//  se descubre revisando el log: se descubre cuando el cliente reclama que le
//  pedimos regularizar pallets que ya había documentado. Las tres cosas que
//  tienen que estar bien son CONFIRMADO (lo que quedó escrito en Redlink, no
//  lo que Walmart aceptó), POR REGULARIZAR (sólo la diferencia positiva) y el
//  DISPARADOR (que no salga correo cuando no hay nada abierto).
// ============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const RUTA = path.join(__dirname, '..', 'data', 'correo-walmart.js');
const FUENTE = fs.readFileSync(RUTA, 'utf8');

function compilar(fuente) {
  const m = new Module(RUTA, null);
  m.filename = RUTA;
  m.paths = Module._nodeModulePaths(path.dirname(RUTA));
  m._compile(fuente, RUTA);
  return m.exports;
}

let ok = 0, fallos = [];
function prueba(n, fn) { try { fn(); ok++; } catch (e) { fallos.push(n + ' -> ' + (e && e.message ? e.message : String(e))); } }
function igual(a, b, m) { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error((m || '') + ' esperaba ' + y + ' y vino ' + x); }
function cierto(v, m) { if (!v) throw new Error(m || 'esperaba verdadero'); }
function falso(v, m) { if (v) throw new Error(m || 'esperaba falso'); }
function contiene(txt, trozo, m) { if (String(txt).indexOf(trozo) < 0) throw new Error((m || '') + ' falta "' + trozo + '"'); }
function noContiene(txt, trozo, m) { if (String(txt).indexOf(trozo) >= 0) throw new Error((m || '') + ' sobra "' + trozo + '"'); }

/* ---- material de prueba ------------------------------------------------- */

// Una fila cruda del reporte, como la devuelve filasWalmart del núcleo, más el
// serial con hora que el núcleo corta y el correo necesita.
// 46347.379953703705 = 21-11-2026 09:07 en UTC.
const wm = (cita, extra) => Object.assign({
  cita: cita, po: '5601163427', rut: '91438000-6', cliente: 'CAMBIASO HNOS S A C',
  cd: '6020', recepcion: '363653', fecha: '2026-11-21', cuandoTs: 46347.379953703705,
  total: 22, malos: 0, canje: 22
}, extra || {});

// Una fila del cruce, como la devuelve cruzar().
const cr = (cita, extra) => Object.assign({
  cita: cita, cliente: 'CAMBIASO HNOS S A C', rut: '91438000-6', cd: '6020',
  fecha: '2026-11-21', po: '5601163427', recepciones: ['363653'],
  totalWM: 22, canjeWM: 22, malosWM: 0,
  folio: 4150000, etapa: 'Pendiente de Confirmación', docId: 700001,
  clienteRedlink: 'CAMBIASO', servicio: 'Transferencias',
  despachada: 22, confirmada: 0, bodega: 'ZWM01',
  aConfirmar: 22, diferencia: 0, porAvisar: 0
}, extra || {});

function correr(S) {
  ok = 0; fallos = [];

  /* ---- fechas --------------------------------------------------------- */

  prueba('P01 el serial de Excel sale con hora y en formato chileno', function () {
    igual(S.fechaHoraDeSerial(46347.379953703705), '21-11-2026 09:07');
  });

  prueba('P02 el serial se lee en UTC, igual que el núcleo', function () {
    // 46347.0 es la medianoche UTC del 21-11-2026. Leído en hora de Chile
    // caería el 20 y el correo mostraría un día distinto al del cruce.
    igual(S.fechaHoraDeSerial(46347).slice(0, 10), '21-11-2026');
  });

  prueba('P03 un serial ausente o basura no inventa fecha', function () {
    igual([S.fechaHoraDeSerial(0), S.fechaHoraDeSerial(null), S.fechaHoraDeSerial('x')], ['', '', '']);
  });

  prueba('P04 la fecha ISO se da vuelta sin pasar por Date', function () {
    igual(S.fechaChilena('2026-11-21'), '21-11-2026');
    igual(S.fechaChilena(''), '', 'vacío queda vacío');
    igual(S.fechaChilena('no es fecha'), 'no es fecha', 'lo que no es fecha pasa igual');
  });

  /* ---- centros de distribución ---------------------------------------- */

  prueba('P05 un CD sin nombre sale con su código a la vista', function () {
    igual(S.nombreCentro('6009'), 'CD 6009');
    igual(S.nombreCentro(6020), 'CD 6020', 'un número también');
  });

  prueba('P06 un CD vacío se nombra, no queda en blanco', function () {
    igual([S.nombreCentro(''), S.nombreCentro(null)], ['Sin CD', 'Sin CD']);
  });

  prueba('P07 si el nombre del CD está cargado, se usa ése', function () {
    const S2 = compilar(FUENTE.replace("'6009': ''", "'6009': 'WM Lo Aguirre'"));
    igual(S2.nombreCentro('6009'), 'WM Lo Aguirre');
  });

  /* ---- texto ---------------------------------------------------------- */

  prueba('P08 el texto del reporte se escapa antes de entrar al HTML', function () {
    igual(S.esc('A & B <script>'), 'A &amp; B &lt;script&gt;');
  });

  prueba('P09 los miles van con punto', function () {
    igual([S.miles(1202), S.miles(7), S.miles(0), S.miles(-5)], ['1.202', '7', '0', '-5']);
  });

  /* ---- índice por cita ------------------------------------------------ */

  prueba('P10 la hora que se usa es la PRIMERA recepción de la cita, venga en el orden que venga', function () {
    const baja = S.indicePorCita([wm('42783808', { cuandoTs: 46347.9 }), wm('42783808', { cuandoTs: 46347.1 })]);
    const alta = S.indicePorCita([wm('42783808', { cuandoTs: 46347.1 }), wm('42783808', { cuandoTs: 46347.9 })]);
    igual(baja['42783808'].ts, 46347.1, 'la más temprana aunque venga segunda');
    igual(alta['42783808'].ts, 46347.1, 'la más temprana aunque venga primera');
  });

  prueba('P11 una cita con dos PO muestra las dos', function () {
    const ix = S.indicePorCita([wm('42768970', { po: '2851159113' }), wm('42768970', { po: '5601163427' })]);
    igual(ix['42768970'].pos, ['2851159113', '5601163427']);
  });

  prueba('P12 un PO repetido no se repite', function () {
    const ix = S.indicePorCita([wm('42768970'), wm('42768970')]);
    igual(ix['42768970'].pos.length, 1);
  });

  prueba('P13 una fila sin cita no entra al índice', function () {
    igual(Object.keys(S.indicePorCita([wm(''), wm('42783808')])), ['42783808']);
  });

  /* ---- las citas del cruce -------------------------------------------- */

  prueba('P14 se juntan las tres bandejas y cada cita sale UNA vez', function () {
    const t = S.todasLasCitas({
      porConfirmar: [cr('1')], reconfirmar: [cr('2')], excepciones: [cr('3')],
      avisar: [cr('1')]        // copia de una que ya está: no se suma
    });
    igual(t.map(f => f.cita), ['1', '2', '3']);
  });

  prueba('P15 cada fila queda marcada con su bandeja', function () {
    const t = S.todasLasCitas({ porConfirmar: [cr('1')], excepciones: [cr('3')] });
    igual(t.map(f => f.bandeja), ['porConfirmar', 'excepciones']);
  });

  prueba('P16 un cruce vacío no revienta', function () {
    igual(S.todasLasCitas(null), []);
    igual(S.todasLasCitas({}), []);
  });

  /* ---- la fila del correo: EL NUCLEO ---------------------------------- */

  prueba('P17 sin diferencia: confirmado = despachado = aceptado', function () {
    const f = S.filaDeCorreo(cr('42783808'), S.indicePorCita([wm('42783808')]));
    igual([f.despachado, f.aceptados, f.confirmado, f.porAvisar], [22, 22, 22, 0]);
  });

  prueba('P18 Walmart dice MAS: se confirma lo despachado y la diferencia queda por regularizar', function () {
    // El caso real de logística: despachó 11, Walmart declara 12.
    const f = S.filaDeCorreo(cr('42754617', { despachada: 11, canjeWM: 12, totalWM: 12,
                                              aConfirmar: 11, diferencia: 1, porAvisar: 1 }),
                             S.indicePorCita([wm('42754617')]));
    igual([f.despachado, f.aceptados, f.confirmado, f.porAvisar], [11, 12, 11, 1],
          'confirmado NO puede ser 12: esos pallets no tienen respaldo');
  });

  prueba('P19 Walmart dice MENOS: se confirma lo aceptado y no queda nada abierto', function () {
    // El otro caso real: despachó 18, Walmart aceptó 17.
    const f = S.filaDeCorreo(cr('42764485', { despachada: 18, canjeWM: 17, totalWM: 18, malosWM: 1,
                                              aConfirmar: 17, diferencia: -1, porAvisar: 0 }),
                             S.indicePorCita([wm('42764485')]));
    igual([f.despachado, f.aceptados, f.confirmado, f.porAvisar], [18, 17, 17, 0]);
  });

  prueba('P20 una cita ya confirmada muestra lo que quedó escrito, no lo que tocaría', function () {
    const f = S.filaDeCorreo(cr('42766335', { despachada: 28, canjeWM: 28, confirmada: 24,
                                              yaConfirmada: 24, aConfirmar: 28, clave: 'reconfirmar' }),
                             S.indicePorCita([wm('42766335')]));
    igual(f.confirmado, 24, 'en Redlink hay 24, no 28');
  });

  prueba('P21 una cita sin transferencia en Redlink se marca y no muestra confirmado', function () {
    const f = S.filaDeCorreo(cr('42769999', { clave: 'sin-match', folio: null, despachada: 0,
                                              aConfirmar: 0, porAvisar: 0 }),
                             S.indicePorCita([wm('42769999')]));
    cierto(f.sinTransferencia, 'tiene que quedar marcada');
    igual(f.pedido, '', 'no hay número de pedido que mostrar');
  });

  prueba('P21b una operación sin folio NO es una cita sin transferencia', function () {
    // La transferencia existe; lo que falta es el número. Contarla como "sin
    // transferencia" le diría al cliente que gestione con Walmart algo que sí
    // tiene respaldo.
    const f = S.filaDeCorreo(cr('42769998', { clave: 'sin-folio', folio: null }),
                             S.indicePorCita([wm('42769998')]));
    falso(f.sinTransferencia, 'no va al aviso de citas sin transferencia');
    igual(f.pedido, '', 'pero tampoco hay número que mostrar');
  });

  prueba('P21c el aviso de sin transferencia cuenta sólo las sin match', function () {
    const g = S.agrupar({ excepciones: [cr('1', { clave: 'sin-match', folio: null }),
                                        cr('2', { clave: 'sin-folio', folio: null })] },
                        [wm('1'), wm('2')]);
    igual(g[0].sinTransferencia.length, 1);
  });

  prueba('P22 la fila usa la hora del reporte y, si no hay, la fecha del cruce', function () {
    const con = S.filaDeCorreo(cr('42783808'), S.indicePorCita([wm('42783808')]));
    igual(con.cuando, '21-11-2026 09:07');
    const sin = S.filaDeCorreo(cr('42783808'), S.indicePorCita([wm('42783808', { cuandoTs: 0 })]));
    igual(sin.cuando, '21-11-2026', 'cae en la fecha, sin hora inventada');
  });

  /* ---- agrupado por cliente ------------------------------------------- */

  prueba('P23 cada cliente queda con sus propias citas', function () {
    const g = S.agrupar({ porConfirmar: [
      cr('1', { cliente: 'CAMBIASO HNOS S A C' }),
      cr('2', { cliente: 'PUNTO AZUL LTDA' }),
      cr('3', { cliente: 'CAMBIASO HNOS S A C' })
    ] }, [wm('1'), wm('2'), wm('3')]);
    igual(g.map(x => [x.cliente, x.filas.length]),
          [['CAMBIASO HNOS S A C', 2], ['PUNTO AZUL LTDA', 1]]);
  });

  prueba('P24 los totales suman las filas del cliente, no las del reporte', function () {
    const g = S.agrupar({ porConfirmar: [
      cr('1', { totalWM: 20, canjeWM: 15, malosWM: 5, despachada: 20, aConfirmar: 15 }),
      cr('2', { totalWM: 10, canjeWM: 10, malosWM: 0, despachada: 10, aConfirmar: 10 })
    ] }, [wm('1'), wm('2')]);
    igual([g[0].totales.pallets, g[0].totales.aceptados, g[0].totales.rechazados, g[0].totales.confirmado],
          [30, 25, 5, 25]);
  });

  prueba('P25 sin razón social del reporte se usa la de Redlink', function () {
    const g = S.agrupar({ porConfirmar: [cr('1', { cliente: '', clienteRedlink: 'CAMBIASO' })] }, [wm('1', { cliente: '' })]);
    igual(g[0].cliente, 'CAMBIASO');
  });

  prueba('P26 las filas salen ordenadas por número de pedido', function () {
    const g = S.agrupar({ porConfirmar: [cr('1', { folio: 4150999 }), cr('2', { folio: 4150001 })] },
                        [wm('1'), wm('2')]);
    igual(g[0].filas.map(f => f.pedido), ['4150001', '4150999']);
  });

  prueba('P27 el rango de fechas va del día más viejo al más nuevo', function () {
    const g = S.agrupar({ porConfirmar: [cr('1', { fecha: '2026-11-22' }), cr('2', { fecha: '2026-11-20' })] },
                        [wm('1'), wm('2')]);
    igual([g[0].desde, g[0].hasta], ['2026-11-20', '2026-11-22']);
  });

  /* ---- EL DISPARADOR -------------------------------------------------- */

  prueba('P28 todo calzado: NO se le escribe al cliente', function () {
    const g = S.agrupar({ porConfirmar: [cr('1')] }, [wm('1')]);
    falso(S.corresponde(g[0]), 'avisar de lo que está bien entrena a no leer los correos');
    igual(S.motivos(g[0]), []);
  });

  prueba('P29 diferencia positiva: SI se le escribe', function () {
    const g = S.agrupar({ porConfirmar: [cr('1', { despachada: 11, canjeWM: 12, totalWM: 12,
                                                   aConfirmar: 11, porAvisar: 1 })] }, [wm('1')]);
    cierto(S.corresponde(g[0]));
    igual(S.motivos(g[0]), ['diferencia por regularizar']);
  });

  prueba('P30 pallets rechazados: SI se le escribe', function () {
    const g = S.agrupar({ porConfirmar: [cr('1', { totalWM: 20, canjeWM: 15, malosWM: 5,
                                                   despachada: 20, aConfirmar: 15 })] }, [wm('1')]);
    cierto(S.corresponde(g[0]));
    igual(S.motivos(g[0]), ['pallets rechazados']);
  });

  prueba('P31 cita sin transferencia: SI se le escribe', function () {
    const g = S.agrupar({ excepciones: [cr('1', { clave: 'sin-match', folio: null })] }, [wm('1')]);
    cierto(S.corresponde(g[0]));
    igual(S.motivos(g[0]), ['citas sin transferencia']);
  });

  prueba('P32 tres motivos a la vez se nombran los tres', function () {
    const g = S.agrupar({ porConfirmar: [
      cr('1', { despachada: 11, canjeWM: 12, totalWM: 12, aConfirmar: 11, porAvisar: 1 }),
      cr('2', { totalWM: 20, canjeWM: 15, malosWM: 5, despachada: 20, aConfirmar: 15 }),
      cr('3', { clave: 'sin-match', folio: null })
    ] }, [wm('1'), wm('2'), wm('3')]);
    igual(S.motivos(g[0]), ['diferencia por regularizar', 'pallets rechazados', 'citas sin transferencia']);
  });

  /* ---- el HTML -------------------------------------------------------- */

  prueba('P33 el correo trae las ocho columnas del formato aprobado más Confirmado', function () {
    const g = S.agrupar({ porConfirmar: [cr('1')] }, [wm('1')]);
    const h = S.armarHtml(g[0], {});
    ['Nro Pedido', 'Cita', 'PO', 'Fecha recepción', 'CD recepción', 'Pallets',
     'Aceptados', 'Rechazados', 'Confirmado'].forEach(function (c) { contiene(h, '>' + c + '<', 'columna'); });
  });

  prueba('P34 el correo nombra al cliente y su fecha', function () {
    const g = S.agrupar({ porConfirmar: [cr('1')] }, [wm('1')]);
    const h = S.armarHtml(g[0], {});
    contiene(h, '<b>CAMBIASO HNOS S A C</b>');
    contiene(h, '<b>21-11-2026</b>');
  });

  prueba('P35 la tabla de diferencias aparece SOLO si hay diferencias', function () {
    const sin = S.agrupar({ porConfirmar: [cr('1')] }, [wm('1')]);
    noContiene(S.armarHtml(sin[0], {}), 'Diferencias por regularizar');
    const con = S.agrupar({ porConfirmar: [cr('1', { despachada: 11, canjeWM: 12, totalWM: 12,
                                                     aConfirmar: 11, porAvisar: 1 })] }, [wm('1')]);
    contiene(S.armarHtml(con[0], {}), 'Diferencias por regularizar');
  });

  prueba('P36 la diferencia pide emitir una nueva transferencia por el saldo', function () {
    const g = S.agrupar({ porConfirmar: [cr('1', { despachada: 24, canjeWM: 28, totalWM: 28,
                                                   aConfirmar: 24, porAvisar: 4 })] }, [wm('1')]);
    const h = S.armarHtml(g[0], {});
    contiene(h, '<b>4</b> pallet(s) más');
    contiene(h, 'emitir una nueva transferencia');
    contiene(h, 'Total por regularizar');
  });

  prueba('P37 las citas sin transferencia se cuentan en su propio aviso', function () {
    const g = S.agrupar({ excepciones: [cr('1', { clave: 'sin-match', folio: null }),
                                        cr('2', { clave: 'sin-match', folio: null })] },
                        [wm('1'), wm('2')]);
    contiene(S.armarHtml(g[0], {}), '<b>2</b> cita(s) informadas por Walmart');
  });

  prueba('P38 el pie sólo lleva fecha de envío si se la pasan', function () {
    const g = S.agrupar({ porConfirmar: [cr('1')] }, [wm('1')]);
    noContiene(S.armarHtml(g[0], {}), 'Fecha de envío', 'una plantilla que mira el reloj no se puede probar');
    contiene(S.armarHtml(g[0], { enviado: '04-12-2026 12:30' }), 'Fecha de envío: 04-12-2026 12:30');
  });

  prueba('P39 el logo del formato aprobado va incrustado', function () {
    const g = S.agrupar({ porConfirmar: [cr('1')] }, [wm('1')]);
    contiene(S.armarHtml(g[0], {}), 'src="data:image/png;base64,');
  });

  prueba('P40 una razón social con & no rompe el correo', function () {
    const g = S.agrupar({ porConfirmar: [cr('1', { cliente: 'A & B <x>' })] }, [wm('1', { cliente: 'A & B <x>' })]);
    const h = S.armarHtml(g[0], {});
    contiene(h, 'A &amp; B &lt;x&gt;');
    noContiene(h, '<x>');
  });

  // Las celdas de la primera fila del cuerpo, en orden. Mirar el HTML completo
  // no sirve: un "0" aparece también en Rechazados y en la fila de Total.
  function celdas(h) {
    const fila = (h.match(/<tbody>([\s\S]*?)<\/tr>/) || [])[1] || '';
    return (fila.match(/>([^<>]*)<\/td>/g) || []).map(function (x) { return x.replace(/^>|<\/td>$/g, ''); });
  }

  prueba('P45 en el correo, una cita sin transferencia se nombra y no muestra confirmado', function () {
    const g = S.agrupar({ excepciones: [cr('1', { clave: 'sin-match', folio: null,
                                                  despachada: 0, aConfirmar: 0 })] }, [wm('1')]);
    const c = celdas(S.armarHtml(g[0], {}));
    igual(c.length, 9, 'nueve columnas');
    igual(c[0], 'Sin transferencia', 'la celda del pedido tiene que decirlo');
    igual(c[8], '-', 'Confirmado no puede mostrar 0: no hay nada confirmado');
  });

  prueba('P46 una operación sin folio muestra raya, no "Sin transferencia"', function () {
    const c = celdas(S.armarHtml(S.agrupar({ excepciones: [cr('1', { clave: 'sin-folio', folio: null })] },
                                           [wm('1')])[0], {}));
    igual(c[0], '-', 'la transferencia existe, lo que falta es el número');
    igual(c[8], '22', 'y lo confirmado sí se muestra');
  });

  /* ---- la entrada de la página ---------------------------------------- */

  prueba('P41 correos() devuelve TODOS los clientes, con su veredicto', function () {
    const r = S.correos({ porConfirmar: [
      cr('1', { cliente: 'CALZADO' }),
      cr('2', { cliente: 'CON DIFERENCIA', despachada: 11, canjeWM: 12, totalWM: 12, aConfirmar: 11, porAvisar: 1 })
    ] }, [wm('1', { cliente: 'CALZADO' }), wm('2', { cliente: 'CON DIFERENCIA' })]);
    igual(r.map(x => [x.cliente, x.corresponde]), [['CALZADO', false], ['CON DIFERENCIA', true]],
          'el que no va también se muestra, para poder auditarlo');
  });

  prueba('P42 sólo al que le corresponde se le arma el HTML', function () {
    const r = S.correos({ porConfirmar: [
      cr('1', { cliente: 'CALZADO' }),
      cr('2', { cliente: 'CON DIFERENCIA', despachada: 11, canjeWM: 12, totalWM: 12, aConfirmar: 11, porAvisar: 1 })
    ] }, [wm('1', { cliente: 'CALZADO' }), wm('2', { cliente: 'CON DIFERENCIA' })]);
    igual(r[0].html, '', 'sin motivo no hay correo');
    cierto(r[1].html.length > 500, 'con motivo sí');
  });

  prueba('P43 el asunto nombra cliente y fecha', function () {
    const r = S.correos({ porConfirmar: [cr('1', { despachada: 11, canjeWM: 12, totalWM: 12,
                                                   aConfirmar: 11, porAvisar: 1 })] }, [wm('1')]);
    igual(r[0].asunto, 'Confirmaciones de transferencias Walmart - CAMBIASO HNOS S A C - 21-11-2026');
  });

  prueba('P44 con dos días el asunto muestra el rango', function () {
    const r = S.correos({ porConfirmar: [
      cr('1', { fecha: '2026-11-20', despachada: 11, canjeWM: 12, totalWM: 12, aConfirmar: 11, porAvisar: 1 }),
      cr('2', { fecha: '2026-11-22' })
    ] }, [wm('1'), wm('2')]);
    contiene(r[0].asunto, '20-11-2026 al 22-11-2026');
  });

  return { ok: ok, fallos: fallos };
}

/* ---- mutaciones --------------------------------------------------------- */
// Cada una es un error que alguien podría cometer de verdad al tocar esto.
// Si una sobrevive, la prueba que debería haberla matado no existe.
const MUTACIONES = [
  ['X01 el serial se lee en hora local',            /\.toISOString\(\);\n  return iso\.slice\(8, 10\)/, ".toString();\n  return iso.slice(8, 10)"],
  ['X02 el serial pierde la hora',                  /' ' \+ iso\.slice\(11, 16\)/, "''"],
  ['X03 el corrimiento del serial de Excel cambia', /\(v - 25569\)/, '(v - 25568)'],
  ['X04 un serial cero igual se formatea',          /if \(!isFinite\(v\) \|\| v <= 0\) return '';/, 'if (false) return 0;'],
  ['X05 la fecha ISO no se da vuelta',              /return s\.slice\(8, 10\) \+ '-' \+ s\.slice\(5, 7\) \+ '-' \+ s\.slice\(0, 4\);/, 'return s;'],
  ['X06 un CD sin nombre queda en blanco',          /return CENTROS\[c\] \|\| \('CD ' \+ c\);/, "return CENTROS[c] || '';"],
  ['X07 un CD vacío queda en blanco',               /if \(!c\) return 'Sin CD';/, "if (!c) return '';"],
  ['X08 el texto del reporte entra crudo al HTML',  /replace\(\/<\/g, '&lt;'\)/, "replace(/</g, '<')"],
  ['X09 los miles pierden el punto',                /\.replace\(\/\\B\(\?=\(\\d\{3\}\)\+\(\?!\\d\)\)\/g, '\.'\)/, ".replace(/\\B(?=(\\d{3})+(?!\\d))/g, '')"],
  ['X10 la hora de la cita toma la última recepción', /if \(t > 0 && \(g\.ts === 0 \|\| t < g\.ts\)\) g\.ts = t;/, 'if (t > 0) g.ts = t;'],
  ['X11 la cita se queda con un solo PO',           /if \(po && g\.pos\.indexOf\(po\) < 0\) g\.pos\.push\(po\);/, 'if (po && !g.pos.length) g.pos.push(po);'],
  ['X12 un PO repetido se repite',                  /g\.pos\.indexOf\(po\) < 0/, 'true'],
  ['X13 una fila sin cita entra al índice',         /if \(!c\) return;/, 'if (false) return;'],
  ['X14 se suma avisar y las diferencias se duplican', /\['porConfirmar', 'reconfirmar', 'excepciones'\]/, "['porConfirmar', 'reconfirmar', 'excepciones', 'avisar']"],
  ['X15 se pierde la bandeja reconfirmar',          /'porConfirmar', 'reconfirmar', 'excepciones'/, "'porConfirmar', 'excepciones'"],
  ['X16 la fila no recuerda de qué bandeja vino',   /\{ bandeja: k \}/, '{}'],
  ['X17 confirmado pasa a ser lo que Walmart aceptó', /const confirmado = yaConf > 0 \? yaConf : num\(f\.aConfirmar\);/, 'const confirmado = aceptados;'],
  ['X18 confirmado ignora lo ya escrito en Redlink', /yaConf > 0 \? yaConf : num\(f\.aConfirmar\)/, 'num(f.aConfirmar)'],
  ['X19 por regularizar toma la diferencia con signo', /porAvisar: num\(f\.porAvisar\)/, 'porAvisar: num(f.diferencia)'],
  ['X20 sin folio se confunde con sin transferencia', /const sinTransferencia = \(f\.clave === 'sin-match'\);/, "const sinTransferencia = (f.clave === 'sin-match') || f.folio === null;"],
  ['X20b el pedido se pierde cuando no hay match',   /const pedido = \(f\.folio === null \|\| f\.folio === undefined\) \? '' : String\(f\.folio\);/, "const pedido = sinTransferencia ? '' : String(f.folio);"],
  ['X21 sin hora del reporte no cae en la fecha',   /fechaHoraDeSerial\(g\.ts\) \|\| fechaChilena\(f\.fecha\)/, 'fechaHoraDeSerial(g.ts)'],
  ['X22 el cliente del reporte pierde a la razón social de Redlink', /String\(f\.cliente \|\| f\.clienteRedlink \|\| ''\)/, "String(f.cliente || '')"],
  ['X23 los clientes se mezclan en un solo grupo',  /const clave = nombre \|\| '\(sin cliente\)';/, "const clave = '(sin cliente)';"],
  ['X24 las filas no se ordenan por pedido',        /return \(Number\(a\.pedido\) \|\| 0\) - \(Number\(b\.pedido\) \|\| 0\) \|\| a\.cita\.localeCompare\(b\.cita\);/, 'return 0;'],
  ['X25 el total de confirmado no suma',            /t\.despachado \+= f\.despachado; t\.confirmado \+= f\.confirmado;/, 't.despachado += f.despachado;'],
  ['X26 el total de rechazados no suma',            /t\.aceptados \+= f\.aceptados; t\.rechazados \+= f\.rechazados;/, 't.aceptados += f.aceptados;'],
  ['X27 el rango de fechas sale al revés',          /desde: dias\[0\] \|\| '', hasta: dias\[dias\.length - 1\] \|\| ''/, "desde: dias[dias.length - 1] || '', hasta: dias[0] || ''"],
  ['X28 las diferencias incluyen las negativas',    /return f\.porAvisar > 0; \}\),\n    sinTransferencia/, 'return f.porAvisar >= 0; }),\n    sinTransferencia'],
  ['X29 el disparador ignora los rechazados',       /\(g\.rechazadas \|\| \[\]\)\.length > 0 \|\|/, ''],
  ['X30 el disparador ignora las citas sin transferencia', /\(g\.sinTransferencia \|\| \[\]\)\.length > 0;/, 'false;'],
  ['X31 el disparador ignora las diferencias',      /\(g\.diferencias \|\| \[\]\)\.length > 0 \|\|/, ''],
  ['X32 el correo sale siempre, calce o no',        /return \(g\.diferencias \|\| \[\]\)\.length > 0 \|\|\n         \(g\.rechazadas \|\| \[\]\)\.length > 0 \|\|\n         \(g\.sinTransferencia \|\| \[\]\)\.length > 0;/, 'return true;'],
  ['X33 el motivo de rechazados no se nombra',      /if \(\(g\.rechazadas \|\| \[\]\)\.length\) m\.push\('pallets rechazados'\);/, ''],
  ['X34 se le arma el HTML también al que no va',   /html: va \? armarHtml\(g, opciones\) : ''/, 'html: armarHtml(g, opciones)'],
  ['X35 la columna Confirmado desaparece',          /th\('Confirmado'\), '<\/tr><\/thead><tbody>'/, "'</tr></thead><tbody>'"],
  ['X37 el bloque de diferencias se pinta siempre', /function bloqueDiferencias\(g\) \{\n  if \(!g\.diferencias\.length\) return '';/, "function bloqueDiferencias(g) {\n  if (false) return '';"],
  ['X38 el aviso de sin transferencia no sale',     /if \(!g\.sinTransferencia\.length\) return '';/, "if (true) return '';"],
  ['X39 el pie inventa la fecha de envío',          /\(o\.enviado \? '<br>Fecha de envío: ' \+ esc\(o\.enviado\) \+ ' hora de Chile\.' : ''\)/, "'<br>Fecha de envío: ' + esc(o.enviado) + ' hora de Chile.'"],
  ['X40 el logo no se incrusta',                    /src="' \+ LOGO \+ '"/, 'src=""'],
  ['X41 el asunto no nombra al cliente',            /\(g\.cliente \|\| 'cliente'\) \+ ' - ' \+ r/, 'r'],
  ['X42 el asunto no muestra el rango de días',     /g\.desde === g\.hasta \? fechaChilena\(g\.desde\) : fechaChilena\(g\.desde\) \+ ' al ' \+ fechaChilena\(g\.hasta\)/, 'fechaChilena(g.desde)'],
  ['X43 una cita sin transferencia muestra confirmado', /td\(f\.sinTransferencia \? '-' : miles\(f\.confirmado\)/, 'td(miles(f.confirmado)'],
  ['X44 la fila sin pedido no se nombra',           /f\.pedido \|\| \(f\.sinTransferencia \? 'Sin transferencia' : '-'\)/, "f.pedido || ''"]
];

function mutar() {
  const vivas = [], noAplican = [];
  let muertas = 0;
  for (const [nombre, busca, pone] of MUTACIONES) {
    if (!busca.test(FUENTE)) { noAplican.push(nombre); continue; }
    const mutado = FUENTE.replace(busca, pone);
    if (mutado === FUENTE) { noAplican.push(nombre); continue; }
    let r;
    try { r = correr(compilar(mutado)); } catch (e) { muertas++; continue; }
    if (r.fallos.length) muertas++; else vivas.push(nombre);
  }
  return { vivas, muertas, noAplican, total: MUTACIONES.length };
}

const r = correr(compilar(FUENTE));
console.log('\nPruebas: ' + r.ok + ' pasan, ' + r.fallos.length + ' fallan');
for (const f of r.fallos) console.log('  FALLA ' + f);
if (!r.fallos.length || process.argv.indexOf('--mutaciones') >= 0) {
  const m = mutar();
  console.log('\nMutaciones: ' + m.muertas + ' de ' + m.total + ' mueren');
  for (const n of m.noAplican) console.log('  NO APLICA  ' + n);
  for (const n of m.vivas)     console.log('  SOBREVIVE  ' + n);
  if (m.vivas.length || m.noAplican.length) process.exit(1);
}
process.exit(r.fallos.length ? 1 : 0);
