'use strict';
// Real popup + React, isolated model/HTTP fixture. No live model calls or production edits.
const assert=require('assert/strict'),fs=require('fs'),path=require('path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
(async()=>{
  const bundle=await build({stdin:{contents:`
    import React,{useState} from 'react';import{createRoot}from'react-dom/client';
    import Host from './src/renderer/src/v2/assistant/MicroPlannerHost';
    import Page from './src/renderer/src/v2/assistant/MicroPlannerPage';
    import Role from './src/renderer/src/v2/assistant/WorkflowRole';
    function Root(){const[n,setN]=useState(1);window.selectLesson=setN;return <><button onClick={()=>setN(2)}>切换第2节</button><div>{['material','schedule','pptRefs','report','design','ppt','lecture','quiz','homework','video'].map(role=><Role key={role} role={role}/>)}</div><Host notebookId={7} lessonNumber={n} courseName="浏览器测试课" stage="video" onApplied={()=>window.applied++}/></>}
    createRoot(document.getElementById('root')).render(<React.StrictMode>{location.search.includes('microPlanner=')?<Page/>:<Root/>}</React.StrictMode>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,loader:{'.webp':'dataurl','.css':'empty'},define:{'process.env.NODE_ENV':'"development"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try{
    const ctx=await browser.newContext({viewport:{width:1200,height:900},acceptDownloads:true});const errors=[];
    ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
    await ctx.addInitScript(()=>{
      window.applied=0;window.delay=0;
      const root=()=>window.opener||window;
      const base=p=>({notebookId:7,lessonNumber:p.lessonNumber,courseName:'浏览器测试课',sourceVersion:'v1',sessionVersion:'s1',targetVersion:null,currentPlan:null,sources:[{type:'ppt_outline',label:'课件',id:11,usable:true,state:'已确认'},{type:'lecture_final',label:'讲稿',id:12,usable:true,state:'已确认'}],messages:[],proposal:null});
      window.electronAPI={
        microPlannerReadV2:async p=>({success:true,data:structuredClone(root().saved?.[p.lessonNumber]||base(p))}),
        microPlannerChatV2:async p=>{const r=root();r.sent=p;await new Promise(x=>setTimeout(x,r.delay));const b=base(p);b.messages=[{role:'assistant',text:'依据本节课件，建议先以问题引入。'}];
          if(p.mode==='plan')b.proposal={id:'p1',model:'隔离测试模型',sourceVersion:'v1',plan:{title:'一分钟开场',goal:'引出课堂任务',durationSec:60,shots:[{id:1,seconds:10,method:'ai',visual:'课堂需求卡',narration:'先看这个问题。',prompt:'空白需求卡示意',sources:['11'],review:'核对课堂范围'},{id:2,seconds:50,method:'teacher',visual:'教师口播',narration:'本节一起学习如何澄清需求。',prompt:'',sources:['12'],review:'录音后校时'}],teacherTasks:['准备教师录音']}};
          r.saved||={};r.saved[p.lessonNumber]=b;return {success:true,data:structuredClone(b)};},
        microPlannerApplyV2:async p=>{const r=root();r.lastApply=p;r.saved[p.lessonNumber].proposal.appliedArtifactId=20;return{success:true,data:{artifactId:20,message:'已保存为本节微课片头草稿'}};},
        onInvalidate:()=>()=>{},
      };
    });
    const css=fs.readFileSync('src/renderer/src/v2/assistant/micro-planner.css','utf8');
    await ctx.route('http://planner.test/**',route=>route.fulfill({contentType:'text/html',body:`<html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text}</script></body></html>`}));
    const main=await ctx.newPage();await main.goto('http://planner.test/');
    const popupEvent=main.waitForEvent('popup');await main.getByTestId('micro-planner-open').click();const pop=await popupEvent;
    await pop.getByText('页面已连接',{exact:true}).waitFor();await pop.getByText('浏览器测试课 · 第 1 节').waitFor();
    await pop.getByLabel('这次想怎么做').fill('先讨论两种开头');await pop.getByRole('button',{name:'发送讨论',exact:true}).click();await pop.getByText('依据本节课件，建议先以问题引入。').waitFor();
    assert.equal(await main.evaluate(()=>window.applied),0);
    await pop.getByRole('button',{name:'生成制作包候选'}).click();await pop.getByRole('heading',{name:'一分钟开场 · 60秒'}).waitFor();
    const save=pop.getByRole('button',{name:'保存为本节草稿',exact:true});assert.equal(await save.isEnabled(),false);
    await pop.getByRole('checkbox').check();assert.equal(await save.isEnabled(),true);
    await pop.getByLabel('镜头2口播',{exact:true}).fill('老师手动修订的开场');assert.equal(await pop.getByRole('checkbox').isChecked(),false);
    await pop.getByRole('checkbox').check();await save.click();await pop.getByText('已保存为本节微课片头草稿',{exact:true}).waitFor();
    await main.waitForFunction(()=>window.applied===1);assert.equal(await main.evaluate(()=>window.lastApply.plan.shots[1].narration),'老师手动修订的开场');
    const downloadEvent=pop.waitForEvent('download');await pop.getByRole('button',{name:'下载制作包 ZIP'}).click();const dl=await downloadEvent;
    const bytes=fs.readFileSync(await dl.path()),zip=await require('jszip').loadAsync(bytes);
    assert.equal(Object.keys(zip.files).length,4);assert.match(await zip.file('字幕草稿-需按录音校时.srt').async('string'),/00:01:00,000/);
    // A response from another sender cannot change the linked course.
    await pop.evaluate(()=>window.postMessage({type:'yuke:planner-context',token:new URLSearchParams(location.search).get('microPlanner'),context:{notebookId:99,lessonNumber:9}},location.origin));
    assert.match(await pop.locator('.mp-context').textContent(),/第 1 节/);
    fs.mkdirSync('output/playwright',{recursive:true});await pop.screenshot({path:'output/playwright/micro-planner-popup.png',fullPage:true});
    await main.evaluate(()=>{window.delay=500;});await pop.getByLabel('这次想怎么做').fill('继续讨论');await pop.getByRole('button',{name:'发送讨论',exact:true}).click();
    await main.getByRole('button',{name:'切换第2节'}).click();await pop.getByText('浏览器测试课 · 第 2 节').waitFor();await pop.waitForTimeout(700);
    assert.equal(await pop.getByRole('heading',{name:'一分钟开场 · 60秒'}).count(),0,'late lesson1 candidate cannot appear in lesson2');
    await main.close();await pop.getByText('页面未连接',{exact:true}).waitFor();assert.equal(await pop.getByRole('button',{name:'生成制作包候选'}).isEnabled(),false);
    assert.deepEqual(errors,[]);console.log('Micro planner UI: popup/context sync, sender isolation, discuss/plan, manual edit/re-acknowledge, apply receipt, ZIP content, late-response isolation, disconnected writes disabled PASS');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
