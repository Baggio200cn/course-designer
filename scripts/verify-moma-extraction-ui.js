const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');
(async()=>{
  const bundle=await build({stdin:{contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import Panel from './src/renderer/src/v2/components/MomaApiSettings.jsx';
    window.saved={}; window.provider='ark'; window.failSave=false;
    const api={getApiKey:async(k)=>({success:true,data:k==='ai_provider'?window.provider:''}),
      saveApiKey:async(k,v)=>{if(window.failSave)return {success:false};window.saved[k]=v;return {success:true};}};
    createRoot(document.getElementById('root')).render(<Panel api={api}/>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage();await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const input=page.getByLabel('资料抽取 · 独立 Model ID',{exact:true});
    await input.waitFor();await page.waitForFunction(()=>!document.getElementById('moma_model_course_context').disabled);
    assert.equal(await input.inputValue(),'deepseek-v4-pro-fy');
    await input.fill('custom-extractor');await page.getByRole('button',{name:'保存 MoMA 配置'}).click();
    await page.getByRole('status').filter({hasText:'已保存'}).waitFor();
    const saved=await page.evaluate(()=>window.saved);
    assert.equal(saved.moma_model_course_context,'custom-extractor');
    assert.equal(saved.moma_model_schedule,'deepseek-v4-pro-fy');
    assert.equal(saved.moma_model_text,'kimi-k3');
    assert.equal(saved.moma_model_judge,'deepseek-v4-pro-fy');
    assert.equal(await page.locator('#moma').getAttribute('type'),'password');
    assert.match(await page.getByRole('status').innerText(),/尚未启用/);
    await page.evaluate(()=>{window.provider='moma';});
    await page.getByRole('button',{name:'保存 MoMA 配置'}).click();
    await page.getByRole('status').filter({hasText:'保存时已启用 MoMA'}).waitFor();
    await input.fill('edited-extractor');
    assert.match(await page.getByRole('status').innerText(),/尚未保存/);
    await page.evaluate(()=>{window.failSave=true;});
    await page.getByRole('button',{name:'保存 MoMA 配置'}).click();
    await page.getByRole('alert').filter({hasText:'保存失败'}).waitFor();
    assert.equal(await input.inputValue(),'edited-extractor');
    assert.match(await page.getByRole('alert').innerText(),/当前服务商未切换/);
    console.log('MoMA extraction UI defaults/edit/save/isolation passed');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
