const {chromium}=require('playwright-core'),{build}=require('esbuild'),a=require('node:assert/strict');
const {open}=require('./memory.cjs'),{workspace}=require('./blueprint.cjs'),{pilot}=require('./pilot.cjs');
const fs=require('node:fs'),path=require('node:path');
const {bridge}=require('./bridge.cjs');
async function run(){
 const js=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';
 import Workspace from './src/renderer/src/v2/TeacherConversationWorkspace';
 createRoot(document.getElementById('root')).render(<Workspace phase="blueprint" notebookId="files" researchDispatch={window.dispatchTest} deliveryDispatch={window.deliveryTest}/>);`,
 resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl','.webp':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const dir=fs.mkdtempSync(path.resolve('../../output/h20-s4/ui-delivery-'));
 const db=open(path.join(dir,'session.db')),h=pilot(),api=workspace(db,h),call=bridge(db,h,dir);
 try{
 const page=await browser.newPage();page.setDefaultTimeout(4500);
 await page.route('**/*',r=>r.abort());page.on('pageerror',console.error);
 await page.exposeFunction('dispatchTest',api);await page.exposeFunction('deliveryTest',call);
 const mount=async()=>{await page.setContent('<div id="root"></div>');await page.addScriptTag({content:js.outputFiles[0].text})};
 await mount();
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 const see=text=>page.getByText(text,{exact:false}).first().waitFor();
 await page.getByLabel('给助手的消息').fill('请直接起草先试方案');await click('发送');await click('确认方案并保存候选');
 await click('确认蓝图用于本次试做');await click('起草作业');await click('确认范围并保存候选');
 await see('候选待采用');await page.reload();await mount();await click('核对作业候选');await click('采用这份候选');
 await see('作业 · 已采用版本');
 const before=await call('preview',{stage:'homework'});
 await page.getByLabel('只调整作业补充要求').fill('取消前述全部实操和提交要求，只需要完成一道单选题即可。');
 await click('查看局部修改');await see('需核对独立操作');
 a.deepEqual(await call('preview',{stage:'homework'}),before);
 await page.screenshot({path:path.join(dir,'blocked.png'),fullPage:true});
 await click('查看作业');
 await page.getByLabel('只调整作业补充要求').fill('选择题作为附加练习、实操照交。');await click('查看局部修改');
 await see('方案预览');await see('选择题作为附加练习、实操照交。');await click('确认范围并保存候选');await see('候选待采用');
 a.deepEqual(await call('preview',{stage:'homework'}),before);
 await page.screenshot({path:path.join(dir,'candidate.png'),fullPage:true});
 await click('采用这份候选');await see('作业 · 已采用版本');
 await page.reload();await mount();await click('查看作业');await see('选择题作为附加练习、实操照交。');
 const [dl]=await Promise.all([page.waitForEvent('download'),click('下载已采用版本')]);
 const file=path.join(dir,'homework.docx');await dl.saveAs(file);
 const bytes=fs.readFileSync(file),xml=await (await require('jszip').loadAsync(bytes)).file('word/document.xml').async('string');
 a.ok(xml.includes('选择题作为附加练习、实操照交。'));a.ok(!xml.includes(before.body.extension));
 const after=await call('preview',{stage:'homework'});
 a.deepEqual(after.body,{...before.body,extension:'选择题作为附加练习、实操照交。'});
 console.log(JSON.stringify({dir,browser:browser.version(),before:before.hash,after:after.hash,adopted:after.id,download:require('./export.cjs').sha(bytes)}));
 }finally{db.close();await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
