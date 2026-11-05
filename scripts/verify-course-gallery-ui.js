'use strict';
const assert=require('node:assert/strict'), path=require('node:path'), fs=require('node:fs');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
(async()=>{
 const bundle=await build({stdin:{contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import Gallery from './src/renderer/src/v2/CourseImageGallery';
 import visual from './src/shared/ppt-visual-review';
 const pages=[1,2,3].map(n=>({id:'p1',pageNumber:1,_lessonNumber:n,title:['试点范围卡','证据对照表','故障日志'][n-1],revision:'r1',imagePrompt:'画面'+n,needImage:true,
 imagePath:n===3?'':'/fixture/'+n,visualReview:{sources:[{term:'试验',sourceName:'课堂案例',evidence:'证据摘录'}],teachingUse:'核对本节证据',route:'ai'}}));
 const api={async pptStoryboardPromptsV2(p){window.calls.push(p);
 if(p.courseGallery)return {success:true,data:{lessons:pages.map(x=>({lessonNumber:x._lessonNumber,topic:x.title,pages:[x]}))}};
 const x=pages.find(y=>y._lessonNumber===p.lessonNumber);if(p.courseGalleryAction==='generate'){x.visualReview={...x.visualReview,generationOrder:{status:'unknown'}};return {success:false,error:'上游超时，保留原图'};}
 if(p.courseGalleryAction==='reconcile'){if(!p.confirmedNoActiveOrder)throw Error('未核对订单');x.visualReview={...x.visualReview,generationOrder:{status:'reconciled'}};return {success:true,data:{page:x}};}
 x.imagePrompt=p.imagePrompt;x.revision='r2';x.visualReview={...x.visualReview,teachingUse:p.teachingUse,confirmed:p.reviewed,reviewedSnapshot:visual.snapshot(x)};return {success:true,data:{page:x}};}};
 window.calls=[];createRoot(document.getElementById('root')).render(<Gallery api={api} notebookId={19} toLocalImgSrc={v=>'https://test.invalid'+v}/>);
 `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,outdir:'out',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:880}});
  await page.route('https://test.invalid/fixture/*',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="teal"/></svg>'}));
  await page.setContent('<div id="root"></div>');
  for(const f of bundle.outputFiles) {if(f.path.endsWith('.css')) await page.addStyleTag({content:f.text});else await page.addScriptTag({content:f.text});}
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('整课配图总览');
  for(const [n,title] of ['试点范围卡','证据对照表','故障日志'].entries()){
    await click('放大第'+(n+1)+'节 P1 '+title); await page.getByRole('heading',{name:new RegExp('P1 · '+title)}).waitFor();
    await click('← 全部缩略图');
  }
  await click('放大第2节 P1 证据对照表');await page.getByLabel('本页画面描述').fill('以逐条证据对照为主体');
  await page.getByLabel('我已核对此页方案与教学依据').check();await click('只保存本页修改');await page.getByText('本页已保存，未生成图片。').waitFor();
  assert.equal(await page.getByRole('button',{name:'仅生成这张配图'}).isEnabled(),false);
  await page.getByLabel('同意仅本页调用生图模型').check();await click('仅生成这张配图');await page.getByText('上游超时，保留原图').waitFor();
  assert.equal(await page.locator('.cg-art img').getAttribute('src'),'https://test.invalid/fixture/2');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction).map(x=>[x.courseGalleryAction,x.lessonNumber,x.pageId,x.acceptCharge,x.revision])),
     [['save',2,'p1',false,'r1'],['generate',2,'p1',true,'r2']]);
  await page.getByRole('button',{name:'已核对平台订单'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'仅生成这张配图'}).isEnabled(),false);
  page.once('dialog',d=>d.accept());await click('已核对平台订单');await page.getByText('已记录核对结果，没有提交新的生图订单。').waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction==='generate').length),1);
  await click('上一页');assert.equal(await page.getByLabel('本页画面描述').inputValue(),'画面1');
  if(process.env.YUKE_GALLERY_SCREENSHOT){const file=path.resolve(process.env.YUKE_GALLERY_SCREENSHOT);fs.mkdirSync(path.dirname(file),{recursive:true});await page.screenshot({path:file});}
  await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
  console.log('Chromium: every thumbnail opens, missing page opens, per-page draft and paid consent, upstream failure keeps picture, same page ID in different lessons stays isolated.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
