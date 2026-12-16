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
// Match the product bundle by default. The alternate build is diagnostic only.
const web=!process.argv.includes('--esbuild');
async function compile(contents){
  const root=path.resolve(__dirname,'..');
  if(!web){
    const bundle=await require('esbuild').build({stdin:{resolveDir:root,loader:'jsx',contents},bundle:true,write:false,
      loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
    return bundle.outputFiles[0].text;
  }
  // Use the product's actual CommonJS allowlist, not esbuild's automatic
  // CJS conversion. Only the HTML bootstrap and external API are replaced.
  const {build,normalizePath}=await import('vite');
  const entry=normalizePath(path.join(root,'review-offline-test.jsx'));
  const bundle=await build({
    configFile:path.join(root,'vite.config.web.cjs'),mode:'production',logLevel:'error',
    plugins:[{name:'review-test-entry',enforce:'pre',
      resolveId(id){if(normalizePath(id)===entry)return entry;},
      load(id){if(id===entry)return contents;}
    }],
    build:{write:false,copyPublicDir:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true}}}
  });
  const entryChunk=bundle.output.find(x=>x.isEntry);
  assert(entryChunk&&!entryChunk.imports.length);
  return entryChunk.code;
}
const {chromium}=require('playwright-core');
const api=new Map(),ipc={handle:(k,v)=>api.set(k,v)},deps=()=>({db});
const prefix='第一行文字。\r\n\r\n',suffix='\r\n\r\n最后强调落笔方向。',middle='原有讲课内容保持不变。';
const raw=prefix+middle+suffix,edit='观察织物表面的纹理。',updated=prefix+edit+suffix;
const narrow='只修改第二段，第一段不要改。';
const drafted=[];
const checks=[],trace=[];
let browser,page;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({
  chatAgent:async()=>({content:JSON.stringify({kind:'edit',reply:'只修改第二段，其他段落保留。'})}),
  chatJson:async input=>{
    const data=JSON.parse(input.userPrompt);
    if(input.responseFormat===false)return '先观察面料，再比较纹理。';
    drafted.push(data.original);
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
    content:{title:'比较两块布料',lessonMeta:{lessonNumber:1,topic:'比较纹理'},inClass:{phases:[{phase:'实操练习',duration:'25分钟',
      teacherActions:raw,studentActions:'学生不必提交作品，教师仅作口头示范。'}]}}});
  const fresh=()=>db.getArtifactById(item.id),base=version(await fresh());
  const old=(await call('revisionRead',scope)).data;
  assert(old&&old.artifactId===item.id);
  const pathToText=['inClass','phases',0,'teacherActions'];
  const target={...scope,artifactId:item.id,version:base,basis:old.basis,path:pathToText};
  const invalid=[
    {mode:'whole'}, {mode:'screenshot'}, {mode:'findings'},
    {path:['title']}, {instruction:'只修改第九段。'}, {instruction:'只修改第二段。第二段不动。'},
    {instruction:'只润色结尾。'}, {instruction:'仅改第二段和第三段。'}
  ];
  for(const extra of invalid){
    const answer=await call('revisionSuggest',{...target,instruction:narrow,...extra});
    if(answer.success)checks.push(['wide target allowed',extra]);
  }
  const denied=[];
  for(const text of [edit,'首段改动。'+updated,updated+'附言。',prefix+'新段\n插入段。'+suffix]){
    const result=await call('revisionApply',{...target,instruction:narrow,text});
    denied.push(!result.success);
    if(result.success)break;
  }
  checks.push({denied,unexpectedProviderCalls:drafted.length});
  assert(denied.length===4&&denied.every(Boolean));
  assert.equal(drafted.length,0);
  assert.equal(checks.length,1);
  assert.equal(version(await fresh()),base);
  const bundle=await compile(`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import Revision from './src/renderer/src/v2/workbench/RevisionReview.jsx';
    const api=Object.fromEntries(['revisionRead','revisionSuggest','revisionApply','understandTeacherRequest'].map(name=>
      [name+'V2',async p=>window.invokeFixture(name,p)]));
    createRoot(document.getElementById('root')).render(<Revision embedded api={api} {...window.testScope}/>);
  `);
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
  const errors=[];
  page.on('pageerror',error=>{errors.push(error.message);console.error('UI error',error.message);});
  await page.addScriptTag({content:bundle,type:'module'});
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=page.locator('.revision-columns aside textarea').first();
  await page.locator('.revision-location').filter({hasText:middle}).waitFor();
  await field.fill('等我确认后再改，先说理由。');
  assert(await button('起草修改').isDisabled());
  await field.fill(narrow);
  assert(await button('起草修改').isEnabled());
  assert.equal(await page.locator('.revision-location').count(),1);
  await button('起草修改').click();
  await button('理解正确，更新草稿').waitFor();
  assert(!offer&&drafted.length===0);
  await button('理解正确，更新草稿').click();
  await page.getByTestId('revision-diff').waitFor();
  assert.equal(version(await fresh()),base);
  assert.deepEqual(offer.path,pathToText);
  assert.deepEqual(drafted,[middle]);
  assert.equal(offer.text,updated);
  const change=await page.getByTestId('revision-diff').textContent();
  assert(change.includes(edit)&&change.includes(middle));
  checks.push('Only selected paragraph goes into drafting. Preview does not write.');
  const grant={...target,offer:offer.offer,instruction:offer.instruction,accepted:true,generated:true,text:updated,operationId:'paragraph-apply-000123'};
  for(const extra of [{accepted:false},{path:['title']},{instruction:'改写正文。'},{text:updated+'改写结尾'}]){
    const rejected=await call('revisionApply',{...grant,...extra});
    assert(!rejected.success);assert.equal(version(await fresh()),base);
  }
  const original=await fresh();
  await button('采用修改并保存').click();
  await page.getByText('修改已保存',{exact:true}).waitFor();
  const saved=await fresh();
  assert(applied.data.receipt.verified&&applied.data.receipt.version===version(saved));
  assert(!saved.confirmed);
  original.content.inClass.phases[0].teacherActions=updated;
  assert.deepEqual(saved.content,original.content);
  assert(!(await call('revisionApply',grant)).success);
  assert.equal(version(await fresh()),version(saved));
  assert.equal(await page.locator('.revision-location').filter({hasText:edit}).count(),1);
  checks.push('Adopted second paragraph only. Preserved CRLF, first, last, duration and title; stale proposal blocked.');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({local:true,controlledProvider:true,web,checks,trace},null,2));
}
main().catch(async e=>{console.error(e);console.error(JSON.stringify({checks,trace}));
  if(page)console.error((await page.locator('body').innerText()).slice(-650));
  process.exitCode=1;
}).finally(async()=>{
  if(browser)await browser.close();
  await pg.closeAll();
  if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-entry-local-'))fs.rmSync(dir,{recursive:true,force:true});
});
