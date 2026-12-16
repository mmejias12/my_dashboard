// ============================================================================
//  scripts/armar-planta-html.js  ·  M3DATA · la vista de PLANTA
//
//  QUE ARMA. Una pagina con selector de planta y de mes que muestra, para la
//  planta elegida: el stock al CIERRE del dia, el detalle por etapa —como se
//  disponibiliza el pallet: inspeccion, reparacion, pintura, disponible—, lo
//  que queda FUERA del indicador (merma, extranos, transito) y el dia por dia
//  del mes.
//
//  EL CIERRE ES AL TERMINO DEL DIA y la APERTURA del siguiente es ese mismo
//  numero. No es una convencion elegida: sale de que en SAP la fecha del
//  movimiento es FECHA sin hora. La pagina lo muestra en las dos columnas en
//  vez de pedir que se crea.
//
//  UN DIA FIRME Y UN DIA EN CURSO NO SON LO MISMO. El ultimo dia de la serie
//  todavia puede recibir movimientos, asi que va marcado y NO se usa para el
//  numero grande. El numero grande es el ultimo cierre FIRME.
//
//  LA PAGINA NO HACE FETCH. Los datos van embebidos. El sitio esta tras login
//  y un fetch fallido dejaria la pagina en blanco en plena reunion. El unico
//  javascript es el de los dos selectores, que filtra datos ya presentes.
//
//  SOLO LEE. Lee el json de saldo-planta.js y escribe un html.
//
//  Uso:
//    node scripts/saldo-planta.js --meses=2026-09,2026-10 --json=data/planta.json
//    node scripts/armar-planta-html.js --datos=data/planta.json --salida=stock-planta.html
// ============================================================================
'use strict';

const args = process.argv.slice(2);
const OPCIONES = ['datos', 'salida', 'planta', 'mes'];
const BANDERAS = [];
const opcion = (n, d) => { const p = '--' + n + '='; for (const a of args) if (a.indexOf(p) === 0) return a.slice(p.length); return d; };
const mil = n => Number(n).toLocaleString('es-CL', { maximumFractionDigits: 0 });
const conSigno = n => (Number(n) > 0 ? '+' : '') + mil(n);
const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// ── lo puro ─────────────────────────────────────────────────────────────────

/*  LA PLANTA SALE DEL CODIGO DE BODEGA, y una planta nueva aparece sola.
 *
 *  Los codigos son RT13-100, RT07-120, RT04-160: el prefijo es la planta. Se
 *  traducen los prefijos conocidos y el que no se conoce se muestra con su
 *  propio prefijo en vez de caer en "otras". Si manana aparece un RT21-xxx,
 *  sale como RT21 y alguien pregunta — que es justo lo que se quiere. Una
 *  lista cerrada lo dejaria invisible hasta que alguien se acordara. */
const PLANTAS = { RT13: 'Santiago', RT07: 'Talca', RT04: 'Coquimbo', RT09: 'RT09', RT14: 'RT14' };

function plantaDe(whs) {
  const c = String(whs == null ? '' : whs).trim().toUpperCase();
  const m = /^([A-Z]{2}\d{2})/.exec(c);
  if (!m) return { codigo: '(sin planta)', nombre: '(sin planta)' };
  return { codigo: m[1], nombre: PLANTAS[m[1]] || m[1] };
}

/*  LAS PLANTAS, LA MAS GRANDE PRIMERA — y grande es por STOCK, no por cuantas
 *  bodegas tiene.
 *
 *  La primera version ordenaba por cantidad de bodegas del indicador y dejaba
 *  TALCA primera: tiene cinco bodegas del indicador y Santiago cuatro, aunque
 *  Santiago tiene 15.751 pallets y Talca 727. Contar bodegas no dice que
 *  planta importa. El stock si. */
