'use strict';
/**
 * ppt-export-context.service.js — 课件导出用的「本节上下文 + 本节讲稿」（2026-10-01 成品保真 C，唯一实现）
 *
 * 三条出 PPTX 的路（页面「导出 PPT」ppt:exportCourse / 课程库归档 auto-archive / 教师日志下载 workbench）都调这一份：
 *   · lessonContext：课件绑定的本节信息（ppt_outline.content.lessonContext，缺字段从 metadata 补）→ 封面主标题 = 本节标题、副标题 = 第 N 节 · X 学时；
 *   · lectureScript：本节最新讲稿（lecture_final，metadata.lessonNumber 同节、未删除，取最近更新的一份）→ 讲者备注按页取讲稿段。
 *   页面传来的 lectureScript 是「讲稿阶段当前打开的那一节」，可能不是正在导出的这一节——按节导出时以库里本节讲稿为准，库里没有才用它。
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

/** 本节最新讲稿全文（没有返回 ''） */
async function lessonLectureScript(db, notebookId, lessonNumber) {
  const ln = Number(lessonNumber) || 0;
  if (!db || !ln || typeof db.listArtifacts !== 'function') return '';
  const list = (await db.listArtifacts({ notebookId: Number(notebookId), type: 'lecture_final', stage: 'lecture' })) || [];
  const own = list
    .filter((a) => a && a.type === 'lecture_final' && a.status !== 'deleted' && lessonOfArtifact(a) === ln)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0) || Number(b.id) - Number(a.id));
  const c = (own[0] && own[0].content) || {};
  return String(c.finalScript || c.draftScript || c.lectureScript || '').trim();
}

/** 整课合集：页上带 _lessonNumber 的各节讲稿 { [节次]: 讲稿 } */
async function lectureScriptsByLesson(db, notebookId, pages) {
  const out = {};
  const lessons = [...new Set((Array.isArray(pages) ? pages : []).map((p) => Number(p && p._lessonNumber)).filter(Boolean))];
  for (const ln of lessons) {
    const s = await lessonLectureScript(db, notebookId, ln);
    if (s) out[ln] = s;
  }
  return out;
}

module.exports = { lessonContextOf, lessonLectureScript, lectureScriptsByLesson, lessonOfArtifact };
