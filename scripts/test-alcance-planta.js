'use strict';
let ok=0, fail=0;
const chk=(n,c,d)=>{ if(c){ok++;console.log('  ok   '+n);} else {fail++;console.log('  FALLA '+n+(d?'  → '+d:''));} };
const A=require('./alcance-planta.js');

// ── las nueve bodegas ──────────────────────────────────────────────────────
console.log('— las nueve bodegas, y las seis que quedan afuera a proposito —');
chk('son exactamente nueve', A.BODEGAS_PLANTA.length === 9, String(A.BODEGAS_PLANTA.length));
chk('todas con codigo y nombre',
    A.BODEGAS_PLANTA.every(b => /^RT\d{2}-\d{3}$/.test(b.cod) && b.nombre.length > 3));
chk('ningun codigo repetido',
    new Set(A.BODEGAS_PLANTA.map(b => b.cod)).size === 9);
chk('estan las cuatro de Santiago',
    A.BODEGAS_PLANTA.filter(b => /^RT13/.test(b.cod)).length === 4);
chk('y las cinco de Talca',
    A.BODEGAS_PLANTA.filter(b => /^RT07/.test(b.cod)).length === 5);
// las excluidas NO pueden estar en las nueve: era el error que inflaba Santiago
const dentro = new Set(A.BODEGAS_PLANTA.map(b => b.cod));
chk('ninguna de las excluidas esta dentro',
    A.BODEGAS_FUERA.every(b => !dentro.has(b.cod)),
    A.BODEGAS_FUERA.filter(b => dentro.has(b.cod)).map(b => b.cod).join(' '));
chk('MERMA, EXTRANOS y LAVADO estan nombradas como excluidas',
    ['RT13-266', 'RT13-109', 'RT13-101'].every(c => A.BODEGAS_FUERA.some(b => b.cod === c)));
// CLIENTES y RETAIL no son bodegas de planta: son otro problema
chk('CLIENTES y RETAIL no cuentan como planta',
    !dentro.has('CLIENTES') && !dentro.has('RETAIL'));
chk('pero estan nombradas aparte', A.BODEGAS_CON_UBICACION.length === 2);

// ── los SKU ────────────────────────────────────────────────────────────────
console.log('\n— la lista blanca de SKU —');
chk('el pallet rojo esta confirmado',
    A.skuConfirmados().indexOf('11111111110') >= 0);
chk('hoy solo el rojo esta usable', A.skuConfirmados().length === 1,
    JSON.stringify(A.skuConfirmados()));
chk('la familia blanco esta listada pero pendiente',
    A.SKU_POOL.filter(x => x.estado === 'pendiente').length === 5);
chk('ningun SKU del pool repetido',
    new Set(A.SKU_POOL.map(x => x.cod)).size === A.SKU_POOL.length);
// NINGUN SKU DE SERVICIO puede estar en el pool: son 9 millones de fantasmas
chk('ningun SKU de servicio esta en el pool',
    A.SKU_POOL.every(x => !A.esServicio(x.cod)),
    A.SKU_POOL.filter(x => A.esServicio(x.cod)).map(x => x.cod).join(' '));
chk('ningun pallet de terceros esta en el pool',
    A.SKU_POOL.every(x => A.SKU_TERCEROS.indexOf(x.cod) < 0));
// los seis grandes de servicio, nombrados uno por uno
for (const s of ['INSP-PAL-ROJOS', 'PIN-PAL-ROJOS', 'REP-PAL-ROJOS',
                 'REP-PAL-ROJOS-PLANTA2', 'REP-PAL-ROJOS-TALCA', 'PIN-PAL-ROJOS-TALCA'])
  chk(s + ' se reconoce como servicio', A.esServicio(s));
chk('el rojo NO es servicio', !A.esServicio('11111111110'));
chk('esServicio no distingue mayusculas', A.esServicio('insp-pal-rojos'));
chk('esServicio limpia espacios', A.esServicio('  PIN-PAL-ROJOS  '));
chk('esServicio de nada', !A.esServicio(null) && !A.esServicio(''));
// un nombre PARECIDO no es un servicio: la lista es por codigo exacto
chk('un codigo parecido no cuela', !A.esServicio('INSP-PAL-ROJOS-X'));

