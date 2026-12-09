'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {once} = require('node:events');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'yuke-gallery-dispatch-'));
Object.assign(process.env,{YUKE_PG_URL:'pglite://memory',YUKE_PORT:'0',YUKE_WORKER:'external',
  YUKE_DATA_ROOT:tmp,YUKE_FEEDBACK_AUTOIMPORT:'0'});
const pg=require('../src/main/database/pg/client');
const db=require('../src/main/database/db-pg').fromTenant('course-A');
let server;
async function run() {
  const {galleryDispatch}=require('../src/server/gallery-dispatch');
  const review={notebookId:1,lessonNumber:2,courseLessonMachineReview:true,reviewPages:[{pageId:'p1'}]};
  for(const repairExceptions of [true,false]){
    const dispatched=galleryDispatch('v2:pptStoryboardPrompts',[{...review,repairExceptions}]);
    assert.equal(dispatched.inline,false);
    assert.equal(dispatched.payload.repairExceptions,repairExceptions);
  }
  assert.throws(()=>galleryDispatch('v2:pptStoryboardPrompts',[{...review,repairExceptions:'yes'}]),/repairExceptions/);
  const ctx=require('../src/server/context');
  ctx.saveInvites({'course-A':{name:'测试老师'},'course-B':{name:'其他账号'}});
  server=require('../src/server/server').server;
  if (!server.listening) await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/yuke';
  async function login(code) {
    const response=await fetch(base+'/api/login',{method:'POST',body:JSON.stringify({code})});
    return response.headers.get('set-cookie').split(';')[0];
  }
  const cookie=await login('course-A'), other=await login('course-B');
  const post=async(payload, opts={})=>{
    const r=await fetch(base+'/api/ipc/v2:pptStoryboardPrompts'+(opts.inline?'?inline=1':''),{method:'POST',
      headers:{cookie:opts.cookie||cookie,'Content-Type':'application/json'},body:JSON.stringify({args:[payload]})});
    return {code:r.status,data:await r.json()};
  };
  const nb=await db.createNotebook({name:'测试课'}), notebookId=nb.id;
  const page={id:'p1',pageNumber:1,pageType:'封面',needImage:true,title:'审阅',keyContent:['核对证据'],imagePrompt:'证据表'};
  const outline=await db.createArtifact({notebookId,stage:'ppt',type:'ppt_outline',status:'confirmed',confirmed:true,
    metadata:{lessonNumber:1},content:{pptPages:[page]}});
  const jobs=require('../src/main/jobs/job-store');
  // Simulate an occupied external worker; no actual provider is installed in this fixture.
  await jobs.workerHeartbeat('fixture-worker');
  const backlog=await jobs.enqueue({tenant:'course-A',channel:'v2:generatePptPlan',payload:{notebookId}});
  const get=async()=>{const r=await post({notebookId,courseGallery:true});assert.equal(r.data.__result.success,true);return r.data.__result.data.lessons[0].pages[0];};
  const start=await get();
  const action={notebookId,lessonNumber:1,pageId:'p1',revision:start.revision};
  const saved=await post({...action,courseGalleryAction:'save',imagePrompt:'另一张表',teachingUse:'核对来源',reviewed:true});
  assert.equal(saved.data.__result.success,true);
  assert.equal(saved.data.__result.data.page.imagePrompt,'另一张表');
  assert.equal((await jobs.list({tenant:'course-A'})).length,1);
  const stale=await post({...action,courseGalleryAction:'save',imagePrompt:'过时',teachingUse:'过时'});
  assert.match(stale.data.__result.error,/刷新/);
  const wrong=await post({notebookId,courseGallery:true},{cookie:other});
  assert.equal(wrong.data.__result.success,false);
  const forged=await post({notebookId,courseGallery:true,courseGalleryAction:'generate',acceptCharge:true});
  assert.equal(forged.code,400);assert.equal(forged.data.__job,undefined);
  const noCharge=await post({...action,courseGalleryAction:'generate',revision:saved.data.__result.data.page.revision},{inline:true});
  assert.ok(noCharge.data.__job?.id);
  const persisted=await jobs.get(noCharge.data.__job.id,'course-A');
  const handler=require('../src/server/electron-shim').handlers.get('v2:pptStoryboardPrompts');
  const refused=await ctx.runAs({userId:'course-A'},()=>handler({},persisted.payload));
  assert.equal(refused.success,false);assert.match(refused.error,/计费|确认/);
  const art=await db.getArtifactById(outline.id);
  await db.updateArtifact(outline.id,{content:{...art.content,pptPages:art.content.pptPages.map(p=>({...p,visualReview:{...p.visualReview,generationOrder:{id:'old',status:'unknown',startedAt:0}}}))}});
  const latest=await get();
  const clear=await post({...action,revision:latest.revision,courseGalleryAction:'reconcile',confirmedNoActiveOrder:true});
  assert.equal(clear.data.__result.data.page.visualReview.generationOrder.status,'reconciled');
  assert.equal((await jobs.list({tenant:'course-A'})).length,2);
  assert.equal((await jobs.get(backlog.job.id,'course-A')).status,'queued');
  assert.equal(persisted.maxAttempts,1,'single-page paid job must not replay automatically');
  await pg.query("UPDATE jobs SET status='done', result=$2::jsonb WHERE id=$1",[persisted.id,JSON.stringify({
    success:false,error:'HTTP 400 endpoint currently closed. request_id: safe-1920 token=sk-private-fixture'})]);
  const history=async(ln,session=cookie)=>(await fetch(base+'/api/jobs?'+new URLSearchParams({notebookId,lessonNumber:ln,samplePageId:'p1'}),{headers:{cookie:session}})).json();
  const receipt=(await history(1)).jobs[0];
  assert.equal(receipt.id,persisted.id);assert.equal(receipt.status,'done');assert.equal(receipt.result.success,false);
  assert.equal(receipt.failure.code,'ENDPOINT_UNAVAILABLE');assert.equal(receipt.failure.httpStatus,400);
  assert.equal(receipt.failure.requestId,'safe-1920');assert.ok(!JSON.stringify(receipt).includes('sk-private-fixture'));
  assert.deepEqual((await history(2)).jobs,[]);assert.deepEqual((await history(1,other)).jobs,[]);
  console.log('Gallery HTTP/PG: read, save, and reconciliation stayed inline with a backlog; malformed/cross-tenant requests rejected; real generation still queued and checked consent.');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  if(server)await new Promise(resolve=>server.close(resolve));
  await pg.closeAll();fs.rmSync(tmp,{recursive:true,force:true});
});
