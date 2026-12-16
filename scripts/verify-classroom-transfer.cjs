'use strict';
// Actual React workspace, IPC and PGlite, with a deterministic provider and a disposable notebook.
// No external requests, user session, preexisting database or paid generation.
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-transfer-local-'));
require('../src/main/host/electron').__setHost({app:{getPath:()=>dir,isPackaged:false}});
const Pg=require('../src/main/database/db-pg');
const pg=require('../src/main/database/pg/client');
const db=Pg.fromTenant('isolated-classroom-transfer');
const ws=require('../src/main/services/workspace-dir.service');
const {version}=require('../src/main/services/artifact-revision.service');
const provider=require('../src/main/api/provider-config');
// Match the product bundle by default. The alternate build is diagnostic only.
const web=!process.argv.includes('--esbuild');
async function compile(contents){
  const root=path.resolve(__dirname,'..');
  if(!web){
    const bundle=await require('esbuild').build({stdin:{resolveDir:root,loader:'jsx',contents},bundle:true,write:false,
      loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
    return bundle.outputFiles[0].text;
  }
  // Use the product's actual CommonJS allowlist, not esbuild's automatic
  // CJS conversion. Only the HTML bootstrap and external API are replaced.
  const {build,normalizePath}=await import('vite');
  const entry=normalizePath(path.join(root,'review-offline-test.jsx'));
  const bundle=await build({
    configFile:path.join(root,'vite.config.web.cjs'),mode:'production',logLevel:'error',
    plugins:[{name:'review-test-entry',enforce:'pre',
      resolveId(id){if(normalizePath(id)===entry)return entry;},
      load(id){if(id===entry)return contents;}
    }],
    build:{write:false,copyPublicDir:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true}}}
  });
  const entryChunk=bundle.output.find(x=>x.isEntry);
  assert(entryChunk&&!entryChunk.imports.length);
  return entryChunk.code;
}
const {chromium}=require('playwright-core');
const api=new Map(),ipc={handle:(k,v)=>api.set(k,v)},deps=()=>({db});

const service=name=>require('../src/main/services/'+name+'.service');
const {readHandoff}=service('confirmed-handoff');
const {readLessonBlueprint}=service('teaching-plan-contract');
const {fingerprint}=service('course-material-write');
const {align}=service('lesson-evidence-graph');
const {costs,answer,experiment}=service('learning-lab');
const math=[80,50,0].map(n=>costs(2000,100,n));
const solution=math.map(answer).join('\n');
const synthetic='总费用2000分，总调用100次，成功次数分别为80次、50次、0次。';
const other='学员独立缝制样衣';
const classes=[
  ['cost','两类成本','区分每次调用和每次成功所用的分母','提交成本计算表','说明两类成本的分母'],
  ['sew','面料与针法',other,'每人交回成衣和局部缝合录像','走针均匀且针法适合面料']
];
const plan={sourceFingerprint:fingerprint([]),totalMinutes:90,boundaries:'以课堂合成数据为准。',
  points:classes.map(([id,title,objective])=>({id,title,objective,sourceKind:'teacher-design',sourceNote:'教师自拟的课堂任务',
    difficulty:2,estimateMinutes:30,disposition:'required',prerequisiteIds:[]})),
  lessons:classes.map(([pid,,,work,criterion],i)=>({session:i+1,minutes:45,activities:[
    {kind:'explain',minutes:15,pointIds:[pid]},
    {kind:'practice',minutes:25,pointIds:[pid],evidence:work,rubric:{levels:[criterion]},
      ...(i?{}:{cases:math,teacherAnswer:solution,experiment:experiment(math[0]),assumption:'失败调用仍计费是教学假设。'})},
    {kind:'review',minutes:5,pointIds:[pid],evidence:work,criteria:criterion}
  ]}))};
