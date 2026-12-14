'use strict';
const assert=require('node:assert/strict');
const {understand}=require('../src/main/services/teacher-understanding.service');
const records=[
  {id:1,type:'course_context',confirmed:true,content:{preparationHandoff:{boundaries:'保留已确认的60秒口播'}}},
  {id:2,type:'schedule_table',confirmed:true,content:{schedule:[{session:1,title:'范围卡'},{session:2,title:'其他课次'}]}},
  {id:3,type:'design_doc',confirmed:true,metadata:{lessonNumber:1},content:{objective:'核对范围'}},
  {id:4,type:'design_doc',confirmed:true,metadata:{lessonNumber:2},content:{objective:'其他课次'}},
];
const db={createArtifact:async()=>{},getNotebookById:async()=>({courseMaterials:[]}),listArtifacts:async({type})=>records.filter(a=>a.type===type)};
const scope={notebookId:8,stage:'ppt',lessonNumber:1,instruction:'按要求调整本页'};
let calls=0;
const provider={resolveProviderConfig:async()=>({}),createAiClientByConfig:()=>({lastMeta:{tokensIn:122,tokensOut:19},chatAgent:async ({messages})=>{
  calls++;const upstream=JSON.parse(messages[1].content).confirmedUpstream;
  assert.deepEqual(upstream.map(r=>r.id),[1,2,3]);
  assert.match(JSON.stringify(upstream),/60秒口播/);assert.doesNotMatch(JSON.stringify(upstream),/其他课次/);
  return {content:JSON.stringify({kind:'edit',reply:'仅调整本页'})};
}})};
(async()=>{
const first=await understand(db,scope,provider);
assert.equal(first.contextReceipt.inputTokens,122);
assert.deepEqual(await understand(db,{...scope,checkHandoff:first.handoffKey},provider),{current:true});
records[2].content.objective='更新后的范围';
await assert.rejects(()=>understand(db,{...scope,checkHandoff:first.handoffKey},provider),/上游资料发生变化/);
assert.equal(calls,1);
const {readHandoff}=require('../src/main/services/confirmed-handoff.service');
const legacy={id:91,type:'course_context',confirmed:true,content:{preparationHandoff:{minutes:45,totalHours:1,planMode:'course'}}};
const body='导入背景'.repeat(600)+'\n|导入（5分钟）|案例|\n|讲解（10分钟）|2000÷80=25|\n|实操练习（25分钟）|教师参考答案：2000÷50=40，0次成功不可计算|\n|验收（5分钟）|复算|';
const signed={id:93,type:'teacher_conversation_turn',content:{phase:'prep',confirmedId:91,status:'ready',result:{materialDraft:body}},
 metadata:{confirmation:{handoff:{courseId:8,stage:'prep',targetId:91,sourceTurn:93,targetVersion:require('../src/main/services/artifact-revision.service').version(legacy)}}}};
const legacyDb={listArtifacts:async({type})=>[legacy,signed].filter(row=>row.type===type)};
const review=async()=>JSON.stringify((await readHandoff(legacyDb,{courseMaterials:[]},{stage:'blueprint',notebookId:8},'核查实操占比和算例','')).records);
assert.match(await review(),/55\.56%/);assert.match(await review(),/2000÷50=40/);assert.match(await review(),/0次成功不可计算/);
signed.metadata.confirmation.handoff.targetVersion='stale';
assert.doesNotMatch(await review(),/2000÷50/);
legacy.content.preparationHandoff.materialDraft=body;
assert.match(await review(),/2000÷50=40/);
console.log('PASS confirmed preparation table, long body, version-matched legacy fallback and stale rejection');
console.log('PASS confirmed constraints and lesson scope; version readback and stale approval; one model call');
})().catch(e=>{console.error(e);process.exitCode=1});
