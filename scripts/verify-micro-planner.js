'use strict';
const assert = require('assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
process.env.YUKE_PG_URL = 'pglite://memory';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-micro-planner-'));
require('../src/main/host/electron').__setHost({ app: { getPath: () => tmp, isPackaged: false } });
const Pg = require('../src/main/database/db-pg'), Json = require('../src/main/database/db-simple');
const svc = require('../src/main/services/micro-planner.service');
const { buildSync } = require('esbuild');
const code = buildSync({ entryPoints: [path.resolve('src/renderer/src/v2/workbench/lesson-matrix.js')], bundle: true, format: 'cjs', write: false }).outputFiles[0].text;
const exportsHolder = { exports: {} }; new Function('module', 'exports', code)(exportsHolder, exportsHolder.exports);
const { buildLessonMatrix } = exportsHolder.exports;
const { isArtifactConfirmed } = require('../src/main/v2/contracts');
async function run(db, name) {
  const nb = await db.createNotebook({ name: '片头隔离测试' }), p = { notebookId: nb.id, lessonNumber: 1 };
  const ids = [];
  for (const [stage, type] of [['design','design_doc'],['ppt','ppt_outline'],['lecture','lecture_final']]) {
    const a = await db.createArtifact({ notebookId: nb.id, stage, type, confirmed: true, status: 'confirmed', metadata: { lessonNumber: 1 }, content: { finalScript: '先澄清需求再选择方案。'.repeat(20), title: '需求访谈', imageBase64: 'PRIVATE-BINARY-NOT-SENT' } }); ids.push(a.id);
  }
  const shot = (method, seconds, i) => ({ seconds, method, visual: '老师展示需求卡', narration: '先把需求说清楚，再选择适合的方案。', prompt: method === 'ai' ? '需求卡示意，非真实客户资料' : '', sources: [String(ids[1]), String(ids[2])], review: '核对是否与本节需求访谈任务相符' });
  const plan = { title: '从问题到范围', goal: '引出需求澄清任务', shots: [shot('ai',10),shot('teacher',25),shot('slide',25)], teacherTasks: ['准备老师录音并按实际语速校准时长'] };
  let sent, output = { reply: '可以先提问，再展示范围卡。', plan }, calls = 0;
  const client = { endpointId: 'isolated-fixture', lastMeta: { model: 'fixture', provider: 'fixture' }, chatJson: async x => { calls++; sent = x; return output; } };
  const request = async mode => { const s = svc.publicState(await svc.read(db,p)); return { ...p, sourceVersion: s.sourceVersion, sessionVersion: s.sessionVersion, mode, durationSec:60, message:'请策划一分钟教师口播片头' }; };
  const candidate = await svc.chat(db, await request('plan'), client);
  assert.equal(sent.userPrompt.includes('PRIVATE-BINARY-NOT-SENT'),false);
  assert.equal((await db.getArtifactsByNotebook(nb.id)).filter(a=>a.type==='video_prompt').length,0,'candidate must not write target');
  assert.equal(candidate.proposal.plan.shots.length,3);
  assert.equal(candidate.messages.at(-1).result.id,candidate.proposal.id,'each plan reply retains its own result');
  const preview=svc.publicState(await svc.read(db,p));
  const frameState = await svc.read(db,p), deck = frameState.sources.find(s=>s.type==='ppt_outline');
  const imageDir = path.join(tmp,'generated-composites',String(nb.id)), foreignDir=path.join(tmp,'other-teacher',String(nb.id));
  fs.mkdirSync(imageDir,{recursive:true}); fs.mkdirSync(foreignDir,{recursive:true});
  const own=path.join(imageDir,'composite-p1-123.png'), foreign=path.join(foreignDir,'composite-p1-123.png');
  fs.writeFileSync(own,'own'); fs.writeFileSync(foreign,'foreign');
  deck.content={pptPages:[{compositeImagePath:own},{compositeImagePath:own,_compositeStale:true},{compositeImagePath:foreign}]};
  assert.deepEqual(svc.publicState(frameState).slideCards.map(s=>s.compositePath),[fs.realpathSync(own),'','']);
  deck.usable=false; assert.deepEqual(svc.publicState(frameState).slideCards,[]);
  const clipper=require('../src/main/services/micro-preview-clip');
  const sandbox=fs.mkdtempSync(path.join(tmp,'clip-')), clipFile=path.join(sandbox,'example.mp4');
  const clipDb={getNotebookById:id=>db.getNotebookById(id),getArtifactsByNotebook:id=>db.getArtifactsByNotebook(id),createArtifact:a=>db.createArtifact(a),getApiKey:async k=>({ai_provider:'moma',moma:'fixture',moma_model_video:'fixture-video'})[k]};
  let videoRequests=0;
  const deps={db:clipDb,app:{getPath:()=>sandbox},videoGeneratorService:{generateVideo:async args=>{
    videoRequests++;assert.equal(args.durationSec,15);assert.equal(args.onlyProvider,'moma');assert.equal(args.previewPrompts.length,2);
    assert(args.previewPrompts[0].includes('8秒'));assert(args.previewPrompts[1].includes('2秒') && args.previewPrompts[1].includes('5秒'));fs.writeFileSync(clipFile,'test');return {videoPath:clipFile,resourceId:1};
  }}};
  await assert.rejects(clipper.generate(deps,{...p,previewKey:preview.clip.key}),/确认计费/);
  await assert.rejects(clipper.generate(deps,{...p,previewKey:'old',approvedCharge:true}),/请刷新/);assert.equal(videoRequests,0);
  await assert.rejects(clipper.generate(deps,{...p,previewKey:preview.clip.key,expectedVideoModel:'other',approvedCharge:true}),/模型配置已经变化/);assert.equal(videoRequests,0);
  const paid={...p,previewKey:preview.clip.key,expectedVideoModel:'fixture-video',approvedCharge:true};
  const rejected={...deps,videoGeneratorService:{generateVideo:async()=>{throw Object.assign(Error('券余额不足'),{momaFirstCreateRejected:true});}}};
  await assert.rejects(clipper.generate(rejected,paid),/原稿上重新确认/);
  await assert.rejects(clipper.generate(deps,{...paid,approvedCharge:false}),/确认计费/);
  assert.equal(videoRequests,0);
  const ambiguousDir=fs.mkdtempSync(path.join(tmp,'uncertain-'));
  const ambiguous={...deps,app:{getPath:()=>ambiguousDir},videoGeneratorService:{generateVideo:async()=>{throw Error('timeout');}}};
  await assert.rejects(clipper.generate(ambiguous,paid),/timeout/);
  await assert.rejects(clipper.generate(ambiguous,paid),/已有提交记录/);
  await clipper.generate(deps,{...p,previewKey:preview.clip.key,expectedVideoModel:'fixture-video',approvedCharge:true});
  assert.equal((await clipper.generate(deps,{...p,previewKey:preview.clip.key,expectedVideoModel:'fixture-video',approvedCharge:true})).reused,true);
  assert.equal(videoRequests,1);assert.equal(svc.publicState(await svc.read(db,p)).clip.videoPath,clipFile);
  assert.match(preview.sources[1].preview,/先澄清需求/);assert(!JSON.stringify(preview.sources).includes('PRIVATE-BINARY-NOT-SENT'));
  const discussionDraft=structuredClone(candidate.proposal.plan);discussionDraft.shots[0].narration='在讨论前手动修改的口播';
  const discussed=await svc.chat(db,{...await request('discuss'),draftPlan:discussionDraft},client);
  assert.equal(discussed.proposal.id,candidate.proposal.id);
  assert.deepEqual(discussed.proposal.plan,candidate.proposal.plan,'a question must not persist unsaved editor fields');
  assert.equal(JSON.parse(sent.userPrompt).currentPlan.shots[0].narration,discussionDraft.shots[0].narration);
  assert(!JSON.parse(sent.userPrompt).history.some(m => m.result),'historical snapshots do not inflate model input');
  assert.notEqual(discussed.messages.find(m=>m.result)?.result.plan.shots[0].narration,discussionDraft.shots[0].narration,'earlier result remains immutable');
  assert.equal((await svc.read(db,{...p,lessonNumber:2})).sources.some(x=>x.usable),false,'no cross-lesson fallback');
  const n=calls; await assert.rejects(()=>svc.chat(db,{...p,sourceVersion:'old',message:'test'},client),/已变化/); assert.equal(calls,n);
  await assert.rejects(()=>svc.apply(db,{...p,proposalId:candidate.proposal.id}),/明确采用/);
  const bad = structuredClone(plan); bad.shots[0].sources=['invented'];
  await assert.rejects(()=>svc.apply(db,{...p,proposalId:candidate.proposal.id,accepted:true,plan:bad}),/缺少本节/);
  const edited=structuredClone(plan);edited.shots[1].narration='老师手动修订后的口播';
  const applied=await svc.apply(db,{...p,proposalId:candidate.proposal.id,accepted:true,plan:edited});
  const a=await db.getArtifactById(applied.artifactId);
  assert.equal(a.confirmed,false);assert.equal(a.status,'draft');assert.equal(a.metadata.lessonNumber,1);
  assert.equal(a.content.narrationScript.body[1].narration,'老师手动修订后的口播');
  assert.equal(svc.publicState(await svc.read(db,p)).proposal.plan.shots[1].narration,'老师手动修订后的口播','saved candidate download must retain teacher edits');
  assert.equal(a.content.jimengPrompts.length,1,'teacher/slide shots do not require AI prompts');
  assert.equal(require('../src/main/services/batch-review.service').reviewVideoLesson(a).blockCount,0);
  assert.equal((await svc.apply(db,{...p,proposalId:candidate.proposal.id,accepted:true})).alreadyApplied,true);
  const confirmationHandlers=new Map();
  require('../src/main/ipc/v2/micro-video.handlers').register({handle:(ch,fn)=>confirmationHandlers.set(ch,fn)},()=>({db}));
  const confirm=()=>confirmationHandlers.get('v2:confirmMicroVideo')({}, {...p,artifactId:applied.artifactId});
  const confirmation=await confirm();
  assert.equal(confirmation.success,true,'new 60-second package can be explicitly confirmed');
  assert.equal(confirmation.data.archived,true,'video must be archived before test database closes');
  assert.equal((await db.getArtifactById(applied.artifactId)).confirmed,true);
  assert.equal(svc.publicState(await svc.read(db,p)).target.confirmed,true);
  // Real database batch path: one confirmed sample, source-pinned candidates, no paid duplicate retry.
  const batch=require('../src/main/services/micro-planner-batch.service');
  await db.createArtifact({notebookId:nb.id,stage:'schedule',type:'schedule_table',confirmed:true,status:'confirmed',content:{schedule:[1,2,3].map(session=>({session,content:`第${session}节主题`}))}});
  const nextIds=[];
  for(const type of ['ppt_outline','lecture_final'])nextIds.push((await db.createArtifact({notebookId:nb.id,stage:type==='ppt_outline'?'ppt':'lecture',type,confirmed:true,status:'confirmed',metadata:{lessonNumber:2},content:{finalScript:'第二节独立知识与案例'.repeat(20)}})).id);
  assert((await batch.course(db,p)).lessons.find(l=>l.lessonNumber===2).missing.includes('教学设计'));
  await db.createArtifact({notebookId:nb.id,stage:'design',type:'design_doc',confirmed:true,status:'confirmed',metadata:{lessonNumber:2},content:{title:'第二节教学设计'}});
  const overview=await batch.course(db,p);assert.equal(overview.lessons.length,3);assert(overview.lessons[0].confirmed);assert(overview.lessons[1].eligible);assert(!overview.lessons[2].eligible);
  const batchRequest={...p,sampleLessonNumber:1,sampleVersion:overview.lessons[0].targetVersion,brief:'教师口播为主，先提问',items:[overview.lessons[1]]};
  const prepared=await batch.prepare(db,batchRequest);assert.equal(prepared.length,1);
  const mixed=await batch.selectBatch(db,{...batchRequest,items:[overview.lessons[1],overview.lessons[0],overview.lessons[2]]});
  assert.deepEqual(mixed.items.map(i=>i.lessonNumber),[2]);assert.deepEqual(mixed.skipped.map(i=>i.lessonNumber),[1,3]);
  const batchHandlers=new Map();let registered;
  require('../src/main/ipc/v2/batch-run.handlers').register({handle:(ch,fn)=>batchHandlers.set(ch,fn)},()=>({db}));
  global.__yukeJobs={enabled:true,latest:async()=>null,enqueue:async options=>{registered=options;return {job:{id:900},reused:false};}};
  try {
    const started=await batchHandlers.get('v2:batchRunStart')({}, {...batchRequest,items:[overview.lessons[1],overview.lessons[2]],stage:'micro_intro',concurrency:4,fix:true});
    assert.equal(started.success,true,started.error);assert.equal(registered.maxAttempts,1);assert.equal(registered.payload.concurrency,1);assert.equal(registered.payload.fix,false);
    assert.deepEqual(started.data.skipped.map(l=>l.lessonNumber),[3]);
    assert.equal(registered.payload.items[0].payload.sourceVersion,overview.lessons[1].sourceVersion);
  } finally { delete global.__yukeJobs; }
  await assert.rejects(()=>batch.prepare(db,{...batchRequest,items:[overview.lessons[0]]}),/不能加入/);
  await assert.rejects(()=>batch.prepare(db,{...batchRequest,items:[overview.lessons[2]]}),/不能加入/);
  let batchCalls=0;
  const call=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const bClient={endpointId:'isolated-batch',chatAgent:async ({messages})=>{
    const data=JSON.parse(messages[1].content);
    assert.equal(data.lessonNumber,2);
    assert(!data.sourceSummary.some(s=>ids.includes(s.id)));
    assert.deepEqual(Object.keys(data.sampleStyle).sort(),['durationSec','methods']);
    assert(data.sampleStyle.methods.every(m=>Object.keys(m).sort().join(',')==='method,seconds'));
    batchCalls++;
    if(batchCalls===1) return {role:'assistant',tool_calls:nextIds.map((id,i)=>call('read_source',{id:String(id)},'read'+i))};
    if(batchCalls===2) return {role:'assistant',tool_calls:[call('set_plan',{
      plan:{...plan,shots:plan.shots.map(s=>({...s,narration:'第二节独立知识与案例',sources:nextIds.map(String)}))},
      evidence:nextIds.map(id=>({sourceId:String(id),quote:'第二节独立知识与案例'}))
    },'write')]};
    return {role:'assistant',content:'已根据第二节资料保存候选。'};
  }};
  const item={notebookId:nb.id,lessonNumber:2,...prepared[0].payload};
  await batch.runItem(db,item,()=>bClient);const callsForOneItem=batchCalls;
  assert.equal(callsForOneItem,3);
  await batch.runItem(db,item,()=>bClient);assert.equal(batchCalls,callsForOneItem);
  const afterBatch=await batch.course(db,p);assert.equal(afterBatch.lessons[1].hasCandidate,true);assert.equal(afterBatch.lessons[1].confirmed,false);
  assert.equal((await db.getArtifactsByNotebook(nb.id)).filter(a=>a.type==='video_prompt').length,1,'batch creates candidates, never adopts or confirms them');
  const exportCourse=await db.createNotebook({name:'独立勾选下载样本'});
  const e={notebookId:exportCourse.id};
  await db.createArtifact({...e,stage:'schedule',type:'schedule_table',confirmed:true,status:'confirmed',content:{schedule:[1,2,3].map(session=>({session,topic:'课次'+session}))}});
  for(const n of [1,2,3]) {
    for(const [stage,type] of [['design','design_doc'],['ppt','ppt_outline'],['lecture','lecture_final']]) await db.createArtifact({...e,stage,type,confirmed:true,status:'confirmed',metadata:{lessonNumber:n},content:{title:'第'+n+'节来源',finalScript:'先阅读这一节的关键证据，再记录可能的风险。'.repeat(12)}});
    const s=await svc.read(db,{...e,lessonNumber:n});
    await db.createArtifact({...e,stage:'video',type:'video_prompt',confirmed:true,status:'confirmed',metadata:{lessonNumber:n},
      content:{_introPackage:{...plan,durationSec:60,shots:plan.shots.map((shot,i)=>({...shot,id:i+1,sources:[String(s.sources[1].id)]})),title:'第'+n+'节片头',sourceVersion:s.sourceVersion}}});
  }
  const choices=(await batch.course(db,e)).lessons;
  const picked=await batch.selectedExport(db,{...e,exportLessons:[choices[0],choices[1]]});
  assert.deepEqual(picked.states.map(s=>s.lessonNumber),[1,2]);assert.equal(picked.skipped.length,0);
  const reopened=await svc.read(db,{...e,lessonNumber:2});
  await db.updateArtifact(reopened.sources[0].id,{dirty:true});
  const stalePick=await batch.selectedExport(db,{...e,exportLessons:[choices[0],choices[1]]});
  assert.deepEqual(stalePick.states.map(s=>s.lessonNumber),[1]);assert.deepEqual(stalePick.skipped.map(s=>s.lessonNumber),[2]);
  assert((await batch.course(db,e)).lessons[2].confirmed,'未选的第三节保持可导出，但不夹带入包');
  await assert.rejects(()=>batch.prepare(db,batchRequest),/不能加入/);
  await db.updateArtifact(nextIds[0],{content:{finalScript:'第二节新内容'}});
  await assert.rejects(()=>batch.runItem(db,{...item,batchRequestId:'new-attempt'},()=>bClient),/已变化/);assert.equal(batchCalls,callsForOneItem);
  const next=await svc.chat(db,await request('plan'),client);
  await db.updateArtifact(ids[2],{content:{finalScript:'老师更新了讲稿，旧方案应当过期。'.repeat(12)}});
  assert.equal((await confirm()).success,false,'changed upstream cannot confirm the stale package');
  await assert.rejects(()=>svc.apply(db,{...p,proposalId:next.proposal.id,accepted:true}),/已过期/);
  const stale = await svc.read(db, p);
  const reviewedSources = { targetVersion: stale.targetVersion, sourceVersion: stale.sourceVersion };
  const recheck = (review) => confirmationHandlers.get('v2:confirmMicroVideo')({}, { ...p, artifactId: applied.artifactId, reviewedSources: review });
  assert.equal((await recheck({ ...reviewedSources, sourceVersion: 'obsolete' })).success, false);
  assert.equal((await recheck(reviewedSources)).success, true);
  const rebound = await svc.read(db, p);
  assert.deepEqual(rebound.target.content._introPackage.shots, stale.target.content._introPackage.shots);
  assert.equal(rebound.target.content._introPackage.sourceVersion, rebound.sourceVersion);
  assert.equal(rebound.target.content._introPackage.sourceReview.priorSourceVersion, stale.target.content._introPackage.sourceVersion);
  await db.updateArtifact(ids[2],{confirmed:false,status:'draft'});
  await assert.rejects(()=>request('plan').then(r=>svc.chat(db,r,client)),/先确认/);
  output={reply:'两个方向供老师选择'};
  assert.equal((await svc.chat(db,await request('discuss'),client)).proposal,null);
  output='{invalid';await assert.rejects(()=>request('discuss').then(r=>svc.chat(db,r,client)));
  await assert.rejects(()=>svc.read(db,{...p,notebookId:nb.id+99999}),/无权访问/);
  const handlers=new Map();
  for(const mod of ['quiz','homework'])require(`../src/main/ipc/v2/${mod}.handlers`).register({handle:(ch,fn)=>handlers.set(ch,fn)},()=>({db}));
  for (const stage of ['quiz','homework']) {
    const a=await db.createArtifact({notebookId:nb.id,type:`${stage}_set`,stage,confirmed:true,status:'confirmed',metadata:{lessonNumber:1},content:{questions:[],tasks:[]}});
    await db.createArtifact({notebookId:nb.id,type:`${stage}_set`,stage,status:'deleted',metadata:{lessonNumber:1},content:{}});
    const load=async()=>{const r=await handlers.get(`v2:${stage}List`)(null,nb.id);assert.equal(r.success,true);return r.data[stage==='quiz'?'quizzes':'homeworks'];};
    const rows=await load();assert.equal(rows.length,1);assert.equal(rows[0].type,`${stage}_set`);assert.equal(rows[0].metadata.lessonNumber,1);
    const matrix=items=>buildLessonMatrix({scheduleRows:[{session:1}],stageArtifacts:{[stage]:items},primaryTypes:{[stage]:[`${stage}_set`]},isConfirmed:isArtifactConfirmed});
    assert.equal(matrix(rows)[0].products[stage],'done');
    await db.updateArtifact(a.id,{dirty:true});assert.equal(matrix(await load())[0].products[stage],'dirty');
  }
  console.log(`${name}: source boundaries, input minimization, explicit adoption, manual edit, version guard, idempotence, JSON failures, quiz/homework green + dirty states PASS`);
  return nb.id;
}
(async()=>{
 await require('./test-micro-agent-tools')();
 try { await run(new Json(),'JSON'); const db=Pg.fromTenant('micro-planner-test');const id=await run(db,'Postgres');const other=Pg.fromTenant('other');await assert.rejects(()=>svc.read(other,{notebookId:id,lessonNumber:1}),/无权访问/);console.log('Postgres cross-tenant denial PASS'); }
 finally { await Pg.closeAll(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
