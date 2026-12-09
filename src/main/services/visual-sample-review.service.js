'use strict';
const { createHash } = require('node:crypto');
const scenes = require('./course-scene-plan.service');
const { worldFingerprint } = require('./visual-world.service');
const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value==='object'
  ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const newest = (a,b) => new Date(b.updatedAt||b.createdAt||0)-new Date(a.updatedAt||a.createdAt||0) || Number(b.id)-Number(a.id);

function samplePageEvidence(page) {
  const fields=['id','pageNumber','pageType','title','subtitle','summary','keyContent','visualSourceContent','dataPoint','caseExample',
    'interactionPrompt','diagram','table','chart','layoutType','themeMode','backgroundColor','accentColor','textColor','needImage',
    'imagePrompt','imagePath','imageUrl','imageCaption','imageSource','cutoutMode','cutoutImagePath','compositeImagePath','imageVersion','imageHash','teacherLayout','extraIllustration'];
  const visible=Object.fromEntries(fields.filter(key=>page[key]!==undefined).map(key=>[key,page[key]]));
  const r=page.visualReview || {};
  // Review timestamps, receipts, confirmations and batch decisions do not change
  // what the teacher just saw. Pedagogical meaning and the visual plan do.
  visible.visualPlan={teachingUse:r.teachingUse || '',teachingUnderstanding:r.teachingUnderstanding || '',
    plan:r.teachingPlan ? Object.fromEntries(['route','evidence','style','sourceFingerprint'].filter(key=>r.teachingPlan[key]!==undefined)
      .map(key=>[key,r.teachingPlan[key]])) : null};
  return canonical(visible);
}

