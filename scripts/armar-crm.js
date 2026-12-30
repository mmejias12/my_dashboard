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
  '/* Quien soy, segun la sesion del portal.',
  '   El CRM identifica a la persona por su NOMBRE y lo guardaba a mano en el',
  '   navegador: cada uno tenia que elegirse en una lista cada vez. Aca se',
  '   resuelve por el correo de la sesion contra el equipo configurado.',
  '   SI NO CALZA NINGUNO NO SE INVENTA NADA: se devuelve vacio y la pantalla',
  '   muestra el selector de siempre. Alguien que entra con un correo que no',
  '   esta en el equipo no puede quedar actuando como otra persona. */',
  'window.CRM_IDENTIDAD = function (S) {',
  '  try {',
  '    var yo = window.CRM_DB && window.CRM_DB.yo && window.CRM_DB.yo();',
  '    var correo = String((yo && yo.nombre) || "").trim().toLowerCase();',
  '    if (!correo || correo.indexOf("@") < 0) return "";',
  '    var eq = (S && S.cfg && S.cfg.equipo) || [];',
  '    for (var i = 0; i < eq.length; i++) {',
  '      if (String(eq[i].email || "").trim().toLowerCase() === correo) return eq[i].nombre || "";',
  '    }',
  '  } catch (e) { /* la identidad nunca puede tumbar la pagina */ }',
  '  return "";',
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
    'function applyMe(force){if(!force&&meAplicado)return;' +
    'if(!ME&&window.CRM_IDENTIDAD){try{var _n=window.CRM_IDENTIDAD(S);' +
    'if(_n){ME=_n;try{localStorage.setItem("crm-me",ME)}catch(_){}}}catch(_){}}' +
    'const p=yo();if(!p)return;',
    'enganchar la identidad de la sesion');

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
