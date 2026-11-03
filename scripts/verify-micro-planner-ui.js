'use strict';
// Real browser, embedded production components; fixture provider, no paid calls.
const assert=require('assert/strict'),fs=require('fs'),path=require('path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
(async()=>{
 const bundle=await build({stdin:{contents:`
 import React,{useState} from 'react';import{createRoot}from'react-dom/client';
 import Stage from './src/renderer/src/v2/MicroVideoStage';
 function Root(){const[n,setN]=useState(1);return <><button onClick={()=>setN(2)}>切换第2节</button><Stage notebookId={7} lessonNumber={n} courseName="浏览器测试课" onSelectLesson={setN} onSaved={()=>window.applied++}/></>}
 createRoot(document.getElementById('root')).render(<React.StrictMode><Root/></React.StrictMode>);`,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,loader:{'.webp':'dataurl','.css':'empty'},define:{'process.env.NODE_ENV':'"development"'}});
 const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
 try{
 const ctx=await browser.newContext({viewport:{width:1400,height:1000},acceptDownloads:true}),errors=[];
 ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await ctx.addInitScript(()=>{
 window.applied=0;window.delay=0;window.saved={};window.run={status:'idle'};
 const base=p=>({notebookId:7,lessonNumber:p.lessonNumber,courseName:'浏览器测试课',sourceVersion:'v1',sessionVersion:'s1',targetVersion:null,target:null,currentPlan:null,sources:[{type:'ppt_outline',label:'课件',id:11,usable:true,state:'已确认',preview:'本节课件的具体内容'},{type:'lecture_final',label:'讲稿',id:12,usable:true,state:'已确认',preview:'本节讲稿的具体内容'}],messages:[],proposal:null});
 const get=p=>structuredClone(window.saved[p.lessonNumber]||base(p));
 window.electronAPI={
 microPlannerReadV2:async p=>{const data=get(p);await new Promise(r=>setTimeout(r,window.readDelay||0));return{success:true,data};},
 microPlannerChatV2:async p=>{window.sent=p;await new Promise(x=>setTimeout(x,window.delay));const b=get(p);b.messages.push({role:'assistant',text:'依据本节课件，建议先以问题引入。'});
 if(p.mode==='plan')b.proposal={id:'p1',model:'隔离模型',sourceVersion:b.sourceVersion,targetVersion:b.targetVersion,plan:{title:'一分钟开场',goal:'引出课堂任务',durationSec:60,shots:[{id:1,seconds:10,method:'ai',visual:'课堂需求卡',narration:'先看这个问题。',prompt:'需求卡示意',sources:['11'],review:'核对范围'},{id:2,seconds:50,method:'teacher',visual:'教师口播',narration:p.draftPlan?.shots[1].narration||'本节学习如何澄清需求。',prompt:'',sources:['12'],review:'录音后校时'}],teacherTasks:['准备教师录音']}};
 else if(p.draftPlan)b.proposal.plan=p.draftPlan;
 window.saved[p.lessonNumber]=b;return{success:true,data:structuredClone(b)};},
 microPlannerApplyV2:async p=>{window.lastApply=p;const b=window.saved[p.lessonNumber];b.proposal.plan=p.plan;b.proposal.appliedArtifactId=20;b.target={id:20,confirmed:false,dirty:false,stale:false};b.targetVersion='t1';b.currentPlan={_introPackage:{...p.plan,sourceVersion:b.sourceVersion}};return{success:true,data:{artifactId:20}};},
 confirmMicroVideoV2:async p=>{window.saved[1].target.confirmed=true;window.saved[1].targetVersion='t2';return{success:true};},
 microPlannerCourseV2:async()=>({success:true,data:{lessons:[{lessonNumber:1,topic:'样片',confirmed:!!window.saved[1]?.target?.confirmed,eligible:false,reason:'样片',durationSec:60,targetVersion:'t2'},{lessonNumber:2,topic:'待制作',eligible:true,sourceVersion:'v2',sessionVersion:null,targetVersion:null,reason:'可以制作候选'},{lessonNumber:3,topic:'待确认课',eligible:false,missing:['讲稿'],reason:'待确认：讲稿'}]}}),
 batchRunStatusV2:async()=>({success:true,data:window.run}),
 batchRunStartV2:async p=>{window.batch=p;window.run={status:'running',runId:42,progress:{text:'已完成0/1'}};return{success:true,data:{runId:42}};},
 batchRunCancelV2:async()=>{window.cancelled=true;window.run={...window.run,cancelRequested:true};return{success:true,data:{cancelled:true}};},onInvalidate:()=>()=>{},
 };
 });
 const css=fs.readFileSync('src/renderer/src/v2/assistant/micro-planner.css','utf8');
 await ctx.route('http://planner.test/**',r=>r.fulfill({contentType:'text/html',body:`<html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text}</script></body></html>`}));
 const page=await ctx.newPage();await page.goto('http://planner.test/');
 const click=async loc=>{await loc.scrollIntoViewIfNeeded();const b=await loc.boundingBox(),p={x:b.x+b.width/2,y:b.y+b.height/2};assert(await loc.evaluate((el,p)=>{const h=document.elementFromPoint(p.x,p.y);return h===el||el.contains(h);},p),'click target must not be covered');await loc.click();};
 await page.getByTestId('micro-planner-workspace').waitFor();
 await page.locator('.mp-sources summary').first().click();await page.getByText('本节课件的具体内容',{exact:true}).waitFor();
 const left=await page.locator('.mp-dialogue').boundingBox(),right=await page.locator('.mp-result').boundingBox();assert(left.x+left.width<=right.x,'chat left, results right');
 await page.getByLabel('这次想怎么做').fill('先讨论两种开头');await click(page.getByRole('button',{name:'发送讨论',exact:true}));await page.getByText('依据本节课件，建议先以问题引入。').waitFor();assert.equal(await page.evaluate(()=>window.applied),0);
 await click(page.getByRole('button',{name:'生成制作包候选'}));await page.getByRole('heading',{name:'一分钟开场 · 60秒'}).waitFor();
 const save=page.getByRole('button',{name:'保存为本节草稿',exact:true}),ack=page.locator('.mp-check input');assert.equal(await save.isEnabled(),false);
 await page.evaluate(()=>{window.readDelay=400;});await click(page.getByRole('button',{name:'刷新来源与对话',exact:true}));await page.getByLabel('镜头2口播',{exact:true}).fill('刷新期间的手改不能丢');await page.waitForTimeout(550);assert.equal(await page.getByLabel('镜头2口播',{exact:true}).inputValue(),'刷新期间的手改不能丢');await page.evaluate(()=>{window.readDelay=0;});
 await click(ack);await page.getByLabel('镜头2口播',{exact:true}).fill('老师手动修订的开场');assert.equal(await ack.isChecked(),false);
 await page.getByLabel('这次想怎么做').fill('讨论一下是否通顺');await click(page.getByRole('button',{name:'发送讨论',exact:true}));await page.waitForFunction(()=>window.sent.message==='讨论一下是否通顺'&&document.querySelector('#mp-message').value==='');assert.equal(await page.getByLabel('镜头2口播',{exact:true}).inputValue(),'老师手动修订的开场');
 await click(page.getByRole('button',{name:'按对话修改方案',exact:true}));await page.waitForFunction(()=>window.sent.mode==='plan'&&document.querySelector('#mp-message').disabled===false);assert.equal(await page.evaluate(()=>window.sent.draftPlan.shots[1].narration),'老师手动修订的开场');
 await page.evaluate(()=>{window.saved[1].sourceVersion='v2';});await click(page.getByRole('button',{name:'刷新来源与对话',exact:true}));await page.getByText('来源或已保存方案已变化，这份候选不能采用。请在左侧重新生成方案。').waitFor();assert.equal(await save.isEnabled(),false);await click(page.getByRole('button',{name:'按对话修改方案',exact:true}));await page.waitForFunction(()=>!window.sent.draftPlan&&document.querySelector('#mp-message').disabled===false);await page.getByLabel('镜头2口播',{exact:true}).fill('老师手动修订的开场');
 await click(ack);await click(save);await page.getByText('制作包已保存为本节草稿，请审阅右侧已保存方案并确认。',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.lastApply.plan.shots[1].narration),'老师手动修订的开场');
 assert.equal(await page.evaluate(()=>window.saved[1].target.confirmed),false);await click(page.getByRole('button',{name:'确认本节方案',exact:true}));await page.getByRole('button',{name:'已确认本节方案',exact:true}).waitFor();
 const de=page.waitForEvent('download');await click(page.getByRole('button',{name:'输出制作包 ZIP'}));const dl=await de,zip=await require('jszip').loadAsync(fs.readFileSync(await dl.path()));assert.equal(Object.keys(zip.files).length,4);assert.match(await zip.file('字幕草稿-需按录音校时.srt').async('string'),/00:01:00,000/);assert.match(await zip.file('制作说明.md').async('string'),/老师手动修订的开场/);assert.doesNotMatch(await zip.file('JOJO-handoff.json').async('string'),/本节课件的具体内容/);
 await click(page.locator('.mp-batch summary'));await page.getByLabel('已确认样片').selectOption('1');await page.getByLabel('整课共用的表达要求').fill('教师口播为主，先提问题');await click(page.getByRole('button',{name:'选择全部待制作'}));assert.equal(await page.getByLabel('制作第3节候选').isChecked(),false);await page.getByLabel('第2节补充要求').fill('用本节案例引入');await click(page.getByRole('button',{name:'生成所选 1 节候选包'}));await page.getByText(/已登记批量任务 #42/).waitFor();assert.equal(await page.evaluate(()=>window.batch.items.length),1);await click(page.getByRole('button',{name:'停止后续课次'}));assert.equal(await page.evaluate(()=>window.cancelled),true);
 const all=page.waitForEvent('download');await click(page.getByRole('button',{name:'输出整课已确认制作包'}));const dl2=await all,zip2=await require('jszip').loadAsync(fs.readFileSync(await dl2.path()));assert(zip2.file('第1节/制作说明.md'));assert.match(await zip2.file('待处理课次.md').async('string'),/待确认：讲稿/);
 await click(page.locator('.mp-batch summary'));fs.mkdirSync('output/playwright',{recursive:true});await page.screenshot({path:'output/playwright/micro-workspace.png',fullPage:true});
 await page.evaluate(()=>{window.delay=500;});await page.getByLabel('这次想怎么做').fill('继续讨论');await click(page.getByRole('button',{name:'发送讨论',exact:true}));await click(page.getByRole('button',{name:'切换第2节'}));await page.getByText('浏览器测试课 · 第 2 节').waitFor();await page.waitForTimeout(700);assert.equal(await page.getByRole('heading',{name:'一分钟开场 · 60秒'}).count(),0);assert.equal(ctx.pages().length,1,'no popup');
 await page.setViewportSize({width:720,height:1000});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'narrow layout must not overflow');
 assert.deepEqual(errors,[]);console.log('Micro planner UI PASS: columns, source preview, discuss/manual-edit continuity, click hits, save/confirm separation, single+course ZIP, batch selection/stop, late response isolation, responsive width');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
