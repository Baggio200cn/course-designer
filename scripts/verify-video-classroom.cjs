'use strict';
// Current video workspace and real planner handlers with an isolated PGlite
// notebook. Only the provider is simulated, no renderer network or production.
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-clip-scope-'));
require('../src/main/host/electron').__setHost({app:{getPath:()=>dir,isPackaged:false}});
const db=require('../src/main/database/db-pg').fromTenant('clip-scope');
const pg=require('../src/main/database/pg/client');
const {compile}=require('./isolated-review-browser.cjs');
const {chromium}=require('playwright-core');
const {findChromium}=require('../src/server/browser-shim');
const svc=require('../src/main/services/micro-planner.service');
const provider=require('../src/main/api/provider-config');
const ipc=new Map();
require('../src/main/ipc/v2/micro-planner.handlers').register({handle:(k,v)=>ipc.set(k,v)},()=>({db}));
const call=(name,p)=>ipc.get('v2:'+name)(null,p);
const trace=[],checks=[],unexpected=[],model=[];
let browser,page;
const all='统一六镜画风，特别调整第4镜的画面，保留口播和时长。';
const one='只修改第四个镜头的口播，画面不变。';
const values=Array.from({length:6},(_,i)=>i===3?'蓝色线描，特写两个不同的分母':'蓝色线描，数据卡片'+(i+1));
const line='想一想，得到有效结果要除以哪一个数？';
let voiceText=line;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({endpointId:'offline-fixture',chatAgent:async input=>{
  const p=JSON.parse(input.messages.at(-1).content);
  const voice=p.request===one;
  const targets=voice?[{id:4,field:'narration'}]:values.map((v,i)=>({id:i+1,field:'visual'}));
  const summary=voice?'我理解要只修改第四镜的口播，保留其他文字、画面和时长。':'我理解要把六镜画面统一为蓝色线描，第四镜突出两个分母，保留口播和时长。';
  model.push({voice,mode:p.targets?'edits':'understand'});
  return {content:JSON.stringify(p.targets?{edits:targets.map(t=>({...t,value:voice?voiceText:values[t.id-1]}))}:{kind:'edit',reply:summary,targets})};
}});
async function run(){
 const nb=await db.createNotebook({name:'合成微课'}),scope={notebookId:nb.id,lessonNumber:1};
 const ids=[];
 for(const [stage,type] of [['design','design_doc'],['ppt','ppt_outline'],['lecture','lecture_final']]){
   const a=await db.createArtifact({notebookId:nb.id,stage,type,confirmed:true,status:'confirmed',metadata:{lessonNumber:1},
    content:{title:'比较分母',finalScript:'观察两类成本的不同分母，比较有效结果和全部调用。'.repeat(12)}});
   ids.push(String(a.id));
 }
 const plan={title:'课堂成本',goal:'比较分母',teacherTasks:['准备课堂卡片'],shots:values.map((_,i)=>({
   id:i+1,seconds:10,method:'slide',sources:ids.slice(1),visual:'原画面'+(i+1),narration:'原口播'+(i+1),prompt:'',review:'核对数据来源'}))};
 const start=svc.publicState(await svc.read(db,scope));
 await svc.chat(db,{...scope,mode:'plan',durationSec:60,message:'起草课堂片头。',sourceVersion:start.sourceVersion,
  sessionVersion:start.sessionVersion},{chatJson:async()=>({reply:'请核对这份草稿。',plan})});
 const read=async()=>{const r=await call('microPlannerRead',scope);assert(r.success,r.error);return r.data;};
 const original=(await read()).proposal;
 const bundle=await compile(
   "import React from 'react';import {createRoot} from 'react-dom/client';"+
   "import Page from './src/renderer/src/v2/assistant/MicroPlannerPage.jsx';"+
   "const api=Object.fromEntries(['microPlannerRead','microPlannerChat','microPlannerApply'].map(n=>[n+'V2',p=>window.invokeFixture(n,p)]));"+
   "createRoot(document.getElementById('root')).render(<Page api={api} context={window.testScope}/>);");
 browser=await chromium.launch({executablePath:findChromium(),headless:true});
 page=await browser.newPage({viewport:{width:1450,height:860}});
 page.setDefaultTimeout(7000);
 page.on('pageerror',e=>unexpected.push(e.message));
 await page.route('**/*',r=>{unexpected.push(r.request().resourceType());return r.abort();});
 const button=name=>page.getByRole('button',{name,exact:true}),input=page.locator('#mp-message');
 await page.exposeFunction('invokeFixture',async(name,p)=>{
   const r=await call(name,p);
   trace.push({name,ok:r.success,approved:!!p.approvalId,verified:!!r.data?.receipt?.verified,reason:r.error});
   return r;
 });
 async function open(){
   await page.setContent('<div id="root"></div>');
   await page.evaluate(s=>{window.testScope=s;},scope);
   await page.addScriptTag({content:bundle,type:'module'});
   await input.waitFor();
   await page.waitForFunction(()=>!!document.querySelector('#mp-message:enabled'));
 }
 async function submit(text){
   await input.fill(text);
   await button('发送').click();
   await button('理解正确，更新草稿').waitFor();
   assert.equal(await input.inputValue(),'');
 }
 const originalSources=await Promise.all(ids.map(id=>db.getArtifactById(+id)));
 await open();
 await submit(all);
 assert.deepEqual((await read()).proposal,original);
 assert.equal((await read()).target,null);
 checks.push('No edit on interpretation; composer cleared');
 await button('理解正确，更新草稿').click();
 await page.getByText('查看文字改动',{exact:true}).first().waitFor();
 const state=await read();
 assert.equal(state.receipt.outcome,'draft_updated');assert.equal(state.draft.diff.length,6);
 assert.equal(state.target,null);
 assert.notEqual(state.proposal.id,original.id);
 assert.deepEqual(state.proposal.plan.shots,plan.shots.map((s,i)=>({...s,visual:values[i]})));
 const right=await page.locator('.mp-result').textContent();
 assert(values.every(v=>right.includes(v)));
 checks.push('Read six visual changes from right pane and database, preserved narration and seconds');
 const reject=async extra=>{
   const result=await call('microPlannerApply',{...scope,proposalId:state.proposal.id,accepted:true,...extra});
   assert(!result.success);assert.equal((await read()).target,null);
 };
 await reject({accepted:false});
 await reject({proposalId:original.id});
 const invalid=structuredClone(state.proposal.plan);
 invalid.shots[0].narration='替换不在本轮范围内的口播';
 await reject({plan:invalid});
 await reject({plan:invalid,manualFields:['1/visual'],sessionVersion:state.sessionVersion});
 await reject({plan:invalid,manualFields:['1/narration'],sessionVersion:'historical'});
 checks.push('Unaccepted, expired and different proposal bodies rejected');
 await submit(one);
 assert.deepEqual((await read()).proposal,state.proposal);
 await button('理解正确，更新草稿').click();
 await page.waitForFunction(t=>document.querySelector('.mp-result')?.textContent.includes(t),line);
 const revised=await read();
 const expected=structuredClone(state.proposal.plan.shots);
 expected[3].narration=line;
 assert.deepEqual(revised.proposal.plan.shots,expected);assert.equal(revised.draft.diff.length,1);
 assert.equal(revised.target,null);
 checks.push('Only fourth narration changed after second discussion');
 await button('保存草稿').click();
 await page.locator('.mp-footer-state').filter({hasText:'已保存为本节草稿，可继续聊天修改。'}).waitFor();
 assert(trace.some(t=>t.name==='microPlannerApply'&&t.ok&&t.verified));
 const saved=await read();
 assert.equal(saved.target.confirmed,false);
 assert.deepEqual(saved.currentPlan._introPackage.shots,expected);
 for(const [i,s] of expected.entries()){
   const shot=saved.currentPlan.storyboard[i],voice=saved.currentPlan.narrationScript.body[i];
   assert.equal(shot.visualDescription,s.visual);assert.equal(shot.duration,s.seconds);
   assert.equal(shot.linkedNarration,s.narration);assert.equal(voice.narration,s.narration);
 }
 await page.goto('about:blank');await open();
 await page.waitForFunction(t=>document.querySelector('.mp-result')?.textContent.includes(t),line);
 assert.deepEqual((await read()).currentPlan,saved.currentPlan);
 assert.deepEqual(await Promise.all(ids.map(id=>db.getArtifactById(+id))),originalSources);
 assert.equal(model.length,4);assert.deepEqual(unexpected,[]);
 checks.push('Saved draft verified in both projections and after reopening, original inputs unchanged');
 // The teacher can still deliberately edit a field of a later candidate.
 voiceText='先想一想，哪个数应当作为分母？';
 await submit(one);
 await button('理解正确，更新草稿').click();
 await page.waitForFunction(t=>document.querySelector('.mp-result')?.textContent.includes(t),voiceText);
 await button('手动编辑').click();
 const manual='由教师手动选择的蓝色线描卡片';
 await page.getByLabel('镜头2画面',{exact:true}).fill(manual);
 await button('保存草稿').click();
 await page.locator('.mp-footer-state').filter({hasText:'已保存为本节草稿，可继续聊天修改。'}).waitFor();
 const latest=await read();
 expected[1].visual=manual;expected[3].narration=voiceText;
 assert.deepEqual(latest.currentPlan._introPackage.shots,expected);
 assert.equal(latest.target.confirmed,false);
 assert.deepEqual(await Promise.all(ids.map(id=>db.getArtifactById(+id))),originalSources);
 assert.equal(trace.filter(t=>t.name==='microPlannerApply'&&t.ok&&t.verified).length,2);
 assert.equal(model.length,6);assert.deepEqual(unexpected,[]);
 checks.push('Explicit teacher edit saved only the touched field in addition to the reviewed revision');
 console.log(JSON.stringify({mode:'isolated-video-ipc',checks,model,trace,network:0,finalized:false},null,2));
}
run().catch(async e=>{
 console.error(e);console.error(JSON.stringify({checks,trace,model,unexpected}));
 if(page)console.error((await page.locator('body').innerText()).slice(0,900));
 process.exitCode=1;
}).finally(async()=>{
 if(browser)await browser.close();
 await pg.closeAll();
 if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-clip-scope-'))fs.rmSync(dir,{recursive:true,force:true});
});
