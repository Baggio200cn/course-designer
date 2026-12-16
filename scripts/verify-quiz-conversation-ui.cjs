'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

async function main() {
  const bundle = await build({
    stdin: {
      resolveDir: path.resolve(__dirname, '..'), loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import SampleReview from './src/renderer/src/v2/flow/SampleReview.jsx';
        const ok = data => ({ success: true, data });
        const questions = [
          { id:'q1', type:'single', stem:'哪一项是本节的观察记录？', options:[
            { key:'A', text:'记录观察时间' }, { key:'B', text:'猜测时间' }
          ], correctAnswer:'A', explanation:'观察记录需要时间。' },
          { id:'q2', type:'single', stem:'第二题应当保留。', options:[
            { key:'A', text:'选项甲' }, { key:'B', text:'选项乙' }
          ], correctAnswer:'B', explanation:'第二题解析保持原样。' }
        ];
        const load = () => JSON.parse(localStorage.getItem('quiz') || 'null');
        const save = quiz => localStorage.setItem('quiz', JSON.stringify(quiz));
        const details = () => { const quiz = load(); return { quiz, version:quiz.version }; };
        const summary = q => ({ id:q.id, type:q.type, stage:q.stage, metadata:q.metadata, lessonNumber:q.metadata.lessonNumber, confirmed:q.confirmed, status:q.status, updatedAt:q.updatedAt, topic:'观察记录', totalQuestions:q.content.questions.length });
        window.calls = [];
        const api = {
    understandTeacherRequestV2:p=>p.instruction.includes('？') ? ok({kind:'answer',reply:'可以把第一题改成课堂情境。'}) : ok({kind:'edit',reply:'我理解您希望按建议修改第一项，其余保留。'}),
          quizListV2: async () => ok({quizzes: load() ? [summary(load())] : []}),
          quizGetV2: async () => ok(details()),
          quizLessonBatchStepV2: async p => {
            window.calls.push(['generate',p]); save({ id:72,type:'quiz_set',stage:'quiz',notebookId:7,metadata:{lessonNumber:2,topic:'观察记录'},content:{questions},
              confirmed:false,status:'draft',updatedAt:'2026-01-01',version:'v1' });
            return ok({ok:true,quizId:72});
          },
          quizConversationV2: async p => {
            window.calls.push(['turn',p]);
            if (p.mode === 'question') return ok({reply:'可以把第一题改成课堂情境。'});
      if(!p.accepted)return ok({candidate:{id:'frozen',changes:[{number:1,fields:{stem:'学生观察树叶时，先记录什么？'}}]}});
            const quiz=load();
            quiz.content.questions[0].stem='学生观察树叶时，先记录什么？';
            quiz.version='v2'; save(quiz);
            return ok({ ...details(), artifactId:72, reply:'已修改第一题。' });
          },
          quizConfirmV2: async p => {
            window.calls.push(['confirm',p]); const quiz=load();
            quiz.version='v3';quiz.confirmed=true;quiz.status='confirmed'; save(quiz);
            return ok({ ...details(), confirmed:true });
          },
          quizExportClassroomHtmlV2: async p => {
            window.calls.push(['export',p]);return ok({filePath:'第二节测验.html'});
          },
          lessonListV2: async () => ok({lessons:[{id:71,lessonNumber:2,confirmed:true}]}),
          listArtifacts: async () => ok([])
        };
        function Course(){
          const [product,onSelectProduct]=React.useState('ppt');
          const [lesson,onSelectLesson]=React.useState(2);
          const lessons=[{lessonNumber:2,title:'观察记录',products:{design:'done',ppt:'done',lecture:'done',quiz:'draft'}}];
          const flow={id:72,notebookId:7,sampleLesson:2,plan:{blueprintApproval:{artifactId:19}}};
          const shellProps={lessons,lesson,product,tab:'lesson',unlocked:['ppt','quiz'],onSelectProduct,onSelectLesson,actions:{}};
          return <SampleReview api={api} flow={flow} workbench={{shellProps,stageNodes:<div data-testid="legacy-stage"/>}}/>;
        }
        createRoot(document.querySelector('main')).render(<Course/>);
      `
    },
    bundle:true, write:false, outfile:'quiz-test.js', loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl','.svg':'dataurl'}, define:{'process.env.NODE_ENV':'"production"'}
  });
  const browser = await chromium.launch({ executablePath:require('../src/server/browser-shim').findChromium(), headless:true });
  try {
    const page=await browser.newPage({ viewport:{ width:1440,height:1000 } });
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('http://quiz.test/**', route=>{
      if(route.request().url().endsWith('/workspace.js')) return route.fulfill({contentType:'application/javascript',body:bundle.outputFiles[0].text});
      return route.fulfill({contentType:'text/html',body:'<main></main><script src="/workspace.js"></script>'});
    });
    await page.goto('http://quiz.test/');
    await page.getByRole('button',{name:'在线测验',exact:true}).click();
    const workspace=page.getByTestId('quiz-conversation-workspace');
    const body=workspace.getByTestId('quiz-preview');
    const download=workspace.getByRole('button',{name:'导出课堂测验'});
    await workspace.getByRole('button',{name:'生成测验草稿'}).click();
    await body.getByText('哪一项是本节的观察记录？',{exact:false}).waitFor();
    await body.getByText('第二题应当保留。',{exact:false}).waitFor();
    await body.getByText('记录观察时间',{exact:false}).waitFor();
    assert.equal(await page.getByTestId('legacy-stage').count(),0);
    const original=await body.innerText();
    assert.ok(await download.isDisabled());
    const mode=workspace.getByRole('combobox');
    const message=workspace.getByRole('textbox');
    const send=workspace.getByRole('button',{name:'发送'});
    await message.fill('第一题可以怎样改？');
    await send.click();
    await workspace.locator('.lc-output').getByText('可以把第一题改成课堂情境。',{exact:false}).waitFor();
    assert.equal(await body.innerText(),original);
    await message.fill('按刚才的建议，只改第一题');
    await send.click();
    const apply=workspace.getByRole('button',{name:'理解正确，更新草稿'});
    await apply.waitFor();
    assert.equal(await body.innerText(),original);
    await apply.click();
    const adopt=workspace.getByRole('button',{name:'采用本轮修改'});
    await adopt.waitFor();
    assert.equal(await body.innerText(),original);
    assert.ok((await workspace.getByLabel('本轮修改对照').innerText()).includes('学生观察树叶时，先记录什么？'));
    await adopt.click();
    await body.getByText('学生观察树叶时，先记录什么？',{exact:false}).waitFor();
    await body.getByText('第二题应当保留。',{exact:false}).waitFor();
    let calls=await page.evaluate(()=>window.calls);
    assert.equal(calls.find(([name])=>name==='generate')[1].lessonNumber,2);
    const edits=calls.filter(([name])=>name==='turn');
    assert.equal(edits.length,2);assert(!edits[0][1].accepted);assert.equal(edits[1][1].accepted,true);
    assert.equal(edits[0][1].expectedRevision,'v1');
    assert.equal(edits[0][1].quizId,72);
    assert.match(edits[0][1].instruction,/其余保留/);
    await page.reload();
    await body.getByText('学生观察树叶时，先记录什么？',{exact:false}).waitFor();
    const confirm=workspace.getByRole('button',{name:'确认并保存正式测验'});
    await confirm.click();
    const reminder=page.getByRole('dialog',{name:'驭课提醒'});
    await reminder.getByRole('button',{name:'返回修改'}).click();
    assert.equal((await page.evaluate(()=>window.calls)).length,0);
    await confirm.click();
    await reminder.getByRole('button',{name:'保存正式测验',exact:true}).click();
    await download.click();
    calls=await page.evaluate(()=>window.calls);
    assert.equal(calls.find(([name])=>name==='confirm')[1].expectedRevision,'v2');
    const exported=calls.find(([name])=>name==='export')[1];
    assert.equal(exported.quizId,72);
    assert.equal(exported.expectedRevision,'v3');
    assert.deepEqual(errors,[]);
    console.log('PASS Chromium quiz: single lesson -> whole preview -> discuss -> edit -> reopen -> confirm selected version -> classroom HTML export.');
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
