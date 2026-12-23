// ============================================================================
//  Cambia la FUENTE de stocks-unificado.html ("Stock Sistema") de RDTOut, que
//  se dio de baja, a /api/cuadre-rojos, que sirve nuestros propios blobs con
//  el mismo contrato.
//
//  LA PANTALLA NO SE TOCA. Ya mostraba el rollforward completo del pool; lo
//  unico que murio fue de donde leia. Por eso aca solo cambian las URLs y los
//  rotulos que nombran al proveedor.
//
//  CADA TRANSFORMACION FALLA SI SU TEXTO NO CALZA, para que una version
//  distinta del archivo no se "arregle" a medias y quede publicada.
//
//  uso:  node revivir-stocks-unificado.js <entrada.html> <salida.html>
// ============================================================================
'use strict';
const fs = require('fs');

const CAMBIOS = [
  ['las constantes apuntan al endpoint propio',
   "var CLI_PROXY ='/api/stock-clientes-proxy';\nvar RET_PROXY ='/api/stock-retail-proxy';",
   "var CLI_PROXY ='/api/cuadre-rojos?universo=clientes';\nvar RET_PROXY ='/api/cuadre-rojos?universo=retail';"],

  /*  EL CAMINO "DIRECT" MUERE CON SU FUENTE. Apuntaba a apirdt1 para poder
   *  desarrollar sin el proxy; ese servicio ya no responde, asi que dejarlo
   *  solo garantiza que en local la pantalla falle sin decir por que. */
  ['el camino directo a RDTOut tambien pasa por el endpoint propio',
   "var CLI_DIRECT='https://apirdt1.azurewebsites.net/api/RDTOut/cuadrerojosclientesxrangofechas';\nvar RET_DIRECT='https://apirdt1.azurewebsites.net/api/RDTOut/cuadrerojosretailxrangofechas';",
   "/* RDTOut se dio de baja: en local se usa el mismo endpoint propio. */\nvar CLI_DIRECT=CLI_PROXY_LOCAL('clientes');\nvar RET_DIRECT=CLI_PROXY_LOCAL('retail');\nfunction CLI_PROXY_LOCAL(u){ return '/api/cuadre-rojos?universo='+u; }"],

  /*  La query se armaba con '?', y ahora la base ya trae uno. */
  ['la query de clientes se pega con & cuando la base ya trae ?',
   "  var base=isDev?CLI_DIRECT:CLI_PROXY;\n  var url=base+'?desde='+desde+'&hasta='+hasta+'&_='+Date.now();",
   "  var base=isDev?CLI_DIRECT:CLI_PROXY;\n  var url=base+(base.indexOf('?')<0?'?':'&')+'desde='+desde+'&hasta='+hasta+'&_='+Date.now();"],
  ['la query de retail se pega con & cuando la base ya trae ?',
   "  var base=isDev?RET_DIRECT:RET_PROXY;\n  var url=base+'?desde='+desde+'&hasta='+hasta+'&_='+Date.now();",
   "  var base=isDev?RET_DIRECT:RET_PROXY;\n  var url=base+(base.indexOf('?')<0?'?':'&')+'desde='+desde+'&hasta='+hasta+'&_='+Date.now();"],

  ['la cabecera del script nombra la fuente nueva',
   "   STOCK & FLUJOS — dashboard unificado Clientes + Retail (fuente RDTOut)\n   APIs:\n     CLIENTES  /api/stock-clientes-proxy?desde=&hasta=",
   "   STOCK & FLUJOS — dashboard unificado Clientes + Retail\n   FUENTE: /api/cuadre-rojos, que lee los blobs cuadre/YYYY-MM.json que arma\n   backfill/armar-cuadre-rojos.js desde las lineas de bodega de SAP. Antes\n   esto leia de RDTOut (apirdt1), que se dio de baja; el endpoint propio\n   devuelve el MISMO contrato, por eso la pantalla no cambio.\n   Los saldos se encadenan desde cuadre/ancla.json: si la cadena esta cortada\n   vuelven en null y la pantalla los muestra como '—', NO como cero.\n   APIs:\n     CLIENTES  /api/cuadre-rojos?universo=clientes&desde=&hasta="],
  ['y la linea de retail de la cabecera',
   "     RETAIL    /api/stock-retail-proxy?desde=&hasta=   (rango, igual que clientes)",
   "     RETAIL    /api/cuadre-rojos?universo=retail&desde=&hasta=   (igual que clientes)"],
  ['la restriccion de 180 dias era del proveedor, no nuestra',
   "   Restricción API: rango máximo 180 días → se consulta por bloques mensuales.",
   "   El bloque mensual se mantiene: ya no es una restricción del proveedor,\n   es la grana que la pantalla muestra (la serie por mes)."],

  /*  UN SALDO QUE NO SE SABE NO ES CERO.
   *
   *  num() convierte null en 0 (Number(null) es 0, no NaN), asi que cuando
   *  el endpoint no puede encadenar la cadena de saldos la pantalla mostraba
   *  "SALDO INICIAL 0" como si lo hubiera medido. Eso es afirmar algo falso
   *  con la misma cara con que se afirma lo verdadero, que es justo el
   *  defecto que tenian los cubos de historico-clientes.
   *
   *  Los FLUJOS si van a cero cuando faltan: un concepto ausente en el mes
   *  es realmente cero movimientos. La distincion es entre "no hubo" y "no
   *  se sabe", y solo los saldos caen en la segunda. */
  ['los saldos conservan el null en vez de volverse cero',
   "function num(v){ var n=Number(v); return isNaN(n)?0:n; }",
   "function num(v){ var n=Number(v); return isNaN(n)?0:n; }\n" +
   "/* Para los SALDOS: ausente es desconocido, no cero. nfmt(null) da '\u2014'. */\n" +
   "function sal(v){ if(v===null||v===undefined||v==='') return null;\n" +
   "                 var n=Number(v); return isNaN(n)?null:n; }\n" +
   "function haySaldos(r){ return r && r.saldoInicial!==null && r.saldoFinal!==null; }"],

  ['normCli y normRet usan sal() para los saldos',
   "    saldoInicial:num(o.saldoInicial), saldoFinal:num(o.saldoFinal),",
   "    saldoInicial:sal(o.saldoInicial), saldoFinal:sal(o.saldoFinal),", 2],
  ['y para la diferencia, que tambien puede no saberse',
   "    diferencia:num(o.diferencia),", "    diferencia:sal(o.diferencia),", 2],

  ['el cuadre no se pronuncia sin saldos',
   "function cuadre(row){\n  var calc=row.saldoInicial;",
   "function cuadre(row){\n  /* Sin saldos no hay nada que cuadrar: decirlo es mejor que inventar\n" +
   "     un descuadre del porte del saldo. */\n" +
   "  if(!haySaldos(row)) return { ok:null, sinSaldos:true, residuo:0, via:'', calc:null };\n" +
   "  var calc=row.saldoInicial;"],
  ['la columna CUADRE muestra raya cuando no hay saldos',
   "    var c=cuadre(r); if(!c.ok) descuadres++;\n" +
   "    cells+='<td class=\"col-cuadre '+(c.ok?'cuadre-ok':'cuadre-bad')+'\" title=\"'+",
   "    var c=cuadre(r); if(c.ok===false) descuadres++;\n" +
   "    if(c.sinSaldos){ cells+='<td class=\"col-cuadre cell-muted\" title=\"Sin saldos: la cadena \u2014 '+\n" +
   "      'desde el ancla hasta este mes \u2014 esta incompleta\">\u2014</td>'; }\n" +
   "    else cells+='<td class=\"col-cuadre '+(c.ok?'cuadre-ok':'cuadre-bad')+'\" title=\"'+"],

  ['la variacion del periodo tampoco se inventa',
   "  var ini=s[0].saldoInicial, fin=s[s.length-1].saldoFinal;\n  var delta=fin-ini, deltaPct=ini?((delta/ini)*100):0;",
   "  var ini=s[0].saldoInicial, fin=s[s.length-1].saldoFinal;\n" +
   "  var sinSaldos=(ini===null||fin===null);\n" +
   "  var delta=sinSaldos?null:(fin-ini), deltaPct=(sinSaldos||!ini)?0:((delta/ini)*100);"],
  ['y la barra del saldo inicial en la descomposicion',
   "  html+=decRow('ti-flag','Saldo inicial',s[0].mes, ini, '--text-secondary', ini/Math.max(ini,fin,1)*100, '');",
   "  html+=decRow('ti-flag','Saldo inicial',s[0].mes, ini, '--text-secondary',\n" +
   "               (ini===null)?0:(ini/Math.max(ini,fin,1)*100), '');"],

  /*  LOS ROTULOS QUE VE LA GENTE TIENEN QUE DECIR LA VERDAD. La pantalla
   *  decia "fuente RDTOut" en la miga de pan, en el cargador y al pie de cada
   *  mes. Esa fuente ya no existe: dejarlo asi es afirmar algo falso en
   *  pantalla, y ademas manda a buscar la falla al lugar equivocado. */
  ['la miga de pan nombra la fuente nueva',
   "Operaciones \u203a Stock SAP \u203a Vista unificada Clientes + Retail \u00b7 fuente RDTOut",
   "Operaciones \u203a Stock SAP \u203a Vista unificada Clientes + Retail \u00b7 fuente SAP (cuadre propio)",
   1],
  ['el cargador ya no dice que consulta al proveedor',
   "Consultando RDTOut\u2026", "Consultando el cuadre\u2026", 4],
  ['el aviso de sin datos tampoco',
   "RDTOut no devolvi\u00f3 datos para el per\u00edodo. Revisa el rango o la conexi\u00f3n.",
   "El cuadre no tiene datos para el per\u00edodo. Puede que falte el blob del mes: " +
   "lo escribe backfill/armar-cuadre-rojos.js.", 1],
  ['y el pie de la composicion del mes',
   "Composici\u00f3n del saldo \u2014 fuente RDTOut",
   "Composici\u00f3n del saldo \u2014 fuente SAP (cuadre propio)", 1]
];

