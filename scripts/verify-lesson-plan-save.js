'use strict';
const assert=require('node:assert/strict');
const {saveLessonVisualReview,confirmedGenerationPages}=require('../src/main/services/lesson-visual-review-save');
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
  const db={getWorkflowState:async()=>({}),listArtifacts:async()=>arts,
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
  console.log('Lesson preflight: save-only, isolated lesson, same page IDs, existing images, stale edits, new repeats and omitted page verified.');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
