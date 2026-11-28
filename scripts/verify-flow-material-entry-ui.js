'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
async function main(){
  const bundle=await build({stdin:{resolveDir:path.join(__dirname,'..'),loader:'jsx',contents:`
    import React,{useContext,useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import SampleReview from './src/renderer/src/v2/flow/SampleReview';
    import BlueprintView from './src/renderer/src/v2/flow/BlueprintView';
    import Entry from './src/renderer/src/v2/flow/material-entry-context';
    const lessons=[1,2].map(n=>({lessonNumber:n,title:'可核对的课次 '+n,products:{design:'done',ppt:'done'}}));
    window.reads=[];window.writes=[];
    const api={
      listArtifacts:async()=>({success:true,data:[]}),courseFlowIntakeCheckV2:async()=>({success:true,data:{items:[]}}),
      batchRunStatusV2:async()=>({success:true,data:{status:'idle',rows:lessons.map(l=>({...l,cells:[{lessonNumber:l.lessonNumber,stage:'ppt',state:'draft',reason:'待审核'}]}))}}),
      batchRunStartV2:async p=>{window.writes.push(p);throw Error('进入已有稿件不应生成');},
      revisionReadV2:async scope=>{window.reads.push(scope);return {success:true,data:{artifactId:scope.lessonNumber,version:'r1',fields:[
        {path:['pages',0,'title'],pageNumber:1,text:'第一张课件标题'},
        {path:['pages',1,'keyContent',0],pageNumber:2,text:'第二页完整正文'},
      ]}};}
    };
    function LessonStage({lesson}){
      const mode=useContext(Entry);
      return <section aria-label={'课件内容'+lesson} data-entry={mode} data-lesson={lesson}>{'工作台课次 '+lesson}</section>;
    }
    function Host(){
      const [lesson,changeLesson]=useState(1);
      const shellProps={lessons,lesson,tab:'lesson',product:'ppt',unlocked:['ppt'],onSelectLesson:changeLesson,onSelectProduct:()=>{},actions:{}};
      const [inDesign,showDesign]=useState(false);
      const flow={id:22,notebookId:7,sampleLesson:1,plan:{blueprintApproval:{artifactId:19}}};
      const act=async(action,args)=>{
        if(action==='returnToDesign') showDesign(true);
        if(action==='openMaterialsWorkspace'){window.returnLesson=args.sampleLesson;showDesign(false);}
        return {success:true};
      };
      if(inDesign) return <BlueprintView api={api} flow={flow} act={act}/>;
      return <SampleReview api={api} flow={flow}
        act={act} workbench={{shellProps,stageNodes:<LessonStage lesson={lesson}/>}}/>;
    }
    createRoot(document.getElementById('app')).render(<Host/>);
  `},bundle:true,write:false,outfile:'app.js',loader:{'.css':'empty','.png':'dataurl','.webp':'dataurl','.svg':'dataurl'},
    define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('http://course.test/**', route=>route.fulfill({contentType:'text/html',body:'<main id="app"></main>'}));
    await page.goto('http://course.test/');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    async function fromSecondLesson(label){
      await page.getByRole('button',{name:'批量制作',exact:true}).click();
      const section=page.getByRole('region',{name:'批量制作课次材料'});
      await section.getByRole('row').filter({hasText:'第2节'}).getByRole('button',{name:label,exact:true}).click();
      await section.waitFor({state:'detached'});
    }
    const assistant=page.getByRole('heading',{name:/AI 助手/});
    await fromSecondLesson('预览课件');
    await page.locator('[data-entry="preview"][data-lesson="2"]').waitFor();
    assert.equal(await assistant.count(),0,'预览应直接显示当前课件');
    await fromSecondLesson('修改文稿');
    await assistant.waitFor();
    await page.waitForFunction(()=>window.reads.some(x=>x.notebookId===7 && x.lessonNumber===2 && x.stage==='ppt'));
    const transcript=page.getByRole('region',{name:'本节逐页文稿'});
    await transcript.getByText('第一张课件标题').waitFor();
    await transcript.getByText('第二页完整正文').click();
    assert.equal(await page.locator('textarea.revision-editor').inputValue(),'第二页完整正文');
    assert.equal(await page.locator('aside').getByText('第二页完整正文').count(),0);
    assert.equal(await transcript.locator('article').count(),2);
    await fromSecondLesson('审样与配图');
    await page.locator('[data-entry="visual"][data-lesson="2"]').waitFor();
    assert.equal(await assistant.count(),0);
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    await page.getByRole('button',{name:'返回教学设计',exact:true}).click();
    await page.getByRole('button',{name:'返回第 2 节材料制作'}).click();
    await page.locator('[data-entry="visual"][data-lesson="2"]').waitFor();
    assert.equal(await page.evaluate(()=>window.returnLesson),2);
    assert.deepEqual(errors,[]);
    console.log('PASS SampleReview + LessonBatchMatrix: lesson 2 preview, edit, visual; no implicit generation');
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});

