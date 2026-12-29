// ============================================================================
//  backfill/sonda-sap-saldo.js  ·  M3DATA · ¿SAP da el SALDO por ubicacion, o
//  solo los movimientos?
//
//  LA PREGUNTA, Y LO QUE SE AHORRA SI LA RESPUESTA ES SI.
//  El modelo del arriendo es  PD(p) = S0*n + R:  los movimientos dan R y S0
//  es el saldo al empezar la ventana, que NO esta en los movimientos. Hoy S0
//  se despeja de UNA semana de la cartola, y si esa semana esta mala arrastra
//  todas las demas —LABORATORIO BALLERINA, catorce semanas falladas por un
//  ancla mala—.
//
//  La unica forma de no despejarlo es tener la serie completa desde donde el
//  stock era cero. WAVE la tiene desde 2023-07-16 y por eso su suma acumulada
//  ES el nivel absoluto; nosotros arrancamos en 2026-07. Traer cuarenta meses
//  son unas treinta horas de extraccion.
//
//  PERO si SAP entrega el saldo ACTUAL por ubicacion, no hace falta ninguna:
//      saldo(fecha) = saldo_hoy - (deltas desde fecha hasta hoy)
//  y los deltas ya los tenemos. S0 deja de ser una incognita sin extraer un
//  solo mes mas. Por eso esta sonda vale diez minutos antes de gastar treinta
//  horas.
//
//  LO QUE CONTESTO LA PRIMERA CORRIDA (24-10) Y EL ERROR QUE TENIA.
//  BinLocations trae 41 campos y dos con pinta de cantidad: MaximumQty y
//  MinimumQty, los dos en CERO. La sonda dictamino que SI habia camino, y
//  estaba mal: esos son los limites de CAPACIDAD de la ubicacion —reglas de
//  reabastecimiento— no lo que hay guardado. El $metadata confirma que son
//  los unicos dos campos de cantidad del tipo BinLocation.
//
//  Ninguno de los nueve candidatos trajo un saldo: InventoryQuantity e
//  ItemWarehouseInfo no son colecciones (HTTP 400), tres respondieron 200
//  vacio y los otros no tienen cantidad. Asi que la respuesta real es NO: el
//  Service Layer no publica el saldo por ubicacion.
//
//  De ese error salieron las dos cosas que ahora hacen bien:
//    · las cantidades se parten en saldo / capacidad / ambigua, y solo el
//      saldo dictamina. Un campo que se llama cantidad no es un saldo.
//    · una coleccion que vino vacia se informa como "no dice nada" y sus
//      campos se buscan en el $metadata, en vez de darla por revisada.
//
//  COMO PREGUNTA, y por que asi. No se adivina el nombre del endpoint: se
//  mira que propiedades trae de verdad una ubicacion, se busca en $metadata
//  que tipos de entidad hablan de cantidad en ubicaciones, y recien despues
//  se prueban los candidatos. Un 404 es informacion; un nombre inventado que
//  devuelve algo parecido, no.
//
//  SOLO LEE. No escribe en SAP ni en el storage.
//
//  Credenciales SOLO por variable de entorno.
//      SAP_LOGIN_URL · SAP_USER · SAP_PASS · SAP_DB
//
//  Uso (PowerShell):
//    node backfill/sonda-sap-saldo.js
//    node backfill/sonda-sap-saldo.js --bodega=CLIENTES --item=11111111110
// ============================================================================
'use strict';

const S = require('./backfill-sap.js');

const args = process.argv.slice(2);
const OPCIONES = ['bodega', 'item', 'bin'];
const BANDERAS = ['crudo'];
const opcion = (n, d) => {
  const a = args.find(x => x.startsWith('--' + n + '='));
  return a ? a.slice(n.length + 3) : d;
};
const flag = n => args.some(a => a === '--' + n);

/** Los candidatos a probar. Salen de como B1 nombra las cosas, no de la
 *  imaginacion: la cantidad en ubicacion vive en OBTL/OIBQ, y el Service
 *  Layer suele exponer esas tablas con el nombre en plural del objeto. */
const CANDIDATOS = [
  'BinLocationAttributes', 'BinLocationFields', 'BatchNumberDetails',
  'SerialNumberDetails', 'InventoryPostings', 'InventoryCountings',
  'WarehouseSublevelCodes',
];

/** Los otros servicios del Service Layer, aparte del de datos. Si HX_BINPALLETS
 *  es una vista de HANA, view.svc o sml.svc serian el camino directo a la MISMA
 *  vista que lee Datawalt. Es poco probable que esten publicados, pero son dos
 *  peticiones y la respuesta es definitiva. */
const SERVICIOS = ['view.svc', 'sml.svc', 'sml.svc/$metadata'];

