// ============================================================================
//  Segundo arreglo de stocks-unificado.html: el cero que se cuela donde el
//  dato es DESCONOCIDO.
//
//  POR QUE HAY UN SEGUNDO. El primero (revivir-stocks-unificado.js) cambio
//  num() por sal() para que los saldos conservaran el null. No bastó: medido
//  EN PRODUCCION, la Descomposicion seguia mostrando "Saldo inicial 0"
//  mientras el saldo final, a dos lineas de distancia, mostraba raya.
//
//  La causa son DOS conversiones silenciosas de JavaScript, distintas de la
//  primera y en el lugar donde el valor se IMPRIME, no donde se lee:
//    Math.abs(null)  ->  0      (igual que Number(null))
//    null >= 0       ->  true   (por eso el signo se pegaba a la raya)
//  La leccion: tapar la conversion en la lectura no alcanza; hay que taparla
//  en cada punto de salida.
//
//  uso:  node arreglar-nulos-stocks-unificado.js <entrada.html> <salida.html>
// ============================================================================
'use strict';
const fs = require('fs');

const CAMBIOS = [
  ['decRow no convierte el null en cero con Math.abs',
   "  var valTxt=(sign===1?'+':sign===-1?'\u2212':'')+nfmt(Math.abs(val));",
   "  /* Math.abs(null) es 0: sin esta guarda un saldo desconocido se imprime 0. */\n" +
   "  var valTxt=(val===null||val===undefined) ? '\u2014'\n" +
   "           : (sign===1?'+':sign===-1?'\u2212':'')+nfmt(Math.abs(val));"],

  ['el cubo no le pega el signo a la raya',
   "    var valTxt=(k.signed&&k.val>=0?'+':'')+nfmt(k.val);",
   "    /* null >= 0 da true en JS, y el signo quedaba pegado a la raya. */\n" +
   "    var valTxt=(k.val===null||k.val===undefined) ? '\u2014'\n" +
   "             : (k.signed&&k.val>=0?'+':'')+nfmt(k.val);"],

  ['el porcentaje de variacion no finge un 0,0%',
   "sub:(delta>=0?'+':'')+deltaPct.toFixed(1)+'%'",
   "sub:sinSaldos?'sin saldos':((delta>=0?'+':'')+deltaPct.toFixed(1)+'%')"],

  ['la celda DIF de cada fila',
   "    cells+='<td class=\"'+(r.diferencia>=0?'cell-in':'cell-out')+'\">'+(r.diferencia>=0?'+':'')+nfmt(r.diferencia)+'</td>';",
   "    cells+=(r.diferencia===null||r.diferencia===undefined)\n" +
   "      ? '<td class=\"cell-muted\">\u2014</td>'\n" +
   "      : '<td class=\"'+(r.diferencia>=0?'cell-in':'cell-out')+'\">'+(r.diferencia>=0?'+':'')+nfmt(r.diferencia)+'</td>';"],

  /*  EL TOTAL DE UNA COLUMNA CON HUECOS NO ES LA SUMA DE LO QUE HAY.
   *  `totDif += null` no suma nada y el total salia "+0", que se lee como
   *  "las diferencias dan cero" cuando en realidad no se saben. */
  ['el total de DIF sabe que hay huecos',
   "  var tot={}; flujos.forEach(function(f){tot[f.k]=0;}); var totDif=0, descuadres=0;",
   "  var tot={}; flujos.forEach(function(f){tot[f.k]=0;}); var totDif=0, descuadres=0, difDesconocida=false;"],
  ['y no los suma como si fueran cero',
   "    totDif+=r.diferencia;",
   "    if(r.diferencia===null||r.diferencia===undefined) difDesconocida=true; else totDif+=r.diferencia;"],
  ['la celda del total de DIF',
   "  tcells+='<td>'+(totDif>=0?'+':'')+nfmt(totDif)+'</td>",
   "  tcells+='<td>'+(difDesconocida?'\u2014':((totDif>=0?'+':'')+nfmt(totDif)))+'</td>"],

  /*  UN GRAFICO DE SALDOS SIN SALDOS no queda vacio: queda con un eje
   *  degenerado (1,1,1,0,0,0) que parece una falla del tablero.
   *  El aviso es REVERSIBLE —esconde el canvas, no lo saca del DOM— porque
   *  marcarSinGraficos() lo reemplaza, y entonces el grafico no volveria
   *  nunca, ni despues de poner el ancla. */
  ['el gráfico de evolución dice por qué está vacío, sin romperse para después',
   "  var ctx=cv.getContext('2d');\n  if(chartEvo) chartEvo.destroy();\n\n  var datasets=[], labels=[];",
   "  var hayAlgunSaldo=['clientes','retail'].some(function(u){\n" +
   "    return (datos[u]||[]).some(function(r){ return r.saldoFinal!==null && r.saldoFinal!==undefined; }); });\n" +
   "  if(!avisoSaldos(cv, hayAlgunSaldo)) return;\n" +
   "  var ctx=cv.getContext('2d');\n  if(chartEvo) chartEvo.destroy();\n\n  var datasets=[], labels=[];"],

  /*  MISMO DEFECTO, OTRA FUNCION. marcarSinGraficos() REEMPLAZA el canvas en
   *  el DOM. Si la libreria de graficos llega tarde UNA vez —y llega tarde
   *  justo despues de recargar la pagina, que es cuando el navegador vuelve
   *  a pedirla— el canvas desaparece y el grafico no vuelve nunca, aunque la
   *  libreria cargue dos segundos despues. Lo destapo la prueba de pagina al
   *  recargar entre rondas. Ahora esconde en vez de destruir. */
  ['el aviso de librería caída tampoco destruye el canvas',
   "function marcarSinGraficos(cv){\n" +
   "  if(!cv || cv.dataset.sinGraf) return;\n" +
   "  cv.dataset.sinGraf='1';\n" +
   "  var d=document.createElement('div');\n" +
   "  d.className='empty';\n" +
   "  d.innerHTML='<i class=\"ti ti-chart-bar-off\"></i>No se pudo cargar la librería de gráficos.<br>Los números de arriba y la tabla siguen siendo válidos.';\n" +
   "  cv.parentNode.replaceChild(d, cv);\n" +
   "}",
   "function marcarSinGraficos(cv){\n" +
   "  if(!cv) return;\n" +
   "  var id=cv.id+'-aviso-libreria';\n" +
   "  if(document.getElementById(id)) return;\n" +
   "  cv.style.display='none';\n" +
   "  var d=document.createElement('div');\n" +
   "  d.id=id; d.className='empty';\n" +
   "  d.innerHTML='<i class=\"ti ti-chart-bar-off\"></i>No se pudo cargar la librería de gráficos.<br>Los números de arriba y la tabla siguen siendo válidos.';\n" +
   "  cv.parentNode.insertBefore(d, cv);\n" +
   "}"],

  ['y renderEvo quita ese aviso cuando la librería sí llegó',
   "  if(typeof Chart==='undefined'){ marcarSinGraficos(cv); return; }   // CDN caído: no tumbamos la página",
   "  if(typeof Chart==='undefined'){ marcarSinGraficos(cv); return; }   // CDN caído: no tumbamos la página\n" +
   "  /* La librería llegó (quizá tarde): se saca el aviso y vuelve el canvas. */\n" +
   "  var avLib=cv&&document.getElementById(cv.id+'-aviso-libreria');\n" +
   "  if(avLib){ avLib.remove(); cv.style.display=''; }"],

  ['y existe la función que pone y quita ese aviso',
   "function marcarSinGraficos(cv){",
   "/*  Pone o quita el aviso de \"sin saldos\" sobre un canvas SIN sacarlo del\n" +
   " *  DOM, para que el gráfico vuelva solo cuando los saldos aparezcan.\n" +
   " *  Devuelve true si se puede dibujar. */\n" +
   "function avisoSaldos(cv, hay){\n" +
   "  if(!cv) return false;\n" +
   "  var id=cv.id+'-aviso-saldos';\n" +
   "  var v=document.getElementById(id);\n" +
   "  if(hay){ if(v) v.remove(); cv.style.display=''; return true; }\n" +
   "  cv.style.display='none';\n" +
   "  if(!v){\n" +
   "    v=document.createElement('div'); v.id=id; v.className='empty';\n" +
   "    v.innerHTML='<i class=\"ti ti-flag-off\"></i>Sin saldos para graficar: falta el ancla ' +\n" +
   "      '(cuadre/ancla.json) o el blob de algún mes entre el período y el ancla.' +\n" +
   "      '<br>Los flujos y la tabla de abajo sí son válidos.';\n" +
   "    cv.parentNode.insertBefore(v, cv);\n" +
   "  }\n" +
   "  return false;\n" +
   "}\n\n" +
   "function marcarSinGraficos(cv){"]
];

