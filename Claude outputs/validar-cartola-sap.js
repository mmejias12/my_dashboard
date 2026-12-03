/*  Pegar en la consola del navegador, con la plataforma ya abierta y la sesion
 *  iniciada. SOLO LEE: hace cuatro GET al endpoint y compara contra lo que
 *  deberia devolver. No escribe nada en ninguna parte.
 *
 *  Las cifras esperadas salen de la corrida de comparar-cartola-sap.js
 *  --semanas --sin-anulados, que es independiente de este endpoint. Si el
 *  endpoint devolviera otra cosa, el que esta mal es el endpoint.             */
(async () => {
  const esperado = [
    { nom: 'enero completo',        d1: '2026-01-01', d2: '2026-01-31',
      tramos: 4, neto: 487887636, desde: '2026-01-05', hasta: '2026-02-01', faltan: '' },
    { nom: 'septiembre con solape', d1: '2026-09-01', d2: '2026-09-30',
      tramos: 5, neto: 731503916, desde: '2026-08-31', hasta: '2026-10-04', faltan: '' },
    { nom: 'un dia, semana entera', d1: '2026-11-01', d2: '2026-11-01',
      tramos: 1, neto: 148700613, desde: '2026-10-26', hasta: '2026-11-01', faltan: '2026-11' },
    { nom: 'mes no armado',         d1: '2025-06-01', d2: '2025-06-30',
      tramos: 0, neto: 0, desde: '', hasta: '', faltan: '2025-06' }
  ];

  const yo = await fetch('/.auth/me').then(r => r.json()).catch(() => null);
  if (!yo || !yo.clientPrincipal) { console.log('NO HAY SESION: inicia sesion y vuelve a pegar esto.'); return; }
  console.log('sesion: ' + (yo.clientPrincipal.userDetails || '(sin detalle)'));

  const clp = v => '$' + Math.round(v).toLocaleString('es-CL');
  let ok = 0, mal = 0;
  const marca = (b, t) => { if (b) ok++; else { mal++; console.log('   FALLA  ' + t); } };

  for (const e of esperado) {
    const url = '/api/cartola-sap?fechainicial=' + e.d1 + '&fechafinal=' + e.d2;
    let r;
    try { r = await fetch(url, { headers: { Accept: 'application/json' } }); }
    catch (err) { console.log(e.nom + ': no respondio (' + err.message + ')'); mal++; continue; }

    const h = n => r.headers.get('X-Cartola-' + n);
    if (r.status === 404) { console.log(e.nom + ': 404 — la Function NO esta desplegada'); mal++; continue; }
    if (!r.ok) { console.log(e.nom + ': HTTP ' + r.status + ' ' + (await r.text()).slice(0, 160)); mal++; continue; }

    const filas = await r.json();
    /*  La suma se recalcula desde el cuerpo y se contrasta con la cabecera: si
     *  difieren, la cabecera miente y eso importa mas que el total. */
    const suma = Array.isArray(filas) ? filas.reduce((a, f) => a + (Number(f.netoCLP) || 0), 0) : NaN;
    const tramos = new Set((filas || []).map(f => f.periodoDesde + '|' + f.periodoHasta)).size;
    const cab = Number(h('Neto-CLP'));

    console.log('\n' + e.nom + '  (' + e.d1 + ' a ' + e.d2 + ')');
    console.log('   filas ' + (filas || []).length + '   tramos ' + tramos +
                '   neto ' + clp(suma) + '   esperado ' + clp(e.neto));
    console.log('   rango efectivo ' + (h('Desde') || '(vacio)') + ' .. ' + (h('Hasta') || '(vacio)') +
                '   faltan "' + (h('Faltan') || '') + '"   grano ' + h('Grano') + '   fuente ' + h('Fuente'));

    marca(Array.isArray(filas), 'el cuerpo no es un arreglo plano');
    marca(tramos === e.tramos, 'tramos: ' + tramos + ' en vez de ' + e.tramos);
    marca(Math.round(suma) === e.neto, 'neto: ' + clp(suma) + ' en vez de ' + clp(e.neto));
    marca(cab === Math.round(suma), 'la cabecera Neto-CLP (' + clp(cab) + ') no calza con el cuerpo');
    marca((h('Desde') || '') === e.desde, 'X-Cartola-Desde: ' + h('Desde') + ' en vez de ' + e.desde);
    marca((h('Hasta') || '') === e.hasta, 'X-Cartola-Hasta: ' + h('Hasta') + ' en vez de ' + e.hasta);
    marca((h('Faltan') || '') === e.faltan, 'X-Cartola-Faltan: "' + h('Faltan') + '" en vez de "' + e.faltan + '"');
    marca(h('Grano') === 'semanal', 'el grano no dice semanal');
    marca(h('Fuente') === 'sap', 'la fuente no dice sap');
  }

  console.log('\n' + ok + ' checks OK' + (mal ? '   ' + mal + ' FALLAN' : '   todo calza'));
})();
