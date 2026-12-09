'use strict';
const assert=require('node:assert/strict');
const {review,allowBatch}=require('../src/main/services/visual-sample-review.service');
const {saveLessonVisualReview}=require('../src/main/services/lesson-visual-review-save');
const scenes=require('../src/main/services/course-scene-plan.service');
const {buildBatchLessonPlan}=require('../src/shared/batch-lesson-context');
const {makePlanDecision}=require('../src/shared/lesson-visual-plan');
const {version}=require('../src/main/services/artifact-revision.service');
(async()=>{
  const page={id:'p1',pageNumber:1,needImage:true,title:'第2节课件',keyContent:['识别本页展示的资料'],imagePrompt:'一位学生在屏幕前比较两种模型',imagePath:'/lesson2.png',
    visualReview:{route:'ai',teachingUse:'根据本页材料比较判断条件的变化',teachingPlan:{evidence:[{id:'D',kind:'design',name:'本节设计',locator:'本节',excerpt:'比较判断条件'}]}}};
  const outline={id:2,type:'ppt_outline',stage:'ppt',metadata:{lessonNumber:2},content:{pptPages:[page]},createdAt:1};
  const arts=[{id:1,type:'schedule_table',confirmed:true,content:{schedule:[{session:2}],teachingPlan:{lessons:[{session:2}],audience:'本课'}}},outline,
    {id:3,type:'design_doc',stage:'design',metadata:{lessonNumber:2},confirmed:true,content:{},createdAt:1}];
  let wf={};
  const db={getNotebookById:async()=>({id:7,courseMaterials:[]}),listArtifacts:async()=>arts,getWorkflowState:async()=>wf,
    upsertWorkflowState:async(_,patch)=>{wf={...wf,...patch};},
    updateArtifact:async(id,patch,guard)=>{const art=arts.find(a=>a.id===id);assert.equal(guard.expectedRevision,version(art));Object.assign(art,patch);}};
  const read=()=>review(db,7,{action:'read'});
  const adopt=async(action,extra)=>{const r=await read();return review(db,7,{action,binding:r.binding,reviewVersion:r.reviewVersion,...extra});};
  await adopt('direction',{direction:'对照不同资料的课堂场景'});
  let initial=await read();
  // Existing exact legacy receipts remain accepted without a write-on-read migration.
  wf.visualSampleReview.samples={'本课':initial.choices[0].legacyKey};
  assert.equal((await read()).approved['本课'],true);
  await adopt('sample',{key:initial.choices[0].key,direction:initial.direction});
  const receipt=await allowBatch(db,7,[{_lessonNumber:2}]);
  const save=async confirmed=>{
    const all=(await scenes.gallery(db,7)).lessons.flatMap(l=>l.pages),p=all.find(p=>p._lessonNumber===2);
    const row=buildBatchLessonPlan([p],all,2).rows[0];
    const input={pageId:p.id,revision:p.revision,imagePrompt:p.imagePrompt,teachingUse:p.visualReview.teachingUse,lessonDecision:p.visualReview.lessonDecision,confirmed};
    if(row.blocked)input.lessonDecision=makePlanDecision(row,'accept','已核对教学设计中的对照关系与课堂用途');
    return saveLessonVisualReview(db,{notebookId:7,lessonNumber:2,replaceExisting:true,reviewPages:[input]});
  };
  await save(false);
  assert.equal((await read()).choices[0].key,initial.choices[0].key);
  await save(true);
  assert.ok(outline.content.pptPages[0].visualReview.teacherReceipt);
  assert.equal((await read()).approved['本课'],true);
  assert.deepEqual(await allowBatch(db,7,[{_lessonNumber:2}],receipt.receipts),receipt);
  // A historical page image for another lesson may point at the sample outline.
  arts.push({id:90,type:'ppt_page_image',parentArtifactId:2,createdAt:1,content:{lessonNumber:3,pageNumber:1,imagePath:'/lesson3.png'}});
  assert.deepEqual(await allowBatch(db,7,[{_lessonNumber:2}],receipt.receipts),receipt);
  const oldKey=(await read()).choices[0].priorKey;
  wf.visualSampleReview.samples['本课']=oldKey;
  assert.equal((await read()).approved['本课'],true);
  arts.pop();
  wf.visualSampleReview.samples['本课']=initial.choices[0].key;
  const stored=outline.content.pptPages[0];
  stored.keyContent=['实际教学内容变化'];
  assert.equal((await read()).approved['本课'],false);
  stored.keyContent=page.keyContent;
  stored.imagePrompt='改变画面场景';
  assert.equal((await read()).approved['本课'],false);
  stored.imagePrompt=page.imagePrompt;
  stored.imagePath='/new-image.png';
  assert.equal((await read()).approved['本课'],false);
  stored.imagePath=page.imagePath;
  assert.equal((await read()).approved['本课'],true);
  arts.push({id:4,type:'ppt_page_image',parentArtifactId:2,createdAt:1,content:{lessonNumber:2,pageNumber:1,imagePath:'/lesson2.png'}});
  initial=await read();await adopt('sample',{key:initial.choices[0].key,direction:initial.direction});
  arts[3].updatedAt=2;
  assert.equal((await read()).approved['本课'],false);
  console.log('PASS actual saveLessonVisualReview draft/confirm chain preserves visual sample key and batch receipt; content/prompt/image/version edits invalidate; exact legacy sample stays valid.');
})().catch(e=>{console.error(e);process.exitCode=1});
