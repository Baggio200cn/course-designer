'use strict';
const assert=require('node:assert/strict'),path=require('path');
const {build}=require('esbuild');const {chromium}=require('playwright-core');
(async()=>{
 const bundle=await build({stdin:{contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import Panel from './src/renderer/src/v2/workbench/ImagePromptReview.jsx';
 import r from './src/shared/ppt-visual-review';
 const base={id:'p1',pageNumber:1,_lessonNumber:1,title:'设备结构',keyContent:['认识压脚与送布牙'],pageType:'知识讲解',needImage:true,imagePrompt:'平缝机实物示意'};
 const world={anchors:[{term:'平缝机',sourceId:'M1',sourceName:'实训教材',evidence:'核对压脚与送布牙',why:'理解机构配合',grounding:'direct',lessonNumbers:[1]}]};
 const first=r.makeReview(base,{world});
 const second=r.makeReview({...base,id:'p2',pageNumber:2,title:'操作流程',pageType:'路线图',layoutType:'diagram-center',diagram:{diagramType:'flowchart',steps:[{title:'检查'},{title:'操作'}]}},{world});
 const third=r.makeReview({...base,id:'p3',pageNumber:3},{world,reordering:true,board:null});
 window.saves=[];window.generated=0;
 function App(){const [state,setState]=useState({items:[first,second,third]});window.setReviewState=setState;return <Panel state={state} setState={setState} onReorder={opts=>{window.reorderOptions=opts;}} onClose={()=>{}} onSave={start=>{window.saves.push(state.items);if(start)window.generated++;}}/>;}
 createRoot(document.getElementById('root')).render(<App/>);`,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1380,height:950}});
  await page.setContent('<style>.v2-modal-mask{position:fixed;inset:0;z-index:100000}button,textarea{font-size:16px}</style><div id="root"></div>');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  assert.match(await page.getByTestId('visual-counts').textContent(),/AI 配图 1 页 · 代码图 1 页 · 待修订 1 页/);
  await page.getByText('实训教材',{exact:false}).first().waitFor();
  assert.equal(await page.getByLabel('P2画面描述').count(),0);
  assert.equal(await page.getByLabel('P3画面描述').inputValue(),'');
  const gen=page.getByRole('button',{name:/保存并生成/});assert.equal(await gen.isEnabled(),false);
  assert.match(await page.getByTestId('visual-generation-readiness').textContent(),/3页待核对.*3页未填写教学用途/);
  const confirmFirst=page.getByLabel('P1确认画面方案');assert.equal(await confirmFirst.isEnabled(),true);
  await confirmFirst.click();assert.equal(await confirmFirst.isChecked(),false);
  assert.equal(await page.getByLabel('P1教学用途').evaluate(e=>e===document.activeElement),true);
  await page.getByRole('button',{name:'批量补齐用途草稿（不确认）'}).click();
  assert.match(await page.getByLabel('P1教学用途').inputValue(),/待老师核对.*压脚.*实训教材/);
  assert.match(await page.getByLabel('P2教学用途').inputValue(),/缺少来源记录/);
  assert.equal(await page.getByLabel('P3教学用途').inputValue(),'');
  assert.equal(await confirmFirst.isChecked(),false);assert.equal(await gen.isEnabled(),false);
  await page.getByLabel('P1教学用途').fill('老师亲自写的说明');
  await page.getByRole('button',{name:'批量补齐用途草稿（不确认）'}).click();
  assert.equal(await page.getByLabel('P1教学用途').inputValue(),'老师亲自写的说明');
  await page.getByLabel('P1教学用途').fill('');
  await page.getByRole('button',{name:'定位下一待核对页'}).click();
  assert.equal(await page.getByLabel('P1教学用途').evaluate(e=>e===document.activeElement),true);
  await page.getByRole('button',{name:/只重排待修订/}).click();assert.equal(await page.evaluate(()=>window.reorderOptions.pendingOnly),true);
  await page.getByLabel('P3画面描述').fill('平缝机压脚与送布牙配合示意（教学示意）');
  for(const n of [1,2,3]){
   await page.getByLabel('P'+n+'教学用途').fill('根据实训教材核对结构与操作顺序，说明机构配合，生成后再审核画面。');
   await page.getByLabel('P'+n+'确认画面方案').check();
  }
  assert.equal(await gen.isEnabled(),true);assert.match(await gen.textContent(),/2 张 AI 配图、渲染 1 张代码图/);
  await page.getByLabel('只看待核对页').check();assert.equal(await page.getByTestId('visual-page-1').count(),0);
  await page.getByLabel('只看待核对页').uncheck();assert.equal(await page.getByTestId('visual-page-1').count(),1);
  await page.evaluate(()=>window.setReviewState(s=>({...s,error:'[MOMA_UPSTREAM] test timeout'})));
  await page.getByRole('alert').waitFor();
  assert.equal(await gen.isEnabled(),false);
  await page.getByRole('button',{name:'保留当前方案，继续核对'}).click();
  assert.equal(await gen.isEnabled(),true);assert.equal(await page.evaluate(()=>window.generated),0);
  await page.getByLabel('P1画面描述').fill('新的设备结构近景');
  assert.equal(await page.getByLabel('P1确认画面方案').isChecked(),false);assert.equal(await gen.isEnabled(),false);
  assert.match(await page.getByTestId('visual-page-1').textContent(),/来源匹配需重新核对/);
  const save=page.getByRole('button',{name:'只保存修改（先不生成）'});
  const rect=await save.boundingBox();assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.textContent.includes('只保存修改'),{x:rect.x+rect.width/2,y:rect.y+rect.height/2}),true);
  await save.click();assert.equal(await page.evaluate(()=>window.saves.length),1);assert.equal(await page.evaluate(()=>window.generated),0);
  await page.getByLabel('P1确认画面方案').check();await gen.click();assert.equal(await page.evaluate(()=>window.generated),1);
  await page.screenshot({path:path.resolve('reports/visual-review-ui.png')});
  console.log('Visual review UI: real typing/clicks, code/AI/skipped counts, provenance, teacher review, edit invalidation, save-only, generation gating, overlay hit test passed.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
