// ============================================================================
//  Agrega el cuadre del pool a backfill/cierre-diario.ps1.
//
//  POR QUE. El ancla, los saldos y el mes en curso del cuadre se venian
//  corriendo A MANO despues de cada cierre. Un dato que depende de que alguien
//  se acuerde de correr tres comandos no esta al dia: esta al dia a veces.
//  La vista "Stock Sistema" muestra rayas en los saldos en cuanto el ancla se
//  queda atras, asi que el olvido se nota tarde y en pantalla.
//
//  DONDE VA. Despues del paso 3 (el nivel por socio), porque de ahi salen los
//  SALDOS: este modulo mide flujos y el saldo tiene un solo dueño. Se pone
//  despues del 4 para no alterar el orden ancla→planta que el script ya cuida.
//
//  NINGUNA DE LAS TRES LLAMADAS MATA LA CORRIDA. El tablero y el cockpit no
//  dependen del cuadre; un cuadre viejo es mejor que un cierre a medias.
//
//  uso:  node enganchar-cuadre-cierre.js <entrada.ps1> <salida.ps1>
// ============================================================================
'use strict';
const fs = require('fs');

const PASO = `
# 5 · el cuadre del pool (los conceptos del informe, y el saldo que los
#     contrasta). Son TRES llamadas porque son tres cosas distintas:
#       · el mes en curso cambia todos los dias y hay que rearmarlo
#       · el ancla y los saldos NO pertenecen a ningun mes: son el punto de
#         partida de todos, y los saldos se copian de saldo-pool, que es su
#         unico dueño. Derivarlos de los flujos daba 216.543 donde el tablero
#         decia 215.148, porque los conceptos del informe no son el
#         movimiento de la bodega
#       · el consolidado se lee de los BLOBS ya escritos, no de lo calculado
#         recien, asi que incluye los meses de corridas anteriores
#     La ventana del consolidado son 12 meses moviles y no el año calendario:
#     en enero un \`--desde\` anclado al año en curso dejaria la serie con un
#     solo mes.
Paso '5/9' 'armando el cuadre del pool'
$cuadreDesde = (Get-Date).AddMonths(-11).ToString('yyyy-MM')
node backfill/armar-cuadre-rojos.js --mes=$mes --escribir
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo el armado del cuadre del mes: queda el blob anterior' }
node backfill/armar-cuadre-rojos.js --ancla="$dir/bodegas-hoy.json" --saldos="$dir/stock-clientes.json,$dir/stock-retail.json" --escribir
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo el ancla o los saldos: Stock Sistema mostrara los saldos en raya' }
node backfill/armar-cuadre-rojos.js --desde=$cuadreDesde --hasta=$mes --consolidar="$dir/cuadre-rojos.json"
if ($LASTEXITCODE -ne 0) { Write-Warning 'fallo el consolidado del cuadre' }

`;

