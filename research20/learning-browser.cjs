const {chromium}=require('playwright-core'),{build}=require('esbuild'),a=require('node:assert/strict');
const {fixture,files}=require('./learner-fixtures.cjs');
const fs=require('node:fs'),path=require('node:path');
async function run(){
 const js=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';
 import Attempt from './src/renderer/src/v2/LearnerAttempt';
 createRoot(document.getElementById('root')).render(<Attempt call={window.student}/>);`,
 resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
 const dir=fs.mkdtempSync(path.resolve('../../output/h20-s4/ui-student-'));
 const browser=await chromium.launch({executablePath:process.env.BROWSER_EXE||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const x=fixture(path.join(dir,'learning.db')),s=x.role('student','demo'),errors=[];
 async function open(id,width){
  const page=await browser.newPage({viewport:{width,height:940}});
  page.setDefaultTimeout(4000);
  await page.route('**/*',r=>{errors.push('network');return r.abort()});
  page.on('pageerror',e=>errors.push(e.message));
  await page.exposeFunction('student',(action,body)=>{
   a.ok(['view','submit','hint'].includes(action));return s[action](id,body);
  });
  await page.setContent('<meta charset="utf-8"><div id="root"></div>');
  await page.addScriptTag({content:js.outputFiles[0].text});
  await page.locator('h1').waitFor();
  a.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  return page;
 }
 try{
  const p=x.assign('demo','practice'),page=await open(p,390);
  await page.getByText('请求提示').click();await page.locator('main p').filter({hasText:'先回顾'}).first().waitFor();
  await page.screenshot({path:path.join(dir,'practice.png'),fullPage:true});await page.close();
  const id=x.assign('demo','independent',{files:files(9)}),exam=await open(id,990);
  a.equal(await exam.getByText('请求提示').count(),0);a.ok(!s.hint(id).allowed);
  a.doesNotMatch(await exam.locator('main').innerText(),/先回顾|参考答案/);
  const field=k=>exam.locator('[name="'+k+'"]');
  for(const key of ['keep0','keep1','keep2','name0','name1','date1'])await field(key).check();
  await field('reason0').fill('同名文件分别归档');await field('reason1').fill('分开保存，日期待核实');
  await field('check').fill('已逐份核对编号和原件');
  await exam.screenshot({path:path.join(dir,'independent.png'),fullPage:true});
  await exam.getByText('提交作品').click();await exam.getByText('提交已回读').waitFor();
  a.equal(s.view(id).status,'insufficient');await exam.close();
  x.role('observer').observe(id,'independent');
  const reviewer=x.role('reviewer'),{receipt,result}=reviewer.inspect(id);a.equal(result.status,'review');
  reviewer.review(id,{hash:receipt.hash,pass:true,reason:'合成复核通过'});
  const after=await open(id,390);await after.getByText('独立达标').waitFor();
  await after.screenshot({path:path.join(dir,'after.png'),fullPage:true});
  await after.close();
  s.appeal(id,'请复核归档理由');
  reviewer.review(id,{hash:receipt.hash,pass:true,reason:'合成复核通过'});
  const disputed=await open(id,390);await disputed.getByText('复核中').waitFor();
  await disputed.getByText(/原评价（待复核）/).waitFor();
  await disputed.screenshot({path:path.join(dir,'disputed.png'),fullPage:true});await disputed.close();
  const current=reviewer.inspect(id);
  reviewer.review(id,{hash:receipt.hash,pass:true,reason:'核对后维持原评价',operationId:'judge',
    base:current.review.id,appealId:current.appeal.id});
  const closed=await open(id,390);await closed.getByText('核对后维持原评价').waitFor();
  await closed.screenshot({path:path.join(dir,'resolved.png'),fullPage:true});
  a.deepEqual(errors,[]);
  console.log({dir,practiceHints:s.view(p).hints.length,independentHints:s.view(id).hints.length,receipt,status:s.view(id).status,errors});
 }finally{await browser.close();x.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