function plantasDe(series) {
  const m = new Map();
  for (const s of (series || [])) {
    if (!s || !s.whs) continue;
    const p = plantaDe(s.whs);
    const e = m.get(p.codigo) || { codigo: p.codigo, nombre: p.nombre, bodegas: 0, indicador: 0, stock: 0 };
    e.bodegas++;
    if (s.indicador) e.indicador++;
    e.stock += Number(s.nivel) || 0;
    m.set(p.codigo, e);
  }
  return [...m.values()].sort((a, b) => b.stock - a.stock || b.indicador - a.indicador ||
                                        b.bodegas - a.bodegas ||
                                        (a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0));
}

/** Los meses con movimiento, mas nuevo primero: lo que se abre por defecto es
 *  el mes en curso, no el mas viejo. */
function mesesDe(series) {
  const v = new Set();
  for (const s of (series || []))
    for (const d of ((s && s.dias) || []))
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(String(d.dia))) v.add(String(d.dia).slice(0, 7));
  return [...v].sort().reverse();
}

/** Los dias de un mes de una bodega. Un mes sin movimiento devuelve vacio y no
 *  se inventa una fila en cero: "no movio" y "movio y quedo igual" son cosas
 *  distintas y la pagina no las puede confundir. */
function diasDelMes(serie, mes) {
  const m = String(mes || '');
  return ((serie && serie.dias) || []).filter(d => d && String(d.dia).slice(0, 7) === m);
}

/** El ultimo cierre FIRME de una bodega. El dia en curso no sirve para el
 *  numero grande: todavia le pueden entrar movimientos. */
function cierreFirme(serie, mes) {
  const ds = mes ? diasDelMes(serie, mes) : ((serie && serie.dias) || []);
  for (let i = ds.length - 1; i >= 0; i--) if (ds[i].firme) return ds[i];
  return null;
}

/*  EL CIERRE DE UN DIA ES LA APERTURA DEL SIGUIENTE, y la pagina lo declara.
 *
 *  Se devuelven las dos filas pegadas para que la igualdad se pueda VER. Si
 *  algun dia dejara de cumplirse, se veria en la pagina en vez de quedar
 *  escondida dentro del calculo. */
function cierreYApertura(serie, mes) {
  const ds = diasDelMes(serie, mes);
  const f = cierreFirme(serie, mes);
  if (!f) return null;
  const i = ds.indexOf(f);
  const sig = i >= 0 && i + 1 < ds.length ? ds[i + 1] : null;
  return { cierre: f, apertura: sig,
           calza: sig ? Number(sig.apertura) === Number(f.cierre) : null };
}

/** El resumen de una planta a su ultimo cierre firme: el numero grande, lo que
 *  queda fuera del indicador, y —aparte y nombradas— las bodegas que ese mes
 *  no movieron, porque de esas no hay cierre y meter su nivel de hoy en el
 *  total seria sumar dos fechas distintas. */
function resumenDePlanta(series, planta, mes) {
  const dentro = [], fuera = [], sinCierre = [];
  let indicador = 0, resto = 0, dia = null;
  for (const s of (series || [])) {
    if (!s || !s.whs) continue;
    if (planta && plantaDe(s.whs).codigo !== planta) continue;
    const f = cierreFirme(s, mes);
    if (!f) { sinCierre.push({ whs: s.whs, nombre: s.nombre, indicador: !!s.indicador, nivel: s.nivel }); continue; }
    if (!dia || f.dia > dia) dia = f.dia;
    const fila = { whs: s.whs, nombre: s.nombre, cierre: f.cierre, dia: f.dia,
                   entradas: f.entradas, salidas: f.salidas };
    if (s.indicador) { indicador += f.cierre; dentro.push(fila); }
    else { resto += f.cierre; fuera.push(fila); }
  }
  const porCierre = (a, b) => b.cierre - a.cierre || (a.whs < b.whs ? -1 : a.whs > b.whs ? 1 : 0);
  dentro.sort(porCierre); fuera.sort(porCierre);
  return { planta, mes, dia, indicador, resto, total: indicador + resto, dentro, fuera, sinCierre };
}

