// ============================================================================
//  scripts/comparar-planta-emisiones.js  ·  Por que m3link y REDTEC OS dan
//  distinta cantidad de emisiones por planta
//
//  NO ESCRIBE NADA. Lee las filas crudas del cold store (redtec-os-operaciones).
//
//  EL DESCALCE, encontrado el 30-11-2026 leyendo los dos codigos:
//
//    m3link    Resumen_Operaciones.html:206
//              rowPlaza = (EMISIONES) ? plaza(bodegaOrigenStr) : plaza(bodegaDestinoStr)
//
//    REDTEC OS api/shared/movimientos.js:56
//              plantaDe = bodegaDestino || bodegaDestinoStr || planta || bodegaOrigenStr
//
//  O sea para una EMISION m3link mira el ORIGEN y REDTEC OS el DESTINO. En una
//  emision el pallet SALE de la planta, asi que la planta es el origen; el
//  destino es la bodega del cliente. Y como plantaDeTexto devuelve 'santiago'
//  cuando el texto no dice TALCA/COQUIMBO/TEMUCO, toda emision cuyo destino sea
//  un cliente sin esas palabras cae en Santiago.
//
//  Esto NO lo decide leer el codigo: lo decide medir cuantos pallets cambian de
//  planta segun la regla. Eso hace este script, sobre las mismas filas.
//
//  Uso (PowerShell, desde la raiz del repo):
//    node scripts/comparar-planta-emisiones.js 2026-08-01 2026-11-27
//    node scripts/comparar-planta-emisiones.js 2026-08-01 2026-11-27 --tope=15
//
//  Requiere OS_STORAGE_CONN.
// ============================================================================

const mov  = require('../api/shared/movimientos.js');
// cold-operaciones arrastra el SDK de Azure, asi que se carga PEREZOSO: las
// funciones puras (que son las que deciden el diagnostico) se prueban sin
// instalar nada ni tener credenciales. Mismo patron que backfill-sap.js.

const fmt = n => Number(n || 0).toLocaleString('es-CL');
function opcion(n, def) {
  const a = process.argv.find(x => x.startsWith('--' + n + '='));
  return a ? a.split('=')[1] : def;
}

/** La regla de m3link: para emisiones manda el ORIGEN. */
function plantaPorOrigen(fila) {
  return mov.plantaDeTexto(fila.bodegaOrigenStr || fila.bodegaOrigen || '');
}
/** La regla de REDTEC OS hoy: destino primero, origen solo de respaldo. */
function plantaPorDestino(fila) {
  return mov.plantaDeTexto(
    fila.bodegaDestino || fila.bodegaDestinoStr || fila.planta || fila.bodegaOrigenStr || '');
}

/**
 * Mide las DOS hipotesis a la vez sobre las MISMAS filas de emision:
 *   1. la regla de planta (origen vs destino)
 *   2. la cantidad (confirmada = REAL vs solicitada = PLAN)
 * Asi la respuesta no es "creo que es X" sino "de las cuatro celdas, la que da
 * el numero del gerente es esta".
 *
 * Usa EXACTAMENTE lo que usa produccion: conceptoDe(fila.operacion) y
 * cantidadConfirmada. Medir con otro campo seria medir otra cosa.
 */
function comparar(filas) {
  const conf = { origen: {}, destino: {} };
  const soli = { origen: {}, destino: {} };
  const migran = {};
  let totalConf = 0, totalSoli = 0, anulados = 0, sinDestino = 0;

  for (const f of filas) {
    if (mov.conceptoDe(f.operacion) !== 'emisiones') continue;
    const vC = Number(f.cantidadConfirmada) || 0;
    const vS = Number(f.cantidadSolicitada) || 0;
    if (!vC && !vS) continue;

    // Las anuladas se cuentan aparte: m3link declara que su PLAN las excluye,
    // asi que son candidatas a explicar una diferencia sin que nadie lo note.
    const etapa = String(f.etapaOperacion || f.estado || '').toUpperCase();
    if (etapa.indexOf('ANUL') !== -1) anulados += (vS || vC);

    if (!(f.bodegaDestino || f.bodegaDestinoStr)) sinDestino += vC;

    const po = plantaPorOrigen(f), pd = plantaPorDestino(f);
    conf.origen[po]  = (conf.origen[po]  || 0) + vC;
    conf.destino[pd] = (conf.destino[pd] || 0) + vC;
    soli.origen[po]  = (soli.origen[po]  || 0) + vS;
    soli.destino[pd] = (soli.destino[pd] || 0) + vS;
    totalConf += vC; totalSoli += vS;

    if (po !== pd && vC) {
      const k = po + ' -> ' + pd + '  |  ' + String(f.bodegaOrigenStr || f.bodegaOrigen || '(sin origen)').slice(0, 42);
      migran[k] = (migran[k] || 0) + vC;
    }
  }
  return { conf, soli, migran, totalConf, totalSoli, anulados, sinDestino };
}

