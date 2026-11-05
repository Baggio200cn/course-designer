import review from '../../../../shared/ppt-visual-review';

export function needsVisualDraft(page) {
  const v=page.visualReview;
  return !v?.teachingPlan?.sourceFingerprint || !v.teachingUnderstanding?.trim() || !v.teachingUse?.trim() || Boolean(page._planIssue);
}

// Organize existing AI plans and source records only. Never fabricate an approval or a citation.
export function draftTeachingUse(page) {
  const route = review.routePage(page), r = page.visualReview || {};
  const content = review.pageContent(page).trim();
  if (!content || ['pending', 'none'].includes(route) || (route === 'ai' && !page.imagePrompt?.trim())) return '';
  const sources = r.sources || [];
  const object = route === 'diagram' ? '本页结构图中的顺序与关系' : r.concept || sources.map(s => s.term).filter(Boolean).slice(0, 3).join('、') || String(page.imagePrompt).slice(0, 100);
  const evidence = sources.filter(s => s.sourceId && s.evidence).map(s => `${s.term}（${s.sourceName || s.sourceId}${s.sourceName ? ` / ${s.sourceId}` : ''}）`).slice(0, 3).join('；');
  return `【待老师核对的用途草稿】围绕“${content.slice(0, 240)}”，拟用${object.slice(0, 160)}帮助理解。${evidence ? `依据线索：${evidence}。` : '缺少来源记录，请补充依据或明确教学假设。'}${r.issues?.length ? `待处理：${r.issues.join('；').slice(0, 350)}` : '请核对画面与知识点的对应关系、专业表述及必要安全条件。'}生成后的实际图片仍需另审。`;
}

export function fillMissingTeachingUses(pages) {
  return pages.map(p => {
    if (p.visualReview?.teachingUse?.trim()) return p;
    const teachingUse = draftTeachingUse(p);
    return teachingUse ? { ...p, visualReview: { ...p.visualReview, teachingUse, confirmed: false, reviewedSnapshot: '', semanticStatus: 'pending_teacher' } } : p;
  });
}
