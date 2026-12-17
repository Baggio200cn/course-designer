'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');

async function main(){
  const lessonNumber=2, notebookId=7;
  const tasks=[
    {id:'1',type:'practice',title:'课堂观察记录',description:'任选一片树叶，记录它的颜色。',deliverables:'一份观察表',estimatedMinutes:15,knowledgePoints:['观察'],evaluationCriteria:['记录准确']},
    {id:'2',type:'short_answer',title:'第二项作业',description:'用一句话说明观察方法。',deliverables:'一句话说明',estimatedMinutes:5,knowledgePoints:['说明'],evaluationCriteria:['表达清楚']}
  ];
  const ok=data=>({success:true,data});
  let homework, seq=0;
  const events=[];
  const api={
    understandTeacherRequestV2:p=>p.instruction.includes('？') ? ok({kind:'answer',reply:'可以把第一项作业改为分组记录。'}) : ok({kind:'edit',reply:'我理解您希望按建议修改第一项，其余保留。'}),
    listArtifacts:()=>ok([]),
    homeworkListV2:()=>ok({homeworks:homework?[{...homework,lessonNumber,totalTasks:tasks.length}]:[]}),
    homeworkGetV2:()=>ok({homework,version:'r'+seq}),
    homeworkLessonBatchStepV2:p=>{
      assert.equal(p.lessonNumber,lessonNumber);
      homework={id:82,type:'homework_set',stage:'homework',notebookId,metadata:{lessonNumber,topic:'课堂观察'},content:{tasks},confirmed:false,status:'draft'};
      seq++;
      return ok({ok:true,homeworkId:82});
    },
    homeworkConversationV2:p=>{
      assert.equal(p.expectedRevision,'r1');
      if(p.mode==='question')return ok({reply:'可以把第一项作业改为分组记录。'});
      assert.match(p.instruction,/其余保留/);
      if(!p.accepted)return ok({candidate:{id:'frozen',changes:[{number:1,fields:{description:'两人一组，记录树叶的颜色。'}}]}});
      homework.content.tasks[0].description='两人一组，记录树叶的颜色。';
      seq++;
      return ok({homework,artifactId:homework.id,version:'r'+seq,reply:'已修改第一项作业。'});
    },
    homeworkConfirmV2:p=>{
      assert.equal(p.expectedRevision,'r2');
      homework.confirmed=true;homework.status='confirmed';seq++;
      return ok({homework,version:'r'+seq,confirmed:true});
    },
    homeworkExportWordV2:p=>{
      assert.equal(p.expectedRevision,'r3');
      assert.equal(p.requireConfirmed,true);
      assert.equal(p.homeworkId,82);
      return ok({filePath:'课后作业.docx'});
    }
  };
  const bundle=await build({stdin:{resolveDir:path.resolve(__dirname,'..'),loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import SampleReview from './src/renderer/src/v2/flow/SampleReview';
    const api=Object.fromEntries(${JSON.stringify(Object.keys(api))}.map(k=>[k,p=>window.invoke(k,p)]));
    function Course(){
      const [product,onSelectProduct]=React.useState('ppt');
      const shellProps={lessons:[{lessonNumber:2,title:'课堂观察',products:{ppt:'done',lecture:'done',design:'done'}}],lesson:2,product,tab:'lesson',unlocked:['ppt','homework'],onSelectProduct,actions:{}};
      return <SampleReview api={api} flow={{notebookId:7,id:82,sampleLesson:2,plan:{blueprintApproval:{artifactId:19}}}}
        workbench={{shellProps,stageNodes:<div data-testid="legacy-homework"/>}}/>;
    }
    createRoot(document.querySelector('main')).render(<Course/>);
  `},bundle:true,write:false,outfile:'test.js',loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl','.svg':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({headless:true,executablePath:require('../src/server/browser-shim').findChromium()});
  try {
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.exposeFunction('invoke',(name,p)=>{events.push({name,p});return api[name](p)});
    await page.route('http://hw.test/**',r=>r.request().url().endsWith('test.js')?
      r.fulfill({contentType:'application/javascript',body:bundle.outputFiles[0].text}):
      r.fulfill({contentType:'text/html',body:'<main></main><script src="/test.js"></script>'}));
    await page.goto('http://hw.test/');
    await page.getByRole('button',{name:'课后作业',exact:true}).click();
    const workspace=page.getByTestId('homework-conversation-workspace'),preview=workspace.getByTestId('homework-preview');
    await workspace.getByRole('button',{name:'生成作业草稿'}).click();
    await preview.getByText('任选一片树叶，记录它的颜色。',{exact:false}).waitFor();
    await preview.getByText('第二项作业',{exact:false}).waitFor();
    assert.equal(await page.getByTestId('legacy-homework').count(),0);
    const original=await preview.innerText();
    const modes=workspace.getByRole('combobox'),box=workspace.getByRole('textbox'),send=workspace.getByRole('button',{name:'发送'});
    await box.fill('第一项可以怎么调整？');await send.click();
    await workspace.locator('.lc-output').getByText('可以把第一项作业改为分组记录。',{exact:false}).waitFor();
    assert.equal(await preview.innerText(),original);
    await box.fill('按刚才的建议只改第一项');await send.click();
    const apply=workspace.getByRole('button',{name:'理解正确，更新草稿'});
    await apply.waitFor();
    assert.equal(await preview.innerText(),original);
    await apply.click();
    const adopt=workspace.getByRole('button',{name:'采用本轮修改'});
    await adopt.waitFor();
    assert.equal(await preview.innerText(),original);
    assert.ok((await workspace.getByLabel('本轮修改对照').innerText()).includes('两人一组，记录树叶的颜色。'));
    await adopt.click();
    await preview.getByText('两人一组，记录树叶的颜色。',{exact:false}).waitFor();
    await page.reload();
    await preview.getByText('两人一组，记录树叶的颜色。',{exact:false}).waitFor();
    await preview.getByText('用一句话说明观察方法。',{exact:false}).waitFor();
    const confirm=workspace.getByRole('button',{name:'确认并保存正式作业'});
    const remind=page.getByRole('dialog',{name:'驭课提醒'});
    await confirm.click();await remind.getByRole('button',{name:'返回修改'}).click();
    assert.ok(!events.some(e=>e.name==='homeworkConfirmV2'));
    const student=workspace.getByRole('button',{name:'导出学生版 Word'});
    assert.ok(await student.isDisabled());
    await confirm.click();await remind.getByRole('button',{name:'保存正式作业',exact:true}).click();
    await student.click();
    await workspace.getByRole('button',{name:'导出教师版 Word'}).click();
    await page.waitForFunction(()=>!document.querySelector('[aria-busy=true]'));
    assert.deepEqual(events.filter(e=>e.name==='homeworkExportWordV2').map(e=>e.p.version),['student','teacher']);
    assert.equal(seq,3);
    assert.deepEqual(errors,[]);
    console.log('PASS Chromium homework: one lesson, preview/edit/reload, cancel/confirm, student and teacher Word export.');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
