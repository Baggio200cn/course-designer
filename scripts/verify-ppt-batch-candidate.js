#!/usr/bin/env node
'use strict';
// Real server handlers + isolated PGlite (or --json). Only model output / failure injection is
// stubbed; candidate saving, normalisation, source identity and quality are real.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(),'yuke-ppt-candidate-'));
process.env.YUKE_DATA_ROOT=root;
if(process.argv.includes('--json'))delete process.env.YUKE_PG_URL;
else process.env.YUKE_PG_URL='pglite://memory';
process.env.YUKE_VECTOR_RETRIEVAL='0';
delete process.env.YUKE_DEV_ACCOUNTING;
delete process.env.YUKE_CREDIT_METER;
const boot=require('../src/server/boot');
const shim=require('../src/server/electron-shim');
const ctx=require('../src/server/context');
const {HANDLERS}=require('../src/main/ipc/_invoke');
const wb=require('../src/main/services/ppt-page-writeback.service');
const originalLog={log:console.log,warn:console.warn,info:console.info,error:console.error};
const quiet=()=>{for(const k of Object.keys(originalLog))console[k]=()=>{};};
const restore=()=>Object.assign(console,originalLog);
quiet();boot.install({adminCodes:new Set(['PPT-CANDIDATE-TEST-ADMIN'])});restore();
const userId='PPT-CANDIDATE-TEST';
const run=fn=>ctx.runAs({userId},fn);
const dbq=fn=>run(()=>fn(shim.dbFor(userId)));
const call=(channel,payload,job)=>run(async()=>{
  quiet();try{return await HANDLERS.get(channel)({sender:null,...(job?{__job:job}:{})},payload);}finally{restore();}
});
const pages=ln=>[
  {id:'ppt-page-1',pageNumber:1,pageType:'知识讲解',title:'识别传感器与采集范围',keyContent:['比较温度探头和压力传感器的测量对象','用设备手册核对量程与接口'],imagePrompt:'实训台上的温度探头与压力传感器',_lessonNumber:ln},
  {id:'ppt-page-2',pageNumber:2,pageType:'知识讲解',title:'核对设备参数与记录证据',keyContent:['逐项记录量程、接口和采样频率','将实测参数与设备手册对照，保留异常记录'],imagePrompt:'设备铭牌和参数记录表的现场对照',_lessonNumber:ln},
];
function job(){const j={checkpoint:{},setProgress:async()=>{},setCheckpoint:async p=>{Object.assign(j.checkpoint,structuredClone(p));}};return j;}
async function main(){
  const nb=await dbq(db=>db.createNotebook({name:'批量课件隔离验证',totalHours:18,minutesPerHour:60}));
  const notebookId=Number(nb.id),designs=new Map();
  for(let ln=1;ln<=9;ln++)designs.set(ln,await dbq(db=>db.createArtifact({notebookId,type:'design_doc',stage:'design',status:'confirmed',confirmed:true,
    metadata:{lessonNumber:ln,topic:'传感器核查'+ln,theoryHours:1,practiceHours:1},content:{lessonMeta:{lessonNumber:ln},objectives:{knowledge:['核对参数']}}})));
  const get=ln=>dbq(db=>wb.outlineFor(db,notebookId,ln));
  const batch=(ln,j,extra={})=>call('v2:pptLessonBatchStep',{notebookId,lessonNumber:ln,...extra},j);
  const realSave=HANDLERS.get('v2:savePptStage'), realQa=HANDLERS.get('v2:assessPptPagesQuality');
  let modelCalls=0,duringModel=null;
  HANDLERS.set('v2:generatePptPlan',async(event,p)=>{
    modelCalls++;if(duringModel)await duringModel();
    const ln=[...designs].find(([,a])=>Number(a.id)===Number(p.designId))[0];
    return {success:true,data:{pages:pages(ln),textbookReceipt:{matchedSegments:1}}};
  });
  HANDLERS.set('v2:confirmPptStage',async()=>{throw Error('批产不应调用确认');});
  assert((await call('v2:savePptStage',{notebookId,pptPages:pages(1).map(p=>({...p,imagePath:'/fixture/first-lesson.png'})),lessonContext:{lessonNumber:1,theoryHours:1,practiceHours:1}})).success);
  const first=await get(1);
  await dbq(db=>db.updateArtifact(first.id,{confirmed:true,status:'confirmed',dirty:false}));
  const firstSnapshot=JSON.stringify(await get(1));
  assert.equal((await batch(1)).data.kept,true);assert.equal(modelCalls,0);
  let r=await batch(2);assert.equal(r.data.ok,true,r.data.error);assert.equal(r.data.awaitingConfirm,true);
  const second=await get(2);assert.equal(second.confirmed,false);assert.equal(second.metadata.designId,designs.get(2).id);
  assert.equal(second.metadata.lessonNumber,2);assert.equal(second.content.pptPages.length,2);
  assert.equal(JSON.stringify(await get(1)),firstSnapshot,'first lesson and images must remain byte-identical');
  assert.equal(await get(3),null,'unselected lessons must not acquire a candidate');
  const count=modelCalls;r=await batch(2);assert.equal(r.data.kept,true);assert.equal(r.data.awaitingConfirm,true);assert.equal(modelCalls,count);

  // A second process/refresh sees saved text before deciding to generate again.
  HANDLERS.set('v2:assessPptPagesQuality',async()=>({success:true,data:{blocks:['参数依据缺失']}}));
  r=await batch(3);assert.equal(r.data.ok,false);assert.equal(r.data.noRetry,true);assert.equal(r.data.awaitingConfirm,true);assert.equal((await get(3)).confirmed,false);
  const failedCount=modelCalls;r=await batch(3);assert.equal(r.data.ok,false);assert.equal(r.data.kept,true);assert.match(r.data.error,/仍需修改/);assert.equal(modelCalls,failedCount);
  HANDLERS.set('v2:assessPptPagesQuality',async()=>{throw Error('质检服务异常');});
  r=await batch(4);assert.equal(r.data.ok,false);assert.equal(r.data.noRetry,true);assert.equal((await get(4)).confirmed,false);
  HANDLERS.set('v2:assessPptPagesQuality',realQa);

  // Interrupted persistence resumes the same candidate, without a second model call.
  const resume=job();HANDLERS.set('v2:savePptStage',async()=>({success:false,error:'模拟保存失败'}));
  r=await batch(5,resume);assert.equal(r.data.noRetry,true);assert.equal(await get(5),null);assert(resume.checkpoint.pptBatchCandidate);
  const paid=modelCalls;HANDLERS.set('v2:savePptStage',realSave);
  r=await batch(5,resume);assert.equal(r.data.ok,true,r.data.error);assert.equal(modelCalls,paid);assert.equal((await get(5)).confirmed,false);
  const unknown=job();unknown.checkpoint.pptBatchRequest={notebookId,lessonNumber:6};
  r=await batch(6,unknown);assert.equal(r.data.noRetry,true);assert.match(r.data.error,/受理结果未确定/);assert.equal(modelCalls,paid);

  // Never fall back to an older confirmed design, or overwrite a teacher save
  // made while waiting for generation.
  await dbq(db=>db.updateArtifact(designs.get(6).id,{dirty:true}));
  r=await batch(6);assert.equal(r.data.noRetry,true);assert.equal(modelCalls,paid);
  duringModel=async()=>{await dbq(db=>db.updateArtifact(designs.get(7).id,{content:{changed:'新的教学依据'}}));};
  r=await batch(7,job());assert.equal(r.data.noRetry,true);assert.equal(await get(7),null);assert.match(r.data.error,/未覆盖/);
  duringModel=async()=>{const s=await call('v2:savePptStage',{notebookId,pptPages:pages(8).map(p=>({...p,title:'教师刚保存的正文'})),lessonContext:{lessonNumber:8,theoryHours:1,practiceHours:1}});assert(s.success,s.error);};
  r=await batch(8,job());assert.equal(r.data.noRetry,true);assert.equal((await get(8)).content.pptPages[0].title,'教师刚保存的正文');
  duringModel=null;
  const newer=await dbq(db=>db.createArtifact({notebookId,type:'design_doc',stage:'design',status:'draft',confirmed:false,metadata:{lessonNumber:9},content:{new:'待复核'}}));
  const before=modelCalls;r=await batch(9);assert.equal(r.data.noRetry,true);assert.equal(modelCalls,before);assert.equal(await get(9),null);assert(newer);

  // Change the DB after the batch handler's last pre-save read. Only a guard
  // inside the actual persistence transaction can prevent these overwrites.
  await dbq(db=>db.updateArtifact(designs.get(6).id,{dirty:false}));
  HANDLERS.set('v2:savePptStage',async(event,payload)=>{
    if(payload.pptBatchScope?.lessonNumber===6) {
      const teacher=await realSave({sender:null},{notebookId,pptPages:pages(6).map(p=>({...p,title:'保存瞬间教师的新稿'})),lessonContext:{lessonNumber:6,theoryHours:1,practiceHours:1}});
      assert(teacher.success,teacher.error);
    }
    return realSave(event,payload);
  });
  r=await batch(6,job());assert.equal(r.data.noRetry,true);assert.match(r.data.error,/版本已变化/);
  assert.equal((await get(6)).content.pptPages[0].title,'保存瞬间教师的新稿');
  const sixArtifacts=await dbq(db=>db.listArtifacts({notebookId,type:'ppt_outline',stage:'ppt'}));
  assert.equal(sixArtifacts.filter(a=>Number(a.metadata?.lessonNumber)===6).length,1,'guard rejection cannot fall back to inserting a duplicate');

  HANDLERS.set('v2:savePptStage',async(event,payload)=>{
    if(payload.pptBatchScope?.lessonNumber===7) await dbq(db=>db.updateArtifact(designs.get(7).id,{content:{changed:'落库瞬间更新的教学依据'}}));
    return realSave(event,payload);
  });
  r=await batch(7,job());assert.equal(r.data.noRetry,true);assert.match(r.data.error,/版本已变化/);assert.equal(await get(7),null);

  HANDLERS.set('v2:savePptStage',async(event,payload)=>{
    if(payload.pptBatchScope?.lessonNumber===8) {
      const prior=await get(8);
      await dbq(db=>db.updateArtifact(prior.id,{content:{...prior.content,pptPages:pages(8).map(p=>({...p,title:'落库瞬间教师修订'}))}}));
    }
    return realSave(event,payload);
  });
  r=await batch(8,job(),{reworkLessonNumber:8});assert.equal(r.data.noRetry,true);assert.match(r.data.error,/版本已变化/);
  assert.equal((await get(8)).content.pptPages[0].title,'落库瞬间教师修订');
  HANDLERS.set('v2:savePptStage',realSave);

  // Explicit rework is authorised for exactly this lesson. It binds the new
  // source and drops confirmation even when regenerated page text is identical.
  const oldEight=await get(8);
  await dbq(db=>db.updateArtifact(oldEight.id,{confirmed:true,status:'confirmed',dirty:false,metadata:{...oldEight.metadata,designId:designs.get(8).id}}));
  const newDesign=await dbq(db=>db.createArtifact({notebookId,type:'design_doc',stage:'design',status:'confirmed',confirmed:true,
    metadata:{lessonNumber:8,topic:'新的传感器核查设计',theoryHours:1,practiceHours:1},content:{lessonMeta:{lessonNumber:8},objectives:{knowledge:['新的范围依据']}}}));
  designs.set(8,newDesign);
  await dbq(db=>db.updateArtifact(oldEight.id,{dirty:true,dirtyReason:'本节教学设计已改版',dirtyAt:new Date().toISOString()}));
  const ordinary=await call('v2:savePptStage',{notebookId,pptPages:(await get(8)).content.pptPages,lessonContext:{lessonNumber:8,theoryHours:1,practiceHours:1}});
  assert(ordinary.success,ordinary.error);assert.equal((await get(8)).dirty,true,'ordinary edits cannot clear stale-source evidence');
  const archivedEight=await get(8);
  r=await batch(8,job(),{reworkLessonNumber:8});assert.equal(r.data.ok,true,r.data.error);assert.equal(r.data.awaitingConfirm,true);
  const reworked=await get(8);assert.equal(reworked.id,oldEight.id);assert.equal(reworked.confirmed,false);assert.equal(reworked.metadata.designId,newDesign.id);assert.equal(reworked.metadata.lessonContext.designId,newDesign.id);
  assert.equal(reworked.dirty,false,'new source-bound candidate must be image-plannable before whole-PPT confirmation');
  assert.equal(reworked.dirtyReason,null);assert.equal(reworked.dirtyAt,null);
  assert.deepEqual(reworked.sourceArtifactIds,[newDesign.id]);assert.equal(reworked.parentArtifactId,newDesign.id);assert.equal(reworked.sourceRefs[0].ref,String(newDesign.id));
  assert(r.data.historySnapshot?.path,'the caller receives the recoverable history location');
  const history=JSON.parse(fs.readFileSync(r.data.historySnapshot.path,'utf8'));
  assert.deepEqual(history.artifact,archivedEight,'history contains the complete replaced version, including confirmation and source');
  assert.equal(reworked.metadata.previousPptSnapshot.path,r.data.historySnapshot.path);
  const currentEight=await dbq(db=>db.listArtifacts({notebookId,type:'ppt_outline',stage:'ppt'}));
  assert.equal(currentEight.filter(a=>Number(a.metadata?.lessonNumber)===8).length,1,'history is not a second current PPT');

  const historySvc=require('../src/main/services/ppt-batch-history.service'),realHistory=historySvc.preservePptBatchHistory;
  const beforeHistoryFailure=JSON.stringify(await get(2));const historyResume=job();
  historySvc.preservePptBatchHistory=async()=>{throw Error('模拟旧稿快照无法写盘');};
  r=await batch(2,historyResume,{reworkLessonNumber:2});assert.equal(r.data.noRetry,true);assert.match(r.data.error,/快照无法写盘/);assert.equal(JSON.stringify(await get(2)),beforeHistoryFailure);
  historySvc.preservePptBatchHistory=realHistory;
  const beforeHistoryRetry=modelCalls;r=await batch(2,historyResume,{reworkLessonNumber:2});assert.equal(r.data.ok,true,r.data.error);assert.equal(modelCalls,beforeHistoryRetry);
  // The browser cannot smuggle the batch-only source-rebinding capability into
  // an ordinary hand save. Existing source and confirmation remain unchanged.
  await dbq(db=>db.updateArtifact(reworked.id,{confirmed:true,status:'confirmed',dirty:false}));
  const manual=await call('v2:savePptStage',{notebookId,pptPages:reworked.content.pptPages,lessonContext:{lessonNumber:8,theoryHours:1,practiceHours:1,designId:designs.get(1).id},pptBatchScope:{notebookId,lessonNumber:8,designId:designs.get(1).id}});
  assert(manual.success,manual.error);assert.equal((await get(8)).metadata.designId,newDesign.id);assert.equal((await get(8)).confirmed,true);
  assert.equal(JSON.stringify(await get(1)),firstSnapshot);
  console.log('PASS: real candidate save/readback + quality; exact lesson/design; preserve confirmed first lesson/images; save recovery without model replay; unknown request stop; source/teacher-edit races inside save; explicit rework binds new design; complete old-version history readback; history failure blocks overwrite; browser cannot rebind source; latest unconfirmed design blocks. No external model calls.');
}
main().then(()=>process.exit(0)).catch(e=>{restore();console.error(e);process.exit(1);});
