/*  Abre stocks-unificado.html en un navegador de verdad, aprieta "Bodegas
 *  REDTEC" y comprueba lo que queda EN PANTALLA contra lo que dice el dato.
 *
 *  DOS TRAMPAS YA PISADAS, por si alguien toca esto:
 *   · la vista guarda el último cierre en sessionStorage: entre rondas hay
 *     que vaciar el almacenamiento, o la segunda ronda lee los números de la
 *     primera y "pasa" sin haber probado nada.
 *   · en Playwright gana la ÚLTIMA ruta registrada: el stub genérico va
 *     primero y los específicos después, nunca al revés.
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const raiz   = process.argv[2] || '.';
const PAG    = path.join(raiz, 'stocks-unificado.html');
const DAT    = path.join(raiz, 'data/planta.json');
for (const f of [PAG, DAT]) if (!fs.existsSync(f)) { console.error('No esta ' + f); process.exit(2); }
const planta = JSON.parse(fs.readFileSync(DAT, 'utf8'));

/*  saldoBodegaEn se saca DE LA PAGINA, no se vuelve a escribir aca: si la
 *  prueba trajera su propia copia, podria pasar en verde comparando dos
 *  versiones distintas de la misma idea. */
const html = fs.readFileSync(PAG, 'utf8');
const saldoBodegaEn = (function () {
  const i = html.indexOf('function saldoBodegaEn(');
  if (i < 0) { console.error('FALLA: la pagina ya no tiene function saldoBodegaEn()'); process.exit(2); }
  let j = html.indexOf('{', i), prof = 0, k = j;
  for (; k < html.length; k++) { if (html[k] === '{') prof++; else if (html[k] === '}') { prof--; if (!prof) break; } }
  return new Function(html.slice(i, k + 1) + '; return saldoBodegaEn;')();
})();

let fallas = 0;
const mal = (m) => { console.log('  FALLA: ' + m); fallas++; };
const ok  = (m) => console.log('  ok: ' + m);

