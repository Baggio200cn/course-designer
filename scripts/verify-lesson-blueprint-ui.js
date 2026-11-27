'use strict';
// Real Chromium, React component and HTTP/DB. Use an isolated account with YUKE_BLUEPRINT_TEST_URL / YUKE_BLUEPRINT_TEST_CODE to test a release server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(),'yuke-lesson-blueprint-'));
  const port = 16000 + Math.floor(Math.random()*1000);
  const remote = process.env.YUKE_BLUEPRINT_TEST_URL;
  const base = (remote || `http://127.0.0.1:${port}/yuke`).replace(/\/$/,'');
  const code = remote ? process.env.YUKE_BLUEPRINT_TEST_CODE : 'LESSON-BLUEPRINT-UI';
  assert(code, 'Set YUKE_BLUEPRINT_TEST_CODE to a dedicated test account');
  let server, browser;
  try {
    if (!remote) {
      fs.writeFileSync(path.join(work,'invites.json'),JSON.stringify({[code]:{name:'逐节蓝图验收',quotaCNY:0,disabled:false}}));
      server = spawn(process.execPath,['src/server/server.js'],{cwd:root,env:{...process.env,YUKE_WORKER:'off',YUKE_DATA_ROOT:work,YUKE_PORT:String(port),YUKE_PG_URL:'pglite://memory'},stdio:'ignore'});
    }
    let healthy = false;
    for (let i=0; i<60 && !healthy; i++) {
      try {healthy=(await fetch(base+'/healthz',{signal:AbortSignal.timeout(1000)})).ok;} catch {}
      if (!healthy) await new Promise(r=>setTimeout(r,500));
    }
    assert(healthy,'server health');
    browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
    const ctx=await browser.newContext();
    const login=await ctx.request.post(base+'/api/login',{data:{code}});
    assert.equal(login.status(),200,'login');
    const ipc=async (channel,arg)=>{
      const r=await ctx.request.post(base+'/api/ipc/'+encodeURIComponent(channel),{data:{args:[arg]}});
      const response=(await r.json()).__result;
      assert(response?.success,response?.error || channel);
      return response.data;
    };
    const nb=await ipc('notebook:create',{name:'验收课 · 逐节蓝图 '+Date.now(),totalHours:2,hoursPerSession:1,minutesPerHour:45});
    const rows=[1,2].map(n=>({session:n,week:n,hours:1,homework:1,content:'核对公告日期 '+n}));
    await ipc('v2:saveSchedule',{notebookId:nb.id,schedule:{header:{totalHours:2,hoursPerSession:1},schedule:rows}});
    // Mount the shipped view with the production HTTP bridge. Only the surrounding shell and flow selection are supplied here.
    const bundle=await build({stdin:{contents:`
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import View from './src/renderer/src/v2/flow/BlueprintView.jsx';
      createRoot(document.getElementById('root')).render(<View api={window.electronAPI}
        flow={{notebookId:${nb.id},id:'browser-fixture',plan:{firstLessonOnly:location.search==='?first'}}} busy={false} />);
    `,loader:'jsx',resolveDir:root},bundle:true,write:false,loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
    const page=await ctx.newPage();
    const url=base+'/__lesson_blueprint_browser_test';
    await page.route(url+'**',r=>r.fulfill({contentType:'text/html',body:'<meta charset=utf-8><div id=root></div><script src="./api-bridge.js"></script>'}));
    const load=async(first=false)=>{
      await page.goto(url+(first?'?first':''));
      await page.addScriptTag({content:bundle.outputFiles[0].text});
    };
    await load();
    const card=page.getByTestId('flow-bp-card-1'), second=page.getByTestId('flow-bp-card-2');
    const dialog=page.getByRole('dialog',{name:'第 1 节课的蓝图'});
    const click=(scope,name)=>scope.getByRole('button',{name,exact:true}).click();
    await card.waitFor();
    assert.equal(await page.getByRole('checkbox',{name:'选择第 1 节',exact:true}).count(),0);
    await click(card,'预览本节蓝图');
    await dialog.getByText(rows[0].content,{exact:true}).waitFor();
    await click(dialog,'全屏'); await click(dialog,'退出全屏');
    await click(dialog,'手动编辑');
    await dialog.getByLabel('课次主题').fill('取消的内容');
    await click(dialog,'取消');
    await click(card,'手动编辑');
    assert.equal(await dialog.getByLabel('课次主题').inputValue(),rows[0].content);
    const topic='从公告原文区分发布日期与生效日';
    await dialog.getByLabel('课次主题').fill(topic);
    await dialog.getByLabel('教学目标').fill('能圈出两个日期并解释各自的含义');
    await click(dialog,'保存本节蓝图');
    await card.getByRole('heading',{name:'第 1 节 · '+topic}).waitFor();
    await second.getByRole('heading',{name:'第 2 节 · '+rows[1].content}).waitFor();
    await load(true);
    await page.getByRole('button',{name:'确认整门课蓝图，进入教学设计'}).waitFor();
    await click(card,'预览本节蓝图');
    await dialog.getByText(topic,{exact:true}).waitFor();
    await dialog.getByText('能圈出两个日期并解释各自的含义',{exact:true}).waitFor();
    const artifacts=await ipc('artifact:list',{notebookId:nb.id});
    assert(!artifacts.some(a=>a.type==='design_doc'),'editing the blueprint must not create a design');
    await page.screenshot({path:path.join(work,'lesson-blueprint.png')});
    console.log(JSON.stringify({passed:true,notebookId:nb.id,server:base,screenshot:path.join(work,'lesson-blueprint.png'),checks:['no-design','preview','fullscreen','cancel','save','reload','sibling-preserved','first-lesson']}));
  } finally {if(browser) await browser.close(); if(server) server.kill();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
