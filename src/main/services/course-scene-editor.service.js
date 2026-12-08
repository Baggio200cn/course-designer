'use strict';
const { randomUUID } = require('crypto');
const review = require('../../shared/ppt-visual-review');
const { worldFingerprint } = require('./visual-world.service');
const { version } = require('./artifact-revision.service');
const { activeOutlines,pagesOf, pageRevision } = require('./course-scene-plan.service');
const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');
const { downstreamStages } = require('../v2/stage-graph');
const inflight = new Set();

// Persist a bounded, non-sensitive failure receipt, never the raw provider body.
function failureReceipt(error, ambiguous) {
  const raw=String(error?.message || '');
  const status=Number(/\b(400|401|403|404|422|429|500|502|503|504)\b/.exec(raw)?.[1]) || null;
  let code=ambiguous?'RESULT_UNCONFIRMED':'REQUEST_REJECTED';
  let message=ambiguous?'本页生成结果尚未核实，请核对平台订单后再决定是否重试。':'图片服务拒绝本次请求，请核对模型配置和请求参数后再试。';
  if(/endpoint.*(?:closed|temporarily unavailable)/i.test(raw)) {
    code='ENDPOINT_UNAVAILABLE';message='图片模型端点已关闭或暂不可用，请管理员核对配置或等待服务恢复后重试。';
  } else if(/余额不足|券额不足|配额不足|insufficient.*(?:quota|credit|balance)/i.test(raw)) {
    code='QUOTA_REJECTED';message='图片服务返回额度不足，请核对本次调用账户和模型可用额度。';
  } else if(status===401 || status===403) {
    code='ACCESS_REJECTED';message='图片服务拒绝访问，请管理员核对该模型的调用权限。';
  } else if(status===429) {
    code='RATE_LIMITED';message='图片服务限制了本次请求，请稍后再手动重试。';
  } else if(/内容审核拦截/.test(raw)) {
    code='CONTENT_REJECTED';message='图片服务拦截了本页内容，请修改画面方案后重试。';
  }
  if(ambiguous && code!=='RESULT_UNCONFIRMED') message+=' 本次订单结果仍待核对，请先查看平台订单，不能直接重复提交。';
  const requestId=/request[ _-]?id[\s:：=]+([a-z0-9_-]{6,128})(?![a-z0-9_-])/i.exec(raw)?.[1];
  return {code,message,...(status?{httpStatus:status}:{}),...(requestId?{requestId}:{})};
}

