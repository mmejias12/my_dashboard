#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/test-export-spot.js
 *
 *  Prueba la exportacion de transportes-pagos.html SIN navegador: saca las
 *  funciones del propio HTML y arma el libro con datos de prueba, celda por
 *  celda. Lo que se comprueba es lo que falla en papel y no en pantalla —
 *  una suma bajo la columna equivocada, o una columna de personas que se cuela
 *  en el archivo que sale de la empresa.
 * ------------------------------------------------------------------------- */
'use strict';
const fs = require('fs');
const XLSX = require('xlsx');

const html = fs.readFileSync(process.argv[2], 'utf8');
const saca = re => { const m = html.match(re); if (!m) { console.error('no se encontro ' + re); process.exit(2); } return m[0]; };

const ctx = { XLSX: XLSX, fmtDate: d => String(d).slice(0, 10) };
const fuente = [
  saca(/const COLS_SPOT = \[[\s\S]*?\n\];/),
  saca(/const COLS_RESUMEN = \[[\s\S]*?\n\];/),
  saca(/const colsVisibles = [\s\S]*?\n/),
  saca(/const filasDe = [\s\S]*?\n/),
  saca(/function filaTotal\(cols, sumas\) \{[\s\S]*?\n\}/),
  saca(/function libroExcel\(data, conChofer\)\{[\s\S]*?\n  return wb;\n\}/)
].join('\n');
const mod = new Function('XLSX', 'fmtDate', fuente +
  '; return {COLS_SPOT, COLS_RESUMEN, colsVisibles, filasDe, filaTotal, libroExcel};')(ctx.XLSX, ctx.fmtDate);

let ok = 0, mal = 0;
const es = (t, d, e) => { if (JSON.stringify(d) === JSON.stringify(e)) ok++;
  else { mal++; console.log('  FALLA ' + t + '\n    dado ' + JSON.stringify(d) + '\n    esperado ' + JSON.stringify(e)); } };
const ci = (t, v) => { if (v) ok++; else { mal++; console.log('  FALLA ' + t); } };

const VIAJES = [
  { semana:45, clienteOrigenStr:'REDTEC', clienteDestinoStr:'TRENDY', nroPedido:1001, dteNro:'F1',
    operacion:'Emision', etapaOperacion:'Cerrado', lineaNegocios:'Pool', tipoOperacion:'Emision',
    claseOp:'Rojo', fechaConfirmacion:'2026-11-03', cantidadConfirmada:540,
    bodegaOrigenStr:'REDTEC SANTIAGO', bodegaDestinoStr:'INDUSTRIA DE ALIMENTOS TRENDY',
    patente:'CCRC36', chofer:'JUAN CARLOS VEGA', capacidad:540, razonSocial:'TRANSPORTES CHOVELLEN SPA',
    valorUnit:120, total:64800, observacion:'' },
  { semana:45, clienteOrigenStr:'ARCOR', clienteDestinoStr:'REDTEC', nroPedido:1002, dteNro:'F2',
    operacion:'Retiro', etapaOperacion:'Retiro Cerrado', lineaNegocios:'Pool', tipoOperacion:'Retiro',
    claseOp:'Rojo', fechaConfirmacion:'2026-11-04', cantidadConfirmada:260,
    bodegaOrigenStr:'ARCOR CERRILLOS Gral. Velasquez 9309', bodegaDestinoStr:'REDTEC SANTIAGO',
    patente:'CCRC36', chofer:'JUAN CARLOS VEGA', capacidad:540, razonSocial:'TRANSPORTES CHOVELLEN SPA',
    valorUnit:146, total:37960, observacion:'' },
  { semana:46, clienteOrigenStr:'REDTEC', clienteDestinoStr:'COLGATE', nroPedido:1003, dteNro:'F3',
    operacion:'Emision', etapaOperacion:'Cerrado', lineaNegocios:'Pool', tipoOperacion:'Emision',
    claseOp:'Blanco RT', fechaConfirmacion:'2026-11-10', cantidadConfirmada:252,
    bodegaOrigenStr:'REDTEC SANTIAGO', bodegaDestinoStr:'COLGATE INOCUO CBP',
    patente:'BJCL13', chofer:'ISMAEL CAMPOS', capacidad:252, razonSocial:'ISMAEL CAMPOS',
    valorUnit:148, total:37296, observacion:'' }
];

const leer = (wb, hoja) => XLSX.utils.sheet_to_json(wb.Sheets[hoja], { header:1, defval:'' });

console.log('EL LIBRO INTERNO, CON CHOFER');
const wbI = mod.libroExcel(VIAJES, true);
es('las hojas', wbI.SheetNames, ['SPOT','BJCL13','CCRC36','Resumen']);
const spotI = leer(wbI, 'SPOT');
es('21 columnas', spotI[0].length, 21);
ci('la columna Chofer esta', spotI[0].indexOf('Chofer') >= 0);
es('una fila por viaje', spotI.length - 1, 3);

