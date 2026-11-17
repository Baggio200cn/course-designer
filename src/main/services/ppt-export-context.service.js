'use strict';
/**
 * ppt-export-context.service.js — 课件导出封面的本节上下文。
 *
 * 三条出 PPTX 的路（页面「导出 PPT」ppt:exportCourse / 课程库归档 auto-archive / 教师日志下载 workbench）都调这一份：
 *   · lessonContext：课件绑定的本节信息（ppt_outline.content.lessonContext，缺字段从 metadata 补）→ 封面主标题 = 本节标题、副标题 = 第 N 节 · X 学时；
 * 只读，零 AI。
 */

function lessonOfArtifact(a) {
  const m = (a && a.metadata) || {};
  const c = (a && a.content) || {};
  return Number(m.lessonNumber) || Number(m.lessonContext && m.lessonContext.lessonNumber) || Number(c.lessonContext && c.lessonContext.lessonNumber) || Number(c.lessonMeta && c.lessonMeta.lessonNumber) || 0;
}

/** 课件产物 → 本节上下文（拿不到的字段就不给，不猜：H14） */
function lessonContextOf(outlineArtifact) {
  if (!outlineArtifact) return null;
  const c = (outlineArtifact.content && outlineArtifact.content.lessonContext) || {};
  const m = outlineArtifact.metadata || {};
  const mc = m.lessonContext || {};
  const pick = (k) => c[k] || mc[k] || m[k];
  const lessonNumber = Number(pick('lessonNumber')) || lessonOfArtifact(outlineArtifact) || 0;
  const topic = String(pick('topic') || '').trim();
  const theoryHours = Number(pick('theoryHours')) || 0;
  const practiceHours = Number(pick('practiceHours')) || 0;
  const totalHours = Number(pick('totalHours')) || (theoryHours + practiceHours) || 0;
  if (!lessonNumber && !topic) return null;
  return { lessonNumber, topic, theoryHours, practiceHours, totalHours };
}

/**
 * 下一节真实标题（G8，2026-07-04；2026-10-02 抽成唯一实现，生成端 v2:generatePptPlan 与导出端体检共用）：
 *   ① 进度表 schedule_table.content.schedule[] 按 session = N+1 取 content；② 下一节 design_doc 的 lessonMeta.topic。取不到返回 ''（不编造）。
 */
async function nextLessonTopicOf(db, notebookId, lessonNumber) {
  const nextNo = Number(lessonNumber) + 1;
  if (!db || !notebookId || !Number.isFinite(nextNo) || nextNo <= 1) return '';
  try {
    const schedArt = typeof db.getLatestArtifact === 'function' ? await db.getLatestArtifact(notebookId, 'schedule_table', 'schedule') : null;
    const rows = schedArt && schedArt.content && schedArt.content.schedule;
    const hit = Array.isArray(rows) ? rows.find((r) => Number(r && r.session) === nextNo) : null;
    if (hit && String(hit.content || '').trim()) return String(hit.content).trim();
    if (typeof db.listArtifacts === 'function') {
      const designs = await db.listArtifacts({ notebookId, type: 'design_doc', stage: 'design' }) || [];
      const nd = designs.find((d) => Number((d && d.metadata && d.metadata.lessonNumber) ?? (d && d.content && d.content.lessonMeta && d.content.lessonMeta.lessonNumber)) === nextNo);
      const t = nd && nd.content && nd.content.lessonMeta && nd.content.lessonMeta.topic;
      if (t) return String(t).trim();
    }
  } catch (_) { /* 任一来源取失败都静默——不注入即可，绝不编造 */ }
  return '';
}

module.exports = { nextLessonTopicOf, lessonContextOf, lessonOfArtifact };