/*  LOS CIERRES DE UNA PLANTA NO SON TODOS DEL MISMO DIA.
 *
 *  Cada bodega cierra el ultimo dia en que movio. Sumar el cierre del 27 de
 *  una con el del 23 de otra da un numero que no existio nunca. No se tapa
 *  rellenando: se avisa cuales quedaron atras y de que dia son. */
function cierresDesparejos(resumen) {
  const r = resumen || {};
  const filas = (r.dentro || []).concat(r.fuera || []);
  const atras = filas.filter(x => x.dia && r.dia && x.dia < r.dia)
                     .map(x => ({ whs: x.whs, nombre: x.nombre, dia: x.dia }))
                     .sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0));
  return { parejos: atras.length === 0, dia: r.dia || null, atras };
}

/*  EL NIVEL DE UNA BODEGA UN DIA CUALQUIERA, haya movido o no.
 *
 *  Una bodega solo tiene fila los dias que movio. Para los otros dias su nivel
 *  es el del ultimo cierre anterior —el stock no se evapora porque nadie lo
 *  toque— y para los dias ANTERIORES a su primer movimiento del mes es la
 *  apertura de ese primer dia, que es justamente el nivel con que llego.
 *
 *  Sin esto la curva de la planta sumaba solo las bodegas que movieron ese
 *  dia: un sabado en que solo mueve inspeccion daba el nivel de inspeccion
 *  como si fuera el de toda la planta. */
function nivelAlDia(serie, mes, dia) {
  const ds = diasDelMes(serie, mes);
  if (!ds.length) return null;                       // no movio en el mes: no hay nivel que afirmar
  let ult = null;
  for (const d of ds) if (String(d.dia) <= String(dia)) ult = d;
  return ult ? Number(ult.cierre) || 0 : Number(ds[0].apertura) || 0;
}

/*  LA CURVA DE LA PLANTA. Suma el NIVEL de todas sus bodegas del indicador
 *  cada dia, no solo el de las que movieron.
 *
 *  La apertura se despeja del cierre y del movimiento del dia —no se suma
 *  aparte— y por eso la igualdad "cierre de un dia = apertura del siguiente"
 *  se cumple por construccion incluso cuando cambia el conjunto de bodegas
 *  que movieron: el nivel de una bodega solo cambia los dias que tiene
 *  movimiento, y todos esos dias estan en la union. */
function serieDePlanta(series, planta, mes) {
  const mias = (series || []).filter(s => s && s.whs && s.indicador &&
    (!planta || plantaDe(s.whs).codigo === planta) && diasDelMes(s, mes).length);
  const dias = new Set();
  for (const s of mias) for (const d of diasDelMes(s, mes)) dias.add(d.dia);
  const out = [];
  for (const dia of [...dias].sort()) {
    let cierre = 0, entradas = 0, salidas = 0, firme = true;
    for (const s of mias) {
      cierre += nivelAlDia(s, mes, dia) || 0;
      const d = diasDelMes(s, mes).find(x => x.dia === dia);
      if (!d) continue;
      entradas += Number(d.entradas) || 0;
      salidas += Number(d.salidas) || 0;
      // Un dia es firme para la planta solo si lo es para TODAS las bodegas
      // que movieron ese dia: si a una le faltan movimientos, al total tambien.
      if (d.firme === false) firme = false;
    }
    out.push({ dia, apertura: cierre - (entradas - salidas), entradas, salidas, cierre, firme });
  }
  return out;
}

/*  LAS ETAPAS EN EL ORDEN EN QUE EL PALLET LAS RECORRE, no alfabetico.
 *
 *  El pallet entra a inspeccion, de ahi va a reparacion, de reparacion a
 *  pintura y de pintura a disponible, y de disponible sale al cliente. Ese es
 *  el orden en que la gente de planta lo mira. Alfabetico pondria disponible
 *  primero, que es el final del recorrido. Una bodega cuyo nombre no calce con
 *  ninguna etapa va al final y conserva su nombre: asi aparece en vez de
 *  perderse. */
