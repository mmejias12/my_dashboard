// Pruebas de scripts/comparar-planta-emisiones.js — la aritmetica que decide
// de donde viene el descalce entre m3link y REDTEC OS. Sin red ni Azure.
const { comparar, plantaPorOrigen, plantaPorDestino } = require('./comparar-planta-emisiones.js');
let ok = 0, fail = 0;
const t = (n, c) => { c ? ok++ : fail++; console.log((c ? '  ok    ' : '  FALLA ') + n); };

// Una emision que SALE de Talca hacia la bodega de un cliente sin "TALCA" en
// el nombre: el caso exacto que produce el descalce.
const emiTalca = { operacion: 'EMISION', cantidadConfirmada: 100, cantidadSolicitada: 120,
                   bodegaOrigenStr: 'TALCA DISPONIBLE', bodegaDestinoStr: 'CLIENTE ACME SANTIAGO' };
const emiStgo  = { operacion: 'EMISION', cantidadConfirmada: 50, cantidadSolicitada: 50,
                   bodegaOrigenStr: 'SANTIAGO DISPONIBLE', bodegaDestinoStr: 'CLIENTE BETA' };
const retiro   = { operacion: 'RETIRO', cantidadConfirmada: 999, cantidadSolicitada: 999,
                   bodegaOrigenStr: 'CLIENTE ACME', bodegaDestinoStr: 'TALCA INSPECCION' };

t('T1 la regla de m3link lee el ORIGEN',  plantaPorOrigen(emiTalca) === 'talca');
t('T2 la regla de REDTEC OS lee el DESTINO y cae a santiago',
  plantaPorDestino(emiTalca) === 'santiago');

const c = comparar([emiTalca, emiStgo, retiro]);

t('T3 por ORIGEN la emision de Talca cuenta en Talca',
  c.conf.origen.talca === 100);
t('T4 por DESTINO esa MISMA emision se va a Santiago',
  (c.conf.destino.talca || 0) === 0 && c.conf.destino.santiago === 150);
t('T5 el TOTAL no cambia con la regla: solo cambia el reparto',
  c.totalConf === 150);
t('T6 los retiros NO entran: esto mide emisiones',
  c.totalConf === 150 && !Object.values(c.conf.origen).includes(999));
t('T7 la solicitada se mide aparte de la confirmada (REAL vs PLAN)',
  c.totalSoli === 170 && c.soli.origen.talca === 120);
t('T8 se nombra que bodega de origen migra de planta',
  Object.keys(c.migran).some(k => /talca -> santiago/.test(k) && /TALCA DISPONIBLE/.test(k)));

// Si el destino viene vacio, el || de produccion ya caia al origen: esa fila
// NO migra, y contarla como migrante exageraria el efecto.
const sinDest = { operacion: 'EMISION', cantidadConfirmada: 70, bodegaOrigenStr: 'TALCA PINTURA' };
const c2 = comparar([sinDest]);
t('T9 una emision sin destino ya caia al origen: no migra',
  c2.conf.origen.talca === 70 && c2.conf.destino.talca === 70 && Object.keys(c2.migran).length === 0);
t('T10 y se reporta cuanta cantidad esta en ese caso',
  c2.sinDestino === 70);

const anu = { operacion: 'EMISION', cantidadConfirmada: 0, cantidadSolicitada: 40,
              bodegaOrigenStr: 'TALCA DISPONIBLE', bodegaDestinoStr: 'X', etapaOperacion: 'ANULADO' };
t('T11 las anuladas se cuentan aparte en vez de desaparecer',
  comparar([anu]).anulados === 40);

t('T12 Coquimbo se reconoce por nombre',
  plantaPorOrigen({ bodegaOrigenStr: 'COQUIMBO DISPONIBLE' }) === 'coquimbo');

console.log('\n' + ok + ' de ' + (ok + fail) + ' pruebas pasan');
process.exit(fail ? 1 : 0);