const schedule={header:{minutesPerHour:45},teachingPlan:plan,schedule:classes.map(([,topic],i)=>({session:i+1,content:topic,hours:1,durationMinutes:45}))};
const design={title:'两类成本',lessonMeta:{lessonNumber:1},inClass:{phases:[
  {phase:'讲解',duration:15,teacherActions:'失败调用仍计费仅为课堂假设。'+synthetic},
  {phase:'纠错练习',duration:7,teacherActions:'典型误区是混淆分母。请改正错误分母。'},
  {phase:'对照实操',duration:8,studentActions:'学生提交计算表。',teacherAnswer:math.filter(c=>c.successes!==50).map(answer).join('\n')},
  {phase:'交互实验',duration:10,teacherActions:'采用双色标注两类分母。',studentActions:'学生拖动成功次数滑块，从0到100次。记录两类成本的变化。'},
  {phase:'验收',duration:5,evaluation:'能独立完成计算并正确解释分母即达标。'}]}};
const request=['请逐项核对整节教学设计。',
  '1. 核查45分钟总课时及25分钟实操是否落实。',
  '2. 列出三个计算案例的原始数据、计算过程及教师参考答案。',
  '3. 核查失败调用计费的教学假设及零成功时的处理规则。',
  '4. 核查典型误区、纠错活动、学员交付物和验收标准。',
  '5. 核查交互式实验的操作步骤及观察记录要求。',
  '6. 明确指出哪些内容已经写入教学设计正文，哪些仅存在于上游材料中，哪些仍然缺失。',
  '本轮只进行审核，不修改正文，不重新生成，不得自行补造已有内容。'].join('\n');
const register=()=>{for(const module of ['revision','design','material-intake-audit'])
  require('../src/main/ipc/v2/'+module+'.handlers').register(ipc,deps);};
