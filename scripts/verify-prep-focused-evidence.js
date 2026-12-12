'use strict';
const assert=require('node:assert/strict');
const {understand}=require('../src/main/services/teacher-understanding.service');
const {formatShares}=require('../src/main/services/prep-focus.service');
(async()=>{
 const courseMaterials=['实操 45 分钟，本课共 120 分钟。','实操时间待定，本课共 60 分钟。','其他课程实操 100 分钟'].map((text,i)=>({id:i+1,fileName:'课'+(i+1),text,tags:['content'],materialIntakeReview:{excluded:i===2}}));
 const db={getNotebookById:async()=>({courseMaterials})};
 const provider={resolveProviderConfig:async()=>({}),createAiClientByConfig:()=>({chatAgent:async req=>{
   const input=JSON.parse(req.messages[1].content);
   assert.equal(input.passages.length,2);assert(input.history.includes('实操占比'));
   const id=name=>input.passages.find(p=>p.name===name).id;
   return {content:JSON.stringify({kind:'answer',reply:'请核对',practiceShares:[
     {lesson:'第1课',practice:{source:id('课1'),quote:'实操 45 分钟'},total:{source:id('课1'),quote:'本课共 120 分钟'}},
     {lesson:'第2课',practice:{source:id('课2'),quote:'实操 30 分钟'},total:{source:id('课2'),quote:'本课共 60 分钟'}}
   ]})};
 }})};
 const result=await understand(db,{notebookId:1,stage:'prep',instruction:'在哪里呢',history:'第1和第2课的实操占比'},provider);
 assert.match(result.reply,/第1课：实操 45 分钟，本课共 120 分钟，实操占比 37.5%/);
 assert.match(result.reply,/第2课：本课共 60 分钟，占比待核实/);
 assert(!result.reply.includes('50%'));assert(!result.reply.includes('截图'));
 assert.match(formatShares([{lesson:'未知'}],[]),/缺少/);
 console.log('PASS follow-up, two lessons, excerpt verification, excluded source, calculated and unknown shares');
})().catch(e=>{console.error(e);process.exitCode=1});
