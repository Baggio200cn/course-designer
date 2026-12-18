'use strict';
// Actual React workspace, IPC and PGlite, with a deterministic provider and a disposable notebook.
// No external requests, user session, preexisting database or paid generation.
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-entry-local-'));
require('../src/main/host/electron').__setHost({app:{getPath:()=>dir,isPackaged:false}});
const Pg=require('../src/main/database/db-pg');
const pg=require('../src/main/database/pg/client');
const db=Pg.fromTenant('isolated-review-entry');
const ws=require('../src/main/services/workspace-dir.service');
const {version}=require('../src/main/services/artifact-revision.service');
const provider=require('../src/main/api/provider-config');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const api=new Map(),ipc={handle:(k,v)=>api.set(k,v)},deps=()=>({db});
const raw='原有讲课内容保持不变。',edit='观察织物表面的纹理';
const deferred=['等我点头再润色，现在给点评。','不用改，讲讲这样安排的理由。','是否需要改动标题？说说理由。'];
const narrow='第一节只修改标题，正文先别动，评分标准保持原样，第二节只供参考，别改第二节。';
const checks=[],trace=[];
let browser,page;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({
  chatAgent:async()=>({content:JSON.stringify({kind:'edit',reply:'只修改标题，保留正文和课时。'})}),
  chatJson:async input=>{
    const data=JSON.parse(input.userPrompt);
    if(input.responseFormat===false)return '先观察面料，再比较纹理。';
    return data.fields?{changes:[{id:0,text:edit}],pending:[]}:{text:edit};
  }
});
for(const module of ['revision','design','material-intake-audit'])
  require('../src/main/ipc/v2/'+module+'.handlers').register(ipc,deps);
