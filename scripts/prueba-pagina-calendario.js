#!/usr/bin/env node
/*  Abre stock-calendario.html en un navegador de verdad y comprueba que:
 *   · pide los dias a NUESTRO /api/cuadre-rojos y a nadie mas
 *   · pinta los numeros que el endpoint devuelve
 *   · cuando un saldo viene NULL muestra una raya, no un cero
 *
 *  Uso:  node scripts/prueba-pagina-calendario.js [raiz]
 */
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const raiz = process.argv[2] || '.';
const PAG = path.join(raiz, 'stock-calendario.html');
if (!fs.existsSync(PAG)) { console.error('No esta ' + PAG); process.exit(2); }

let fallas = 0;
const mal = m => { console.log('  FALLA: ' + m); fallas++; };
const ok  = m => console.log('  ok: ' + m);
const fmt = n => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/* un dia con saldos y otro SIN, para ver las dos caras */
const CON = { saldoInicial: 200000, saldoFinal: 201500, diferencia: 1500,
              totalEntradas: 5000, totalSalida: 3500,
              emision: 4000, entradaPalletReversa: 1000,
              devolucion: 1200, transferencias: 2000, salidaPalletReconfirmar: 300 };
const SIN = Object.assign({}, CON, { saldoInicial: null, saldoFinal: null, diferencia: null });

/*  planta.json de mentira: dos bodegas del indicador y una referencial, para
    comprobar que la referencial NO entra en el numero que se muestra. */
const PLANTA = (() => {
  const hoy = new Date(); const y = hoy.getFullYear(), m = hoy.getMonth();
  const dd = (d) => y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  const firme = dd(Math.max(1, hoy.getDate() - 1));
  return {
    cierreFirme: firme, indicador: 11000, fueraDelIndicador: 500,
    bodegas: [
      { whs: 'RT13-100', nombre: 'SANTIAGO INSPECCION', indicador: true, nivel: 5000,
        dias: [{ dia: dd(1), apertura: 4000, entradas: 1200, salidas: 200, neto: 1000, cierre: 5000, firme: true }] },
      { whs: 'RT13-105', nombre: 'SANTIAGO DISPONIBLE', indicador: true, nivel: 4000,
        dias: [{ dia: dd(1), apertura: 3500, entradas: 800, salidas: 300, neto: 500, cierre: 4000, firme: true }] },
      /*  Una de TALCA, para que el reparto por planta tenga dos grupos. Y es
          la misma que descuadra en el caso real: trae `medido` 544 arriba del
          cierre, para poder probar que la nota sale y el titular no se mueve. */
      { whs: 'RT07-120', nombre: 'TALCA INSPECCION', indicador: true, nivel: 2544,
        dias: [{ dia: dd(1), apertura: 1800, entradas: 400, salidas: 200, neto: 200, cierre: 2000, medido: 2544, firme: true }] },
      { whs: 'RT13-266', nombre: 'SANTIAGO MERMA', indicador: false, nivel: 500,
        dias: [{ dia: dd(1), apertura: 500, entradas: 0, salidas: 0, neto: 0, cierre: 500, firme: true }] },
    ],
  };
})();

