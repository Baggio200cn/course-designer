'use strict';

const { STAGE_PRIMARY_TYPE, isArtifactConfirmed } = require('../v2/contracts');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const { version } = require('./artifact-revision.service');
const { readLessonBlueprint } = require('./teaching-plan-contract.service');
const { newerArtifact, scheduleRows } = require('../ipc/v2/autopath.handlers');
const { lessonMetaFromDesign } = require('../ipc/v2/batch-step.handlers');
const { invokeHandlerWithEvent } = require('../ipc/_invoke');

const required = { ppt:['design'], lecture:['design','ppt'], quiz:['design','ppt','lecture'], homework:['design','lecture'], video:['design','ppt','lecture'] };
const names = { design:'教学设计', ppt:'课件', lecture:'讲稿', quiz:'在线测验', homework:'课后作业', video:'教学视频任务包' };
const channels = { ppt:'v2:pptLessonBatchStep',lecture:'v2:lectureLessonBatchStep',quiz:'v2:quizLessonBatchStep',homework:'v2:homeworkLessonBatchStep' };
const key = c => c.lessonNumber + ':' + c.stage;
const usable = a => isArtifactConfirmed(a) && !a.dirty && a.status !== 'review_needed';

function makeRows(schedule, artifacts, notebook) {
  const byLesson = new Map();
  for (const a of artifacts) {
    if (!a || a.status === 'deleted') continue;
    const n = getArtifactLessonNumber(a) || (schedule.length === 1 ? Number(schedule[0].session) : null);
    const k = n + ':' + a.type;
    if (!byLesson.has(k) || newerArtifact(a,byLesson.get(k))) byLesson.set(k,a);
  }
  return schedule.map(row => {
    const lessonNumber=Number(row.session), find=type=>byLesson.get(lessonNumber+':'+type);
    let blueprint, blueprintError;
    try { blueprint = readLessonBlueprint(artifacts, notebook.courseMaterials || [],lessonNumber); }
    catch (e) { blueprintError=e.message; }
    if (!blueprint) blueprintError=blueprintError || '请先确认含教学依据的本节蓝图';
    const cells = Object.keys(required).map(stage => {
      const target=find(STAGE_PRIMARY_TYPE[stage]);
      const videoDraft=stage==='video' && find('micro_planner_session')?.content?.proposal?.plan;
      const deps=required[stage].map(s=>find(STAGE_PRIMARY_TYPE[s]));
      const missing=required[stage].filter((s,i)=>!usable(deps[i])).map(s=>names[s]);
      const sourceVersion=JSON.stringify([blueprint?.version || null, ...deps.map(a=>a ? [a.id,version(a)]:null)]);
      let state='ready',reason='可制作';
      if (target || videoDraft) {
        state=usable(target)?'confirmed':'draft';
        reason=state==='confirmed'?'已确认':target?.dirty?'已有稿件，需复核':'已有草稿，待审核';
      } else if (blueprintError || missing.length) {
        state='waiting'; reason=blueprintError || ('待确认'+missing.join('、'));
      }
      return {lessonNumber,stage,state,reason,sourceVersion};
    });
    return {lessonNumber,topic:String(row.topic||row.content||''),cells};
  });
}
async function overview(db, notebookId) {
  const notebook=await db.getNotebookById(notebookId);
  if (!notebook) throw Error('课程不存在或无权访问');
  const schedule = await scheduleRows(db, notebookId);
  const artifacts = await db.listArtifacts({ notebookId });
  const rows = makeRows(schedule,artifacts,notebook);
  const prep=require('./lecture-preparation.service');
  for(const row of rows) {
    const cell=row.cells.find(c=>c.stage==='lecture' && c.state==='ready');
    if(!cell)continue;
    const approval=prep.latest(artifacts,'lecture_framework_approval',row.lessonNumber);
    if(approval) {
      const loaded=await prep.load(db,notebookId,row.lessonNumber,{snapshotOnly:true});
      if(loaded.preparation.approvedFramework && !loaded.preparation.blocking.length) {
        cell.sourceVersion=JSON.stringify([cell.sourceVersion,approval.id,approval.content.fingerprint]);
        continue;
      }
    }
    cell.state='waiting';cell.reason='请在本节讲稿的「参考素材」核对逐页依据并确认框架';
  }
  return rows;
}
function select(rows, selection) {
  if (!Array.isArray(selection) || !selection.length || selection.length>1000) throw Error('请选择1至1000个制作项');
  const candidates=new Map(rows.flatMap(r=>r.cells).map(c=>[key(c),c]));
  const seen=new Set();
  return selection.map(input=>{
    const c=input && candidates.get(key(input));
    if (!c || seen.has(key(c))) throw Error('课次或材料选择无效或重复');
    seen.add(key(c));
    if (c.state!=='ready' || c.sourceVersion!==input.sourceVersion) throw Error('第'+c.lessonNumber+'节'+names[c.stage]+'已变化，请刷新后选择。'+c.reason);
    return {lessonNumber:c.lessonNumber,stage:c.stage,sourceVersion:c.sourceVersion};
  });
}
async function generate(db, notebookId, c, child) {
  const p={notebookId,lessonNumber:c.lessonNumber,autoConfirm:false};
  if(c.stage==='video'){
    const planner=require('./micro-planner.service');
    const before=await planner.read(db,p);
    if(before.session?.content?.draft?.id || before.session?.content?.proposal?.plan) throw Error('本节已有策划草稿，请审阅');
    const provider=require('../api/provider-config');
    const cfg=await provider.resolveProviderConfig({db,payload:{notebookId},purpose:'micro_planner'});
    const client=provider.createAiClientByConfig(cfg);
    if(!client) throw Error('请配置视频任务包策划模型');
    await planner.chat(db,{...p,mode:'plan',sourceVersion:before.sourceVersion,sessionVersion:before.session?version(before.session):null,
      message:'按本节已确认的知识点、课件和讲稿，生成可审核的教学视频制作任务包，包含分镜、口播、素材来源与制作说明。'},client,require('./micro-agent-runtime').runtime(child));
    const after=await planner.read(db,p);
    if(!after.session?.content?.proposal?.plan) throw Error('未读回完整的视频任务包候选，请检查本节对话');
    return;
  }
  if (c.stage === 'ppt') p.textDraftOnly = true;
  if(c.stage==='lecture'){
    const design=await require('../ipc/v2/batch-step.handlers').confirmedDesignFor(db,notebookId,c.lessonNumber);
    if(!design) throw Error('本节教学设计尚未确认');
    p.lessonMeta=lessonMetaFromDesign(design);
  }
  const r=await invokeHandlerWithEvent(channels[c.stage],child,p);
  if(!r?.success || r.data?.ok===false) throw Object.assign(Error(r?.error||r?.data?.error||'生成失败'), {code:r?.data?.code});
}
function recoverChildCheckpoints(previous,items,flowId) {
  const resume={};
  if (!previous || previous.payload?.flowId!==flowId || !previous.checkpoint?.child) return resume;
  for (const c of items) {
    const id=key(c), prior=previous.payload.items.find(it=>key(it)===id);
    const receipt=previous.checkpoint.cells?.[id];
    const child=previous.checkpoint.child[id];
    // A provider length stop has a definitive response and no complete candidate.
    // Only an explicit new teacher submission may send the request again.
    const beforeModel = receipt?.code === 'PPT_REFS_MISSING' || receipt?.code === 'PPT_THEME_MISSING' ||
      receipt?.reason?.startsWith('第' + c.lessonNumber + '节未开工：「其他学校参考」模式需先确认：');
    if (c.stage==='ppt' && receipt?.state==='failed' && (beforeModel || /\[MOMA_TRUNCATED\]/.test(receipt.reason || '')) &&
        child?.pptBatchRequest && Object.keys(child).length===1) continue;
    if (prior?.sourceVersion===c.sourceVersion && previous.checkpoint.child[id] && ['failed','running'].includes(receipt?.state))
      resume[id]=previous.checkpoint.child[id];
  }
  return resume;
}
function runStatus(j) {
  if (!j) return {status:'idle',cells:{}};
  const cells = {...j.checkpoint?.cells,...j.progress?.cells,...j.result?.data?.cells};
  const items = j.payload?.items || [];
  const terminated = ['done','failed','cancelled'].includes(j.status);
  const counts = {completed:0,failed:0,waiting:0,running:0,queued:0};
  for (const item of items) {
    const id=key(item);
    let rec=cells[id] || {state:'queued',reason:'已排队'};
    if (terminated && ['queued','running'].includes(rec.state)) rec={...rec,state:'waiting',reason:'任务已结束，此项未完成'};
    cells[id]=rec;
    if (['confirmed','draft'].includes(rec.state)) counts.completed++;
    else if (Object.hasOwn(counts,rec.state)) counts[rec.state]++;
  }
  return {runId:j.id,status:j.status,cells,total:items.length,counts,createdAt:j.createdAt,startedAt:j.startedAt,
    finishedAt:j.finishedAt,serverNow:new Date().toISOString(),error:j.error || j.result?.error || ''};
}
async function run(db,event,p, guard) {
  const job=event?.__job;
  if(!job) throw Error('请从服务器任务队列启动');
  const receipt={...(job.checkpoint?.cells || {})}, childCp={...p.resume,...(job.checkpoint?.child || {})};
  const save=async()=>{await job.setCheckpoint({cells:receipt,child:childCp});await job.setProgress({kind:'lesson_materials',cells:receipt,total:p.items.length,step:Object.values(receipt).filter(r=>r.state!=='running').length});};
  for(const c of p.items) {
    if(job.isCancelled?.()) break;
    const id=key(c), prior=receipt[id];
    if(prior && prior.state!=='running') continue;
    try {
      await guard();
      const rows=await overview(db,p.notebookId), current=rows.find(r=>r.lessonNumber===c.lessonNumber)?.cells.find(x=>x.stage===c.stage);
      if(!current || current.state!=='ready' || current.sourceVersion!==c.sourceVersion) {
        receipt[id]={state:current?.state==='ready'?'waiting':current?.state||'waiting',reason:current?.sourceVersion!==c.sourceVersion?'上游已变化，请重新核对':current.reason};
      } else if(prior && !childCp[id]) {
        receipt[id]={state:'failed',reason:'上次请求中断，请核对任务记录后单项重试'};
      } else {
        receipt[id]={state:'running',reason:'正在生成'+names[c.stage],startedAt:prior?.startedAt || new Date().toISOString()};await save();
        const startedAt=receipt[id].startedAt;
        const child={__job:{id:job.id,attempt:job.attempt,checkpoint:childCp[id],isCancelled:()=>job.isCancelled?.(),setProgress:async info=>{
          if (receipt[id]?.state!=='running') return;
          const text=String(info?.text || info?.message || '').trim().slice(0,300);
          if (text) receipt[id]={...receipt[id],reason:text};
          await job.setProgress({kind:'lesson_materials',cells:receipt,total:p.items.length});
        },
          setCheckpoint:async cp=>{childCp[id]={...childCp[id],...cp};await save();}}};
        await generate(db,p.notebookId,c,child);
        receipt[id]={state:'draft',reason:'草稿已生成，待审核',startedAt,finishedAt:new Date().toISOString()};
      }
    } catch(e) { receipt[id]={...receipt[id],state:'failed',reason:e.message,...(e.code ? {code:e.code} : {}),finishedAt:new Date().toISOString()}; }
    receipt[id]={...receipt[id],lessonNumber:c.lessonNumber,stage:c.stage,sourceVersion:c.sourceVersion,
      nextAction:receipt[id].state==='draft'?'teacher_review':receipt[id].state==='failed'?'review_failure':'check_status'};
    await save();
  }
  return {success:true,data:{cells:receipt}};
}
module.exports={overview,select,run,makeRows,recoverChildCheckpoints,runStatus};