const ETAPAS = ['INSPECCION', 'LAVADO', 'DESARME', 'REPARACION', 'PINTURA', 'DISPONIBLE'];

function ordenDeEtapa(nombre) {
  const n = String(nombre == null ? '' : nombre).toUpperCase();
  for (let i = 0; i < ETAPAS.length; i++) if (n.indexOf(ETAPAS[i]) >= 0) return i;
  return ETAPAS.length;
}

/** Las filas de una planta en el orden del recorrido del pallet. */
function porRecorrido(filas) {
  return (filas || []).slice().sort((a, b) =>
    ordenDeEtapa(a.nombre) - ordenDeEtapa(b.nombre) ||
    (a.whs < b.whs ? -1 : a.whs > b.whs ? 1 : 0));
}

// ── el html ─────────────────────────────────────────────────────────────────

const CSS = `
:root{
  --bg:#faf8f6; --panel:#ffffff; --linea:#e4ded8; --tinta:#1c1917; --tinta2:#57514b; --tinta3:#8a817a;
  --marca:#b5342a; --pla:#0e8f7a; --ok:#0e8f7a; --alerta:#b06a00; --grave:#b5342a;
  --f-tit:'Archivo',system-ui,sans-serif; --f-txt:'Source Sans 3',system-ui,sans-serif;
  --f-cod:'IBM Plex Mono',ui-monospace,monospace;
}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
  --bg:#171513; --panel:#201d1b; --linea:#332e2a; --tinta:#f2eeea; --tinta2:#b5aca4; --tinta3:#857c74;
  --marca:#e06054; --pla:#28a386; --ok:#28a386; --alerta:#d99a2b; --grave:#e06054; color-scheme:dark;
}}
:root[data-theme="dark"]{
  --bg:#171513; --panel:#201d1b; --linea:#332e2a; --tinta:#f2eeea; --tinta2:#b5aca4; --tinta3:#857c74;
  --marca:#e06054; --pla:#28a386; --ok:#28a386; --alerta:#d99a2b; --grave:#e06054; color-scheme:dark;
}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--bg);color:var(--tinta);font:16px/1.55 var(--f-txt);
  font-variant-numeric:tabular-nums;-webkit-text-size-adjust:100%}
.wrap{max-width:1120px;margin:0 auto;padding-block:28px 56px;
  padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
h1{font:600 30px/1.15 var(--f-tit);margin:0;text-wrap:balance;letter-spacing:-.01em}
h2{font:600 19px/1.25 var(--f-tit);margin:0 0 4px;text-wrap:balance}
h3{font:600 14px/1.3 var(--f-tit);margin:0 0 10px;text-transform:uppercase;letter-spacing:.07em;color:var(--tinta2)}
p{margin:0 0 10px;max-width:68ch}
.sub{color:var(--tinta2);font-size:14px;margin-top:6px}
.cabe{display:flex;flex-wrap:wrap;gap:14px;align-items:baseline;justify-content:space-between;
  border-bottom:2px solid var(--marca);padding-bottom:14px}
.mandos{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0 6px}
.mandos label{font:500 12px/1 var(--f-cod);color:var(--tinta2);text-transform:uppercase;
  letter-spacing:.06em;display:block;margin-bottom:5px}
select{font:500 15px var(--f-txt);color:var(--tinta);background:var(--panel);
  border:1px solid var(--linea);border-radius:6px;padding:8px 10px;min-width:170px}
.gran{background:var(--panel);border:1px solid var(--linea);border-left:3px solid var(--pla);
  border-radius:8px;padding:20px 22px;margin:14px 0}
.gran .n{font:600 clamp(40px,9vw,64px)/1 var(--f-tit);letter-spacing:-.02em;display:block;
  overflow-wrap:anywhere}
.gran .q{color:var(--tinta2);font-size:15px;margin-top:8px}
.gran .q b{color:var(--tinta);font-weight:600}
.rejilla{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));margin:14px 0}
.panel{background:var(--panel);border:1px solid var(--linea);border-radius:8px;padding:18px}
/* La tabla scrollea DENTRO de su panel: en un telefono la pagina entera se
   corria de lado y se perdia el numero grande al buscar una columna. */
.tscroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
table{border-collapse:collapse;width:100%;font-size:14px;min-width:340px}
th{text-align:right;font:500 11px/1.2 var(--f-cod);text-transform:uppercase;letter-spacing:.06em;
  color:var(--tinta2);padding:0 10px 8px 0;border-bottom:1px solid var(--linea);white-space:nowrap}
th:first-child,td:first-child{text-align:left}
td{padding:6px 10px 6px 0;border-bottom:1px solid var(--linea);text-align:right;white-space:nowrap}
.cod{font:400 12px var(--f-cod);color:var(--tinta3)}
.nom{font-weight:600}
.malo{color:var(--grave)}
.par{color:var(--tinta3)}
.aviso{border:1px solid var(--alerta);border-left:3px solid var(--alerta);border-radius:8px;
  padding:14px 16px;margin:14px 0;font-size:14.5px;background:var(--panel)}
.aviso b{color:var(--alerta)}
.curso{font:500 11px var(--f-cod);color:var(--alerta);text-transform:uppercase;letter-spacing:.05em}
footer{margin-top:40px;padding-top:16px;border-top:1px solid var(--linea);color:var(--tinta3);font-size:13px}
[hidden]{display:none!important}
`;

