// Pruebas de la regla de planta por concepto en movimientos.js e ingesta-core.js.
// Nace del descalce medido el 30-11-2026: Talca reportaba 31.644 emisiones
// cuando eran 67.426, porque la planta se leia del DESTINO tambien en emisiones.
const mov = require('../api/shared/movimientos.js');
let ok = 0, fail = 0;
const t = (n, c) => { c ? ok++ : fail++; console.log((c ? '  ok    ' : '  FALLA ') + n); };

// El caso real: sale de Talca hacia un cliente que no se llama Talca.
const emi = { operacion: 'EMISION', cantidadConfirmada: 100,
              bodegaOrigenStr: 'REDTEC TALCA', bodegaDestinoStr: 'CLIENTE ACME' };
// Un retiro vuelve a la planta: ahi el destino SI manda.
const ret = { operacion: 'RETIRO', cantidadConfirmada: 40,
              bodegaOrigenStr: 'CLIENTE ACME', bodegaDestinoStr: 'REDTEC TALCA' };

t('T1 una EMISION se cuenta en la planta de ORIGEN',
  mov.plantaDe(emi, 'emisiones') === 'talca');
t('T2 un RETIRO se sigue contando en la planta de DESTINO',
  mov.plantaDe(ret, 'retiros') === 'talca');
t('T3 sin concepto se conserva el comportamiento anterior (destino primero)',
  mov.plantaDe(emi) === 'santiago');

// La prueba que fija el defecto: agregando de verdad, no llamando a la funcion.
const acc = mov.agregarMovimientos([emi, ret]);
t('T4 agregando, la emision de Talca YA NO cae en Santiago',
  acc.emisiones.talca === 100 && acc.emisiones.santiago === 0);
t('T5 y el retiro sigue en Talca',
  acc.retiros.talca === 40);
t('T6 el TOTAL no cambia: lo que cambia es el reparto',
  acc.emisiones.total === 100 && acc.retiros.total === 40);

// Si la emision no trae origen, el respaldo evita dejarla sin planta.
t('T7 una emision sin origen cae al destino en vez de perderse',
  mov.plantaDe({ bodegaDestinoStr: 'REDTEC TALCA' }, 'emisiones') === 'talca');

t('T8 PAN DE AZUCAR es Coquimbo (lo mapea m3link y aqui faltaba)',
  mov.plantaDeTexto('BODEGA PAN DE AZUCAR') === 'coquimbo' &&
  mov.plantaDeTexto('PAN DE AZÚCAR') === 'coquimbo');

t('T9 Temuco sigue reconociendose y no cae en Santiago',
  mov.plantaDeTexto('REDTEC TEMUCO') === 'temuco');

t('T10 lo que no nombra ninguna planta sigue cayendo en Santiago',
  mov.plantaDeTexto('CLIENTE CUALQUIERA') === 'santiago');

// Devoluciones no se desglosan por planta, pero la regla no debe romperlas.
t('T11 un concepto sin desglose no altera el acumulador de plantas',
  mov.agregarMovimientos([{ operacion: 'DEVOLUCION', cantidadConfirmada: 7,
    bodegaDestinoStr: 'REDTEC TALCA' }]).emisiones.total === 0);

console.log('\n' + ok + ' de ' + (ok + fail) + ' pruebas pasan');
process.exit(fail ? 1 : 0);
