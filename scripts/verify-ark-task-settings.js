'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-ark-profile-'));
process.env.YUKE_PG_URL='pglite://memory';
process.env.YUKE_DATA_ROOT=tmp;
const {settings}=require('../src/server/ark-settings');
const {fromTenant}=require('../src/main/database/db-pg');
const who={userId:'synthetic-teacher',code:'synthetic-teacher'};
async function main(){
  const db=fromTenant(who.userId);
  await db.saveApiKey('ark','synthetic-secret');
  await db.saveApiKey('ark_endpoint_text','ep-default');
  await db.saveApiKey('ark_endpoint','ep-legacy-image');
  await db.saveApiKey('voice_clone_speaker_id','S_existing');
  const prior=await settings(db,who);
  assert.equal(prior.models.image,'ep-legacy-image');
  assert.equal(prior.models.speaker,'S_existing');
  assert(!JSON.stringify(prior).includes('synthetic-secret'));
  await assert.rejects(settings(db,who,{stamp:prior.stamp,models:{text:'ep-text',bogus:'no'}}));
  assert.equal(await db.getApiKey('ark_endpoint_purpose_teaching_text'),null);
  const bundle=await build({stdin:{contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import Panel from './src/renderer/src/v2/components/ArkApiSettings.jsx';
    const api={getArkProfile:()=>window.profile(),applyArkProfile:p=>window.profile(p),
      verifyModelConnection:async({provider})=>({success:true,data:{provider,endpointId:'ep-default',verifiedAt:new Date().toISOString()}})};
    createRoot(document.getElementById('root')).render(<Panel api={api}/>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try{
    const page=await browser.newPage();
    await page.exposeFunction('profile',async payload=>{
      try{return {success:true,data:await settings(db,who,payload)};}catch(e){return {success:false,error:e.message};}
    });
    await page.setContent('<div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});
    const image=page.getByLabel('图片生成 · 接入点',{exact:true});
    await image.waitFor(); assert.equal(await image.inputValue(),'ep-legacy-image');
    assert.equal(await page.getByLabel('火山引擎 API Key',{exact:true}).inputValue(),'');
    const design=page.getByLabel('教学设计、课件文案、测验与作业 · 接入点',{exact:true});
    await page.getByText('教学设计、课件文案、测验与作业 · 沿用默认 · ep-default',{exact:true}).click();
    await design.fill('ep-design'); await image.fill('ep-image');
    const check=page.getByRole('button',{name:'验证文本连接'});
    assert(await check.isDisabled());await page.getByRole('button',{name:'保存火山引擎配置'}).click();
    await page.getByText('火山引擎配置已保存。',{exact:true}).waitFor();
    assert.equal(await db.getApiKey('ark_endpoint_purpose_teaching_text'),'ep-design');
    assert.equal(await db.getApiKey('ark_endpoint'),'ep-image');
    assert.equal(await db.getApiKey('ark'),'synthetic-secret');
    await check.click();await page.getByText(/默认文本已验证 · ep-default/).waitFor();
    const saved=await settings(db,who);
    await settings(db,who,{stamp:saved.stamp,models:{vision:'ep-other-window'}});
    await design.fill('ep-draft');await page.getByRole('button',{name:'保存火山引擎配置'}).click();
    await page.getByRole('alert').filter({hasText:'配置已更新'}).waitFor();assert.equal(await design.inputValue(),'ep-draft');
    assert.equal(await db.getApiKey('ark_endpoint_purpose_teaching_text'),'ep-design');
    console.log('Ark settings teacher browser + PG passed: old data, redaction, atomic saves, receipt, concurrent edit.');
  }finally{await browser.close();}
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);});
