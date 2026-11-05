'use strict';
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
process.env.YUKE_PG_URL='pglite://memory';
const Pg=require('../src/main/database/db-pg'),pg=require('../src/main/database/pg/client');
const service=require('../src/main/services/stage-unit-review.service');
const {invokeHandler,wrapIpcMain}=require('../src/main/ipc/_invoke');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-stage-units-'));
process.env.YUKE_DATA_ROOT=root;process.env.ELECTRON_USER_DATA=root;
const wp={handle(){},on(){}};
function seed(stage,n) {
  if(stage==='design')return {teachingObjectives:{knowledge:['辨认资料事实'],skill:['制作范围卡']},keyPoints:['核实来源'],inClass:{phases:[{phase:'实操',studentActions:'核实证据',teacherActions:'示范检查',designIntent:'识别不同资料'}]},assessment:{approach:'提交范围卡'}};
  if(stage==='ppt')return {pptPages:[{pageNumber:1,title:'范围卡核对',keyContent:['明确依据和验收范围']},{pageNumber:2,title:'证据差异',keyContent:['核对来源']} ]};
  if(stage==='lecture')return {finalScript:'## 范围卡\n本节识别边界。\n\n## 证据差异\n核对来源。'+'本节选用一张记载待确认事项的范围卡，帮助同学区分已有资料与自己的假设。'.repeat(4)+'\n',qualityMeta:null};
  if(stage==='quiz')return {questions:[1,2].map(i=>({id:'q'+i,type:'single',sourcePageNumber:i,stem:'第'+n+'节·辨认范围 '+i,options:[{key:'A',text:'核实'},{key:'B',text:'假设'}],
    correctAnswer:'A',explanation:'应核实资料事实。',knowledgePoint:'范围卡'}))};
  return {tasks:[{id:'t1',title:'证据任务',description:'核对资料',deliverables:'提交范围卡',evaluationCriteria:['对象清晰','证据完整']}]};
}
async function exercise(db){
  await db.saveApiKey('workspace_root',root);
  const nb=await db.createNotebook({name:'隔离测试'}),id=nb.id;
  await db.updateNotebook(id,{courseMaterials:[{fileName:'01-资料.md',tags:['content'],text:'本节范围卡资料需核实来源与验收范围。'},{fileName:'02-资料.md',tags:['content'],text:'不可泄漏本节以外的材料。'}]});
  const stageTypes={design:'design_doc',ppt:'ppt_outline',lecture:'lecture_final',quiz:'quiz_set',homework:'homework_set'};
  const artifacts={};
  const schedule=await db.createArtifact({notebookId:id,stage:'schedule',type:'schedule_table',status:'confirmed',confirmed:true,content:{schedule:[1,2,3].map(n=>({session:n,topic:'第'+n+'节'}))}});
  for(const n of [1,2])for(const [stage,type] of Object.entries(stageTypes)){
    artifacts[n+stage]=await db.createArtifact({notebookId:id,stage,type,status:'confirmed',confirmed:true,metadata:{lessonNumber:n,topic:'原有主题'},content:seed(stage,n)});
  }
  const read=async(stage,n=1)=>(await service.readStageUnits(db,{notebookId:id,stage,lessonNumber:n})).lessons[0];
  const scope=(stage,row)=>({notebookId:id,stage,lessonNumber:row.lessonNumber,artifactId:row.artifactId,version:row.version,sourceVersion:row.sourceVersion});
  const values=u=>Object.fromEntries(u.fields.map(f=>[f.key,f.value]));
  const gallery=await service.readStageUnits(db,{notebookId:id,stage:'quiz'});
  assert.deepEqual(gallery.lessons.map(l=>l.lessonNumber),[1,2,3]);assert.equal(gallery.lessons[2].status,'missing');assert.equal(gallery.lessons[2].upstreamReady,false);
  for(const st of ['design','lecture','quiz','homework'])assert.ok((await read(st)).units.length);
  let q=await read('quiz'),secondVersion=(await read('quiz',2)).version;
  const sibling=q.units[1];let before={...values(q.units[0]),stem:'老师要比较证据和估计'};
  const edits=(row,v)=>({...scope('quiz',row),units:[{id:'question-1',values:v}]});
  await assert.rejects(service.saveStageUnits(db,edits(q,{...before,otherLesson:'bad'})),/字段/);
  const saved=await service.saveStageUnits(db,edits(q,before));q=saved.lesson;
  assert.equal(q.status,'draft');assert.equal(q.units[0].needsReview,true);
  await assert.rejects(service.confirmStageUnit(db,scope('quiz',q),invokeHandler),/尚未复核/);
  let calls=0;
  const client={chatJson:async({userPrompt})=>{calls++;const req=JSON.parse(userPrompt);
    assert.equal(req.units.length,1);assert.equal(req.units[0].unitId,'question-1');
    assert.ok(req.units[0].sources.some(s=>s.label==='本节课件 P1'));assert.ok(!userPrompt.includes('不可泄漏'));
    return {reviews:[{unitId:'question-1',proposal:{...before,stem:'哪一项尚待证实？',correctAnswer:'B',explanation:'假设需要证据，故选 B。'},note:'将题干、正确选项与解析共同核对。'}]};}};
  const reviewed=await service.reviewStageUnits(db,edits(q,before),()=>client,'test');
  assert.equal(calls,1);assert.equal(reviewed.reviews[0].changes.length,3);
  q=reviewed.lesson;assert.equal(q.units[0].needsReview,false);assert.deepEqual(values(q.units[1]),values(sibling));assert.equal((await read('quiz',2)).version,secondVersion);
  const teachers=await service.saveStageUnits(db,edits(q,before));q=teachers.lesson;
  assert.equal(q.units[0].needsReview,false);assert.equal(q.units[0].lastReview.proposal.correctAnswer,'B');
  require('../src/main/ipc/v2/quiz.handlers').register(wrapIpcMain(wp),()=>({db}));
  const ok=await service.confirmStageUnit(db,scope('quiz',q),invokeHandler);
  assert.equal(ok.success,true,ok.error);assert.equal(ok.data.lesson.status,'confirmed');
  assert.equal((await read('quiz',2)).version,secondVersion);
  // A source written during the paid call rejects all changes; no partial writes.
  q=await read('quiz');const upstream=await db.getArtifactById(artifacts['1lecture'].id);
  const stale=service.reviewStageUnits(db,edits(q,before),()=>({chatJson:async(input)=>{
    await db.updateArtifact(upstream.id,{content:{...upstream.content,finalScript:upstream.content.finalScript+'新增条件。'}});
    return client.chatJson(input);
  }}),'test');
  await assert.rejects(stale,/变化/);assert.equal((await read('quiz')).version,q.version);
  // Simulate the last race, after service preflight but before the database update.
  const raceRow=await read('quiz'); const originalUpdate=db.updateArtifact.bind(db);
  const proxy=new Proxy(db,{get(obj,k){if(k!=='updateArtifact'){
    const value=Reflect.get(obj,k);return typeof value==='function'?value.bind(obj):value;
  }return async(aId,patch,opts)=>{
    const head=await db.getArtifactById(upstream.id);
    await originalUpdate(head.id,{content:{...head.content,finalScript:head.content.finalScript+'最后版本。'}});
    return originalUpdate(aId,patch,opts);
  };}});
  await assert.rejects(service.saveStageUnits(proxy,edits(raceRow,{...before,stem:'不能写入的旧稿'})),/变化/);
  assert.equal((await read('quiz')).version,raceRow.version);
  // Scope the composition to one lecture section; adjacent headings and source links survive.
  const lecture=await read('lecture'),fields=values(lecture.units[0]);
  const edited=await service.saveStageUnits(db,{...scope('lecture',lecture),units:[{id:lecture.units[0].id,values:{...fields,body:'修改的开场。'}}]});
  const body=(await db.getArtifactById(edited.lesson.artifactId)).content.finalScript;
  assert.match(body,/修改的开场。\n\n## 证据差异\n核对来源/);assert.equal((await read('quiz')).status,'dirty');
  assert.equal((await read('quiz',2)).status,'confirmed');
  const oldDesign=await read('design');const otherRow=schedule.content.schedule.map(r=>r.session===2?{...r,topic:'仅第2节变化'}:r);
  await db.updateArtifact(schedule.id,{content:{schedule:otherRow}});
  assert.equal((await read('design')).sourceVersion,oldDesign.sourceVersion);
  const hw=await read('homework');
  assert.equal(hw.upstreamReady,false);
  await service.saveStageUnits(db,{...scope('homework',hw),units:[{id:hw.units[0].id,values:{...values(hw.units[0]),evaluationCriteria:'对象可核实\n证据来源可回查'}}]});
  const waiting=await read('homework');await assert.rejects(service.confirmStageUnit(db,scope('homework',waiting),invokeHandler),/讲稿/);
  assert.deepEqual((await db.getArtifactById(artifacts['1homework'].id)).content.tasks[0].evaluationCriteria,['对象可核实','证据来源可回查']);
}
(async()=>{
  await exercise(Pg.fromTenant('stage-review-test'));
  const Json=require('../src/main/database/db-simple');
  const json=Object.create(Json.prototype);json.dbPath=path.join(root,'test-db.json');json.initDatabase();
  await exercise(json);
  console.log('四环节：PG/JSON 单元来源、复核/保留/确认、兄弟课次不变、模型回合上游竞态拒绝、讲稿段落/题解/量规通过');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pg.closeAll());
