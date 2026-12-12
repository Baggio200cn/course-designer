'use strict';
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const store=require('../src/main/database/db-pg');
const {understand}=require('../src/main/services/teacher-understanding.service');
(async()=>{
 const db=store.fromTenant('discussion-recall-fixture');
 const nb=await db.createNotebook({name:'备课历史核查',courseMaterials:[{id:'doc2',fileName:'第2课.md',text:'第2课用审阅回单复验',tags:['content']}]});
 const scope={stage:'prep',notebookId:nb.id};
 await db.createArtifact({notebookId:nb.id,type:'teacher_conversation_turn',stage:'material',
   content:{phase:'prep',status:'ready',message:'第1课用范围卡',result:{reply:'已整理为初稿'}}});
 await db.createArtifact({notebookId:nb.id,type:'course_context',confirmed:true,content:{preparationHandoff:{goal:'完成可复核的课节设计',boundaries:'只做两课，共四学时'}}});
 const send=(db,text,check)=>understand(db,{...scope,instruction:text},{resolveProviderConfig:async()=>({}),createAiClientByConfig:()=>({
  chatAgent:async q=>{check(JSON.parse(q.messages[1].content));return {content:JSON.stringify({kind:'answer',reply:'保留原有要求'})};}
 })});
 await send(db,'第二课评审采用D表',()=>{});
 const reopened=store.fromTenant('discussion-recall-fixture');
 await send(reopened,'之前我不是已经和你讲过了吗，请你自己去核查',q=>{
  assert.match(JSON.stringify(q.priorDiscussion),/第1课用范围卡/);
  assert.match(JSON.stringify(q.priorDiscussion),/第二课评审采用D表/);
  assert.match(JSON.stringify(q.confirmedUpstream),/只做两课，共四学时/);
  assert.match(JSON.stringify(q.passages),/第2课用审阅回单复验/);
 });
 let calls=0;
 const corrected=await understand(reopened,{...scope,instruction:'请自行核查'},{resolveProviderConfig:async()=>({}),createAiClientByConfig:()=>({chatAgent:async q=>{
   calls++;
   if(calls===1)return {content:JSON.stringify({kind:'clarify',reply:'请重述两课内容'})};
   const evidence=JSON.parse(q.messages[1].content);
   assert.match(JSON.stringify(evidence.confirmed),/共四学时/);
   return {content:JSON.stringify({kind:'answer',reply:'已确认共四学时。第一课用范围卡，第二课用审阅回单。'})};
 }})});
 assert.equal(calls,2);assert.equal(corrected.kind,'answer');assert.match(corrected.reply,/范围卡/);
 for(const stage of require('../src/main/services/teacher-dialogue-policy').stages){
   await understand(reopened,{notebookId:nb.id,lessonNumber:2,stage,instruction:'请核查审阅回单的教材出处'},
     {resolveProviderConfig:async()=>({}),createAiClientByConfig:()=>({chatAgent:async q=>{
       const input=JSON.parse(q.messages[1].content);
       assert.match(JSON.stringify(input.passages),/第2课用审阅回单复验/,stage);
       return {content:JSON.stringify({kind:'answer',reply:'第2课教材有记录。'})};
     }})});
 }
 await understand(reopened,{notebookId:nb.id,lessonNumber:1,stage:'ppt',instruction:'请核查审阅回单'},
   {resolveProviderConfig:async()=>({}),createAiClientByConfig:()=>({chatAgent:async q=>{
     assert.equal(JSON.parse(q.messages[1].content).passages.length,0,'other lesson must stay out');
     return {content:JSON.stringify({kind:'answer',reply:'本节未查到依据。'})};
   }})});
 console.log('PASS all stage evidence lookup and cross-lesson isolation');
 console.log('PASS reload without client history: earlier draft, discussion, confirmed preparation and textbook');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>require('../src/main/database/pg/client').closeAll());