/** Una tabla de dias. El dia en curso va marcado y NO disfrazado de cerrado. */
function tablaDeDias(dias) {
  const H = ['<div class="tscroll"><table><thead><tr><th>dia</th><th>apertura</th><th>entradas</th>' +
             '<th>salidas</th><th>cierre</th></tr></thead><tbody>'];
  for (const d of (dias || [])) {
    const neg = Number(d.cierre) < 0;
    H.push('<tr><td>' + esc(d.dia) + (d.firme === false ? ' <span class="curso">en curso</span>' : '') +
           '</td><td class="par">' + mil(d.apertura) + '</td><td>' + mil(d.entradas) + '</td><td>' +
           mil(d.salidas) + '</td><td' + (neg ? ' class="malo"' : '') + '>' + mil(d.cierre) + '</td></tr>');
  }
  H.push('</tbody></table></div>');
  return H.join('');
}

/** El bloque de una planta y un mes. Se generan TODOS y el selector solo
 *  muestra uno: la pagina no hace fetch, asi que no hay nada que pedir. */
function bloqueDePlanta(series, planta, mes) {
  const r = resumenDePlanta(series, planta, mes);
  const desp = cierresDesparejos(r);
  const sp = serieDePlanta(series, planta, mes);
  const H = [];
  const id = 'b-' + planta + '-' + mes;
  H.push('<section class="bloque" id="' + esc(id) + '" data-planta="' + esc(planta) +
         '" data-mes="' + esc(mes) + '" hidden>');

  if (!r.dia) {
    H.push('<div class="aviso"><b>Sin cierre firme</b> para esta planta en ' + esc(mes) +
           '. Un cierre queda firme al dia siguiente: si el mes recien empezo, todavia no hay ninguno.</div>');
    H.push('</section>');
    return H.join('');
  }

  /*  UNA PLANTA SIN BODEGAS DEL INDICADOR NO MUESTRA UN CERO EN GRANDE.
   *
   *  Coquimbo es una sola bodega de transito y ninguna entra al indicador de
   *  planta. El numero grande salia "0", que es verdad y no significa nada: no
   *  es que Coquimbo este vacia, es que no aporta al indicador. Ahi el numero
   *  grande pasa a ser su stock, dicho como lo que es. */
  if (!r.dentro.length)
    H.push('<div class="gran"><span class="n">' + mil(r.resto) + '</span>' +
           '<div class="q">pallets al <b>cierre del ' + esc(r.dia) + '</b>. Esta planta no tiene ' +
           'bodegas dentro del indicador de planta, asi que su stock no suma al indicador: ' +
           'va aparte.</div></div>');
  else
    H.push('<div class="gran"><span class="n">' + mil(r.indicador) + '</span>' +
           '<div class="q">pallets en planta al <b>cierre del ' + esc(r.dia) + '</b>, sumando las ' +
           r.dentro.length + ' bodegas del indicador. Abajo, el detalle por etapa y lo que queda fuera del ' +
           'indicador: merma, pallet extrano y transito.</div></div>');

  if (!desp.parejos)
    H.push('<div class="aviso"><b>Cierres de distinto dia.</b> El numero grande es del ' + esc(desp.dia) +
           ', pero ' + desp.atras.length + ' bodega(s) no movieron desde entonces y su ultimo cierre es anterior: ' +
           desp.atras.map(x => esc(x.whs) + ' (' + esc(x.dia) + ')').join(', ') +
           '. No se rellena con ceros: una bodega que no movio sigue con el stock que tenia.</div>');

  /*  UNA BODEGA QUE NO MOVIO NO DESAPARECE, pero tampoco se suma.
   *
   *  Merma y extranos son justo las que no mueven todos los meses, y son las
   *  dos que la gente de planta mira abajo del numero grande. Si no movieron,
   *  de ese mes NO tienen cierre: lo que se puede mostrar es su stock de HOY,
   *  y hay que decir que es de hoy. Meterlo en el total seria sumar dos fechas
   *  distintas y el numero grande dejaria de ser el cierre de un dia.
   *
   *  Pero no son lo mismo segun donde caigan: una del INDICADOR que no movio
   *  si cambia el numero grande, y eso es un aviso. Una de afuera no, y esa va
   *  al detalle. */
  const quietasDentro = r.sinCierre.filter(x => x.indicador);
  const quietasFuera = r.sinCierre.filter(x => !x.indicador);

  if (quietasDentro.length)
    H.push('<div class="aviso"><b>' + quietasDentro.length + ' bodega(s) del indicador sin movimiento en ' +
           esc(mes) + '</b>, asi que de ese mes no tienen cierre y su stock NO esta sumado en el numero de ' +
           'arriba: ' + quietasDentro.map(x => esc(x.whs) + ' ' + esc(x.nombre) + ' (hoy ' + mil(x.nivel) +
           ')').join(', ') + '.</div>');

  H.push('<div class="rejilla">');
  H.push('<div class="panel"><h3>Como se disponibiliza el pallet</h3>' +
         // EL CIERRE VA PEGADO AL NOMBRE, no al final. En un telefono la tabla
         // se corta por la derecha y la columna que quedaba fuera de pantalla
         // era justo la unica que la gente mira.
         '<div class="tscroll"><table><thead><tr><th>etapa</th><th>cierre ' + esc(r.dia) +
         '</th><th>entro</th><th>salio</th></tr></thead><tbody>');
  for (const f of porRecorrido(r.dentro))
    H.push('<tr><td><span class="nom">' + esc(f.nombre) + '</span><br><span class="cod">' + esc(f.whs) +
           (f.dia !== r.dia ? ' · cierre del ' + esc(f.dia) : '') + '</span></td><td' +
           (f.cierre < 0 ? ' class="malo"' : '') + '><b>' + mil(f.cierre) + '</b></td><td class="par">' +
           mil(f.entradas) + '</td><td class="par">' + mil(f.salidas) + '</td></tr>');
  H.push('</tbody></table></div></div>');

  H.push('<div class="panel"><h3>Fuera del indicador · merma, extranos, transito</h3>');
  if (!r.fuera.length && !quietasFuera.length)
    H.push('<p class="sub">Ninguna bodega fuera del indicador en esta planta.</p>');
  else {
    H.push('<div class="tscroll"><table><thead><tr><th>bodega</th><th>stock</th></tr></thead><tbody>');
    for (const f of porRecorrido(r.fuera))
      H.push('<tr><td><span class="nom">' + esc(f.nombre) + '</span><br><span class="cod">' + esc(f.whs) +
             ' · cierre del ' + esc(f.dia) + '</span></td><td>' + mil(f.cierre) + '</td></tr>');
    // Las que no movieron van con su stock de HOY y lo dicen: no hay cierre de
    // ese mes que mostrar, y callarlo seria hacer pasar una fecha por otra.
    for (const f of porRecorrido(quietasFuera))
      H.push('<tr><td><span class="nom">' + esc(f.nombre) + '</span><br><span class="cod">' + esc(f.whs) +
             ' · no movio en ' + esc(mes) + ' · stock de hoy</span></td><td class="par">' +
             mil(f.nivel) + '</td></tr>');
    H.push('</tbody></table></div>');
    if (quietasFuera.length)
      H.push('<p class="sub">Las filas en gris son el stock de <b>hoy</b>, no un cierre del mes: esas ' +
             'bodegas no tuvieron movimiento, asi que de ' + esc(mes) + ' no hay cierre que mostrar. Por ' +
             'eso no estan sumadas arriba.</p>');
  }
  H.push('</div></div>');

  H.push('<div class="panel"><h3>El mes dia por dia · ' + esc(mes) + '</h3>' +
         '<p class="sub">El cierre de cada dia es al termino del dia, y la apertura del dia siguiente ' +
         'es ese mismo numero: se ven las dos columnas para que la igualdad no haya que creerla.</p>' +
         tablaDeDias(sp) + '</div>');

  for (const s of (series || [])) {
    if (!s || !s.whs || plantaDe(s.whs).codigo !== planta) continue;
    const ds = diasDelMes(s, mes);
    if (!ds.length) continue;
    H.push('<div class="panel" style="margin-top:14px"><h3>' + esc(s.whs) + ' · ' + esc(s.nombre) +
           (s.indicador ? '' : ' · fuera del indicador') + '</h3>' + tablaDeDias(ds) + '</div>');
  }

  H.push('</section>');
  return H.join('');
}

