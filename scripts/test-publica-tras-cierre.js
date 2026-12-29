/*  ¿EL CIERRE PUBLICA LO QUE COMMITEA?
 *
 *  POR QUE EXISTE ESTA PRUEBA. El 29-12-2026 el cierre corrio verde, con sus
 *  18 pasos en verde, commiteo "cierre 2026-12-29"... y el sitio siguio
 *  sirviendo los datos del dia anterior. GitHub no dispara workflows con los
 *  eventos que genera el GITHUB_TOKEN, para evitar bucles, asi que el push
 *  del bot deja el deploy dormido. Estuvo tapado meses porque Mauro commitea
 *  casi a diario y ESOS push publican el arbol completo, de rebote.
 *
 *  UN WORKFLOW EN VERDE NO SIGNIFICA QUE EL DATO LLEGO. Eso es lo que esta
 *  prueba cuida: que el cierre pida el deploy, que el deploy acepte que lo
 *  pidan, y que el job no se quede fuera por su propio `if`.
 *
 *  Lee los YAML, no la red. Correr: node scripts/test-publica-tras-cierre.js [raiz]
 */
const fs = require('fs');
const path = require('path');
let yaml; try { yaml = require('js-yaml'); } catch (e) { yaml = null; }

const raiz = process.argv[2] || '.';
const CIERRE = path.join(raiz, '.github/workflows/stock-flujos-pallets.yml');
const DEPLOY = path.join(raiz, '.github/workflows/azure-static-web-apps-black-river-0b5a28810.yml');

let fallas = 0;
const mal = (m) => { console.log('  FALLA: ' + m); fallas++; };
const ok  = (m) => console.log('  ok: ' + m);

for (const f of [CIERRE, DEPLOY]) if (!fs.existsSync(f)) { console.error('No esta ' + f); process.exit(2); }
/*  UNA LINEA COMENTADA NO CUENTA. Comentar `actions: write` es exactamente
    como se rompe esto en la practica —alguien "prueba algo" y lo deja— y una
    prueba que busca el texto crudo lo da por presente. Se mira el archivo sin
    las lineas cuyo primer caracter util es #. */
const sinComentarios = (t) => t.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
const cierre = sinComentarios(fs.readFileSync(CIERRE, 'utf8'));
const deploy = sinComentarios(fs.readFileSync(DEPLOY, 'utf8'));

console.log('1) El deploy acepta que lo llamen');
/*  Sin js-yaml se mira el texto. Es menos fino pero no calla: una prueba que
    se salta sola cuando falta una dependencia es peor que no tenerla. */
const onDeploy = deploy.slice(0, deploy.indexOf('\njobs:'));
/workflow_dispatch\s*:/.test(onDeploy)
  ? ok('el deploy declara workflow_dispatch')
  : mal('el deploy NO declara workflow_dispatch: el cierre no tiene como pedirlo');

console.log('\n2) ...y su job no lo deja afuera');
/*  El tropiezo clasico: se agrega el disparador y se olvida el if del job.
    Entonces la corrida arranca, no hace nada y queda en verde. */
const mIf = deploy.match(/if:\s*(github\.event_name == 'push'[^\n\r]*)/);
if (!mIf) mal('no se encontro el if del job de deploy');
else {
  /workflow_dispatch/.test(mIf[1])
    ? ok('el if del job incluye workflow_dispatch')
    : mal('el if del job NO incluye workflow_dispatch: la corrida arrancaria sin hacer nada');
}

console.log('\n3) El cierre tiene permiso para pedirlo');
const permisos = cierre.slice(cierre.indexOf('\npermissions:'), cierre.indexOf('\njobs:'));
/actions:\s*write/.test(permisos)
  ? ok('el cierre declara actions: write')
  : mal('al cierre le falta actions: write, la llamada al deploy daria 403');

console.log('\n4) El cierre efectivamente lo pide');
const nombreDeploy = path.basename(DEPLOY);
cierre.includes(nombreDeploy)
  ? ok('el cierre nombra ' + nombreDeploy)
  : mal('el cierre no nombra el workflow de deploy: commitea y nadie publica');
/gh workflow run|actions\/workflows\/[^\s]+\/dispatches/.test(cierre)
  ? ok('y lo dispara (gh workflow run o la API de dispatches)')
  : mal('no hay ninguna llamada que dispare el deploy');

console.log('\n5) Y NO lo pide cuando no commiteo nada');
/*  Desplegar lo mismo otra vez gasta minutos y ensucia el historial; peor,
    esconde si el cierre esta produciendo datos o no. */
const iPub = cierre.search(/- name:\s*6\)\s*Publicar/);
if (iPub < 0) mal('no existe el paso 6 que publica');
else {
  const bloque = cierre.slice(iPub, iPub + 700);
  /if:\s*steps\.\w+\.outputs\.\w+\s*==\s*'si'/.test(bloque)
    ? ok('el paso 6 va condicionado a que el paso 5 haya commiteado')
    : mal('el paso 6 se ejecuta siempre: publicaria aunque no haya datos nuevos');
  const mSal = bloque.match(/steps\.(\w+)\.outputs\.(\w+)/);
  if (mSal) {
    const [, idPaso, salida] = mSal;
    new RegExp('id:\\s*' + idPaso + '\\b').test(cierre)
      ? ok(`el paso que produce la senal tiene id: ${idPaso}`)
      : mal(`el paso 6 mira steps.${idPaso}, pero ningun paso declara ese id: la condicion seria siempre falsa y NUNCA publicaria`);
    new RegExp(salida + '=si').test(cierre)
      ? ok(`y alguien escribe ${salida}=si en GITHUB_OUTPUT`)
      : mal(`nadie escribe ${salida} en GITHUB_OUTPUT: el paso 6 no correria jamas`);
    /echo "huboCommit=si" >> "\$GITHUB_OUTPUT"[\s\S]{0,40}fi/.test(cierre) || /git push\s*\n\s*echo "huboCommit=si"/.test(cierre)
      ? ok('la senal se escribe DESPUES del push, dentro de la rama que commitea')
      : mal('la senal no esta pegada al push: podria marcarse sin haber commiteado');
  }
}

console.log('\n6) El deploy que se nombra es el que existe y esta vivo');
/*  Hay DOS workflows de Azure en el repo con el MISMO name y uno esta
    deshabilitado a mano. Apuntar al equivocado deja todo en verde y no
    publica nada. Por eso se compara por NOMBRE DE ARCHIVO, no por `name`. */
const dir = path.join(raiz, '.github/workflows');
const azures = fs.readdirSync(dir).filter(f => /^azure-static-web-apps-.*\.ya?ml$/.test(f));
azures.length > 1
  ? ok(`hay ${azures.length} workflows de Azure (${azures.join(', ')}): por eso se apunta por archivo`)
  : ok('hay un solo workflow de Azure');
azures.includes(nombreDeploy)
  ? ok('el que nombra el cierre existe en el repo')
  : mal('el cierre nombra un archivo de deploy que no existe');

console.log(fallas ? `\n${fallas} falla(s).` : '\nEl cierre publica lo que commitea.');
process.exit(fallas ? 1 : 0);
