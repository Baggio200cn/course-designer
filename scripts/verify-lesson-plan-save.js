'use strict';
const assert=require('node:assert/strict');
const {saveLessonVisualReview,confirmedGenerationPages,gateStoredPages,keepStoredPlansOnOutlineSave,makeMachineReceipt}=require('../src/main/services/lesson-visual-review-save');
const {hasMachineReceipt}=require('../src/main/services/visual-review-receipt');
const {gallery}=require('../src/main/services/course-scene-plan.service');
const {buildBatchLessonPlan}=require('../src/shared/batch-lesson-context');
const {makePlanDecision}=require('../src/shared/lesson-visual-plan');
const {version}=require('../src/main/services/artifact-revision.service');
const {galleryDispatch}=require('../src/server/gallery-dispatch');

async function main() {
  const raw=(n,scene)=>({id:'p1',pageNumber:1,needImage:true,title:'第'+n+'节课件',keyContent:'识别本页展示的资料',
    imagePrompt:scene,visualReview:{version:1,route:'ai',teachingUse:'根据本页材料比较判断条件的变化',
      teachingPlan:{evidence:[{id:'D',kind:'design',name:'本节设计',locator:'本节',excerpt:'比较判断条件'}]}}});
  const arts=[raw(1,'访谈任务卡摊在讲台上'),raw(2,'一位学生在屏幕前比较两种模型'),raw(3,'展示分工明确的角色站位')].map((p,i)=>({
    id:i+1,type:'ppt_outline',metadata:{lessonNumber:i+1},content:{pptPages:[p]},createdAt:1}));
  arts[0].content.pptPages[0].imagePath='lesson-1.png';
  for (const ln of [1,2,3]) arts.push({id:10+ln,type:'design_doc',stage:'design',metadata:{lessonNumber:ln},confirmed:true,createdAt:1,content:{}});
  const db={getNotebookById:async()=>({id:7,name:'测试课程',courseMaterials:[]}),getWorkflowState:async()=>({}),listArtifacts:async()=>arts,
    async updateArtifact(id,patch,guard) {const art=arts.find(a=>a.id===id);assert.equal(guard.expectedRevision,version(art));Object.assign(art,patch);}};
  let view=(await gallery(db,7)).lessons.flatMap(l=>l.pages);
  const prior=JSON.stringify(arts[0]), originalThird=JSON.stringify(arts[2]);
  const p=view.find(x=>x._lessonNumber===2);
  const req={notebookId:7,courseLessonReviewSave:true,lessonNumber:2,reviewPages:[{
    pageId:p.id, revision:p.revision,imagePrompt:p.imagePrompt,teachingUse:p.visualReview.teachingUse,confirmed:true}]};
  const row=buildBatchLessonPlan([p],view,2).rows[0];
  if (row.blocked) req.reviewPages[0].lessonDecision=makePlanDecision(row,'accept','已核对教学设计中的对照关系与课堂用途');
  assert.equal(galleryDispatch('v2:pptStoryboardPrompts',[req]).inline,true);
  const {pages:[saved]}=await saveLessonVisualReview(db,req);
  assert.ok(saved.visualReview.lessonApproval);
  assert.equal(JSON.stringify(arts[0]),prior);
  assert.equal(JSON.stringify(arts[2]),originalThird);
  assert.deepEqual((await confirmedGenerationPages(db,7,[saved],{})).map(p=>p._lessonNumber),[2]);
  await assert.rejects(()=>saveLessonVisualReview(db,req),/变化/);
  await assert.rejects(()=>confirmedGenerationPages(db,7,[{...saved,_lessonNumber:3}],{}),/确认/);
  arts[2].content.pptPages[0].imagePrompt=saved.imagePrompt;
  await assert.rejects(()=>confirmedGenerationPages(db,7,[saved],{}),/待处理|确认/);
  view=(await gallery(db,7)).lessons.flatMap(l=>l.pages);
  const fresh=view.find(x=>x._lessonNumber===2);
  const repeat=buildBatchLessonPlan([fresh],view,2).rows[0];
  const omitted=await saveLessonVisualReview(db,{...req,reviewPages:[{...req.reviewPages[0],revision:fresh.revision,confirmed:false,omitFromBatch:true,
    lessonDecision:makePlanDecision(repeat,'omit','本页沿用已完成案例，无需再制作一张图')}]});
  assert.deepEqual(await confirmedGenerationPages(db,7,omitted.pages,{}),[]);
  assert.deepEqual(await gateStoredPages(db,7,omitted.pages),[]);
  await testEditableDraft(db,arts);
  testRerouting();
  await testWorkerKey();
  console.log('Lesson preflight: save-only, isolated lesson, same page IDs, existing images, stale edits, new repeats and omitted page verified.');
}
function testRerouting() {
  const {applyReviewedAiRoute}=require('../src/shared/ppt-visual-review');
  const row={id:'1',needImage:true,imagePrompt:'把两组实物标本并排摆在桌上',visualReview:{route:'pending',teachingPlan:{route:'none'}}};
  assert.equal(applyReviewedAiRoute(row,false),row);
  assert.equal(applyReviewedAiRoute(row,true).visualReview.teachingPlan.route,'ai');
  const missing={...row,visualReview:{route:'pending',teachingPlan:{route:'diagram'}}};
  assert.equal(applyReviewedAiRoute(missing,true).visualReview.teachingPlan.previousRoute,'diagram');
  for(const protectedPage of [{...row,needImage:false},{...row,imagePrompt:''},{...row,visualReview:{...row.visualReview,omitFromBatch:true}},
    {...row,pageType:'路线图',layoutType:'diagram-center',diagram:{diagramType:'flowchart',steps:[{title:'计划'},{title:'执行'}]}}]) {
    assert.equal(applyReviewedAiRoute(protectedPage,true),protectedPage);
  }
}
async function testEditableDraft(db,arts) {
  const ln=2, art=arts[1], design=arts.find(a=>a.stage==='design' && a.metadata.lessonNumber===ln);
  design.content={teachingGoals:'使用投影和不同界面线索比较两个模型的输出。'};
  // A changed source may be discussed and edited without authorizing an image.
  const read=async()=>(await gallery(db,7)).lessons.find(l=>l.lessonNumber===ln).pages[0];
  const original={teachingUnderstanding:'理解同一个任务在两个界面的结果差异',teachingUse:'识别本页展示的资料，帮助学生比较两种任务板的输出线索',imagePrompt:'左边是草图，右边是当堂验证过的任务板'};
  const suggestion={...original,teachingUnderstanding:'对照草图和课堂验证的结果',imagePrompt:'镜头聚焦桌上的两块不同的任务板'};
  const save=async(fields,confirmed,extra={})=>{
    const page=await read(),input={pageId:page.id,revision:page.revision,...fields,confirmed,...extra};
    return (await saveLessonVisualReview(db,{notebookId:7,lessonNumber:ln,reviewPages:[input]})).pages[0];
  };
  art.dirty=true;
  const blocked=await save(original,false);
  assert.equal(art.dirty,true);
  assert.equal(blocked.visualReview.teachingUnderstanding,original.teachingUnderstanding);
  assert.equal(blocked.visualReview.confirmed,false);
  assert.equal(blocked.visualReview.lessonApproval,undefined);
  await assert.rejects(()=>save(original,true),/上游|课件/);
  const withoutScope={id:'p1',_lessonNumber:ln,visualReview:{confirmed:true}};
  await assert.rejects(()=>gateStoredPages(db,7,[withoutScope]),/课件|上游/);
  await assert.rejects(()=>gateStoredPages(db,7,[{id:'p1'}]),/所属课次/);
  // Stale whole-PPT saves may update teaching text but cannot erase the editable plan.
  const stripped={...art.content.pptPages[0],visualReview:undefined,imagePrompt:'界面过期的旧稿'};
  await keepStoredPlansOnOutlineSave(db,7,[stripped],[{_lessonNumber:ln}],ln);
  assert.equal(stripped.imagePrompt,original.imagePrompt);
  assert.equal(stripped.visualReview.teachingUnderstanding,original.teachingUnderstanding);
  art.dirty=false;
  const ctx={notebookId:7,lessonNumber:ln,pageId:'p1',sourceFingerprint:
    await require('../src/main/services/course-teaching-plan.service').currentReviewSourceFingerprint(db,7,ln,'p1')};
  const receipt=makeMachineReceipt({...ctx,original,suggestion});
  assert.ok(hasMachineReceipt(receipt,ctx,original));assert.ok(hasMachineReceipt(receipt,ctx,suggestion));
  assert.ok(!hasMachineReceipt(receipt,ctx,{...suggestion,imagePrompt:original.imagePrompt}));
  assert.ok(!hasMachineReceipt({...receipt,suggestionHash:'0'.repeat(64)},ctx,original));
  assert.ok(!hasMachineReceipt(receipt,{...ctx,lessonNumber:ln+1},original));
  assert.ok(!hasMachineReceipt(receipt,{...ctx,pageId:'another'},original));
  assert.ok(!hasMachineReceipt(receipt,{...ctx,sourceFingerprint:'changed'},original));
  // A client cannot upload a receipt, even a valid one, through the plain draft form.
  await assert.rejects(()=>save(original,true,{machineReview:receipt}),/机器复核/);
  art.content.pptPages[0].visualReview.machineReview=receipt; // simulates the real model writer
  const saved=await save(suggestion,true);
  assert.ok(saved.visualReview.teacherReceipt);
  assert.equal((await gateStoredPages(db,7,[saved]))[0].imagePrompt,suggestion.imagePrompt);
  assert.equal((await gateStoredPages(db,7,[{...saved,imagePrompt:'客户端试图改写'}]))[0].imagePrompt,suggestion.imagePrompt);
  await assert.rejects(()=>gateStoredPages(db,7,[withoutScope]),/确认/);
  const forged=art.content.pptPages[0].visualReview.teacherReceipt;
  art.content.pptPages[0].visualReview.teacherReceipt={...forged,signature:'a'.repeat(64)};
  await assert.rejects(()=>gateStoredPages(db,7,[saved]),/确认/);
  art.content.pptPages[0].visualReview.teacherReceipt=forged;
  await assert.rejects(()=>save({...suggestion,imagePrompt:original.imagePrompt},true),/机器复核/);
  design.content={teachingGoals:'比较新修订的四类答案。'};
  await assert.rejects(()=>gateStoredPages(db,7,[saved]),/复核/);
  await save({...suggestion,teachingUnderstanding:'老师二次调整后的全新理解'},false);
  const fresh=await read();
  await assert.rejects(()=>gateStoredPages(db,7,[fresh]),/确认/);
  assert.ok(!fresh.visualReview.confirmed);
  const old=arts[0].content.pptPages[0],path=old.imagePath; old.imagePath='';old.compositeImagePath=path;
  const sample=(await gallery(db,7)).lessons.find(l=>l.lessonNumber===1).pages[0];
  await assert.rejects(()=>saveLessonVisualReview(db,{notebookId:7,lessonNumber:1,replaceExisting:true,reviewPages:[
    {pageId:sample.id,revision:sample.revision,...original,confirmed:false}]}),/已有图片/);
  assert.equal(arts[0].content.pptPages[0].compositeImagePath,path);
}
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
async function testWorkerKey() {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-receipt-'));
  const execFile=require('node:util').promisify(require('node:child_process').execFile);
  try {
    const children=await Promise.all(Array.from({length:3},()=>execFile(process.execPath,['-e',
      `process.stdout.write(require('./src/main/services/visual-review-receipt').makeMachineReceipt({notebookId:7,lessonNumber:2,pageId:'p1',sourceFingerprint:'src',original:{},suggestion:{}}).signature)`],{
      cwd:path.resolve(__dirname,'..'),env:{...process.env,YUKE_DATA_ROOT:tmp,YUKE_SESSION_SECRET:''}})));
    assert.equal(new Set(children.map(c=>c.stdout)).size,1);
    assert.ok(/^[0-9a-f]{64}$/.test(children[0].stdout));
    assert.deepEqual(fs.readdirSync(tmp),['.visual-review-signing-key']);
  } finally {
    const key=path.join(tmp,'.visual-review-signing-key');
    if (fs.existsSync(key)) fs.unlinkSync(key);
    fs.rmdirSync(tmp);
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
