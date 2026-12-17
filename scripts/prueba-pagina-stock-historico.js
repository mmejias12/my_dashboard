#!/usr/bin/env node
/* ---------------------------------------------------------------------------
 *  scripts/prueba-pagina-stock-historico.js
 *
 *  Levanta stock-historico.html con el JSON real del repo y comprueba lo que
 *  promete: que el cierre de todo el historico sea el 220.109 que dice SAP, que
 *  la suma por socio cuadre con el total, que un rango que empieza despues NO
 *  reinicie el saldo, que la serie muestre el NIVEL y no la suma de los dias, y
 *  que el Excel se descargue, se abra y traiga la sabana completa.
 *
 *      npm i xlsx playwright --no-save
 *      node scripts/prueba-pagina-stock-historico.js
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
const n=s=>Number(String(s).replace(/\./g,'').replace(',','.'));
(async()=>{
  await new Promise(r=>srv.listen(0,r));
  const base='http://127.0.0.1:'+srv.address().port;
  const nav=await chromium.launch(); const pg=await nav.newPage();
  const errs=[]; pg.on('pageerror',e=>errs.push(String(e)));
  pg.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
  const local=path.join(RAIZ,'node_modules/xlsx/dist/xlsx.full.min.js');
  if(fs.existsSync(local)) await pg.route('https://cdnjs.cloudflare.com/**',r=>r.fulfill({status:200,
    contentType:'application/javascript',body:fs.readFileSync(local,'utf8')}));
  await pg.goto(base+'/stock-historico.html',{waitUntil:'networkidle'});
  await pg.waitForSelector('.tarjetas',{timeout:20000});

  console.log('CARGA');
  es('sin errores de javascript',errs,[]);
  const corte=await pg.textContent('#corte');
  ci('declara el rango del informe',/2023-07-16 al 2026-12-11/.test(corte));
  ci('y el volumen',/1\.245 días/.test(corte)&&/93\.375 filas/.test(corte));

  console.log('\nTODO EL HISTORICO');
  const tar=await pg.$$eval('.t',ns=>ns.map(x=>[x.querySelector('.rot').textContent,
    x.querySelector('.val').textContent,x.querySelector('.pie').textContent]));
  tar.forEach(t=>console.log('      '+t[0]+': '+t[1]+'  ('+t[2]+')'));
  /*  El cierre tiene que dar el mismo 220.109 que cuadramos contra nuestra
      suma de socios hace dos dias. */
  es('el cierre es el de SAP',n(tar[0][1]),220109);
  es('la apertura es el primer dia del informe',n(tar[1][1]),143314);
  es('y el cambio es la diferencia',n(tar[2][1]),220109-143314);

  console.log('\nPOR SOCIO');
  const fso=await pg.$$eval('section[data-sec="socios"] tbody tr',rs=>rs.map(r=>Array.from(r.cells).map(c=>c.textContent)));
  console.log('      socios con saldo o movimiento: '+fso.length);
  fso.slice(0,4).forEach(f=>console.log('      '+f.slice(0,5).join(' | ')));
  const pie=await pg.$$eval('section[data-sec="socios"] tfoot td',ts=>ts.map(t=>t.textContent));
  es('el total por socio cuadra con el cierre',n(pie[3]),220109);
  /*  La suma de los cierres por socio tiene que dar el total: si no, la pagina
      estaria perdiendo o duplicando socios. */
  es('y es la suma de las filas',fso.reduce((a,f)=>a+n(f[3]),0),220109);

  console.log('\nUN RANGO QUE EMPIEZA DESPUES NO REINICIA EL SALDO');
  await pg.fill('#desde','2026-12-01'); await pg.fill('#hasta','2026-12-11');
  await pg.click('#aplicar'); await pg.waitForTimeout(500);
  const t2=await pg.$$eval('.t .val',ns=>ns.map(x=>x.textContent));
  const p2=await pg.$$eval('.t .pie',ns=>ns.map(x=>x.textContent));
  console.log('      cierre '+t2[0]+'   apertura '+t2[1]+'   cambio '+t2[2]);
  es('el cierre del 11-dic',n(t2[0]),220109);
  ci('la apertura NO es cero',n(t2[1])>200000);
  ci('y dice que es el cierre del dia anterior',/día anterior/.test(p2[1]));

  console.log('\nLA SERIE ES UN NIVEL, NO UNA SUMA');
  await pg.selectOption('#grano','dia'); await pg.waitForTimeout(400);
  const fse=await pg.$$eval('section[data-sec="serie"] tbody tr',rs=>rs.map(r=>Array.from(r.cells).map(c=>c.textContent)));
  console.log('      '+fse.length+' dias; ultimo: '+fse[fse.length-1].join(' | '));
  es('el ultimo dia de la serie trae el cierre',n(fse[fse.length-1][1]),220109);
  ci('y no la suma de los dias',fse.reduce((a,f)=>a+n(f[1]),0)>220109);
  es('son once dias',fse.length,11);

  console.log('\nLA DESCARGA');
  await pg.click('[data-a="todo"]'); await pg.waitForTimeout(600);
  const [dl]=await Promise.all([pg.waitForEvent('download',{timeout:40000}),pg.click('#excel')]);
  const dest=path.join(os.tmpdir(),'stockhist.xlsx'); await dl.saveAs(dest);
  ci('el nombre lleva el rango',/REDTEC-stock-historico-2023-07-16_a_2026-12-11\.xlsx/.test(dl.suggestedFilename()));
  const XLSX=require('xlsx'); const wb=XLSX.readFile(dest);
  console.log('      hojas: '+wb.SheetNames.join(' | '));
  ci('abre con la Lectura',wb.SheetNames[0]==='Lectura');
  ci('trae la sabana diaria',wb.SheetNames.indexOf('Sábana diaria')>=0);
  const sab=XLSX.utils.sheet_to_json(wb.Sheets['Sábana diaria'],{header:1});
  es('la sabana trae las 93.375 filas',sab.length-1,93375);
  ci('con dia, bodega y socio',sab[0][0]==='dia'&&sab[0][1]==='bodega'&&sab[0][2]==='socio');
  ci('y el stock como numero',typeof sab[1][5]==='number');
  const lec=XLSX.utils.sheet_to_json(wb.Sheets.Lectura,{header:1});
  ci('la Lectura trae apertura y cierre',lec.some(r=>r[0]==='Cierre'&&r[1]===220109));
  ci('y advierte que el stock es un nivel',lec.some(r=>/nunca una suma/.test(String(r[1]||''))));
  console.log('      archivo: '+fs.statSync(dest).size+' bytes');

  await nav.close(); srv.close();
  console.log('\n'+ok+' comprobaciones'+(mal?'   '+mal+' FALLAN':', 0 fallas'));
  process.exit(mal?1:0);
})().catch(e=>{console.error(e);process.exit(1);});
