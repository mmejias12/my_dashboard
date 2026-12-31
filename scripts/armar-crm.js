#!/usr/bin/env node
'use strict';
// ───────────────────────────────────────────────────────────────────────────────
//  scripts/armar-crm.js  ·  M3LINK
//
//  Convierte el CRM que exporta el area comercial en el modulo del m3link.
//
//  POR QUE UN SCRIPT Y NO UNA EDICION A MANO. El area sigue trabajando su CRM
//  afuera y va a mandar versiones nuevas. Una conversion hecha a mano hay que
//  rehacerla entera cada vez, y la segunda vez nadie se acuerda de los seis
//  cambios que habia que aplicar. Aca estan declarados, se aplican en un
//  comando y la version nueva entra sin reabrir la discusion.
//
//  CADA TRANSFORMACION FALLA SI NO CALZA. Es la regla central de este archivo:
//  si el HTML de entrada cambio y alguna sustitucion ya no encuentra su texto,
//  el script MUERE diciendo cual. La alternativa —seguir de largo— produce una
//  pagina que abre, se ve igual y no guarda nada, o que guarda en el navegador
//  de cada uno como antes. Un modulo a medias que parece sano es peor que un
//  error.
//
//  QUE HACE, en seis pasos:
//    1. saca las tres librerias embebidas a archivos aparte     (1,0 MB)
//    2. apunta la carga bajo demanda a esos archivos locales     (no a un CDN)
//    3. saca Google Fonts                                        (regla del repo)
//    4. reemplaza la capa de localStorage por data/crm-db.js     (cartera compartida)
//    5. engancha la identidad con la sesion del portal
//    6. ajusta el titulo
//
//  Uso:
//    node scripts/armar-crm.js --fuente=<CRM exportado>.html \
//      [--salida=crm.html] [--vendor=vendor]
// ───────────────────────────────────────────────────────────────────────────────

const fs = require('fs');
const path = require('path');

const OPCIONES = ['fuente', 'salida', 'vendor'];

function leerOpcion(args, nombre, porOmision) {
  const pre = '--' + nombre + '=';
  for (const a of args) if (a.startsWith(pre)) return a.slice(pre.length);
  return porOmision;
}

/* Las tres librerias, reconocidas por su propia cabecera de licencia y no por
   su posicion: el exportador puede reordenarlas y el orden no significa nada. */
