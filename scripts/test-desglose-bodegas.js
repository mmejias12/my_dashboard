/**
 * test-desglose-bodegas.js — el desglose por bodega del cockpit.
 *
 * LO QUE PROTEGE. La pregunta que contesta el bloque es "los 8.033 de este
 * cliente, ¿en qué bodegas están?", y la hace alguien parado en un recinto a
 * punto de contar. Las dos formas de hacerle daño son callar la fecha del
 * corte y callar las bodegas en cero: la primera le hace comparar contra un
 * número de otro día, la segunda le hace no ir a contar donde justamente
 * puede aparecer un descuadre.
 */
'use strict';
const M = require('./armar-cockpit-pool.js');
const D = M.desgloseBodegasHtml;

let ok = 0, malo = 0;
const af = (c, n, extra) => c ? (ok++, console.log('  ok   ' + n))
                              : (malo++, console.log('  FALLA ' + n + (extra ? '  -> ' + extra : '')));
const igual = (a, b, n) => af(a === b, n, 'esperaba ' + JSON.stringify(b) + ', vino ' + JSON.stringify(a));

const UBIC = {
  corte: '2026-12-10',
  socios: { 'C90727000-9': { nom: 'EMPRESAS DEMARIA S.A.', total: 8033, bodegas: [
    { nom: 'DEMARIA CD SANTIAGO', pallets: 1791 },
    { nom: 'DEMARIA PALLET PARKING', pallets: 1665 },
    { nom: 'DEMARIA BODEGA PERDIDA', pallets: 0 }
  ] } }
};
const SOCIOS = { top: [
  { cod: 'C90727000-9', nom: 'EMPRESAS DEMARIA S.A.', nivel: 3456, cambio: 10 },
  { cod: 'C91004000-6', nom: 'PRODUCTOS FERNANDEZ SA', nivel: 27958, cambio: 1139 }
] };

console.log('\n1. Dibuja solo para los socios que tienen corte');
{
  const h = D(UBIC, SOCIOS, 'CLIENTES');
  af(/DEMARIA/.test(h), 'aparece el socio con datos');
  af(!/FERNANDEZ/.test(h), 'NO aparece el socio sin datos (no se inventa un desglose)');
  af(/data-socios="CLIENTES"/.test(h), 'lleva la pata, para que el toggle lo muestre donde va');
  af(/hidden/.test(h), 'nace oculto, igual que el bloque de socios');
  af(/class="desgw"/.test(h), 'clase propia: pintarSociosAlDia solo toca .socw y no lo borra');
}

console.log('\n2. La fecha del corte va en el titulo, no al pie');
{
  const h = D(UBIC, SOCIOS, 'CLIENTES');
  const sum = h.slice(h.indexOf('<summary>'), h.indexOf('</summary>'));
  af(/al 10-12-2026/.test(sum), 'el summary dice la fecha del corte');
  const sinFecha = D({ socios: UBIC.socios }, SOCIOS, 'CLIENTES');
  af(!/al undefined|al null|al NaN/.test(sinFecha), 'sin fecha no escribe basura');
}

console.log('\n3. Cuando la foto y el nivel de hoy NO coinciden, se dicen los dos');
{
  /*  La foto suma 3.456 (1791+1665+0) y el cockpit le cuenta 3.500 hoy: es el
   *  caso real cuando el corte de TI tiene unos dias. Los dos numeros tienen
   *  que estar a la vista, o alguien suma la columna y no le da el de arriba. */
  const DESF = { top: [{ cod: 'C90727000-9', nom: 'EMPRESAS DEMARIA S.A.', nivel: 3500, cambio: 44 }] };
  const h = D(UBIC, DESF, 'CLIENTES');
  af(/3\.456/.test(h), 'muestra el total de la foto (3.456)');
  af(/3\.500/.test(h), 'y el nivel de hoy (3.500)');
  af(/movimiento posterior al corte/.test(h), 'explicando de donde sale la diferencia');
  const iguales = { top: [{ cod: 'C90727000-9', nom: 'EMPRESAS DEMARIA S.A.', nivel: 3456, cambio: 0 }] };
  const h2 = D({ corte: '2026-12-10', socios: { 'C90727000-9': { nom: 'X', total: 3456, bodegas: [
    { nom: 'A', pallets: 3456 }] } } }, iguales, 'CLIENTES');
  af(!/movimiento posterior/.test(h2), 'si calzan, no agrega una salvedad que no corresponde');
}

console.log('\n4. Las bodegas en cero se muestran y se nombran');
{
  const h = D(UBIC, SOCIOS, 'CLIENTES');
  af(/BODEGA PERDIDA/.test(h), 'la bodega en cero aparece en la tabla');
  af(/1 en cero/.test(h), 'y se cuenta aparte');
  af(/también hay que contar/.test(h), 'diciendo por que importa');
  af(/2 bodegas con saldo/.test(h), 'y cuantas tienen saldo');
}

console.log('\n5. El total del bloque es la suma de sus bodegas, no un numero suelto');
{
  const h = D(UBIC, SOCIOS, 'CLIENTES');
  // 1791 + 1665 + 0 = 3456
  const sum = h.slice(h.indexOf('EMPRESAS DEMARIA'), h.indexOf('</summary>', h.indexOf('EMPRESAS DEMARIA')));
  af(/3\.456/.test(sum), 'el encabezado del socio muestra la suma de sus bodegas');
}

console.log('\n6. Entradas degradadas: no se cae y no dibuja de mas');
{
  igual(D(null, SOCIOS, 'CLIENTES'), '', 'sin corte, no hay bloque');
  igual(D(UBIC, null, 'CLIENTES'), '', 'sin socios, no hay bloque');
  igual(D(UBIC, { top: [] }, 'CLIENTES'), '', 'sin top, no hay bloque');
  igual(D({ corte: '2026-12-10', socios: {} }, SOCIOS, 'CLIENTES'), '', 'corte vacio, no hay bloque');
  igual(D({ corte: 'x', socios: { 'C90727000-9': { bodegas: [] } } }, SOCIOS, 'C'), '',
        'socio sin bodegas, no hay bloque');
}

console.log('\n7. Escapa el contenido: un nombre con < no rompe la pagina');
{
  const h = D({ corte: '2026-12-10', socios: { 'C1': { bodegas: [{ nom: '<script>x</script>', pallets: 5 }] } } },
              { top: [{ cod: 'C1', nom: 'A & B <b>', nivel: 5 }] }, 'CLIENTES');
  af(!/<script>x/.test(h), 'el nombre de bodega va escapado');
  af(/&amp;/.test(h) || !/A & B/.test(h), 'el nombre del socio tambien');
}

console.log('\n8. La pagina sale IGUAL que antes cuando no hay corte');
{
  const d = { pool: 1, planta_dias: [], ventana: { nivel: '2026-12-10' } };
  let a = null, b = null, err = null;
  try { a = M.pagina(d, null); b = M.pagina(d); } catch (e) { err = e.message; }
  af(!err, 'pagina() corre sin el parametro nuevo' + (err ? ': ' + err : ''));
  if (a && b) igual(a === b, true, 'y sale byte a byte identica');
  if (a) af(/var UBIC_SOCIO = null/.test(a), 'el paquete del navegador declara UBIC_SOCIO en null');
}

console.log('\n' + ok + ' ok, ' + malo + ' falla(s)\n');
process.exit(malo ? 1 : 0);
