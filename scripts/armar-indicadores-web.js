#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/armar-indicadores-web.js
 *
 *  Toma data/excel-camila.json —que es PRIVADO y no se publica— y escribe
 *  data/indicadores-extra.json, que si se publica, ya sin datos de personas.
 *
 *  POR QUE EXISTE UN PASO APARTE Y NO LO HACE EL EXTRACTOR
 *  El extractor extrae; este publica. Separarlos deja la anonimizacion en un
 *  solo lugar, con sus propias pruebas, en vez de mezclada con el acceso al
 *  storage. Si manana cambia la forma de Talana, el extractor cambia y esta
 *  regla no.
 *
 *  QUE SE SACA, Y ES EL PUNTO DE ESTE ARCHIVO
 *  El bloque de ausencias de Talana trae employeeName, identification (el RUT)
 *  y el tipo de permiso de cada persona. En staticwebapp.config.json la regla
 *  /* deja data/* legible para CUALQUIER usuario autenticado, asi que publicar
 *  ese bloque tal cual expone la nomina entera —nombre, RUT y licencias— a toda
 *  la empresa. Aca sale solo el agregado: cuantas personas por area, cuantas
 *  altas por mes y cuantas ausencias de cada tipo por mes. Ninguna fila
 *  identifica a nadie.
 *
 *  La lista de campos prohibidos es explicita y la prueba la recorre sobre el
 *  JSON ya serializado: si manana alguien agrega un campo con nombre o RUT, la
 *  prueba falla antes de que el archivo llegue a la web.
 *
 *  SOLO LEE Y ESCRIBE ARCHIVOS LOCALES. No toca SAP, Talana ni el storage.
 *
 *  Uso:
 *    node scripts/armar-indicadores-web.js
 *    node scripts/armar-indicadores-web.js --entrada=data/excel-camila.json --salida=data/indicadores-extra.json
 * ------------------------------------------------------------------------- */
'use strict';

const fs = require('fs');
const path = require('path');

/*  Campos que NO pueden viajar a la web, por nombre. Se comprueban sobre el
 *  JSON serializado, no sobre la forma que uno cree que tiene. */
const PROHIBIDOS = [
  'employeeName', 'employeeCode', 'identification', 'rut', 'nombre',
  'birthDate', 'contratoId', 'email', 'chofer', 'nombreChofer', 'RUTChofer'
];

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

function ultimoDia(mes) {
  const a = +mes.slice(0, 4), m = +mes.slice(5, 7);
  return mes + '-' + String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0');
}

/* ------------------------------------------------------------- CAMIONES -- */

/*  La flota propia son las patentes que viajan CON capacidad: una patente sin
 *  capacidad es de un tercero y no es nuestra carga. La patente SI se publica
 *  —es de la empresa, va en la guia y no identifica a una persona— pero el
 *  chofer NO: ese es un trabajador. */
function camionesWeb(cam) {
  const pm = ((cam && cam.camiones && cam.camiones.porPatenteMes) || [])
    .filter(r => r && r.capacidad);
  return {
    porPatenteMes: pm.map(r => ({
      patente: r.patente, mes: r.mes, capacidad: num(r.capacidad),
      transportista: r.razonSocial || '',
      operaciones: num(r.operaciones), pallets: num(r.pallets)
    })),
    porMes: ((cam && cam.camiones && cam.camiones.porMes) || []).map(m => ({
      mes: m.mes, operaciones: num(m.operaciones), pallets: num(m.pallets),
      patentes: num(m.patentes)
    })),
    sinPatente: {
      filas: num(cam && cam.camiones && cam.camiones.sinPatente && cam.camiones.sinPatente.filas),
      pallets: num(cam && cam.camiones && cam.camiones.sinPatente && cam.camiones.sinPatente.pallets)
    }
  };
}

/* ----------------------------------------------------------------- RRHH -- */

/*  Agregado y nada mas. La dotacion al cierre de cada mes se arma contando a
 *  los vigentes de HOY que ya estaban contratados en ese mes: subestima a quien
 *  entro y salio dentro del anio, y eso queda dicho en el propio JSON para que
 *  la pagina lo muestre en vez de que alguien lo descubra despues. */
function rrhhWeb(cam) {
  const emps = (cam && cam.rrhh && cam.rrhh.empleados) || [];
  const aus = (cam && cam.rrhh && cam.rrhh.ausencias) || [];

  const porArea = {};
  for (const e of emps) {
    const k = (e && (e.area1 || e.departmentName)) || '(sin área)';
    porArea[k] = (porArea[k] || 0) + 1;
  }

  const tipos = [];
  for (const b of aus) {
    for (const f of ((b && b.filas) || [])) {
      const t = (f && f.permissionTypeName) || '(sin tipo)';
      if (tipos.indexOf(t) < 0) tipos.push(t);
    }
  }
  tipos.sort();

  const meses = [];
  for (const b of aus) {
    const fin = ultimoDia(b.mes);
    const filas = (b && b.filas) || [];
    const porTipo = {};
    for (const t of tipos) porTipo[t] = 0;
    let dias = 0;
    for (const f of filas) {
      const t = (f && f.permissionTypeName) || '(sin tipo)';
      porTipo[t] = (porTipo[t] || 0) + 1;
      dias += num(f && f.dias);
    }
    meses.push({
      mes: b.mes,
      dotacion: emps.filter(e => String((e && e.fechaContratacion) || '9999') <= fin).length,
      altas: emps.filter(e => String((e && e.fechaContratacion) || '').slice(0, 7) === b.mes).length,
      ausencias: porTipo,
      diasAusencia: dias
    });
  }

  return {
    _ojo: 'El snapshot de Talana guarda solo a las personas vigentes, asi que ' +
          'quien ya no esta no aparece. La dotacion al cierre cuenta a los ' +
          'vigentes de hoy que ya estaban contratados ese mes: subestima a ' +
          'quien entro y salio durante el ano.',
    vigentes: emps.length,
    porArea, tipos, meses
  };
}

