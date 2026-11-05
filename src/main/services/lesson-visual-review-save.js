'use strict';
const scenes = require('./course-scene-plan.service');
const visual = require('../../shared/ppt-visual-review');
const { buildBatchLessonPlan } = require('../../shared/batch-lesson-context');
const { ensurePlanPageAllowed } = require('../../shared/lesson-visual-plan');
const { worldFingerprint } = require('./visual-world.service');
const { version } = require('./artifact-revision.service');
const {draftDigest,makeMachineReceipt,hasMachineReceipt,makeTeacherReceipt,hasTeacherReceipt} = require('./visual-review-receipt');

function bounded(value, limit) {
  if (typeof value !== 'string' || value.length > limit) throw new Error('配图说明格式或长度无效');
  return value.trim();
}
function editPage(stored, input, lessonNumber, world) {
  const prompt = bounded(input.imagePrompt, 6000);
  const purpose = bounded(input.teachingUse, 1800);
  const understanding = bounded(input.teachingUnderstanding ?? stored.visualReview?.teachingUnderstanding ?? '',1800);
  const wasEdited = prompt !== String(stored.imagePrompt || '').trim() || purpose !== String(stored.visualReview?.teachingUse || '').trim() ||
    understanding !== String(stored.visualReview?.teachingUnderstanding || '').trim();
  let next = {...stored, _lessonNumber:lessonNumber};
  if (prompt !== String(stored.imagePrompt || '').trim()) {
    next.imagePrompt = prompt;
    next.visualReview = {...stored.visualReview, route:prompt ? 'ai' : 'pending'};
    next = visual.makeReview(next, {world, lessonNumber, fingerprint:worldFingerprint(world)});
  }
  next.visualReview = {...next.visualReview, lessonDraft:true, teachingUnderstanding:understanding, teachingUse:purpose,
    teacherEdited: Boolean(stored.visualReview?.teacherEdited || wasEdited),
    lessonDecision:input.lessonDecision || null, omitFromBatch:input.omitFromBatch === true,
    confirmed:false, reviewedSnapshot:'', semanticStatus:'pending_teacher'};
  return next;
}
const draftOf = page => ({teachingUnderstanding:page.visualReview?.teachingUnderstanding,teachingUse:page.visualReview?.teachingUse,imagePrompt:page.imagePrompt});
const hasImage = p => Boolean(p?.imagePath || p?.imageUrl || p?.cutoutImagePath || p?.compositeImagePath);
const isManaged = p => Boolean(p?.visualReview?.lessonDraft || p?.visualReview?.lessonApproval || p?.visualReview?.teachingPlan || p?.visualReview?.machineReview);
function requiresMachine(p) {
  const r=p.visualReview;
  return Boolean(r?.teacherEdited || r?.machineReview || (r?.lessonDraft && r?.manualEdit));
}
async function receiptContext(db,notebookId,lessonNumber,page) {
  const r=page.visualReview;
  const sourceFingerprint = requiresMachine(page) ? await require('./course-teaching-plan.service').currentReviewSourceFingerprint(db,notebookId,lessonNumber,page.id) :
    (r.teachingPlan?.sourceFingerprint || r.worldFingerprint || 'legacy-lesson');
  return {notebookId,lessonNumber,pageId:page.id,sourceFingerprint};
}
function checkReviewedDraft(page,ctx) {
  if (!requiresMachine(page)) return;
  if (!page.visualReview.teachingUnderstanding || !hasMachineReceipt(page.visualReview.machineReview,ctx,draftOf(page)))
    throw Error('本页最终稿与机器复核记录不符，请先保存修改并复核本页。');
  if (visual.routePage(page)==='ai' && ['diagram','none'].includes(page.visualReview.teachingPlan?.route))
    throw Error('请先复核并采用可画的机器建议，或保留原不配图/结构图安排。');
}

