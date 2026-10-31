// Real component, fake model: verifies job scope, duplicate prevention and failure recovery without paid calls.
const assert = require('assert/strict');
const path = require('path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
(async () => {
  const bundle = await build({stdin:{contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import Panel from './src/renderer/src/v2/BasicInfoPanel.jsx';
    window.requests=[]; window.writes=[];
    const api={getNotebookById:async()=>({success:true,data:{name:'老师原课程',teacher:'老师'}}),
      listSchoolPresetsV2:async()=>({success:true,data:[]}), normPackListV2:async()=>({success:true,data:[]}),
      updateNotebook:async(id,data)=>{window.writes.push({id,data});return {success:true};},
      previewCourseInfoV2:p=>{window.requests.push(p);return new Promise((resolve,reject)=>{window.finishRead=resolve;window.failRead=reject;});}};
    createRoot(document.getElementById('root')).render(<Panel api={api} selectedNotebookId={77} materials={[{fileName:'课标',text:'课程资料'}]}/>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,outfile:"component.js",define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage(); await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const button=page.getByRole('button',{name:/让 AI 从上方素材读取并填表/});
    await button.click();
    assert.equal(await page.evaluate(()=>window.requests[0].notebookId),77);
    assert.equal(await page.getByRole('button',{name:/AI 读取中/}).isDisabled(),true);
    await page.evaluate(()=>window.failRead(new Error('连接中断')));
    await page.getByText('连接中断',{exact:false}).waitFor(); assert.equal(await button.isEnabled(),true);
    await button.click(); await page.evaluate(()=>window.finishRead({success:false,error:'素材接口超时'}));
    await page.getByText('素材接口超时',{exact:false}).waitFor(); assert.equal(await button.isEnabled(),true);
    assert.equal(await page.evaluate(()=>window.writes.length),0);
    await button.click(); await page.evaluate(()=>window.finishRead({success:true,data:{form:{name:'AI名字',school:'学校'},chapters:[],unresolved:[]}}));
    await button.waitFor();
    const write=await page.evaluate(()=>window.writes.at(-1));
    assert.equal(write.id,77); assert.equal(write.data.name,'老师原课程'); assert.equal(write.data.school,'学校');
    console.log('basic-info-read: scope, busy, thrown failure, service failure, recovery and fill-only-empty passed');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