const [ent, sal] = process.argv.slice(2);
if (!ent || !sal) { console.error('uso: node arreglar-nulos-stocks-unificado.js <entrada> <salida>'); process.exit(2); }
let s = fs.readFileSync(ent, 'utf8');
let fallas = 0;
CAMBIOS.forEach(function (c) {
  const n = s.split(c[1]).length - 1;
  if (n !== 1) { console.log('  FALLA ' + c[0] + ' (calza ' + n + ' veces, se esperaba 1)'); fallas++; return; }
  s = s.replace(c[1], c[2]);
  console.log('  ok    ' + c[0]);
});

/*  GUARDAS: que el primer arreglo siga puesto y que no quede un camino por
 *  donde el null vuelva a imprimirse como cero. */
['function sal(v)', '/api/cuadre-rojos?universo=clientes', 'function avisoSaldos'].forEach(function (t) {
  if (s.indexOf(t) < 0) { console.log('  FALLA falta ' + t); fallas++; }
});
if (s.indexOf("nfmt(Math.abs(val));") >= 0 && s.indexOf("val===null||val===undefined") < 0) {
  console.log('  FALLA quedó un Math.abs(val) sin guarda de null'); fallas++;
}
if (fallas) { console.log('\n' + fallas + ' transformaciones fallaron: NO se escribe nada.\n'); process.exit(1); }
fs.writeFileSync(sal, s);
console.log('\n  escrito ' + sal + ' (' + Buffer.byteLength(s) + ' bytes)\n');
