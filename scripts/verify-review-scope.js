'use strict';
// No provider, teacher data or production storage.
const assert=require('node:assert/strict');
const {project,sourceMeta}=require('../src/main/services/review-scope.service');
const {makeIndex}=require('../src/main/services/review-index.service');
const {audit}=require('../src/main/services/revision-audit.service');
const {calculationReport}=require('../src/main/services/review-calculation.service');
const prep={state:'已确认',version:'pp',text:'第1节：学生提交木板。\n第2节：学生提交织物。\n活动一：先打版。\n活动二：再裁剪。'};
const text='第1节：学生提交木板。第2节：学生提交布样。';
const request={stage:'design',lessonNumber:2,instruction:'核查第2节学员交付物。'};
const blueprintEvidence={state:'ready',version:'bp',lessons:[
 {session:1,activities:[{task:'只做木板。',cases:[{attempts:90,successes:80,costFen:900}]}]},
 {session:2,activities:[{task:'学生提交织物。',cases:[{attempts:80,successes:20,costFen:160}]}]}]};
const spec={notebookId:201,prep,fields:[{label:'原稿',text}],request,blueprintEvidence};
const view=project(spec);
const idx=makeIndex(view.fields,view.prep,view.blueprintEvidence,'cur','当前正文',view);
assert(!JSON.stringify(idx.rows).includes('木板'));
for(const f of idx.fragments){
  assert(idx.verify(f));
  assert.equal(f.lessonNumber,2);
  assert(f.origin&&f.courseKey&&f.version&&f.digest);
  if(f.source==='current')assert.equal(text.slice(f.start,f.end),f.quote);
  if(f.source==='prep')assert.equal(prep.text.slice(f.start,f.end),f.quote);
  for(const prop of ['courseKey','activityKey','lessonNumber','activity','origin','chapter','version'])
    assert(!idx.verify({...f,[prop]:'wrong'}));
}
const math=calculationReport(idx,blueprintEvidence);
assert.equal(math.count,1);
assert(!math.lines.join('').includes('900分'));
const source={lessons:[{session:2,activities:[{id:'runA',task:'test'}]}]};
const meta=sourceMeta(source,['lessons',0,'activities',0,'task']);
assert.equal(meta.lessonNumber,2);assert(meta.activity===1&&meta.activityKey);
const swapped=project({...spec,notebookId:301,prep:{...prep,notebookId:201},blueprintEvidence:{...blueprintEvidence,notebookId:201}});
assert(!swapped.prep.text&&swapped.blueprintEvidence.state!=='ready');
assert.notEqual(swapped.meta.courseKey,view.meta.courseKey);
const cut=project({...spec,request:{...request,instruction:'检查第二节活动二的交付。'}});
assert(cut.prep.text.includes('裁剪')&&!/打版|木板/.test(cut.prep.text));
const chapter=project({...spec,request:{...request,instruction:'检查第二章第二节交付。'},
  prep:{...prep,text:'第一章第二节 学生提交木板。\n第二章第二节 学生提交织物。'}});
assert(!chapter.prep.text.includes('木板')&&chapter.prep.text.includes('织物'));
(async()=>{
 let calls=0;
 const client={chatJson:async({userPrompt})=>{calls++;assert(!/木板|900分|隔离文字/.test(userPrompt));return '已审核';}};
 const res=await audit(client,{...spec,...request,previousAnswer:'第一节木板',findings:[{detail:'第1节木板'}],screenshotObservation:'隔离文字'});
 assert.equal(calls,1);assert(!res.reply.includes('木板'));assert(res.reply.includes('织物'));
 const blocked=await audit(client,{...spec,...request,instruction:'查第一节作业。'});
 assert.equal(calls,1);assert(blocked.pending&&blocked.coverage.segments===0);
 console.log('PASS scope, offsets, tamper rejection, course isolation, chapter, activity, calculations, prompts and no-call mismatch');
})().catch(e=>{console.error(e);process.exitCode=1;});
