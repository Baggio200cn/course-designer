'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');

// Browser fixture uses the production review hook and dialog. Only the provider-facing API is mocked.
module.exports = async function verifyCourseImageReviewWiring(browser,{guided=false}={}) {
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
      const calls = window.wiringCalls = {plans:[],saves:[],generations:[],machine:[]};
      const source = {anchors:[{term:'任务卡',sourceId:'M2',sourceName:'本节教材',evidence:'任务卡记载使用条件',
        why:'核对依据',grounding:'direct',lessonNumbers:[2]}]};
      const originalFirst = JSON.stringify(first);
      let pages = [first,second,third,blocked];
      if (${guided}) pages.push({...second,id:'p2',pageNumber:2,title:'待补充页面'});
      for(let j=0;j<100;j++) pages.push({...blank,id:'p'+(Math.floor(j/5)+1),_lessonNumber:5+j%5,pageNumber:Math.floor(j/5)+1,title:'很长的连续页面标题'.repeat(12)});
      const result = data => ({success:true,data});
      const api = {async pptStoryboardPromptsV2(args) {
        if(args.courseGalleryAction){
          const p=pages.find(p=>p._lessonNumber===args.lessonNumber && p.id===args.pageId);
          if(p.revision!==args.revision) throw Error('样页版本不匹配');
          window.sampleCalls.push(args);
          if(args.courseGalleryAction==='generate' && window.holdSample)
            await new Promise(resolve=>{window.releaseSample=resolve;});
          if(args.courseGalleryAction==='save'){
            p.visualReview.confirmed=true;p.visualReview.semanticStatus='teacher_reviewed';p.visualReview.reviewedSnapshot=visual.snapshot(p);p.revision='sample-saved';
          }else if(args.courseGalleryAction==='generate'){
            if (args.acceptCharge!==true) throw Error('没有明确计费确认');
            p.imageUrl='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';p.revision='sample-image';
          }return result({page:p});
        }
        if (args.courseGallery) return result({lessons:[...new Set(pages.map(p=>p._lessonNumber))].map(n=>({lessonNumber:n,pages:pages.filter(p=>p._lessonNumber===n),topic:'课次测试'+n,
          planningReadiness:n===4?{ready:false,message:'本节教学设计自课件生成后已变化',nextStage:'design'}:{ready:true}}))});
        if (args.courseTeachingPlan) {
          calls.plans.push(args);
          if (window.holdPlan) await new Promise(resolve=>{window.releasePlan=resolve;});
          const updated = args.pageKeys.map(key=>{
            const p=pages.find(row=>row._lessonNumber===key.lessonNumber && row.id===key.pageId);
            const next=visual.makeReview({...p,imagePrompt:p._lessonNumber===3 && p.id==='p2'?'玻璃柜中摆放分隔收纳的任务卡，旁边依次放置卷宗和说明书，突出证据归档的位置':p._lessonNumber===3?'把本班课程的第三节任务卡放到实训桌上，以不同的区域标注三种资料归类条件':'桌面展开任务卡，对照标注的条件'}, {world:{anchors:source.anchors.map(a=>({...a,lessonNumbers:[p._lessonNumber]}))},
              lessonNumber:p._lessonNumber,fingerprint:'fixture-source'});
            next.visualReview.teachingUse='通过任务卡上的注明条件，区分可采用的资料。';
            next.visualReview.teachingUnderstanding='学生根据任务卡判断资料能否使用。';
            next.visualReview.teachingPlan={sourceFingerprint:'fixture-source',style:{sourceName:'教学设计风格参考',directive:'留白'}};
            if (p._lessonNumber===2) {
              next.imagePrompt='';
              next.visualReview.route='pending';
              next.visualReview.teachingPlan.route='diagram'; // Initial textual recommendation, no runnable diagram.
            }
            next.revision='planned';
            return next;
          });
          pages=pages.map(p=>updated.find(u=>context.pageKey(p)===context.pageKey(u)) || p);
          return result({pages:updated});
        }
        if (args.courseLessonReviewSave) {
          calls.saves.push(args);
          if(window.failNextSave){window.failNextSave=false;throw Error('模拟保存失败，尚未提交生成');}
          const updated=args.reviewPages.map(data=>{
            const p=pages.find(row=>row._lessonNumber===args.lessonNumber && row.id===data.pageId);
            if (data.revision!==p.revision) throw Error('stale test save');
            let next={...p,revision:data.confirmed?'confirmed':p.visualReview?.machineReview?'adopted':'draft',imagePrompt:data.imagePrompt,
              visualReview:{...p.visualReview,teacherEdited:p.visualReview.teacherEdited || data.teachingUse!==p.visualReview.teachingUse || data.teachingUnderstanding!==p.visualReview.teachingUnderstanding || data.imagePrompt!==p.imagePrompt,
                route:data.imagePrompt?'ai':'pending',
                teachingUnderstanding:data.teachingUnderstanding,teachingUse:data.teachingUse,confirmed:data.confirmed,
                reviewedSnapshot:'',lessonDecision:data.lessonDecision,
                omitFromBatch:data.omitFromBatch}};
            next=visual.applyReviewedAiRoute(next,p.visualReview?.machineReview?.suggestion.imagePrompt===data.imagePrompt);
            if(data.confirmed) next.visualReview.reviewedSnapshot=visual.snapshot(next);
            next.visualReview.lessonApproval=context.buildBatchLessonPlan([next],pages,args.lessonNumber).rows[0].snapshot;
            return next;
          });
          pages=pages.map(p=>updated.find(u=>context.pageKey(p)===context.pageKey(u)) || p);
          return result({pages:updated});
        }
        if (args.courseLessonMachineReview) {
          calls.machine.push(args);
          const reviews=args.reviewPages.map(input=>{
            const idx=pages.findIndex(p=>p._lessonNumber===args.lessonNumber && p.id===input.pageId);
            if(input.revision!==pages[idx].revision)throw Error('machine review stale draft');
            const before={teachingUnderstanding:input.teachingUnderstanding,teachingUse:input.teachingUse,imagePrompt:input.imagePrompt};
            const receipt={before,suggestion:{...before,imagePrompt:'在任务卡上对照资料来源与使用条件'},sourceFingerprint:'fixture-source',suggestionRoute:'ai',routeReason:'无结构数据，改用已核实的任务卡',reviewNote:'强化来源对照'};
            const p={...pages[idx],revision:'checked',visualReview:{...pages[idx].visualReview,machineReview:receipt}};
            pages[idx]=p;return {...receipt,page:p,pageId:p.id,revision:p.revision};
          });
          return result({reviews});
        }
        throw Error('Unexpected API in review fixture');
      }};
      window.changeServerSample=change=>{pages=pages.map(p=>p._lessonNumber===3 && p.id==='p1'?{...p,revision:p.revision+'-server',...(change?{imagePrompt:p.imagePrompt+'，示例放在左侧展台。'}:{})}:p);};
      window.enableSamples=()=>{pages.push({...third,id:'p2',pageNumber:2,title:'第三节练习'});window.sampleCalls=[];let approved=false;
        api.saveVisualWorldV2=async({visualReview:input})=>{
          const target=pages.find(p=>p._lessonNumber===3 && p.id==='p1');
          if(input.action==='sample'){if(!target.imageUrl || input.key!=='sample3')throw Error('缺样页');approved=true;}
          else if(input.action!=='read')throw Error('不应重复确认视觉方向');
          return result({applicable:true,confirmedBlueprint:true,direction:'按学段真实情境',levels:['小学','初中','高中'],
            audiences:[{lesson:1,level:'小学'},{lesson:2,level:'初中'},{lesson:3,level:'高中'}],approved:{高中:approved},reviewVersion:'sampleVersion',binding:'b',
            choices:target.imageUrl?[{key:'sample3',lesson:3,level:'高中',pageNumber:1,title:target.title,page:target}]:[]});
        };
      };
      window.firstIntact=()=>JSON.stringify(pages[0])===originalFirst;
      function Screen() {
        const [ppt,setPpt]=useState({pptPages:pages.filter(p=>p._lessonNumber===2)});
        const [job,setJob]=useState(null);
        window.setImageJob=(j,complete=false)=>{if(complete)pages=pages.map(p=>p._lessonNumber===2 && p.id==='p1'?{...p,imageUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='}:p);setJob(j);};
        const ref=useRef(ppt);
        const r=useCourseImageReview({api,notebookId:'fixture-notebook',pptStateRef:ref,setPptState:setPpt,
          generate:async opts=>{calls.generations.push(opts);return {runId:81,total:opts.approvedPages.length};}});
        return <><button onClick={()=>r.open({skipExisting:true},pages.filter(p=>p._lessonNumber!==3))}>补齐第二与第四节</button>
          <button onClick={()=>r.open({skipExisting:true,lessonNumber:2},pages.filter(p=>p._lessonNumber===2))}>单节第二节</button>
          <button onClick={()=>r.open({skipExisting:true,lessonNumber:3},pages.filter(p=>p._lessonNumber===3))}>单节第三节</button>
          <button onClick={()=>r.open({skipExisting:true})}>继续全课规划</button>
          {r.state && <Panel state={r.state} setState={r.setState} onReorder={r.reorder} api={api} notebookId="fixture-notebook" latestRun={job} template={{courseTheme:{background:"white",marginPercent:3}}} toLocalImgSrc={x=>x}
            onResume={async id=>{calls.resume=id;return {runId:82,total:1};}}
            onPause={r.pause} onClose={r.close} onSave={r.save} onMachineReview={r.machineReview}/>}</>;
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
    if(guided) {
      await button('单节第二节').click();
      await page.getByTestId('visual-page-1').waitFor();
      assert.equal(await page.getByLabel('P1教学理解').isVisible(),false);
      await button('核对待处理页（2）').click();
      await button('AI 复核本页修改').click();
      await page.getByText('强化来源对照').first().waitFor();
      assert.equal((await calls()).machine[0].repairExceptions,true);
      assert.equal((await calls()).generations.length,0,'AI repair never authorizes generation');
      assert.equal((await calls()).saves.at(-1).reviewPages[0].confirmed,false);
      await page.screenshot({path:path.resolve('reports/visual-guided-page.png')});
      await page.evaluate(()=>{window.failNextSave=true;});
      await button('接受并下一页').click();
      await page.getByRole('alert').waitFor();
      assert.equal(await page.getByTestId('visual-page-1').isVisible(),true,'failed save must stay on current page');
      await button('接受并下一页').click();
      await page.getByTestId('visual-page-2').waitFor();
      assert.equal((await calls()).saves.at(-1).reviewPages.find(p=>p.pageId==='p1').lessonDecision.action,'accept');
      await button('本页不生成，下一页').click();
      await page.getByRole('heading',{name:'本节配图汇总'}).waitFor();
      assert.equal((await calls()).generations.length,0);
      const generate=button('确认本节并生成 1 张 AI 配图');
      assert.equal(await generate.isEnabled(),true);
      await page.screenshot({path:path.resolve('reports/visual-guided-summary.png')});
      await page.evaluate(()=>{window.failNextSave=true;});
      await generate.click();
      await page.getByRole('alert').waitFor();
      assert.equal((await calls()).generations.length,0,'failed confirmation cannot submit paid call');
      await button('保留当前方案，继续核对').click();
      await generate.click();
      await page.getByText(/已排队.*任务 #81/).waitFor();
      const bounds=await page.getByRole('dialog').boundingBox();
      assert.equal(bounds.width,1380);assert.equal(bounds.height,920);
      await page.evaluate(()=>window.setImageJob({runId:81,scope:{lessonNumber:2},status:'running',total:1,progress:{doneCount:0,active:1}}));
      await page.getByText(/正在处理 1 页/).waitFor();
      await page.evaluate(()=>window.setImageJob({runId:81,scope:{lessonNumber:2},status:'failed',total:1,remaining:1,error:'测试网络中断',progress:{doneCount:0,failCount:1}}));
      await button('重试未完成页（1）').click();
      assert.equal((await calls()).resume,undefined);
      await button('确认继续未完成页').click();
      assert.equal((await calls()).resume,81);
      await page.evaluate(()=>window.setImageJob({runId:82,scope:{lessonNumber:2},status:'done',total:1,remaining:0,progress:{doneCount:1}},true));
      await page.getByRole('img',{name:'P1 资料可信度'}).waitFor();
      assert.equal(await page.getByRole('dialog').isVisible(),true);
      const result=(await calls()).generations;
      assert.equal(result.length,1);
      assert.deepEqual(result[0].approvedPages.map(p=>[p.id,p.revision]),[['p1','confirmed']],'dispatch only server-confirmed revision, exclude omitted page');
      assert.equal(await page.evaluate(()=>window.firstIntact()),true);
      console.log('PASS: guided repair, explicit acceptance, failed-save stays, skip advances, summary confirmation saves before paid dispatch');
      return;
    }
    // Exercise retained advanced controls as a backwards-compatibility regression.
    await page.evaluate(()=>new MutationObserver(()=>document.querySelectorAll('details').forEach(d=>{
      if(/^(更多调整|分步保存与生成|查看修订前后对照)$/.test(d.querySelector('summary')?.textContent))d.open=true;
    })).observe(document.body,{childList:true,subtree:true}));
    await button('补齐第二与第四节').click();
    await button(/第2节/).waitFor();
    assert.equal((await calls()).plans.length,0);
    await button(/第2节/).click();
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
    await button('基于当前资料起草（待复核）').click();
    await page.waitForFunction(()=>window.wiringCalls.plans.length===2);
    assert.equal((await calls()).plans.at(-1).draftOnly,true);
    await page.getByLabel('P1教学理解').fill('这是上游待复核的草稿');
    await button('只保存本节修改').click();
    assert.equal((await calls()).saves.at(-1).reviewPages[0].confirmed,false);
    await button(/第1节.*只读对照/).click();
    await page.getByTestId('visual-page-1').getByText(/原有第一节/).first().waitFor();
    assert.equal(await button('编辑 / 处理本页').count(),0);
    await button(/第2节/).click();
    await page.getByLabel('P1教学用途').fill('学生根据任务卡上的来源判断资料是否适用。');
    assert.equal(await button('确认本节配图方案').isEnabled(),false);
    await button(/① 同意修改/).click();
    await page.getByText('强化来源对照').waitFor();
    let machine=(await calls()).machine;
    assert.equal(machine.length,1);
    assert.deepEqual(machine[0].reviewPages.map(p=>[p.pageId,p.revision]),[['p1','draft']]);
    assert.equal(await page.getByLabel('P1画面描述').inputValue(),'在任务卡上对照资料来源与使用条件');
    await button('关闭').click();
    await button('补齐第二与第四节').click();
    await button(/第2节/).click();
    await page.getByText('强化来源对照').waitFor();
    assert.equal(await page.getByLabel('P1画面描述').inputValue(),'在任务卡上对照资料来源与使用条件');
    assert.equal((await calls()).machine.length,1);
    await button('确认本节配图方案').click();
    let audit=await calls();
    assert.equal(audit.saves.length,4);
    assert.equal(audit.saves.at(-1).lessonNumber,2);
    assert.deepEqual(audit.saves.at(-1).reviewPages.map(p=>[p.pageId,p.revision,p.confirmed]),[['p1','adopted',true]]);
    assert.equal(audit.generations.length,0);
    await button('生成本节已核对页').click();
    await page.getByRole('group',{name:'确认生成'}).waitFor();
    assert.equal((await calls()).generations.length,0);
    await button('确认计费并生成').click();
    await page.getByRole('dialog').waitFor({state:'detached'});
    audit=await calls();
    assert.equal(audit.generations.length,1);
    assert.equal(audit.generations[0].lessonNumber,2,'全课弹窗只选第二节，生成范围应是第二节');
    assert.deepEqual(audit.generations[0].approvedPages.map(p=>[p._lessonNumber,p.id,p.revision]),[[2,'p1','confirmed']]);
    assert.equal(await page.evaluate(()=>window.firstIntact()),true);
    await button('补齐第二与第四节').click();
    await button(/第2节/).click();
    await page.getByText('强化来源对照').waitFor();
    assert.equal(await page.getByLabel('P1画面描述').inputValue(),'在任务卡上对照资料来源与使用条件');
    assert.equal((await calls()).machine.length,1);
    await button('关闭').click();

    // Hold the only submitted lesson in flight. Pausing must prevent the next lesson from being submitted.
    await page.evaluate(()=>{window.holdPlan=true;});
    await button('继续全课规划').click();
    await button(/准备所有就绪课次草稿/).click();
    await button('完成本节后暂停').click();
    await page.evaluate(()=>window.releasePlan());
    await page.getByText(/已暂停，已准备的课次可以审阅/).waitFor();
    audit=await calls();
    assert.deepEqual(audit.plans.map(p=>p.lessons),[[2],[4],[3]]);
    assert.equal(audit.generations.length,1);
    assert.equal(await page.evaluate(()=>window.firstIntact()),true);
    await page.evaluate(()=>{window.holdPlan=false;});
    await button(/第8节/).click();
    await page.getByRole('navigation',{name:'选择审阅页面'}).getByRole('button',{name:/^P20 /}).click();
    assert.equal(await page.getByTestId('visual-page-20').isVisible(),true);
    for (const width of [1200,780,390]) {
      await page.setViewportSize({width,height:800});
      const sizes=await page.evaluate(()=>['.ipr-dialog','.ipr-pages','.ipr-page-nav'].map(s=>{const e=document.querySelector(s);return [e.clientWidth,e.scrollWidth];}));
      assert.ok(sizes.every(([client,scroll])=>scroll<=client+1),JSON.stringify({width,sizes}));
    }
    await button('关闭').click();
    await button('单节第三节').click();
    await page.getByRole('heading',{name:'第3节配图审阅'}).waitFor();
    assert.equal(await page.getByRole('navigation',{name:'选择审阅课次'}).count(),0);
    assert.equal(await page.getByLabel('P1教学理解').isVisible(),false);
    await page.getByRole('heading',{name:'本节配图汇总'}).waitFor({timeout:5000});
    assert.equal(await button('确认本节并生成 1 张 AI 配图').isEnabled(),true);
    assert.equal((await calls()).generations.length,1,'opening a ready summary never submits a new generation');
    await button('关闭').click();
    await page.route('**/api/jobs?*',async route=>{
      const q=new URL(route.request().url()).searchParams;
      const jobs=q.get('lessonNumber')==='3' && q.get('samplePageId')==='p1' ? [{id:1920,status:'done',result:{success:false},failure:{code:'ENDPOINT_UNAVAILABLE',message:'图片模型端点已关闭或暂不可用',httpStatus:400,requestId:'req-safe-1920'}}] : [];
      await route.fulfill({json:{jobs}});
    });
    await page.evaluate(()=>{window.__YUKE_WEB__={base:'https://example.test'};window.enableSamples();});
    await button('单节第三节').click();
    await page.getByRole('heading',{name:'高中 · 样页待确认'}).waitFor();
    await page.getByRole('alert').filter({hasText:/1920.*生成失败.*端点已关闭.*HTTP 400.*req-safe-1920/}).waitFor();
    const run=button('确认本节并生成 2 张 AI 配图');
    await button('确认本页方案，生成一张计费样页').waitFor({timeout:2000}).catch(async e=>{throw Error(await page.locator('.ipr-dialog').innerText());});
    assert.equal(await run.isEnabled(),false,'缺样页禁止开始整节');
    await page.evaluate(()=>window.changeServerSample(true));
    await button('确认本页方案，生成一张计费样页').click();
    await page.getByRole('alert').filter({hasText:/本页已刷新.*画面提示词/}).waitFor();
    assert.equal(await page.evaluate(()=>window.sampleCalls.length),0,'服务端更换画面只能刷新，不可下单');
    await page.evaluate(()=>{window.changeServerSample(false);window.holdSample=true;});
    await button('确认本页方案，生成一张计费样页').click();
    await page.getByRole('status').filter({hasText:/等待成图.*已用 [1-9]/}).waitFor();
    assert.equal((await page.evaluate(()=>window.sampleCalls)).filter(c=>c.courseGalleryAction==='generate').length,1);
    await page.evaluate(()=>window.releaseSample());
    const adopt=button('采用此页作为高中样页');
    await adopt.waitFor();await page.waitForFunction(()=>document.querySelector('[data-testid="reference-slide"] img')?.naturalWidth>0);
    assert.deepEqual((await page.evaluate(()=>window.sampleCalls)).map(c=>[c.courseGalleryAction,c.lessonNumber,c.pageId]),[['save',3,'p1'],['generate',3,'p1']]);
    assert.equal(await button('确认本节并生成 1 张 AI 配图').isEnabled(),false,'生成样页后仍需教师采用');
    await adopt.click();await page.getByRole('heading',{name:'高中 · 已有确认样页'}).waitFor();
    await button('确认本节并生成 1 张 AI 配图').click();
    const last=(await calls()).generations.at(-1);
    assert.equal(last.lessonNumber,3);assert.deepEqual(last.approvedPages.map(p=>p.id),['p2'],'样页不重复下单');
    console.log('PASS: 在本节生成一张样页，实际预览后教师采用，仅提交其余本节页');
    console.log('PASS: production hook + dialog auto-plan exact missing pages, first lesson read-only, independent upstream blockers, separate scoped save and paid action, graceful pause before next lesson');
  } finally {
    await page.close();
  }
};
