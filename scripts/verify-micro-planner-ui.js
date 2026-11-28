'use strict';
// Real browser, embedded production components; fixture provider, no paid calls.
const assert=require('assert/strict'),fs=require('fs'),path=require('path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
(async()=>{
 const bundle=await build({stdin:{contents:`
 import React,{useState} from 'react';import{createRoot}from'react-dom/client';
 import Stage from './src/renderer/src/v2/MicroVideoStage';
 function Root(){const[n,setN]=useState(1);return <><button onClick={()=>setN(2)}>切换第2节</button><Stage notebookId={7} lessonNumber={n} courseName="浏览器测试课" onSelectLesson={setN} onSaved={()=>window.applied++}/></>}
 createRoot(document.getElementById('root')).render(<React.StrictMode><Root/></React.StrictMode>);`,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,loader:{'.png':'dataurl','.webp':'dataurl','.css':'empty'},define:{'process.env.NODE_ENV':'"development"'}});
 const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
 try{
 const ctx=await browser.newContext({viewport:{width:1400,height:850},acceptDownloads:true}),errors=[];
 ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await ctx.addInitScript(()=>{
 // Exercise input arriving before ResizeObserver delivers the new width, without a timing sleep.
 const NativeResizeObserver=window.ResizeObserver;
 window.ResizeObserver=class extends NativeResizeObserver {
   constructor(notify){super((entries,observer)=>{
     if(window.holdDialogueResize && entries.some(e=>e.target.dataset.split==='dialogue'))return;
     notify(entries,observer);
   });}
 };
 window.applied=0;window.delay=0;window.saved={};window.run={status:'idle'};window.turn=0;window.applyCount=0;
 const base=p=>({notebookId:7,lessonNumber:p.lessonNumber,courseName:'浏览器测试课',sourceVersion:'v1',sessionVersion:'s1',targetVersion:null,target:null,currentPlan:null,sources:[{type:'ppt_outline',label:'课件',id:11,usable:true,state:'已确认',preview:'本节课件的具体内容'},{type:'lecture_final',label:'讲稿',id:12,usable:true,state:'已确认',preview:'本节讲稿的具体内容'}],messages:[],proposal:null});
 const get=p=>structuredClone(window.saved[p.lessonNumber]||base(p));
 window.electronAPI={
 microPlannerStatusV2:async p=>{const job=JSON.parse(sessionStorage.getItem('testJob')||'null');if(window.offline)throw Error('network');return{success:true,data:job&&job.lessonNumber===p.lessonNumber&&(!p.runId||job.id===p.runId)?job:null};},
 microPlannerCancelV2:async p=>{const j=JSON.parse(sessionStorage.testJob);if(p.runId!==j.id)throw Error('wrong job');sessionStorage.testJob=JSON.stringify({...j,status:'cancelled',cancelRequested:true});return{success:true};},
 microPlannerReadV2:async p=>{const data=get(p);await new Promise(r=>setTimeout(r,window.readDelay||0));return{success:true,data};},
 microPlannerChatV2:async p=>{window.sent=p;await new Promise(x=>setTimeout(x,window.delay));if(window.chatFail)return{success:false,error:'测试调用失败，保留原结果'};
 const b=get(p);b.messages.push({role:'user',text:p.message});const answer={role:'assistant',text:'依据本节课件，建议先以问题引入。'};
 if(p.mode!=='agent')throw Error('ordinary chat cannot force a complete plan');
 if(p.message==='资料在吗')answer.text='已连接本节课件与讲稿。';
 else if(p.message==='先只讨论') { b.receipt={outcome:'answered'};answer.text='可以讨论，草稿仍在。'; }
 else if(p.message==='给我订餐')answer.text='我负责微课片头策划，可以先聊本节的开场。';
 else if(p.message==='先只写口播'){b.draft={id:'d1',sections:{narration:'先听一个课堂问题。'},revision:1,sourceVersion:b.sourceVersion};answer.result={id:'d1',draft:structuredClone(b.draft)};}
 else {b.draft=null;b.proposal={id:'p'+(++window.turn),model:'隔离模型',sourceVersion:b.sourceVersion,targetVersion:b.targetVersion,plan:{title:'一分钟开场',goal:'引出课堂任务',durationSec:60,shots:[{id:1,seconds:10,method:'ai',visual:'课堂需求卡',narration:'先看这个问题。',prompt:'需求卡示意',sources:['11'],review:'核对范围'},{id:2,seconds:50,method:'teacher',visual:'教师口播',narration:p.draftPlan?.shots[1].narration||'本节学习如何澄清需求。',prompt:'',sources:['12'],review:'录音后校时'}],teacherTasks:['准备教师录音']}};answer.result=structuredClone(b.proposal);}
 b.messages.push(answer);window.saved[p.lessonNumber]=b;return{success:true,data:structuredClone(b)};},
 microPlannerApplyV2:async p=>{window.lastApply=p;window.applyCount++;const b=window.saved[p.lessonNumber];b.proposal.plan=p.plan;b.proposal.appliedArtifactId=20;b.target={id:20,confirmed:false,dirty:false,stale:false};b.targetVersion='t1';b.currentPlan={_introPackage:{...p.plan,sourceVersion:b.sourceVersion}};return{success:true,data:{artifactId:20}};},
 confirmMicroVideoV2:async()=>{if(window.confirmFail)return{success:false,error:'模拟确认失败'};window.saved[1].target.confirmed=true;window.saved[1].targetVersion='t2';return{success:true};},
 microPlannerCourseV2:async p=>{
   const sourceStates=['教学设计','课件','讲稿'].map(label=>({label,usable:true,state:'已确认'}));
   const a=get({lessonNumber:1});
   if(p.exportLessons){
     window.exportIds=p.exportLessons.map(x=>x.lessonNumber);
     return {success:true,data:{states:window.exportIds.map(lessonNumber=>({...a,lessonNumber})),skipped:[]}};
   }
   return {success:true,data:{lessons:[{lessonNumber:1,topic:'样片',confirmed:!!a.target?.confirmed,eligible:false,reason:'样片',durationSec:60,targetVersion:'t2',sources:sourceStates,shots:a.currentPlan?._introPackage?.shots},
   {lessonNumber:2,topic:'待制作',eligible:!window.readyGroup,confirmed:!!window.readyGroup,sourceVersion:'v2',sessionVersion:null,targetVersion:null,reason:'第二节',sources:sourceStates},
   {lessonNumber:3,topic:'第三节',eligible:false,confirmed:!!window.readyGroup,missing:window.readyGroup?[]:['讲稿'],reason:window.readyGroup?'已确认，保留':'待确认：讲稿',sources:sourceStates}]}};
 },
 batchRunStatusV2:async()=>({success:true,data:window.run}),
 batchRunStartV2:async p=>{window.batch=p;window.run={status:'running',runId:42,progress:{text:'已完成0/1'}};return{success:true,data:{runId:42}};},
 batchRunCancelV2:async()=>{window.cancelled=true;window.run={...window.run,cancelRequested:true};return{success:true,data:{cancelled:true}};},onInvalidate:()=>()=>{},
 };
 });
 const css=['src/renderer/src/v2/assistant/micro-planner.css','src/renderer/src/v2/workbench/reading-split.css'].map(p=>fs.readFileSync(p,'utf8')).join('\n');
 await ctx.route('http://planner.test/**',r=>r.fulfill({contentType:'text/html',body:`<html><head><meta charset="utf-8"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text}</script></body></html>`}));
 const page=await ctx.newPage();await page.goto('http://planner.test/');
 const hit=async loc=>{const b=await loc.boundingBox();assert(b);return loc.evaluate((el,p)=>{const h=document.elementFromPoint(p.x,p.y);return h===el||el.contains(h);},{x:b.x+b.width/2,y:b.y+b.height/2});};
 const click=async loc=>{await loc.scrollIntoViewIfNeeded();assert(await hit(loc),'click target must not be covered');await loc.click();};
 const button=name=>page.getByRole('button',{name,exact:true}),input=page.getByLabel('这次想怎么做');
 const send=async text=>{await input.fill(text);await click(button('发送'));await page.waitForFunction(()=>document.querySelector('#mp-message')?.value===''&&!document.querySelector('#mp-message')?.disabled);};
 const refresh=async()=>{await click(page.locator('.mp-source-menu > summary'));await click(button('刷新来源与对话'));await click(page.locator('.mp-source-menu > summary'));};
 await page.getByTestId('micro-planner-workspace').waitFor();
 assert.equal(await page.locator('.mp-sources').isVisible(),false,'source cards start collapsed');
 const left=await page.locator('.mp-dialogue').boundingBox(),right=await page.locator('.mp-result').boundingBox();assert(left.x+left.width<=right.x,'chat left, results right');
 assert(await hit(input),'composer visible without scrolling');
 await click(page.locator('.mp-source-menu > summary'));await click(page.locator('.mp-sources summary').first());await page.getByText('本节课件的具体内容',{exact:true}).waitFor();await click(page.locator('.mp-source-menu > summary'));
 await send('资料在吗');await page.getByText('已连接本节课件与讲稿。',{exact:true}).waitFor();assert(!await button('确认本节片头包').isEnabled());
 await send('先只写口播');await page.getByText('先听一个课堂问题。',{exact:true}).waitFor();assert(await button('下载当前草稿').isEnabled());assert(!await button('确认本节片头包').isEnabled());
 await send('给我订餐');await page.getByText('我负责微课片头策划，可以先聊本节的开场。',{exact:true}).waitFor();await page.getByText('先听一个课堂问题。',{exact:true}).waitFor();
 await send('先以实际问题开头，给我一版');await page.getByRole('heading',{name:'一分钟开场 · 60秒'}).waitFor();assert.equal(await page.evaluate(()=>window.sent.mode),'agent');assert.equal(await page.evaluate(()=>window.applied),0,'chat does not adopt or confirm');
 await click(button('试看前15秒分镜'));await page.getByLabel('预演进度').waitFor();
 await page.waitForFunction(()=>Number(document.querySelector('input[aria-label="预演进度"]').value)>0);
 await click(button('暂停'));assert.equal(await page.getByLabel('预演进度').getAttribute('max'),'15');
 await click(button('预演整条 60 秒'));assert.equal(await page.getByLabel('预演进度').getAttribute('max'),'60');
 assert(!(await button('下载制作包').isEnabled()),'formal export waits for confirmation');
 await click(button('手动编辑'));
 await page.evaluate(()=>{window.readDelay=400;});await refresh();await page.getByLabel('镜头2口播',{exact:true}).fill('刷新期间的手改不能丢');await page.waitForTimeout(550);assert.equal(await page.getByLabel('镜头2口播',{exact:true}).inputValue(),'刷新期间的手改不能丢');await page.evaluate(()=>{window.readDelay=0;});
 await send('先只讨论');await click(button('手动编辑'));assert.equal(await page.getByLabel('镜头2口播',{exact:true}).inputValue(),'刷新期间的手改不能丢');
 assert.notEqual(await page.evaluate(()=>window.saved[1].proposal.plan.shots[1].narration),'刷新期间的手改不能丢');
 await page.getByLabel('镜头2口播',{exact:true}).fill('老师手动修订的开场');await send('保留我改的口播，调整其他部分');assert.equal(await page.evaluate(()=>window.sent.draftPlan.shots[1].narration),'老师手动修订的开场');await page.locator('.mp-result .v2-panel').getByText('老师手动修订的开场',{exact:false}).waitFor();
 assert.equal(await page.evaluate(()=>window.saved[1].messages.find(m=>m.result?.plan).result.plan.shots[1].narration),'本节学习如何澄清需求。','prior result remains immutable');
 await click(button('查看这轮片头包').first());await page.getByRole('heading',{name:'以前这轮的结果'}).waitFor();assert.equal(await button('确认本节片头包').isEnabled(),false);assert.equal(await button('下载制作包').isEnabled(),false);await click(button('返回最新结果'));
 await refresh();assert.equal(await button('查看这轮片头包').count(),2,'result history survives refresh');
 await page.evaluate(()=>{window.chatFail=true;});await input.fill('失败时也不能丢失');await click(button('发送'));await page.getByRole('alert').waitFor();assert.equal(await input.inputValue(),'失败时也不能丢失');assert.equal(await page.evaluate(()=>window.applyCount),0);await page.locator('.mp-result .v2-panel').getByText('老师手动修订的开场',{exact:false}).waitFor();await page.evaluate(()=>{window.chatFail=false;window.saved[1].sourceVersion='v2';});
 await refresh();await page.getByText('本节资料已变化，请发消息让 JOJO 按最新资料调整后再确认。').waitFor();assert.equal(await button('保存草稿').isEnabled(),false);await send('按最新来源重新调整');assert.equal(await page.evaluate(()=>!!window.sent.draftPlan),false,'stale draft is not reused');
 await click(button('手动编辑'));await page.getByLabel('镜头2口播',{exact:true}).fill('老师手动修订的开场');await click(button('保存草稿'));await page.locator('.mp-footer-state').filter({hasText:'已保存为本节草稿，可继续聊天修改。'}).waitFor();assert.equal(await page.evaluate(()=>window.lastApply.plan.shots[1].narration),'老师手动修订的开场');assert.equal(await page.evaluate(()=>window.saved[1].target.confirmed),false);
 // Direct confirmation also saves the current candidate; a failed confirmation keeps the saved draft.
 await send('再出一版，完成后我来确认');await page.evaluate(()=>{window.confirmFail=true;});await click(button('确认本节片头包'));await page.getByText('模拟确认失败',{exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('#mp-message').disabled);assert.equal(await page.evaluate(()=>window.saved[1].target.confirmed),false);const count=await page.evaluate(()=>window.applyCount);await page.evaluate(()=>{window.confirmFail=false;});await click(button('确认本节片头包'));await button('已确认本节片头包').waitFor();assert.equal(await page.evaluate(()=>window.applyCount),count,'retry confirms existing saved draft without duplicate apply');
 await click(page.getByText('逐镜试读、字幕与拍摄核对',{exact:true}));
 const timing=page.locator('details').filter({has:page.getByText('逐镜试读、字幕与拍摄核对',{exact:true})});
 assert.match(await timing.innerText(),/预留10秒/);assert.match(await timing.innerText(),/字幕草稿/);
 const de=page.waitForEvent('download');await click(button('下载制作包'));const dl=await de,zip=await require('jszip').loadAsync(fs.readFileSync(await dl.path()));
 assert(!Object.keys(zip.files).some(k=>/^[^/]+\.json$/.test(k)));
 assert.equal((await zip.file('分镜首尾总览.jpg').async('nodebuffer')).subarray(0,3).toString('hex'),'ffd8ff');
 assert.match(await zip.file('制作说明.md').async('string'),/镜头1：预留10秒，试读估计/);assert.match(await zip.file('字幕草稿-需按录音校时.srt').async('string'),/00:01:00,000/);
 const handoff=await zip.file('JOJO交接/JOJO-handoff.json').async('string');assert.doesNotMatch(handoff,/本节课件的具体内容/);
 const frames=JSON.parse(handoff).referenceFrames;assert.deepEqual(frames.map(f=>f.time),[0,10,10,60]);assert.match(frames[2].source,/JOJO 占位/);assert.doesNotMatch(frames[0].source,/JOJO 占位/);
 const prompts=await zip.file('逐镜提示词设计稿.md').async('string');const imgs=[];
 for(const f of frames){assert(prompts.includes(f.file));const bytes=await zip.file(f.file).async('nodebuffer');assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(bytes.readUInt32BE(16),1920);assert.equal(bytes.readUInt32BE(20),1080);imgs.push(bytes);}
 assert(!imgs[2].equals(imgs[3]));assert(zip.file('JOJO交接/交接使用说明.md'));assert(zip.file('JOJO交接/分镜与提示词.json'));
 await click(button('批量制作与下载'));await page.getByLabel('已确认样片').selectOption('1');await page.getByLabel('整课共用的表达要求').fill('教师口播为主，先提问题');await click(button('选择全部待制作'));assert.equal(await page.getByLabel('制作第3节候选').isChecked(),false);await page.getByLabel('第2节补充要求').fill('用本节案例引入');await click(button('生成所选 1 节候选包'));await page.getByText(/已登记批量任务 #42/).waitFor();assert.equal(await page.evaluate(()=>window.batch.items.length),1);await click(button('停止后续课次'));assert.equal(await page.evaluate(()=>window.cancelled),true);
 assert(await button('下载所选 0 节制作包').isDisabled());await page.evaluate(()=>{window.readyGroup=true;});await click(button('刷新批量清单'));
 await page.getByLabel('下载第1节').check();await page.getByLabel('下载第2节').check();assert(!await page.getByLabel('下载第3节').isChecked());
 const all=page.waitForEvent('download');await click(button('下载所选 2 节制作包'));const dl2=await all,zip2=await require('jszip').loadAsync(fs.readFileSync(await dl2.path()));assert.deepEqual(await page.evaluate(()=>window.exportIds),[1,2]);assert(zip2.file('第1节/制作说明.md'));assert(zip2.file('第2节/制作说明.md'));assert(frames.every(f=>zip2.file('第1节/'+f.file)));assert(!Object.keys(zip2.files).some(k=>k.startsWith('第3节/')));assert.doesNotMatch(await zip2.file('制作包清单.md').async('string'),/第3节/);
 assert(zip2.file('第1节/分镜首尾总览.jpg'));
 const beforeOpen=await page.evaluate(()=>window.turn);await click(page.getByText('2个镜头 · 浏览或与 JOJO 局部修订',{exact:true}));await click(button('修改镜头2口播'));
 await page.waitForFunction(()=>document.querySelector('#mp-message')?.value==='只修改第2镜口播：');
 assert.equal(await page.evaluate(()=>window.turn),beforeOpen,'选择修改目标时尚未调用模型');
 fs.mkdirSync('output/playwright',{recursive:true});await page.screenshot({path:'output/playwright/micro-dialogue.png',fullPage:true});
 await page.evaluate(()=>{window.delay=500;});await input.fill('继续讨论');await click(button('发送'));await click(button('切换第2节'));await page.getByText('浏览器测试课 · 第 2 节').waitFor();await page.waitForTimeout(700);assert.equal(await page.getByRole('heading',{name:'一分钟开场 · 60秒'}).count(),0);assert.deepEqual(ctx.pages().map(p=>p.url()).filter(url=>url!=='edge://downloads-hub/'),[page.url()],'unexpected browser tab');
 await page.evaluate(()=>{window.holdDialogueResize=true;});await page.setViewportSize({width:720,height:850});await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth);assert(await hit(input),'narrow composer visible');
 const split=page.getByRole('separator',{name:'微课助手对话宽度'});await split.press('ArrowLeft');const savedWidth=await split.getAttribute('aria-valuenow');
 await page.reload();await split.waitFor();assert.equal(await split.getAttribute('aria-valuenow'),savedWidth,'width survives refresh');await split.press('Enter');
 await page.reload();await input.waitFor();await page.evaluate(()=>{window.delay=90000;});await input.fill('请查讲稿');await click(button('发送'));await page.getByText('已发送，正在连接助手').waitFor();
 await page.evaluate(()=>{const job={id:47,requestId:window.sent.requestId,lessonNumber:1,status:'queued',message:'请查讲稿',createdAt:new Date(Date.now()-20000).toISOString()};sessionStorage.testJob=JSON.stringify(job);window.dispatchEvent(new CustomEvent('yuke:micro-chat-queued',{detail:{requestId:job.requestId,job}}));});
 await page.getByText('已排队，等待助手开始').waitFor();
 await page.evaluate(()=>{const job=JSON.parse(sessionStorage.testJob);sessionStorage.testJob=JSON.stringify({...job,status:'running',progress:{phase:'model',text:'正在等待 Kimi 回复',events:[{phase:'action',text:'已查阅本节讲稿原文片段'}]}});});
 await page.getByText('正在等待 Kimi 回复').waitFor();await page.getByText('已查阅本节讲稿原文片段').waitFor();
 await page.evaluate(()=>{window.offline=true});await page.getByText('状态暂时未更新，正在重新连接').waitFor();await page.reload();await page.getByText('正在等待 Kimi 回复').waitFor();assert.equal(await input.inputValue(),'');assert.equal(await page.locator('.mp-messages .user').last().locator('p').textContent(),'请查讲稿');assert.match(await page.locator('.mp-working small').textContent(),/已用 [2-9]\d 秒/);
 await click(button('停止本轮'));await page.getByRole('alert').filter({hasText:'本轮已停止'}).waitFor();assert.equal(await input.inputValue(),'请查讲稿');assert(await button('发送').isEnabled());assert.equal(await page.locator('.mp-working').count(),0);
 await page.setViewportSize({width:1400,height:850});await require('./test-jojo-seven-ui')({page,click,button,send,input});
 assert.deepEqual(errors,[]);console.log('Micro planner UI PASS: chat, results, ZIP and batch; queued and running events, source history, offline, reload with elapsed time, cancel and retain input');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
