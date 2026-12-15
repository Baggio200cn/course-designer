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
      revisionSuggestV2:async p=>{
        if(p.mode!=='question') throw Error('提问被误送到改稿流程');
        if(p.instruction==='故障测试')return {success:false,error:'审核服务暂不可用'};
        return {success:true,data:{reply:'实操共25分钟，占55.56%',coverage:{fields:28,segments:2,preparation:'已确认',blueprint:'ready'}}};
      },
      revisionReadV2:async({lessonNumber})=>({success:true,data:{artifactId:100+lessonNumber,version:'v1',fields:[],findings:[]}}),
      confirmDesignV2:async({artifactId})=>{
        const d=designs.get(artifactId-100);
        if(!d)throw Error('课次设计不存在');
        designs.set(artifactId-100,{...d,status:'confirmed',confirmed:true});
        return {success:true};
      },
      listArtifacts:async()=>({success:true,data:[schedule,...designs.values()]}),
      understandTeacherRequestV2:async p=>({success:true,data:{kind:'answer',reply:'本节练习25分钟'}}),
      courseFlowIntakeCheckV2:async()=>({success:true,data:{items:[{key:'pptRefs',blocking:false,ok:false,label:'缺课件参考'}]}}),
      saveScheduleV2:async({sourceReview,lessonEdit})=>{
        if(lessonEdit?.readOnly)return {success:true,data:{version:'fixture-v1'}};
        const {action,session,decisions}=sourceReview;reviews.push(sourceReview);
        if (session!==2) throw Error('资料核对被发送到错误课次');
        if(action==='preview')return {success:true,data:{sourceFingerprint:'new',version:'v1',points:[{id:'p2',title:'适用日期',objective:'判定开放时间',status:'changed',previous:{excerpt:'十一月一日',locator:'段落1'},options:[option]}]}};
        if(action==='apply' && decisions[0]?.source?.chunkHash===option.chunkHash){reviewed=true;return {success:true,data:{}}}
        return {success:false,error:'需要选择当前原文'};
      }
    };
    function TestCourse(){
      const [screen,setScreen]=useState(null);
      const [flow,setFlow]=useState({id:'test-flow',notebookId:7,rev:1,sampleLesson:2,plan:{firstLessonOnly:!!window.testFirstLesson},requiredAction:{items:[]}});
      const act=async(action,args)=>{
        calls.push({action,args});
        if(action==='approveCourseBlueprint'||action==='reopenCourseBlueprint'){
          setScreen(null);
          const approval=action==='approveCourseBlueprint'?{artifactId:args.artifactId,version:args.version}:null;
          setFlow(f=>({...f,rev:f.rev+1,plan:{...f.plan,blueprintApproval:approval}}));
          return {success:true};
        }
        for(const lesson of args.lessonNumbers||[]){
          if((lesson===2&&!reviewed)||designs.has(lesson))continue;
          designs.set(lesson,{id:100+lesson,type:'design_doc',stage:'design',status:'draft',confirmed:false,metadata:{lessonNumber:lesson},content:{lessonMeta:{lessonNumber:lesson},inClass:{phases:[{phase:"纠错",duration:"7分钟",studentActions:"圈出两个分母"}]}}});
        }
        const issues=args.lessonNumbers?.includes(2)&&!reviewed?[{lessonNumber:2,status:'failed',stage:'design',reason:'资料变更需核对'}]:[];
        setFlow(f=>({...f,rev:f.rev+1,requiredAction:{items:issues}}));return {success:true};
      };
      return <><button onClick={()=>setScreen('blueprint')}>课程蓝图</button><View api={api} flow={flow} screen={screen} navigate={()=>setScreen('blueprint')} act={act} busy={false}/></>;
    }
    createRoot(document.getElementById('root')).render(<TestCourse/>);
  `},bundle:true,write:false,loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const card=n=>page.getByTestId('flow-bp-card-'+n);
    const box=n=>page.getByRole('checkbox',{name:'选择第 '+n+' 节',exact:true});
    const submit=n=>page.getByRole('button',{name:'生成所选 '+n+' 节的教学设计',exact:true});
    const makeMaterials=(scope,n)=>scope.getByRole('button',{name:'进入第 '+n+' 节配套材料',exact:true});
    const approve=scope=>scope.getByRole('button',{name:'确认整门课蓝图，进入教学设计',exact:true});
    await card(3).waitFor();
    assert.equal(await box(1).count(),0);
    assert.equal(await page.getByRole('button',{name:/生成所选/}).count(),0);
    await approve(page).click();
    await page.getByTestId('flow-design').waitFor();
    assert.deepEqual(await page.evaluate(()=>window.receipt.calls[0]),{action:'approveCourseBlueprint',args:{artifactId:42,version:'fixture-v1'}});
    assert(await box(1).isChecked());
    assert.equal(await page.getByTestId('flow-bp-sample').count(),0);
    assert.equal(await page.getByRole('button',{name:/进入第 \d+ 节配套材料/}).count(),0);
    assert.equal(await page.getByText(/缺课件参考|尚无可审阅的正文/).count(),0);
    const ask=page.getByLabel('与教学设计助手讨论');
    await ask.fill('练习多少分钟？');
    await page.getByRole('button',{name:'发送',exact:true}).click();
    await page.getByText('本节练习25分钟').waitFor();
    assert.equal(await ask.inputValue(),'');
    assert.equal(await page.evaluate(()=>window.receipt.calls.length),1);
    await submit(1).click();
    await card(1).getByText('设计待确认',{exact:true}).waitFor();
    await page.locator('.revision-columns aside textarea').waitFor();
    const question=page.locator('.revision-columns aside textarea').first();
    const review=page.getByRole('button',{name:'先问助手',exact:true});
    await question.fill('逐项检查，本轮只进行审核，不修改正文');
    assert(await page.getByRole('button',{name:'起草整节修订'}).isDisabled());
    await review.click();
    await page.getByText('实操共25分钟，占55.56%').waitFor({timeout:4000});
    assert.equal(await question.inputValue(),'');
    assert(await page.getByText(/已读取 28 项正文/).isVisible());
    assert(await card(1).getByText(/圈出两个分母/).isVisible());
    await question.fill('故障测试');
    await review.click();
    await page.getByText('审核服务暂不可用').waitFor({timeout:4000});
    assert.equal(await question.inputValue(),'故障测试');
    await question.fill('');
    assert(await page.locator('.revision-columns').getByTestId('flow-bp-card-1').isVisible());
    assert.equal(await makeMaterials(page,1).count(),0);
    await card(1).getByRole('button',{name:'确认本节教学设计'}).click();
    await makeMaterials(page,1).waitFor();
    await box(1).uncheck();assert(await submit(0).isDisabled());
    await box(2).check();await box(3).check();await submit(2).click();
    await page.getByTestId('design-choice-3').getByRole('button',{name:'查看第 3 节教学设计'}).click();
    await card(3).getByRole('button',{name:'确认本节教学设计'}).click();
    await makeMaterials(page,3).waitFor();assert.equal(await makeMaterials(page,2).count(),0);
    await page.getByRole('checkbox',{name:'全选',exact:true}).check();await submit(3).click();
    const lesson=page.getByTestId('design-choice-2');
    await page.getByRole('button',{name:'课程蓝图',exact:true}).click();
    await page.getByRole('button',{name:'重新编辑课程蓝图',exact:true}).click();
    await card(2).getByRole('button',{name:'核对变更',exact:true}).click();
    const modal=page.getByRole('dialog',{name:'第 2 节 · 核对资料变更'});
    const apply=modal.getByRole('button',{name:'确认本节依据',exact:true});
    assert(await apply.isDisabled());
    await modal.getByRole('radio').check();await apply.click();
    await approve(page).click();
    await lesson.getByRole('button',{name:'重新生成本节',exact:true}).click();
    await lesson.getByRole('button',{name:'查看第 2 节教学设计'}).click();
    await card(2).getByRole('button',{name:'确认本节教学设计'}).click();
    for (const n of [1,2,3]) await page.getByTestId('design-choice-'+n).getByText('设计已确认',{exact:true}).waitFor();
    const receipt=await page.evaluate(()=>window.receipt);
    assert.deepEqual(receipt.calls.filter(c=>c.action==='reviseBlueprint').map(c=>c.args.lessonNumbers),[[1],[2,3],[1,2,3],[2]]);
    assert(receipt.calls.filter(c=>c.action==='reviseBlueprint').every(c=>c.args.generateMissing===true));
    assert.deepEqual(receipt.reviews.map(r=>[r.action,r.session]),[['preview',2],['apply',2]]);
    await makeMaterials(page,2).click();
    assert.deepEqual(await page.evaluate(()=>window.receipt.calls.at(-1)),{action:'openMaterialsWorkspace',args:{sampleLesson:2}});
    const first=await browser.newPage();
    await first.setContent('<div id="root"></div>');await first.evaluate(()=>{window.testFirstLesson=true;});
    await first.addScriptTag({content:bundle.outputFiles[0].text});
    await approve(first).click();
    await first.getByTestId('flow-design').waitFor();
    assert.equal(await first.getByRole('checkbox',{name:'选择第 2 节',exact:true}).count(),0);
    await first.getByRole('button',{name:'生成所选 1 节的教学设计',exact:true}).click();
    await first.getByRole('button',{name:'确认本节教学设计'}).click();
    await makeMaterials(first,1).click();
    assert.deepEqual(await first.evaluate(()=>window.receipt.calls.at(-1)),{action:'openMaterialsWorkspace',args:{sampleLesson:1}});
    console.log('PASS: Chromium selected, reviewed and retried designs; only confirmed lessons offer production, lesson 2 dispatches 2, first-lesson mode dispatches 1.');
  } finally {await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
