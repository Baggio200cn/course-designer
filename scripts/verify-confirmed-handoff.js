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
console.log('PASS confirmed constraints and lesson scope; version readback and stale approval; one model call');
})().catch(e=>{console.error(e);process.exitCode=1});
