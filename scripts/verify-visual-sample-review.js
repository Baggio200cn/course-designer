'use strict';
const assert = require('node:assert/strict');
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
  console.log('PASS structured draft → confirmed blueprint → stage-specific page adoption, changed page, stale review, new direction and legacy course');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
