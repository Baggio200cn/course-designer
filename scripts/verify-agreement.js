'use strict';
const assert=require('node:assert/strict');
const policy=require('../src/main/services/review-agreement.service');
const execution=require('../src/main/services/teacher-execution.service');
const {understand}=require('../src/main/services/teacher-understanding.service');
const records=[];
const db={
  getNotebookById:id=>({id,courseMaterials:[]}),
  listArtifacts:p=>records.filter(a=>a.notebookId===p.notebookId&&a.type===p.type),
  createArtifact:a=>records.push({...a,id:records.length+1})
};
const provider=kind=>({resolveProviderConfig:()=>({}),createAiClientByConfig:()=>({
  chatAgent:async()=>({content:JSON.stringify({kind,reply:'只修订活动一，保留25分钟实操。'})})
})});
(async()=>{
  for (const t of ['只进行审核，不修改正文','请只读核对','请勿修改正文，只需分析','仅检查课时','不要重新生成','禁止改稿'])assert(policy.explicitRead(t),t);
  for (const t of ['请改活动一，保留课时','只修改第4镜，不动口播','列出四道题','更新课稿，不修改课时'])assert(!policy.explicitRead(t),t);
  for (const t of ['请为测试班客户经理准备一节核对原文并填写验收记录的课，仅用已上传的合成教学材料，45分钟。',
    '请备一堂分析唐诗意象的公开课。','给美术班设计一节评价构图的课。','请为一班规划两节讨论文本依据的阅读课。','帮我准备一份核算成本的教案。']) {
    assert(!policy.explicitRead(t),t);
    assert(require('../src/shared/teacher-turn-policy').discussionOnly({mode:'question',instruction:t}));
  }
  for (const t of ['请核对我准备的一节阅读课。','准备一节核对记录的课是否合理？','暂缓准备一节核对原文的课，先提建议。',
    '请为测试班准备一节核对凭证的课，先不改稿。','请为测试班准备一节核对数据的课，本轮只审核。',
    '请检查已准备的课程。','请为一班核查一节课的计算依据。','先分析课程需求，再考虑准备一节复算成本的课。',
    '请准备一节核对账单的课，等我确认后再动笔。','请准备一节核对原文的课。请先分析风险。']) assert(policy.explicitRead(t),t);
  const p={notebookId:1,stage:'design',lessonNumber:2,reviewTarget:['version1','page1'],instruction:'修订活动一，保留25分钟实操。'};
  const plan=await understand(db,p,provider('edit'));
  const check={...p,checkHandoff:plan.handoffKey,agreement:plan.agreement,originalInstruction:p.instruction,summary:plan.reply};
  const current=async patch=>understand(db,{...check,...patch},{});
  assert.equal((await current()).current,true);
  for(const patch of [{notebookId:2},{stage:'lecture'},{lessonNumber:3},{reviewTarget:['v2']},{pageNumber:4},{summary:'删除保留项'},{originalInstruction:'扩大范围'}]){
    await assert.rejects(current(patch),/变化|核对/);
  }
  for(const instruction of ['只检查，不修改正文','可以，但删去时间限制']){
    const r=await understand(db,{...p,instruction,pending:plan.reply},provider('approve'));
    assert.notEqual(r.kind,'approve');
  }
  await understand(db,{...p,instruction:'只修改活动二'},provider('edit'));
  await assert.rejects(current(),/变化/);
  const log=records[0].content.handoff;
  assert(log.keep.includes('保留25分钟实操'));assert.equal(log.budget.paidAuthorization,false);
  const changes=[{path:['page',1],text:'订正'}];
  const a={...p,artifactId:4,version:'abc',basis:'依据',operationId:'write-test-id',generated:true,accepted:true};
  a.offer=policy.offer(a,changes);
  policy.checkOffer(a,changes);
  for(const patch of [{accepted:false},{basis:'新依据'},{notebookId:2},{version:'def'},{offer:null},{instruction:'只核对'}])
    assert.throws(()=>policy.checkOffer({...a,...patch},changes),/候选/);
  assert.throws(()=>policy.checkOffer(a,[{...changes[0],text:'另一项'}]),/候选/);
  const legacy={...a,offer:null};
  assert.equal(execution.operation(legacy,changes).request,execution.hash([p.notebookId,4,'abc','依据','design',2,changes.map(x=>[x.path,x.text])]));
  let running=0,max=0;
  const work=()=>execution.serialize(db,1,async()=>{
    running++;max=Math.max(max,running);
    await new Promise(r=>setImmediate(r));running--;
  });
  await Promise.all([work(),work(),work()]);
  await assert.rejects(execution.serialize(db,1,async()=>{throw Error('timeout');}),/timeout/);
  await work();assert.equal(max,1);
  console.log('PASS teacher consent tied to lesson, page, scope, content, prior version and upstream; no grant via question or amended yes; queue recovers');
})().catch(e=>{console.error(e);process.exitCode=1;});