console.log('\nLA FILA DE TOTAL CAE BAJO SU PROPIA COLUMNA');
/*  Este es el defecto que habia: el total de pallets se escribia por posicion
 *  y terminaba bajo VALOR UNIT, que es una tarifa. Quien lee la planilla ve un
 *  numero de cuatro cifras en la columna del precio unitario. */
const hCC = leer(wbI, 'CCRC36');
const cab = hCC[0];
const tot = hCC[hCC.length - 1];
const bajo = nombre => tot[cab.indexOf(nombre)];
es('el rotulo TOTAL va bajo Patente', bajo('Patente'), 'TOTAL');
es('los pallets van bajo Cantidad Confirmada', bajo('Cantidad Confirmada'), 800);
es('el monto va bajo TOTAL', bajo('TOTAL'), 102760);
es('y VALOR UNIT queda vacio en la fila de total', bajo('VALOR UNIT'), '');
es('la fila de total tiene tantas celdas como columnas', tot.length, cab.length);
/*  800 = 540 + 260 de los dos viajes de CCRC36; 102.760 = 64.800 + 37.960. */
es('la hoja de la otra patente suma lo suyo',
   leer(wbI,'BJCL13')[leer(wbI,'BJCL13').length-1][cab.indexOf('Cantidad Confirmada')], 252);

console.log('\nEL LIBRO PARA ENVIAR FUERA');
const wbE = mod.libroExcel(VIAJES, false);
const spotE = leer(wbE, 'SPOT');
es('una columna menos', spotE[0].length, 20);
es('la columna Chofer no esta', spotE[0].indexOf('Chofer'), -1);
/*  Lo demas tiene que quedar igual: si al sacar una columna se corren las
 *  otras, el archivo que sale de la empresa queda con los valores cambiados
 *  de lugar y nadie lo nota hasta que el otro lado reclama. */
['Patente','CAPACIDAD','RAZON SOCIAL','VALOR UNIT','TOTAL','Cantidad Confirmada'].forEach(c =>
  es('la columna ' + c + ' sigue trayendo su valor',
     spotE[1][spotE[0].indexOf(c)], spotI[1][spotI[0].indexOf(c)]));
const totE = leer(wbE,'CCRC36')[leer(wbE,'CCRC36').length-1];
const cabE = leer(wbE,'CCRC36')[0];
es('y el total sigue bajo su columna', totE[cabE.indexOf('Cantidad Confirmada')], 800);
es('el monto tambien', totE[cabE.indexOf('TOTAL')], 102760);

/*  Ningun nombre de conductor puede quedar en NINGUNA hoja, ni en el resumen,
 *  ni en las hojas por patente. */
const choferes = [...new Set(VIAJES.map(v => v.chofer))];
const textoDe = wb => wb.SheetNames.map(h => JSON.stringify(leer(wb,h))).join(' ');
const crudoE = textoDe(wbE);
choferes.forEach(ch => {
  /*  ISMAEL CAMPOS es ademas razon social: ahi el nombre es la contraparte
   *  comercial, no el conductor, y por eso se espera que siga. */
  const esRazon = VIAJES.some(v => v.razonSocial === ch);
  if (esRazon) ci('"' + ch + '" sigue, pero como razon social', crudoE.indexOf(ch) >= 0);
  else es('"' + ch + '" no aparece en ninguna hoja', crudoE.indexOf(ch), -1);
});
ci('con chofer, el conductor si aparece', textoDe(wbI).indexOf('JUAN CARLOS VEGA') >= 0);

console.log('\nEL RESUMEN');
const resI = leer(wbI,'Resumen'), resE = leer(wbE,'Resumen');
ci('con chofer el resumen lo trae', resI[0].indexOf('Chofer') >= 0);
es('sin chofer no', resE[0].indexOf('Chofer'), -1);
es('el resumen tiene una fila por patente', resE.length - 1, 2);
const iNeto = resE[0].indexOf('Neto'), iIva = resE[0].indexOf('IVA 19%'), iTot = resE[0].indexOf('Total');
const fCC = resE.find(r => r[0] === 'CCRC36');
es('neto de la patente', fCC[iNeto], 102760);
ci('el IVA es el 19% del neto', Math.abs(fCC[iIva] - 102760*0.19) < 0.001);
ci('y el total es neto mas IVA', Math.abs(fCC[iTot] - (102760 + 102760*0.19)) < 0.001);

console.log('\nSIN DATOS');
const vacio = mod.libroExcel([], false);
es('igual arma SPOT y Resumen', vacio.SheetNames, ['SPOT','Resumen']);
es('con sus encabezados', leer(vacio,'SPOT')[0].length, 20);

console.log('\n' + ok + ' comprobaciones' + (mal ? '   ' + mal + ' FALLAN' : ', 0 fallas'));
process.exit(mal ? 1 : 0);