async function main() {
  const pos = process.argv.slice(2).filter(a => a.indexOf('--') !== 0);
  if (pos.length < 2) { console.error('Uso: node scripts/comparar-planta-emisiones.js <desde> <hasta>'); process.exit(1); }
  if (!process.env.OS_STORAGE_CONN) {
    console.error('Falta la variable de entorno OS_STORAGE_CONN. En esta misma consola:');
    console.error('  $env:OS_STORAGE_CONN="<el valor real>"');
    process.exit(1);
  }
  const [desde, hasta] = pos;
  const TOPE = parseInt(opcion('tope', '12'), 10);

  console.log('EMISIONES POR PLANTA · las dos reglas sobre las mismas filas · no escribe nada');
  console.log('  rango: ' + desde + ' .. ' + hasta);

  const cold = require('../api/shared/cold-operaciones.js');
  const cont = cold.getContainer();
  const r = await cold.leerRango(cont, desde, hasta, { sinRl: true });
  console.log('  dias leidos del cold store: ' + r.dias + (r.faltantes.length ? '  ·  sin blob: ' + r.faltantes.length : ''));
  if (!r.ops.length) { console.error('\nNo se leyo ninguna operacion. Revisar el rango o la conexion.'); process.exit(1); }

  const c = comparar(r.ops);
  const plantas = [...new Set([...Object.keys(c.conf.origen), ...Object.keys(c.conf.destino)])].sort();

  console.log('\n  LAS CUATRO COMBINACIONES. Busca cual da el numero que muestra m3link.');
  console.log('                  CONFIRMADA (REAL)          SOLICITADA (PLAN)');
  console.log('  planta        por ORIGEN  por DESTINO    por ORIGEN  por DESTINO');
  for (const p of plantas) {
    console.log('  ' + p.padEnd(12) +
      fmt(c.conf.origen[p]  || 0).padStart(11) + fmt(c.conf.destino[p] || 0).padStart(13) +
      fmt(c.soli.origen[p]  || 0).padStart(14) + fmt(c.soli.destino[p] || 0).padStart(13));
  }
  console.log('  ' + 'TOTAL'.padEnd(12) + fmt(c.totalConf).padStart(11) + fmt(c.totalConf).padStart(13) +
              fmt(c.totalSoli).padStart(14) + fmt(c.totalSoli).padStart(13));
  console.log('\n  m3link usa   : CONFIRMADA por ORIGEN   (su fila REAL)');
  console.log('  REDTEC OS usa: CONFIRMADA por DESTINO  (plantaDe de movimientos.js)');
  console.log('  anuladas en el rango : ' + fmt(c.anulados) + '   (m3link dice que su PLAN las excluye)');
  console.log('  emisiones sin destino: ' + fmt(c.sinDestino) + '   (esas ya caian al origen por el respaldo del ||)');

  const mig = Object.entries(c.migran).sort((a, b) => b[1] - a[1]);
  if (!mig.length) {
    console.log('\n  Ninguna fila cambia de planta: las dos reglas dan lo mismo en este rango,');
    console.log('  asi que la diferencia que ve el gerente NO viene de aca.');
  } else {
    console.log('\n  De donde salen los pallets que cambian de planta (top ' + TOPE + '):');
    for (const [k, v] of mig.slice(0, TOPE)) console.log('   ' + fmt(v).padStart(9) + '  ' + k);
    const resto = mig.slice(TOPE).reduce((a, x) => a + x[1], 0);
    if (resto) console.log('   ' + fmt(resto).padStart(9) + '  (otras ' + (mig.length - TOPE) + ' combinaciones)');
  }
  console.log('\nEl TOTAL no cambia con la regla de planta: lo que cambia es el REPARTO.');
}

if (require.main === module) main().catch(e => { console.error('\nError: ' + e.message); process.exit(1); });
module.exports = { comparar, plantaPorOrigen, plantaPorDestino };
