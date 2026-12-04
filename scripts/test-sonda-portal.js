// ============================================================================
//  scripts/test-sonda-portal.js  ·  la sonda de latencia del portal
//
//  La sonda es la pieza con la que REDTEC responde "el sistema está lento".
//  Si mide mal, miente en la dirección que más caro sale. Acá se prueban las
//  tres cosas que la hacen utilizable como evidencia:
//    · que una caída se registre como falla y NO como un tiempo bueno
//    · que el resumen use percentiles (un promedio esconde los episodios)
//    · que separe por origen y por destino, que es el cruce del diagnóstico
//
//  Correr:  node scripts/test-sonda-portal.js    (no sale a internet)
// ============================================================================
'use strict';
const path = require('path');
const S = require(path.join(__dirname, 'sonda-portal.js'));

let pasaron = 0, fallaron = 0;
function es(id, que, esperado, obtenido) {
  const ok = JSON.stringify(esperado) === JSON.stringify(obtenido);
  if (ok) { pasaron++; console.log(`  ok   ${id}  ${que}`); }
  else { fallaron++; console.log(`  FALLA ${id}  ${que}\n       esperado: ${JSON.stringify(esperado)}\n       obtenido: ${JSON.stringify(obtenido)}`); }
}
const esVerdad = (id, que, c) => es(id, que, true, !!c);

const fila = (ts, origen, nombre, d) =>
  JSON.stringify({ ts, origen, destinos: { [nombre]: d } });
// conexion = cuanto costo abrir (dns/tcp/tls); ttfb = total hasta el primer byte.
const bueno = (ttfb, conexion) => {
  const c = conexion === undefined ? 3 : conexion;
  return { ok: true, estado: 401, ttfb, ms: ttfb + 5, dns: 1, tcp: Math.max(1, c - 1), tls: c, bytes: 50 };
};
const malo  = err  => ({ ok: false, error: err, ttfb: null, ms: 20000, dns: 1, tcp: null, tls: null });