const CAMBIOS = [
  ['la cabecera cuenta el paso nuevo',
   "#  QUE HACE, en siete pasos:\n#    1. re-extrae el mes en curso de SAP          (los documentos del dia)\n" +
   "#    2. lee el saldo vivo por bodega de SAP       (el ancla, sin semilla)\n" +
   "#    3. arma el json de RETAIL y el de CLIENTES   (nivel por socio + cierres)\n" +
   "#    4. arma la distribucion diaria de planta     (bodega por bodega, dia a dia)\n" +
   "#    5. arma el tablero                            (la pagina que ve gerencia)\n" +
   "#    6. guarda una copia fechada                  (la memoria del dia)\n" +
   "#    7. commitea y empuja                          (para que el sitio lo vea)",
   "#  QUE HACE, en nueve pasos:\n#    1. re-extrae el mes en curso de SAP          (los documentos del dia)\n" +
   "#    2. lee el saldo vivo por bodega de SAP       (el ancla, sin semilla)\n" +
   "#    3. arma el json de RETAIL y el de CLIENTES   (nivel por socio + cierres)\n" +
   "#    4. arma la distribucion diaria de planta     (bodega por bodega, dia a dia)\n" +
   "#    5. arma el cuadre del pool                   (conceptos, ancla y saldos)\n" +
   "#    6. arma el tablero                            (la pagina que ve gerencia)\n" +
   "#    7. arma el cockpit del pool\n" +
   "#    8. guarda una copia fechada                  (la memoria del dia)\n" +
   "#    9. commitea y empuja                          (para que el sitio lo vea)"],

  ['el paso del cuadre se inserta antes del tablero',
   "Paso '5/8' 'armando el tablero'",
   PASO.trimStart() + "Paso '6/9' 'armando el tablero'"],

  ['renumerar 1', "Paso '1/8'", "Paso '1/9'"],
  ['renumerar 2', "Paso '2/8'", "Paso '2/9'"],
  ['renumerar 3', "Paso '3/8'", "Paso '3/9'"],
  ['renumerar 4', "Paso '4/8'", "Paso '4/9'"],
  ['renumerar el cockpit', "Paso '6/8' 'armando el cockpit del pool'", "Paso '7/9' 'armando el cockpit del pool'"],
  ['renumerar la copia', "Paso '7/8' 'guardando la copia del dia'", "Paso '8/9' 'guardando la copia del dia'"],
  ['renumerar el commit', "Paso '8/8' 'commiteando y empujando'", "Paso '9/9' 'commiteando y empujando'"],

  /*  EL CONSOLIDADO TIENE QUE VIAJAR AL SITIO. Si no entra en el git add, se
   *  regenera cada dia y nadie lo ve nunca. */
  ['el consolidado del cuadre entra en el commit',
   "$archivos = @(\"$dir/stock-retail.json\", \"$dir/stock-clientes.json\", \"$dir/bodegas-hoy.json\",\n" +
   "              \"$dir/planta.json\", \"$dir/datos-stock.json\", 'stock-flujos-pallets.html',",
   "$archivos = @(\"$dir/stock-retail.json\", \"$dir/stock-clientes.json\", \"$dir/bodegas-hoy.json\",\n" +
   "              \"$dir/planta.json\", \"$dir/datos-stock.json\", \"$dir/cuadre-rojos.json\",\n" +
   "              'stock-flujos-pallets.html',"]
];

const [ent, sal] = process.argv.slice(2);
if (!ent || !sal) { console.error('uso: node enganchar-cuadre-cierre.js <entrada> <salida>'); process.exit(2); }
let s = fs.readFileSync(ent, 'utf8');
let fallas = 0;
CAMBIOS.forEach(function (c) {
  const n = s.split(c[1]).length - 1;
  if (n !== 1) { console.log('  FALLA ' + c[0] + ' (calza ' + n + ' veces, se esperaba 1)'); fallas++; return; }
  s = s.replace(c[1], c[2]); console.log('  ok    ' + c[0]);
});

/*  GUARDAS: que no quede ningun rotulo viejo y que los nueve esten, una vez
 *  cada uno. Un paso duplicado o perdido se ve en la consola del cierre y
 *  hace dudar de todo lo demas. */
if (/\/8'/.test(s)) { console.log('  FALLA quedo un rótulo "/8"'); fallas++; }
for (let i = 1; i <= 9; i++) {
  const n = s.split("Paso '" + i + "/9'").length - 1;
  if (n !== 1) { console.log('  FALLA el paso ' + i + '/9 aparece ' + n + ' veces'); fallas++; }
}
['armar-cuadre-rojos.js --mes=$mes --escribir', '--ancla=', '--saldos=', '--consolidar=',
 '"$dir/cuadre-rojos.json"'].forEach(function (t) {
  if (s.indexOf(t) < 0) { console.log('  FALLA falta ' + t); fallas++; }
});
/*  Y que el cuadre NO pueda matar la corrida. */
const bloque = s.slice(s.indexOf("Paso '5/9'"), s.indexOf("Paso '6/9'"));
if (/Muere/.test(bloque)) { console.log('  FALLA el paso del cuadre puede matar la corrida'); fallas++; }
if ((bloque.match(/Write-Warning/g) || []).length !== 3) {
  console.log('  FALLA el paso del cuadre no avisa de sus tres llamadas'); fallas++;
}
if (fallas) { console.log('\n' + fallas + ' transformaciones fallaron: NO se escribe nada.\n'); process.exit(1); }
fs.writeFileSync(sal, s);
console.log('\n  escrito ' + sal + ' (' + Buffer.byteLength(s) + ' bytes)\n');
