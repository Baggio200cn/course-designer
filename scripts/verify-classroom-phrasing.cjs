'use strict';
// Real renderer, real IPC and disposable PG storage. Only the provider and
// teacher clicks are simulated. Every readback checks the entire saved content.
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-teacher-words-'));
require('../src/main/host/electron').__setHost({app:{getPath:()=>dir,isPackaged:false}});
const pg=require('../src/main/database/pg/client');
const db=require('../src/main/database/db-pg').fromTenant('teaching-phrase-probe');
const {TYPES,version}=require('../src/main/services/artifact-revision.service');
const provider=require('../src/main/api/provider-config');
const {workspace}=require('./isolated-review-browser.cjs');
const {chromium}=require('playwright-core');
const {findChromium}=require('../src/server/browser-shim');
const api=new Map(),checks=[],trace=[],errors=[];
const ipc={handle:(name,fn)=>api.set(name,fn)};
for(const m of ['revision','design','material-intake-audit'])require('../src/main/ipc/v2/'+m+'.handlers').register(ipc,()=>({db}));
let browser,page,reply,next,attempts;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({
 chatAgent:async()=>({content:JSON.stringify({kind:'edit',reply})}),
 chatJson:async input=>{
   attempts.push(JSON.parse(input.userPrompt).original);
   return {text:next};
 }
});
const tests=[
 ['source-slide','ppt','参考教材第2页，只修改第1页标题。','pptPages.0.title','光的反射','观察反射现象'],
 ['shorthand','ppt','参照P1，只调整P2标题。','pptPages.1.title','光的折射','水中折射现象'],
 ['source-question','quiz','把第二题题干改成第一题的说法，答案保持不变。','questions.1.stem','沿什么路径传播？','光在均匀介质中沿什么路径传播？'],
 ['compact','quiz','只改题干不改答案。','questions.0.stem','什么是光？','试说出光的含义。'],
 ['actions','design','教师活动保留只调整学生活动。','inClass.phases.0.studentActions','画图','画出入射光和反射光。']
];
const artifacts={
 ppt:{pptPages:[{pageNumber:1,title:'光的反射',keyContent:['画光线']},{pageNumber:2,title:'光的折射',keyContent:['观察光路']}]},
 quiz:{questions:[{stem:'什么是光？',correctAnswer:'光的含义'},{stem:'沿什么路径传播？',correctAnswer:'直线'}]},
 design:{title:'光路示意',inClass:{phases:[{teacherActions:'讲解',studentActions:'画图',duration:'25分钟'}]}}
};
async function test(){
 await require('../src/main/services/workspace-dir.service').setRoot(db,dir);
 const {id:notebookId}=await db.createNotebook({name:'复合指令合成课',minutesPerHour:45});
 const ui=await workspace();
 browser=await chromium.launch({executablePath:findChromium(),headless:true});
 for(const [id,stage,instruction,where,original,value] of tests){
   const scope={notebookId,stage,lessonNumber:checks.length+1};
   const item=await db.createArtifact({...scope,type:TYPES[stage],metadata:{lessonNumber:scope.lessonNumber},content:structuredClone(artifacts[stage])});
   const fresh=()=>db.getArtifactById(item.id),base=await fresh(),initial=version(base);
   next=value;reply='按要求只改选中的文字，保留其他部分。';attempts=[];
   page=await browser.newPage({viewport:{width:1150,height:860}});
   page.setDefaultTimeout(6500);
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>{errors.push(r.request().resourceType());return r.abort();});
   await page.setContent('<div id="root"></div>');
   await page.evaluate(data=>{window.testScope=data;},scope);
   let applied,offer,lastRead;
   await page.exposeFunction('invokeFixture',async(name,p)=>{
     const response=await api.get('v2:'+name)(null,p);
     trace.push([id,name,p.path?.join('.'),response.success]);
     if(!response.success)errors.push(response.error);
     if(name==='revisionRead')lastRead=response.data;
     if(name==='revisionSuggest')offer=p;
     if(name==='revisionApply')applied=response.data;
     return response;
   });
   await page.addScriptTag({content:ui,type:'module'});
   const location=page.locator('.revision-location');
   const field=page.locator('.revision-columns aside textarea').first();
   const button=name=>page.getByRole('button',{name,exact:true});
   await location.first().waitFor();
   await field.fill('请先用两句话谈谈学生活动有何不足。');
   assert(await button('起草修改').isDisabled());assert(await button('先问助手').isEnabled());
   const retained=stage==='quiz'?'光的含义':stage==='ppt'?'观察光路':'讲解';
   await field.fill('');
   await location.filter({hasText:retained}).first().click();
   await field.fill(instruction);
   assert.equal(await location.filter({hasText:retained}).count(),0,'protected location visible');
   assert.equal(await page.locator('textarea.revision-editor:enabled').count(),0,'stale editor still writable');
   assert.equal(await location.count(),id==='compact'?2:1);
   await location.filter({hasText:original}).first().click();
   await button('起草修改').click();await button('理解正确，更新草稿').waitFor();
   assert(!offer&&!applied&&!attempts.length);
   await button('理解正确，更新草稿').click();
   const diff=page.getByTestId('revision-diff');await diff.waitFor();
   assert.equal(offer.path.join('.'),where);
   assert.deepEqual(attempts,[original]);
   assert.equal(version(await fresh()),initial);
   const displayed=await diff.innerText();
   assert(displayed.includes(original)&&displayed.includes(value));
   await button('采用修改并保存').click();
   await page.getByText('修改已保存',{exact:true}).waitFor();
   const saved=await fresh(),wanted=structuredClone(base.content);
   offer.path.slice(0,-1).reduce((a,k)=>a[k],wanted)[offer.path.at(-1)]=value;
   assert.deepEqual(saved.content,wanted);assert(!saved.confirmed);
   assert(applied.receipt.verified&&applied.receipt.version===version(saved));
   assert.equal(lastRead.version,version(saved));
   assert(lastRead.fields.some(f=>f.path.join('.')===where&&f.text===value));
   assert.equal(await location.filter({hasText:value}).count(),1);
   checks.push({id,where,reviewBlockedDraft:true,protectedEditorClosed:true,previewUnchanged:true,onlyTarget:true,readback:true});
   await page.close();page=null;
 }
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({local:true,controlledProvider:true,network:0,checks,trace},null,2));
}
test().catch(async e=>{
 console.error(e,JSON.stringify({checks,errors,trace}));
 if(page)console.error((await page.locator('body').innerText()).slice(-800));
 process.exitCode=1;
}).finally(async()=>{
 if(browser)await browser.close();
 await pg.closeAll();
 if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-teacher-words-'))fs.rmSync(dir,{recursive:true,force:true});
});
