'use strict';
const assert=require('node:assert/strict');
const {understand}=require('../src/main/services/teacher-understanding.service');
const {formatShares}=require('../src/main/services/prep-focus.service');
(async()=>{
 const courseMaterials=['实操 45 分钟，本课共 120 分钟。','实操时间待定，本课共 60 分钟。','其他课程实操 100 分钟'].map((text,i)=>({id:i+1,fileName:'课'+(i+1),text,tags:['content'],materialIntakeReview:{excluded:i===2}}));
 const db={listArtifacts:async()=>[],createArtifact:async()=>{},getNotebookById:async()=>({courseMaterials})};
 const provider={resolveProviderConfig:async()=>({}),createAiClientByConfig:()=>({chatAgent:async req=>{
   const input=JSON.parse(req.messages[1].content);
   assert.equal(input.passages.length,2);assert(input.history.includes('实操占比'));
   const id=name=>input.passages.find(p=>p.name===name).id;
   return {content:JSON.stringify({kind:'answer',reply:'请核对',practiceShares:[
     {lesson:'第1课',practice:{source:id('课1'),quote:'实操 45 分钟'},total:{source:id('课1'),quote:'本课共 120 分钟'}},
     {lesson:'第2课',practice:{source:id('课2'),quote:'实操 30 分钟'},total:{source:id('课2'),quote:'本课共 60 分钟'}}
   ]})};
 }})};
 const upload={id:7,fileName:'驭课测试-课堂调用记录.txt',kind:'其他',tags:[],
   text:['教师工作坊 · 课堂合成数据','45分钟零基础教师实操课','调用100次，成功80次，花费2000分。','先圈出分母','成功为零时无法计算'].join('\n')};
 const mixed=[upload,{id:8,fileName:'demo-cost.zip',text:'',tags:[]},
   {...upload,id:9,fileName:'课堂调用记录-样式.txt',tags:['style']},
   {...upload,id:10,fileName:'课堂调用记录-排除.txt',materialIntakeReview:{excluded:true}},
   {...upload,id:11,fileName:'02-课堂调用记录.txt',tags:[]}];
 const mixedDb={...db,getNotebookById:async()=>({courseMaterials:mixed})};
 for(const stage of require('../src/main/services/teacher-dialogue-policy').stages){
   let calls=0;
   const model={...provider,createAiClientByConfig:()=>({chatAgent:async req=>{
     const payload=JSON.parse(req.messages[1].content);
     assert.equal(payload.passages.length,5,stage);
     assert(payload.passages.every(p=>p.usage && p.name===upload.fileName),stage);
     assert(payload.passages.some(p=>p.text.includes('2000分')));
     return {content:JSON.stringify(++calls===1?{kind:'clarify',reply:'未找到记录'}:{kind:'edit',reply:'我理解您希望按100次调用和80次成功补充算例。'})};
   }})};
   const turn=await understand(mixedDb,{notebookId:1,stage,lessonNumber:1,instruction:'请重新阅读刚上传的课堂调用记录，补充计算示例。'},model);
   const orphan=await understand(mixedDb,{notebookId:1,stage,lessonNumber:1,instruction:'同意，按上述要求执行'},
     {...provider,createAiClientByConfig:()=>({chatAgent:async()=>({content:JSON.stringify({kind:'approve',reply:'我将更新'})})})});
   let tries=0;
   const repeated=await understand(mixedDb,{notebookId:1,stage,lessonNumber:1,instruction:'请补全遗漏的计算过程和教师答案'},
     {...provider,createAiClientByConfig:()=>({chatAgent:async()=>({content:JSON.stringify(++tries===1?{kind:'approve',reply:'好的'}:{kind:'edit',reply:'我理解您希望补全算式。'})})})});
   assert.equal(repeated.kind,'edit');assert.equal(tries,2);
   assert.equal(orphan.kind,'clarify');assert.match(orphan.reply,/未写入/);
   assert.equal(turn.kind,'edit');assert.equal(turn.contextReceipt.excerptCount,5);
 }
 assert.deepEqual(upload.tags,[]);
 assert.equal(require('../src/main/services/prep-focus.service').prepPassages([upload],'其他问题','').length,0);
 console.log('PASS mixed upload across 11 stages, provisional source, lesson scope and edit recovery');
 const result=await understand(db,{notebookId:1,stage:'prep',instruction:'在哪里呢',history:'第1和第2课的实操占比'},provider);
 assert.match(result.reply,/第1课：实操 45 分钟，本课共 120 分钟，实操占比 37.5%/);
 assert.match(result.reply,/第2课：本课共 60 分钟，占比待核实/);
 assert(!result.reply.includes('50%'));assert(!result.reply.includes('截图'));
 assert.match(formatShares([{lesson:'未知'}],[]),/缺少/);
 const table=[{id:1,name:'课表',locator:'表',text:'27–42（15 分钟）专家实作，42–55（13 分钟）个人实作，全课60 分钟'}];
 const span=quote=>({source:1,quote});const a=span('27–42（15 分钟）专家实作'),b=span('42–55（13 分钟）个人实作'),t=span('全课60 分钟');
 assert.match(formatShares([{lesson:'第二课',practice:[a,b],total:t}],table),/46.7%/);
 assert.match(formatShares([{lesson:'第二课',practice:[a,a],total:t}],table),/待核实/);
 console.log('PASS follow-up, two lessons, excerpt verification, excluded source, calculated and unknown shares');
})().catch(e=>{console.error(e);process.exitCode=1});