async function saveLessonVisualReview(db, payload, {singleImageEdit=false} = {}) {
  const notebookId = Number(payload.notebookId), ln = Number(payload.lessonNumber);
  const inputs = payload.reviewPages;
  if (!Number.isSafeInteger(notebookId) || notebookId<1 || !Number.isSafeInteger(ln) || ln < 1 || !Array.isArray(inputs) || !inputs.length || inputs.length > 400 ||
      inputs.some(p=>!p || p.pageId==null || (p.confirmed!==undefined && typeof p.confirmed!=='boolean'))) throw new Error('课次或页清单无效');
  if (new Set(inputs.map(p=>String(p.pageId))).size !== inputs.length) throw new Error('页清单含有重复页面');
  const arts = await db.listArtifacts({notebookId}), wf = await db.getWorkflowState(notebookId);
  const {outline:art,planningReadiness} = scenes.lessonPlanningInputs(arts,ln);
  if (!art || (!planningReadiness.ready && inputs.some(p=>p.confirmed===true))) throw new Error(planningReadiness.message);
  const cached = {listArtifacts:async()=>arts, getWorkflowState:async()=>wf};
  const gallery = await scenes.gallery(cached,notebookId);
  const refs = gallery.lessons.flatMap(l=>l.pages);
  const fresh = new Map((gallery.lessons.find(l=>l.lessonNumber===ln)?.pages || []).map(p=>[String(p.id),p]));
  const pages = await Promise.all(inputs.map(async input=>{
    const p = fresh.get(String(input.pageId));
    if (!p || p.revision !== input.revision) throw new Error('配图方案或来源已变化，请重新打开预检');
    if ((hasImage(p) && (!planningReadiness.ready || (!singleImageEdit && (ln===1 || payload.replaceExisting!==true)))) ||
        ['pending','unknown'].includes(p.visualReview?.generationOrder?.status)) throw new Error('这页已有图片或在途订单，请从整课总览单独处理');
    const draft=editPage(p,input,ln,wf?.visualWorld || {});
    const r=draft.visualReview;
    if (!planningReadiness.ready || !r.machineReview || !['diagram','none'].includes(r.teachingPlan?.route) ||
      p.visualReview?.omitFromBatch || p.visualReview?.lessonDecision?.action==='omit') return draft;
    const ctx=await receiptContext(db,notebookId,ln,draft);
    const full=draftOf(draft);
    const adopted=hasMachineReceipt(r.machineReview,ctx,full) && r.machineReview.suggestionHash===draftDigest(full);
    return visual.applyReviewedAiRoute(draft,adopted);
  }));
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
      const ctx=await receiptContext(db,notebookId,ln,page);
      checkReviewedDraft(page,ctx);
      Object.assign(r,{confirmed:true, reviewedSnapshot:visual.snapshot(page),semanticStatus:'teacher_reviewed',lessonApproval:row.snapshot,
        teacherReceipt:makeTeacherReceipt(ctx,draftOf(page),row.snapshot)});
    } else { delete r.lessonApproval; delete r.teacherReceipt; }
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
async function confirmedGenerationPages(db, notebookId, requested, options={}, {singleRedraw=false}={}) {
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
      if (hasImage(page) && !singleRedraw && (options.skipExisting!==false || ln===1)) continue;
      const row=plan.rows.find(r=>String(r.id)===String(page.id));
      if (ensurePlanPageAllowed(row)==='none') continue;
      if (page.visualReview?.omitFromBatch) throw new Error('跳过决定已变化，请重新审阅本节');
      if (visual.generationIssue(page) || !visual.isReviewed(page) || page.visualReview.lessonApproval!==row.snapshot ||
          req.visualReview?.lessonApproval!==row.snapshot) throw new Error(`第${ln}节 P${page.pageNumber}方案或取材已变，请重新确认本节。`);
      if (page.visualReview.lessonDraft || requiresMachine(page)) {
        const ctx=await receiptContext(db,notebookId,ln,page);
        checkReviewedDraft(page,ctx);
        if (!hasTeacherReceipt(page.visualReview.teacherReceipt,ctx,draftOf(page),row.snapshot)) throw Error('请按当前教学稿重新确认本页。');
      }
      accepted.push(page);
    }
  }
  return accepted;
}

