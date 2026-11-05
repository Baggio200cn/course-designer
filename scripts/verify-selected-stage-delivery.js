'use strict';
const assert=require('node:assert/strict');
const JSZip=require('jszip');
process.env.YUKE_PG_URL='pglite://memory';
const Pg=require('../src/main/database/db-pg');
const {readStageUnits}=require('../src/main/services/stage-unit-review.service');
const {exportSelected,prepareSelectedDrafts}=require('../src/main/services/stage-selected-delivery.service');
async function run(){
 const db=Pg.fromTenant('isolated-stage-delivery');
 const {id:notebookId}=await db.createNotebook({name:'CWC 批量验证'});
 const type={design:'design_doc',lecture:'lecture_final',ppt:'ppt_outline',quiz:'quiz_set',homework:'homework_set',schedule:'schedule_table'};
 const seed=(stage,n,content)=>db.createArtifact({notebookId,type:type[stage],stage,status:'confirmed',confirmed:true,metadata:{lessonNumber:n,topic:'选型'+n},content});
 await seed('schedule',0,{schedule:[1,2,3,4,5].map(n=>({session:n,topic:'选型'+n,theoryHours:1}))});
 const quiz=n=>({metadata:{lessonNumber:n},questions:[{type:'single',stem:'第'+n+'节要判断哪项约束？',options:[{key:'A',text:'预算'},{key:'B',text:'颜色'}],correctAnswer:'A',explanation:'教师专属解析'+n}]});
 for(const n of [1,2,3,4,5]){
  await seed('design',n,{lessonMeta:{lessonNumber:n},keyPoints:['质量和成本']});
  await seed('ppt',n,{lessonContext:{lessonNumber:n},pptPages:[{id:'p1',title:'比较',keyContent:['预算与时延']}]});
  if(n!==5)await seed('lecture',n,{finalScript:'同学们，请比较两个配置的成本、时延与质量，再向客户解释哪项预算限制会影响试点选择。'.repeat(4),lessonMeta:{lessonNumber:n}});
  if(n<4)await seed('quiz',n,quiz(n));
 }
 const rows=(await readStageUnits(db,{notebookId,stage:'quiz'})).lessons;
 const pick=n=>{const {lessonNumber,version,sourceVersion,artifactId}=rows.find(r=>r.lessonNumber===n);return {lessonNumber,version,sourceVersion,artifactId};};
 const prep=await prepareSelectedDrafts(db,{notebookId,stage:'quiz',selection:[pick(1),pick(4),pick(5)]});
 assert.deepEqual(prep.items.map(x=>x.lessonNumber),[4]);assert.deepEqual(prep.skipped.map(x=>x.lessonNumber),[1,5]);
 const pack=await exportSelected(db,{notebookId,stage:'quiz',selection:[pick(3),pick(1),{...pick(2),sourceVersion:'old'}]});
 assert.deepEqual(pack.exported,[3,1]);assert.equal(pack.skipped[0].lessonNumber,2);
 const zip=await JSZip.loadAsync(pack.base64,{base64:true});
 assert.ok(zip.file('第3节/教师课堂互动.html'));assert.ok(!zip.file('第2节/学生题卷.txt'));
 assert.doesNotMatch(await zip.file('第1节/学生题卷.txt').async('string'),/教师专属解析/);
 assert.match(await zip.file('第1节/教师答案与解析.txt').async('string'),/教师专属解析1/);
 assert.match(await zip.file('未输出课次.txt').async('string'),/第2节/);
 await assert.rejects(()=>exportSelected(db,{notebookId,stage:'quiz',selection:[pick(1),pick(1)]}),/重复/);
 const {HANDLERS}=require('../src/main/ipc/_invoke');
 const handlers=new Map(),called=[]; let queued;
 require('../src/main/ipc/v2/batch-run.handlers').register({handle:(n,h)=>handlers.set(n,h)},()=>({db}));
 global.__yukeJobs={enabled:true,latest:async()=>null,enqueue:async input=>{queued=input;return {job:{id:101,payload:input.payload},reused:false};}};
 HANDLERS.set('v2:quizLessonBatchStep',async(_,p)=>{
   called.push(p.lessonNumber);
   await db.createArtifact({notebookId,type:type.quiz,stage:'quiz',status:'draft',confirmed:false,
     metadata:{lessonNumber:p.lessonNumber},content:quiz(p.lessonNumber)});
   return {success:true,data:{ok:true}};
 });
 const start=await handlers.get('v2:batchRunStart')({}, {notebookId,stage:'quiz',selection:[pick(1),pick(4),pick(5)]});
 assert.equal(start.data.runId,101);assert.deepEqual(queued.payload.items.map(i=>i.lessonNumber),[4]);
 const exec=await handlers.get('v2:batchRun')({},queued.payload);
 assert.deepEqual(exec.data.done,[4]);assert.deepEqual(called,[4]);
 const stale=await handlers.get('v2:batchRun')({},queued.payload);
 assert.equal(stale.data.failed.length,1);assert.deepEqual(called,[4],'old queued draft cannot regenerate completed work');
 delete global.__yukeJobs;
 console.log('PASS: five lessons; only chosen eligible missing lesson generated; confirmed ZIP selection, stale exclusion, student/teacher separation verified.');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>Pg.closeAll());