const LIBRERIAS = [
  { archivo: 'xlsx.js', marca: 'SheetJS', cdn: /https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/xlsx\/[^"']+/g },
  { archivo: 'jspdf.js', marca: 'jsPDF - PDF Document', cdn: /https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/jspdf\/[^"']+/g },
  { archivo: 'jspdf-autotable.js', marca: 'jsPDF AutoTable', cdn: /https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/jspdf-autotable\/[^"']+/g }
];

function bloquesScript(html) {
  const out = [];
  const re = /<script[^>]*>[\s\S]*?<\/script>/g;
  let m;
  while ((m = re.exec(html)) !== null) out.push({ ini: m.index, fin: m.index + m[0].length, texto: m[0] });
  return out;
}

function cuerpoDe(bloque) {
  return bloque.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
}

/* Sustitucion que exige calzar exactamente una vez. Es el corazon de la regla
   de fallar fuerte: dos coincidencias significan que el texto dejo de ser
   unico y la sustitucion podria estar tocando el lugar equivocado. */
function cambiar(html, viejo, nuevo, que) {
  const n = html.split(viejo).length - 1;
  if (n !== 1) {
    throw new Error('no se pudo aplicar "' + que + '": el texto buscado aparece ' + n +
                    ' veces y tiene que aparecer exactamente 1.\n  Buscado: ' + viejo.slice(0, 120));
  }
  return html.replace(viejo, nuevo);
}

/* El script que resuelve quien es la persona usando la sesion del portal.
   Va inyectado y no en un archivo aparte porque es la unica pieza que depende
   de como el CRM nombra a su equipo, o sea de la entrada, no del m3link. */
const IDENTIDAD = [
  '<script>',
  '/* QUIEN SOY, SEGUN LA SESION DEL PORTAL.',
  '   El CRM identifica a la persona por su NOMBRE y lo guardaba a mano en el',
  '   navegador: cada uno tenia que elegirse en una lista cada vez. Aca se',
  '   resuelve por el correo de la sesion contra el equipo configurado.',
  '   SI NO CALZA NINGUNO NO SE INVENTA NADA: se devuelve vacio y la pantalla',
  '   muestra el selector de siempre. Alguien que entra con un correo que no',
  '   esta en el equipo no puede quedar actuando como otra persona.',
  '',
  '   Y PASE LO QUE PASE, LA SESION SE MUESTRA. Antes, si el correo no estaba',
  '   en el equipo -el caso de informatica, que entra como administrador y no',
  '   lleva cartera-, la pantalla no decia nada y uno no sabia con que cuenta',
  '   estaba adentro. Ahora el correo se pinta siempre en la barra lateral, y',
  '   el calce con el equipo solo decide el selector. */',
  'window.CRM_SESION = function () {',
  '  try {',
  '    var yo = window.CRM_DB && window.CRM_DB.yo && window.CRM_DB.yo();',
  '    return String((yo && yo.nombre) || "").trim();',
  '  } catch (e) { return ""; }',
  '};',
  '',
  'window.CRM_IDENTIDAD = function (S) {',
  '  try {',
  '    var correo = window.CRM_SESION().toLowerCase();',
  '    if (!correo || correo.indexOf("@") < 0) return "";',
  '    var eq = (S && S.cfg && S.cfg.equipo) || [];',
  '    for (var i = 0; i < eq.length; i++) {',
  '      if (String(eq[i].email || "").trim().toLowerCase() === correo) return eq[i].nombre || "";',
  '    }',
  '  } catch (e) { /* la identidad nunca puede tumbar la pagina */ }',
  '  return "";',
  '};',
  '',
  '/* Pinta la sesion bajo el logo. Se llama desde applyMe, que corre al',
  '   arrancar y con cada cambio de configuracion, porque el correo llega con',
  '   la primera respuesta del store y no con el HTML. */',
  'window.CRM_PINTAR_SESION = function (S) {',
  '  var caja = document.getElementById("sesionCaja");',
  '  if (!caja) return;',
  '  var correo = window.CRM_SESION();',
  '  if (!correo) { caja.style.display = "none"; return; }',
  '  var nombre = "";',
  '  try { nombre = window.CRM_IDENTIDAD(S); } catch (e) {}',
  '  caja.style.display = "";',
  '  /* Si el correo calza con alguien del equipo se muestran las dos lineas.',
  '     Si no calza se muestra solo el correo: repetir «mmejias» arriba de',
  '     «mmejias@redtecsa.com» no agrega nada. */',
  '  caja.innerHTML = \'<span class="sesion-rot">Conectado como</span>\' +',
  '    (nombre ? \'<span class="sesion-nom"></span><span class="sesion-mail"></span>\'',
  '            : \'<span class="sesion-nom"></span>\');',
  '  if (nombre) {',
  '    caja.querySelector(".sesion-nom").textContent = nombre;',
  '    caja.querySelector(".sesion-mail").textContent = correo;',
  '  } else {',
  '    caja.querySelector(".sesion-nom").textContent = correo;',
  '  }',
  '};',
  '</script>'
].join('\n');

/* Recorta el objeto { ... } que empieza en o despues de `desde`, contando
   llaves. Devuelve null si no cierra: vale mas no escribir nada que escribir
   una semilla cortada por la mitad. */
function objetoBalanceado(texto, desde) {
  const ini = texto.indexOf('{', desde);
  if (ini < 0) return null;
  let d = 0;
  for (let i = ini; i < texto.length; i++) {
    if (texto[i] === '{') d++;
    else if (texto[i] === '}') { d--; if (!d) return texto.slice(ini, i + 1); }
  }
  return null;
}

function armar(fuente, salida, dirVendor) {
  let html = fs.readFileSync(fuente, 'utf8');
  const original = html.length;
  const bloques = bloquesScript(html);
  const informe = { vendor: [], bytes: {} };

  // ── 1 · las librerias salen a archivos aparte ────────────────────────────
  fs.mkdirSync(dirVendor, { recursive: true });
  for (const lib of LIBRERIAS) {
    const b = bloques.find(x => x.texto.slice(0, 400).indexOf(lib.marca) >= 0);
    if (!b) throw new Error('no se encontro la libreria "' + lib.marca + '" en el HTML de entrada.');
    const cuerpo = cuerpoDe(b.texto);
    fs.writeFileSync(path.join(dirVendor, lib.archivo), cuerpo, 'utf8');
    html = cambiar(html, b.texto, '', 'sacar ' + lib.archivo);
    informe.vendor.push({ archivo: lib.archivo, bytes: Buffer.byteLength(cuerpo) });
  }

  // ── 2 · la carga bajo demanda apunta a los archivos locales ──────────────
  /* El CRM ya cargaba estas librerias desde un CDN cuando hacian falta; las
     embebidas eran solo el respaldo sin conexion. Aca se conserva ese
     mecanismo y se cambia el destino: el panel no puede depender de cdnjs. */
  const base = '/vendor/';
  let cambiosCdn = 0;
  for (const lib of LIBRERIAS) {
    html = html.replace(lib.cdn, () => { cambiosCdn++; return base + lib.archivo; });
  }
  if (!cambiosCdn) throw new Error('no se encontro ninguna URL de cdnjs que apuntar a /vendor/.');
  if (/cdnjs\.cloudflare\.com/.test(html)) {
    throw new Error('quedaron referencias a cdnjs sin convertir.');
  }
  informe.cdn = cambiosCdn;

  // ── 3 · fuera Google Fonts ───────────────────────────────────────────────
  const antesFonts = html.length;
  html = html.replace(/[ \t]*<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>\s*\n?/g, '');
  if (/fonts\.(googleapis|gstatic)\.com/.test(html)) {
    throw new Error('quedaron referencias a Google Fonts.');
  }
  informe.fonts = antesFonts - html.length;

  // ── 4 · la cartera compartida en vez de localStorage ─────────────────────
  /* El bloque se reconoce por el comentario con que el area lo encabeza. Son
     DOS textos porque el area cambio la redaccion entre versiones; se aceptan
     los dos y se falla si no aparece ninguno. No se reconoce por el codigo de
     adentro a proposito: ese cambia mas seguido que el rotulo. */
  const MARCAS_LOCAL = ['modo local', 'Capa de datos local'];
  const local = bloques.find(x => MARCAS_LOCAL.some(m => x.texto.slice(0, 300).indexOf(m) >= 0));
  if (!local) {
    throw new Error('no se encontro la capa de localStorage (' +
      MARCAS_LOCAL.map(m => '"' + m + '"').join(' ni ') + ') en el HTML de entrada.');
  }

  /* LA SEMILLA. Antes venia en su propio bloque y bastaba con exponerla donde
     estaba. Desde la version de dic-2026 vive DENTRO de la capa local, que es
     justo el bloque que se reemplaza: si no se extrae antes, se va con el y el
     modulo pierde la capacidad de sembrar un ambiente limpio. Se saca el
     objeto balanceado y se vuelve a emitir al lado de crm-db.js. */
  let semilla = null;
  const enBloque = /(?:^|[,;{\s])SEED\s*=/.exec(local.texto);
  if (enBloque) {
    semilla = objetoBalanceado(local.texto, enBloque.index + enBloque[0].length - 1);
    if (!semilla) throw new Error('se encontro SEED dentro de la capa local pero no se pudo recortar su objeto.');
    try { JSON.parse(semilla); }
    catch (e) { throw new Error('la semilla recortada no es JSON valido: ' + e.message); }
  }

  const reemplazo = (semilla
      ? '<script>window.CRM_SEMILLA=' + semilla + ';</script>\n'
      : '') +
    '<script src="/data/crm-db.js"></script>\n' + IDENTIDAD;
  html = cambiar(html, local.texto, reemplazo, 'reemplazar la capa de localStorage');

  if (!semilla) {
    /* Version vieja: la semilla estaba en un bloque aparte y sigue en el HTML. */
    const seed = bloques.find(x => x.texto.slice(0, 160).indexOf('const SEED=') >= 0);
    if (!seed) throw new Error('no se encontro el bloque de datos iniciales (SEED).');
    html = cambiar(html, 'const SEED=', 'const SEED=window.CRM_SEMILLA=', 'exponer la semilla');
  }
  informe.semilla = semilla ? Buffer.byteLength(semilla) : 0;

  // ── 5 · la identidad sale de la sesion ───────────────────────────────────
  html = cambiar(html,
    'function applyMe(force){if(!force&&meAplicado)return;const p=yo();if(!p)return;',
    'function applyMe(force){try{window.CRM_PINTAR_SESION(S)}catch(_){}' +
    'if(!force&&meAplicado)return;' +
    'if(!ME&&window.CRM_IDENTIDAD){try{var _n=window.CRM_IDENTIDAD(S);' +
    'if(_n){ME=_n;try{localStorage.setItem("crm-me",ME)}catch(_){}}}catch(_){}}' +
    'const p=yo();if(!p)return;',
    'enganchar la identidad de la sesion');

  // ── 5b · la caja de sesion en la barra lateral ───────────────────────────
  /* El hueco donde CRM_PINTAR_SESION escribe. Va bajo el logo. */
  html = cambiar(html,
    '<div class="logo"><img id="logoImg" alt="Redtec"></div>',
    '<div class="logo"><img id="logoImg" alt="Redtec"></div>\n' +
    '  <div id="sesionCaja" class="sesion" style="display:none"></div>',
    'abrir el hueco de la sesion');

  // ── 5c · el logo del m3link ──────────────────────────────────────────────
  /* El export del area trae el logotipo con la palabra Redtec, apaisado. En el
     m3link todas las paginas llevan la R sola. El archivo vive aparte y no
     embebido aca: son 13 KB de base64 que nadie quiere leer en un script. */
  const RUTA_LOGO = path.join(__dirname, '..', 'data', 'logo-redtec-r.txt');
  if (!fs.existsSync(RUTA_LOGO)) throw new Error('falta ' + RUTA_LOGO + ', que trae la R del m3link.');
  const LOGO_R = fs.readFileSync(RUTA_LOGO, 'utf8').trim();
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(LOGO_R)) {
    throw new Error('el logo de ' + RUTA_LOGO + ' no es un data: png valido.');
  }
  const logoViejo = html.match(/const LOGO="data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+";/g) || [];
  if (logoViejo.length !== 1) {
    throw new Error('se esperaba exactamente un `const LOGO=` y hay ' + logoViejo.length + '.');
  }
  html = cambiar(html, logoViejo[0], 'const LOGO="' + LOGO_R + '";', 'poner la R del m3link');
  /* La R es cuadrada; el logotipo con texto era apaisado. Sin esto sale estirada. */
  html = cambiar(html,
    '.logo img{width:120px;display:block}',
    '.logo img{width:54px;height:54px;object-fit:contain;display:block}\n' +
    '.sesion{margin:-12px 4px 16px;padding:8px 10px;border-radius:9px;background:rgba(255,255,255,.05);' +
    'display:grid;gap:1px;line-height:1.3}\n' +
    '.sesion-rot{font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;opacity:.55}\n' +
    '.sesion-nom{font-size:12.5px;font-weight:600}\n' +
    '.sesion-mail{font-size:10.5px;opacity:.6;overflow:hidden;text-overflow:ellipsis}',
    'ajustar el alto del logo y vestir la caja de sesion');
  /* SIN CAJA BLANCA. La R del m3link es un png con canal alfa -el 57% de sus
     pixeles es transparente y las cuatro esquinas estan en cero-, asi que no
     necesita fondo: se apoya directo sobre el color de la pagina y sigue al
     tema que tenga. El recuadro blanco venia del logotipo con texto, que era
     una foto opaca. */
  html = cambiar(html,
    '.logo{background:#fff;border-radius:10px;padding:7px 10px;margin:2px 4px 18px;width:fit-content;' +
    'box-shadow:0 0 0 1px rgba(255,255,255,.06),0 6px 18px rgba(0,0,0,.35)}',
    '.logo{background:transparent;border-radius:0;padding:0;margin:6px 4px 16px;width:fit-content;box-shadow:none}',
    'sacarle la caja blanca al logo');

  // ── 5d · la sesion manda, y «Soy» deja de ser un menu de privilegios ─────
  /* TODO EL PERMISO DENTRO DEL CRM CUELGA DE `ME`: `yo()` es `persona(ME)`, y
     de ahi salen `p.admin` y `p.rol === "Lider de unidad"`. Mientras «Soy» sea
     una lista abierta, cualquiera que entre puede elegir al lider del area y
     quedar con sus permisos. No es un detalle de presentacion.

     Dos arreglos. Primero, la sesion del portal le gana a lo que haya quedado
     guardado en el navegador: antes la identidad solo se consultaba `if(!ME)`,
     asi que un `crm-me` viejo en localStorage la dejaba sin efecto para
     siempre. Segundo, si la sesion te reconoce, el selector se reemplaza por
     tu nombre fijo. */
  html = cambiar(html,
    'function applyMe(force){try{window.CRM_PINTAR_SESION(S)}catch(_){}' +
    'if(!force&&meAplicado)return;' +
    'if(!ME&&window.CRM_IDENTIDAD){try{var _n=window.CRM_IDENTIDAD(S);' +
    'if(_n){ME=_n;try{localStorage.setItem("crm-me",ME)}catch(_){}}}catch(_){}}' +
    'const p=yo();if(!p)return;',
    'function applyMe(force){try{window.CRM_PINTAR_SESION(S)}catch(_){}' +
    'var _n="";try{_n=(window.CRM_IDENTIDAD&&window.CRM_IDENTIDAD(S))||""}catch(_){}' +
    'if(_n&&ME!==_n){ME=_n;try{localStorage.setItem("crm-me",ME)}catch(_){}meAplicado=false;}' +
    'if(!force&&meAplicado)return;' +
    'const p=yo();if(!p)return;',
    'que la sesion le gane al navegador');

  const SELECTOR_VIEJO =
    'Soy<select id="meSel"><option value="">—</option>' +
    '${(S.cfg.responsables||[]).map(r=>`<option ${r===ME?"selected":""}>${esc(r)}</option>`).join("")}' +
    '</select>';
  /* Y SI LA SESION TE IDENTIFICA, «Soy» NO SE MUESTRA. El nombre ya esta en la
     barra lateral, bajo el logo; repetirlo arriba a la derecha, ademas en un
     campo que parece editable y no lo es, solo invita a intentar cambiarlo.
     Quien no calce con el equipo conserva la lista, que es su unica forma de
     identificarse. */
  const SELECTOR_NUEVO =
    '${(()=>{var _f="";try{_f=(window.CRM_IDENTIDAD&&window.CRM_IDENTIDAD(S))||""}catch(_){}' +
    'if(_f)return "";' +
    'return `Soy<select id="meSel"><option value="">—</option>' +
    '${(S.cfg.responsables||[]).map(r=>`<option ${r===ME?"selected":""}>${esc(r)}</option>`).join("")}' +
    '</select>`})()}';
  html = cambiar(html, SELECTOR_VIEJO, SELECTOR_NUEVO, 'ocultar «Soy» cuando la sesion identifica');

  /* El <label> queda vacio cuando no hay selector: sin esto deja un hueco de
     220px a la derecha de la cabecera. */
  html = cambiar(html,
    '<label class="small mute" style="display:grid;gap:4px;width:220px">${(()=>{var _f=""',
    '<label class="small mute soyBox" style="display:grid;gap:4px">${(()=>{var _f=""',
    'que el hueco de «Soy» se encoja solo');

  html = cambiar(html,
    '.sesion-mail{font-size:10.5px;opacity:.6;overflow:hidden;text-overflow:ellipsis}',
    '.sesion-mail{font-size:10.5px;opacity:.6;overflow:hidden;text-overflow:ellipsis}\n' +
    '.soyBox:empty{display:none}\n' +
    '.soyBox select{width:220px}',
    'vestir el nombre fijo de «Soy»');

  // ── 5e · un RUT no puede estar en dos fichas ────────────────────────────
  /* El formulario no tenia ningun control de duplicados: dos personas podian
     crear el mismo cliente y la cartera quedaba con dos fichas que despues
     nadie sabe cual es la buena.

     SE COMPARA NORMALIZADO. 76.123.456-K y 76123456k son el mismo RUT, y una
     comparacion literal los deja pasar, que es justo el caso que se quiere
     evitar. Se sacan puntos, guion y espacios, y la K va en mayuscula.

     UN RUT VACIO NO CUENTA. Hoy el RUT no es obligatorio y hay fichas sin el;
     si el vacio contara como valor, la segunda ficha sin RUT seria "duplicada"
     de la primera. */
  html = cambiar(html,
    'if(!val("cN")){toast("Falta la razón social.");return false}',
    'if(!val("cN")){toast("Falta la razón social.");return false}\n' +
    '   const rutNorm=r=>String(r||"").replace(/[^0-9kK]/g,"").toUpperCase();\n' +
    '   const _rn=rutNorm(val("cR"));\n' +
    '   if(_rn){const _ya=(S.cuentas||[]).find(x=>x.id!==c.id&&rutNorm(x.rut)===_rn);\n' +
    '    if(_ya){toast("Ese RUT ya está registrado en «"+_ya.nombre+"». Revisa esa ficha en vez de crear una nueva.");return false}}',
    'avisar cuando el RUT ya existe en otra ficha');

  // ── 6 · el titulo ────────────────────────────────────────────────────────
  /* El area tambien cambio el titulo entre versiones. Se acepta cualquiera de
     los dos y se exige que el resultado quede con el del m3link. */
  const TITULOS = ['<title>CRM Redtec · versión HTML</title>', '<title>CRM Redtec</title>'];
  const titulo = TITULOS.find(t => html.indexOf(t) >= 0);
  if (!titulo) {
    throw new Error('no se encontro el titulo del CRM (' + TITULOS.join(' ni ') + ').');
  }
  html = cambiar(html, titulo, '<title>CRM Comercial · M3LINK</title>', 'ajustar el titulo');

  fs.writeFileSync(salida, html, 'utf8');
  informe.bytes = { entrada: original, salida: html.length };
  return informe;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const desconocida = args.find(a => a.startsWith('--') && !OPCIONES.some(o => a.startsWith('--' + o + '=')));
  if (desconocida) { console.error('Opcion desconocida: ' + desconocida); process.exit(1); }

  const fuente = leerOpcion(args, 'fuente', null);
  if (!fuente) { console.error('Falta --fuente=<CRM exportado>.html'); process.exit(1); }
  const salida = leerOpcion(args, 'salida', 'crm.html');
  const dirVendor = leerOpcion(args, 'vendor', 'vendor');

  try {
    const r = armar(fuente, salida, dirVendor);
    const kb = n => (n / 1024).toFixed(0) + ' KB';
    console.log('');
    console.log('  ' + path.basename(salida) + '  ' + kb(r.bytes.salida) +
                '   (entrada ' + kb(r.bytes.entrada) + ')');
    r.vendor.forEach(v => console.log('  ' + dirVendor + '/' + v.archivo.padEnd(22) + kb(v.bytes)));
    console.log('  ' + r.cdn + ' referencia(s) de CDN apuntadas a /vendor/');
    console.log('');
  } catch (e) {
    console.error('\nERROR: ' + (e && e.message) + '\n');
    process.exit(1);
  }
}

module.exports = { armar, cambiar, bloquesScript, cuerpoDe, objetoBalanceado,
  LIBRERIAS, IDENTIDAD, leerOpcion };