// ── lo puro ─────────────────────────────────────────────────────────────────

/** UN CAMPO QUE SE LLAMA CANTIDAD NO ES UN SALDO. La primera version de esta
 *  sonda no hacia la distincion y dictamino que SI habia camino porque
 *  BinLocations trae MaximumQty y MinimumQty, los dos en cero. Esos son los
 *  limites de CAPACIDAD de la ubicacion —reglas de reabastecimiento—, no lo
 *  que hay guardado. Dictaminar sobre eso habria mandado a rediseñar el
 *  modelo sobre un campo vacio.
 *
 *  Asi que las cantidades se parten en tres y solo una vale:
 *      saldo      dice el nivel sin ambiguedad: OnHand, InStock, Balance.
 *      capacidad  es configuracion: Minimum, Maximum, Capacity, Limit.
 *      ambigua    Quantity, Qty, Stock sueltos. En un documento es el
 *                 movimiento de una linea; en una tabla de existencias es el
 *                 saldo. El nombre no alcanza para saber cual, asi que se
 *                 informa y NO se dictamina.
 *
 *  Se sigue buscando por nombre y no por valor: un saldo en cero sigue
 *  siendo el campo correcto, y descartarlo por venir vacio fue el error que
 *  casi nos hizo concluir que las asignaciones de ubicacion no existian. */
const RE_SALDO = /(onhand|on_hand|instock|in_stock|balance|saldo|existencia)/i;
// 'min' y 'max' se anclan al principio Y exigen una palabra de cantidad
// detras. Sin eso, un campo llamado Minutes caeria en 'capacidad': no
// cambiaria ningun veredicto —la capacidad nunca cuenta— pero ensuciaria la
// lista que alguien tiene que leer.
const RE_CAPACIDAD = /(^(min|max)(imum)?(qty|quantity|stock))|capacity|capacidad|limit/i;
const RE_AMBIGUA = /(quantity|qty|stock)/i;

function camposDeCantidad(obj) {
  const out = [];
  for (const k of Object.keys(obj || {})) {
    const v = obj[k];
    if (v !== null && typeof v === 'object') continue;      // una coleccion no es una cantidad
    let clase = null;
    if (RE_CAPACIDAD.test(k)) clase = 'capacidad';
    else if (RE_SALDO.test(k)) clase = 'saldo';
    else if (RE_AMBIGUA.test(k)) clase = 'ambigua';
    if (!clase) continue;
    out.push({ campo: k, valor: v, clase });
  }
  return out.sort((a, b) => a.campo.localeCompare(b.campo));
}

/** Los tipos de entidad del EDMX que tienen una propiedad que matchea. Es la
 *  forma de DEJAR DE ADIVINAR nombres de endpoint: en vez de proponer
 *  candidatos, se le pregunta al propio metadata quien habla de saldos. */
function tiposConCampo(edmx, re, tope) {
  const rt = /<EntityType\s+Name="([^"]+)"([\s\S]*?)<\/EntityType>/g;
  const out = [];
  let m, vueltas = 0;
  while ((m = rt.exec(String(edmx || ''))) !== null) {
    if (++vueltas > 100000) break;
    const props = [];
    const rp = /<Property\s+Name="([^"]+)"/g;
    let p, v2 = 0;
    while ((p = rp.exec(m[2])) !== null) {
      if (++v2 > 100000) break;
      if (re && re.test(p[1]) && !RE_CAPACIDAD.test(p[1])) props.push(p[1]);
    }
    if (props.length) out.push({ tipo: m[1], props });
    if (tope && out.length >= tope) break;
  }
  return out;
}

/** Los tipos de entidad del EDMX que hablan de ubicacion Y de cantidad. El
 *  tope de vueltas esta puesto a proposito: una expresion regular sin la 'g'
 *  en un bucle de exec no avanza y cuelga el proceso en vez de fallar, que
 *  fue como se perdio una corrida entera. */
function tiposConCantidad(edmx) {
  const re = /<EntityType\s+Name="([^"]+)"([\s\S]*?)<\/EntityType>/g;
  const out = [];
  let m, vueltas = 0;
  while ((m = re.exec(String(edmx || ''))) !== null) {
    if (++vueltas > 100000) break;
    const nombre = m[1], cuerpo = m[2];
    if (!/bin/i.test(nombre) && !/BinAbsEntry|BinCode/i.test(cuerpo)) continue;
    const props = [];
    const rp = /<Property\s+Name="([^"]+)"/g;
    let p, v2 = 0;
    while ((p = rp.exec(cuerpo)) !== null) {
      if (++v2 > 100000) break;
      if (/(quantity|qty|onhand|stock)/i.test(p[1])) props.push(p[1]);
    }
    if (props.length) out.push({ tipo: nombre, props });
  }
  return out;
}

