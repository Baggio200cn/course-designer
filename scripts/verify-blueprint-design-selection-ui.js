'use strict';
// Browser contract regression. The controlled flow fixture makes only lesson 2 fail until its source is reviewed.
// Server/model acceptance separately exercises the real queue and database.
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');

async function main() {
  const bundle=await build({stdin:{resolveDir:path.resolve(__dirname,'..'),loader:'jsx',contents:`
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import View from './src/renderer/src/v2/flow/BlueprintView.jsx';
    const rows=[1,2,3].map(session=>({session,week:session,hours:1,content:"课堂测试 "+session,homework:1}));
    const schedule={id:42,type:'schedule_table',stage:'schedule',status:'confirmed',confirmed:true,content:{schedule:rows,teachingPlan:{}}};
    const designs=new Map(), calls=[], reviews=[];
    window.receipt={calls,reviews};
    let reviewed=false;
    const option={materialId:'m2',materialName:'开放安排',locator:'段落2',chunkHash:'current-test-hash',excerpt:'新的适用日期为十一月三日。'};
    const api={
      listArtifacts:async()=>({success:true,data:[schedule,...designs.values()]}),
      courseFlowIntakeCheckV2:async()=>({success:true,data:{items:[]}}),
      saveScheduleV2:async({sourceReview})=>{
        const {action,session,decisions}=sourceReview;reviews.push(sourceReview);
        if (session!==2) throw Error('资料核对被发送到错误课次');
        if(action==='preview')return {success:true,data:{sourceFingerprint:'new',version:'v1',points:[{id:'p2',title:'适用日期',objective:'判定开放时间',status:'changed',previous:{excerpt:'十一月一日',locator:'段落1'},options:[option]}]}};
        if(action==='apply' && decisions[0]?.source?.chunkHash===option.chunkHash){reviewed=true;return {success:true,data:{}}}
        return {success:false,error:'需要选择当前原文'};
      }
    };
    function TestCourse(){
      const [flow,setFlow]=useState({id:'test-flow',notebookId:7,rev:1,sampleLesson:2,plan:{firstLessonOnly:!!window.testFirstLesson},requiredAction:{items:[]}});
      const act=async(action,args)=>{
        calls.push({action,args});
        for(const lesson of args.lessonNumbers||[]){
          if((lesson===2&&!reviewed)||designs.has(lesson))continue;
          designs.set(lesson,{id:100+lesson,type:'design_doc',stage:'design',status:'confirmed',confirmed:true,metadata:{lessonNumber:lesson},content:{lessonMeta:{lessonNumber:lesson}}});
        }
        const issues=args.lessonNumbers?.includes(2)&&!reviewed?[{lessonNumber:2,status:'failed',stage:'design',reason:'资料变更需核对'}]:[];
        setFlow(f=>({...f,rev:f.rev+1,requiredAction:{items:issues}}));return {success:true};
      };
      return <View api={api} flow={flow} act={act} busy={false}/>;
    }
    createRoot(document.getElementById('root')).render(<TestCourse/>);
  `},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const card=n=>page.getByTestId('flow-bp-card-'+n);
    const box=n=>page.getByRole('checkbox',{name:'选择第 '+n+' 节',exact:true});
    const submit=n=>page.getByRole('button',{name:'生成所选 '+n+' 节的教学设计',exact:true});
    const makeMaterials=(scope,n)=>scope.getByRole('button',{name:'制作第 '+n+' 节的配套材料',exact:true});
    await card(3).waitFor();
    assert(await box(1).isChecked());
    assert.equal(await page.getByTestId('flow-bp-sample').count(),0);
    assert.equal(await page.getByRole('button',{name:/制作第 \d+ 节的配套材料/}).count(),0);
    await submit(1).click();
    await card(1).getByText('设计已确认',{exact:true}).waitFor();
    await box(1).uncheck();assert(await submit(0).isDisabled());
    await box(2).check();await box(3).check();await submit(2).click();
    await card(3).getByText('设计已确认',{exact:true}).waitFor();
    await makeMaterials(page,3).waitFor();assert.equal(await makeMaterials(page,2).count(),0);
    await page.getByRole('checkbox',{name:'全选',exact:true}).check();await submit(3).click();
    const lesson=page.locator('.flow-lesson-choice').filter({has:card(2)});
    await lesson.getByRole('button',{name:'核对变更',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'第 2 节 · 核对资料变更'});
    const apply=modal.getByRole('button',{name:'确认本节依据',exact:true});
    assert(await apply.isDisabled());
    await modal.getByRole('radio').check();await apply.click();
    await lesson.getByRole('button',{name:'重新生成本节',exact:true}).click();
    for (const n of [1,2,3]) await card(n).getByText('设计已确认',{exact:true}).waitFor();
    const receipt=await page.evaluate(()=>window.receipt);
    assert.deepEqual(receipt.calls.map(c=>c.args.lessonNumbers),[[1],[2,3],[1,2,3],[2]]);
    assert(receipt.calls.every(c=>c.action==='reviseBlueprint' && c.args.generateMissing===true));
    assert.deepEqual(receipt.reviews.map(r=>[r.action,r.session]),[['preview',2],['apply',2]]);
    await makeMaterials(lesson,2).click();
    assert.deepEqual(await page.evaluate(()=>window.receipt.calls.at(-1)),{action:'confirmBlueprint',args:{sampleLesson:2}});
    const first=await browser.newPage();
    await first.setContent('<div id="root"></div>');await first.evaluate(()=>{window.testFirstLesson=true;});
    await first.addScriptTag({content:bundle.outputFiles[0].text});
    await first.getByRole('button',{name:'开始制作第一节',exact:true}).click();
    assert.deepEqual(await first.evaluate(()=>window.receipt.calls.at(-1)),{action:'confirmBlueprint',args:{sampleLesson:1}});
    console.log('PASS: Chromium selected, reviewed and retried designs; only confirmed lessons offer production, lesson 2 dispatches 2, first-lesson mode dispatches 1.');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
