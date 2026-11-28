'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
async function main(){
  const script=await build({stdin:{resolveDir:path.join(__dirname,'..'),loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import Matrix from './src/renderer/src/v2/flow/LessonBatchMatrix.jsx';
    const get=()=>fetch('/job').then(r=>r.json());
    const api={batchRunStatusV2:get,batchRunStartV2:p=>fetch('/submit',{method:'POST',body:JSON.stringify(p)}).then(r=>r.json())};
    window.opened=[];window.openedLectures=[];window.openedQuizzes=[];window.openedHomeworks=[];
    createRoot(document.querySelector('main')).render(<Matrix api={api} notebookId={7} onOpenCourseware={(lesson,mode)=>window.opened.push([lesson,mode])} onOpenLecture={lesson=>window.openedLectures.push(lesson)} onOpenQuiz={lesson=>window.openedQuizzes.push(lesson)} onOpenHomework={lesson=>window.openedHomeworks.push(lesson)}/>);
  `},bundle:true,write:false,define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try{
    const page=await browser.newPage(), submissions=[];
    const rowCells=n=>({lessonNumber:n,topic:'测试课',cells:[{lessonNumber:n,stage:'ppt',state:'ready',reason:'可制作',sourceVersion:'r1'},
      {lessonNumber:n,stage:'lecture',state:'waiting',reason:'待确认课件',sourceVersion:'lecture-r1'}]});
    const now=new Date().toISOString(),data={rows:[rowCells(1),rowCells(2)],cells:{},status:'queued',runId:1917,total:2,
      counts:{completed:0,queued:2},createdAt:new Date(Date.now()-75000).toISOString(),serverNow:now};
    for(let n=1;n<=2;n++)data.cells[n+':ppt']={state:'queued',reason:'已排队'};
    await page.route('http://matrix.test/**',async route=>{
      const pathname=new URL(route.request().url()).pathname;
      if(pathname==='/job')return route.fulfill({json:{success:true,data}});
      if(pathname==='/submit'){submissions.push(route.request().postDataJSON());return route.fulfill({json:{success:true,data:{runId:1918}}});}
      return route.fulfill({contentType:'text/html',body:'<main></main><script src="/matrix.js"></script>'});
    });
    await page.route('**/matrix.js',r=>r.fulfill({contentType:'application/javascript',body:script.outputFiles[0].text}));
    await page.goto('http://matrix.test/');
    await page.getByText(/任务 #1917.*已排队/).waitFor();
    await page.getByText(/提交后耗时 1分/).waitFor();
    data.status='running';data.counts={completed:0,queued:1,running:1};
    data.cells['1:ppt']={state:'running',reason:'第1节正在规划页面'};
    await page.reload();
    await page.getByText('第1节正在规划页面').waitFor();
    data.status='done';data.finishedAt=now;data.counts={completed:1,failed:1};
    data.cells['1:ppt']={state:'failed',reason:'试验超时'};
    data.cells['2:ppt']={state:'draft',reason:'已生成'};
    Object.assign(data.rows[1].cells[0],{state:'draft',reason:'已有草稿，待审核'});
    await page.getByText(/本批处理结束.*已完成 1\/2/).waitFor();
    const second=page.getByRole('row').filter({hasText:'第2节'});
    for(const label of ['预览课件','修改文稿','审样与配图'])await second.getByRole('button',{name:label}).click();
    assert.deepEqual(await page.evaluate(()=>window.opened),[[2,'preview'],[2,'edit'],[2,'visual']]);
    assert.equal(await page.getByRole('row').filter({hasText:'第1节'}).getByRole('button',{name:'修改文稿'}).count(),0);
    Object.assign(data.rows[1].cells[0],{state:'confirmed',reason:'已确认'});
    await page.getByRole('button',{name:'刷新进度'}).click();
    await second.getByText('已确认',{exact:true}).waitFor();
    await second.getByRole('button',{name:'预览课件'}).click();
    assert.deepEqual(await page.evaluate(()=>window.opened.at(-1)),[2,'preview']);
    assert.equal(await page.getByRole('button',{name:'打开讲稿'}).count(),0,'没有讲稿的课次不能显示空入口');
    Object.assign(data.rows[1].cells[1],{state:'draft',reason:'已有草稿，待审核'});
    await page.getByRole('button',{name:'刷新进度'}).click();
    await second.getByRole('button',{name:'打开讲稿'}).click();
    assert.deepEqual(await page.evaluate(()=>window.openedLectures),[2]);
    await page.reload();
    await page.getByRole('row').filter({hasText:'第2节'}).getByRole('button',{name:'打开讲稿'}).click();
    assert.deepEqual(await page.evaluate(()=>window.openedLectures),[2],'刷新后仍能打开对应草稿');
    Object.assign(data.rows[1].cells[1],{state:'confirmed',reason:'已确认'});
    await page.getByRole('button',{name:'刷新进度'}).click();
    await page.getByRole('row').filter({hasText:'第2节'}).getByRole('button',{name:'打开讲稿'}).click();
    assert.deepEqual(await page.evaluate(()=>window.openedLectures),[2,2],'已确认稿同样进入对应课次');
    assert.equal(await second.getByRole('button',{name:'打开测验'}).count(),0);
    const quiz={lessonNumber:2,stage:'quiz',state:'ready',sourceVersion:'quiz-r1'};
    data.rows[1].cells.push(quiz);
    await page.getByRole('button',{name:'刷新进度'}).click();
    await second.getByRole('checkbox',{name:'可制作'}).check();
    await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname==='/submit'),
      page.getByRole('button',{name:'生成所选 1 项'}).click()
    ]);
    assert.deepEqual(submissions[0].selection,[{lessonNumber:2,stage:'quiz',sourceVersion:'quiz-r1'}]);
    Object.assign(quiz,{state:'draft',reason:'待确认'});
    await page.reload();
    await second.getByRole('button',{name:'打开测验'}).click();
    assert.deepEqual(await page.evaluate(()=>window.openedQuizzes),[2]);
    Object.assign(quiz,{state:'confirmed',reason:'已确认'});
    await page.getByRole('button',{name:'刷新进度'}).click();
    await second.getByRole('button',{name:'打开测验'}).click();
    assert.deepEqual(await page.evaluate(()=>window.openedQuizzes),[2,2]);
    assert.equal(await second.getByRole('button',{name:'打开作业'}).count(),0);
    const homework={lessonNumber:2,stage:'homework',state:'ready',sourceVersion:'hw-r1'};
    data.rows[1].cells.push(homework);
    await page.getByRole('button',{name:'刷新进度'}).click();
    await second.getByRole('checkbox',{name:'可制作'}).check();
    await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname==='/submit'),
      page.getByRole('button',{name:'生成所选 1 项'}).click()
    ]);
    assert.deepEqual(submissions[1].selection,[{lessonNumber:2,stage:'homework',sourceVersion:'hw-r1'}]);
    Object.assign(homework,{state:'draft',reason:'待确认'});
    await page.reload();
    await second.getByRole('button',{name:'打开作业'}).click();
    assert.deepEqual(await page.evaluate(()=>window.openedHomeworks),[2]);
    Object.assign(homework,{state:'confirmed',reason:'已确认'});
    await page.getByRole('button',{name:'刷新进度'}).click();
    await second.getByRole('button',{name:'打开作业'}).click();
    assert.deepEqual(await page.evaluate(()=>window.openedHomeworks),[2,2]);
    assert.equal(await page.getByRole('button',{name:'重试此项'}).count(),1);
    await page.getByRole('button',{name:'重试此项'}).click();
    await page.waitForFunction(()=>!!document.querySelector('table'));
    assert.deepEqual(submissions[2].selection,[{lessonNumber:1,stage:'ppt',sourceVersion:'r1'}]);
    console.log('PASS Chromium: queued/running, refresh, elapsed, mixed terminal, single retry, draft/confirmed lecture opens exact lesson after refresh');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

