#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/prueba-pagina-planta.js
 *
 *  Levanta planta-indices.html con el JSON real del repo, la abre con Playwright
 *  y comprueba lo que promete: los tres indices, el corte por planta, que un
 *  denominador en cero salga con raya y no con cero, que el rango filtre, y que
 *  el Excel se descargue, se abra y no traiga RUT.
 *
 *      npm i xlsx playwright --no-save
 *      node scripts/prueba-pagina-planta.js
 * ------------------------------------------------------------------------- */
const http=require('http'),fs=require('fs'),path=require('path'),os=require('os');
const { chromium }=require('playwright');
const RAIZ=process.env.RAIZ_SITIO||path.join(__dirname,'..');
const T={'.html':'text/html; charset=utf-8','.json':'application/json; charset=utf-8'};
const srv=http.createServer((rq,rs)=>{const p=path.join(RAIZ,decodeURIComponent(rq.url.split('?')[0]));
  if(!p.startsWith(RAIZ)||!fs.existsSync(p)||fs.statSync(p).isDirectory()){rs.writeHead(404);return rs.end('no');}
  rs.writeHead(200,{'Content-Type':T[path.extname(p)]||'application/octet-stream'});fs.createReadStream(p).pipe(rs);});
let ok=0,mal=0;
const es=(t,d,e)=>{if(JSON.stringify(d)===JSON.stringify(e))ok++;else{mal++;console.log('  FALLA '+t+'\n   dado '+JSON.stringify(d)+'\n   esp  '+JSON.stringify(e));}};
const ci=(t,v)=>{if(v)ok++;else{mal++;console.log('  FALLA '+t);}};
(async()=>{
  await new Promise(r=>srv.listen(0,r));
  const base='http://127.0.0.1:'+srv.address().port;
  const nav=await chromium.launch(); const pg=await nav.newPage();
  const errs=[]; pg.on('pageerror',e=>errs.push(String(e)));
  pg.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  const local=path.join(RAIZ,'node_modules/xlsx/dist/xlsx.full.min.js');
  if(fs.existsSync(local)) await pg.route('https://cdnjs.cloudflare.com/**',r=>r.fulfill({status:200,
    contentType:'application/javascript',body:fs.readFileSync(local,'utf8')}));
  await pg.goto(base+'/planta-indices.html',{waitUntil:'networkidle'});
  await pg.waitForSelector('.tarjetas',{timeout:15000});

  console.log('CARGA');
  es('sin errores de javascript',errs,[]);
  const corte=await pg.textContent('#corte');
  ci('declara el rango del dato',/2023-07-17 al 2026-12-15/.test(corte));
  ci('y cuantas lineas de SAP',/225\.282 líneas/.test(corte));
  es('el rango abre en todo el historico',await pg.inputValue('#desde'),'2023-07-17');

  console.log('\nLOS TRES INDICES DEL HISTORICO COMPLETO');
  const tar=await pg.$$eval('.t',ns=>ns.map(n=>[n.querySelector('.rot').textContent,
    n.querySelector('.val').textContent,n.querySelector('.pie').textContent]));
  tar.forEach(t=>console.log('      '+t[0]+': '+t[1]+'   ('+t[2]+')'));
  es('ICC',tar[0][1],'1,19');
  es('IUC',tar[1][1],'16,23');
  es('IUP',tar[2][1],'8,5');
  es('produccion',tar[3][1],'2.897.045');

  console.log('\nPOR PLANTA');
  const fp=await pg.$$eval('section[data-sec="plantas"] tbody tr',rs=>rs.map(r=>Array.from(r.cells).map(c=>c.textContent)));
  fp.forEach(f=>console.log('      '+f.slice(0,4).join(' | ')));
  const talca=fp.find(f=>f[0]==='Talca'), stgo=fp.find(f=>f[0]==='Santiago');
  es('Talca ICC',talca[2],'1,42'); es('Santiago ICC',stgo[2],'1,11');
  es('Talca IUC',talca[3],'21,24'); es('Santiago IUC',stgo[3],'15,07');
  ci('Talca gasta mas que Santiago',parseFloat(talca[2].replace(',','.'))>parseFloat(stgo[2].replace(',','.')));

  console.log('\nUN DENOMINADOR EN CERO NO ES CERO');
  await pg.selectOption('#grano','dia');
  await pg.fill('#desde','2026-12-01'); await pg.fill('#hasta','2026-12-15');
  await pg.click('#aplicar'); await pg.waitForTimeout(400);
  const fs2=await pg.$$eval('section[data-sec="serie"] tbody tr',rs=>rs.map(r=>Array.from(r.cells).map(c=>c.textContent)));
  const sinLitros=fs2.filter(f=>f[7]==='0');
  ci('hay dias sin litros de tinta',sinLitros.length>0);
  ci('y su IUP sale con raya, no con cero',sinLitros.every(f=>f[8]==='—'));
  console.log('      '+sinLitros.length+' dias sin tinta, IUP en raya');

  console.log('\nEL ATAJO RECORTA A LO QUE HAY');
  await pg.click('[data-a="mes"]'); await pg.waitForTimeout(300);
  const h=await pg.inputValue('#hasta');
  ci('el hasta no pasa del ultimo dia con dato',h<='2026-12-15');

  console.log('\nFILTRO POR PLANTA');
  await pg.click('[data-a="todo"]'); await pg.waitForTimeout(300);
  await pg.selectOption('#planta','Talca'); await pg.waitForTimeout(400);
  const t2=await pg.$$eval('.t .val',ns=>ns.map(n=>n.textContent));
  es('con Talca el ICC es el suyo',t2[0],'1,42');
  const fp2=await pg.$$eval('section[data-sec="plantas"] tbody tr',rs=>rs.length);
  es('y la tabla queda con una sola planta',fp2,1);

  console.log('\nLA DESCARGA');
  await pg.selectOption('#planta',''); await pg.click('[data-a="todo"]'); await pg.waitForTimeout(400);
  const [dl]=await Promise.all([pg.waitForEvent('download',{timeout:25000}),pg.click('#excel')]);
  const dest=path.join(os.tmpdir(),'planta.xlsx'); await dl.saveAs(dest);
  ci('el nombre lleva el rango',/REDTEC-indices-planta-2023-07-17_a_2026-12-15\.xlsx/.test(dl.suggestedFilename()));
  const XLSX=require('xlsx'); const wb=XLSX.readFile(dest);
  console.log('      hojas: '+wb.SheetNames.join(' | '));
  ci('abre con la Lectura',wb.SheetNames[0]==='Lectura');
  ci('y trae la sabana diaria',wb.SheetNames.indexOf('Sábana diaria')>=0);
  const lec=XLSX.utils.sheet_to_json(wb.Sheets.Lectura,{header:1});
  const fICC=lec.find(r=>String(r[0]).indexOf('ICC')===0&&r.length>2);
  ci('la Lectura trae el indice con numerador y denominador',
     fICC&&Math.abs(fICC[1]-1.188)<0.01&&fICC[3]===2897045);
  ci('y los avisos',lec.some(r=>String(r[0])==='OJO'));
  const sab=XLSX.utils.sheet_to_json(wb.Sheets['Sábana diaria'],{header:1});
  es('la sabana trae todas las filas dia-planta',sab.length-1,1943);
  ci('con los indices calculados por fila',typeof sab[1][11]==='number');
  /*  La sabana va siempre al dia aunque en pantalla se vea por mes. */
  ci('la cabecera de la sabana es diaria',sab[0][0]==='dia'&&sab[0][1]==='planta');
  /*  Y sin datos de personas. */
  ci('ninguna hoja trae RUT',!/\b\d{7,8}-[\dkK]\b/.test(JSON.stringify(
     wb.SheetNames.map(n=>XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1})))));

  await nav.close(); srv.close();
  console.log('\n'+ok+' comprobaciones'+(mal?'   '+mal+' FALLAN':', 0 fallas'));
  process.exit(mal?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
