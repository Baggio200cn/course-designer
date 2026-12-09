'use strict';
// Shared by the preview and the server. Word matching is provenance assistance,
// never a scientific/semantic quality verdict. No model calls or side effects.
const { diagramRenderDecision, applyDiagramNeedImage } = require('../main/services/diagram-renderer.service');
const text = v => Array.isArray(v) ? v.join('；') : String(v || '');
function stable(v) { return JSON.stringify(v, (_, x) => x && typeof x==='object' && !Array.isArray(x) ? Object.keys(x).sort().reduce((o,k)=>(o[k]=x[k],o),{}) : x); }
function pageContent(p) { return text(p.visualSourceContent || p.keyContent || p.summary); }
function snapshot(p) {
  const fields = [p.title || '', p.pageType || '', pageContent(p), p.layoutType || '', p.diagram || null, String(p.imagePrompt || '').trim()];
  if (p.visualReview?.teachingUnderstanding) fields.push(p.visualReview.teachingUnderstanding,p.visualReview.teachingUse || '');
  return stable(fields);
}
function isBatchImageTarget(p) { return Boolean(applyDiagramNeedImage(p)?.needImage); }
function routePage(p) {
  if (diagramRenderDecision(p).render) return 'diagram';
  if (p.visualReview?.route === 'pending') return 'pending';
  if (!p.needImage) return 'none';
  return 'ai';
}
function imageStatus(page) {
  const hasFile = img => [img?.imagePath,img?.imageUrl,img?.cutoutImagePath].some(value=>typeof value === 'string' && value.trim());
  if (hasFile(page.extraIllustration) || (page.imageSource !== 'diagram' && hasFile(page))) return '已配图';
  if (page.imageSource === 'diagram' && hasFile(page)) return '结构图或表格';
  if (require('./slide-table')(page)) return '结构图或表格';
  const route = routePage(page);
  if (route === 'diagram') return '有结构方案，待渲染';
  if (route === 'none') return '无需配图';
  return route === 'ai' && isReviewed(page) ? '待生成' : '待审配图方案';
}
function clearNonAiPrompt(p) {
  return ['diagram', 'pending'].includes(routePage(p)) ? { ...p, imagePrompt: '' } : p;
}
function applyReviewedAiRoute(page,acceptedSuggestion) {
  const r=page.visualReview,plan=r?.teachingPlan;
  if (!acceptedSuggestion || !['diagram','none'].includes(plan?.route) || !page.needImage || diagramRenderDecision(page).render ||
      r.omitFromBatch || r.lessonDecision?.action==='omit' || !String(page.imagePrompt||'').trim()) return page;
  return {...page,visualReview:{...r,route:'ai',teachingPlan:{...plan,route:'ai',previousRoute:plan.route}}};
}
function makeReview(p, { world = {}, lessonNumber, board, reordering = false, fingerprint = '' } = {}) {
  const n = Number(lessonNumber || p._lessonNumber);
  const diagram = diagramRenderDecision(p);
  const skipped = reordering && (!board?.visual || /代码渲染页/.test(board.visual));
  const route = diagram.render ? 'diagram' : skipped ? 'pending' : reordering ? 'ai' : routePage(p);
  const prompt = route === 'ai' ? String(reordering ? board.visual : p.imagePrompt || '').trim() : '';
  const anchors = (world.anchors || []).filter(a => a.enabled !== false && a.term && prompt.includes(a.term));
  const issues = [];
  if (route === 'pending') issues.push(board?.visual ? 'AI建议代码渲染，但本页缺少可用结构图数据；请先修订页面，未退回文生图。' : '本页未返回新画面方案；已清除旧提示词，请重新编排或手动修订。');
  if (route === 'ai' && !anchors.length) issues.push('未匹配课程锚点；请补充来源或说明教学假设，不能视为事实配图已核对。');
  for (const a of anchors) {
    if (a.lessonNumbers?.length && n && !a.lessonNumbers.includes(n)) issues.push(`「${a.term}」来源限定第${a.lessonNumbers.join('、')}节，与本页课次不同。`);
    if (!a.sourceId || !a.evidence) issues.push(`「${a.term}」缺少来源记录或原文摘录。`);
    if (!a.lessonNumbers?.length) issues.push(`「${a.term}」未限定课次，请核对是否适合本页。`);
  }
  const review = {
    version: 1, route, lessonNumber: n || null, worldFingerprint: fingerprint,
    concept: String(board?.concept || (!reordering && p.visualReview?.concept) || ''), hook: String(board?.hook || (!reordering && p.visualReview?.hook) || ''),
    sources: anchors.map(a => ({ term:a.term, sourceId:a.sourceId || '', sourceName:a.sourceName || '', evidence:a.evidence || '', purpose:a.why || '', grounding:a.grounding || '', lessonNumbers:a.lessonNumbers || [] })),
    issues, semanticStatus:'pending_teacher', imageStatus:'not_assessed',
    teachingUse:!reordering ? String(p.visualReview?.teachingUse || '') : '', reuseReason:!reordering ? String(p.visualReview?.reuseReason || '') : '', confirmed:false, reviewedSnapshot:'',
  };
  const next = { ...p, imagePrompt:prompt, visualReview:review };
  const old = p.visualReview;
  if (old?.generationOrder) review.generationOrder = old.generationOrder;
  if (old?.manualEdit) review.manualEdit = true;
  if (!reordering && old) {
    for (const k of ['teachingPlan','teachingUnderstanding','machineReview','teacherReceipt','lessonDraft','lessonDecision','lessonApproval','omitFromBatch','omitReason','teacherEdited']) {
      if (Object.hasOwn(old,k)) review[k]=old[k];
    }
  }
  if (!reordering && old?.confirmed && old.reviewedSnapshot === snapshot(next) && old.worldFingerprint === fingerprint && stable(old.sources) === stable(review.sources)) {
    Object.assign(review, { teachingUse:old.teachingUse, confirmed:true, reviewedSnapshot:old.reviewedSnapshot, semanticStatus:'teacher_reviewed' });
  }
  return next;
}
function isReviewed(p) {
  const r=p.visualReview;
  return Boolean(r?.confirmed && String(r.teachingUse || '').trim() && r.reviewedSnapshot === snapshot(p));
}
function generationIssue(p) {
  if (['pending','unknown'].includes(p.visualReview?.generationOrder?.status)) return '本页上一笔生图订单仍待核对，请先核对平台，不能重复下单';
  const route=routePage(p);
  if (route==='pending') return '本页画面方案待修订，不能沿用旧提示词生成';
  if (p.visualReview?.version === 1 && !isReviewed(p)) return '请先核对本页来源、科学性与教学用途，再确认画面方案';
  if (route==='ai' && p.visualReview?.version === 1 && !String(p.imagePrompt || '').trim()) return '本页画面描述为空';
  return '';
}
function counts(pages) {
  return pages.reduce((r,p)=>{ const route=routePage(p);r[route]=(r[route]||0)+1;if(route!=='none' && (route==='pending'||!isReviewed(p)))r.pendingReview++;return r; },{ai:0,diagram:0,pending:0,none:0,pendingReview:0});
}
module.exports={imageStatus,isBatchImageTarget,pageContent,snapshot,routePage,clearNonAiPrompt,applyReviewedAiRoute,makeReview,isReviewed,generationIssue,counts};
