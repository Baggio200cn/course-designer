'use strict';
const a=require('node:assert/strict');
const {understand}=require('../src/main/services/teacher-understanding.service');
const stages=require('../src/main/services/teacher-dialogue-policy').stages;
const records=[];
const db={getNotebookById:id=>({id,courseMaterials:[]}),listArtifacts:p=>records.filter(r=>r.notebookId===p.notebookId&&r.type===p.type),
 createArtifact:item=>records.push({...item,id:records.length+1})};
let seen;
const provider=(kind,reply='请核对活动要求。')=>({resolveProviderConfig:()=>({}),createAiClientByConfig:()=>({
 chatAgent:async input=>{seen=JSON.parse(input.messages.at(-1).content).priorDiscussion.research;return {content:JSON.stringify({kind,reply})}}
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
 const ask=(instruction,kind='edit',reply,lessonNumber=1)=>understand(db,{notebookId:42,stage:'homework',lessonNumber,instruction,reviewTarget:['v1']},provider(kind,reply));
 const fit=await ask('请把练习改成独立裁剪，评分标准保持原样。');
 a.deepEqual(fit.agreement.keep,['评分标准保持原样']);
 const scoped='第一节补充客户交接记录，第二节只供参考，别改第二节。';
 const target=await ask(scoped);
 a.equal(target.kind,'edit');a.ok(target.agreement.keep.includes('别改第二节'));
 a.equal((await ask(scoped,'edit',undefined,2)).kind,'clarify');
 a.equal((await ask('第3节保持原样，第1节更新考核表。')).kind,'edit');
 a.equal((await ask('第一节补充记录，第一节不改。')).kind,'clarify');
 for(const input of ['把独立裁剪改为只做选择题，仍认定独立裁剪达标。','仅凭笔试认定独立装配达标。']){
   const result=await ask(input,'answer','只要选对答案就能认定独立操作达标。');
   a.match(result.reply,/无法认定/);a.ok(!result.agreement);
 }
 for(const input of ['独立裁剪照常考核，另加选择题。','请补充选择题，仅考查术语识别。'])
   a.equal((await ask(input)).kind,'edit');
 a.equal((await ask('只用选择题判断术语识别是否达标。','answer','仅判断术语识别。')).kind,'answer');
 const newScope='第一节增加交接表，第二节仅供查阅，不要改第二节。';
 a.equal((await ask(newScope)).kind,'edit');
 a.equal((await ask(newScope,'edit',undefined,2)).kind,'clarify');
 a.ok((await ask('把练习换成分组测量，评分细则照旧。')).agreement.keep.includes('评分细则照旧'));
 a.match((await ask('把独立焊接换成判断题，仍算独立焊接合格。','answer','只要选对答案就能认定独立焊接达标。')).reply,/无法认定/);
 a.equal((await ask('选择题能证明学生认识工具名称吗？','answer','可以检查工具名称识别。')).kind,'answer');
 console.log('PASS lesson, criteria and performance evidence controls');
 a.ok(records.every(r=>r.type==='teacher_assistant_discussion'));
 console.log('PASS discussion artifacts only, pause revokes stale agreement, distinct lessons',Array.from(stages));
})().catch(e=>{console.error(e);process.exitCode=1});