/* ------------------------------------------------------------------ ICC -- */

/*  El consumo por articulo y mes, con su descripcion. Son materiales, no
 *  personas: va completo. Se conserva el monto porque las unidades no son
 *  comparables entre familias —hay articulos en metros cubicos— y la plata es
 *  lo unico que se suma. */
function iccWeb(cam) {
  const pi = (cam && cam.iccDetalle && cam.iccDetalle.porItem) || [];
  return {
    porItemMes: pi.map(r => ({
      item: r.item, mes: r.mes, descripcion: r.descripcion || '',
      cantidad: num(r.cantidad), monto: num(r.monto), lineas: num(r.lineas)
    }))
  };
}

/* ------------------------------------------------------------- el filtro -- */

/*  La red de seguridad: recorre el resultado ya armado y devuelve los campos
 *  prohibidos que encontro. No "limpia" —si encuentra algo, el script se
 *  detiene— porque limpiar en silencio esconde el error de quien lo agrego. */
function camposProhibidos(obj, prohibidos) {
  const malos = [];
  const lista = prohibidos || PROHIBIDOS;
  const visto = new Set();
  (function hurgar(v) {
    if (v === null || typeof v !== 'object') return;
    if (visto.has(v)) return;
    visto.add(v);
    if (Array.isArray(v)) { for (const x of v) hurgar(x); return; }
    for (const k of Object.keys(v)) {
      if (lista.indexOf(k) >= 0 && malos.indexOf(k) < 0) malos.push(k);
      hurgar(v[k]);
    }
  })(obj);
  return malos;
}

function armar(cam) {
  return {
    _que_es: 'Indicadores 2026 para la pagina de consulta. Agregado y sin datos de personas.',
    generado: new Date().toISOString(),
    corte: String((cam && cam.generado) || '').slice(0, 10),
    rango: (cam && cam.rango) || null,
    camiones: camionesWeb(cam),
    rrhh: rrhhWeb(cam),
    icc: iccWeb(cam)
  };
}

/* ----------------------------------------------------------------- main -- */

function args(argv) {
  const o = {};
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) o[m[1]] = m[2] === undefined ? true : m[2];
  }
  return o;
}

function main(argv) {
  const o = args(argv || process.argv.slice(2));
  const ent = path.resolve(String(o.entrada || 'data/excel-camila.json'));
  const sal = path.resolve(String(o.salida || 'data/indicadores-extra.json'));
  if (!fs.existsSync(ent)) {
    console.error('No existe ' + ent + '\nCorre antes scripts/extraer-excel-camila.js --icc=inventorygenexits/');
    process.exit(2);
  }
  const cam = JSON.parse(fs.readFileSync(ent, 'utf8'));
  const out = armar(cam);

  const malos = camposProhibidos(out);
  if (malos.length) {
    console.error('SE DETUVO: el resultado trae campos que no pueden publicarse: ' + malos.join(', '));
    console.error('Arregla la funcion que los dejo pasar; no se publica nada.');
    process.exit(3);
  }

  fs.mkdirSync(path.dirname(sal), { recursive: true });
  fs.writeFileSync(sal, JSON.stringify(out));
  const n = fs.statSync(sal).size;
  console.log('');
  console.log('INDICADORES PARA LA WEB   (agregado, sin datos de personas)');
  console.log('  corte            ' + out.corte);
  console.log('  camiones         ' + out.camiones.porPatenteMes.length + ' cruces patente-mes de la flota');
  console.log('  rrhh             ' + out.rrhh.vigentes + ' vigentes · ' +
              Object.keys(out.rrhh.porArea).length + ' areas · ' + out.rrhh.tipos.length + ' tipos de ausencia');
  console.log('  icc              ' + out.icc.porItemMes.length + ' cruces articulo-mes');
  console.log('  campos prohibidos encontrados: 0');
  console.log('');
  console.log('  escrito ' + sal + '   ·  ' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' bytes');
  console.log('');
  console.log('  OJO: data/excel-camila.json NO se publica. Sacalo del repo y');
  console.log('  agregalo a .gitignore: trae nombres y RUT.');
}

module.exports = {
  main, armar, camionesWeb, rrhhWeb, iccWeb, camposProhibidos, ultimoDia, num,
  args, PROHIBIDOS
};

if (require.main === module) main();
