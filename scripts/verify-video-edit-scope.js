'use strict';
const assert=require('node:assert/strict');
const {converse}=require('../src/main/services/micro-understanding.service');
const scope=require('../src/main/services/video-edit-scope.service');
const state={session:{content:{}},sources:[],notebook:{name:'线迹与面料'},lessonNumber:1,sourceVersion:'a',targetVersion:'b'};
const plan={title:'针法',goal:'辨认',teacherTasks:[],durationSec:60,
  shots:Array.from({length:6},(_,i)=>({id:i+1,visual:'样片'+(i+1),method:'ai',narration:'原口播'+i,seconds:10}))};
const message='统一六镜画风，特别调整第4镜的画面，保留口播和时长。';
const targets=plan.shots.map(s=>({id:s.id,field:'visual'}));
const edits=targets.map(t=>({...t,value:t.id===4?'蓝色线描局部放大针脚':'蓝色线描样片'+t.id}));
function call(request,result,id){
 return converse({state,message:request,durationSec:60,currentPlan:plan,validatePlan:s=>s,
  client:{chatAgent:async()=>({content:JSON.stringify(result)})}},id);
}
(async()=>{
 const intent={kind:'edit',reply:'只改六个画面，第四镜放大。',targets};
 await assert.rejects(call(message,{...intent,targets:[targets[3]]}),/全部镜头/);
 await assert.rejects(call(message,{...intent,targets:[...targets,{id:4,field:'narration'}]}),/口播/);
 await assert.rejects(call('只改第4镜的画面，保持时长。',intent),/超出/);
 const preview=await call(message,intent),pending=preview.receipt.understanding;
 assert(!preview.edited&&pending?.id);
 state.session.content.receipt=preview.receipt;
 const audit=await call('只复核，不改原稿。',{kind:'approve'});
 assert(!audit.edited);
 const changed=await call('可以，但改成四个镜头。',{kind:'approve'});assert(!changed.edited);
 const updated=await call('理解正确，按此更新草稿',{edits},pending.id);
 assert(updated.edited);assert.equal(updated.draft.diff.length,6);
 for(const [i,s]of updated.draft.plan.shots.entries()){
   assert.equal(s.narration,plan.shots[i].narration);assert.equal(s.seconds,10);assert.equal(s.visual,edits[i].value);
 }
 const old={storyboard:[{shotNumber:1,duration:12}],narrationScript:{intro:{text:'原声'}}};
 assert.throws(()=>scope.legacy(message,old,{...old,narrationScript:{}}),/口播/);
 assert.throws(()=>scope.legacy(message,old,{...old,storyboard:[{shotNumber:1,duration:11}]}),/时长/);
 console.log('PASS all six shots, single-shot scope, fourth shot, partial yes, read-only during approval, preserve six narrations and durations, legacy scope');
})().catch(e=>{console.error(e);process.exitCode=1});