(async () => {
console.log('\n== A · percentiles, no promedio ==');
{
  es('A1', 'p50 de 1..100', 51, S.pct(Array.from({ length: 100 }, (_, i) => i + 1), 0.5));
  es('A2', 'p90', 91, S.pct(Array.from({ length: 100 }, (_, i) => i + 1), 0.9));
  es('A3', 'lista vacia no explota', null, S.pct([], 0.9));
  es('A4', 'un solo valor', 7, S.pct([7], 0.99));
  // Lo que motiva usar percentil: 99 muestras buenas y una de 20 s dan un
  // promedio casi normal, y el p99 muestra el episodio.
  const datos = Array.from({ length: 99 }, () => 100).concat([20000]);
  esVerdad('A5', 'el p99 ve el episodio que el promedio esconde', S.pct(datos, 0.99) >= 20000);
}

console.log('\n== B · una caida NO se promedia como si fuera rapida ==');
{
  const lineas = [
    fila('2026-12-03T09:00:00Z', 'redtec-lan', 'api', bueno(120)),
    fila('2026-12-03T09:01:00Z', 'redtec-lan', 'api', malo('timeout 20000 ms')),
    fila('2026-12-03T09:02:00Z', 'redtec-lan', 'api', bueno(140))
  ];
  const r = S.resumir(lineas)['redtec-lan · api'];
  es('B1', 'cuenta las 3 muestras', 3, r.n);
  es('B2', 'una es falla', 1, r.fallas);
  es('B3', 'y solo DOS entran al calculo de tiempos', 2, r.usadas);
  es('B4', 'el max es el peor tiempo REAL, no los 20 s de la caida', 137, r.max);
  es('B5', 'el p50 sale de las buenas, ya descontada la conexion', 137, r.p50);
  es('B6', 'la hora tambien cuenta solo las buenas', 2, r.porHora['2026-12-03T09'].n);
  const txt = S.informe(lineas);
  es('B7', 'y los 20000 ms no aparecen en el texto', false, /20000/.test(txt));
}
{
  // Caso extremo: todas fallaron. No puede salir un tiempo inventado.
  const r = S.resumir([fila('2026-12-03T09:00:00Z', 'x', 'api', malo('ECONNREFUSED'))])['x · api'];
  es('B8', 'todo falla: cero usadas', 0, r.usadas);
  es('B9', 'y el p90 es null, no 0', null, r.p90);
}
{
  // Una muestra sin ttfb (respuesta a medias) tampoco puede colarse.
  const r = S.resumir([fila('2026-12-03T09:00:00Z', 'x', 'api', { ok: true, estado: 200 })])['x · api'];
  es('B10', 'ok sin ttfb cuenta como falla', 1, r.fallas);
}

console.log('\n== C · separa por origen y por destino ==');
{
  const lineas = [
    fila('2026-12-03T09:00:00Z', 'redtec-lan', 'api', bueno(100)),
    fila('2026-12-03T09:00:00Z', 'afuera',     'api', bueno(900)),
    fila('2026-12-03T09:00:00Z', 'redtec-lan', 'accounts', bueno(50))
  ];
  const txt = S.informe(lineas);
  esVerdad('C1', 'aparece redtec-lan · api', /redtec-lan · api/.test(txt));
  esVerdad('C2', 'aparece afuera · api', /afuera · api/.test(txt));
  esVerdad('C3', 'aparece redtec-lan · accounts', /redtec-lan · accounts/.test(txt));
  // Este es EL cruce: lento adentro y afuera = es el servidor, no el enlace.
  esVerdad('C4', 'las dos series se pueden comparar lado a lado', /97/.test(txt) && /897/.test(txt));
}

console.log('\n== D · el desglose por hora, para cruzar con nuestras corridas ==');
{
  const lineas = [
    fila('2026-12-03T09:00:00Z', 'x', 'api', bueno(100)),
    fila('2026-12-03T09:30:00Z', 'x', 'api', bueno(120)),
    fila('2026-12-03T11:00:00Z', 'x', 'api', bueno(5000))
  ];
  const r = S.resumir(lineas)['x · api'];
  es('D1', 'agrupa por hora', ['2026-12-03T09', '2026-12-03T11'], Object.keys(r.porHora));
  es('D2', 'la hora con dos muestras las conserva las dos', 2, r.porHora['2026-12-03T09'].n);
  es('D3', 'y su p90 sale de esas dos', 117, r.porHora['2026-12-03T09'].p90);
  es('D4', 'la hora mala se distingue', 4997, r.porHora['2026-12-03T11'].p90);
  esVerdad('D5', 'el texto nombra el horario de las corridas para el cruce', /intradía/.test(S.informe(lineas)));
}

console.log('\n== E · basura en el archivo no tumba el informe ==');
{
  const txt = S.informe(['{no es json', '', fila('2026-12-03T09:00:00Z', 'x', 'api', bueno(10))]);
  esVerdad('E1', 'sigue y reporta lo que si se pudo leer', /x · api/.test(txt));
}

console.log('\n== F · medir() devuelve, nunca lanza ==');
{
  // Puerto cerrado en loopback: no sale a internet y el fallo es inmediato.
  const r = await S.medir('https://127.0.0.1:1/nada', 2000);
  es('F1', 'un destino inalcanzable da ok:false', false, r.ok);
  esVerdad('F2', 'y dice el motivo', !!r.error);
  esVerdad('F3', 'igual informa cuanto tardo en fallar', typeof r.ms === 'number');
  es('F4', 'sin primer byte, ttfb es null y no 0', null, r.ttfb);
}
{
  const r = await S.medir('no-es-una-url', 1000);
  es('F5', 'una URL invalida tampoco lanza', false, r.ok);
}

console.log('\n== F2 · contra un servidor de verdad: ttfb y timeout ==');
{
  // Servidor local: es la unica forma de comprobar que el ttfb se mide y que
  // el corte funciona. No sale a internet y se apaga al terminar.
  const http = require('http');
  const srv = http.createServer((req, res) => {
    if (req.url === '/lento') { setTimeout(() => { res.end('tarde'); }, 3000); return; }
    setTimeout(() => { res.writeHead(401); res.end('no autorizado'); }, 120);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;

  const r1 = await S.medir(base + '/rapido', 5000);
  es('F6', 'responde y se registra el estado', 401, r1.estado);
  esVerdad('F7', 'el ttfb se midio y refleja la demora del servidor', r1.ttfb >= 100);
  esVerdad('F8', 'el ttfb es menor o igual al total', r1.ttfb <= r1.ms);
  esVerdad('F9', 'midio la conexion TCP', typeof r1.tcp === 'number');
  esVerdad('F10', 'conto los bytes que bajaron', r1.bytes > 0);

  const r2 = await S.medir(base + '/lento', 500);
  es('F11', 'el timeout corta', false, r2.ok);
  esVerdad('F12', 'y dice que fue timeout', /timeout/.test(String(r2.error)));
  esVerdad('F13', 'y corta cerca del plazo, no a los 3 s del servidor', r2.ms < 2000);

  srv.close();
}

console.log('\n== I · ESPERA del servidor vs COSTO DE RED ==');
{
  // El caso que motivo esto: la misma aplicacion, medida desde afuera y desde
  // la LAN. El ttfb crudo diria que afuera esta cuatro veces mas lenta; la
  // espera dice que el servidor se porta igual en los dos lados.
  const lineas = [
    fila('2026-12-03T15:00:00Z', 'afuera',     'api', bueno(400, 350)),
    fila('2026-12-03T15:01:00Z', 'redtec-lan', 'api', bueno(60,   10))
  ];
  const r = S.resumir(lineas);
  es('I1', 'afuera: 400 de ttfb menos 350 de conexion = 50 de espera', 50, r['afuera · api'].p50);
  es('I2', 'adentro: 60 menos 10 = 50 de espera', 50, r['redtec-lan · api'].p50);
  es('I3', 'o sea el servidor se comporta IGUAL en los dos origenes',
     r['afuera · api'].p50, r['redtec-lan · api'].p50);
  es('I4', 'y la diferencia queda registrada como red, no como lentitud', 350, r['afuera · api'].conexion);
  es('I5', 'el ttfb crudo sigue disponible para referencia', 400, r['afuera · api'].ttfb50);
  esVerdad('I6', 'el ttfb crudo SI difiere, que es la trampa que esto evita',
     r['afuera · api'].ttfb50 !== r['redtec-lan · api'].ttfb50);
}
{
  // Caso contrario: misma red, el servidor se degrada. Tiene que verse.
  const r = S.resumir([
    fila('2026-12-03T15:00:00Z', 'x', 'api', bueno(60, 10)),
    fila('2026-12-03T16:00:00Z', 'x', 'api', bueno(3010, 10))
  ])['x · api'];
  es('I7', 'una degradacion del servidor aparece entera', 3000, r.max);
  es('I8', 'y la hora mala la senala', 3000, r.porHora['2026-12-03T16'].p90);
  es('I9', 'la hora buena no se contamina', 50, r.porHora['2026-12-03T15'].p90);
}
{
  // Sin TLS (http) se usa el TCP; sin ninguno, no se puede restar nada.
  const r1 = S.resumir([fila('2026-12-03T15:00:00Z', 'x', 'api',
    { ok: true, estado: 401, ttfb: 100, ms: 105, dns: 1, tcp: 20, tls: null })])['x · api'];
  es('I10', 'sin TLS se descuenta el TCP', 80, r1.p50);
  const r2 = S.resumir([fila('2026-12-03T15:00:00Z', 'x', 'api',
    { ok: true, estado: 401, ttfb: 100, ms: 105, dns: null, tcp: null, tls: null })])['x · api'];
  es('I11', 'sin ninguna marca, la espera es el ttfb completo', 100, r2.p50);
  const r3 = S.resumir([fila('2026-12-03T15:00:00Z', 'x', 'api',
    { ok: true, estado: 401, ttfb: 10, ms: 15, dns: 1, tcp: 2, tls: 40 })])['x · api'];
  es('I12', 'una marca incoherente no produce una espera negativa', 0, r3.p50);
}

console.log('\n== J · el caso REAL del 3-dic: servidor plano, conexión disparada ==');
{
  // Muestras tomadas del portal el 3-dic a las 15:4x. La conclusión que estas
  // cifras tienen que sostener: la aplicación no es la que se degrada.
  const reales = [
    [436, 356], [389, 311], [413, 335], [2531, 2456], [2655, 2571],
    [1405, 1329], [380, 305], [433, 358], [404, 329], [408, 333]
  ].map((v, i) => fila('2026-12-03T15:4' + i + ':00Z', 'afuera', 'api',
    { ok: true, estado: 401, ttfb: v[0], ms: v[0], dns: 1, tcp: v[1] - 5, tls: v[1] }));
  const r = S.resumir(reales)['afuera · api'];
  es('J1', 'ninguna falla: el portal contesta siempre', 0, r.fallas);
  esVerdad('J2', 'la espera del servidor se mantiene bajo 100 ms', r.max < 100);
  esVerdad('J3', 'y apenas varía (max/p50 menor que 1,5)', r.max / r.p50 < 1.5);
  esVerdad('J4', 'la conexión en cambio se dispara sobre 2 segundos', r.conexionMax > 2000);
  esVerdad('J5', 'y varía varias veces (max/p50 mayor que 5)', r.conexionMax / r.conexion > 5);
  // Lo que el informe tiene que dejar ver de un vistazo.
  const txt = S.informe(reales);
  esVerdad('J6', 'el informe muestra el máximo de conexión, no solo la mediana', /2571/.test(txt));
  esVerdad('J7', 'y explica cómo leer las dos mitades', /aplicación está sana/.test(txt));
}

console.log('\n== N · comparar un periodo contra otro ==');
{
  // El caso que motiva esto: "hoy funciono bien". Eso no se evalua mirando hoy,
  // se evalua contrastando hoy contra el dia malo.
  const lineas = [
    fila('2026-12-03T15:00:00Z', 'x', 'api', bueno(2500, 2400)),  // espera 100
    fila('2026-12-03T16:00:00Z', 'x', 'api', bueno(2600, 2400)),  // espera 200
    fila('2026-12-04T15:00:00Z', 'x', 'api', bueno(400,  350)),   // espera  50
    fila('2026-12-04T16:00:00Z', 'x', 'api', bueno(410,  350))    // espera  60
  ];
  const ayer = S.resumir(lineas, '2026-12-03', '2026-12-03')['x · api'];
  const hoy  = S.resumir(lineas, '2026-12-04', '2026-12-04')['x · api'];
  es('N1', 'el dia malo trae sus dos muestras', 2, ayer.n);
  es('N2', 'el dia bueno trae las suyas', 2, hoy.n);
  es('N3', 'y la conexion del dia malo es la que era', 2400, ayer.conexionMax);
  es('N4', 'la del dia bueno tambien', 350, hoy.conexionMax);
  esVerdad('N5', 'la mejora se puede cuantificar', ayer.conexionMax / hoy.conexionMax > 6);
  es('N6', 'sin filtro se ven las cuatro', 4, S.resumir(lineas)['x · api'].n);
  esVerdad('N7', 'el informe declara el periodo', /PERIODO: 2026-12-04 a 2026-12-04/.test(S.informe(lineas, '2026-12-04', '2026-12-04')));
  es('N8', 'un periodo sin muestras no inventa una serie', undefined, S.resumir(lineas, '2027-01-01', '2027-01-01')['x · api']);
  esVerdad('N11', 'el informe declara que horas cubre', /HORAS CUBIERTAS \(UTC\): 15 16/.test(S.informe(lineas, '2026-12-03', '2026-12-03')));
  esVerdad('N12', 'y advierte que hay que compararlas', /compartan horas/.test(S.informe(lineas, '2026-12-03', '2026-12-03')));
}
{
  // LA TRAMPA REAL DEL 4-DIC: el dia malo medido a mediodia y el bueno a
  // primera hora. El informe tiene que dejar ver que no son comparables.
  const l = [fila('2026-12-03T15:00:00Z','x','api',bueno(2500,2400)),
             fila('2026-12-04T07:00:00Z','x','api',bueno(400,350))];
  esVerdad('N13', 'el dia malo cubre las 15h', /HORAS CUBIERTAS \(UTC\): 15\s*$/m.test(S.informe(l,'2026-12-03','2026-12-03')));
  esVerdad('N14', 'el dia bueno cubre las 07h, que es otra cosa', /HORAS CUBIERTAS \(UTC\): 07\s*$/m.test(S.informe(l,'2026-12-04','2026-12-04')));
}
{
  // Solo con --desde: desde esa fecha en adelante.
  const lineas = [fila('2026-12-03T15:00:00Z','x','api',bueno(100)),
                  fila('2026-12-04T15:00:00Z','x','api',bueno(100))];
  es('N9', 'solo --desde toma de ahi en adelante', 1, S.resumir(lineas, '2026-12-04', null)['x · api'].n);
  es('N10', 'solo --hasta toma hasta ahi', 1, S.resumir(lineas, null, '2026-12-03')['x · api'].n);
}

console.log('\n== L · la sonda declara su propio tráfico ==');
{
  const r = S.resumir([
    fila('2026-12-03T15:00:00Z', 'x', 'api', bueno(100)),
    fila('2026-12-03T15:01:00Z', 'x', 'api', bueno(110))
  ])['x · api'];
  es('L1', 'suma los bytes de cada medicion', 100, r.bytes);   // bueno() usa 50 bytes
  const txt = S.informe([fila('2026-12-03T15:00:00Z', 'x', 'api', bueno(100))]);
  esVerdad('L2', 'el informe lo declara', /TRÁFICO GENERADO POR ESTA SONDA/.test(txt));
  esVerdad('L3', 'y dice cuantos bytes por medicion', /50 bytes por medición/.test(txt));
}
{
  // Una muestra fallida no bajo nada: no puede inflar el total.
  const r = S.resumir([fila('2026-12-03T15:00:00Z', 'x', 'api', malo('timeout'))])['x · api'];
  es('L4', 'una falla no suma bytes', 0, r.bytes);
}

console.log('\n== K · el camino separado de la punta ==');
{
  // dns/tcp/tls son acumulados desde el inicio. red = tcp-dns (un viaje);
  // handshake = tls-tcp (dos viajes mas el trabajo del servidor).
  const mx = (ts, dns, tcp, tls, ttfb) => JSON.stringify({ ts, origen: 'x',
    destinos: { api: { ok: true, estado: 401, ttfb, ms: ttfb, dns, tcp, tls } } });
  const muestras = [
    mx('2026-12-03T15:00:00Z', 10, 110,  310,  390),  // red 100, hs  200, espera 80
    mx('2026-12-03T15:01:00Z', 10, 111,  321,  401),  // red 101, hs  210, espera 80
    mx('2026-12-03T15:02:00Z', 10, 112, 2512, 2592)   // red 102, hs 2400, espera 80
  ];
  const r = S.resumir(muestras)['x · api'];
  es('K1', 'la red se mantiene plana (p50 101, max 102)', [101, 102], [r.red, r.redMax]);
  es('K2', 'el handshake se dispara (p50 210, max 2400)', [210, 2400], [r.handshake, r.handshakeMax]);
  es('K3', 'y la espera del servidor no se mueve', 80, r.max);
  esVerdad('K4', 'el camino varia poco (max/p50 bajo 1,1)', r.redMax / r.red < 1.1);
  esVerdad('K5', 'la punta varia mucho (max/p50 sobre 5)', r.handshakeMax / r.handshake > 5);
  const txt = S.informe(muestras);
  esVerdad('K6', 'el informe muestra las dos columnas', /red \(el camino\)/.test(txt) && /handshake TLS/.test(txt));
  esVerdad('K7', 'y el factor de variacion de cada una', /11\.4x/.test(txt) && /1\.0x/.test(txt));
  esVerdad('K8', 'explica que las dos pasan por el mismo cable', /mismo cable/.test(txt));
}
{
  // Sin TLS (http) no hay handshake que medir; no debe inventarse un cero.
  const r = S.resumir([JSON.stringify({ ts: '2026-12-03T15:00:00Z', origen: 'x',
    destinos: { api: { ok: true, estado: 401, ttfb: 100, ms: 100, dns: 5, tcp: 25, tls: null } } })])['x · api'];
  es('K9', 'sin TLS el handshake queda en null, no en 0', null, r.handshake);
  es('K10', 'pero la red si se mide', 20, r.red);
}

console.log('\n== H · cada origen en su propio archivo (no se pisan) ==');
{
  es('H1', 'el origen va en la ruta', 'sonda-portal/redtec-lan/2026-12.jsonl',
     S.rutaBlob('redtec-lan', '2026-12-03T09:00:00Z'));
  esVerdad('H2', 'dos origenes NO comparten archivo',
     S.rutaBlob('redtec-lan', '2026-12-03T09:00:00Z') !== S.rutaBlob('afuera', '2026-12-03T09:00:00Z'));
  // La invariante no es el texto exacto sino que no queden separadores ni
  // puntos: con eso la etiqueta no puede salirse de su carpeta.
  const sucia = S.rutaBlob('../../etc/passwd', '2026-12-03T09:00:00Z');
  es('H3', 'una etiqueta con ../ queda aplanada', 'sonda-portal/------etc-passwd/2026-12.jsonl', sucia);
  es('H3b', 'no queda ningun .. en la ruta', false, sucia.includes('..'));
  es('H3c', 'y la ruta tiene exactamente tres partes', 3, sucia.split('/').length);
  es('H4', 'sin etiqueta tiene su propio archivo igual',
     'sonda-portal/sin-etiqueta/2026-12.jsonl', S.rutaBlob('', '2026-12-03T09:00:00Z'));
  es('H5', 'el mes separa los archivos', 'sonda-portal/x/2027-01.jsonl',
     S.rutaBlob('x', '2027-01-15T00:00:00Z'));
  // Si el append blob se llena (50.000 bloques), se sigue en una continuacion
  // en vez de perder la muestra.
  es('H6', 'el primer intento no lleva sufijo', 'sonda-portal/x/2026-12.jsonl',
     S.rutaBlob('x', '2026-12-03T09:00:00Z', 1));
  es('H7', 'la continuacion si', 'sonda-portal/x/2026-12-2.jsonl',
     S.rutaBlob('x', '2026-12-03T09:00:00Z', 2));
  esVerdad('H8', 'y no se pisa con el original',
     S.rutaBlob('x', '2026-12-03T09:00:00Z', 2) !== S.rutaBlob('x', '2026-12-03T09:00:00Z'));
}

console.log('\n== G · la sonda no puede ser parte del problema ==');
{
  const urls = S.DESTINOS.map(d => d.url).join(' ');
  es('G1', 'ningun destino es el endpoint de token', false, /openid-connect\/token/.test(urls));
  esVerdad('G2', 'apunta al portal', /portalredtec\.cl/.test(urls));
  es('G3', 'mide dos destinos: la app y el login', 2, S.DESTINOS.length);
}

console.log(`\n${pasaron} pasaron · ${fallaron} fallaron`);
process.exit(fallaron ? 1 : 0);
})();
