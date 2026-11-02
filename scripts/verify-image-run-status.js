'use strict';
// Zero provider calls. Real browser exercises the production watcher, stop helper and job ledger.
const assert = require('node:assert/strict');
const path = require('path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');
(async () => {
  const bundle = await build({stdin:{contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import * as runs from './src/renderer/src/v2/workbench/image-batch';
    import TaskConsole from './src/renderer/src/v2/workbench/TaskConsole';
    window.runs=runs;window.__YUKE_WEB__={base:'/test'};
    const job={id:1586,channel:'v2:imageBatchRun',status:'done',payload:{notebookId:7},progress:{doneCount:0,failCount:15,total:15,failed:[{error:'课程视觉主题未确认'}]}};
    createRoot(document.getElementById('root')).render(<TaskConsole jobs={[job]}/>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser = await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.getByTestId('wb-job').waitFor();
    assert.match(await page.getByTestId('wb-job').textContent(),/0\/15成功 · 15失败/);
    assert.match(await page.getByTestId('wb-job').getAttribute('class'),/failed/);
    const result=await page.evaluate(async()=>{
      const flush=()=>new Promise(r=>setTimeout(r,25));
      const terminal={runId:1586,status:'failed',progress:{doneCount:0,failCount:15,total:15},error:'课程视觉主题未确认'};
      let data=terminal;let err=false;const updates=[],finished=[],errors=[],cancels=[];
      const api={imageBatchRunStartV2:async()=>({success:true,data:{runId:1587,total:2}}),imageBatchRunStatusV2:async()=>{if(err)throw Error('离线');return {success:true,data};},imageBatchRunCancelV2:async p=>{cancels.push(p);return {success:true,data:{cancelled:false}};}};
      const off=window.runs.watchServerImageRun(api,7,{onUpdate:d=>updates.push(d.status),onFinish:d=>finished.push(d.runId),onError:e=>errors.push(e)});
      await flush();
      const first=[...finished]; // First observation already terminal: old implementation missed it.
      const stop=await window.runs.stopServerImageRun(api,7,1586);await flush();
      const repeats=finished.length;
      data={runId:1587,status:'done',progress:{doneCount:2,total:2}};
      await window.runs.startServerImageRun(api,{notebookId:7,pages:[{},{}]});await flush();
      err=true;window.dispatchEvent(new CustomEvent('yuke:image-run-changed',{detail:7}));await flush();
      const before=finished.length;err=false;data={runId:1588,status:'running',cancelRequested:true};
      const stopping=await window.runs.stopServerImageRun(api,7,1588);await flush();
      off();window.dispatchEvent(new CustomEvent('yuke:image-run-changed',{detail:7}));await flush();
      let failure='';try{await window.runs.stopServerImageRun({...api,imageBatchRunCancelV2:async()=>({success:false,error:'拒绝停止'})},7,1588);}catch(e){failure=e.message;}
      // An old in-flight response must not overwrite a newer immediate refresh.
      let resolveOld,calls=0;const race=[];
      const raceApi={...api,imageBatchRunStatusV2:()=> ++calls===1 ? new Promise(r=>{resolveOld=r;}) : Promise.resolve({success:true,data:terminal})};
      const offRace=window.runs.watchServerImageRun(raceApi,7,{onUpdate:d=>race.push(d.status)});
      window.dispatchEvent(new CustomEvent('yuke:image-run-changed',{detail:7}));await flush();
      resolveOld({success:true,data:{runId:1,status:'running'}});await flush();offRace();
      return {first,repeats,finished,errors,stop,stopping,cancels,before,failure,race,summary:window.runs.imageRunSummary(terminal)};
    });
    assert.deepEqual(result.first,[1586]);assert.equal(result.repeats,1);
    assert.deepEqual(result.finished,[1586,1587]);assert.equal(result.before,2);
    assert.deepEqual(result.errors,['离线']);assert.equal(result.stop.status,'failed');
    assert.equal(result.stopping.cancelRequested,true);assert.equal(result.cancels[0].runId,1586);
    assert.equal(result.failure,'拒绝停止');assert.deepEqual(result.race,['failed']);
    assert.match(result.summary,/0\/15.*15 页失败.*视觉主题/);
    await page.screenshot({path:path.resolve('reports/image-run-status-ui.png')});
    console.log('Image run browser: fast terminal, no duplicate finish, start wakeup, cancel ended/running/error, network warning, stale response rejection, historical failed ledger PASS.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
