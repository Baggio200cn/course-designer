'use strict';
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const Pg=require('../src/main/database/db-pg');
const scenes=require('../src/main/services/course-scene-plan.service');
const {editCourseImage}=require('../src/main/services/course-scene-editor.service');
const samples=require('../src/main/services/visual-sample-review.service');
(async()=>{
 const db=Pg.fromTenant('sample-pg-roundtrip');const book=await db.createNotebook({name:'PG 样页回读'});const notebookId=book.id;
 await db.upsertWorkflowState(notebookId,{pptExternalReferences:require('./deploy/fixtures/nightly-ppt-references.json'),visualWorld:{anchors:[{term:'学生',sourceId:'M1',sourceName:'课堂资料',evidence:'学生比较两种模型',lessonNumbers:[2],kind:'人物'}]}});
 await db.createArtifact({notebookId,stage:'schedule',type:'schedule_table',status:'confirmed',confirmed:true,content:{schedule:[{session:2}],teachingPlan:{lessons:[{session:2,minutes:120,activities:[]}],points:[],audience:'本课'}}});
 await db.createArtifact({notebookId,stage:'design',type:'design_doc',status:'confirmed',confirmed:true,metadata:{lessonNumber:2},content:{lessonMeta:{lessonNumber:2}}});
 await db.createArtifact({notebookId,stage:'ppt',type:'ppt_outline',status:'draft',metadata:{lessonNumber:2},content:{pptPages:[{
   id:'p1',pageNumber:1,needImage:true,title:'第2节课件',keyContent:['学生比较两种模型'],imagePrompt:'一位学生在屏幕前比较两种模型',
   visualReview:{version:1,route:'ai',teachingUse:'学生比较两种模型，理解同一任务的不同输出',lessonDraft:true}
 }]}});
 const get=async()=>(await scenes.gallery(db,notebookId)).lessons.find(l=>l.lessonNumber===2).pages[0];
 const read=()=>samples.review(db,notebookId,{action:'read'});
 let r=await read();await samples.review(db,notebookId,{action:'direction',binding:r.binding,reviewVersion:r.reviewVersion,direction:'资料对照'});
 const p=await get();
 const {page:saved}=await editCourseImage(db,{notebookId,lessonNumber:2,pageId:p.id,revision:p.revision,courseGalleryAction:'save',imagePrompt:p.imagePrompt,teachingUse:p.visualReview.teachingUse,reviewed:true},()=>{throw Error('save 不应调用模型');});
 assert.equal(saved.revision,(await get()).revision,'save receipt must match authoritative JSONB readback');
 let calls=0;const request={notebookId,lessonNumber:2,pageId:p.id,revision:saved.revision,courseGalleryAction:'generate',acceptCharge:true};
 await assert.rejects(editCourseImage(db,request,async()=>{calls++;throw Error('HTTP 400 endpoint that is currently closed or temporarily unavailable. Request id: req-safe-123 token=sk-private-test https://private.invalid/key');}),/endpoint/);
 let rejected=await get();
 assert.equal(rejected.visualReview.generationOrder.status,'rejected');
 assert.equal(rejected.visualReview.generationOrder.failure.code,'ENDPOINT_UNAVAILABLE');
 assert.equal(rejected.visualReview.generationOrder.failure.httpStatus,400);
 assert.equal(rejected.visualReview.generationOrder.failure.requestId,'req-safe-123');
 assert.ok(!JSON.stringify(rejected.visualReview.generationOrder).includes('sk-private'));
 assert.ok(!JSON.stringify(rejected.visualReview.generationOrder).includes('private.invalid'));
 r=await read();assert.equal(r.choices.length,0);assert.equal(r.failedSamples[0].failure.code,'ENDPOINT_UNAVAILABLE');
 await assert.rejects(editCourseImage(db,request,async()=>{calls++;throw Error('duplicate');}),/变化/);
 assert.equal(calls,1);
 const retrySaved=await editCourseImage(db,{notebookId,lessonNumber:2,pageId:p.id,revision:rejected.revision,courseGalleryAction:'save',imagePrompt:rejected.imagePrompt,teachingUse:rejected.visualReview.teachingUse,reviewed:true});
 assert.equal(retrySaved.page.revision,(await get()).revision);
 const retryRequest={...request,revision:retrySaved.page.revision};
 const output=await editCourseImage(db,retryRequest,async()=>{calls++;return {success:true,data:{page:{imagePath:'/fixture/generated-sample.png',imageProvider:'ark',imageEndpointId:'ep-visual-fixture'}}};});
 assert.equal(output.page.revision,(await get()).revision,'generate receipt must match authoritative JSONB readback');
 assert.equal((await get()).imagePath,'/fixture/generated-sample.png');
 r=await read();assert.equal(r.choices.length,1);assert.equal(r.choices[0].page.imagePath,'/fixture/generated-sample.png');
 assert.equal(r.choices[0].page.imageProvider,'ark');assert.equal(r.choices[0].page.imageEndpointId,'ep-visual-fixture');
 await samples.review(db,notebookId,{action:'sample',binding:r.binding,reviewVersion:r.reviewVersion,key:r.choices[0].key,direction:r.direction});
 assert.equal((await read()).approved['本课'],true);
 await assert.rejects(editCourseImage(db,request,async()=>{calls++;throw Error('duplicate');}),/变化/);
 assert.equal(calls,2);
 assert.equal((await read()).failedSamples.length,0);
 console.log('PASS managed sample: real PG JSONB gallery → save → rejected terminal receipt → explicit retry → generated image → review choice → adoption; revisions agree, stale repeat cannot charge.');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>Pg.closeAll());
