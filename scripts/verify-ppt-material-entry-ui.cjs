'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');
(async () => {
  const entry = await build({stdin:{contents:`
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import PptStage from './src/renderer/src/v2/PptStage';
    import MaterialEntryContext from './src/renderer/src/v2/flow/material-entry-context';
    const img='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
    const pages=[{id:'a',_lessonNumber:1,pageNumber:1,title:'第一节测试页',keyContent:['第一节内容'],needImage:true},
      {id:'b',_lessonNumber:2,pageNumber:1,title:'第二节测试页',keyContent:['第二节内容'],needImage:true,imageUrl:img}];
    window.calls=[];
    const api={saveVisualWorldV2:async args=>{window.calls.push(args.visualReview.action);return {success:true,data:{applicable:true,
      direction:'课堂实物',confirmedBlueprint:true,reviewVersion:'v1',binding:{},levels:['小学','高中'],audiences:[{lesson:1,level:'小学'},{lesson:2,level:'高中'}],approved:{},
      choices:[{key:'b',level:'高中',lesson:2,pageNumber:1,title:'第二节测试页',page:pages[1]}]}}},
      pptStoryboardPromptsV2:async()=>({success:true,data:{lessons:[{lessonNumber:2,pages:[pages[1]]}]}})};
    function App(){const [mode,setMode]=React.useState('preview');
      const [state,setState]=React.useState({notebookId:1,viewLessonNumber:2,pptPages:pages,selectedPageId:'b',externalReferences:[{purpose:'style',confirmed:true,courseTheme:{background:'#FFFFFF',textColor:'#111111',accentColor:'#335544',titleFont:'Arial',bodyFont:'Arial',density:'sparse',layout:'simple',marginPercent:3,contentLayout:'side-by-side'}}],
        confirmedDesigns:[{lessonNumber:2,designId:2,topic:'第二节',totalHours:2}],lessonList:[{lessonNumber:1,pageCount:1},{lessonNumber:2,pageCount:1}]});
      return <><button onClick={()=>setMode('preview')}>入口预览</button><button onClick={()=>setMode('visual')}>入口视觉</button>
        <MaterialEntryContext.Provider value={mode}><PptStage pptState={state} setPptState={setState}
          selectedNotebookId={1} currentPage={state.pptPages.find(p=>p.id===state.selectedPageId)}
          api={api} toLocalImgSrc={x=>x} dt={x=>x} shorten={x=>x} templates={[]}
          batchProgress={{running:false,current:0,total:0}} busy={false}
          handleGenerateCurrentPageCandidates={async()=>window.calls.push('generate-selected')}
          handleBatchGenerateImages={args=>window.calls.push(args)} /></MaterialEntryContext.Provider></>;
    } createRoot(document.querySelector('main')).render(<App/>);`,loader:'jsx',resolveDir:path.resolve(__dirname,'..')},
    bundle:true,write:false,loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
  const browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  try {
    const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<main></main>');await page.addScriptTag({content:entry.outputFiles[0].text});
    await page.getByRole('heading',{name:'课件页面预览'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'放大 P1 第二节测试页'}).count(),1);
    assert.equal(await page.getByRole('button',{name:'放大 P1 第一节测试页'}).count(),0);
    assert.equal(await page.getByText('备料与批量',{exact:true}).count(),0);
    assert.equal(await page.getByRole('region',{name:'按学段审样页'}).count(),0);
    assert.equal(await page.getByText('单节精修',{exact:true}).count(),0);
    await page.getByRole('button',{name:'放大 P1 第二节测试页'}).click();
    await page.getByRole('dialog').waitFor();
    const preview=page.getByRole('dialog').getByTestId('reference-slide');
    assert.equal(await preview.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)');
    assert.equal(await preview.locator('h3').evaluate(el=>getComputedStyle(el).color),'rgb(51, 85, 68)');
    await preview.getByText('第二节内容',{exact:true}).waitFor();
    await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).click();
    await page.getByRole('button',{name:'入口视觉',exact:true}).click();
    await page.getByRole('region',{name:'按学段审样页'}).waitFor();
    assert.equal(await page.getByRole('heading',{name:/小学 ·/}).count(),0);
    assert.equal(await page.getByRole('button',{name:/全部节补缺配图|重配其他课次/}).count(),0);
    assert.equal(await page.getByText('重做本节',{exact:false}).count(),0);
    await page.getByRole('button',{name:'采用此页作为高中样页'}).click();
    assert.ok((await page.evaluate(()=>window.calls)).includes('sample'));
    await page.getByRole('button',{name:'制作或修改样页',exact:true}).click();
    await page.getByRole('button',{name:'🖼 生成此页配图',exact:true}).waitFor();
    await page.getByRole('button',{name:'🖼 生成此页配图',exact:true}).click();
    assert.ok((await page.evaluate(()=>window.calls)).includes('generate-selected'));
    await page.getByRole('button',{name:'返回总览',exact:true}).click();
    await page.getByRole('button',{name:'🖼 本节补缺配图（第2节）',exact:true}).click();
    assert.ok((await page.evaluate(()=>window.calls)).some(x=>x?.lessonNumber===2));
    await page.getByRole('button',{name:'入口预览',exact:true}).click();
    await page.getByRole('button',{name:'放大 P1 第二节测试页'}).waitFor();
    assert.deepEqual(errors,[]);
    console.log('PASS direct material entries: current lesson preview, no unrelated stages, sample creation/approval, scoped batch and return.');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