const [ent, sal] = process.argv.slice(2);
if (!ent || !sal) { console.error('uso: node revivir-stocks-unificado.js <entrada> <salida>'); process.exit(2); }
let s = fs.readFileSync(ent, 'utf8');
let fallas = 0;
CAMBIOS.forEach(function (c) {
  const nombre = c[0], de = c[1], a = c[2], esperadas = (c[3] === undefined) ? 1 : c[3];
  const n = s.split(de).length - 1;
  if (n !== esperadas) {
    console.log('  FALLA ' + nombre + ' (calza ' + n + ' veces, se esperaban ' + esperadas + ')');
    fallas++; return;
  }
  s = s.split(de).join(a);
  console.log('  ok    ' + nombre + (esperadas > 1 ? ' (' + esperadas + ' veces)' : ''));
});

/*  GUARDA FINAL: que no quede ninguna LLAMADA viva al proveedor de baja, ni
 *  ningun rotulo que lo nombre como fuente. Se vigilan las URLs y los
 *  rotulos, no la palabra: un comentario puede explicar de donde se viene. */
['/api/stock-clientes-proxy', '/api/stock-retail-proxy', 'https://apirdt1',
 'fuente RDTOut', 'Consultando RDTOut'].forEach(function (t) {
  if (s.indexOf(t) >= 0) { console.log('  FALLA quedo vivo: ' + t); fallas++; }
});
/*  Y que la pantalla siga pidiendo las dos patas al endpoint nuevo. */
['universo=clientes', 'universo=retail'].forEach(function (t) {
  if (s.indexOf(t) < 0) { console.log('  FALLA falta ' + t); fallas++; }
});
if (fallas) { console.log('\n' + fallas + ' transformaciones fallaron: NO se escribe nada.\n'); process.exit(1); }
fs.writeFileSync(sal, s);
console.log('\n  escrito ' + sal + ' (' + Buffer.byteLength(s) + ' bytes)\n');
