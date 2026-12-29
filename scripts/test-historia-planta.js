/*  EL CIERRE DE PLANTA USA LA HISTORIA CONGELADA.
 *
 *  La aritmetica la cuida test-serie-congelada.js. Esto cuida el ENGANCHE:
 *  que saldo-planta.js lea la historia, se la pase a serieConHistoria y
 *  publique lo que no cuadra, en vez de volver al despeje hacia atras.
 *
 *  Correr: node scripts/test-historia-planta.js [raiz]
 */
const fs = require('fs'), path = require('path');
const raiz = process.argv[2] || '.';
const SRC = path.join(raiz, 'scripts/saldo-planta.js');
if (!fs.existsSync(SRC)) { console.error('No esta ' + SRC); process.exit(2); }
const sinCom = (t) => t.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l.trim())).join('\n');
const txt = sinCom(fs.readFileSync(SRC, 'utf8'));

let fallas = 0;
const mal = (m) => { console.log('  FALLA: ' + m); fallas++; };
const ok  = (m) => console.log('  ok: ' + m);

console.log('1) Ya no se despeja hacia atras');
/cierreDelDia\(/.test(txt)
  ? mal('sigue llamando a cierreDelDia(): el pasado se seguiria moviendo')
  : ok('no queda ninguna llamada a cierreDelDia()');
/P\.serieConHistoria\(/.test(txt)
  ? ok('arma la serie con serieConHistoria()')
  : mal('no usa serieConHistoria()');

console.log('\n2) De donde sale la historia');
/function historiaPublicada\(/.test(txt) ? ok('existe historiaPublicada()') : mal('falta historiaPublicada()');
/opcion\('historia',\s*salida/.test(txt)
  ? ok('por omision la historia es el propio archivo de salida (lo que publico la corrida anterior)')
  : mal('la historia no cae por omision al archivo de salida');
/*  La LECTURA tiene que estar protegida, no "algun catch en el archivo": el
    JSON.parse tiene el suyo y buscar el texto suelto encuentra ese. */
/readFileSync\(ruta[^)]*\);?\s*\}\s*catch/.test(txt)
  ? ok('la lectura del archivo esta dentro de un try: si falta, no revienta el cierre')
  : mal('readFileSync de la historia no esta protegido: un archivo ausente tumbaria el cierre');

console.log('\n3) Lo que no cuadra se publica');
/*  Se mira el campo CON su valor: `historia:` a secas aparece tambien en el
    objeto que se le pasa a payloadJson, asi que buscarlo suelto da un falso
    verde cuando alguien renombra la clave del archivo. */
for (const [re, campo, queEs] of [[/historia:\s*x\.historia/, 'historia', 'de donde salio la serie'],
                                  [/descuadre_del_dia:\s*Array\.isArray\(x\.contrastes\)/, 'descuadre_del_dia', 'lo que el movimiento no explica'],
                                  [/posteos_retroactivos:\s*Array\.isArray\(x\.retroactivos\)/, 'posteos_retroactivos', 'dias cerrados que cambiaron']]) {
  re.test(txt) ? ok(`el payload declara ${campo} (${queEs})`) : mal(`al payload le falta ${campo}`);
}
/sin historia congelada/.test(txt)
  ? ok('y cuando no hay historia lo dice en el archivo, no solo en consola')
  : mal('sin historia el archivo no lo declara: nadie sabria que el pasado se movio');

console.log('\n4) La serie dice su propia base');
/base: r\.base/.test(txt) ? ok('cada bodega publica si vino de historia o de despeje') : mal('la bodega no declara su base');

console.log(fallas ? `\n${fallas} falla(s).` : '\nEl cierre de planta congela la historia.');
process.exit(fallas ? 1 : 0);
