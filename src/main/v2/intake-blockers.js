'use strict';
/**
 * intake-blockers.js — 开课缺项文案的唯一出处（2026-09-29 课程会话重构 B1）
 *
 * 目标直达的 buildPlan blockers 与课程会话的 v2:courseFlowIntakeCheck 缺项必须逐字同源：两边都调这里，
 *   不各写一份文案（改一处即两处同改，门禁 verify-course-flow 断言两边输出逐字相等）。
 * 纯函数，零 AI、零 IO。
 *
 * 老师拍板 ⑥（2026-09-29）：进度表某次课缺学时不再 `Number(row.hours) || 2` 兜底（H14），
 *   改为显式缺项「第 N 次课缺学时，请到进度表补」。
 */
const WHERE = '——到「备课资料 → 课程基本信息」填一下';

/** 课程基本信息三项。needSchedule=true（还要生成进度表）时才查每次课学时 / 总学时；每学时分钟数总要 */
function basicInfoBlockers(notebook, { needSchedule = false } = {}) {
  const nb = notebook || {};
  const out = [];
  if (needSchedule) {
    if (!(Number(nb.hoursPerSession) > 0)) out.push('缺「每次课学时」' + WHERE + '（例如 2）');
    if (!(Number(nb.totalHours) > 0)) out.push('缺「总学时」' + WHERE);
  }
  if (!(Number(nb.minutesPerHour) > 0)) out.push('缺「每学时分钟数」' + WHERE + '（按学校标准 40 / 45 / 50；进度表、教学设计、讲稿都要它）');
  return out;
}

function lessonHoursMissingText(session) {
  return `第 ${session} 次课缺学时，请到进度表补`;
}

/** 进度表里缺学时的次课（skip：已有确认教学设计的节不再需要学时，不拦） */
function lessonHoursBlockers(rows, { skip = null } = {}) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && Number(r.session) > 0 && !(skip && skip.has(Number(r.session))) && !(Number(r.hours) > 0))
    .map((r) => lessonHoursMissingText(Number(r.session)));
}

/**
 * 学时类缺项（目标直达 buildPlan 与课程会话开课检查共用同一组合）
 * @param {{ notebook, rows, designDone?:Set<number>, needSchedule:boolean, needLessonHours:boolean }} o
 */
function hoursBlockers({ notebook, rows = [], designDone = null, needSchedule = false, needLessonHours = true } = {}) {
  const out = basicInfoBlockers(notebook, { needSchedule });
  if (needLessonHours && Array.isArray(rows) && rows.length) out.push(...lessonHoursBlockers(rows, { skip: designDone }));
  return out;
}

/**
 * 老师拍板 ⑦（2026-09-29 · B2）：作业题数不再写死 4（H14）——从进度表该节「作业次数」读；缺失（空 / 0）→ 显式失败让老师补。
 *   批量一节一张单、批量运行单、课程会话、单节生成全走 v2:homeworkGenerate 里的同一处判定（homework.handlers.resolveHomeworkTaskCount）。
 */
function homeworkCountMissingText(lessonNumber) {
  return `第 ${lessonNumber} 节进度表缺作业次数，请补`;
}
function homeworkCountOfRow(row) {
  const n = Number(row && row.homework);
  return n > 0 ? n : 0;
}

/** B3（2026-09-29）开课检查的「进度表缺作业次数」待补项：按节列出，文案与 v2:homeworkGenerate 拦下时逐字相同（同一个 homeworkCountMissingText） */
function homeworkBlockers(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && Number(r.session) > 0 && !(homeworkCountOfRow(r) > 0))
    .map((r) => homeworkCountMissingText(Number(r.session)));
}

module.exports = { basicInfoBlockers, lessonHoursMissingText, lessonHoursBlockers, hoursBlockers, homeworkCountMissingText, homeworkCountOfRow, homeworkBlockers, WHERE };
