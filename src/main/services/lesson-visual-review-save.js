'use strict';
const scenes = require('./course-scene-plan.service');
const visual = require('../../shared/ppt-visual-review');
const { buildBatchLessonPlan } = require('../../shared/batch-lesson-context');
const { ensurePlanPageAllowed } = require('../../shared/lesson-visual-plan');
const { worldFingerprint } = require('./visual-world.service');
const { version } = require('./artifact-revision.service');

function bounded(value, limit) {
  if (typeof value !== 'string' || value.length > limit) throw new Error('配图说明格式或长度无效');
  return value.trim();
}
function editPage(stored, input, lessonNumber, world) {
  const prompt = bounded(input.imagePrompt, 6000);
  const purpose = bounded(input.teachingUse, 1800);
  const wasEdited = prompt !== String(stored.imagePrompt || '').trim() || purpose !== String(stored.visualReview?.teachingUse || '').trim();
  let next = {...stored, _lessonNumber:lessonNumber};
  if (prompt !== String(stored.imagePrompt || '').trim()) {
    next.imagePrompt = prompt;
    next.visualReview = {...stored.visualReview, route:prompt ? 'ai' : 'pending'};
    next = visual.makeReview(next, {world, lessonNumber, fingerprint:worldFingerprint(world)});
  }
  next.visualReview = {...next.visualReview, teachingUse:purpose,
    teacherEdited: Boolean(stored.visualReview?.teacherEdited || wasEdited),
    lessonDecision:input.lessonDecision || null, omitFromBatch:input.omitFromBatch === true,
    confirmed:false, reviewedSnapshot:'', semanticStatus:'pending_teacher'};
  return next;
}

async function saveLessonVisualReview(db, payload) {
  const notebookId = Number(payload.notebookId), ln = Number(payload.lessonNumber);
  const inputs = payload.reviewPages;
  if (!Number.isSafeInteger(ln) || ln < 1 || !Array.isArray(inputs) || !inputs.length || inputs.length > 400) throw new Error('课次或页清单无效');
  if (new Set(inputs.map(p=>String(p.pageId))).size !== inputs.length) throw new Error('页清单含有重复页面');
  const arts = await db.listArtifacts({notebookId}), wf = await db.getWorkflowState(notebookId);
  const {outline:art,planningReadiness} = scenes.lessonPlanningInputs(arts,ln);
  if (!planningReadiness.ready) throw new Error(planningReadiness.message);
  const cached = {listArtifacts:async()=>arts, getWorkflowState:async()=>wf};
  const gallery = await scenes.gallery(cached,notebookId);
  const refs = gallery.lessons.flatMap(l=>l.pages);
  const fresh = new Map((gallery.lessons.find(l=>l.lessonNumber===ln)?.pages || []).map(p=>[String(p.id),p]));
  const pages = inputs.map(input=>{
    const p = fresh.get(String(input.pageId));
    if (!p || p.revision !== input.revision) throw new Error('配图方案或来源已变化，请重新打开预检');
    if (((p.imagePath || p.imageUrl) && (ln===1 || payload.replaceExisting!==true)) || ['pending','unknown'].includes(p.visualReview?.generationOrder?.status)) throw new Error('这页已有图片或在途订单，请从整课总览单独处理');
    return editPage(p,input,ln,wf?.visualWorld || {});
  });
  const plan = buildBatchLessonPlan(pages,refs,ln);
  const confirming = pages.filter((p,i)=>inputs[i].confirmed && !p.visualReview.omitFromBatch && p.visualReview.teachingPlan?.sourceFingerprint);
  if (confirming.length) await require('./course-teaching-plan.service').assertTeachingPlanSources(db,notebookId,ln,confirming.map(p=>p.id));
  const changes = new Map();
  for (const [index,page] of pages.entries()) {
    const r = page.visualReview;
    const row = plan.rows.find(item=>String(item.id)===String(page.id));
    if (!row) throw new Error('本节预检缺页，请重新规划');
    if (r.omitFromBatch && ensurePlanPageAllowed(row) !== 'none') throw new Error('跳过本页需要有效的不配图决定');
    if (inputs[index].confirmed && !r.omitFromBatch) {
      ensurePlanPageAllowed(row);
      if (!r.teachingUse || !['ai','diagram'].includes(visual.routePage(page))) throw new Error('请补齐本页教学用途及画面建议');
      Object.assign(r,{confirmed:true, reviewedSnapshot:visual.snapshot(page),semanticStatus:'teacher_reviewed',lessonApproval:row.snapshot});
    } else { delete r.lessonApproval; }
    changes.set(String(page.id),page);
  }
  const key = Array.isArray(art.content.pptPages) ? 'pptPages' : 'pages';
  const merged = scenes.pagesOf(art).map(old=>{
    const p=changes.get(String(old.id));
    return p ? {...old, imagePrompt:p.imagePrompt, visualReview:p.visualReview} : old;
  });
  await db.updateArtifact(art.id,{content:{...art.content,[key]:merged}},{expectedRevision:version(art)});
  const fingerprint = worldFingerprint(wf?.visualWorld || {});
  return {pages:merged.filter(p=>changes.has(String(p.id))).map(p=>({...p,_lessonNumber:ln,revision:scenes.pageRevision(art,p,fingerprint)}))};
}
async function confirmedGenerationPages(db, notebookId, requested, options={}) {
  const {lessons}=await scenes.gallery(db,notebookId);
  const refs=lessons.flatMap(l=>l.pages);
  const byLesson=new Map();
  for (const req of requested) {
    const ln=Number(req._lessonNumber);
    if (!byLesson.has(ln)) byLesson.set(ln,[]);
    byLesson.get(ln).push(req);
  }
  const accepted=[];
  for (const [ln,requests] of byLesson) {
    const lesson=lessons.find(l=>l.lessonNumber===ln);
    if (!lesson) throw new Error(`第${ln}节已变更，请重新审阅`);
    if (!lesson.planningReadiness?.ready) throw new Error(lesson.planningReadiness?.message || '请先复核本节上游');
    const plannedIds=requests.map(r=>r.id).filter(id=>lesson.pages.some(p=>String(p.id)===String(id) && p.visualReview?.teachingPlan?.sourceFingerprint));
    if (plannedIds.length) await require('./course-teaching-plan.service').assertTeachingPlanSources(db,notebookId,ln,plannedIds);
    const plan=buildBatchLessonPlan(lesson.pages,refs,ln);
    for (const req of requests) {
      const page=lesson.pages.find(p=>String(p.id)===String(req.id));
      if (!page) throw new Error(`第${ln}节课件缺页，请重新打开预检`);
      if ((page.imagePath || page.imageUrl) && (options.skipExisting!==false || ln===1)) continue;
      const row=plan.rows.find(r=>String(r.id)===String(page.id));
      if (ensurePlanPageAllowed(row)==='none') continue;
      if (page.visualReview?.omitFromBatch) throw new Error('跳过决定已变化，请重新审阅本节');
      if (visual.generationIssue(page) || !visual.isReviewed(page) || page.visualReview.lessonApproval!==row.snapshot ||
          req.visualReview?.lessonApproval!==row.snapshot) throw new Error(`第${ln}节 P${page.pageNumber}方案或取材已变，请重新确认本节。`);
      accepted.push(page);
    }
  }
  return accepted;
}
module.exports = {saveLessonVisualReview, confirmedGenerationPages};
