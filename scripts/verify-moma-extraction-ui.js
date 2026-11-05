const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');
const {PROFILE} = require('../src/main/api/moma-catalog');
(async()=>{
  const bundle=await build({stdin:{contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import Panel from './src/renderer/src/v2/components/MomaApiSettings.jsx';
    const profile=${JSON.stringify(PROFILE)};
    window.snapshot={version:0,provider:'ark',scope:'account',schoolAdmin:false,canManage:true,count:1,models:{},catalog:{profile,notices:[],reviewedOn:'2026-11-04'},stamp:'v0'};
    window.failSave=false;
    const api={getMomaPolicy:async()=>({success:true,data:window.snapshot}),
      applyMomaPolicy:async p=>{if(!p.authorized||window.failSave)return {success:false,error:'fixture rejection'};
        window.saved=p;
        window.snapshot={...window.snapshot,version:window.snapshot.version+1,models:{...window.snapshot.models,...p.models}};
        return {success:true,data:window.snapshot};},
      getMomaUsage:async()=>({success:true,data:{accounts:1,rows:[]}})};
    createRoot(document.getElementById('root')).render(<Panel api={api}/>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage();await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const input=page.getByLabel('资料抽取 · 独立 Model ID',{exact:true});
    const save=page.getByRole('button',{name:'保存 MoMA 配置'});
    const authorize=page.getByRole('checkbox',{name:/授权保存或回退/});
    await input.waitFor();assert.equal(await input.inputValue(),'deepseek-v4-pro-fy');
    await input.fill('custom-extractor');assert.equal(await save.isDisabled(),true);
    await authorize.check();await save.click();
    await page.getByRole('status').filter({hasText:'已保存'}).waitFor();
    const saved=await page.evaluate(()=>window.saved.models);
    assert.equal(saved.course_context,'custom-extractor');
    assert.equal(saved.schedule,'deepseek-v4-pro-fy'); assert.equal(saved.text,'kimi-k3');
    assert.equal(saved.judge,'deepseek-v4-pro-fy');
    assert.equal(await page.locator('#moma').getAttribute('type'),'password');
    assert.match(await page.getByRole('status').innerText(),/尚未启用/);
    await page.evaluate(()=>{window.snapshot.provider='moma';});
    await authorize.check();await save.click();await page.getByRole('status').filter({hasText:'保存时已启用 MoMA'}).waitFor();
    await input.fill('edited-extractor');assert.match(await page.getByRole('status').innerText(),/尚未保存/);
    await page.evaluate(()=>{window.failSave=true;});await authorize.check();await save.click();
    await page.getByRole('alert').filter({hasText:'保存失败'}).waitFor(); assert.equal(await input.inputValue(),'edited-extractor');
    await page.getByText('MoMA 用量报告',{exact:true}).click();await page.getByRole('button',{name:'查看用量报告'}).click();
    await page.getByText('本期尚无可归属到 MoMA 模型的调用记录。').waitFor();
    console.log('MoMA extraction UI defaults, explicit authorization, atomic save, failures and usage report passed.');
    const out=path.join(os.tmpdir(),'yuke-moma-school-panel.png');await page.screenshot({path:out,fullPage:true});console.log(out);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
