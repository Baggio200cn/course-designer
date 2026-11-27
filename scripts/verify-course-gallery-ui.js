'use strict';
const assert=require('node:assert/strict'), path=require('node:path'), fs=require('node:fs');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
(async()=>{
 const bundle=await build({stdin:{contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import Gallery from './src/renderer/src/v2/CourseImageGallery';
 import visual from './src/shared/ppt-visual-review';
 const pages=[1,2,3].map(n=>({id:'p1',pageNumber:1,_lessonNumber:n,title:['试点范围卡','证据对照表','故障日志'][n-1],revision:'r1',keyContent:['本页真实教学内容'+n],imagePrompt:'画面'+n,needImage:true,
 imagePath:n===3?'':'/fixture/'+n,visualReview:{sources:[{term:'试验',sourceName:'课堂案例',evidence:'证据摘录'}],teachingUse:'核对本节证据',route:'ai',...(n===1?{teachingPlan:{sourceFingerprint:'old'}}:{})}}));
 const api={async pptStoryboardPromptsV2(p){window.calls.push(p);
 if(p.courseGallery)return {success:true,data:{lessons:pages.map(x=>({lessonNumber:x._lessonNumber,topic:x.title,pages:[x]}))}};
 const x=pages.find(y=>y._lessonNumber===p.lessonNumber);if(p.courseGalleryAction==='save'&&window.failSave)return {success:false,error:'依据已过期，未保存'};if(p.courseGalleryAction==='generate'){x.visualReview={...x.visualReview,generationOrder:{status:'unknown'}};return {success:false,error:'上游超时，保留原图'};}
 if(p.courseGalleryAction==='reviewSources')return {success:true,data:{sourceProposal:{sourceFingerprint:'new',stale:true,evidence:[{id:'D',name:'本节已确认设计',locator:'第1节',excerpt:'对照范围卡核实试点条件'}]}}};
 if(p.courseGalleryAction==='rebind'){x.revision='r3';x.imagePrompt=p.imagePrompt;x.visualReview={...x.visualReview,teachingPlan:{sourceFingerprint:'new'},teachingUse:p.teachingUse,confirmed:false};return {success:true,data:{page:x}};}
 if(p.courseGalleryAction==='reconcile'){if(!p.confirmedNoActiveOrder)throw Error('未核对订单');x.visualReview={...x.visualReview,generationOrder:{status:'reconciled'}};return {success:true,data:{page:x}};}
 x.imagePrompt=p.imagePrompt;x.revision='r2';x.visualReview={...x.visualReview,teachingUse:p.teachingUse,confirmed:p.reviewed,reviewedSnapshot:visual.snapshot(x)};return {success:true,data:{page:x}};}};
 window.calls=[];createRoot(document.getElementById('root')).render(<Gallery template={{courseTheme:{background:'#112233',textColor:'#FFFFFF',accentColor:'#DDCC88',titleFont:'Arial',bodyFont:'Arial',marginPercent:4,contentLayout:'side-by-side'}}} api={api} notebookId={19} toLocalImgSrc={v=>'https://test.invalid'+v}/>);
 `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,outdir:'out',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1280,height:880}});
  await page.route('https://test.invalid/fixture/*',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="teal"/></svg>'}));
  await page.setContent('<div id="root"></div>');
  for(const f of bundle.outputFiles) {if(f.path.endsWith('.css')) await page.addStyleTag({content:f.text});else await page.addScriptTag({content:f.text});}
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  await click('整课配图总览');
  for(const [n,title] of ['试点范围卡','证据对照表','故障日志'].entries()){
    await click('放大第'+(n+1)+'节 P1 '+title); await page.getByRole('heading',{name:new RegExp('P1 · '+title)}).waitFor();
    await page.locator('.cg-art').getByText('本页真实教学内容'+(n+1),{exact:true}).waitFor();
    assert.equal(await page.getByTestId('reference-slide').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(17, 34, 51)');
    if(n===2) await page.locator('.cg-art').getByText(/尚未配图/).waitFor();
    await click('← 全部缩略图');
  }
  await click('放大第2节 P1 证据对照表');await page.getByLabel('本页画面描述').fill('以逐条证据对照为主体');
  assert.equal(await page.locator('.cg-detail fieldset input[type=checkbox]').count(),0);
  await click('只保存本页修改');await page.getByText('本页已保存，未生成图片。').waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction==='generate').length),0);
  await click('确认方案并生成本页配图（1 张，计费）');await page.getByText('上游超时，保留原图').waitFor();
  assert.equal(await page.locator('.cg-art img').getAttribute('src'),'https://test.invalid/fixture/2');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction).map(x=>[x.courseGalleryAction,x.lessonNumber,x.pageId,x.acceptCharge,x.revision])),
     [['save',2,'p1',false,'r1'],['save',2,'p1',false,'r2'],['generate',2,'p1',true,'r2']]);
  await page.getByRole('button',{name:'已核对平台订单'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'确认方案并生成本页配图（1 张，计费）'}).isEnabled(),false);
  page.once('dialog',d=>d.accept());await click('已核对平台订单');await page.getByText('已记录核对结果，没有提交新的生图订单。').waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction==='generate').length),1);
  await click('下一页');
  await page.evaluate(()=>window.failSave=true);
  await click('确认方案并生成本页配图（1 张，计费）');
  await page.getByText('依据已过期，未保存',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction==='generate').length),1);
  await page.evaluate(()=>window.failSave=false);
  await click('上一页');await click('上一页');assert.equal(await page.getByLabel('本页画面描述').inputValue(),'画面1');
  await click('核对最新规划依据');await page.getByLabel('本节已确认设计 · 第1节').check();
  assert.equal(await page.getByRole('button',{name:'保存当前稿与所选依据'}).isEnabled(),false);
  await page.getByLabel('我已按所选依据核对当前画面和教学用途').check();await click('保存当前稿与所选依据');
  await page.getByText('稿件和最新依据已保存。请重新核对本页后再生成。').waitFor();
  const binding=await page.evaluate(()=>window.calls.find(x=>x.courseGalleryAction==='rebind'));
  assert.equal(binding.revision,'r1');assert.equal(binding.sourceFingerprint,'new');assert.deepEqual(binding.evidenceIds,['D']);
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction==='generate').length),1);
  if(process.env.YUKE_GALLERY_SCREENSHOT){const file=path.resolve(process.env.YUKE_GALLERY_SCREENSHOT);fs.mkdirSync(path.dirname(file),{recursive:true});await page.screenshot({path:file});}
  await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Chromium: every thumbnail opens, missing page opens, real themed page with/without image, explicit single-page paid generation, save failure blocks generation, upstream failure keeps picture, same page ID in different lessons stays isolated.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
