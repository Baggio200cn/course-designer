'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {once} = require('node:events');
const root = fs.mkdtempSync(path.join(os.tmpdir(),'yuke-ppt-actions-'));
Object.assign(process.env,{YUKE_PG_URL:'pglite://memory',YUKE_PORT:'0',YUKE_WORKER:'external',YUKE_DATA_ROOT:root,YUKE_FEEDBACK_AUTOIMPORT:'0'});
const pg = require('../src/main/database/pg/client');
const ctx = require('../src/server/context');
const db = require('../src/main/database/db-pg').fromTenant('teacher');
let browser,server;
async function verify() {
  ctx.saveInvites({teacher:{name:'验收老师'}});
  server = require('../src/server/server').server;
  if (!server.listening) await once(server,'listening');
  const base = 'http://127.0.0.1:'+server.address().port+'/yuke';
  const nb = await db.createNotebook({name:'单节课件下载',totalHours:2});
  await db.upsertWorkflowState(nb.id,{pptExternalReferences:require('./deploy/fixtures/nightly-ppt-references.json')});
  const folder = ctx.userPaths('teacher').root;
  fs.mkdirSync(folder,{recursive:true});
  const img = path.join(folder,'desk.png');
  await require('sharp')({create:{width:200,height:100,channels:3,background:'#aaaabb'}}).png().toFile(img);
  const makeOutline = (lessonNumber,title) => db.createArtifact({notebookId:nb.id,stage:'ppt',type:'ppt_outline',status:'generated',metadata:{lessonNumber},
    content:{pptOutline:title,lessonContext:{lessonNumber,totalHours:1,topic:title},pptPages:[{id:'p1',pageNumber:1,title,
      pageType:'内容页',summary:'辨识三种图书标签',sourceSection:'活动一',keyContent:['观察三种标签并标记对应的书架。','比较两本书的编号，解释它们为什么属于不同类别。','把三张索引卡放入匹配的书架，并说明每次选择的理由。'],needImage:false,teacherLayout:{imagePlacement:'right'},extraIllustration:{imagePath:img}}]}});
  const first = await makeOutline(1,'观察图书标签');
  await makeOutline(2,'独立的第二节');
  const html = await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'jsx',contents:
    "import React from 'react';import {createRoot} from 'react-dom/client';import Actions from './src/renderer/src/v2/flow/SavedPptActions';function A(){const [done,set]=React.useState(false);return <Actions api={window.electronAPI} notebookId={"+nb.id+"} lesson={1} confirmed={done} onConfirmed={()=>set(true)}/>;}createRoot(document.querySelector('main')).render(<A/>);"},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  browser = await require('playwright-core').chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),args:['--no-sandbox']});
  const tab = await browser.newPage();
  await tab.request.post(base+'/api/login',{data:{code:'teacher'}});
  await tab.route(base+'/actions-fixture',r=>r.fulfill({contentType:'text/html',body:'<main></main><script src="api-bridge.js"></script>'}));
  await tab.goto(base+'/actions-fixture');
  await tab.addScriptTag({content:html.outputFiles[0].text});
  const actions=[];
  tab.on('request',r=>{if(r.url().includes('/api/ipc/')) actions.push(decodeURIComponent(r.url().split('/').pop()));});
  await tab.getByRole('button',{name:'确认课件',exact:true}).click();
  const getResult=()=>tab.getByRole('status').innerText();
  await tab.waitForFunction(()=>/已确认|未完成/.test(document.querySelector('[role=status]')?.innerText));
  assert.match(await getResult(),/已确认/);
  assert((await db.getArtifactById(first.id)).confirmed);
  await tab.getByRole('button',{name:'导出PPTX 课件'}).click();
  await tab.waitForFunction(()=>/已生成|未完成/.test(document.querySelector('[role=status]')?.innerText));
  assert.match(await getResult(),/已生成/);
  const file = await tab.request.get(base.replace('/yuke','')+await tab.getByRole('link',{name:'下载 PPTX 文件'}).getAttribute('href'));
  assert.equal(file.status(),200);
  assert.match(file.headers()['content-disposition'],/attachment/);
  const zip=await require('jszip').loadAsync(await file.body());
  const slide=await zip.file('ppt/slides/slide1.xml').async('string');
  assert(slide.includes('观察图书标签') && slide.includes('yk-extra-image'));
  assert(!slide.includes('独立的第二节'));
  assert((await db.getArtifactById(first.id)).confirmed,'export keeps the confirmed artifact');
  assert(!actions.includes('v2:savePptStage'),'export must not submit browser pages');
  console.log('PASS real Chromium/HTTP/PG: lesson confirmed, adopted artwork exported, scoped download returns readable PPTX and confirmation survives export.');
}
verify().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  if(browser)await browser.close();
  if(server)await new Promise(resolve=>server.close(resolve));
  await pg.closeAll();fs.rmSync(root,{recursive:true,force:true});
});