/** El veredicto, con la vara corregida. Sirve si hay un camino con un campo
 *  de SALDO por ubicacion. La capacidad no cuenta —no es lo que hay— y lo
 *  ambiguo tampoco alcanza para dictaminar: se informa para que alguien lo
 *  mire, que es distinto de decir que ya esta resuelto. */
function veredicto(r) {
  const cs = (r && r.caminos) || [];
  const conSaldo = cs.filter(c => (c.clases || []).indexOf('saldo') >= 0);
  const conAmbigua = cs.filter(c => (c.clases || []).indexOf('ambigua') >= 0);
  if (conSaldo.length)
    return { nivel: 'si', texto: 'Hay ' + conSaldo.length + ' camino(s) con SALDO por ubicacion: ' +
      conSaldo.map(c => c.donde + ' (' + c.campos.join(', ') + ')').join(' · ') +
      '. Con eso S0 sale de SAP y no hace falta extraer el historial.' };
  if (conAmbigua.length)
    return { nivel: 'quizas', texto: 'Ningun campo dice SALDO sin ambiguedad, pero hay ' +
      conAmbigua.length + ' camino(s) con una cantidad que podria serlo: ' +
      conAmbigua.map(c => c.donde + ' (' + c.campos.join(', ') + ')').join(' · ') +
      '. Hay que abrir uno y ver si el numero es un nivel o un movimiento ANTES de ' +
      'apoyar el modelo en el.' };
  return { nivel: 'no',
    texto: 'SAP no entrega el saldo por ubicacion por ninguno de estos caminos. Los limites de ' +
           'capacidad de BinLocations (MinimumQty, MaximumQty) NO son el saldo. S0 se sigue ' +
           'despejando de la cartola, se siembra UNA vez desde WAVE, o se extrae el historial ' +
           'completo hasta donde el stock era cero.' };
}

module.exports = { camposDeCantidad, tiposConCantidad, tiposConCampo, veredicto,
                   RE_SALDO, RE_CAPACIDAD, RE_AMBIGUA, CANDIDATOS, OPCIONES, BANDERAS };