const JS = `
(function(){
  var sp=document.getElementById('sel-planta'), sm=document.getElementById('sel-mes');
  var bl=[].slice.call(document.querySelectorAll('.bloque'));
  function pinta(){
    var p=sp.value, m=sm.value, visto=false;
    for(var i=0;i<bl.length;i++){
      var v=bl[i].dataset.planta===p && bl[i].dataset.mes===m;
      bl[i].hidden=!v; if(v) visto=true;
    }
    // Un par planta+mes sin bloque no puede dejar la pagina en blanco: se
    // muestra el aviso en vez de nada.
    var vacio=document.getElementById('nada'); if(vacio) vacio.hidden=visto;
  }
  sp.addEventListener('change',pinta); sm.addEventListener('change',pinta); pinta();
})();
`;

function armar(datos) {
  const d = datos || {};
  const series = d.bodegas || [];
  const plantas = plantasDe(series);
  const meses = mesesDe(series);
  const H = [];
  H.push('<!doctype html><html lang="es"><head><meta charset="utf-8">');
  H.push('<meta name="viewport" content="width=device-width,initial-scale=1">');
  H.push('<title>Stock de planta</title>');
  H.push('<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" ' +
         'href="https://fonts.gstatic.com" crossorigin>');
  H.push('<link href="https://fonts.googleapis.com/css2?family=Archivo:wght@600&family=IBM+Plex+Mono:wght@400;500' +
         '&family=Source+Sans+3:wght@400;600&display=swap" rel="stylesheet">');
  H.push('<style>' + CSS + '</style></head><body><div class="wrap">');
  H.push('<header class="cabe"><div><h1>Stock de planta</h1><div class="sub">Como se disponibiliza el ' +
         'pallet rojo, bodega por bodega y dia por dia. El cierre de cada dia es al <b>termino del dia</b>; ' +
         'un cierre queda firme recien al dia siguiente.</div></div></header>');

  if (!plantas.length || !meses.length) {
    H.push('<div class="aviso"><b>Sin datos.</b> El json no trae bodegas de planta con movimiento. ' +
           'Corre antes: <code>node scripts/saldo-planta.js --meses=YYYY-MM --json=data/planta.json</code></div>');
    H.push('</div></body></html>');
    return H.join('');
  }

  H.push('<div class="mandos"><div><label for="sel-planta">Planta</label><select id="sel-planta">' +
         plantas.map(p => '<option value="' + esc(p.codigo) + '">' + esc(p.nombre) + ' · ' +
                     p.bodegas + ' bodegas</option>').join('') + '</select></div>');
  H.push('<div><label for="sel-mes">Mes</label><select id="sel-mes">' +
         meses.map(m => '<option value="' + esc(m) + '">' + esc(m) + '</option>').join('') +
         '</select></div></div>');

  for (const p of plantas) for (const m of meses) H.push(bloqueDePlanta(series, p.codigo, m));

  H.push('<section id="nada" hidden><div class="aviso"><b>Esa planta no movio ese mes.</b> ' +
         'Elige otro mes o otra planta.</div></section>');

  H.push('<footer>Ancla ' + esc(d.ancla || 'sin fecha') + '   ·   armado ' + esc(d.generado || '') +
         '   ·   meses ' + esc((d.meses || []).join(', ')) +
         '<br>Los niveles se calculan hacia atras desde el stock de hoy restando el movimiento posterior. ' +
         'Un nivel negativo viene de la fecha del documento en SAP, no del calculo.</footer>');
  H.push('<script>' + JS + '</script></div></body></html>');
  return H.join('');
}

