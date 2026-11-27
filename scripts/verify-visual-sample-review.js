'use strict';
const assert = require('node:assert/strict');
const {createHash}=require('node:crypto');
const {worldFingerprint}=require('../src/main/services/visual-world.service');
const {review,allowBatch} = require('../src/main/services/visual-sample-review.service');

async function run() {
  let state = {};
  const artifacts = [];
  const db = {
    listArtifacts:async()=>artifacts,
    getWorkflowState:async()=>state,
    upsertWorkflowState:async(id, patch, expected)=>{
      for (const [field,value] of Object.entries(expected)) assert.deepEqual(state[field],value);
      state = {...state,...patch};
    }
  };
  const lessons = [1,2,3].map(session=>({session}));
  const gradePlans = ['小学','初中','高中'].map(level=>({level,goal:level+'目标'}));
  const content = {schedule:lessons,teachingPlan:{lessons,gradePlans}};
  const pages = lessons.map(lesson=>({_lessonNumber:lesson.session}));
  const read = ()=>review(db,1,{action:'read'});
  const save = async (action,extra)=>{
    const latest = await read();
    return review(db,1,{action,reviewVersion:latest.reviewVersion,binding:latest.binding,...extra});
  };
  assert.equal((await read()).applicable,false);
  await allowBatch(db,1,pages);
  artifacts.push({id:1,type:'teacher_conversation_turn',content:{phase:'blueprint',status:'ready',result:{schedule:content}}});
  await save('direction',{direction:'按学段选场景'});
  await assert.rejects(allowBatch(db,1,pages),/蓝图/);
  artifacts.push({id:2,type:'schedule_table',confirmed:true,content});
  for (const {session} of lessons) artifacts.push({id:2+session,type:'ppt_outline',metadata:{lessonNumber:session},
    content:{pages:[{id:'page'+session,title:'图文整页',keyContent:['学习任务'],pageNumber:1,imagePath:'/tmp/'+session+'.png'}]}});
  const original = await read();
  assert.equal(original.choices.length,3);
  assert.deepEqual(original.choices[0].page.keyContent,['学习任务']);
  for (const [i,choice] of original.choices.entries()) {
    await assert.rejects(allowBatch(db,1,[pages[i]]),new RegExp(choice.level));
    await save('sample',{key:choice.key,direction:'按学段选场景'});
    await allowBatch(db,1,[pages[i]]);
    if (i<2) await assert.rejects(allowBatch(db,1,pages));
  }
  await allowBatch(db,1,pages);
  await assert.rejects(review(db,1,{action:'direction',binding:original.binding,reviewVersion:original.reviewVersion,direction:'覆盖旧记录'}),/已更新/);
  artifacts[2].content.pages[0].keyContent=['已修改的学习任务'];
  await assert.rejects(allowBatch(db,1,pages),/小学/);
  await allowBatch(db,1,pages.slice(1));
  await save('direction',{direction:'新方向'});
  assert.deepEqual((await read()).approved,{'小学':false,'初中':false,'高中':false});
  // Persisted directions survive reference/world changes; rendered sample approvals do not.
  const confirmedDirection = state.visualSampleReview.direction;
  state.pptExternalReferences=[{purpose:'style',confirmed:true,courseTheme:{background:'#ffffff'}}];
  state.visualWorld={mode:'course',anchors:[{term:'实验台',kind:'实物'}]};
  const newRefs = await read();
  assert.equal(newRefs.direction,confirmedDirection);
  assert.equal(newRefs.directionNeedsConfirmation,false);
  assert.deepEqual(newRefs.approved,{'小学':false,'初中':false,'高中':false});
  await assert.rejects(allowBatch(db,1,pages),/小学/);
  await save('sample',{key:newRefs.choices[0].key,direction:confirmedDirection});
  assert.equal((await read()).direction,confirmedDirection);
  await allowBatch(db,1,[pages[0]]);

  // Exact legacy binding proves a real prior direction action and may be upgraded
  // on the next explicit sample adoption, without creating approvals on read.
  delete state.visualSampleReview.directionBinding;
  const exactLegacy=JSON.parse(JSON.stringify(state.visualSampleReview));
  assert.equal((await read()).direction,confirmedDirection);
  assert.deepEqual(state.visualSampleReview,exactLegacy);
  await save('sample',{key:(await read()).choices[1].key,direction:confirmedDirection});
  assert.ok(state.visualSampleReview.directionBinding);

  // A changed plan invalidates direction and samples. Old text is a visible draft only.
  const priorDirectionRecord=JSON.parse(JSON.stringify(state.visualSampleReview));
  content.teachingPlan.audience='新的受众';
  const changedPlan=await read();
  assert.equal(changedPlan.direction,'');
  assert.equal(changedPlan.suggested,confirmedDirection);
  assert.equal(changedPlan.directionNeedsConfirmation,true);
  await assert.rejects(allowBatch(db,1,pages),/视觉方向/);
  assert.deepEqual(state.visualSampleReview,priorDirectionRecord);
  await assert.rejects(save('sample',{key:changedPlan.choices[0].key,direction:confirmedDirection}),/视觉方向/);

  // Unbound legacy text cannot prove confirmation. A direction in the blueprint
  // is a suggestion until the teacher explicitly confirms it through this action.
  state.visualSampleReview={direction:'旧稿未绑定',samples:{}};
  assert.equal((await read()).direction,'');
  assert.equal((await read()).suggested,'旧稿未绑定');
  await assert.rejects(allowBatch(db,1,pages),/视觉方向/);
  state.visualSampleReview=undefined;
  content.teachingPlan.visualDirection='模型建议';
  assert.equal((await read()).direction,'');
  assert.equal((await read()).suggested,'模型建议');
  await save('direction',{direction:'教师最终方向'});
  assert.equal((await read()).direction,'教师最终方向');
  assert.deepEqual((await read()).approved,{'小学':false,'初中':false,'高中':false});
  const reordered=Object.fromEntries(Object.entries(content.teachingPlan).reverse());
  content.teachingPlan=reordered;
  assert.equal((await read()).direction,'教师最终方向');

  // Production shape: confirming the chat writes its confirmedId after creating
  // the formal table. Normalization changed schedule rows, but not the adopted plan.
  const adoptedPlan={lessons:[{session:1},{session:2},{session:3}],visualDirection:'已采纳的视觉方向'};
  const proposal={teachingPlan:adoptedPlan,schedule:[{session:1,topic:'原提案'},{session:2},{session:3}]};
  const formal={id:101,type:'schedule_table',confirmed:true,dirty:false,updatedAt:'2026-11-28T00:00:00.000Z',
    content:{teachingPlan:Object.fromEntries(Object.entries(adoptedPlan).reverse()),schedule:[{session:1,topic:'规范化正式表'},{session:2},{session:3}]}};
  const adopted={id:100,type:'teacher_conversation_turn',updatedAt:'2026-11-28T00:00:00.105Z',
    content:{phase:'blueprint',status:'ready',confirmedId:101,result:{schedule:proposal}}};
  let legacyState={visualSampleReview:{binding:createHash('sha256').update(JSON.stringify([9,adoptedPlan,proposal.schedule,worldFingerprint({}),[]])).digest('hex'),
    direction:adoptedPlan.visualDirection,samples:{}}};
  const legacyArtifacts=[formal,adopted];
  const legacyDb={listArtifacts:async()=>legacyArtifacts,getWorkflowState:async()=>legacyState,
    upsertWorkflowState:async(_,patch)=>{legacyState={...legacyState,...patch};}};
  const adoptedReceipt=JSON.parse(JSON.stringify(legacyState));
  let result=await review(legacyDb,9,{action:'read'});
  assert.equal(result.confirmedBlueprint,true);
  assert.equal(result.direction,adoptedPlan.visualDirection);
  assert.deepEqual(legacyState,adoptedReceipt);
  assert.equal(result.choices.length,0);
  await assert.rejects(allowBatch(legacyDb,9,[{_lessonNumber:1}]),/单页效果/);
  // Merely ready/unlinked proposals cannot claim the formal table's approval.
  adopted.content.confirmedId=999;
  result=await review(legacyDb,9,{action:'read'});
  assert.equal(result.confirmedBlueprint,true);
  assert.equal(result.direction,'');
  adopted.content.confirmedId=101;
  proposal.teachingPlan={...adoptedPlan,audience:'未确认新受众'};
  assert.equal((await review(legacyDb,9,{action:'read'})).direction,'');
  proposal.teachingPlan=adoptedPlan;
  formal.confirmed=false;
  assert.equal((await review(legacyDb,9,{action:'read'})).confirmedBlueprint,false);
  await assert.rejects(allowBatch(legacyDb,9,[{_lessonNumber:1}]),/课程蓝图尚未确认/);
  formal.confirmed=true;formal.dirty=true;
  await assert.rejects(allowBatch(legacyDb,9,[{_lessonNumber:1}]),/课程蓝图尚未确认/);
  formal.dirty=false;
  // A genuine new schedule version supersedes the old confirmation.
  legacyArtifacts.push({...formal,id:102,confirmed:false,updatedAt:'2026-11-28T00:01:00Z'});
  assert.equal((await review(legacyDb,9,{action:'read'})).confirmedBlueprint,false);
  // Missing structure in a newer table cannot bypass an existing review requirement.
  legacyArtifacts.push({id:103,type:'schedule_table',confirmed:true,updatedAt:'2026-11-28T00:02:00Z',content:{schedule:[{session:1}]}});
  const missingPlan=await review(legacyDb,9,{action:'read'});
  assert.equal(missingPlan.applicable,true);
  assert.equal(missingPlan.confirmedBlueprint,false);
  assert.equal(missingPlan.planMissing,true);
  assert.deepEqual(missingPlan.choices,[]);
  await assert.rejects(allowBatch(legacyDb,9,[{_lessonNumber:1}]),/课程蓝图尚未确认/);
  await assert.rejects(review(legacyDb,9,{action:'direction',reviewVersion:missingPlan.reviewVersion,binding:missingPlan.binding,direction:'不能绕过'}),/缺少结构化/);
  console.log('PASS adopted legacy confirmedId links formal schedule despite later turn and normalized rows; mismatched receipt cannot manufacture approval');
  console.log('PASS direction persists across reference changes, sample evidence invalidates, exact legacy binding only, changed plan requires explicit reconfirmation');
  console.log('PASS structured draft → confirmed blueprint → stage-specific page adoption, changed page, stale review, new direction and legacy course');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