// ── main ────────────────────────────────────────────────────────────────────
async function main() {
  const falta = ['SAP_LOGIN_URL', 'SAP_USER', 'SAP_PASS', 'SAP_DB'].filter(k => !process.env[k]);
  if (falta.length) { console.error('Faltan variables de entorno: ' + falta.join(', ')); process.exit(1); }

  const raiz = S.raizDatos(process.env.SAP_LOGIN_URL);
  const ses = S.crearSesion();
  await ses.login();
  const BODEGA = opcion('bodega', 'CLIENTES');
  const ITEM = opcion('item', '11111111110');
  console.log('Raiz: ' + raiz + '   ·  base: ' + process.env.SAP_DB);
  console.log('Bodega: ' + BODEGA + '   ·  item: ' + ITEM + '\n');

  const caminos = [];

  // ── 1 · que trae de verdad UNA ubicacion ────────────────────────────────
  console.log('── 1 · UNA UBICACION, TODOS SUS CAMPOS ' + '─'.repeat(35));
  let abs = opcion('bin', null);
  if (!abs) {
    const l = await ses.get(raiz + '/BinLocations?$filter=' +
      encodeURIComponent("Warehouse eq '" + BODEGA + "'") + '&$top=1');
    const v = (l.json && l.json.value) || [];
    if (!v.length) { console.log('  No hay ubicaciones en ' + BODEGA + ' (HTTP ' + l.status + ')'); }
    else abs = v[0].AbsEntry;
  }
  if (abs != null) {
    const r = await ses.get(raiz + '/BinLocations(' + encodeURIComponent(String(abs)) + ')');
    console.log('  BinLocations(' + abs + ') -> HTTP ' + r.status);
    if (r.status === 200 && r.json) {
      const campos = Object.keys(r.json).filter(k => k !== '@odata.context');
      console.log('  campos: ' + campos.length);
      const q = camposDeCantidad(r.json);
      if (q.length) {
        console.log('  CAMPOS DE CANTIDAD, por clase:');
        for (const x of q) console.log('     ' + x.clase.padEnd(10) + x.campo + ' = ' + x.valor);
        const utiles = q.filter(x => x.clase !== 'capacidad');
        if (utiles.length)
          caminos.push({ donde: 'BinLocations(AbsEntry)', campos: utiles.map(x => x.campo),
                         clases: utiles.map(x => x.clase) });
        else console.log('  (solo capacidad: NO es el saldo, no cuenta)');
      } else console.log('  ningun campo con pinta de cantidad');
      if (flag('crudo')) console.log('  ' + campos.join(' '));
    }
  }

  // ── 2 · que dice el $metadata ───────────────────────────────────────────
  console.log('\n── 2 · $metadata · tipos que hablan de ubicacion Y cantidad ' + '─'.repeat(14));
  const md = await ses.get(raiz + '/$metadata');
  const mdCuerpo = md.status === 200 ? md.body : null;
  console.log('  $metadata -> HTTP ' + md.status + '   ·  ' + String(md.body || '').length + ' bytes');
  if (md.status === 200) {
    const tipos = tiposConCantidad(md.body);
    if (!tipos.length) console.log('  ningun tipo con ubicacion y cantidad juntas');
    for (const t of tipos.slice(0, 20))
      console.log('     ' + t.tipo + ': ' + t.props.join(', '));
    if (tipos.length > 20) console.log('     ... y ' + (tipos.length - 20) + ' tipos mas');

    // DEJAR DE ADIVINAR: que le pregunte al metadata quien habla de saldos,
    // en cualquier entidad, en vez de proponer nombres de endpoint.
    console.log('\n  tipos con un campo de SALDO (en cualquier entidad, no solo de ubicacion):');
    const cs = tiposConCampo(md.body, RE_SALDO, 40);
    if (!cs.length) console.log('     ninguno: el Service Layer no publica saldos con estos nombres');
    for (const t of cs) console.log('     ' + t.tipo + ': ' + t.props.slice(0, 6).join(', '));
  }

  // ── 3 · los candidatos, uno por uno ─────────────────────────────────────
  console.log('\n── 3 · CANDIDATOS ' + '─'.repeat(56));
  for (const c of CANDIDATOS) {
    const r = await ses.get(raiz + '/' + c + '?$top=1');
    const v = (r.json && r.json.value) || [];
    let nota = '';
    if (r.status === 200 && v.length) {
      const q = camposDeCantidad(v[0]);
      const tieneBin = Object.keys(v[0]).some(k => /^Bin/i.test(k) || /BinAbsEntry|BinCode/i.test(k));
      nota = '   campos ' + Object.keys(v[0]).length +
             (q.length ? '   cantidad: ' + q.map(x => x.campo).join(', ') : '   sin cantidad') +
             (tieneBin ? '   · habla de ubicacion' : '');
      if (q.length && tieneBin) caminos.push({ donde: c, campos: q.map(x => x.campo) });
    } else if (r.status === 200) {
      // UNA COLECCION VACIA NO DICE NADA. La primera version la informaba
      // como revisada, que es peor que no mirarla: sus campos salen del
      // metadata igual.
      const t = mdCuerpo ? tiposConCampo(mdCuerpo, new RegExp('^' + c.replace(/s$/, '') + '$', 'i'), 1) : [];
      const q2 = mdCuerpo ? tiposConCampo(mdCuerpo, RE_SALDO, 0).filter(x => new RegExp(c.replace(/s$/, ''), 'i').test(x.tipo)) : [];
      nota = '   vino vacio: no dice nada' +
             (q2.length ? '   · pero el metadata le ve saldo: ' + q2[0].props.slice(0, 4).join(', ') : '');
      if (q2.length) caminos.push({ donde: c + ' (segun metadata)', campos: q2[0].props.slice(0, 4),
                                    clases: ['saldo'] });
      void t;
    }
    console.log('  ' + c.padEnd(28) + 'HTTP ' + r.status + nota);
  }

  // ── 4 · los otros servicios del Service Layer ───────────────────────────
  console.log('\n── 4 · OTROS SERVICIOS ' + '─'.repeat(51));
  const base = raiz.replace(/\/[^/]*$/, '');
  for (const sv of SERVICIOS) {
    const r = await ses.get(base + '/' + sv);
    console.log('  ' + sv.padEnd(20) + 'HTTP ' + r.status +
                (r.status === 200 ? '   ' + String(r.body || '').length + ' bytes' : ''));
  }
  console.log('  Si alguno respondiera 200 con contenido, seria el camino directo a la misma');
  console.log('  vista que lee Datawalt. Un 404 cierra la puerta y ya no hay que volver.');

  const v = veredicto({ caminos });
  console.log('\n── VEREDICTO ' + '─'.repeat(61));
  console.log('  ' + v.texto);
  if (v.nivel === 'no')
    console.log('  Antes de extraer cuarenta meses: el saldo tambien se puede sembrar UNA vez\n' +
                '  desde WAVE y de ahi en adelante mantenerlo con los deltas propios. Deja una\n' +
                '  dependencia de Datawalt al inicio, pero solo al inicio.');
}

if (require.main === module) {
  main().catch(e => { console.error('\nError: ' + e.message); process.exit(1); });
}
