'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');

// Browser fixture uses the production review hook and dialog. Only the provider-facing API is mocked.
module.exports = async function verifyCourseImageReviewWiring(browser) {
  const fixture = await build({
    stdin: {contents: `
      import React, {useRef, useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import Panel from './src/renderer/src/v2/workbench/ImagePromptReview.jsx';
      import {useCourseImageReview} from './src/renderer/src/v2/workbench/useCourseImageReview';
      import visual from './src/shared/ppt-visual-review';
      import context from './src/shared/batch-lesson-context';
      const blank = {id:'p1',pageNumber:1,title:'资料可信度',visualSourceContent:'核对任务卡的来源与使用条件',
        keyContent:['核对任务卡的来源与使用条件'],pageType:'知识讲解',needImage:true,imagePrompt:'',revision:'saved-deck'};
      const first = {...blank,_lessonNumber:1,title:'原有第一节',imagePath:'/fixture/first.png',imagePrompt:'采访双方汇总范围边界'};
      const second = {...blank,_lessonNumber:2};
      const third = {...blank,_lessonNumber:3,title:'资料归类'};
      const blocked = {...blank,_lessonNumber:4,title:'需要复核的课件'};
      const calls = window.wiringCalls = {plans:[],saves:[],generations:[]};
      const source = {anchors:[{term:'任务卡',sourceId:'M2',sourceName:'本节教材',evidence:'任务卡记载使用条件',
        why:'核对依据',grounding:'direct',lessonNumbers:[2]}]};
      const originalFirst = JSON.stringify(first);
      let pages = [first,second,third,blocked];
      const result = data => ({success:true,data});
      const api = {async pptStoryboardPromptsV2(args) {
        if (args.courseGallery) return result({lessons:pages.map(p=>({lessonNumber:p._lessonNumber,pages:[p],
          planningReadiness:p._lessonNumber===4?{ready:false,message:'本节教学设计自课件生成后已变化',nextStage:'design'}:{ready:true}}))});
        if (args.courseTeachingPlan) {
          calls.plans.push(args);
          if (window.holdPlan) await new Promise(resolve=>{window.releasePlan=resolve;});
          const updated = args.pageKeys.map(key=>{
            const p=pages.find(row=>row._lessonNumber===key.lessonNumber && row.id===key.pageId);
            const next=visual.makeReview({...p,imagePrompt:'桌面展开任务卡，对照标注的条件'}, {world:source,
              lessonNumber:p._lessonNumber,fingerprint:'fixture-source'});
            next.visualReview.teachingUse='通过任务卡上的注明条件，区分可采用的资料。';
            next.revision='planned';
            return next;
          });
          pages=pages.map(p=>updated.find(u=>context.pageKey(p)===context.pageKey(u)) || p);
          return result({pages:updated});
        }
        if (args.courseLessonReviewSave) {
          calls.saves.push(args);
          const updated=args.reviewPages.map(data=>{
            const p=pages.find(row=>row._lessonNumber===args.lessonNumber && row.id===data.pageId);
            if (data.revision!==p.revision) throw Error('stale test save');
            const next={...p,revision:'confirmed',imagePrompt:data.imagePrompt,
              visualReview:{...p.visualReview,teachingUse:data.teachingUse,confirmed:data.confirmed,
                reviewedSnapshot:data.confirmed?visual.snapshot(p):'',lessonDecision:data.lessonDecision,
                omitFromBatch:data.omitFromBatch}};
            next.visualReview.lessonApproval=context.buildBatchLessonPlan([next],pages,args.lessonNumber).rows[0].snapshot;
            return next;
          });
          pages=pages.map(p=>updated.find(u=>context.pageKey(p)===context.pageKey(u)) || p);
          return result({pages:updated});
        }
        throw Error('Unexpected API in review fixture');
      }};
      window.firstIntact=()=>JSON.stringify(pages[0])===originalFirst;
      function Screen() {
        const [ppt,setPpt]=useState({pptPages:pages});
        const ref=useRef(ppt);
        const r=useCourseImageReview({api,notebookId:'fixture-notebook',pptStateRef:ref,setPptState:setPpt,
          generate:async opts=>{calls.generations.push(opts);}});
        return <><button onClick={()=>r.open({skipExisting:true},pages.filter(p=>p._lessonNumber!==3))}>补齐第二与第四节</button>
          <button onClick={()=>r.open({skipExisting:true},pages)}>继续全课规划</button>
          {r.state && <Panel state={r.state} setState={r.setState} onReorder={r.reorder}
            onPause={r.pause} onClose={r.close} onSave={r.save}/>}</>;
      }
      createRoot(document.querySelector('#root')).render(<Screen/>);
    `, resolveDir:path.resolve(__dirname,'..'), loader:'jsx'},
    outfile:'wiring.js', bundle:true, write:false, define:{'process.env.NODE_ENV':'"production"'}
  });
  const page = await browser.newPage({viewport:{width:1380,height:920}});
  try {
    await page.setContent('<div id="root"></div>');
    await page.addStyleTag({content:fixture.outputFiles.find(f=>f.path.endsWith('.css')).text});
    await page.addScriptTag({content:fixture.outputFiles.find(f=>f.path.endsWith('.js')).text});
    const button = name => page.getByRole('button',{name});
    const calls = () => page.evaluate(()=>window.wiringCalls);
    await button('补齐第二与第四节').click();
    await button('确认本节配图方案').waitFor();
    const plan=(await calls()).plans;
    assert.equal(plan.length,1);
    assert.deepEqual(plan[0].pageKeys,[{lessonNumber:2,pageId:'p1'}]);
    assert.deepEqual(plan[0].lessons,[2]);
    await button(/第4节.*上游待复核/).click();
    assert.match(await page.getByTestId('visual-upstream-reason').innerText(),/教学设计自课件生成后已变化.*「教学设计」复核/);
    assert.equal(await button('确认本节配图方案').isEnabled(),false);
    assert.equal(await button('生成本节已核对页').isEnabled(),false);
    assert.equal(await button(/AI 重排本节意象/).isEnabled(),false);
    assert.equal((await calls()).saves.length,0);
    await button(/第1节.*只读对照/).click();
    await page.getByTestId('visual-page-1').getByText(/原有第一节/).first().waitFor();
    assert.equal(await button('编辑 / 处理本页').count(),0);
    await button(/第2节/).click();
    await button('确认本节配图方案').click();
    let audit=await calls();
    assert.equal(audit.saves.length,1);
    assert.equal(audit.saves[0].lessonNumber,2);
    assert.deepEqual(audit.saves[0].reviewPages.map(p=>[p.pageId,p.revision,p.confirmed]),[['p1','planned',true]]);
    assert.equal(audit.generations.length,0);
    await button('生成本节已核对页').click();
    await page.getByRole('group',{name:'确认生成'}).waitFor();
    assert.equal((await calls()).generations.length,0);
    await button('确认计费并生成').click();
    await page.getByRole('dialog').waitFor({state:'detached'});
    audit=await calls();
    assert.equal(audit.generations.length,1);
    assert.deepEqual(audit.generations[0].approvedPages.map(p=>[p._lessonNumber,p.id,p.revision]),[[2,'p1','confirmed']]);
    assert.equal(await page.evaluate(()=>window.firstIntact()),true);

    // Hold the only submitted lesson in flight. Pausing must prevent the next lesson from being submitted.
    await page.evaluate(()=>{window.holdPlan=true;});
    await button('继续全课规划').click();
    await button('完成本节后暂停').click();
    await page.evaluate(()=>window.releasePlan());
    await page.getByText(/已暂停，已准备的课次可以审阅/).waitFor();
    audit=await calls();
    assert.deepEqual(audit.plans.map(p=>p.lessons),[[2],[2]]);
    assert.equal(audit.generations.length,1);
    assert.equal(await page.evaluate(()=>window.firstIntact()),true);
    console.log('PASS: production hook + dialog auto-plan exact missing pages, first lesson read-only, independent upstream blockers, separate scoped save and paid action, graceful pause before next lesson');
  } finally {
    await page.close();
  }
};
