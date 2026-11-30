const { execSync } = require('child_process');
const fs = require('fs');
const R = __dirname + '/index-nuevo.html';
const O = fs.readFileSync(R, 'utf8');
const TODAS = [
  ['la hora se reinterpreta como UTC (el defecto de 3 horas)',
   "if (String(t.timeZone || '').toUpperCase() !== 'UTC') return s.slice(11, 16);", ""],
  ['abre ventana sola cuando el silencio falla',
   "catch (e) { pintarConectar(false); return; }", "catch (e) { tok = await APP.acquireTokenPopup({ scopes:['Calendars.Read'] }); }"],
  ['no ofrece conectar: se queda mudo',
   "catch (e) { pintarConectar(false); return; }", "catch (e) { $('cal').innerHTML = ''; return; }"],
  ['insiste con la ventana tras un rechazo',
   "      pintarConectar(false);\n    }\n  });", "      pintarConectar(false); $('conectarCal').click();\n    }\n  });"],
  ['token en sessionStorage (se pierde al cerrar la pestaña)',
   "cacheLocation:'localStorage'", "cacheLocation:'sessionStorage'"],
  ['sin loginHint', "Object.assign({ loginHint: YO.correo }, pide)", "pide"],
  ['llave de tema distinta a la del panel', "var LLAVE = 'ops_theme';", "var LLAVE = 'index_theme';"],
  ['no filtra las fuentes por área', "var fs = d.fuentes.filter(function (f) { return miras[f.id]; });", "var fs = d.fuentes;"],
  ['la franja se dibuja aunque el endpoint falle', "caja.innerHTML = '';\n  }\n}", "caja.innerHTML = '<span class=\"leyenda\">todo al día</span>';\n  }\n}"],
  ['el popup de OS vuelve a 520px', "var OS_ANCHO = 900", "var OS_ANCHO = 520"],
  /* RETIRADA — mutación equivalente, no prueba floja.
     ['no escapa el html del buscador', "if (i < 0 || !t) return esc(txt);", "if (i < 0 || !t) return txt;"]
     Esa rama de resaltar() solo se alcanza cuando el término NO aparece en el
     título del resultado, y los títulos se arman con constantes nuestras más,
     a lo más, dígitos ya filtrados por /^\d{6,8}$/. No existe entrada que
     lleve html del usuario hasta ahí, así que ninguna prueba honesta la mata.
     El esc() se queda igual: es defensa en profundidad para el día en que a
     alguien se le ocurra poner texto libre en un título. */
  ['el calendario corre sin sesión', "if (!YO.correo) return;", ""],
  ['muestra el día entero y no lo que queda', "return finEnMs(e) >= ahora;", "return true;"],
  ['sin tope de eventos', "eventos.slice(0, CAL.tope)", "eventos.slice(0, 99)"],
  ['un dígito cambiado en el id del inquilino',
   "inquilino:'1bdfd00d-fe9e-40e9-8cbe-3c0978861728'", "inquilino:'1bdfd0dd-fe9e-40e9-8cbe-3c0978861728'"],
  ['el error de configuración se disfraza de falta de permiso',
   "return 'config';", "return 'permiso';"],
  ['ofrece el botón aunque esté mal configurado',
   "(motivo === 'config' ? '' :", "(false ? '' :"],
  ['el chat no manda el contexto compartido', "system: system,", "system: '',"],
  ['guarda el hilo en su propia llave, no en la de redtec-os',
   "var CKEY = 'redtecos_convs';", "var CKEY = 'index_convs';"],
  ['deja colgada la pregunta cuando el asistente falla',
   "osHist.pop(); osPersistir();", "osPersistir();"],
  ['no escapa la respuesta del asistente',
   "var lineas = esc(t).split", "var lineas = String(t).split"],
  ['la sugerencia vuelve a abrir ventana en vez de preguntar',
   "b.addEventListener('click', function () { osPreguntar(b.textContent); });",
   "b.addEventListener('click', function () { abrirOS(); });"],
  ['las fuentes se quedan escritas en el texto',
   "if (!m) return { texto: txt, fuentes: [] };", "return { texto: txt, fuentes: [] };"],
  ['las tablas vuelven a salir como pipes',
   "if (/^\\s*\\|.*\\|\\s*$/.test(l)) {", "if (false) {"],
  ['la fila de guiones se cuela como dato',
   "return !/^[\\s|:-]+$/.test(f.join(''));", "return true;"],
  ['el indicador vuelve a quedar fijo', "}, 1000);", "}, 100000);"],
  ['el reloj queda corriendo tras la respuesta',
   "if (pensando._timer) { clearInterval(pensando._timer); pensando._timer = null; }", ""]
];
const MUT = TODAS.slice(Number(process.argv[2]||0), Number(process.argv[3]||99));
let vivas = 0;
for (const [n, de, a] of MUT) {
  if (!O.includes(de)) { console.log('  ??     ' + n + ' — ancla perdida'); vivas++; continue; }
  fs.writeFileSync(R, O.replace(de, a));
  let murio = false;
  try { execSync('node ' + __dirname + '/probar-index.js', { stdio:'pipe' }); } catch (e) { murio = true; }
  console.log((murio ? '  muere  ' : '  VIVE   ') + n);
  if (!murio) vivas++;
}
fs.writeFileSync(R, O);
console.log('\n' + (MUT.length - vivas) + '/' + MUT.length + ' mutaciones muertas');
