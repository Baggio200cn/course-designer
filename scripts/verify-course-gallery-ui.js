'use strict';
const assert=require('node:assert/strict'), path=require('node:path'), fs=require('node:fs');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
(async()=>{
 const bundle=await build({stdin:{contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import Gallery from './src/renderer/src/v2/CourseImageGallery';
 import visual from './src/shared/ppt-visual-review';
 const pages=[1,2,3].map(n=>({id:'p1',pageNumber:1,_lessonNumber:n,title:['试点范围卡','证据对照表','故障日志'][n-1],revision:'r1',keyContent:['本页真实教学内容'+n],imagePrompt:'画面'+n,needImage:true,
 imagePath:n===3?'':'/fixture/'+n,visualReview:{sources:[{term:'试验',sourceName:'课堂案例',evidence:'证据摘录'}],teachingUse:'核对本节证据',route:'ai',...(n===1?{teachingPlan:{sourceFingerprint:'old'}}:{})}}));
 const api={understandTeacherRequestV2:async()=>({success:true,data:{kind:"edit",reply:"我理解需要修改本页配图。"}}),readImageContent:async()=>({success:true,data:{text:"截图中的示例图"}}),async pptStoryboardPromptsV2(p){window.calls.push(p);
 if(p.courseGallery)return {success:true,data:{lessons:pages.map(x=>({lessonNumber:x._lessonNumber,topic:x.title,pages:[x]}))}};
 const x=pages.find(y=>y._lessonNumber===p.lessonNumber);if(p.revision!==x.revision)throw Error('stale revision');
 if(p.courseGalleryAction==='proposeEdit'){
   const previewPage={...x,title:x.title+' · 候选'};
   x.editDraft={id:'draft',mode:p.intent,requiresImage:p.intent!=='layout',messages:[{role:'user',content:p.instruction},{role:'assistant',content:'已按本页拟定修改'}],previewPage};
   x.revision+='p';return {success:true,data:{page:x}};
 }
 if(p.courseGalleryAction==='generateEdit'){
   if(!p.acceptCharge||p.draftId!==x.editDraft.id)throw Error('缺少本次确认');
   await new Promise(r=>setTimeout(r,350));
   if(window.failImage){x.editDraft.order={status:'unknown'};return {success:false,error:'上游超时，保留原图'};}
   x.editDraft.previewPage.imagePath='/fixture/candidate';x.editDraft.imageReady=true;x.revision+='g';return {success:true,data:{page:x}};
 }
 if(p.courseGalleryAction==='adoptEdit'){Object.assign(x,x.editDraft.previewPage);delete x.editDraft;x.revision+='a';return {success:true,data:{page:x}};}
 if(p.courseGalleryAction==='discardEdit'){delete x.editDraft;x.revision+='d';return {success:true,data:{page:x}};}
if(p.courseGalleryAction==='reviewSources')return {success:true,data:{sourceProposal:{sourceFingerprint:'new',stale:true,evidence:[{id:'D',name:'本节已确认设计',locator:'第1节',excerpt:'对照范围卡核实试点条件'}]}}};
 if(p.courseGalleryAction==='rebind'){x.revision='r3';x.imagePrompt=p.imagePrompt;x.visualReview={...x.visualReview,teachingPlan:{sourceFingerprint:'new'},teachingUse:p.teachingUse,confirmed:false};return {success:true,data:{page:x}};}
 if(p.courseGalleryAction==='reconcile'){if(!p.confirmedNoActiveOrder)throw Error('未核对订单');x.editDraft.order={status:'rejected'};return {success:true,data:{page:x}};}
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
    if(n===2) await page.getByText('本页尚未配图，可让助手为本页加图。').waitFor();
    await click('← 全部缩略图');
  }
  await click('放大第2节 P1 证据对照表');
  const box=await page.getByRole('dialog').boundingBox();assert.equal(box.width,1280);assert.equal(box.height,880);
  await click('退出全屏');assert.ok((await page.getByRole('dialog').boundingBox()).width<1280);await click('全屏');
  await click('调整排版');await click('修改这张图');assert.equal(await page.getByLabel('告诉助手想怎么改').inputValue(),'替换本页配图，保留教学正文。');
  await page.getByLabel('告诉助手想怎么改').evaluate(el=>{
    const data=new DataTransfer();data.items.add(new File(['PNG'],'目标.png',{type:'image/png'}));
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true}));
  });
  await page.getByAltText('待发送的截图').waitFor();await click('发送给助手');await click('理解正确，更新草稿');await page.getByText('已按本页拟定修改',{exact:true}).waitFor();
  const proposal=await page.evaluate(()=>window.calls.find(x=>x.courseGalleryAction==='proposeEdit'));
  assert.match(proposal.screenshot,/^data:image\/png;base64,/);assert.equal(proposal.intent,'replace');assert.equal(proposal.lessonNumber,2);
  await click('原页');assert.equal(await page.locator('.cg-art img').getAttribute('src'),'https://test.invalid/fixture/2');
  await page.evaluate(()=>window.failImage=true);await click('生成 1 张候选图（计费）');
  await page.getByText(/正在请求本页候选图/).waitFor();await page.getByText('上游超时，保留原图',{exact:true}).waitFor();
  assert.equal(await page.locator('.cg-art img').getAttribute('src'),'https://test.invalid/fixture/2');
  assert.equal(await page.getByRole('button',{name:'生成 1 张候选图（计费）'}).isEnabled(),false);
  page.once('dialog',d=>d.accept());await click('已核对平台订单');await page.evaluate(()=>window.failImage=false);
  await click('生成 1 张候选图（计费）');await page.getByRole('button',{name:'采用到本页'}).waitFor();
  assert.equal(await page.locator('.cg-art img').getAttribute('src'),'https://test.invalid/fixture/candidate');
  await click('原页');assert.equal(await page.locator('.cg-art img').getAttribute('src'),'https://test.invalid/fixture/2');
  await click('修改后');await click('采用到本页');await page.getByText('已采用并保存到本页。').waitFor();
  await click('重新读取本页');assert.equal(await page.locator('.cg-art img').getAttribute('src'),'https://test.invalid/fixture/candidate');
  await click('下一页');await click('为本页加图');await click('发送给助手');await click('理解正确，更新草稿');await click('放弃候选');await page.getByText('已放弃本页候选。').waitFor();
  await click('上一页');await click('上一页');await page.getByText('查看本页依据与画面描述').click();
  await click('核对最新规划依据');await page.getByLabel('本节已确认设计 · 第1节').check();
  assert.equal(await page.getByRole('button',{name:'保存当前稿与所选依据'}).isEnabled(),false);
  await page.getByLabel('我已按所选依据核对当前画面和教学用途').check();await click('保存当前稿与所选依据');
  await page.getByText('稿件和最新依据已保存。').waitFor();
  const binding=await page.evaluate(()=>window.calls.find(x=>x.courseGalleryAction==='rebind'));
  assert.equal(binding.revision,'r1');assert.equal(binding.sourceFingerprint,'new');assert.deepEqual(binding.evidenceIds,['D']);
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.courseGalleryAction==='generateEdit').length),2);
  if(process.env.YUKE_GALLERY_SCREENSHOT){const file=path.resolve(process.env.YUKE_GALLERY_SCREENSHOT);fs.mkdirSync(path.dirname(file),{recursive:true});await page.screenshot({path:file});}
  await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Chromium: full-screen page assistant, screenshot paste, scoped proposals, explicit paid image generation, elapsed status, failed generation and order reconciliation, original/candidate preview, adoption, add to a blank page and source review passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
