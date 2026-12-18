const {chromium}=require('playwright-core'),{build}=require('esbuild'),a=require('node:assert/strict');
const {open}=require('./memory.cjs'),{workspace}=require('./blueprint.cjs'),lab=require('./lab.cjs');
async function run(){
 const dir=require('node:fs').mkdtempSync('../../output/h20-s4/ui-blueprint-');
 const js=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';
 import Workspace from './src/renderer/src/v2/TeacherConversationWorkspace';
 createRoot(document.getElementById('root')).render(<Workspace phase="blueprint" notebookId="files" researchDispatch={window.dispatchTest}/>);`,
 resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl','.webp':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const db=open(':memory:'),api=workspace(db,lab());
 try{
 const page=await browser.newPage();page.setDefaultTimeout(4000);
 await page.route('**/*',r=>r.abort());page.on('pageerror',console.error);
 await page.exposeFunction('dispatchTest',api);
 const mount=async()=>{await page.setContent('<div id="root"></div>');await page.addScriptTag({content:js.outputFiles[0].text})};
 await mount();
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 const send=async text=>{await page.getByRole('textbox').fill(text);await click('发送')};
 const see=text=>page.getByText(text,{exact:false}).first().waitFor();
 await send('请直接起草先试方案');await see('起点诊断');await click('暂停');await see('已暂停');
 await send('我只问一下，为什么要诊断？');await see('观察起点');a.ok(api('read').paused);
 await page.screenshot({path:dir+'/paused.png',fullPage:true});
 a.equal(api('read').last,undefined);await click('恢复讨论');
 await send('我明确否决按品牌分节');await see('已排除');
 await send('请直接起草示范方案');await click('确认方案并保存候选');await see('已保存候选');
 const first=api('read').last.hash;
 await send('请直接起草先试方案');await see('原安排');
 await page.screenshot({path:dir+'/desktop.png',fullPage:true});
 await click('确认方案并保存候选');await see('已保存候选');
 a.notEqual(api('read').last.hash,first);
 await page.setViewportSize({width:390,height:844});await page.reload();await mount();await see('已保存候选');await see('起点诊断');await see('已排除');
 a.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
 await page.screenshot({path:dir+'/mobile.png',fullPage:true});
 await send('请直接起草，先别用互评但采用示范');
 await see('仅本次 · 排除互评');await see('仅本次 · 选用示范');
 await page.screenshot({path:dir+'/preview.png',fullPage:true});
 await click('确认方案并保存候选');await see('已保存候选');
 await page.reload();await mount();await see('已保存候选');await see('仅本次 · 排除互评');await see('仅本次 · 选用示范');
 const scoped=api('read').last.candidate;
 a.equal(scoped.plan.method,'demonstration@1');
 await page.screenshot({path:dir+'/reopen.png',fullPage:true});
 console.log(JSON.stringify({method:scoped.plan.method,rules:scoped.methodRules,browser:browser.version(),fixture:true,first,last:api('read').last.hash,paused:true,pausedAnswer:true,reopened:true,vetoVisible:true}));
 }finally{db.close();await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
