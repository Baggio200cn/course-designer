'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright-core');
const {findChromium}=require('../src/server/browser-shim');
async function main(){
 const root=path.resolve(__dirname,'..'),out=path.join(root,'output/playwright/cwc-public-guide');fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({executablePath:findChromium(),headless:true,args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(path.join(root,'public/cwc-learning/index.html')).href);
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
  const download=page.waitForEvent('download');await page.locator('#download-plan').click();const d=await download;await d.saveAs(path.join(out,'组织建议.md'));
  assert(fs.readFileSync(path.join(out,'组织建议.md'),'utf8').includes('1080'));
  await page.locator('[data-lesson="0"]').click();await page.screenshot({path:path.join(out,'desktop.png'),fullPage:true});
  await page.setViewportSize({width:390,height:844});await page.locator('#role-school').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),'mobile body overflow');
  await page.screenshot({path:path.join(out,'mobile.png'),fullPage:true});
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({passed:true,roleViews:2,lessons:9,loadedDiagrams:9,caseJudgments:5,download:true,mobileOverflow:false,pageErrors:errors},null,2));
  console.log('PASS public course guide: two leader roles, nine lessons/diagrams, five evidence judgments, output previews, organization-plan download, desktop/mobile and no page errors');
 }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
