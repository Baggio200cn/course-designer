'use strict';
const a=require('node:assert/strict');
const {understand}=require('../src/main/services/teacher-understanding.service');
const stages=require('../src/main/services/teacher-dialogue-policy').stages;
const records=[];
const db={getNotebookById:id=>({id,courseMaterials:[]}),listArtifacts:p=>records.filter(r=>r.notebookId===p.notebookId&&r.type===p.type),
 createArtifact:item=>records.push({...item,id:records.length+1})};
let seen;
const provider=kind=>({resolveProviderConfig:()=>({}),createAiClientByConfig:()=>({
 chatAgent:async input=>{seen=JSON.parse(input.messages.at(-1).content).priorDiscussion.research;return {content:JSON.stringify({kind,reply:'请核对活动要求。'})}}
})});
(async()=>{
 for(const stage of stages){
  const q={notebookId:11,stage,lessonNumber:1,reviewTarget:['v1'],instruction:'请修改活动，必须保留独立成果'};
  const result=await understand(db,q,provider('edit'));a.equal(result.kind,'edit');a.ok(result.agreement);
  const check={...q,checkHandoff:result.handoffKey,agreement:result.agreement,originalInstruction:q.instruction,summary:result.reply};
  await understand(db,check,{});
  const pause=await understand(db,{...q,instruction:'先别改，暂停'},{});a.ok(pause.discardPending);
  await a.rejects(understand(db,check,{}),/变化/);
  await understand(db,{...q,instruction:'为什么？'},provider('answer'));a.ok(seen.records.some(r=>r.decision.includes('独立成果')));
  await understand(db,{...q,lessonNumber:2,instruction:'为什么？'},provider('answer'));a.equal(seen.records.length,0);
 }
 a.ok(records.every(r=>r.type==='teacher_assistant_discussion'));
 console.log('PASS discussion artifacts only, pause revokes stale agreement, distinct lessons',Array.from(stages));
})().catch(e=>{console.error(e);process.exitCode=1});