// Identify managed pages in storage even if a caller drops all review/scope fields.
// Older standalone illustration tools can still submit a page without a stored lesson plan.
async function gateStoredPages(db, notebookId, requested, {singleRedraw=false,skipExisting=true}={}) {
  const arts=await db.listArtifacts({notebookId:Number(notebookId),stage:'ppt',type:'ppt_outline'});
  const outlines=scenes.activeOutlines(arts);
  const managed=[], passthrough=new Map();
  for (const req of requested) {
    if (!req || req.id==null) throw Error('配图页面标识缺失');
    const candidates=[];
    for (const [ln,outline] of outlines) {
      for (const page of scenes.pagesOf(outline)) if (String(page.id)===String(req.id)) candidates.push({ln,page,outline});
    }
    const ln=Number(req._lessonNumber || req.lessonNumber);
    const matches=ln ? candidates.filter(c=>c.ln===ln) : candidates;
    if (matches.length!==1 && (candidates.some(c=>isManaged(c.page)) || isManaged(req))) throw Error('配图所属课次或页面已变化，请重新打开本节');
    const stored=matches[0]?.page;
    if (['pending','unknown'].includes(stored?.visualReview?.generationOrder?.status)) throw Error('本页上一笔生图订单仍待核对');
    if (!isManaged(stored)) {
      if (isManaged(req)) throw Error('配图方案已变化，请重新查看最新页面');
      passthrough.set(req,req);
    } else managed.push({...req,_lessonNumber:matches[0].ln});
  }
  const accepted=managed.length ? await confirmedGenerationPages(db,Number(notebookId),managed,{skipExisting},{singleRedraw}) : [];
  const byKey=new Map(accepted.map(p=>[p._lessonNumber+':'+p.id,p]));
  return requested.map(p=>passthrough.get(p) || byKey.get((p._lessonNumber || p.lessonNumber)+':'+p.id) ||
    (!p._lessonNumber && !p.lessonNumber && accepted.find(a=>String(a.id)===String(p.id)))).filter(Boolean);
}
async function keepStoredPlansOnOutlineSave(db,notebookId,pages,raw,lessonNumber) {
  if (!pages?.length) return;
  const outlines=scenes.activeOutlines(await db.listArtifacts({notebookId,stage:'ppt',type:'ppt_outline'}));
  for (const [index,page] of pages.entries()) {
    const ln=Number(raw[index]?._lessonNumber || lessonNumber);
    const matched=[...outlines].filter(([n])=>!ln || ln===n)
      .map(([,a])=>scenes.pagesOf(a).find(p=>String(p.id)===String(page.id))).filter(Boolean);
    if (matched.length>1 && matched.some(isManaged)) throw Error('请在所属课次保存课件，避免覆盖其他课次的已审配图');
    const stored=matched[0];
    if (isManaged(stored)) {
      // A generic slide save can update teaching text and image output, but an
      // old tab cannot submit a different prompt, erase a draft or confirm it.
      page.imagePrompt=stored.imagePrompt;
      page.visualReview={...stored.visualReview};
      if (visual.snapshot(page)!==visual.snapshot(stored)) {
        Object.assign(page.visualReview,{confirmed:false,reviewedSnapshot:'',semanticStatus:'pending_teacher'});
        delete page.visualReview.lessonApproval;
        delete page.visualReview.teacherReceipt;
      }
    } else if (isManaged(page)) {
      throw Error('配图审阅记录已变化，请从当前课次重新打开配图方案');
    }
  }
}
// A synchronous, internal gallery callback has already checked and reserved the order.
// IPC clients cannot transport a Symbol as a property key.
const claimedGalleryOrder=Symbol('claimed-course-gallery-order');
module.exports = {saveLessonVisualReview,confirmedGenerationPages,gateStoredPages,keepStoredPlansOnOutlineSave,claimedGalleryOrder,draftDigest,makeMachineReceipt,isManaged,hasImage};