module.exports = { plantaDe, plantasDe, mesesDe, diasDelMes, cierreFirme, cierreYApertura,
                   resumenDePlanta, cierresDesparejos, nivelAlDia, serieDePlanta, ordenDeEtapa, porRecorrido,
                   tablaDeDias, bloqueDePlanta, armar, PLANTAS, ETAPAS, OPCIONES, BANDERAS };

// ── main ────────────────────────────────────────────────────────────────────
function main() {
  const malas = args.filter(x => String(x).startsWith('--') &&
    !OPCIONES.some(o => String(x).startsWith('--' + o + '=')));
  if (malas.length) { console.error('Opcion no reconocida: ' + malas.join('  ')); process.exit(1); }
  const fs = require('fs');
  const rd = opcion('datos', 'data/planta.json');
  const rs = opcion('salida', 'stock-planta.html');
  let d;
  try { d = JSON.parse(fs.readFileSync(rd, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) {
    console.error('No se pudo leer ' + rd + ': ' + e.message);
    console.error('Corre antes: node scripts/saldo-planta.js --meses=YYYY-MM --json=' + rd);
    process.exit(1);
  }
  const html = armar(d);
  fs.writeFileSync(rs, html, 'utf8');
  const pl = plantasDe(d.bodegas || []), me = mesesDe(d.bodegas || []);
  console.log('escrito: ' + rs + '   ·  ' + Buffer.byteLength(html, 'utf8').toLocaleString('es-CL') + ' bytes');
  console.log('  plantas: ' + (pl.map(x => x.nombre + ' (' + x.bodegas + ')').join(', ') || 'ninguna'));
  console.log('  meses: ' + (me.join(', ') || 'ninguno'));
  console.log('  bloques: ' + pl.length * me.length);
}

if (require.main === module) main();
