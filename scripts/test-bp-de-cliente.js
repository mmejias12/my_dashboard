// Prueba de scripts/bp-de-cliente.js · 18 comprobaciones, 10 de 10 mutaciones mueren.
const A = require('./bp-de-cliente.js');
let ok = 0, mal = 0;
const t = (c, n) => { if (c) { ok++; } else { mal++; console.log('FALLA ' + n); } };

const filas = [
  // transferencia: el dueño es el ORIGEN
  { nroPedido: 1, clienteOrigenStr: 'CERVECERIA KUNSTMANN S.A.', bpOrigenId: 512,
    clienteDestinoStr: 'WALMART CD QUILICURA', bpDestinoId: 77 },
  { nroPedido: 2, clienteOrigenStr: 'Cerveceria Kunstmann S.A.', bpOrigenId: 512,
    clienteDestinoStr: 'WALMART CD QUILICURA', bpDestinoId: 77 },
  // emisión: el cliente es el DESTINO
  { nroPedido: 3, clienteOrigenStr: 'REDTEC S.A.', bpOrigenId: 433,
    clienteDestinoStr: 'CERVECERIA KUNSTMANN S.A.', bpDestinoId: 512 },
  // fila sin id: no debe entrar
  { nroPedido: 4, clienteOrigenStr: 'KUNSTMANN SIN ID', bpOrigenId: null,
    clienteDestinoStr: '', bpDestinoId: undefined },
  // otro cliente parecido, para que no se mezclen
  { nroPedido: 5, clienteOrigenStr: 'KUNSTMANN LOGISTICA LTDA', bpOrigenId: 998,
    clienteDestinoStr: 'REDTEC S.A.', bpDestinoId: 433 },
  // el MISMO bp escrito de otra forma en el maestro: tiene que verse aparte,
  // porque saberlo es justo el punto de mirar esta tabla
  { nroPedido: 6, clienteOrigenStr: 'KUNSTMANN SA', bpOrigenId: 512,
    clienteDestinoStr: 'REDTEC S.A.', bpDestinoId: 433 },
  // El MISMO nombre con DOS bp distintos: pasa cuando se vuelve a dar de alta
  // un cliente. Si la clave fuera solo el nombre, uno de los dos desapareceria
  // y el refresco saldria acotado al bp equivocado.
  { nroPedido: 7, clienteOrigenStr: 'DUPLICADO SA', bpOrigenId: 100,
    clienteDestinoStr: 'REDTEC S.A.', bpDestinoId: 433 },
  { nroPedido: 8, clienteOrigenStr: 'DUPLICADO SA', bpOrigenId: 101,
    clienteDestinoStr: 'REDTEC S.A.', bpDestinoId: 433 },
];

const m = A.acumular(filas);
const r = A.buscar(m, 'kunstmann');

t(r.length === 3, 'encuentra las 3 combinaciones nombre+bp de Kunstmann');
t(!r.some(x => x.nombre.indexOf('SIN ID') >= 0), 'descarta la fila sin bpId');
t(r[0].bp === '512', 'el mas visto primero es el bp 512');
t(r[0].veces === 3, 'cuenta las 3 apariciones del 512 (2 origen + 1 destino)');
t([...r[0].lados].sort().join('+') === 'destino+origen', 'registra los dos lados');
t(A.buscar(m, 'KUNSTMANN').length === 3, 'la busqueda ignora mayusculas');
t(A.buscar(m, 'cervecería').length === 1, 'la busqueda ignora tildes');
// Dos grafias que SOLO difieren en caja son el mismo nombre y se funden; una
// grafia distinta de verdad queda aparte aunque comparta bp.
t(A.buscar(m, 'cerveceria kunstmann').length === 1, 'mayusculas y minusculas del mismo nombre se funden');
t(A.buscar(m, 'walmart').length === 1 && A.buscar(m, 'walmart')[0].bp === '77',
  'tambien resuelve un retail por el lado destino');
t(A.buscar(m, 'nadie').length === 0, 'sin coincidencias devuelve vacio');

// Las grafias REALMENTE distintas del mismo bp no se funden: verlas es lo que
// avisa que el maestro tiene el cliente escrito de dos formas.
const g = A.buscar(m, 'kunstmann').filter(x => x.bp === '512');
t(g.length === 2, 'muestra las dos grafias distintas del bp 512');
t(g[0].veces === 3 && g[1].veces === 1, 'cada grafia lleva su propia cuenta');

// acumular sobre un mapa existente, que es como se usa dia por dia
const m2 = A.acumular(filas, A.acumular(filas));
t(A.buscar(m2, 'kunstmann')[0].veces === 6, 'acumula entre dias sin perder la cuenta');

const d = A.buscar(m, 'duplicado');
t(d.length === 2, 'un mismo nombre con dos bp sale como DOS filas');
t(d.map(x => x.bp).sort().join(',') === '100,101', 'y conserva los dos bp');
t(A.norm('CERVECERÍA  Kunstmann') === 'cerveceria kunstmann', 'norm baja caja, quita tildes y espacios de mas');

t(A.restar('2026-01-01', 1) === '2025-12-31', 'restar cruza el ano');
t(A.acumular(null).size === 0 && A.acumular([null, undefined]).size === 0,
  'tolera entrada vacia o con huecos');

console.log('\n' + ok + ' ok · ' + mal + ' fallas');
process.exit(mal ? 1 : 0);