async function read(db, notebookId) {
  const types=['schedule_table','teacher_conversation_turn','ppt_outline','ppt_page_image'];
  const groups=await Promise.all(types.map(async type=>await db.listArtifacts({notebookId,type,...(type==='teacher_conversation_turn'?{stage:'schedule'}:{})})));
  const artifacts=groups.flatMap((rows,i)=>rows.filter(row=>row.type===types[i]));
  const active = artifacts.filter(a=>a.status!=='deleted');
  const plans=active.flatMap(a=>{
    if(a.type==='schedule_table' && a.content?.teachingPlan) return [a];
    const candidate=a.content?.result?.schedule;
    return a.type==='teacher_conversation_turn' && a.content.phase==='blueprint' && a.content.status==='ready' && candidate?.teachingPlan
      ? [{...a,content:candidate,adoptedScheduleId:a.content.confirmedId,confirmed:!!a.content.confirmedId}] : [];
  }).sort(newest);
  // A ready chat turn is a proposal. Once a schedule artifact exists it is the
  // governing version, just as in teacher-conversation.present; draft timestamps
  // and JSONB key ordering cannot revoke an actual teacher confirmation.
  const schedule=active.filter(a=>a.type==='schedule_table').sort(newest)[0] || plans[0];
  if (!schedule?.content?.teachingPlan) {
    if (!plans.length) return {applicable:false};
    // Existing structured courses cannot opt out of review through a replacement
    // schedule missing its plan. Do not silently revive the older approved plan.
    return {applicable:true,planMissing:true,confirmedBlueprint:false,direction:'',suggested:'',directionNeedsConfirmation:true,
      binding:digest([notebookId,schedule.id,'missing-plan']),reviewVersion:digest(null),levels:[],audiences:[],choices:[],approved:{},
      prerequisiteError:'当前课程蓝图缺少结构化教学安排，请补齐并确认后再审样。'};
  }
  const plan = schedule.content.teachingPlan;
  const grades = plan.gradePlans || [];
  const wf = (await db.getWorkflowState(notebookId)) || {};
  const previous = wf.visualSampleReview;
  const audiences = plan.lessons.map((lesson,i)=>({ lesson:Number(lesson.session), level:grades[i]?.level || plan.audience || '本课' }));
  const levels = [...new Set(audiences.map(row=>row.level))];
  const binding = digest([notebookId,plan,schedule.content.schedule,worldFingerprint(wf.visualWorld||{}),
    (wf.pptExternalReferences||[]).filter(r=>r.confirmed)]);
  // A teacher's course direction is distinct from the sample's rendered evidence.
  // Changing a reference/theme invalidates samples, not the already confirmed direction.
  const directionBinding = digest(canonical([notebookId,plan,schedule.content.schedule]));
  const current = previous?.binding===binding ? previous : null;
  // Old records have no separate direction binding. Only their exact full binding
  // proves applicability; an unmatched legacy record remains a draft for reconfirmation.
  // Legacy direction receipts could be bound to the adopted chat proposal because
  // its confirmedId write happened after the formal schedule. Accept that receipt
  // only when it names this exact formal artifact and the plan/direction/lesson
  // identities agree. Samples remain bound to the current rendered evidence.
  const adoptedLegacyDirection = !previous?.directionBinding && typeof previous?.direction==='string' &&
    previous.direction===plan.visualDirection && plans.some(proposal=>proposal.type==='teacher_conversation_turn' &&
      Number(proposal.adoptedScheduleId)===Number(schedule.id) &&
      digest(canonical(proposal.content.teachingPlan))===digest(canonical(plan)) &&
      digest((proposal.content.teachingPlan.lessons||[]).map(lesson=>Number(lesson.session)))===digest((plan.lessons||[]).map(lesson=>Number(lesson.session))) &&
      previous.binding===digest([notebookId,proposal.content.teachingPlan,proposal.content.schedule,worldFingerprint(wf.visualWorld||{}),
        (wf.pptExternalReferences||[]).filter(r=>r.confirmed)]));
  const directionCurrent = previous?.directionBinding === directionBinding || (!previous?.directionBinding && current) || adoptedLegacyDirection;
  const direction = directionCurrent && typeof previous?.direction==='string' ? previous.direction : '';

  const outlines = scenes.activeOutlines(active);
  const choices = [], failedSamples=[];
  const cached = {listArtifacts:async({type})=>active.filter(item=>item.type===type)};
  for(const {lesson,level} of audiences){
    const outline=outlines.get(lesson);
    if (!outline || outline.dirty) continue;
    const pages=await attachPptPageImages(cached,notebookId,scenes.pagesOf(outline),lesson);
    for(const page of pages){
      const order=page.visualReview?.generationOrder;
      if(['rejected','unknown'].includes(order?.status)) failedSamples.push({lesson,level,pageId:page.id,pageNumber:page.pageNumber,title:page.title,
        orderId:order.id,status:order.status,finishedAt:order.finishedAt || null,failure:order.failure || {
          code:order.status==='unknown'?'RESULT_UNCONFIRMED':'REQUEST_REJECTED',
          message:order.status==='unknown'?'上一次生成结果待核对，请先查看平台订单。':'上一次请求已被拒绝，请核对配置后再手动重试。'}});
      const image=page.cutoutImagePath || page.imagePath || page.imageUrl;
      if (!image || page.id==null) continue;
      const pageImages=active.filter(a=>a.type==='ppt_page_image' && Number(a.content?.pageNumber)===Number(page.pageNumber));
      const versions=rows=>rows.map(a=>[a.id,a.updatedAt||a.createdAt]);
      const imageVersions=versions(pageImages.filter(a=>Number(a.content?.lessonNumber)
        ? Number(a.content.lessonNumber)===lesson : Number(a.parentArtifactId)===Number(outline.id)));
      const legacyKey=digest([binding,level,lesson,outline.id,page,image,imageVersions]);
      const sampleKey=versions=>digest(canonical([binding,level,lesson,outline.id,samplePageEvidence(page),image,versions]));
      const key=sampleKey(imageVersions);
      // Validate already-issued receipts against their original inputs as well.
      const priorKey=sampleKey(versions(pageImages.filter(a=>a.parentArtifactId===outline.id || Number(a.content?.lessonNumber)===lesson)));
      choices.push({key,legacyKey,priorKey,level,lesson,pageNumber:page.pageNumber,title:page.title,image,page});
    }
  }
  const approved=Object.fromEntries(levels.map(level=>[level,choices.some(c=>c.level===level && [c.key,c.legacyKey,c.priorKey].includes(current?.samples?.[level]))]));
  return {applicable:true,binding,confirmedBlueprint:schedule.type==='schedule_table' && schedule.confirmed===true && !schedule.dirty,suggested:direction || (typeof previous?.direction==='string' ? previous.direction : '') || plan.visualDirection || '',
    directionBinding,directionNeedsConfirmation:!direction,
    reviewVersion:digest(previous || null),direction,levels,audiences,choices,failedSamples,approved,previous,world:wf.visualWorld,references:wf.pptExternalReferences};
}
function present(state) {
  const {previous,world,references,...display}=state;
  return display;
}
async function review(db, notebookId, input) {
  const state=await read(db, notebookId);
  if(input.action==='read') return present(state);
  if(state.planMissing) throw Error(state.prerequisiteError);
  if(input.action==='preflight') return (await allowBatch(db,notebookId,input.pages || [])) || {};
  if(input.reviewVersion!==state.reviewVersion) throw Error('审样记录已更新，请刷新后再确认。');
  if(!state.applicable || state.binding!==input.binding || (input.action==='sample' && !state.confirmedBlueprint)) throw Error('请确认当前课程蓝图并刷新后再审阅配图。');
  const next=state.previous?.binding===state.binding ? {...state.previous} : {binding:state.binding,samples:{}};
  if(state.direction) { next.direction=state.direction;next.directionBinding=state.directionBinding; }

  if(input.action==='direction'){
    const direction=String(input.direction||'').trim();
    if(!direction || direction.length>500) throw Error('请填写500字以内的视觉方向。');
    if(direction!==next.direction) next.samples={};
    next.direction=direction;
    next.directionBinding=state.directionBinding;
  } else if(input.action==='sample'){
    const choice=state.choices.find(c=>c.key===input.key);
    if(!choice || !state.direction || state.direction!==input.direction) throw Error('样页或视觉方向已变化，请重新查看当前版本。');
    next.samples={...next.samples,[choice.level]:choice.key};
  } else throw Error('未知审样操作。');
  await db.upsertWorkflowState(notebookId,{visualSampleReview:next},{visualSampleReview:state.previous,visualWorld:state.world,pptExternalReferences:state.references});
  return present(await read(db,notebookId));
}
async function allowBatch(db, notebookId, pages,expected){
  const state=await read(db,notebookId);
  if (!state.applicable || !pages.length) {
    if(expected) throw Error('课程视觉依据已变化，请重新审样。');
    return;
  }
  if (!state.confirmedBlueprint) throw Error('当前课程蓝图尚未确认或已变更，请先核对并确认课程蓝图。');
  if (!state.direction) throw Error('当前课程的视觉方向尚未确认，请确认视觉方向后再审阅样页。');
  const receipts={};
  for(const page of pages){
    const row=state.audiences.find(item=>item.lesson===Number(page._lessonNumber));
    if(!row || !state.approved[row.level]) throw Error('批量配图前，请先在课件中预览并采用'+(row?.level || '目标课次')+'的单页效果。');
    receipts[row.lesson]=digest([state.binding,state.direction,state.previous.samples[row.level]]);
    if(expected && receipts[row.lesson]!==expected[row.lesson]) throw Error('样页确认版本已变化，请重新提交批量配图。');
  }
  return {direction:state.direction,receipts};
}
module.exports={review,allowBatch};
