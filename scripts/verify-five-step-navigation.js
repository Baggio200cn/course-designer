'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');

async function main() {
  const bundle = await build({
    stdin: {resolveDir:path.join(__dirname,'..'),loader:'jsx',contents:`
      import React,{useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import Shell from './src/renderer/src/v2/flow/CourseFlowShell';
      const lessons=[1,2,3].map(lessonNumber=>({lessonNumber,title:'测试课次 '+lessonNumber,products:{design:'done',ppt:'done'}}));
      const flow={id:19,notebookId:7,status:'acceptance',sampleLesson:1,rev:5,plan:{blueprintApproval:{artifactId:12}}};
      const unchanged=JSON.stringify(flow);
      window.calls=[];
      const ok=data=>({success:true,data});
      const reads={
        listArtifacts:()=>ok([{id:12,type:'schedule_table',confirmed:true,
          content:{schedule:lessons.map(l=>({session:l.lessonNumber,topic:l.title}))}}]),
        saveScheduleV2:p=>{if(!p.lessonEdit?.readOnly)window.calls.push('WRITE schedule');return ok({version:'schedule-v1'});},
        revisionReadV2:()=>ok({artifactId:13,version:'design-v1',fields:[]}),
        getNotebookById:()=>ok({id:7}),
        courseFlowIntakeCheckV2:()=>ok({ok:true,items:[],missing:[]}),
        teacherPrefsListV2:()=>ok({prefs:{items:[]},limits:{maxText:120}}),
        visualSampleReviewV2:()=>ok({}),batchRunStatusV2:()=>ok({rows:[]})
      };
      const api=new Proxy(reads,{get(target,key){
        if(typeof key!=='string')return undefined;
        if(!(key in target))return undefined;
        return async (...args)=>{window.calls.push(key);return target[key](...args);};
      }});
      function App(){
        const [lesson,setLesson]=useState(1);
        const sp={lessons,lesson,tab:'lesson',product:'ppt',unlocked:['ppt'],actions:{},onSelectLesson:setLesson,onSelectProduct:()=>{}};
        const cf={flow,act:async action=>{window.calls.push('WRITE '+action);return ok({});},refresh:async()=>{}};
        window.checkState=()=>JSON.stringify(flow)===unchanged;
        return <Shell api={api} entry={{cf,setAdvanced:()=>{window.calls.push('advanced');}}}
          workbench={{shellProps:sp,stageNodes:<p data-testid="active-lesson">{lesson}</p>}}/>;
      }
      createRoot(document.getElementById('app')).render(<App/>);
    `},bundle:true,write:false,outfile:'app.js',loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl','.svg':'dataurl'},
    define:{'process.env.NODE_ENV':'"production"'}
  });
  const browser=await chromium.launch({headless:true,executablePath:require('../src/server/browser-shim').findChromium()});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.route('http://navigation.test/**',r=>r.fulfill({contentType:'text/html',body:'<main id="app"></main>'}));
    await page.goto('http://navigation.test/');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const names=['备课资料','课程蓝图','教学设计','课次材料制作','整课汇总与交付'];
    const ids=['flow-intake','flow-blueprint','flow-design','flow-sample','flow-accept'];
    const bar=page.locator('.flow-steps');
    await page.getByTestId('flow-accept').waitFor();
    for(const name of names)assert(await bar.getByRole('button',{name,exact:true}).isEnabled(),name+' 可操作');
    async function choose(step){
      const b=bar.getByRole('button',{name:names[step-1],exact:true});
      await b.click();
      await page.getByTestId(ids[step-1]).waitFor();
      assert.equal(await b.getAttribute('aria-current'),'page');
      assert.equal(await bar.locator('[aria-current="page"]').count(),1);
      assert.equal(await page.getByTestId('flow-root').getAttribute('data-status'),'acceptance');
    }
    await choose(4);
    await page.getByLabel('当前课次').selectOption('2');
    await page.waitForFunction(()=>document.querySelector('[data-testid="active-lesson"]')?.textContent==='2');
    await choose(3);
    await page.getByTestId('design-choice-2').waitFor();
    assert.equal(await page.getByRole('button',{name:'查看第 2 节教学设计'}).getAttribute('aria-pressed'),'true');
    await choose(2);
    await page.getByTestId('flow-bp-card-2').waitFor();
    for(const step of [1,5,4]) await choose(step);
    assert.equal(await page.getByLabel('当前课次').inputValue(),'2');
    assert.equal(await page.getByTestId('active-lesson').innerText(),'2');
    assert(await page.evaluate(()=>window.checkState()));
    assert.deepEqual(await page.evaluate(()=>window.calls.filter(a=>a.startsWith('WRITE ')||a==='advanced')),[]);
    assert.deepEqual(errors,[]);
    console.log('PASS: Chromium browsed all five stages from acceptance, rendered each panel, retained lesson 2, no workflow write or generation.');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
