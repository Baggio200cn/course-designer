'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const http=require('node:http');
const {chromium}=require('playwright-core');
const {findChromium}=require('../src/server/browser-shim');
async function main(){
 const root=path.resolve(__dirname,'..'),out=path.join(root,'output/playwright/cwc-public-guide');fs.mkdirSync(out,{recursive:true});
 // Snap Chromium has a private /tmp, so a host file:// URL is not portable.
 // Serve only this guide and its nine figures, never the repository root.
 const source=path.join(root,'public/cwc-learning');
 const server=http.createServer((req,res)=>{
  const name=new URL(req.url,'http://127.0.0.1').pathname;
  const file=name==='/'||name==='/index.html'?'index.html':/^\/L0[1-9]-flow\.png$/.test(name)?name.slice(1):null;
  if(!file||!['GET','HEAD'].includes(req.method)){res.writeHead(404);res.end();return;}
  fs.readFile(path.join(source,file),(error,body)=>{
   if(error){res.writeHead(404);res.end();return;}
   res.writeHead(200,{'Content-Type':file.endsWith('.html')?'text/html; charset=utf-8':'image/png','Cache-Control':'no-store'});
   res.end(req.method==='HEAD'?undefined:body);
  });
 });
 let browser;
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const base=`http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base+'/package.json')).status,404,'guide server must not expose repository files');
  browser=await chromium.launch({executablePath:findChromium(),headless:true,args:['--no-sandbox']});
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  // Capture the actual Blob bytes before the page revokes its URL. Snap's
  // private download temp directory is not visible to Playwright's Node side.
  await page.addInitScript(()=>{const original=URL.createObjectURL.bind(URL);window.__guideDownloadBodies=[];URL.createObjectURL=blob=>{if(blob instanceof Blob)window.__guideDownloadBodies.push(blob.text());return original(blob);};});
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/index.html');
  await page.locator('#role-school').click();await page.getByText('学生会向AI提问之后，学校怎样把这种使用行为变成可教、可练、可评价的能力？',{exact:true}).waitFor();
  assert.equal(await page.locator('#pilot-role').inputValue(),'school');
  await page.locator('#role-enterprise').click();assert.equal(await page.locator('#pilot-role').inputValue(),'enterprise');
  for(let n=0;n<9;n++){
   await page.locator(`[data-lesson="${n}"]`).click();assert(await page.locator('#lesson-body').innerText().then(t=>t.includes('第'+(n+1)+'节')));
   await page.locator('#lesson-body summary').filter({hasText:'展开本节流程图'}).click();
   await page.locator('#lesson-body img').evaluate(im=>im.complete&&im.naturalWidth>0?true:new Promise((res,rej)=>{im.onload=()=>res(true);im.onerror=()=>rej(Error('diagram not loaded'));}));
  }
  for(let n=0;n<5;n++){
   await page.locator(`[data-case="${n}"]`).click();await page.locator('[data-choice="confirm"]').click();
   assert((await page.locator('#case-feedback').innerText()).includes('再看一次证据'));
   await page.locator(`[data-choice="${n===0?'keep':'hold'}"]`).click();assert((await page.locator('#case-feedback').innerText()).includes('这个判断有材料支持'));
  }
  assert((await page.locator('#case-feedback').innerText()).includes('5/5'));
  for(const key of ['scope','evidence','handoff']){await page.locator(`[data-output="${key}"]`).click();assert((await page.locator('#output-demo').innerText()).length>100);}
  await page.locator('#pilot-mode').selectOption('full');assert((await page.locator('#pilot-result').innerText()).includes('1080'));
  const download=page.waitForEvent('download');await page.locator('#download-plan').click();const d=await download;assert(d.suggestedFilename().endsWith('.md'));
  const downloadBodies=await page.evaluate(()=>Promise.all(window.__guideDownloadBodies));assert(downloadBodies.length,'download must contain a real generated Blob');
  fs.writeFileSync(path.join(out,'组织建议.md'),downloadBodies[downloadBodies.length-1]);
  assert(fs.readFileSync(path.join(out,'组织建议.md'),'utf8').includes('1080'));
  await page.locator('[data-lesson="0"]').click();await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.locator('#role-school').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'mobile body overflow');
  await page.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({passed:true,roleViews:2,lessons:9,loadedDiagrams:9,caseJudgments:5,download:true,mobileOverflow:false,pageErrors:errors},null,2));
  console.log('PASS public course guide: two leader roles, nine lessons/diagrams, five evidence judgments, output previews, organization-plan download, desktop/mobile and no page errors');
 }finally{try{if(browser)await browser.close();}finally{if(server.listening)await new Promise(resolve=>server.close(resolve));}}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
