'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
async function verify(browser) {
  const {outputFiles}=await build({stdin:{contents:`
    import React,{useState} from 'react';
    import{createRoot}from'react-dom/client';
    import Shell from './src/renderer/src/v2/flow/CourseFlowShell';
    const item={id:'sample',text:'分组讨论',stages:['design'],status:'proposed',source:{kind:'sample_edit'}};
    const api={teacherPrefsListV2:async()=>({success:true,data:{prefs:{items:[item]},limits:{maxText:120}}}),
      teacherPrefsSaveV2:async p=>{window.saved=p;Object.assign(item,{text:p.text||item.text,status:p.status||item.status});return api.teacherPrefsListV2();}};
    function App(){const [flow,set]=useState({notebookId:7,rev:1,status:'batch_running',activity:{kind:'batch',stage:'ppt'}});
      window.advance=(st,nb)=>set(f=>({...f,notebookId:nb||7,status:st,activity:null,rev:f.rev+1}));
      return <Shell api={api} entry={{cf:{flow,act:async()=>({success:true})},setAdvanced:()=>{}}} workbench={{}}/>;}
    createRoot(document.getElementById('app')).render(<App/>);`,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,
    loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl'},define:{'process.env.NODE_ENV':'"test"'}});
  const page=await browser.newPage();
  try {
    await page.setContent('<div id="app"></div>');
    await page.addScriptTag({content:outputFiles[0].text});
    await page.getByTestId('pref-rewrite-sample').click();
    const text=page.getByTestId('prefs-rewrite-text');
    await text.fill('每组提交讨论记录');
    // A Worker transition replaces the acceptance panel without any teacher gesture.
    await page.evaluate(()=>window.advance('failed'));
    await page.getByTestId('flow-stopped').waitFor();
    assert.equal(await text.count(),1,'批量暂停或失败时，打开的偏好改写弹窗不能消失');
    assert.equal(await text.inputValue(),'每组提交讨论记录');
    await page.getByTestId('prefs-rewrite-save').click();
    assert.equal(await page.evaluate(()=>window.saved?.notebookId),7);
    assert.equal(await page.evaluate(()=>window.saved?.text),'每组提交讨论记录');
    await page.getByTestId('prefs-rewrite-modal').waitFor({state:'detached'});
    await page.getByTestId('pref-rewrite-sample').click();
    await page.evaluate(()=>window.advance('batch_running'));
    await page.getByTestId('prefs-rewrite-modal-close').click();
    await page.getByTestId('prefs-rewrite-modal').waitFor({state:'detached'});
    await page.getByTestId('pref-rewrite-sample').click();
    await page.evaluate(()=>window.advance('failed',8));
    await page.getByTestId('prefs-rewrite-modal').waitFor({state:'detached'});
  } finally { await page.close(); }
}
module.exports=verify;
if(require.main===module)(async()=>{
  const br=await require('playwright-core').chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try{await verify(br);console.log('Preference rewrite survives Worker phase change, saves to original course, closes on course switch.');}
  finally{await br.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