(async () => {
  const navegador = await chromium.launch();
  const pagina = await navegador.newPage();
  /*  CHART.JS DE MENTIRA. El stub generico responde 204 al CDN, asi que sin
      esto la libreria no carga, renderEvo se va por la rama "no hay libreria"
      y la prueba mide el camino equivocado: quedaba en verde sin haber
      mirado nunca el grafico. Guarda lo que le pasan para poder revisarlo. */
  await pagina.addInitScript(() => {
    function Falso(ctx, cfg) { this.ctx = ctx; this.data = cfg && cfg.data; this.options = cfg && cfg.options;
      this.destroy = function () {}; this.update = function () {}; }
    Falso.register = function () {};
    window.Chart = Falso;
  });
  const errores = [];
  pagina.on('pageerror', e => errores.push(String(e)));
  /* El 500 de /api/cuadre-rojos lo pone esta misma prueba a proposito: el
     universo clientes/retail no se prueba aca. Contarlo como falla seria
     reprobar por el andamio. Cualquier OTRO error si cuenta. */
  pagina.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/status of 500/.test(t)) return;
    errores.push('console: ' + t);
  });
  pagina.on('requestfailed', r => errores.push('red: ' + r.url().slice(0, 90)));

  // genérico primero
  await pagina.route('**/*', async (ruta) => {
    const u = ruta.request().url();
    if (u.startsWith('http://local.test/')) {
      const rel = path.join(raiz, u.replace('http://local.test/', '').split('?')[0] || 'stocks-unificado.html');
      if (fs.existsSync(rel)) return ruta.fulfill({ path: path.resolve(rel) });
    }
    return ruta.fulfill({ status: 204, body: '' });   // CDN y demás: en blanco
  });
  // específicos después
  await pagina.route('**/data/planta.json', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(planta) }));
  await pagina.route('**/api/cuadre-rojos**', r =>
    r.fulfill({ status: 500, body: 'el universo clientes/retail no se prueba aca' }));
  await pagina.route('**/.auth/me', r =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ clientPrincipal: { userRoles: ['admin'], userDetails: 'prueba' } }) }));

  await pagina.goto('http://local.test/stocks-unificado.html', { waitUntil: 'domcontentloaded' });
  await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
  await pagina.waitForTimeout(600);

  console.log('=== el botón existe ===');
  const hayBoton = await pagina.locator('#seg-universo button[data-u="redtec"]').count();
  hayBoton === 1 ? ok('está el botón "Bodegas REDTEC"') : mal('no está el botón');

  console.log('\n=== se aprieta y carga ===');
  await pagina.locator('#seg-universo button[data-u="redtec"]').click();
  await pagina.waitForTimeout(2500);

  const visible = await pagina.locator('#bloque-bodegas').isVisible();
  visible ? ok('la tabla por bodega quedó visible') : mal('la tabla por bodega NO se ve');

  // el período por omisión, leído de la propia página
  const rango = await pagina.evaluate(() => { const r = rangoActual();
    return { desde: iso(r[0]), hasta: iso(r[1]) }; });
  console.log('  período en pantalla: ' + rango.desde + ' a ' + rango.hasta);

  console.log('\n=== los totales de pantalla contra el dato ===');
  const filaTotal = (await pagina.locator('#tbody-bodegas tr').last().innerText()).replace(/\s+/g, ' ');
  console.log('  fila TOTAL: ' + filaTotal);

  const esperado = (() => {
    let ini = 0, fin = 0, ent = 0, sal = 0;
    const prev = (() => { const d = new Date(rango.desde + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); })();
    /* la FILA TOTAL de la tabla sigue siendo indicador + referencial: la tabla
       muestra lo que SAP tiene, y el titular muestra el indicador. */
    planta.bodegas.forEach(b => {
      const i = saldoBodegaEn(b, prev), f = saldoBodegaEn(b, rango.hasta);
      let e = 0, s = 0;
      (b.dias || []).forEach(d => { if (d.dia >= rango.desde && d.dia <= rango.hasta) { e += Number(d.entradas) || 0; s += Number(d.salidas) || 0; } });
      if (i || f || e || s) { ini += i; fin += f; ent += e; sal += s; }
    });
    return { ini, fin, ent, sal };
  })();
  const fmt = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  for (const [k, v] of Object.entries({ 'saldo inicial': esperado.ini, 'entradas': esperado.ent, 'salidas': esperado.sal, 'saldo final': esperado.fin })) {
    filaTotal.includes(fmt(v)) ? ok(`el ${k} en pantalla es ${fmt(v)}`) : mal(`el ${k} deberia ser ${fmt(v)} y no aparece en la fila total`);
  }

  console.log('\n=== el titular es el indicador, no el total en SAP ===');
  /*  LA REGRESION QUE ESTO IMPIDE: la vista salio mostrando 17.979 donde el
   *  cockpit, el tablero y Marcelo muestran 12.511. */
  const ind = planta.bodegas.filter(b => b && b.indicador)
    .reduce((a, b) => a + saldoBodegaEn(b, rango.hasta), 0);
  const ref = planta.bodegas.filter(b => b && !b.indicador)
    .reduce((a, b) => a + saldoBodegaEn(b, rango.hasta), 0);
  const kpiTxt = (await pagina.locator('#kpis').innerText()).replace(/\s+/g, ' ');
  kpiTxt.includes(fmt(ind)) ? ok(`el KPI de cierre muestra el indicador (${fmt(ind)})`)
                            : mal(`el KPI no muestra el indicador ${fmt(ind)}`);
  kpiTxt.includes(fmt(ind + ref)) ? mal(`el KPI muestra el total en SAP (${fmt(ind + ref)}) en vez del indicador`)
                                  : ok(`no muestra el total en SAP (${fmt(ind + ref)}) como si fuera el indicador`);
  /iNDICADOR DE PLANTA/i.test(kpiTxt) ? ok('el KPI dice que es el indicador de planta')
                                      : mal('el KPI no declara que habla del indicador');

  console.log('\n=== el (i) explica que son movimientos y no pallets ===');
  /*  LA CONFUSION QUE ESTO EVITA: 326.480 entradas al lado de un stock de
   *  12.511 se lee como "entraron 326 mil pallets distintos". */
  const kpiHtml = await pagina.locator('#kpis').innerHTML();
  const conI = (kpiHtml.match(/kpi-i/g) || []).length;
  conI >= 2 ? ok(`hay (i) en los dos KPI de flujos (${conI})`) : mal(`faltan los (i): hay ${conI}`);
  const titulos = [...kpiHtml.matchAll(/class="ti ti-info-circle kpi-i"[^>]*title="([^"]*)"/g)].map(m => m[1]);
  titulos.length ? ok('el (i) lleva su explicacion en el title') : mal('el (i) no lleva texto');
  titulos.some(t => /MOVIMIENTOS/.test(t)) ? ok('dice que son MOVIMIENTOS') : mal('no dice que son movimientos');
  titulos.some(t => /no pallets distintos/i.test(t)) ? ok('y que no son pallets distintos') : mal('no aclara lo de pallets distintos');
  titulos.some(t => /inspecci|pintura|l[ií]nea/i.test(t)) ? ok('explica el recorrido por la linea de planta') : mal('no explica por que se multiplica');
  const kpiTexto = (await pagina.locator('#kpis').innerText()).replace(/\s+/g, ' ');
  /acumulado/.test(kpiTexto) ? mal('el subtitulo sigue diciendo "acumulado", que no dice de que')
                             : ok('el subtitulo ya no dice "acumulado"');
  /movimientos, no pallets distintos/.test(kpiTexto)
    ? ok('el subtitulo lo dice sin tener que pasar el mouse') : mal('el subtitulo no lo aclara');

  console.log('\n=== se declara que el referencial no suma ===');
  const notaRef = await pagina.locator('#nota-bodegas').innerText().catch(() => '');
  /INDICADOR DE PLANTA/.test(notaRef) && notaRef.includes(fmt(ref))
    ? ok('el aviso explica el titular y nombra los ' + fmt(ref) + ' referenciales')
    : mal('el aviso no explica la diferencia entre el titular y la tabla');

  console.log('\n=== la descomposicion desglosa por planta ===');
  const dec = (await pagina.locator('#decomp').innerText()).replace(/\s+/g, ' ');
  /de los cuales/i.test(dec) ? ok('hay un rotulo que dice que son partes del total')
                             : mal('no se distingue el reparto del cuadre: se puede leer como renglones nuevos');
  const plantas = planta.bodegas.filter(b => b && b.indicador)
    .reduce((m, b) => { const k = (b.nombre || '').split(/\s+/)[0];
      m[k] = (m[k] || 0) + saldoBodegaEn(b, rango.hasta); return m; }, {});
  const nombres = Object.keys(plantas);
  nombres.length >= 2 ? ok('hay ' + nombres.length + ' plantas en el dato: ' + nombres.join(', '))
                      : ok('(el dato trae una sola planta)');
  let bien = 0;
  nombres.forEach(k => { if (dec.includes(k) && dec.includes(fmt(plantas[k]))) bien++;
    else mal(`falta ${k} con ${fmt(plantas[k])} en la descomposicion`); });
  bien === nombres.length ? ok('cada planta aparece con su saldo') : null;
  const sumaP = Object.values(plantas).reduce((a, b) => a + b, 0);
  dec.includes(fmt(sumaP)) ? ok(`y el total (${fmt(sumaP)}) sigue arriba`) : mal('el saldo final desaparecio');

  console.log('\n=== los subtotales separan el indicador ===');
  const cuerpo = (await pagina.locator('#tbody-bodegas').innerText()).replace(/\s+/g, ' ');
  cuerpo.includes('INDICADOR DE PLANTA') ? ok('hay grupo "Indicador de planta"') : mal('falta el grupo del indicador');
  /REFERENCIAL/i.test(cuerpo) ? ok('hay grupo referencial, declarado como que no suma') : mal('falta el grupo referencial');

  console.log('\n=== el cuadre del período en los KPIs ===');
  const kpis = (await pagina.locator('#kpis').innerText()).replace(/\s+/g, ' ');
  console.log('  ' + kpis.slice(0, 260));
  kpis.includes('—') ? mal('algún KPI quedó en raya: falta un saldo') : ok('ningún KPI quedó en raya');
  kpis.includes('ubicación de sistema') ? mal('el KPI dice "incluye ubicación de sistema", que es de retail, no de REDTEC') : ok('no habla de ubicación de sistema');

  console.log('\n=== se declara lo que no es firme ===');
  const nota = await pagina.locator('#nota-bodegas').innerText().catch(() => '');
  if (planta.cierreFirme && rango.hasta > planta.cierreFirme) {
    nota.includes('firme') ? ok('declara que el último día no es cierre firme') : mal('el rango pasa del cierre firme y no lo declara');
  } else ok('(el rango no pasa del cierre firme: no corresponde el aviso)');

  console.log('\n=== volver a Clientes no deja la tabla pegada ===');
  await pagina.locator('#seg-universo button[data-u="clientes"]').click();
  await pagina.waitForTimeout(1200);
  (await pagina.locator('#bloque-bodegas').isVisible())
    ? mal('la tabla de bodegas sigue visible en el universo Clientes')
    : ok('la tabla de bodegas se esconde al volver a Clientes');

  console.log('\n=== ronda 2: un rango que SI pasa del cierre firme ===');
  /*  La vista guarda en sessionStorage: sin vaciarlo, la segunda ronda lee
      los numeros de la primera y "pasa" sin haber probado nada. */
  await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
  await pagina.locator('#seg-universo button[data-u="redtec"]').click();
  await pagina.waitForTimeout(800);
  const hoyISO = new Date().toISOString().slice(0, 10);
  await pagina.evaluate((h) => { rgFijar(h.slice(0,8)+'01', h, true); }, hoyISO);
  await pagina.waitForTimeout(2500);
  const r2 = await pagina.evaluate(() => { const r = rangoActual(); return { desde: iso(r[0]), hasta: iso(r[1]) }; });
  console.log('  período: ' + r2.desde + ' a ' + r2.hasta + ' · cierre firme: ' + planta.cierreFirme);
  const nota2 = await pagina.locator('#nota-bodegas').innerText().catch(() => '');
  console.log('  aviso: ' + (nota2 || '(ninguno)').slice(0, 170));
  if (r2.hasta > planta.cierreFirme) {
    /^.*firme/.test(nota2) ? ok('declara que el último día no es cierre firme') : mal('el rango pasa del cierre firme y NO lo declara');
  } else {
    ok('(el rango sigue sin pasar del cierre firme; el aviso no corresponde)');
  }
  const vis2 = await pagina.locator('#bloque-bodegas').isVisible();
  vis2 ? ok('la tabla sigue visible tras cambiar el período') : mal('la tabla desapareció al cambiar el período');

  console.log('\n=== ronda 3: el aviso de serie corrida ===');
  /*  El dato real tiene saldos negativos (imposibles) hasta el 5-dic-2026.
      Tres cosas tienen que pasar: que el aviso salga cuando el periodo los
      toca, que NO salga cuando el periodo es posterior, y que no aparezca
      nunca en clientes/retail, que no salen de planta.json. */
  const corr = (() => {
    let ult = null;
    (planta.bodegas || []).filter(b => b && b.indicador).forEach(b =>
      (b.dias || []).forEach(d => {
        if (d && d.dia && d.cierre !== null && d.cierre !== undefined && d.cierre < 0 && (!ult || d.dia > ult)) ult = d.dia;
      }));
    return ult;
  })();
  if (!corr) { ok('(el dato no tiene saldos negativos: no corresponde el aviso)'); }
  else {
    console.log('  ultimo saldo negativo en el dato: ' + corr);
    await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
    await pagina.locator('#seg-universo button[data-u="redtec"]').click();
    await pagina.waitForTimeout(600);
    // (a) un periodo que SI toca el tramo corrido
    await pagina.evaluate((c) => { rgFijar('2026-01-01', c, true); }, corr);
    await pagina.waitForTimeout(2200);
    const av = await pagina.locator('#aviso-serie');
    (await av.isVisible()) ? ok('con el periodo sobre el tramo corrido, el aviso SE VE') : mal('el aviso no aparece donde la serie esta corrida');
    const txt = (await av.innerText().catch(() => '')).replace(/\s+/g, ' ');
    console.log('  aviso: ' + txt.slice(0, 210));
    /no est[aá]n medidos/i.test(txt) ? ok('dice que los saldos NO estan medidos') : mal('el aviso no dice lo esencial');
    /v[aá]lidas/i.test(txt) ? ok('y rescata los flujos') : mal('no aclara que los flujos sirven');
    // (b) un periodo POSTERIOR al tramo corrido: no corresponde el aviso
    const sig = (() => { const d = new Date(corr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); })();
    if (sig <= planta.cierreFirme) {
      await pagina.evaluate((a) => { rgFijar(a[0], a[1], true); }, [sig, planta.cierreFirme]);
      await pagina.waitForTimeout(2200);
      (await pagina.locator('#aviso-serie').isVisible())
        ? mal('el aviso sigue saliendo en un periodo donde la serie ya esta medida')
        : ok('en un periodo posterior al tramo, el aviso NO sale');
    } else ok('(no hay periodo posterior al tramo dentro del cierre firme)');
    // (c) nunca en clientes
    await pagina.locator('#seg-universo button[data-u="clientes"]').click();
    await pagina.waitForTimeout(1200);
    (await pagina.locator('#aviso-serie').isVisible())
      ? mal('el aviso de planta aparece en el universo Clientes')
      : ok('no aparece en Clientes, que no sale de planta.json');
  }

  console.log('\n=== ronda 4: la evolucion, el neto y el detalle del mes ===');
  await pagina.evaluate(() => { try { sessionStorage.clear(); } catch (e) {} });
  await pagina.locator('#seg-universo button[data-u="redtec"]').click();
  await pagina.waitForTimeout(2500);

  /* (a) LA EVOLUCION TIENE QUE DIBUJARSE EN REDTEC. Este es el defecto que
     se escapo dos veces: el universo trae sus meses con saldo y la pantalla
     decia "sin saldos para graficar". */
  const hayFilas = await pagina.evaluate(() => (datos.redtec || []).some(r => r.saldoFinal !== null && r.saldoFinal !== undefined));
  if (!hayFilas) ok('(el dato de prueba no trae saldos: no corresponde graficar)');
  else {
    const vis = await pagina.evaluate(() => { const c = document.getElementById('chart-evo'); return !!c && c.style.display !== 'none'; });
    vis ? ok('el grafico de evolucion esta visible en REDTEC') : mal('hay saldos y el grafico de evolucion esta escondido');
    const avi = await pagina.evaluate(() => (document.getElementById('chart-evo-aviso-saldos') || {}).innerText || '');
    avi ? mal('sale el aviso "sin saldos" con saldos presentes: ' + avi.slice(0, 70)) : ok('no sale el aviso de "sin saldos"');
    const hint = await pagina.evaluate(() => (document.getElementById('evo-hint') || {}).textContent || '');
    /redtec|planta/i.test(hint) ? ok('el subtitulo nombra el universo correcto: "' + hint + '"')
                                : mal('el subtitulo dice "' + hint + '": esta graficando otro universo');
    /*  Y LOS DATOS SON LOS DE REDTEC. Un rotulo correcto sobre la serie
        equivocada es peor que un grafico vacio: se ve bien y miente. */
    const serie = await pagina.evaluate(() => {
      if (!window.chartEvo || !chartEvo.data) return null;
      return { dibujado: (chartEvo.data.datasets[0] || {}).data,
               esperado: (datos.redtec || []).map(r => r.saldoFinal),
               deClientes: (datos.clientes || []).map(r => r.saldoFinal) };
    });
    if (!serie) mal('no se pudo leer la serie dibujada');
    else {
      JSON.stringify(serie.dibujado) === JSON.stringify(serie.esperado)
        ? ok('la serie dibujada es la de REDTEC, valor por valor')
        : mal('la serie dibujada NO es la de REDTEC: dibuja ' + JSON.stringify(serie.dibujado || []).slice(0, 60));
      serie.deClientes.length && JSON.stringify(serie.dibujado) === JSON.stringify(serie.deClientes)
        ? mal('esta dibujando la serie de CLIENTES con la etiqueta de REDTEC') : null;
    }
  }

  /* (b) EL NETO. Dos barras que se cancelan no se leen; una barra por mes si. */
  const neto = await pagina.evaluate(() => {
    if (!window.chartFlujos) return null;
    const ds = chartFlujos.data.datasets;
    return { series: ds.length, label: ds[0] && ds[0].label, datos: ds[0] && ds[0].data.slice(0, 3) };
  });
  if (!neto) mal('no se construyo el grafico de flujos');
  else {
    neto.series === 1 ? ok('el grafico de flujos tiene UNA serie (el neto), no una por concepto')
                      : mal('tiene ' + neto.series + ' series: volvio a ser entradas/salidas apiladas');
    /neto/i.test(neto.label || '') ? ok('la serie se llama "' + neto.label + '"') : mal('la serie no se llama neto');
  }
  const tit = await pagina.evaluate(() => {
    const t = [...document.querySelectorAll('.card-title')].map(e => e.textContent).join(' | ');
    return t;
  });
  /Flujo neto/i.test(tit) ? ok('el cuadro se titula "Flujo neto por mes"') : mal('el titulo sigue diciendo entradas y salidas');

  /* (c) EL DETALLE DEL MES trae el reparto por planta */
  const det = await pagina.evaluate(async () => {
    const s = serieActiva();
    if (!s.length) return null;
    abrirMes(s.length - 1);
    await new Promise(r => setTimeout(r, 300));
    return { txt: (document.getElementById('mdl-body') || {}).innerText || '',
             porPlanta: s[s.length - 1].porPlanta || [] };
  });
  if (!det) mal('no hay serie para abrir el detalle');
  else if (!det.porPlanta.length) ok('(el mes no trae reparto por planta)');
  else {
    const limpio = det.txt.replace(/\s+/g, ' ');
    /de los cuales/i.test(limpio) ? ok('el detalle del mes trae el rotulo del reparto') : mal('el detalle del mes NO muestra el reparto por planta');
    let bien = 0;
    det.porPlanta.forEach(x => { if (limpio.includes(x.planta) && limpio.includes(fmt(x.saldo))) bien++;
      else mal(`en el detalle falta ${x.planta} con ${fmt(x.saldo)}`); });
    bien === det.porPlanta.length ? ok('y cada planta con su saldo del mes') : null;
  }
  await pagina.evaluate(() => { const m = document.getElementById('mdl'); if (m) m.classList.remove('show'); });

  /* (d) LA CACHE CADUCA y el rotulo dice de cuando es */
  const badge = await pagina.evaluate(() => (document.getElementById('status') || document.querySelector('.status-pill') || {}).innerText || '');
  const caduca = await pagina.evaluate(async () => {
    const k = Object.keys(sessionStorage).find(x => x.startsWith('uniStock_'));
    if (!k) return 'sin cache';
    const v = JSON.parse(sessionStorage.getItem(k));
    v.guardado = new Date(Date.now() - 60 * 60000).toISOString();   // una hora
    v.datos = { clientes: [], retail: [], redtec: [] };             // vacio: si la usa, se nota
    sessionStorage.setItem(k, JSON.stringify(v));
    return 'puesta';
  });
  if (caduca !== 'puesta') ok('(no hay entrada de cache que envejecer)');
  else {
    await pagina.locator('#seg-universo button[data-u="clientes"]').click();
    await pagina.waitForTimeout(600);
    await pagina.locator('#seg-universo button[data-u="redtec"]').click();
    await pagina.waitForTimeout(2500);
    const filas = await pagina.evaluate(() => (datos.redtec || []).length);
    filas > 0 ? ok('una cache de una hora NO se usa: se vuelve a pedir el dato')
              : mal('se sirvio una cache de una hora: la pantalla mostraria datos viejos sin avisar');
  }

  console.log('\n=== ronda 5: el KPI no medido y el enlace al calendario ===');
  await pagina.evaluate(() => { try { sessionStorage.clear(); } catch (e) {} });
  await pagina.locator('#seg-universo button[data-u="redtec"]').click();
  await pagina.waitForTimeout(2500);
  /*  EL NUMERO MALO NO PUEDE TENER CARA DE BUENO. El saldo inicial del anio
      sale de la apertura despejada; el aviso de arriba lo declara, pero si
      el KPI se ve igual que los demas nadie lo nota. */
  const kpi = await pagina.evaluate(() => {
    const t = [...document.querySelectorAll('#kpis > div')];
    return t.map(e => ({ txt: (e.innerText || '').replace(/\n/g, ' / '),
                         dudoso: e.classList.contains('kpi-dudoso'),
                         warn: !!e.querySelector('.kpi-i-warn'),
                         titulo: (e.querySelector('.kpi-i-warn') || {}).title || '' }));
  });
  const ini = kpi[0] || {}, varia = kpi[2] || {};
  ini.dudoso ? ok('el saldo inicial del anio sale marcado como no medido') : mal('el saldo inicial NO esta marcado: se lee como un dato medido');
  ini.warn ? ok('y trae el triangulo con el motivo') : mal('no hay senal visible en el KPI');
  /no est[aá] medido/i.test(ini.titulo) ? ok('el motivo lo dice: "' + ini.titulo.slice(0, 60) + '…"') : mal('el tooltip no explica por que');
  /no medido/i.test(ini.txt) ? ok('y el subtitulo tambien, para quien no pasa el mouse') : mal('sin mouse no se entera');
  varia.dudoso ? ok('la variacion hereda la duda (se calcula con ese saldo)') : mal('la variacion no esta marcada aunque usa un saldo no medido');
  const finKpi = kpi[1] || {};
  finKpi.dudoso ? mal('el saldo FINAL esta marcado, y ese si esta medido') : ok('el saldo final NO se marca: ese si esta medido');

  /*  Y EL ENLACE AL CALENDARIO LLEVA EL CONTEXTO. Sin esto cada vista abre
      en su propio periodo y comparar las dos da numeros distintos del mismo
      dato. */
  const href = await pagina.evaluate(() => (document.getElementById('ir-calendario') || {}).getAttribute('href'));
  if (!href) mal('no existe el enlace al calendario');
  else {
    /u=redtec/.test(href) ? ok('el enlace lleva el universo') : mal('el enlace no lleva el universo: ' + href);
    /mes=\d{4}-\d{2}/.test(href) ? ok('y el mes que se esta mirando: ' + href) : mal('el enlace no lleva el mes: ' + href);
  }

  /*  EL AVISO DE LA SERIE VA AL PIE, NO ARRIBA (30-12-2026). Desde que el
      titular muestra el numero que cuadra con el informe, el aviso dejo de
      ser una correccion urgente. Se comprueba la POSICION, no solo que
      exista: arriba del KPI vuelve a gritar sobre un numero correcto.     */
  console.log('\n=== el aviso de la serie, al pie ===');
  if (!corr) ok('(el dato no tiene saldos negativos: no corresponde el aviso)');
  else {
    await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
    await pagina.locator('#seg-universo button[data-u="redtec"]').click();
    await pagina.waitForTimeout(600);
    await pagina.evaluate((c) => { rgFijar('2026-01-01', c, true); }, corr);
    await pagina.waitForTimeout(2200);
    const posAviso = await pagina.evaluate(() => {
      const a = document.getElementById('aviso-serie');
      const k = document.getElementById('kpis');
      if (!a || !k) return null;
      /* Node.DOCUMENT_POSITION_FOLLOWING = 4: el aviso viene DESPUES de los KPI */
      return { visible: a.offsetParent !== null, despues: !!(k.compareDocumentPosition(a) & 4),
               disp: getComputedStyle(a).display, txt: (a.textContent || '').trim() };
    });
    if (!posAviso) mal('no existe el bloque del aviso o el de los KPI');
    else {
      posAviso.visible ? ok('el aviso se ve donde la serie esta corrida')
                       : mal('el aviso no se ve (display=' + posAviso.disp + ')');
      posAviso.despues ? ok('y va DEBAJO de los KPI, no encima') : mal('el aviso sigue arriba de los KPI');
      /congelad/i.test(posAviso.txt) ? ok('dice que los cierres publicados quedan congelados')
                                     : mal('el aviso no menciona que la historia ya no se recalcula');
    }
  }

  /*  LA NOTA DEL DESCUADRE. El dato real todavia no trae `medido`, asi que
      se inyecta en una bodega del indicador, en la fecha EXACTA del cierre
      que la vista mira, y se exige que la pantalla diga cuanto mide SAP SIN
      mover el titular. Eso es lo que se decidio el 30-12 contra el informe
      de Marcelo: grande el numero que cuadra con el, chico el de SAP.     */
  console.log('\n=== la nota del descuadre, sin tocar el titular ===');
  await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
  await pagina.reload({ waitUntil: 'domcontentloaded' });
  await pagina.waitForTimeout(600);
  await pagina.locator('#seg-universo button[data-u="redtec"]').click();
  await pagina.waitForTimeout(2500);
  /* el titular ANTES de inyectar nada, con el periodo por omision */
  const leerFin = () => pagina.evaluate(() => {
    const c = document.querySelectorAll('#kpis > div')[1];
    if (!c) return null;
    return { val: (c.querySelector('.kpi-val') || {}).textContent || '',
             sub: (c.querySelector('.kpi-sub') || {}).textContent || '',
             tips: Array.prototype.map.call(c.querySelectorAll('.kpi-i'), i => i.getAttribute('title') || '').join(' | ') };
  });
  const finAntes = await leerFin();
  const conMedido = JSON.parse(JSON.stringify(planta));
  const bInd = (conMedido.bodegas || []).filter(b => b && b.indicador)[0];
  if (!finAntes || !bInd) mal('no se pudo leer el KPI del saldo final o el dato no tiene bodegas del indicador');
  else {
    const saldoBod = saldoBodegaEn(bInd, rango.hasta);
    const yaEsta = (bInd.dias || []).filter(d => d.dia === rango.hasta)[0];
    if (yaEsta) yaEsta.medido = saldoBod + 544;
    else {
      bInd.dias.push({ dia: rango.hasta, cierre: saldoBod, medido: saldoBod + 544,
                       entradas: 0, salidas: 0, neto: 0, apertura: saldoBod });
      bInd.dias.sort((x, y) => (x.dia < y.dia ? -1 : x.dia > y.dia ? 1 : 0));
    }
    await pagina.route('**/data/planta.json', r =>
      r.fulfill({ contentType: 'application/json', body: JSON.stringify(conMedido) }));
    await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
    await pagina.reload({ waitUntil: 'domcontentloaded' });
    await pagina.waitForTimeout(600);
    await pagina.locator('#seg-universo button[data-u="redtec"]').click();
    await pagina.waitForTimeout(2500);
    const finDespues = await leerFin();
    if (!finDespues) mal('no se encontro el KPI del saldo final tras inyectar la medicion');
    else {
      /*  EL TITULAR NO SE MUEVE: pisarlo con el de SAP es exactamente el
          defecto que se corrigio el 30-12. */
      finDespues.val.trim() === finAntes.val.trim()
        ? ok('el titular no se movio: sigue en ' + finDespues.val.trim())
        : mal('el titular cambio de ' + finAntes.val.trim() + ' a ' + finDespues.val.trim());
      /SAP mide/.test(finDespues.sub) ? ok('el subtitulo dice cuanto mide SAP: "' + finDespues.sub.trim() + '"')
                                      : mal('el subtitulo no declara la medicion de SAP: "' + finDespues.sub.trim() + '"');
      /\+544/.test(finDespues.sub) ? ok('y la diferencia, con signo') : mal('el subtitulo no trae la diferencia');
      /informe diario/.test(finDespues.tips) ? ok('y el tooltip explica contra que cuadra el titular')
                                             : mal('ningun tooltip explica el descuadre');
      /SAP mide/.test(finAntes.sub) ? mal('la nota salia ya ANTES de inyectar el descuadre') : ok('y sin descuadre la nota no sale');
    }
  }

  console.log('\n=== errores de JavaScript ===');
  errores.length ? errores.slice(0, 6).forEach(e => mal('JS: ' + e.slice(0, 200))) : ok('ninguno');

  await navegador.close();
  console.log('\n' + (fallas ? fallas + ' falla(s).' : 'La página hace lo que dice.'));
  process.exit(fallas ? 1 : 0);
})();
