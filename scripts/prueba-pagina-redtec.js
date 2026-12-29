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

  console.log('\n=== errores de JavaScript ===');
  errores.length ? errores.slice(0, 6).forEach(e => mal('JS: ' + e.slice(0, 200))) : ok('ninguno');

  await navegador.close();
  console.log('\n' + (fallas ? fallas + ' falla(s).' : 'La página hace lo que dice.'));
  process.exit(fallas ? 1 : 0);
})();
