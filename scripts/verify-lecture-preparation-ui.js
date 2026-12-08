const assert=require('assert/strict'),path=require('path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
(async()=>{
const built=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import Panel from './src/renderer/src/v2/LecturePreparationPanel';window.calls=[];const data={sourceFingerprint:'x',speechBudget:{totalMinutes:120,planningSource:'machine_suggestion',teacherConfirmed:false,allocation:[{name:'演示',minutes:20,speakingMinutes:12,rationale:'机器规划建议：演示伴随解释，留出观察操作时间',teacherActions:'演示方法',studentActions:'核查并操作'}]},sourceWarnings:[{source:'DEMO-CHEM.md',reference:'DEMO-CHEM',reason:'用途不匹配（仅风格参考）',action:'请到备课资料 → 素材池 → 用途核对并刷新预审'}],materialRoles:{content:1,example:2,boundary:1},dependencies:[{source:'统一术语.md',reference:'统一术语',reason:'本节明确引用'}],blocking:[],outline:[{pageNumber:1,title:'模型选型',content:['固定输入'],sources:[],status:'missing',request:'请补充操作手册',speakingPlan:'白话解释'}],gaps:[{}],materialCount:1,note:'候选不是已核实'};const api={lecturePrepareV2:async()=>({success:true,data}),lectureAddSourceV2:async p=>{window.calls.push(p);return p.action==='parse'?{success:true,data:{name:'教材',text:'待老师核对的正文'}}:p.action==='discuss'?{success:true,data:{reply:'此段适合用作方法示例。'}}:{success:true}}};createRoot(document.getElementById('root')).render(<Panel api={api} notebookId={1} lessonNumber={2} onPrepared={v=>window.prepared=v}/>);`,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});try{
const page=await browser.newPage();await page.route('http://lecture.test/**',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));await page.goto('http://lecture.test/');await page.addScriptTag({content:built.outputFiles[0].text});
await page.getByRole('button',{name:'预审素材 / 刷新框架'}).click();await page.getByText('请补充操作手册',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.prepared.sourceFingerprint),'x');
await page.getByText('DEMO-CHEM.md：用途不匹配（仅风格参考）',{exact:true}).waitFor();
await page.getByText('请到备课资料 → 素材池 → 用途核对并刷新预审',{exact:true}).waitFor();
assert.equal(await page.evaluate(()=>window.calls.length),0,'preflight warning cannot auto-retag or save materials');
assert.equal(await page.getByRole('spinbutton',{name:'演示讲授分钟'}).inputValue(),'12');
assert.equal(await page.evaluate(()=>window.prepared.speechOptions.planningSource),'machine_suggestion');
await page.getByText('机器规划建议：演示伴随解释，留出观察操作时间',{exact:true}).waitFor();
await page.getByRole('spinbutton',{name:'演示讲授分钟'}).fill('10');
assert.equal(await page.evaluate(()=>window.prepared.speechOptions.speakingByPhase[0]),10);
assert.equal(await page.evaluate(()=>window.prepared.speechOptions.planningSource),'teacher_adjusted');
assert.equal(await page.evaluate(()=>window.prepared.speechBudget.teacherConfirmed),false);
await page.getByRole('button',{name:'预审素材 / 刷新框架'}).click();
assert.equal(await page.getByRole('spinbutton',{name:'演示讲授分钟'}).inputValue(),'10');
await page.getByText('补充本页参考素材',{exact:true}).click();await page.getByRole('textbox',{name:'资料链接'}).fill('https://example.com');await page.getByRole('button',{name:'解析链接正文'}).click();await page.getByRole('textbox',{name:'待核对资料正文'}).waitFor();await page.waitForFunction(()=>document.querySelector('[aria-label="待核对资料正文"]').value==='待老师核对的正文');
const save=page.getByRole('button',{name:'采用到本页'});assert.equal(await save.isEnabled(),false);assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.action==='save').length),0);
await page.getByRole('checkbox').check();await page.getByRole('textbox',{name:'待核对资料正文'}).fill('老师修改的正文');assert.equal(await save.isEnabled(),false);await page.getByLabel('用于哪一页').selectOption('1');await page.getByLabel('拟使用范围').fill('解释操作要点');await page.getByLabel('来源性质').selectOption('已核对真实来源');await page.getByRole('button',{name:'请助手解读'}).click();await page.getByText('此段适合用作方法示例。').waitFor();await page.getByRole('checkbox').check();await save.click();await page.waitForFunction(()=>window.calls.some(x=>x.action==='save'));const sent=await page.evaluate(()=>window.calls.find(x=>x.action==='save'));assert.equal(sent.text,'老师修改的正文');assert.equal(sent.teacherReviewed,true);assert.equal(sent.lessonNumber,2);
console.log('Lecture preflight UI: page gap, source preview, no silent adoption, edit resets consent, explicit save PASS.');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
