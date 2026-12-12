'use strict';
// No model calls: exercise the real lecture editor with production workbench CSS.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
(async () => {
  const bundle = await build({ stdin: { contents: `
    import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import LectureStage from './src/renderer/src/v2/LectureStage';
    import MaterialEntryContext from './src/renderer/src/v2/flow/material-entry-context';
    const conversation=location.search==='?conversation';
    const lesson = (id,n,text) => ({id,metadata:{lessonNumber:n,topic:'课程'+n,theoryHours:2,practiceHours:0},content:{draftScript:text,finalScript:text},confirmed:false,updatedAt:'v1'});
    window.store = {101:lesson(101,1,'已在服务器保存的第一节正文'),102:lesson(102,2,'第二节正文')};
    window.store[101].content.qualityMeta={reviewSkipped:false,topicAudit:{issues:[]}};
    if(conversation)delete window.store[101];
    window.saves=[];window.confirms=0;window.failSave=false;window.failGet=false;window.getDelay=0;
    const api={
      listArtifacts:async()=>({success:true,data:[]}),
      understandTeacherRequestV2:async p=>({success:true,data:p.instruction.includes('？')
        ? {kind:'answer',reply:'可从例子开始。'} : {kind:'edit',reply:'我理解您希望改开头，保留其余讲稿。'}}),
      lessonChatPatchV2:async p=>{
        (window.turns ||= []).push(p);
        return p.mode==='question'?{success:true,data:{reply:'可从例子开始。'}}:{success:true,data:{newScript:'本轮课堂例子。'.repeat(50),sourceBinding:p.sourceBinding}};
      },
      lessonExportWordV2:async p=>{window.exported=p;return {success:true,data:{filePath:'第一节.docx'}};},
      lessonListV2:async()=>({success:true,data:{lessons:Object.values(window.store).map(l=>({id:l.id,...l.metadata,updatedAt:l.updatedAt})),usedHours:4}}),
      lessonGetV2:async({lessonId})=>{const l=structuredClone(window.store[lessonId]);const fail=window.failGet;await new Promise(r=>setTimeout(r,window.getDelay));return fail?{success:false,error:'连接中断'}:{success:true,data:{lesson:l,sourceBinding:conversation?{artifactRevision:l.updatedAt}:undefined}};},
      getLectureBootstrapV2:async()=>{await new Promise(r=>setTimeout(r,75));return {success:true,data:{pptOptions:[1,2].map(n=>({id:n,title:'课件'+n,confirmed:true,lessonMeta:{lessonNumber:n,topic:'课件'+n}})),defaultPptId:2,lessonMeta:{lessonNumber:2,topic:'第二节的预填信息'}}};},
      lessonSaveV2:async(p)=>{
        window.saves.push(p);
        if(window.delaySave)await new Promise(r=>{window.finishSave=r;});
        if(window.failSave)return {success:false,error:'磁盘写入失败'};
        const qualityMeta=p.content.qualityMeta ? {...p.content.qualityMeta,topicAudit:null,reviewSkipped:true} : null;
        window.store[p.lessonId].content={...p.content,qualityMeta};
        return {success:true,data:{lessonId:p.lessonId,confirmed:false,qualityMeta,sourceBinding:{artifactRevision:'saved-revision'}}};
      },
      lecturePrepareV2:async()=>({success:true,data:{sourceFingerprint:'new-basis',blocking:[],outline:[],gaps:[],materialCount:0}}),
      lessonConfirmV2:async(p)=>{
        window.confirms++;(window.confirmPayloads ||= []).push(structuredClone(p));
        if(!p.reviewedSource)return {success:false,code:'LECTURE_SOURCE_CHANGED',error:'依据已变'};
        if(!p.teacherFinalized && !p.acknowledgeSkippedReview)return {success:false,code:'REVIEW_SKIPPED',error:'尚无独立语义审核'};
        if(conversation){window.store[101].confirmed=true;window.store[101].updatedAt='confirmed-1';}
        return {success:true};
      },
      reviewStageBatchV2:async()=>({success:true,data:{items:[]}}),
      getWorkspaceRootV2:async()=>({success:true,data:{root:'/test'}}),
      lectureLessonBatchStepV2:async()=>{if(!window.store[101])window.store[101]=lesson(101,1,'第一节新草稿');window.store[101].content.finalScript='重新生成后已落库的新正文';window.store[101].updatedAt='v2';return {success:true,data:{ok:true}};}
    };
    window.__YUKE_WEB__={base:'/test'};window.__yukeLessonFirst=true;
    localStorage.setItem('v2:section:lecture:2','0');
    function App(){const [n,setN]=useState(1),[rev,setRev]=useState(1);window.selectLesson=setN;window.refreshArtifacts=()=>setRev(x=>x+1);
      return <div className="wb-root"><div className="wb-host"><MaterialEntryContext.Provider value={conversation?'lecture-conversation':null}><LectureStage selectedNotebookId={7} api={api} preferredLessonNumber={n}
        artifacts={[{id:900,updatedAt:String(rev)}]} setAssistantStatus={()=>{}} dt={String} shorten={String} onRegisterActions={a=>window.actions=a}/></MaterialEntryContext.Provider></div></div>;
    }
    createRoot(document.getElementById('root')).render(<App/>);
  `, resolveDir: path.resolve(__dirname, '..'), loader: 'jsx' }, bundle: true, write: false, outdir: 'test-dist',
    loader: { '.png': 'dataurl', '.webp': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"production"' } });
  const browser = await chromium.launch({ executablePath: require('../src/server/browser-shim').findChromium(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors=[];page.on('pageerror', e=>errors.push(e.message));
    await page.route('http://lecture.test/**', r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
    await page.goto('http://lecture.test/');
    await page.addStyleTag({content:fs.readFileSync(path.resolve('src/renderer/src/v2/workbench/workbench.css'),'utf8')});
    for (const css of bundle.outputFiles.filter(file => file.path.endsWith('.css'))) await page.addStyleTag({content:css.text});
    await page.addScriptTag({content:bundle.outputFiles.find(file => file.path.endsWith('.js')).text});
    const editor=page.getByRole('textbox',{name:'讲稿正文',exact:true});
    await editor.waitFor({state:'visible'});
    await page.waitForFunction(()=>document.querySelector('.v2-final-script-editor')?.value==='已在服务器保存的第一节正文');
    assert.equal(await page.locator('[data-lesson-id]').getAttribute('data-lesson-id'),'101');
    assert.equal(await page.getByRole('button',{name:'✓ 确认本节讲稿',exact:true}).isEnabled(),true);
    assert.match(await page.getByTestId('lecture-save-status').textContent(),/已保存/);
    assert.equal(await page.evaluate(()=>window.confirms),0);
    // Saved output appears on first entry, even when the batch review section was collapsed.
    await page.waitForFunction(()=>[...document.querySelectorAll('option')].some(o=>o.textContent.includes('课件1')));
    assert.equal((await page.evaluate(()=>window.actions.generate(1))).ok,true);
    await page.waitForFunction(()=>document.querySelector('.v2-final-script-editor')?.value==='重新生成后已落库的新正文');
    // Dirty typing survives unrelated artifact refreshes; blur saves, never confirms.
    await editor.fill('老师手动修改的正文');
    await page.evaluate(()=>window.refreshArtifacts());
    await page.waitForTimeout(100);
    assert.equal(await editor.inputValue(),'老师手动修改的正文');
    await editor.press('Tab');
    await page.waitForFunction(()=>window.saves.some(p=>p.content.finalScript==='老师手动修改的正文'));
    assert.match(await page.getByTestId('lecture-save-status').textContent(),/已保存到服务器/);
    assert.equal(await page.evaluate(()=>window.confirms),0);
    await page.getByRole('button',{name:'保存修改',exact:true}).click();
    await page.waitForFunction(()=>window.saves.length>=2);
    assert.deepEqual(await page.evaluate(()=>window.saves.at(-1).content.qualityMeta),{reviewSkipped:true,topicAudit:null});
    // Failed save retains local text and exposes a retry; successful retry does not confirm.
    await page.evaluate(()=>window.failSave=true);
    await editor.fill('保存失败时必须保留的内容');await editor.press('Tab');
    await page.waitForFunction(()=>document.querySelector('[data-testid="lecture-save-status"]')?.textContent.includes('磁盘写入失败'));
    assert.equal(await editor.inputValue(),'保存失败时必须保留的内容');
    await page.evaluate(()=>window.failSave=false);
    await page.getByRole('button',{name:'保存修改',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="lecture-save-status"]')?.textContent.includes('已保存到服务器'));
    // Late response for lesson 2 must not replace lesson 1 after switching back.
    await page.evaluate(()=>{window.getDelay=200;window.selectLesson(2);});await page.waitForTimeout(40);
    await page.evaluate(()=>window.selectLesson(1));await page.waitForTimeout(250);
    assert.equal(await page.locator('[data-lesson-id]').getAttribute('data-lesson-id'),'101');
    assert.equal(await editor.inputValue(),'保存失败时必须保留的内容');
    // No lecture for another lesson must clear the old content, not display it as that lesson.
    await page.evaluate(()=>{window.getDelay=0;window.selectLesson(3);});
    await page.waitForFunction(()=>document.querySelector('[data-lesson-id]')?.getAttribute('data-lesson-id')==='');
    assert.equal(await editor.count(),0);
    await page.evaluate(()=>{window.failGet=true;window.selectLesson(1);});
    await page.getByRole('alert').filter({hasText:'讲稿读取失败'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'✓ 确认本节讲稿',exact:true}).isEnabled(),false);
    await page.evaluate(()=>window.failGet=false);
    await page.getByRole('button',{name:'重新读取',exact:true}).click();await editor.waitFor({state:'visible'});
    await page.evaluate(()=>{window.store[102].content.finalScript='';window.selectLesson(2);});
    const promote=page.getByRole('button',{name:'保存草稿为正式稿',exact:true});
    await promote.waitFor();
    assert.equal(await page.getByRole('button',{name:'✓ 确认本节讲稿',exact:true}).isEnabled(),false);
    await page.evaluate(()=>{window.failSave=true;window.delaySave=true;});
    await promote.click();
    await page.waitForFunction(()=>window.finishSave);
    const confirm=page.getByRole('button',{name:'✓ 确认本节讲稿',exact:true});
    assert.equal(await confirm.isEnabled(),false);
    await page.evaluate(()=>window.finishSave());
    await page.getByTestId('lecture-save-status').filter({hasText:'磁盘写入失败'}).waitFor();
    assert.equal(await confirm.isEnabled(),false);
    assert.equal(await page.evaluate(()=>window.actions.canConfirm),false);
    await page.evaluate(()=>window.actions.confirm());
    assert.equal(await page.evaluate(()=>window.store[102].content.finalScript),'');
    assert.equal(await editor.inputValue(),'第二节正文');
    await page.evaluate(()=>{window.failSave=false;window.delaySave=false;});
    await page.getByRole('button',{name:'保存修改',exact:true}).click();
    await page.waitForFunction(()=>window.store[102].content.finalScript==='第二节正文');
    await page.waitForFunction(()=>window.actions.canConfirm);
    assert.equal(await editor.inputValue(),'第二节正文');
    assert.equal(await page.evaluate(()=>window.confirms),0);
    await page.getByRole('button',{name:'预审素材 / 刷新框架'}).click();
    await page.getByText(/共 0 页 · 本节可用素材/).waitFor();
    page.on('dialog', dialog => dialog.accept());
    await confirm.click();
    await page.waitForFunction(()=>window.confirmPayloads?.length===3);
    const confirms=await page.evaluate(()=>window.confirmPayloads);
    assert.equal(confirms[0].reviewedSource,undefined);
    assert.deepEqual(confirms[1].reviewedSource,{lectureRevision:'saved-revision',sourceFingerprint:'new-basis',contentCoverageReviewed:true});
    assert.deepEqual(confirms[2],{...confirms[1],acknowledgeSkippedReview:true});
    await editor.fill('正文可以连续读完。⟦教师提示：展示原文，等候两条反馈。⟧后文接着解释判断条件。');
    await page.getByRole('button',{name:/最大化阅读/}).click();
    const preview=page.getByRole('dialog',{name:/讲稿正式稿/});
    const cue=preview.locator('small');
    await cue.waitFor();
    assert.equal(await cue.textContent(),'（教师提示：展示原文，等候两条反馈。）');
    const styles=await cue.evaluate(el=>({size:parseFloat(getComputedStyle(el).fontSize),bodySize:parseFloat(getComputedStyle(el.parentElement).fontSize),color:getComputedStyle(el).color,style:getComputedStyle(el).fontStyle}));
    assert(styles.size<styles.bodySize);
    assert.equal(styles.color,'rgb(102, 102, 102)');
    assert.equal(styles.style,'italic');
    assert(!(await preview.textContent()).includes('⟦'));
    await page.goto('http://lecture.test/?conversation');
    await page.addScriptTag({content:bundle.outputFiles.find(file => file.path.endsWith('.js')).text});
    const workspace=page.getByTestId('lecture-conversation-workspace');
    const body=workspace.getByTestId('lecture-transcript');
    await workspace.getByRole('button',{name:'生成讲稿草稿'}).click();
    await body.getByText('重新生成后已落库的新正文').waitFor();
    const send=workspace.getByRole('button',{name:'发送'});
    const input=workspace.getByRole('textbox',{name:'给讲稿助手的消息'});
    await input.fill('第一段可以怎样讲？');
    await send.click();
    await workspace.locator('.lc-output').getByText('可从例子开始。').waitFor();
    assert.equal(await body.innerText(),'重新生成后已落库的新正文');
    await input.fill('照刚才的建议改开头');
    await send.click();
    await workspace.getByRole('button',{name:'理解正确，更新草稿'}).waitFor();
    assert.equal(await page.evaluate(()=>window.turns?.length||0),0);
    assert.equal(await body.innerText(),'重新生成后已落库的新正文');
    await workspace.getByRole('button',{name:'理解正确，更新草稿'}).click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="lecture-transcript"]').textContent.includes('本轮课堂例子'));
    const turns=await page.evaluate(()=>window.turns);
    assert.equal(turns.length,1);
    assert.match(turns[0].instruction,/保留其余讲稿/);
    const download=workspace.getByRole('button',{name:'导出 Word'});
    assert.equal(await download.isDisabled(),true);
    await workspace.getByRole('button',{name:'确认并保存正式稿'}).click();
    const reminder=workspace.getByRole('dialog',{name:'驭课提醒'});
    await reminder.getByRole('button',{name:'返回修改'}).click();
    assert.equal(await page.evaluate(()=>window.confirms),0);
    await workspace.getByRole('button',{name:'确认并保存正式稿'}).click();
    await reminder.getByRole('button',{name:'保存正式稿',exact:true}).click();
    await workspace.getByRole('button',{name:'已保存正式稿'}).waitFor();
    assert.ok(await page.evaluate(()=>window.confirmPayloads.every(p=>p.teacherFinalized)));
    await download.click();
    await page.waitForFunction(()=>window.exported?.lessonId===101 && window.exported?.requireConfirmed===true);
    console.log('PASS course lecture conversation: generate one, discuss, revise, preview, confirm and export');
    assert.deepEqual(errors,[]);
    fs.mkdirSync('output/playwright',{recursive:true});
    await page.screenshot({path:'output/playwright/lecture-editor-saved.png',fullPage:true});
    console.log('Lecture editor: save/retry and stale recovery, natural-chapter coverage consent, same-paragraph smaller grey teacher cue in real browser preview PASS.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
