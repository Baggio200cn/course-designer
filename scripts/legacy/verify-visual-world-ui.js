'use strict';
const assert=require('node:assert/strict');
const path=require('path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
(async()=>{
  const bundle=await build({stdin:{contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import Panel from './src/renderer/src/v2/workbench/VisualWorldPanel.jsx';
    window.calls=[];window.failBuild=true;window.failLoad=false;
    window.world={anchors:[{term:'场记板',kind:'工具'}],mode:'course'};
    window.candidate=null;
    const api={saveVisualWorldV2:async p=>{
      window.calls.push(p);await new Promise(r=>setTimeout(r,80));
      if(p.checkOnly && window.failLoad)return {success:false,error:'模拟读取失败'};
      if(!p.checkOnly){window.world=p.candidateId?window.candidate.visualWorld:{anchors:p.anchors,mode:p.mode};window.candidate=null;}
      return {success:true,data:{visualWorld:window.world,effectiveMode:'course',fingerprint:'hash',candidate:window.candidate}};
    },buildVisualWorldV2:async p=>{
      window.calls.push({build:p});await new Promise(r=>setTimeout(r,80));
      if(window.failBuild)return {success:false,error:'模拟推理超时'};
      window.candidate={id:'candidate',visualWorld:{anchors:[{term:'数位板',kind:'工具',sourceName:'教材',evidence:'用数位板绘制分镜',why:'展示绘制过程',grounding:'direct'}],mode:'course'},receipt:{materialSources:2,citedSources:1}};
      return {success:true,data:{visualWorld:window.world,candidate:window.candidate}};
    }};
    createRoot(document.getElementById('root')).render(<Panel api={api} notebookId={7}/>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try{
    const page=await browser.newPage();await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});
    const tip=page.getByTestId('visual-world-tip'),text=page.getByTestId('visual-world-text');
    await page.waitForFunction(()=>document.querySelector('[data-testid="visual-world-tip"]')?.textContent.includes('已重新读取'));
    await page.getByTestId('visual-world-reload').click();
    await page.waitForFunction(()=>window.calls.length===2 && !document.querySelector('[data-testid="visual-world-reload"]').disabled);
    assert.match(await tip.textContent(),/此按钮不调用 AI/);
    await page.getByTestId('visual-world-build').click();await tip.filter({hasText:'模拟推理超时'}).waitFor();assert.match(await text.inputValue(),/场记板/);
    await page.evaluate(()=>window.failBuild=false);await page.getByTestId('visual-world-build').click();
    await page.getByTestId('visual-world-candidate').waitFor();assert.match(await text.inputValue(),/场记板/);
    assert.match(await page.getByTestId('visual-world-candidate').textContent(),/用数位板绘制分镜/);
    page.once('dialog',d=>d.accept());await page.getByTestId('visual-world-apply').click();await tip.filter({hasText:'已保存'}).waitFor();assert.match(await text.inputValue(),/数位板/);
    await text.fill('灯光架｜工具');await page.evaluate(()=>window.failLoad=true);page.once('dialog',d=>d.accept());await page.getByTestId('visual-world-reload').click();await tip.filter({hasText:'模拟读取失败'}).waitFor();
    assert.equal(await text.inputValue(),'灯光架｜工具');
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.candidateId).length),1);
    console.log('Visual world UI: real reload/build/apply clicks, explicit read status, visible failure, candidate review, no automatic overwrite and draft preservation passed.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