register();
const call=(name,p)=>api.get('v2:'+name)(null,p);
let browser,page,providerCalls=0;
const checks=[],trace=[];
function ok(label,condition){assert(condition,label);checks.push(label);}
function savedArtifact(base,stage,type,content,lessonNumber){
  return {...base,stage,type,status:'confirmed',confirmed:true,content,metadata:lessonNumber?{lessonNumber}:{}};
}
let respond=()=>{throw Error('Unplanned model request');};
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({chatJson:async args=>{providerCalls++;return respond(args);}});
async function test(){
  const book=await db.createNotebook({name:'两节隔离课',minutesPerHour:45});
  const base={notebookId:book.id},scope={...base,stage:'design',lessonNumber:1};
  await ws.setRoot(db,dir);
  const prep=await db.createArtifact(savedArtifact(base,'material','course_context',{preparationHandoff:{
    fingerprint:fingerprint([]),planMode:'course',totalHours:2,hoursPerSession:1,minutesPerHour:45,
    materialDraft:'第一讲：'+synthetic+'\n第二讲：'+other+'。提交缝合记录。'}}));
  const course=await db.createArtifact(savedArtifact(base,'schedule','schedule_table',schedule));
  const item=await db.createArtifact({...scope,type:'design_doc',metadata:{lessonNumber:1},content:design});
  const second=await db.createArtifact({...scope,lessonNumber:2,type:'design_doc',metadata:{lessonNumber:2},content:{title:other}});
  // Compare persisted JSONB to persisted JSONB. PostgreSQL may reorder object keys on insert.
  const snapshots=async()=>Promise.all([item,second,prep].map(a=>db.getArtifactById(a.id)));
  const before=await snapshots();
  for (const [i,a] of [item,second,prep].entries())assert.deepEqual(before[i].content,a.content);
  const insertMatchesRead=[item,second,prep].map((a,i)=>version(a)===version(before[i]));
  const read=async p=>{const r=await call('revisionRead',p);assert(r.success,r.error);return r.data;};
  const view=await read(scope);
  const records=()=>db.getArtifactsByNotebook(book.id);
  const current=async()=>version(await db.getArtifactById(item.id));
  const first=readLessonBlueprint(await records(),[],1),next=readLessonBlueprint(await records(),[],2);
  ok('Scoped blueprint retains 45/25, rubric, three numeric cases and source digest',
    first.requirements.timing.total===45&&first.requirements.timing.practice===25&&first.requirements.cases.length===3&&
    !!first.requirements.tasks[1].standard.length&&first.requirements.version===view.evidence.version&&
    first.requirements.digest!==next.requirements.digest&&next.requirements.cases.length===0);
  const stages=['design','ppt','lecture','quiz','homework','video','report'];
  const handoff=async(stage,n)=>readHandoff(db,book,{...scope,stage,lessonNumber:n},'核对要求','');
  for(const stage of stages){
    const one=await handoff(stage,1),two=await handoff(stage,2);
    const bound=one.records.find(r=>r.type==='schedule_table');
    ok(stage+' reads only the selected lesson and shares the same stable requirements',
      !!bound&&bound.requirementsRevision===first.requirements.digest&&bound.requirements.caseCount===3&&
      bound.requirements.practiceMinutes===25&&!JSON.stringify(one).includes('缝制')&&!JSON.stringify(two).includes('2000分')&&one.key!==two.key);
  }
  const input={lectureScript:'学生根据面料选针法，再独立裁剪缝制样衣。',pptPages:[{title:'面料与针法',pageNumber:1,keyContent:['缝制样衣']}],
    lessonMeta:{lessonNumber:2,theoryHours:1},courseFactsText:JSON.stringify(next.lesson)};
  const mock=sample=>({chatJson:async({systemPrompt})=>{assert(!systemPrompt.includes('只有 80 分钟'));return sample;}});
  const homework=await service('homework').generateHomeworkFromLecture({...input,options:{taskCount:1},aiClient:mock({tasks:[
    {title:'缝制样衣',description:'根据量体记录选择合适面料。',type:'practice',deliverables:'每名学员交回自己缝制的样衣。',
      evaluationCriteria:['材质适宜','走针均匀','尺寸合适'],knowledgePoints:['面料与针法']}
  ]})});
  const quiz=await service('quiz').generateQuizFromPpt({...input,options:{totalQuestions:1},aiClient:mock({questions:[
    {stem:'指出这块面料的名称。',type:'single',sourcePageNumber:1,knowledgePoint:'面料与针法',correctAnswer:'A',options:[{key:'A',text:'棉'},{key:'B',text:'毛'}]}
  ]})});
  assert(homework.success,homework.error);assert(quiz.success,quiz.error);
  const q=await db.createArtifact(savedArtifact(base,'quiz','quiz_set',quiz.quizSet,2));
  const two={...scope,lessonNumber:2};
  const outcome=async()=> (await read(two)).alignment.fulfilment[0];
  ok('Actual normalized choice-only quiz leaves skill evidence missing',(await outcome()).state==='missing');
  const hw=await db.createArtifact(savedArtifact(base,'homework','homework_set',homework.homeworkSet,2));
  const actual=await outcome();
  ok('Homework deliverables and evaluationCriteria linked by a unique approved point',
    actual.state==='linked'&&actual.withCriteria.includes(hw.id+'/tasks/1'));
  const legacy={...hw,content:{tasks:[{...hw.content.tasks[0],generationLineage:{lessonNumber:2,references:[{part:{kind:'blueprint-lesson',lessonNumber:2,version:'older'}}]}}]}};
  const match=(a,p=plan)=>align(p,p.lessons[1],[a,q],next.version).fulfilment[0].state;
  ok('Former version does not fill a skill gap',match(legacy)==='unverified');
  const dupe={...plan,points:[...plan.points,{...plan.points[1],id:'s2'}]};
  ok('Same title on more than one goal stays unresolved',match(hw,dupe)==='unverified');
  const scratch=await db.createArtifact({...savedArtifact(base,'homework','homework_set',homework.homeworkSet,2),status:'draft',confirmed:false});
  ok('Newer draft cannot reuse superseded proof',(await outcome()).state==='unverified');
  const data={...scope,artifactId:item.id,version:view.version,basis:view.basis};
  respond=args=>{
    const body=JSON.parse(args.userPrompt);
    assert(!JSON.stringify(body).includes('缝制'));
    return '全部符合要求，正文没有滑块。internal.path';
  };
  const result=await call('revisionSuggest',{...data,mode:'question',instruction:request});
  assert(result.success,result.error);
  ok('Real IPC reports partial answers, independent recomputation, slider, step and six questions',
    result.data.checks.length===6&&result.data.coverage.cases.written===2&&result.data.coverage.cases.upstream===1&&
    result.data.coverage.pendingQuestions.includes(2)&&result.data.coverage.pendingQuestions.includes(5)&&
    result.data.reply.includes('25÷45≈55.56%')&&result.data.reply.includes('2000分÷50次=40分/次')&&
    result.data.reply.includes('滑块范围 · 已写入')&&!/全部符合|internal\.path/.test(result.data.reply));
  const mid=result.data.reply.split('成功50次｜')[1]?.split('成功0次｜')[0]||'';
  ok('Matching 80 and 0 case formulas do not substitute for the absent 50 case',
    mid.includes('调用算式 蓝图')&&!mid.includes('调用算式 正文')&&mid.includes('成功算式 蓝图'));
  const summary=result.data.reply.split('6. 来源对照').at(-1);
  ok('Source summary distinguishes specific cases and timing',
    summary.includes('成功50次的教师答案（蓝图）')&&summary.includes('实操25分钟')&&
    summary.includes('成功80次的教师答案')&&summary.includes('成功0次的教师答案'));
  ok('Read-only IPC did not write',view.version===await current());
  const uiCode=await compile(`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import Revision from './src/renderer/src/v2/workbench/RevisionReview.jsx';
    const api=Object.fromEntries(['revisionRead','revisionSuggest','revisionApply','understandTeacherRequest'].map(name=>
      [name+'V2',async p=>window.invokeFixture(name,p)]));
    createRoot(document.getElementById('root')).render(<Revision embedded api={api} {...window.testScope}/>);
  `);
  browser=await chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
  page=await browser.newPage({viewport:{width:1360,height:800}});
  page.setDefaultTimeout(7500);
  const network=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{network.push(r.request().resourceType());return r.abort();});
  await page.setContent('<div id="root"></div>');
  await page.evaluate(s=>{window.testScope=s;},scope);
  await page.exposeFunction('invokeFixture',async(name,p)=>{
    const r=await call(name,p);
    trace.push([name,p.mode||'-',r.success]);return r;
  });
  await page.addScriptTag({content:uiCode,type:'module'});
  const button=name=>page.getByRole('button',{name,exact:true});
  const field=page.locator('.revision-columns aside textarea').first();
  await page.locator('.revision-location').first().waitFor();
  await field.fill(request);
  assert(await button('起草整节修订').isDisabled());
  await button('先问助手').click();
  await page.getByText(/正文有完整教师答案 2 个/).waitFor();
  const text=await page.locator('.review-thread').innerText();
  ok('Vite renderer sent a question, cleared input and showed the real source split',!await field.inputValue()&&
    text.includes('仅上游有完整答案 1 个')&&text.includes('第 2、5 项')&&
    !text.includes('internal.path')&&!trace.some(t=>t[0]==='revisionApply')&&await current()===view.version);
  ok('Browser had no network and no runtime error',!errors.length&&!network.length);
  const pending=await handoff('ppt',1);
  await db.updateArtifact(course.id,{confirmed:false,status:'edited'});
  const stale=await handoff('ppt',1);
  ok('Unconfirmed blueprint invalidates dialogue and prevents stale write',stale.key!==pending.key&&
    !stale.records.some(r=>r.type==='schedule_table')&&!(await call('revisionApply',{...data,instruction:'调整标题',path:['title'],text:'旧版迟到'})).success);
  const after=await snapshots();
  assert.deepEqual(after,before);
  ok('Both original lesson records and preparation remained unchanged',
    await current()===view.version&&after.every((a,i)=>version(a)===version(before[i])));
  console.log(JSON.stringify({checks,trace,providerCalls,web,insertMatchesRead,reply:result.data.reply,mode:'offline-fixture'},null,2));
}
test().catch(async e=>{console.error(e);console.error(JSON.stringify({checks,trace}));
  if(page)console.error((await page.locator('body').innerText()).slice(0,1600));process.exitCode=1;
}).finally(async()=>{
  if(browser)await browser.close();
  await pg.closeAll();
  if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-transfer-local-'))fs.rmSync(dir,{recursive:true,force:true});
});
