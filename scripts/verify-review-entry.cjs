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
const raw='请小组观察两块面料。',edit='请小组观察两块面料，比较纹理并解释理由。';
const readOnly='这一步暂缓修改，先评一评。';
const checks=[],trace=[];
let browser,page;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({
  chatAgent:async()=>({content:JSON.stringify({kind:'edit',reply:'我理解您希望只给观察任务增加比较纹理和解释理由，保留原有课时。'})}),
  chatJson:async input=>JSON.parse(input.userPrompt).fields?'正文已有学员交付，全部符合。':{text:edit}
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
    content:{lessonMeta:{lessonNumber:1,topic:'比较纹理'},inClass:{phases:[{phase:'实操练习',duration:'25分钟',
      teacherActions:raw,studentActions:'学生不必提交作品，教师仅作口头示范。'}]}}});
  const fresh=()=>db.getArtifactById(item.id),base=version(await fresh());
  const old=(await call('revisionRead',scope)).data;
  assert(old&&old.artifactId===item.id);
  const pathToText=['inClass','phases',0,'teacherActions'];
  const target={...scope,artifactId:item.id,version:base,basis:old.basis,path:pathToText};
  const ask=await call('revisionSuggest',{...target,instruction:readOnly});
  assert(!ask.success&&/只审核/.test(ask.error));
  const force=await call('revisionApply',{...target,instruction:readOnly,text:edit});
  assert(!force.success&&/只读/.test(force.error));
  const blocked=await call('understandTeacherRequest',{...scope,instruction:readOnly});
  assert(blocked.success&&blocked.data.kind!=='edit'&&!blocked.data.agreement);
  assert.equal(version(await fresh()),base);
  checks.push('server deferred edit denied in suggest, apply and understanding');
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
  await field.fill(readOnly+'请核查学员交付物。');
  assert(await button('起草修改').isDisabled());
  await button('先问助手').click();
  await page.locator('.review-thread').getByText(/正文有明确否定/).first().waitFor();
  assert.equal(await field.inputValue(),'');
  assert(!trace.some(([n])=>n==='revisionApply'));
  assert.equal(version(await fresh()),base);
  checks.push('browser only-read, no false affirmation, clears composer, same version');
  await page.locator('.revision-location').filter({hasText:raw}).click();
  await field.fill('只改这一句，增加比较纹理并解释理由，保留课时。');
  assert(await button('起草修改').isEnabled());
  await button('起草修改').click();
  await button('理解正确，更新草稿').waitFor();
  assert(!offer);assert.equal(version(await fresh()),base);
  await button('理解正确，更新草稿').click();
  await page.getByTestId('revision-diff').waitFor();
  assert.equal(version(await fresh()),base);
  assert((await page.getByTestId('revision-diff').textContent()).includes(edit));
  checks.push('scope understood before suggestion, diff visible, not yet applied');
  const request={...target,instruction:offer.instruction,offer:offer.offer,generated:true,text:edit,operationId:'fixture-revision-00001'};
  for(const extra of [{accepted:false},{accepted:true,path:['inClass','phases',0,'studentActions']},{accepted:true,text:'替换成其他文字。'}]){
    const result=await call('revisionApply',{...request,...extra});
    assert(!result.success);assert.equal(version(await fresh()),base);
  }
  checks.push('unapproved, wrong field and changed candidate refused');
  await button('采用修改并保存').click();
  await page.getByText('修改已保存',{exact:true}).waitFor();
  const saved=await fresh();
  assert(applied.data.receipt.verified&&applied.data.receipt.version===version(saved));
  assert(!saved.confirmed);
  assert.equal(saved.content.inClass.phases[0].teacherActions,edit);
  assert.equal(saved.content.inClass.phases[0].duration,'25分钟');
  const stale=await call('revisionApply',{...request,accepted:true});
  assert(!stale.success);assert.equal(version(await fresh()),version(saved));
  checks.push('readback and right pane, keep intact, late candidate rejected');
  const bad=await call('confirmDesign',{...scope,artifactId:item.id,expectedVersion:base});
  assert(!bad.success&&!(await fresh()).confirmed);
  const done=await call('confirmDesign',{...scope,artifactId:item.id,expectedVersion:version(saved)});
  assert(done.success&&done.data.archived&&done.data.confirmed&& (await fresh()).confirmed);
  const [archive]=(await pg.query('SELECT storage_path FROM course_archive_files WHERE tenant=$1 AND notebook_id=$2 AND artifact_id=$3',[db.tenant,nb.id,item.id])).rows;
  assert(archive.storage_path.startsWith(dir+path.sep));
  const zip=await require('jszip').loadAsync(fs.readFileSync(archive.storage_path),{checkCRC32:true});
  const xml=await zip.file('word/document.xml').async('string');
  assert(xml.includes(edit)&&xml.includes('25'));
  checks.push('isolated confirmation checks version, registered DOCX contains accepted value and time');
  console.log(JSON.stringify({local:true,controlledProvider:true,checks,trace},null,2));
}
main().catch(async e=>{console.error(e);console.error({checks,trace});
  if(page)console.error((await page.locator('body').innerText()).slice(-650));
  process.exitCode=1;
}).finally(async()=>{
  if(browser)await browser.close();
  await pg.closeAll();
  if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-entry-local-'))fs.rmSync(dir,{recursive:true,force:true});
});