const changed = () => new Error('本页、来源或画面已变化，请刷新总览再操作');
async function target(db,p) {
  const arts = await db.listArtifacts({notebookId:Number(p.notebookId),type:'ppt_outline',stage:'ppt'});
  const wf = await db.getWorkflowState(Number(p.notebookId));
  const ln = Number(p.lessonNumber), art = activeOutlines(arts).get(ln);
  const matches = pagesOf(art).filter(page => String(page.id) === String(p.pageId));
  if (!Number.isInteger(ln) || ln < 1 || !art || matches.length !== 1) throw changed();
  const page = matches[0], world = wf?.visualWorld || {}, fingerprint = worldFingerprint(world);
  if (art.dirty && p.courseGalleryAction!=='reconcile' &&
      !(p.courseGalleryAction==='save' && p.reviewed!==true && require('./lesson-visual-review-save').isManaged(page)))
    throw new Error('本节上游已修改，请先复核课件再修改配图');
  return {ln, art, page, world, fingerprint, revision:pageRevision(art,page,fingerprint), refs:wf?.pptExternalReferences || []};
}
async function writePage(db, t, page, invalidate = false) {
  const key = Array.isArray(t.art.content.pptPages) ? 'pptPages' : 'pages';
  const content = {...t.art.content, [key]:pagesOf(t.art).map(old => old === t.page ? page : old)};
  const patch = invalidate ? {content, status:'edited', confirmed:false} : {content};
  await db.updateArtifact(t.art.id,patch,{expectedRevision:version(t.art)});
  if (invalidate) {
    const stages=downstreamStages('ppt');
    for (const a of await db.listArtifacts({notebookId:Number(t.art.notebookId)})) {
      if (!stages.includes(a.stage) || a.status==='deleted' || a.dirty) continue;
      const ln=Number(a.metadata?.lessonNumber || a.content?.lessonMeta?.lessonNumber || a.content?.lessonContext?.lessonNumber);
      if (ln!==t.ln && a.stage!=='report') continue;
      await db.updateArtifact(a.id,{dirty:true,dirtyReason:'本节课件配图已修改',dirtyAt:new Date().toISOString()});
    }
  }
}
function toClient(t, page) { return {...page, _lessonNumber:t.ln, revision:pageRevision(t.art,page,t.fingerprint)}; }
function editedReview(t,p) {
  if (typeof p.imagePrompt !== 'string' || p.imagePrompt.length > 6000 || typeof p.teachingUse !== 'string' || p.teachingUse.length > 1500) throw new Error('画面描述或教学用途无效');
  const inputs = {...t.page,imagePrompt:p.imagePrompt.trim()};
  // A previously incomplete AI plan can be repaired with a teacher's description.
  const suggested=inputs.visualReview?.teachingPlan?.route;
  if (inputs.visualReview?.route==='pending' && inputs.imagePrompt && !['diagram','none'].includes(suggested)) inputs.visualReview={...inputs.visualReview,route:'ai'};
  const next = review.makeReview(inputs,{world:t.world,lessonNumber:t.ln,fingerprint:t.fingerprint});
  const r = next.visualReview;
  r.manualEdit=!!(t.page.visualReview?.manualEdit || p.imagePrompt.trim()!==String(t.page.imagePrompt||'').trim()
    || p.teachingUse.trim()!==String(t.page.visualReview?.teachingUse||'').trim() ||
    (p.reuseReason!==undefined && String(p.reuseReason).trim()!==String(t.page.visualReview?.reuseReason||'').trim()));
  r.teachingUse=p.teachingUse.trim(); r.confirmed=false; r.reviewedSnapshot=''; r.semanticStatus='pending_teacher';
  if (p.reuseReason!==undefined) {
    if (typeof p.reuseReason!=='string' || p.reuseReason.length>500) throw new Error('复用说明过长');
    r.reuseReason=p.reuseReason.trim();
  }
  if (p.reviewed === true) {
    if (!r.teachingUse || !['ai','diagram'].includes(r.route) || (r.route==='ai' && !next.imagePrompt)) throw new Error('请先补齐本页教学用途和画面方案');
    r.reviewedSnapshot=review.snapshot(next); r.confirmed=true; r.semanticStatus='teacher_reviewed';
  }
  return next;
}
function draftSourceVersion(outline, joinedPage, refs, fingerprint) {
  const styleRefs=refs.filter(r=>r.confirmed && ['style','imageStyle'].includes(r.purpose))
    .map(r=>[r._rid,r.digest,r.courseTheme,r.imageStyleDirective,r.imageUse,r.flowStyle]);
  return pageRevision(outline,{page:joinedPage,styleRefs},fingerprint);
}
function adoptedPage(draft, refs) {
  const next={...draft.previewPage,teacherLayout:{...draft.previewPage.teacherLayout}};
  delete next.teacherLayout.imagePlaceholder;
  next.teacherLayout.revision = draft.id;
  const theme=require('../../shared/reference-theme');
  const layout=require('../../shared/teacher-slide-layout').buildTeacherSlide(next,theme.requireTheme(theme.resolveReferenceTheme(refs)));
  if(layout.error) throw Error(layout.error);
  return next;
}
async function editCourseImage(db,p,generate,onProgress=()=>{}) {
  if (!p.pageId || !p.revision) throw changed();
  const plans=require('./course-teaching-plan.service');
  if(p.courseGalleryAction==='reviewSources') return {sourceProposal:await plans.inspectBinding(db,p)};
  if(p.courseGalleryAction==='rebind') return await plans.rebind(db,p);
  if(['generate','generateEdit','adoptEdit'].includes(p.courseGalleryAction) || (p.courseGalleryAction==='save' && p.reviewed===true)) await plans.assertTeachingPlanSources(db,Number(p.notebookId),Number(p.lessonNumber),[p.pageId]);
  const t = await target(db,p);
  if (t.revision!==p.revision) throw changed();
  // Keep this record in the actual artifact so an HTTP resend / worker restart cannot place the same order.
  const draft = t.page.editDraft;
  const draftOrder = draft?.order;
  const prior = t.page.visualReview?.generationOrder;
  const action=p.courseGalleryAction;
  if (['pending','unknown'].includes(draftOrder?.status)) {
    if(action!=='reconcile' || p.confirmedNoActiveOrder!==true) throw Error('已有本页候选图任务，请查看任务进度或核对平台订单。');
    if(inflight.has(draftOrder.id) || (draftOrder.status==='pending' && Date.now()-draftOrder.startedAt<900000)) throw Error('候选图仍可能在生成，请稍后刷新。');
    const next={...t.page,editDraft:{...draft,order:{...draftOrder,status:'reconciled',reconciledAt:Date.now()}}};
    await writePage(db,t,next);
    return {page:toClient(t,next)};
  }
  if (p.courseGalleryAction==='reconcile') {
    if (!prior || !['pending','unknown'].includes(prior.status) || p.confirmedNoActiveOrder!==true) throw new Error('请先核对平台订单，确认没有在途任务');
    if (inflight.has(prior.id) || (prior.status==='pending' && Date.now()-Number(prior.startedAt)<15*60*1000)) throw new Error('本页任务仍可能在运行，尚不能解除');
    const next={...t.page,visualReview:{...t.page.visualReview,generationOrder:{...prior,status:'reconciled',reconciledAt:Date.now()}}};
    await writePage(db,t,next);
    return {page:toClient(t,next)};
  }
  if (['pending','unknown'].includes(prior?.status)) throw new Error('本页上一笔请求仍待核对，请先查平台记录，不会自动重发');
  if (['proposeEdit','generateEdit','adoptEdit','discardEdit'].includes(action)) {
    const assistant=require('./page-illustration-assistant');
    const original=assistant.cleanPage(t.page);
    const [joined]=await attachPptPageImages(db,Number(p.notebookId),[original],t.ln);
    const sourceVersion=draftSourceVersion(t.art,joined,t.refs,t.fingerprint);
    async function save(current,next,invalidate=false) {
      await writePage(db,current,next,invalidate);
      return {page:toClient(current,next)};
    }
    if(action!=='proposeEdit' && (!draft || draft.id!==p.draftId)) throw changed();
    if(action==='discardEdit') return save(t,original);
    if(draft && draft.sourceVersion!==sourceVersion) throw Error('本页已更新，请放弃旧建议后重新修改。');
    if(action==='proposeEdit') {
      await onProgress('正在结合本页内容与已确认风格拟定修改方案');
      const candidate=await assistant.propose(db,p,t,{...joined,editDraft:draft},sourceVersion);
      const fresh=await target(db,p);
      if(fresh.revision!==t.revision) throw changed();
      return save(fresh,{...fresh.page,editDraft:candidate});
    }
    if(draft.clarification) throw Error('请先回答助手的问题，补全本页修改方案。');
    if(action==='adoptEdit') {
      if(draft.requiresImage && !draft.imageReady) throw Error('请先生成并查看候选图。');
      const next=adoptedPage(draft,t.refs);
      return save(t,next,true);
    }
    if(!draft.requiresImage || draft.imageReady || p.acceptCharge!==true) throw Error('请确认只生成本页的一张候选图。');
    const inputs=await assistant.checkImageInputs(db,p,t,joined,draft);
    const order={id:randomUUID(),status:'pending',startedAt:Date.now()};
    const claimedDraft={...draft,order};
    const claimed={...t.page,editDraft:claimedDraft};
    await writePage(db,t,claimed);
    inflight.add(order.id);
    try {
      await onProgress('正在生成本页候选图，完成后可对照原页预览');
      const image=await assistant.draw(db,p,t,joined,claimedDraft,inputs);
      const fresh=await target(db,p);
      if(fresh.page.editDraft?.order?.id!==order.id) throw changed();
      return await save(fresh,{...fresh.page,editDraft:assistant.finishImage(claimedDraft,image)});
    } catch(error) {
      const fresh=await target(db,p);
      if(fresh.page.editDraft?.order?.id===order.id && fresh.page.editDraft.order.status==='pending') {
        const ambiguous=!/(?:\b(?:400|401|403|404|422|429)\b|余额不足|券额不足|配额不足|内容审核拦截)/i.test(error.message);
        const failure=failureReceipt(error,ambiguous);
        await writePage(db,fresh,{...fresh.page,editDraft:{...claimedDraft,order:{...order,status:ambiguous?'unknown':'rejected',finishedAt:Date.now(),failure}}});
        throw Error(failure.message);
      }
      throw error;
    } finally {inflight.delete(order.id);}
  }
  if (p.courseGalleryAction==='save') {
    const managed=require('./lesson-visual-review-save');
    if (managed.isManaged(t.page)) {
      const r=t.page.visualReview;
      const result=await managed.saveLessonVisualReview(db,{notebookId:p.notebookId,lessonNumber:t.ln,reviewPages:[{
        pageId:t.page.id,revision:p.revision,imagePrompt:p.imagePrompt,teachingUse:p.teachingUse,
        teachingUnderstanding:p.teachingUnderstanding ?? r.teachingUnderstanding ?? '', confirmed:p.reviewed===true,
        lessonDecision:r.lessonDecision,omitFromBatch:r.omitFromBatch}]},{singleImageEdit:true});
      return {page:result.pages[0]};
    }
    const edited = editedReview(t,p);
    const [withImage] = await attachPptPageImages(db,Number(p.notebookId),[edited],t.ln);
    await writePage(db,t,withImage,true);
    return {page:toClient(t,withImage)};
  }
  if (p.courseGalleryAction!=='generate') throw new Error('不支持的总览操作');
  const checked=review.makeReview(t.page,{world:t.world,lessonNumber:t.ln,fingerprint:t.fingerprint});
  const route=review.routePage(checked);
  if (!review.isReviewed(checked) || !['ai','diagram'].includes(route)) throw new Error(review.generationIssue(checked) || '请先核对本页方案');
  const gate=require('./lesson-visual-review-save');
  if (gate.isManaged(t.page)) {
    const [allowed]=await gate.confirmedGenerationPages(db,Number(p.notebookId),[{...checked,_lessonNumber:t.ln}],{},{singleRedraw:true});
    if (!allowed) throw new Error('本页已选不配图，请在逐课方案中核对');
  }
  if (route==='ai' && p.acceptCharge!==true) throw new Error('请确认仅本页发起一次计费生图');
  require('../../shared/reference-theme').requireTheme(require('../../shared/reference-theme').resolveReferenceTheme(t.refs));
  const direction=(await require('./visual-sample-review.service').review(db,Number(p.notebookId),{action:'read'})).direction;
  const id=randomUUID(), order={id,status:'pending',startedAt:Date.now()};
  const claimed={...t.page,visualReview:{...checked.visualReview,generationOrder:order}};
  await writePage(db,t,claimed);
  const claimedRevision=pageRevision(t.art,claimed,t.fingerprint);
  let got;
  inflight.add(id);
  try {
    const r = await generate({notebookId:Number(p.notebookId),lessonNumber:t.ln,courseGalleryCandidate:true,[gate.claimedGalleryOrder]:true,
      page:{...checked,_lessonNumber:t.ln},globalImageStyle:[direction,t.refs.find(x=>x.purpose==='imageStyle' && x.imageUse!=='flowchart' && x.confirmed)?.imageStyleDirective].filter(Boolean).join('\n')});
    if (!r?.success || !(r?.data?.page?.imagePath || r?.data?.page?.imageUrl)) throw new Error(r?.error || '模型未返回可用图片');
    got = r.data.page;
  } catch(e) {
    const fresh = await target(db,p);
    if (fresh.revision === claimedRevision) {
      const ambiguous=route==='ai' && !/(?:\b(?:400|401|403|404|422|429)\b|余额不足|券额不足|配额不足|内容审核拦截)/i.test(e.message);
      await writePage(db,fresh,{...fresh.page,visualReview:{...fresh.page.visualReview,generationOrder:{...order,status:ambiguous?'unknown':'rejected',finishedAt:Date.now(),failure:failureReceipt(e,ambiguous)}}});
      if (ambiguous) throw new Error('本页生成未返回可核实的结果，旧图保留。请核对平台订单，系统不会自动再下单。'+e.message);
    }
    throw e;
  } finally { inflight.delete(id); }
  const fresh=await target(db,p);
  if (fresh.revision!==claimedRevision) throw changed();
  const next={...fresh.page,imagePath:got.imagePath||'',imageUrl:got.imageUrl||'',imageSource:got.imageSource||'',imageModel:got.imageModel||'',
    imageProvider:got.imageProvider||'',imageEndpointId:got.imageEndpointId||'',
    cutoutImagePath:got.cutoutImagePath||'',compositeImagePath:'',visualReview:{...checked.visualReview,imageStatus:'not_assessed',generationOrder:{id,status:'completed'}}};
  await writePage(db,fresh,next,true);
  return {page:toClient(fresh,next)};
}
module.exports = {editCourseImage,failureReceipt,draftSourceVersion,adoptedPage};