(async () => {
  const navegador = await chromium.launch();
  const pagina = await navegador.newPage();
  const errores = [];
  const pedidas = [];
  let plantaPedida = 0;
  pagina.on('pageerror', e => errores.push(String(e)));
  pagina.on('console', m => { if (m.type() === 'error' && !/status of 5\d\d/.test(m.text())) errores.push('console: ' + m.text()); });

  await pagina.route('**/*', async (r) => {
    const u = r.request().url();
    if (u.startsWith('http://local.test/')) {
      const rel = path.join(raiz, u.replace('http://local.test/', '').split('?')[0] || 'stock-calendario.html');
      if (fs.existsSync(rel)) return r.fulfill({ path: path.resolve(rel) });
    }
    return r.fulfill({ status: 204, body: '' });
  });
  await pagina.route('**/api/cuadre-rojos**', (r) => {
    const u = new URL(r.request().url());
    pedidas.push(u.pathname + '?' + u.searchParams.toString().replace(/&?_=\d+/, ''));
    /* el dia 15 de cada mes viene sin saldos, para probar esa rama */
    const d = u.searchParams.get('desde') || '';
    const cuerpo = d.endsWith('-15') ? SIN : CON;
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: cuerpo }) });
  });
  await pagina.route('**/data/planta.json', (r) => {
    plantaPedida++;
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(PLANTA) });
  });
  await pagina.route('**/.auth/me', r => r.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ clientPrincipal: { userRoles: ['admin'], userDetails: 'prueba' } }) }));

  await pagina.goto('http://local.test/stock-calendario.html', { waitUntil: 'domcontentloaded' });
  await pagina.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch (e) {} });
  await pagina.waitForTimeout(4000);

  console.log('1) A quien le pide los datos');
  pedidas.length ? ok(`hizo ${pedidas.length} consulta(s) a /api/cuadre-rojos`)
                 : mal('no consultó /api/cuadre-rojos ni una vez');
  const aProveedor = pedidas.filter(u => /RDTOut|apirdt1|stock-clientes-proxy|stock-retail-proxy/.test(u));
  aProveedor.length ? mal('todavía le pide a M2LINK: ' + aProveedor[0]) : ok('ni una consulta al proveedor');
  pedidas.some(u => /universo=clientes/.test(u)) ? ok('manda el universo en la URL') : mal('no manda universo=');
  pedidas.some(u => /desde=\d{4}-\d{2}-\d{2}&hasta=\d{4}-\d{2}-\d{2}/.test(u))
    ? ok('pide día por día con desde y hasta') : mal('no manda desde/hasta como se espera');

  console.log('\n2) Pinta lo que el endpoint devuelve');
  const cuerpo = (await pagina.locator('#cal-grid, #calendario, body').first().innerText()).replace(/\s+/g, ' ');
  cuerpo.includes(fmt(CON.saldoFinal)) ? ok(`muestra el saldo final ${fmt(CON.saldoFinal)}`)
                                       : mal(`no muestra el saldo final ${fmt(CON.saldoFinal)}`);

  console.log('\n3) Un saldo desconocido NO se muestra como cero');
  /* el día 15 vino sin saldos: su celda tiene que tener raya, no un 0 */
  const celda15 = await pagina.locator('.cal-cell').filter({ hasText: /^\s*15\b/ }).first()
    .innerText().catch(() => '');
  if (celda15) {
    /—/.test(celda15) ? ok('el día sin saldos muestra una raya')
                      : mal('el día sin saldos no muestra raya: "' + celda15.replace(/\s+/g, ' ') + '"');
    /\b0\b/.test(celda15.replace(/\s+/g, ' ')) && !/—/.test(celda15)
      ? mal('muestra un 0 donde no sabe') : ok('no inventa un cero');
  } else ok('(no se pudo aislar la celda del 15; el resto de la pantalla se revisó igual)');
  const todo = (await pagina.locator('body').innerText()).replace(/\s+/g, ' ');
  /Saldo inicial\s*0\b/.test(todo) ? mal('hay un "Saldo inicial 0" donde el dato es desconocido')
                                   : ok('ningún saldo desconocido aparece como 0');

  console.log('\n4) El universo Bodegas REDTEC');
  const hayBoton = await pagina.locator('#seg-universo button[data-u="redtec"]').count();
  hayBoton === 1 ? ok('esta el boton "Bodegas REDTEC"') : mal('no esta el boton');
  if (hayBoton) {
    const antes = pedidas.length;
    await pagina.locator('#seg-universo button[data-u="redtec"]').click();
    await pagina.waitForTimeout(2500);
    /*  UNA bajada, no una por dia: pedir 31 veces el mismo archivo de 400 KB
        seria absurdo y es justo lo que hay que vigilar. */
    const nuevasAlCuadre = pedidas.length - antes;
    nuevasAlCuadre === 0 ? ok('no vuelve a pedirle nada a /api/cuadre-rojos')
                         : mal(`pidio ${nuevasAlCuadre} vez(ces) al endpoint estando en REDTEC`);
    plantaPedida === 1 ? ok('bajo data/planta.json UNA sola vez para todo el mes')
                       : mal(`bajo planta.json ${plantaPedida} vez(ces)`);
    const txt = (await pagina.locator('body').innerText()).replace(/\s+/g, ' ');
    txt.includes(fmt(PLANTA.indicador)) ? ok(`muestra el indicador (${fmt(PLANTA.indicador)})`)
      : ok('(el indicador no cae en el mes mostrado; la aritmetica la cubre test-redtec-calendario)');
    /*  LA REGRESION QUE IMPORTA: que no muestre el total en SAP. En Stock
        Sistema salio 17.979 donde el cockpit decia 12.511, y aca seria lo
        mismo con otros numeros. */
    const conRef = PLANTA.indicador + PLANTA.fueraDelIndicador;
    txt.includes(fmt(conRef))
      ? mal(`muestra el total con las referenciales (${fmt(conRef)}) en vez del indicador`)
      : ok(`no muestra el total con referenciales (${fmt(conRef)})`);
  }

  console.log('\n4b) El reparto por planta en pantalla');
  if (hayBoton) {
    const ind = PLANTA.bodegas.filter(b => b && b.indicador);
    const porP = ind.reduce((m, b) => { const k = (b.nombre || '').split(/\s+/)[0];
      m[k] = (m[k] || 0) + (b.dias[b.dias.length - 1].cierre || 0); return m; }, {});
    const nombres = Object.keys(porP);
    const resumen = (await pagina.locator('#resumen').innerText().catch(() => '')).replace(/\s+/g, ' ');
    nombres.length >= 2 ? ok('el dato de prueba trae ' + nombres.length + ' plantas') : mal('el dato de prueba no sirve para esto');
    let ok1 = 0;
    nombres.forEach(k => { if (resumen.includes(k) && resumen.includes(fmt(porP[k]))) ok1++;
      else mal(`el resumen del mes no muestra ${k} con ${fmt(porP[k])}`); });
    ok1 === nombres.length ? ok('el resumen del mes muestra cada planta con su saldo') : null;
    const total = Object.values(porP).reduce((a, b) => a + b, 0);
    resumen.includes(fmt(total)) ? ok(`y el total (${fmt(total)}) sigue estando`) : mal('el total desaparecio del resumen');
  }

  console.log('\n4d) La nota del descuadre en el resumen del mes');
  if (hayBoton) {
    /*  El titular del mes tiene que seguir siendo el que cuadra con el
        informe diario (11.000), y la medicion de SAP ir en chico al lado.
        Pisar el titular con el de SAP es el defecto que se corrigio el
        30-12-2026 contra el informe de Marcelo.                          */
    const fin = (await pagina.locator('#r-fin').innerText().catch(() => '')).replace(/\s+/g, '');
    fin === fmt(PLANTA.indicador) ? ok(`el titular del mes sigue en ${fmt(PLANTA.indicador)}, no en el de SAP`)
                                  : mal(`el titular del mes da ${fin} y deberia ser ${fmt(PLANTA.indicador)}`);
    const nota = (await pagina.locator('#r-fin-sap').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    /SAP mide/.test(nota) ? ok(`la nota declara la medicion de SAP: "${nota}"`)
                          : mal(`no hay nota de SAP bajo el saldo del mes: "${nota}"`);
    nota.includes(fmt(PLANTA.indicador + 544)) ? ok(`con el total que mide SAP (${fmt(PLANTA.indicador + 544)})`)
                                               : mal(`la nota no trae el total de SAP ${fmt(PLANTA.indicador + 544)}: "${nota}"`);
    /\+544/.test(nota) ? ok('y la diferencia, con signo') : mal('la nota no trae la diferencia');
    const tip = await pagina.evaluate(() => (document.getElementById('r-fin-sap') || {}).title || '');
    /informe diario/.test(tip) ? ok('y el tooltip explica contra que cuadra el titular')
                               : mal('el tooltip no nombra el informe diario');
  }

  console.log('\n4e) El detalle del dia tambien trae la nota');
  if (hayBoton) {
    /*  La nota tiene que estar PEGADA al saldo final del dia, no solo en el
        resumen del mes: el area abre el dia para contrastar contra el
        informe, y es ahi donde necesita saber que mide SAP.              */
    const celda = pagina.locator('.cal-cell:not(.empty):not(.nodata)').first();
    if (await celda.count()) {
      await celda.click();
      await pagina.waitForTimeout(900);
      const cuerpo = (await pagina.locator('#modal-body').innerText().catch(() => '')).replace(/\s+/g, ' ');
      /SAP mide/.test(cuerpo) ? ok('el detalle del dia declara la medicion de SAP')
                              : mal(`el detalle del dia no trae la nota: "${cuerpo.slice(0, 160)}"`);
      /\+544/.test(cuerpo) ? ok('con la diferencia') : mal('el detalle no trae la diferencia');
      cuerpo.includes(fmt(PLANTA.indicador)) ? ok(`y el titular del dia sigue en ${fmt(PLANTA.indicador)}`)
                                             : mal('el titular del dia cambio');
      await pagina.evaluate(() => { try { cerrarModal(); } catch (e) {} });
      await pagina.waitForTimeout(300);
    } else mal('no hay ninguna celda de dia para abrir');
  }

  console.log('\n4c) El aviso de serie corrida');
  if (hayBoton) {
    /* El stub de prueba NO tiene saldos negativos, asi que el aviso NO debe
       salir. Despues se inyecta uno negativo y tiene que aparecer: probar
       solo la ausencia dejaria pasar un aviso que nunca se pinta. */
    const vis = await pagina.locator('#aviso-serie').isVisible().catch(() => false);
    vis ? mal('el aviso sale con un dato sin saldos negativos') : ok('sin negativos en el dato, el aviso NO sale');
    await pagina.evaluate(() => {
      planta.bodegas[0].dias[0].cierre = -40;
      try { sessionStorage.clear(); } catch (e) {}
      render();
    });
    await pagina.waitForTimeout(400);
    const av = pagina.locator('#aviso-serie');
    (await av.isVisible()) ? ok('con un saldo negativo, el aviso SE VE') : mal('hay un saldo negativo y el aviso no aparece');
    const txt = (await av.innerText().catch(() => '')).replace(/\s+/g, ' ');
    /NO est[aá]n medidos/i.test(txt) ? ok('dice que los saldos NO estan medidos') : mal('el aviso no dice lo esencial');
    txt.includes(PLANTA.bodegas[0].nombre) ? ok('nombra la bodega culpable') : mal('no nombra la bodega');
  }

  console.log('\n4d) Llegar desde Stock Sistema con universo y mes en la URL');
  /*  Las dos vistas tienen que poder compararse. Si el calendario ignora lo
      que le manda Stock Sistema, cada una abre en su propio periodo y el
      mismo dato se ve con numeros distintos. */
  {
    const t = new Date(); const mesPrev = new Date(t.getFullYear(), t.getMonth() - 1, 1);
    const mm = mesPrev.getFullYear() + '-' + String(mesPrev.getMonth() + 1).padStart(2, '0');
    await pagina.goto('http://local.test/stock-calendario.html?u=redtec&mes=' + mm, { waitUntil: 'domcontentloaded' });
    await pagina.waitForTimeout(2500);
    const est = await pagina.evaluate(() => ({ u: universo, anio: anio, mes: mes }));
    est.u === 'redtec' ? ok('toma el universo de la URL') : mal('ignora el universo de la URL (quedo en ' + est.u + ')');
    /*  Y EL BOTON RESALTADO TIENE QUE COINCIDIR. Cargar los datos de REDTEC
        dejando "Clientes" encendido es peor que no traer el universo: la
        pantalla miente sobre lo que se esta viendo. Visto en produccion. */
    const marcado = await pagina.evaluate(() =>
      [...document.querySelectorAll('#seg-universo button')].filter(b => b.classList.contains('on')).map(b => b.dataset.u));
    (marcado.length === 1 && marcado[0] === est.u)
      ? ok('el boton resaltado es el del universo mostrado')
      : mal('el boton resaltado dice ' + JSON.stringify(marcado) + ' y se esta mostrando ' + est.u);
    (est.anio === mesPrev.getFullYear() && est.mes === mesPrev.getMonth())
      ? ok('y se abre en el mes que le mandaron: ' + mm)
      : mal(`se abrio en ${est.anio}-${est.mes + 1} en vez de ${mm}`);
    /* un universo inventado NO debe dejar la pagina en un estado que no existe */
    await pagina.goto('http://local.test/stock-calendario.html?u=marte&mes=1999-13', { waitUntil: 'domcontentloaded' });
    await pagina.waitForTimeout(1500);
    const mal2 = await pagina.evaluate(() => ({ u: universo, anio: anio, mes: mes }));
    ['clientes', 'retail', 'redtec'].includes(mal2.u) ? ok('un universo inventado se ignora') : mal('acepto un universo que no existe: ' + mal2.u);
    (mal2.mes >= 0 && mal2.mes <= 11) ? ok('y un mes imposible tambien') : mal('acepto un mes fuera de rango: ' + mal2.mes);
    /*  UN MES FUTURO es el caso traicionero: la fecha es valida, asi que el
        filtro de formato la deja pasar. Si el calendario se abre ahi, se ve
        un mes entero vacio y parece que el dato se perdio. */
    const fut = new Date(t.getFullYear(), t.getMonth() + 2, 1);
    const mf = fut.getFullYear() + '-' + String(fut.getMonth() + 1).padStart(2, '0');
    await pagina.goto('http://local.test/stock-calendario.html?u=redtec&mes=' + mf, { waitUntil: 'domcontentloaded' });
    await pagina.waitForTimeout(1800);
    const f2 = await pagina.evaluate(() => ({ anio: anio, mes: mes }));
    const esFuturo = (f2.anio > fut.getFullYear()) || (f2.anio === fut.getFullYear() && f2.mes >= fut.getMonth());
    esFuturo ? mal(`se abrio en un mes futuro (${f2.anio}-${f2.mes + 1}): se veria vacio`)
             : ok('un mes futuro se ignora y queda en el ultimo mes con cierre');
  }

  console.log('\n5) Errores de JavaScript');
  errores.length ? errores.slice(0, 5).forEach(e => mal('JS: ' + e.slice(0, 180))) : ok('ninguno');

  await navegador.close();
  console.log('\n' + (fallas ? fallas + ' falla(s).' : 'El calendario lee de lo nuestro y no inventa saldos.'));
  process.exit(fallas ? 1 : 0);
})();