const call=(name,p)=>api.get('v2:'+name)(null,p);
async function main(){
  const nb=await db.createNotebook({name:'独立验收合成课',minutesPerHour:45});
  await ws.setRoot(db,dir);
  assert.equal(await ws.getRoot(db),dir);
  const scope={notebookId:nb.id,stage:'design',lessonNumber:1};
  const item=await db.createArtifact({...scope,type:'design_doc',metadata:{lessonNumber:1},
    content:{title:'比较两块布料',rubric:'独立裁剪并交付样片',lessonMeta:{lessonNumber:1,topic:'比较纹理'},inClass:{phases:[{phase:'实操练习',duration:'25分钟',
      teacherActions:raw,studentActions:'学生不必提交作品，教师仅作口头示范。'}]}}});
  const fresh=()=>db.getArtifactById(item.id),base=version(await fresh());
  const old=(await call('revisionRead',scope)).data;
  assert(old&&old.artifactId===item.id);
  const pathToText=['inClass','phases',0,'teacherActions'];
  const target={...scope,artifactId:item.id,version:base,basis:old.basis,path:pathToText};
  const attempts=[];
  for(const instruction of deferred){
    const ask=await call('revisionSuggest',{...target,instruction});
    const force=await call('revisionApply',{...target,instruction,text:edit,generated:true});
    const blocked=await call('understandTeacherRequest',{...scope,instruction});
    attempts.push({instruction,refusedDraft:!ask.success,refusedSave:!force.success,refusedPlan:blocked.success&&blocked.data.kind!=='edit'&&!blocked.data.agreement});
  }
  const wrongLesson=await call('revisionSuggest',{...target,lessonNumber:2,instruction:narrow,path:['title']});
  assert(!wrongLesson.success);
  const outside=await call('revisionSuggest',{...target,instruction:'只改标题，保留其他内容。'});
  const broad=await call('revisionSuggest',{...target,mode:'whole',instruction:narrow});
  const contradiction=await call('revisionSuggest',{...target,path:['title'],instruction:'只修改标题，标题不要改动。'});
  checks.push({attempts,outsideBlocked:!outside.success,noBody:broad.success?broad.data.changes.every(c=>c.path.join('.')==='title'):true,conflictBlocked:!contradiction.success});
  assert.equal(version(await fresh()),base);
  const bundle=await build({stdin:{resolveDir:path.resolve(__dirname,'..'),loader:'jsx',contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import Revision from './src/renderer/src/v2/workbench/RevisionReview.jsx';
    const api=Object.fromEntries(['revisionRead','revisionSuggest','revisionApply','understandTeacherRequest'].map(name=>
      [name+'V2',async p=>window.invokeFixture(name,p)]));
    createRoot(document.getElementById('root')).render(<Revision embedded api={api} {...window.testScope}/>);
  `},bundle:true,write:false,loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
  browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  page=await browser.newPage();
  page.setDefaultTimeout(6500);
  await page.route('**/*',r=>r.abort());
  await page.setContent('<div id="root"></div>');
  await page.evaluate(s=>{window.testScope=s;},scope);
  let offer,applied;
  await page.exposeFunction('invokeFixture',async(name,p)=>{
    const r=await call(name,p);
    trace.push([name,p.mode||'-',r.success]);
    if(!r.success)console.error(r.error);
    if(name==='revisionSuggest'&&p.mode!=='question')offer={...p,...r.data};
    if(name==='revisionApply')applied=r;
    return r;
  });
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=page.locator('.revision-columns aside textarea').first();
  await page.locator('.revision-location').filter({hasText:raw}).waitFor();
  for(const s of deferred){
    await field.fill(s);
    if(!await button('起草修改').isDisabled())throw Error('只读请求出现起草入口 '+s);
    await button('先问助手').click();
    await button('先问助手').waitFor();
    assert.equal(await field.inputValue(),'');
    assert(!trace.some(([n])=>n==='revisionApply'));
    assert.equal(version(await fresh()),base);
  }
  assert(attempts.every(x=>x.refusedDraft&&x.refusedSave&&x.refusedPlan));
  assert(checks[0].outsideBlocked&&checks[0].noBody&&checks[0].conflictBlocked);
  checks.push('three deferrals and discussion in browser and IPC, no course write');
  await field.fill(narrow);
  assert(await button('起草修改').isEnabled());
  await button('起草修改').click();
  await button('理解正确，更新草稿').waitFor();
  assert(!offer);
  await button('理解正确，更新草稿').click();
  await page.getByTestId('revision-diff').waitFor();
  assert.equal(version(await fresh()),base);
  assert.deepEqual(offer.path,['title']);
  const change=await page.getByTestId('revision-diff').textContent();
  assert(change.includes(edit)&&change.includes('比较两块布料')&&!change.includes(raw));
  checks.push('target selected from a unique effective title, only previewed');
  const grant={...target,offer:offer.offer,instruction:offer.instruction,accepted:true,generated:true,text:edit,operationId:'title-only-apply-000123'};
  for(const extra of [{},{path:['title'],accepted:false},{path:['title'],instruction:'请顺便把正文换掉。'},{path:['title'],text:'另一份稿件'}]){
    const rejected=await call('revisionApply',{...grant,...extra});
    assert(!rejected.success);assert.equal(version(await fresh()),base);
  }
  checks.push('server rejected wrong target, unadopted, changed scope and changed wording');
  const original=await fresh();
  await button('采用修改并保存').click();
  await page.getByText('修改已保存',{exact:true}).waitFor();
  const saved=await fresh();
  assert(applied.data.receipt.verified&&applied.data.receipt.version===version(saved));
  assert(!saved.confirmed);
  assert.deepEqual(saved.content,{...original.content,title:edit});
  assert(!(await call('revisionApply',{...grant,path:['title'],operationId:'stale-apply-000123'})).success);
  assert.equal(version(await fresh()),version(saved));
  assert((await page.locator('.revision-location').filter({hasText:edit}).count())===1);
  checks.push('title-only save and fresh UI read, unchanged body and duration, no final approval, stale replay blocked');
  console.log(JSON.stringify({local:true,controlledProvider:true,checks,trace},null,2));
}
main().catch(async e=>{console.error(e);console.error(JSON.stringify({checks,trace}));
  if(page)console.error((await page.locator('body').innerText()).slice(-650));
  process.exitCode=1;
}).finally(async()=>{
  if(browser)await browser.close();
  await pg.closeAll();
  if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-entry-local-'))fs.rmSync(dir,{recursive:true,force:true});
});
