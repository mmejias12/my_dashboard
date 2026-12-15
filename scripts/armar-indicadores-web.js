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

/*  NO TODA SALIDA DE MERCANCIA ES CONSUMO DE COMPONENTES, y confundirlo da un
 *  total 245 millones mas alto. De los 180 codigos:
 *    - 11111111110 es el PALLET TERMINADO: es el producto que sale, no un
 *      insumo ($166.798.080 en 2026).
 *    - los MOD-* dicen "COSTOS MO ATRIBUIDOS A ..." y son mano de obra: su
 *      cantidad es cuantos pallets se intervinieron, o sea el DENOMINADOR del
 *      indice, no consumo ($76.985.541).
 *    - SERV-*, SERVICIO-*, TRANSP-* y REP-PAL-* son servicios internos
 *      ($1.794.486).
 *  Lo que queda son componentes: $2.502.242.331. La clase viaja en el dato para
 *  que la pagina y el Excel usen ESTA regla y no cada uno la suya. */
function claseItem(codigo) {
  const c = String(codigo || '').trim().toUpperCase();
  if (c.startsWith('MOD-FAB')) return 'fabricacion';
  if (c.startsWith('MOD-REP')) return 'reparacion';
  if (c.startsWith('REP-PAL')) return 'reparacion interna';
  if (c.startsWith('SERV') || c.startsWith('TRANSP')) return 'servicio';
  if (c === '11111111110-1' || c === '11111111110-2') return 'componente';
  if (c.startsWith('11111111110')) return 'pallet';
  return 'componente';
}

/*  La familia, para agrupar el gasto. La madera en METROS CUBICOS va aparte de
 *  la madera en piezas: medido, los mismos cuatro articulos aparecen en las dos
 *  unidades con las mismas medidas —~$178.000 el metro cubico contra ~$400 la
 *  pieza— asi que lo mas probable es que sea la misma madera en dos etapas y
 *  sumarlas cuente el gasto dos veces. Se separan para que se vea. */
const FAMILIAS = [
  ['21', 'Tablas'], ['23', 'Tablas'],
  ['22', 'Tacos y varas'], ['24', 'Tacos y varas'],
  ['30', 'Clavos'],
  ['40', 'Pintura y tinta'], ['42', 'Pintura y tinta'],
  ['47', 'Pintura y tinta'], ['48', 'Pintura y tinta'],
  ['60', 'Insumos, repuestos y EPP']
];

function esM3(desc) {
  const d = String(desc || '').toUpperCase();
  return d.indexOf('(M3)') >= 0 || /\bM3\b/.test(d);
}

function familiaDe(codigo, desc) {
  const c = String(codigo || '').trim().toUpperCase();
  const k = claseItem(c);
  if (k === 'pallet') return 'Pallet terminado';
  if (k === 'fabricacion' || k === 'reparacion') return 'Mano de obra';
  if (k === 'reparacion interna' || k === 'servicio') return 'Servicios internos';
  if (c === '11111111110-1' || c === '11111111110-2') return 'Semielaborados';
  for (const par of FAMILIAS) {
    if (c.startsWith(par[0])) {
      if (esM3(desc) && (par[1] === 'Tablas' || par[1] === 'Tacos y varas')) return par[1] + ' (en M3)';
      return par[1];
    }
  }
  return 'Otros';
}

/*  El consumo por articulo y mes, con su descripcion, su clase y su familia.
 *  Son materiales, no personas: va completo. Se conserva el monto porque las
 *  unidades no son comparables entre familias y la plata es lo unico que se
 *  suma de verdad. */
function iccWeb(cam) {
  const pi = (cam && cam.iccDetalle && cam.iccDetalle.porItem) || [];
  return {
    porItemMes: pi.map(r => ({
      item: r.item, mes: r.mes, descripcion: r.descripcion || '',
      clase: claseItem(r.item), familia: familiaDe(r.item, r.descripcion),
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
  const comp = out.icc.porItemMes.filter(r => r.clase === 'componente')
    .reduce((a, r) => a + r.monto, 0);
  const todo = out.icc.porItemMes.reduce((a, r) => a + r.monto, 0);
  console.log('  icc              ' + out.icc.porItemMes.length + ' cruces articulo-mes');
  console.log('                   componentes $' + Math.round(comp).toLocaleString('es-CL') +
              ' de $' + Math.round(todo).toLocaleString('es-CL') + ' de salidas totales');
  console.log('  campos prohibidos encontrados: 0');
  console.log('');
  console.log('  escrito ' + sal + '   ·  ' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' bytes');
  console.log('');
  console.log('  OJO: data/excel-camila.json NO se publica. Sacalo del repo y');
  console.log('  agregalo a .gitignore: trae nombres y RUT.');
}

module.exports = {
  main, armar, camionesWeb, rrhhWeb, iccWeb, camposProhibidos, ultimoDia, num,
  claseItem, familiaDe, esM3, FAMILIAS,
  args, PROHIBIDOS
};

if (require.main === module) main();
