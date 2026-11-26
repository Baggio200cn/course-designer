'use strict';
const { createHash } = require('node:crypto');
const scenes = require('./course-scene-plan.service');
const { worldFingerprint } = require('./visual-world.service');
const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function read(db, notebookId) {
  const types=['schedule_table','teacher_conversation_turn','ppt_outline','ppt_page_image'];
  const groups=await Promise.all(types.map(async type=>await db.listArtifacts({notebookId,type,...(type==='teacher_conversation_turn'?{stage:'schedule'}:{})})));
  const artifacts=groups.flatMap((rows,i)=>rows.filter(row=>row.type===types[i]));
  const active = artifacts.filter(a=>a.status!=='deleted');
  const plans=active.flatMap(a=>{
    if(a.type==='schedule_table' && a.content?.teachingPlan) return [a];
    const candidate=a.content?.result?.schedule;
    return a.type==='teacher_conversation_turn' && a.content.phase==='blueprint' && a.content.status==='ready' && candidate?.teachingPlan
      ? [{...a,content:candidate,confirmed:!!a.content.confirmedId}] : [];
  }).sort((a,b)=>new Date(b.updatedAt||b.createdAt||0)-new Date(a.updatedAt||a.createdAt||0) || Number(b.id)-Number(a.id));
  const schedule=plans[0];
  if (!schedule) return {applicable:false};
  const plan = schedule.content.teachingPlan;
  const grades = plan.gradePlans || [];
  const wf = (await db.getWorkflowState(notebookId)) || {};
  const previous = wf.visualSampleReview;
  const audiences = plan.lessons.map((lesson,i)=>({ lesson:Number(lesson.session), level:grades[i]?.level || plan.audience || '本课' }));
  const levels = [...new Set(audiences.map(row=>row.level))];
  const binding = digest([notebookId,plan,schedule.content.schedule,worldFingerprint(wf.visualWorld||{}),
    (wf.pptExternalReferences||[]).filter(r=>r.confirmed)]);
  const current = previous?.binding===binding ? previous : null;
  const outlines = scenes.activeOutlines(active);
  const choices = [];
  const cached = {listArtifacts:async({type})=>active.filter(item=>item.type===type)};
  for(const {lesson,level} of audiences){
    const outline=outlines.get(lesson);
    if (!outline || outline.dirty) continue;
    const pages=await attachPptPageImages(cached,notebookId,scenes.pagesOf(outline),lesson);
    for(const page of pages){
      const image=page.cutoutImagePath || page.imagePath || page.imageUrl;
      if (!image || page.id==null) continue;
      const key=digest([binding,level,lesson,outline.id,page,image,
        active.filter(a=>a.type==='ppt_page_image' && (a.parentArtifactId===outline.id || Number(a.content?.lessonNumber)===lesson) &&
          Number(a.content?.pageNumber)===Number(page.pageNumber)).map(a=>[a.id,a.updatedAt||a.createdAt])]);
      choices.push({key,level,lesson,pageNumber:page.pageNumber,title:page.title,image,page});
    }
  }
  const approved=Object.fromEntries(levels.map(level=>[level,choices.some(c=>c.level===level && c.key===current?.samples?.[level])]));
  return {applicable:true,binding,confirmedBlueprint:plans.some(a=>a.type==='schedule_table' && a.confirmed && !a.dirty && digest([a.content.teachingPlan,a.content.schedule])===digest([plan,schedule.content.schedule])),suggested:plan.visualDirection||'',
    reviewVersion:digest(previous || null),direction:current?.direction||'',levels,audiences,choices,approved,previous,world:wf.visualWorld,references:wf.pptExternalReferences};
}
function present(state) {
  const {previous,world,references,...display}=state;
  return display;
}
async function review(db, notebookId, input) {
  const state=await read(db, notebookId);
  if(input.action==='read') return present(state);
  if(input.action==='preflight') return (await allowBatch(db,notebookId,input.pages || [])) || {};
  if(input.reviewVersion!==state.reviewVersion) throw Error('审样记录已更新，请刷新后再确认。');
  if(!state.applicable || state.binding!==input.binding || (input.action==='sample' && !state.confirmedBlueprint)) throw Error('请确认当前课程蓝图并刷新后再审阅配图。');
  const next=state.previous?.binding===state.binding ? {...state.previous} : {binding:state.binding,samples:{}};
  if(input.action==='direction'){
    const direction=String(input.direction||'').trim();
    if(!direction || direction.length>500) throw Error('请填写500字以内的视觉方向。');
    if(direction!==next.direction) next.samples={};
    next.direction=direction;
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
  if (!state.confirmedBlueprint || !state.direction) throw Error('批量配图前，请先在课程蓝图确认视觉方向，再审阅样页。');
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
