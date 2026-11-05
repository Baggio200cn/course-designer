'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Pg = require('../src/main/database/db-pg');
const scene = require('../src/main/services/course-scene-plan.service');
const { editCourseImage } = require('../src/main/services/course-scene-editor.service');
const { generateVisualStoryboard } = require('../src/main/script/ppt-pipeline-v2');
const review = require('../src/shared/ppt-visual-review');

async function checkPlanningReadiness() {
  const design = (ln,id,status) => ({id,stage:'design',type:'design_doc',metadata:{lessonNumber:ln},createdAt:id,status,
    confirmed:status==='confirmed',content:{lessonMeta:{lessonNumber:ln}}});
  const outline = (ln, dirty=false) => ({id:ln+100,stage:'ppt',type:'ppt_outline',status:'draft',dirty,
    metadata:{lessonNumber:ln},content:{pptPages:[{id:'p'+ln,pageNumber:1,title:'本节任务',keyContent:['比较两项依据'],needImage:true}]}});
  const rows=[{type:'schedule_table',confirmed:true,content:{schedule:[1,2,3,4,5,6].map(session=>({session,topic:'主题'+session}))}},
    outline(1),design(2,20,'confirmed'),outline(2,true),design(3,29,'confirmed'),{...design(3,30,'confirmed'),dirty:true},outline(3,true),
    design(4,39,'confirmed'),design(4,40,'draft'),outline(4),design(5,48,'confirmed'),design(5,50,'deleted'),outline(5),design(6,60,'confirmed')];
  const db={getNotebookById:async()=>({id:1}), listArtifacts:async()=>rows,getWorkflowState:async()=>({})};
  const {lessons}=await scene.gallery(db,1);
  const at=n=>lessons.find(l=>l.lessonNumber===n).planningReadiness;
  assert.deepEqual(at(1).issues.map(i=>[i.stage,i.code]),[['design','missing']]);
  assert.deepEqual(at(2).issues.map(i=>[i.stage,i.code]),[['ppt','dirty']]);
  assert.deepEqual(at(3).issues.map(i=>[i.stage,i.code]),[['design','dirty'],['ppt','dirty']]);assert.equal(at(3).nextStage,'design');
  assert.equal(at(4).issues[0].code,'unconfirmed','Never choose an older design when its replacement is a draft');
  assert.equal(at(5).ready,true,'A fresh draft outline with a current design can be planned; deleted designs are ignored');
  assert.deepEqual(at(6).issues.map(i=>[i.stage,i.code]),[['ppt','missing']]);
  assert(at(3).message.includes('第3节') && at(3).message.includes('「教学设计」') && at(3).message.includes('「课件」'));
  const {planCourse}=require('../src/main/services/course-teaching-plan.service');
  let calls=0;
  const blocked=await planCourse({db,payload:{notebookId:1,lessons:[3],pageKeys:[{lessonNumber:3,pageId:'p3'}]},
    makeClient:async()=>{calls++;throw Error('blocked lesson tried to start a model');}});
  assert.equal(calls,0);assert.equal(blocked.warning,at(3).message,'Gallery and worker use the same prerequisite and reason');
}
(async () => {
  await checkPlanningReadiness();
  const db = Pg.fromTenant('isolated-course-scenes');
  const notebook = await db.createNotebook({name:'整课程配图测试'});
  const notebookId = notebook.id;
  await db.upsertWorkflowState(notebookId,{pptExternalReferences:require('./deploy/fixtures/nightly-ppt-references.json')});
  const outlines = [];
  for (const ln of [1,2]) {
    const p = {id:'shared-p1',pageNumber:1,pageType:'封面',needImage:true,title:'主题'+ln,
      keyContent:['课程任务'+ln],imagePrompt:'同一只手悬在空卡片上方',imagePath:'/lesson'+ln+'.png'};
    outlines.push(await db.createArtifact({notebookId,stage:'ppt',type:'ppt_outline',status:'confirmed',confirmed:true,
      metadata:{lessonNumber:ln},content:{pptPages:[p,{...p,id:'p2',pageNumber:2,imagePrompt:'只属于第'+ln+'节'}]}}));
    await db.createArtifact({notebookId,stage:'lecture',type:'lecture_final',confirmed:true,status:'confirmed',metadata:{lessonNumber:ln},content:{finalScript:('本节讲稿从课堂任务出发，用来源说明过程。'+ln).repeat(10)}});
  }
  const get = async () => (await scene.gallery(db,notebookId)).lessons;
  const initial=await get(), original=await db.getArtifactById(outlines[0].id);
  assert.equal(initial.length,2);
  assert.equal(initial[1].pages[0].sceneRepeats[0].lessonNumber,1);
  const other=scenesFor(outlines,2);
  let observed='';
  await generateVisualStoryboard({courseName:'合成课',lessonTopic:'学习任务',pages:[initial[1].pages[0]],courseScenes:other,
    aiClient:{chatJson:async p=>{observed=p.userPrompt;return {board:[{page:1,visual:'对照两份有不同证据状态的清单'}]};}}});
  assert.match(observed,/otherLessonVisuals/);
  assert.match(observed,/同一只手悬在空卡片上方/);
  const base={notebookId,lessonNumber:2,pageId:'shared-p1'};
  const edit=(revision,opts,generate=()=>{throw Error('未授权生成')})=>editCourseImage(db,{...base,revision,...opts},generate);
  const first=initial[1].pages[0];
  const draft={courseGalleryAction:'save',imagePrompt:'核对两份记录',teachingUse:'比较记录的来源与验证状态',reuseReason:'同一套清单用于检查证据'};
  const saved=await edit(first.revision,draft);
  assert.equal(saved.page.imagePath,'/lesson2.png');
  assert(!review.isReviewed(saved.page));
  await assert.rejects(()=>edit(first.revision,draft),/刷新/);
  await assert.rejects(()=>edit(saved.page.revision,{courseGalleryAction:'generate',acceptCharge:true}),/核对/);
  const checked=await edit(saved.page.revision,{...draft,reviewed:true});
  assert(review.isReviewed(checked.page));
  await assert.rejects(()=>edit(checked.page.revision,{courseGalleryAction:'generate'}),/计费/);
  let calls=0;
  const pay={courseGalleryAction:'generate',acceptCharge:true};
  await assert.rejects(()=>edit(checked.page.revision,pay,async()=>{calls++;return {success:false,error:'upstream request timeout'};}),/不会自动再下单/);
  let latest=(await get())[1].pages[0];
  assert.equal(latest.imagePath,'/lesson2.png');assert.equal(latest.visualReview.generationOrder.status,'unknown');
  await assert.rejects(()=>edit(latest.revision,pay),/核对/);
  await assert.rejects(()=>edit(latest.revision,{courseGalleryAction:'reconcile'}),/核对/);
  const clear=await edit(latest.revision,{courseGalleryAction:'reconcile',confirmedNoActiveOrder:true});
  assert.equal(calls,1);
  let started,release;
  const ready = new Promise(r=>{started=r;});
  const submit = async p=>{calls++;assert.equal(p.page._lessonNumber,2);started();await new Promise(r=>{release=r;});return {success:true,data:{page:{imagePath:'/new2.png'}}};};
  // Two handlers accept the same originally loaded revision before either has seen the other's claim.
  const inProgress=Promise.allSettled([edit(clear.page.revision,pay,submit),edit(clear.page.revision,pay,submit)]);
  await ready; latest=(await get())[1].pages[0];
  await assert.rejects(()=>edit(latest.revision,pay),/核对/);
  await assert.rejects(()=>edit(latest.revision,{courseGalleryAction:'reconcile',confirmedNoActiveOrder:true}),/运行/);
  release(); const results=await inProgress;
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  const completed=results.find(r=>r.status==='fulfilled').value;
  assert.equal(completed.page.imagePath,'/new2.png');assert.equal(calls,2);
  assert.equal((await get())[1].pages[1].imagePath,'/lesson2.png');
  assert.deepEqual((await db.getArtifactById(original.id)).content,original.content);
  assert.equal((await db.getArtifactById(original.id)).confirmed,true);
  const scripts=await db.listArtifacts({notebookId,type:'lecture_final',stage:'lecture'});
  assert.equal(!!scripts.find(a=>a.metadata.lessonNumber===1).dirty,false);
  assert.equal(!!scripts.find(a=>a.metadata.lessonNumber===2).dirty,true);
  const changedBeforePay=completed.page.revision;
  await db.upsertWorkflowState(notebookId,{visualWorld:{mode:'course',anchors:[{term:'课程关系图',kind:'实物'}]}});
  await assert.rejects(()=>edit(changedBeforePay,pay),/刷新/);
  const art=await db.getArtifactById(outlines[1].id), pg=art.content.pptPages[1];
  const diagram={...pg,pageType:'路线图',layoutType:'diagram-center',diagram:{diagramType:'flowchart',steps:[{title:'访谈'},{title:'验证'}]}};
  await db.updateArtifact(art.id,{content:{...art.content,pptPages:[art.content.pptPages[0],diagram]}});
  const draw=(opts,generate)=>editCourseImage(db,{...base,pageId:'p2',...opts},generate);
  const codeReview=await draw({revision:(await get())[1].pages[1].revision,courseGalleryAction:'save',imagePrompt:'',teachingUse:'按顺序说明验证流程',reviewed:true});
  assert.equal(review.routePage(codeReview.page),'diagram');
  const free=await draw({revision:codeReview.page.revision,courseGalleryAction:'generate'},async p=>{
    assert.equal(review.routePage(p.page),'diagram');
    return {success:true,data:{page:{imagePath:'/code2.png',imageSource:'diagram'}}};
  });
  assert.equal(free.page.imagePath,'/code2.png');
  assert.deepEqual((await db.getArtifactById(original.id)).content,original.content);
  console.log('PASS: two real PostgreSQL lessons, duplicated page IDs, course context/recurrence, exact edit, consent, unknown/pending reconciliation, single charge, sample and sibling preservation, lesson-scoped invalidation');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>Pg.closeAll());
function scenesFor(arts,n) { return scene.otherLessons(scene.sceneMap(arts),n); }
