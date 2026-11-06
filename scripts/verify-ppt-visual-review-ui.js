'use strict';
const assert=require('node:assert/strict');
const path=require('path');
const fs=require('fs');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');

(async()=>{
  const bundle=await build({stdin:{contents:`
    import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import Panel from './src/renderer/src/v2/workbench/ImagePromptReview.jsx';
    import review from './src/shared/ppt-visual-review';
    import batchContext from './src/shared/batch-lesson-context';
    const base={id:'p1',pageNumber:1,_lessonNumber:2,title:'资料可信度',visualSourceContent:'核对任务卡的来源与使用条件',keyContent:['核对任务卡的来源与使用条件'],pageType:'知识讲解',needImage:true,imagePrompt:'桌面展开任务卡，对照标注的条件'};
    const world={anchors:[{term:'任务卡',sourceId:'M2',sourceName:'本节原始教材',evidence:'任务卡记载使用条件',why:'核对依据',grounding:'direct',lessonNumbers:[2]}]};
    const first=review.makeReview(base,{world,lessonNumber:2,fingerprint:'test-world'});
    first.visualReview.teachingUse='通过任务卡上的注明条件，区分可采用的资料。';
    const diagram=review.makeReview({...base,id:'p2',pageNumber:2,title:'任务流程',pageType:'路线图',layoutType:'diagram-center',diagram:{diagramType:'flowchart',steps:[{title:'提取'},{title:'核对'}]}},{world,lessonNumber:2,fingerprint:'test-world'});
    const pending=review.makeReview({...base,id:'p3',pageNumber:3,title:'未规划页'},{world,lessonNumber:2,fingerprint:'test-world',reordering:true,board:null});
    const prior={...base,id:'p1',_lessonNumber:1,title:'第一节已经完成',imagePrompt:'采访双方在课堂汇总范围边界',imagePath:'/fixture/1.png'};
    const next=review.makeReview({...base,id:'p1',_lessonNumber:3,title:'原型设计',imagePrompt:'把输入卡连接到工具工作区'},{lessonNumber:3,fingerprint:'test-world',world:{anchors:[{term:'输入卡',sourceId:'M3',sourceName:'第三节原始材料',evidence:'输入卡内容提交工具处理',grounding:'direct',lessonNumbers:[3]}]}});
    next.visualReview.teachingUse='用输入卡说明资料怎样进入工具工作区';
    window.saves=[]; window.charges=[];window.reorders=[];
    function App(){const [state,setState]=useState({items:[first,diagram,pending,next],referencePages:[prior,first,diagram,pending,next]});
      window.readState=()=>state; window.updateState=setState;
      async function onSave(start,opts){
        if(start){window.charges.push(opts.lessonNumbers);return true;}
        window.saves.push(opts);
        setState(prev=>{
          const items=opts.items || prev.items;
          const updated=items.map(p=>{
            if(!opts.lessonNumbers.includes(p._lessonNumber) || !review.isReviewed(p))return p;
            const plan=batchContext.buildBatchLessonPlan(items,prev.referencePages,p._lessonNumber);
            const row=plan.rows.find(x=>x.id===p.id);
            return {...p,visualReview:{...p.visualReview,lessonApproval:row.snapshot}};
          });
          return {...prev,items:updated,referencePages:[prior,...updated]};
        });
        return true;
      }
      async function machine({items}) {
        const reviews=items.map(p=>{
          const before={teachingUnderstanding:p.visualReview.teachingUnderstanding||'',teachingUse:p.visualReview.teachingUse,imagePrompt:p.imagePrompt};
          return {pageId:p.id,sourceFingerprint:'',before,suggestion:{...before},reviewNote:'教学用途已对照'};
        });
        setState(s=>({...s,items:s.items.map(p=>{const m=reviews.find(r=>r.pageId===p.id && items.some(x=>x._lessonNumber===p._lessonNumber && x.id===p.id));return m?{...p,visualReview:{...p.visualReview,machineReview:m}}:p;})}));
        return reviews;
      }
      return <Panel state={state} setState={setState} onMachineReview={machine} onReorder={opts=>window.reorders.push(opts)} onPause={()=>setState(s=>({...s,_pauseRequested:true}))} onClose={()=>{window.closedPreview=true;}} onSave={onSave}/>;}
    createRoot(document.getElementById('root')).render(<App/>);
  `,resolveDir:path.resolve(__dirname,'..'),loader:'jsx'},outfile:'ui.js',bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage({viewport:{width:1380,height:920}});
    await page.setContent('<style>.v2-modal-mask{position:fixed;inset:0;z-index:100000}button,textarea{font-size:16px}</style><div id="root"></div>');
    await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text});
    await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text});
    await page.getByRole('dialog').waitFor();
    // Keep coverage of the legacy advanced operations after collapsing them in the normal UI.
    await page.evaluate(()=>{
      const open=()=>document.querySelectorAll('details').forEach(d=>{if(/^(更多调整|分步保存与生成|查看修订前后对照)$/.test(d.querySelector('summary')?.textContent))d.open=true;});
      open();new MutationObserver(open).observe(document.body,{childList:true,subtree:true});
    });
    const button=name=>page.getByRole('button',{name});
    const card=n=>page.getByTestId('visual-page-'+n);
    const go=n=>page.getByRole('navigation',{name:'选择审阅页面'}).getByRole('button',{name:new RegExp('^P'+n+' ')}).click();
    const filter=page.getByLabel('筛选');
    assert.match(await page.getByTestId('visual-counts').textContent(),/AI 配图 1 页 · 代码图 1 页 · 待修订 1 页/);
    const gen=button('生成本节已核对页');
    assert.equal(await gen.isEnabled(),false);
    await button(/第1节.*只读对照/).click();assert.match(await card(1).textContent(),/第一节已经完成/);
    assert.equal(await button('编辑 / 处理本页').count(),0);
    await button(/第2节/).click();
    await button(/只重排待修订/).click();
    assert.deepEqual(await page.evaluate(()=>window.reorders.at(-1)),{lessonNumber:2,pendingOnly:true});
    await button('整理本节用途草稿').click();
    const items=()=>page.evaluate(()=>window.readState().items);
    assert.equal((await items())[0].visualReview.teachingUse,'通过任务卡上的注明条件，区分可采用的资料。');
    assert.match((await items())[1].visualReview.teachingUse,/待老师核对/);
    assert.equal((await items())[2].imagePrompt,'');
    assert.equal((await items())[0].visualReview.confirmed,false);
    await filter.selectOption('exceptions');await go(3);await card(3).waitFor();
    for(const n of [2,3]) {
      await filter.selectOption('all');
      await go(n);
      await card(n).getByRole('button',{name:'编辑 / 处理本页'}).click();
      await page.getByLabel('P'+n+'处理说明').fill('本批先保留原文，待老师补齐本页来源');
      await card(n).getByRole('button',{name:'跳过本页'}).click();
      assert.equal((await items())[n-1].visualReview.omitFromBatch,true);
    }
    await filter.selectOption('skip');await go(2);assert.equal(await card(2).count(),1);assert.equal(await card(1).count(),0);await go(3);
    await card(3).getByRole('button',{name:'恢复至待核对'}).click();
    assert.equal((await items())[2].visualReview.omitFromBatch,false);
    await filter.selectOption('all');await go(3);await card(3).getByRole('button',{name:'跳过本页'}).click();
    await go(1);
    await card(1).getByRole('button',{name:'编辑 / 处理本页'}).click();
    await card(1).locator('summary').click();await card(1).getByText('任务卡记载使用条件',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('P2画面描述').count(),0);
    await page.getByLabel('P1教学用途').fill('手工核实任务卡条件与来源，供学生逐项对照。');
    assert.equal((await items())[0].visualReview.teacherEdited,true);
    const group=button(/② 确认本节配图方案/);
    assert.equal(await group.isEnabled(),false);
    await button(/① 同意修改/).click();
    if(!await group.isEnabled())throw new Error('本节普通页未进入可组核范围：'+await card(1).innerText());
    await group.click();assert.equal((await items())[0].visualReview.confirmed,true);
    assert.equal(await page.evaluate(()=>window.charges.length),0);
    assert.deepEqual(await page.evaluate(()=>window.saves.at(-1).lessonNumbers),[2]);
    await gen.click();await page.getByRole('group',{name:'确认生成'}).waitFor();
    assert.equal(await page.evaluate(()=>window.charges.length),0);
    await button('返回核对').click();
    await page.getByLabel('P1画面描述').fill('以任务卡等课堂资料为依据，放大适用条件一栏');
    assert.equal((await items())[0].visualReview.confirmed,false);assert.equal(await gen.isEnabled(),false);
    assert.match(await card(1).textContent(),/来源匹配需重新核对/);
    await button('只保存本节修改').click();assert.equal(await page.evaluate(()=>window.charges.length),0);
    await button(/第3节/).click();
    assert.equal((await items()).find(p=>p._lessonNumber===3).imagePrompt,'把输入卡连接到工具工作区');
    await button(/第2节/).click();
    await button(/① 同意修改/).click();
    if(!await group.isEnabled())throw new Error('修改后需处理的例外：'+await page.locator('.ipr-pages').innerText());
    await group.click();
    await gen.click();await button('确认计费并生成').click();
    assert.deepEqual(await page.evaluate(()=>window.charges),[[2]]);
    await button(/第3节/).click();
    if(!await group.isEnabled()){
      await card(1).getByRole('button',{name:'编辑 / 处理本页'}).click();
      await page.getByLabel('P1处理说明').fill('已核对输入卡是本节原型任务的输入，可据其来源决定是否送入工具。');
      await card(1).getByRole('button',{name:'记录核实依据'}).click();
    }
    assert.equal(await group.isEnabled(),true);
    await group.click();
    await page.getByLabel('加入第2节').check();await page.getByLabel('加入第3节').check();
    await button(/核对本批（2 节）/).click();
    const quote=page.getByRole('group',{name:'确认生成'});
    assert.match(await quote.innerText(),/2 张 AI 配图.*跳过 2 页/);
    assert.deepEqual(await page.evaluate(()=>window.charges),[[2]]);
    await button('确认计费并生成').click();
    assert.deepEqual(await page.evaluate(()=>window.charges),[[2],[2,3]]);
    await page.evaluate(()=>window.updateState(s=>({...s,error:'[MOMA_UPSTREAM] gateway timeout'})));
    await page.getByRole('alert').waitFor();assert.equal(await gen.isEnabled(),false);
    await button('保留当前方案，继续核对').click();
    assert.equal(await page.evaluate(()=>window.charges.length),2);
    // Changing a reference invalidates even a previously confirmed plan until it has a matching server receipt.
    await page.evaluate(()=>window.updateState(s=>({...s,items:s.items.map(p=>p._lessonNumber===3 && p.pageNumber===1?{...p,visualReview:{...p.visualReview,lessonApproval:'outdated'}}:p)})));
    await page.waitForFunction(()=>[...document.querySelectorAll('button')].find(b=>b.textContent==='生成本节已核对页')?.disabled===true);
    assert.equal(await gen.isEnabled(),false);
    fs.mkdirSync('reports',{recursive:true});
    await page.screenshot({path:path.resolve('reports/visual-review-ui.png')});
    await page.evaluate(()=>window.updateState(s=>({...s,_regen:true,notice:'正在规划第3节（2/2）'})));
    await button('完成本节后暂停').click();assert.equal(await button('完成本节后暂停').isEnabled(),false);
    await button('关闭').click();assert.equal(await page.evaluate(()=>window.closedPreview),true);
    console.log('PASS: real browser lesson selection, read-only first deck, eligible/exception review, scoped edits and skip/undo, separate save, paid generation scope, failure gating');
    await require('./test-course-image-review-hook-ui')(browser);
    await require('./test-course-image-review-hook-ui')(browser,{guided:true});
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
