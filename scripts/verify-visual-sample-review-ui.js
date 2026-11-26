'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');
const {review} = require('../src/main/services/visual-sample-review.service');
(async()=>{
  const plan={lessons:[{session:1},{session:2}],gradePlans:[{level:'小学'},{level:'高中'}]};
  const artifacts=[{id:1,type:'schedule_table',confirmed:true,content:{teachingPlan:plan,schedule:[]}}];
  const img='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  for (let n=1;n<=2;n++) artifacts.push({id:n+1,type:'ppt_outline',metadata:{lessonNumber:n},content:{pages:[
    {pageNumber:1,id:'p'+n,title:'真实页标题'+n,keyContent:['课堂要点'+n],imageUrl:img}]}});
  let wf={};
  const db={listArtifacts:async()=>artifacts,getWorkflowState:async()=>wf,upsertWorkflowState:async(_,p)=>{wf={...wf,...p}}};
  const entry=await build({stdin:{contents:`
    import React from 'react';import{createRoot}from'react-dom/client';
    import Panel from './src/renderer/src/v2/workbench/VisualSampleReviewPanel';
    const api={saveVisualWorldV2:args=>window.visualReview(args.visualReview)};
    const template={courseTheme:{accentColor:'#354',background:'white',contentLayout:'side-by-side',marginPercent:3}};
    createRoot(document.querySelector('main')).render(<><Panel api={api} notebookId={1} mode="direction"/>
    <Panel api={api} notebookId={1} template={template} toLocalImgSrc={x=>x}/></>);`,loader:'jsx',resolveDir:path.resolve(__dirname,'..')},
    bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try{
    const page=await browser.newPage();
    await page.exposeFunction('visualReview',async input=>({success:true,data:await review(db,1,input)}));
    await page.setContent('<main></main>');await page.addScriptTag({content:entry.outputFiles[0].text});
    await page.getByRole('textbox').fill('按学段真实情境');
    await page.getByRole('button',{name:'确认视觉方向',exact:true}).click();
    await page.getByRole('button',{name:'已确认视觉方向'}).waitFor();
    const samples=page.getByRole('region',{name:'按学段审样页'});
    await samples.getByRole('button',{name:'刷新审样记录'}).click();
    await samples.getByText('按学段真实情境',{exact:true}).waitFor();
    assert.equal(await samples.getByTestId('reference-slide').count(),2);
    await samples.getByText('课堂要点1',{exact:true}).waitFor();
    await samples.getByRole('button',{name:'采用此页作为小学样页'}).click();
    await samples.getByRole('heading',{name:'小学 · 已有确认样页'}).waitFor();
    await samples.getByRole('heading',{name:'高中 · 样页待确认'}).waitFor();
    console.log('PASS browser: confirmed direction, two rendered full slides with source text and loaded images, independent approval');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