// ── validarAlcance ─────────────────────────────────────────────────────────
console.log('\n— el alcance falla cerrado mientras falte decidir —');
let v = A.validarAlcance();
chk('hoy el alcance esta abierto', v.ok === false, JSON.stringify(v.problemas));
chk('y dice cuantos SKU faltan', /5 SKU sin confirmar/.test(v.problemas.join(' ')));
chk('y cuantas preguntas quedan', /preguntas abiertas/.test(v.problemas.join(' ')));
chk('igual informa que SI se puede usar', v.usables.length === 1);
chk('y las bodegas', v.bodegas.length === 9);
// con todo confirmado y sin preguntas, se abre
v = A.validarAlcance({ sku: [{ cod: 'X', estado: 'confirmado' }], pendientes: [] });
chk('con todo cerrado el alcance se abre', v.ok === true, JSON.stringify(v.problemas));
chk('y los usables son los confirmados', JSON.stringify(v.usables) === '["X"]');
// una sola pregunta abierta lo cierra: no hay "casi"
v = A.validarAlcance({ sku: [{ cod: 'X', estado: 'confirmado' }], pendientes: ['una sola'] });
chk('una sola pregunta abierta lo cierra', v.ok === false);
v = A.validarAlcance({ sku: [{ cod: 'X', estado: 'pendiente' }], pendientes: [] });
chk('un solo SKU pendiente tambien', v.ok === false);
chk('y entonces no hay nada usable', v.usables.length === 0);
// las bodegas tambien se pueden inyectar, para poder probar otro alcance
// sin tocar el archivo: si se ignoraran, cualquier prueba de otro recorte
// estaria midiendo las nueve de siempre sin avisar
v = A.validarAlcance({ bodegas: [{ cod: 'RT13-105' }, { cod: 'RT07-125' }] });
chk('las bodegas que le pasan se usan', v.bodegas.length === 2,
    JSON.stringify(v.bodegas));
chk('y son las que le pasaron', JSON.stringify(v.bodegas) === '["RT13-105","RT07-125"]');

console.log('\n— el informe —');
let inf = A.informeAlcance(A.validarAlcance());
chk('dice que no se puede medir', /no se puede medir/.test(inf.join(' ')));
chk('lista las preguntas abiertas', inf.filter(l => /^\s+\?/.test(l)).length === A.PENDIENTES.length);
chk('nombra las bodegas', /RT13-105/.test(inf.join(' ')));
chk('y advierte por que no corre', /alguien va a creer/.test(inf.join(' ')));
inf = A.informeAlcance(A.validarAlcance({ sku: [{ cod: 'X', estado: 'confirmado' }], pendientes: [] }), []);
chk('con el alcance cerrado dice que se puede medir', /se puede medir/.test(inf.join(' ')));
chk('y no lista preguntas', inf.filter(l => /^\s+\?/.test(l)).length === 0);
// con el alcance ABIERTO y preguntas inyectadas, tiene que listar ESAS y no
// las de por defecto: si no, un informe de otro alcance mostraria preguntas
// que no son las suyas
inf = A.informeAlcance(A.validarAlcance({ sku: [{ cod: 'X', estado: 'pendiente' }],
                                          pendientes: ['pregunta inyectada'] }),
                       ['pregunta inyectada']);
chk('lista las preguntas que le pasan y no las de por defecto',
    /pregunta inyectada/.test(inf.join(' ')) && !/COQUIMBO/.test(inf.join(' ')),
    inf.join(' | '));
chk('y es una sola', inf.filter(l => /^\s+\?/.test(l)).length === 1);
chk('informe de nada', A.informeAlcance(null).length === 0);
chk('sin SKU usables lo dice', /NINGUNO/.test(
    A.informeAlcance(A.validarAlcance({ sku: [{ cod: 'X', estado: 'pendiente' }] })).join(' ')));

console.log('\n'+ok+' ok, '+fail+' fallas\n');
process.exit(fail?1:0);
