'use strict';

const { isDeepStrictEqual } = require('node:util');
const { version } = require('./artifact-revision.service');
const { latestBlueprint } = require('./teaching-plan-contract.service');
const { reviewedLesson } = require('./blueprint-source-review.service');
const { withNotebookLock } = require('./course-material-write.service');

const textLimits = { content: 8000, method: 1200, goal: 280, keyPoints: 2000, difficulties: 2000 };

async function editLesson(db, { notebookId, artifactId, lessonEdit }) {
  const session = lessonEdit?.session;
  if (!Number.isSafeInteger(session) || session < 1 || !artifactId) throw Error('请选择已保存进度表中的课次。');
  return withNotebookLock(db, notebookId, async () => {
    const current = latestBlueprint(await db.listArtifacts({ notebookId, type: 'schedule_table' }));
    if (!current || current.stage !== 'schedule' || Number(current.notebookId) !== notebookId || Number(current.id) !== artifactId) throw Error('进度表已替换，请刷新后再编辑。');
    const content = current.content;
    const rows = content?.schedule || [];
    const matches = rows.filter(r => Number(r.session) === session);
    if (matches.length !== 1) throw Error('当前进度表缺少该课次或课次重复。');
    const before = matches[0], index = rows.indexOf(before);
    const plan = content.teachingPlan;
    const lesson = plan?.lessons?.find(l => Number(l.session) === session);
    const grade = plan?.gradePlans?.[index];
    const result = (artifact, row, updatedPlan, changed) => {
      const basis = updatedPlan ? reviewedLesson(artifact, session) : null;
      return { artifactId, version: version(artifact), row, changed,
        lessonPlan: basis && { ...basis, ...Object.fromEntries(['goal','keyPoints','difficulties'].filter(k => row[k]).map(k => [k,row[k]])) } };
    };
    if (lessonEdit.readOnly === true) return result(current, before, plan, false);
    if (lessonEdit.version !== version(current)) throw Error('进度表已变化，请刷新当前课次再保存。');
    const changes = lessonEdit.changes;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) throw Error('请选择要修改的本节字段。');
    const row = { ...before };
    let updatedPlan = plan;
    for (const [key, value] of Object.entries(changes)) {
      if (Object.hasOwn(textLimits, key)) {
        if (typeof value !== 'string' || !value.trim() || value.length > textLimits[key]) throw Error('本节文字不能为空且须在长度限制内。');
        row[key] = value.trim();
        if (key === 'goal' && grade) updatedPlan = { ...updatedPlan, gradePlans: plan.gradePlans.map((g, i) => i === index ? { ...g, goal: row.goal } : g) };
      } else if (key === 'homework') {
        if (!Number.isInteger(value) || value < 1 || value > 6) throw Error('本节作业次数须为 1 至 6 的整数。');
        row.homework = value;
      } else if (key === 'activityMinutes') {
        if (!lesson || !Array.isArray(value) || value.length !== lesson.activities.length ||
          value.some(v => !Number.isSafeInteger(v) || v < 1) || value.reduce((a,b) => a+b, 0) !== lesson.minutes) throw Error('活动分钟须逐项填写正整数，且总和等于本节时长。');
        const activities = lesson.activities.map((activity, i) => ({ ...activity, minutes: value[i] }));
        updatedPlan = { ...updatedPlan, lessons: plan.lessons.map(l => l === lesson ? { ...l, activities } : l) };
      } else throw Error('此字段不属于本节可编辑范围。');
    }
    if (isDeepStrictEqual(before, row) && isDeepStrictEqual(plan, updatedPlan)) return result(current, before, plan, false);
    const metadata = { ...current.metadata };
    if (current.confirmed || current.status === 'confirmed') metadata.scheduleBeforeEdit = content;
    metadata.lessonEditPending = true;
    const next = { ...content, schedule: rows.map((r,i) => i === index ? row : r), ...(updatedPlan ? {teachingPlan:updatedPlan} : {}) };
    await db.updateArtifact(artifactId, { content: next, confirmed: false, status: 'draft', metadata }, { expectedRevision: lessonEdit.version });
    // PostgreSQL may reorder JSONB object keys; return the revision of the stored document.
    const saved = await db.getArtifactById(artifactId);
    return result(saved, saved.content.schedule[index], saved.content.teachingPlan, true);
  });
}

// A per-lesson change can invalidate just that lesson only when the course-wide
// fields, shared knowledge points and the order of the lessons all match.
function changedLessonNumbers(before, after) {
  const split = ({schedule, teachingPlan, _stats, _importAudit, _fabricationAudit, ...course}) => {
    const {lessons, gradePlans, ...shared} = teachingPlan || {};
    return {course, schedule, shared, lessons, gradePlans};
  };
  const a = split(before), b = split(after);
  if (!Array.isArray(a.schedule) || !Array.isArray(b.schedule) ||
      !isDeepStrictEqual(a.course, b.course) || !isDeepStrictEqual(a.shared, b.shared) ||
      !isDeepStrictEqual(a.schedule.map(r => r.session), b.schedule.map(r => r.session))) return null;
  for (const key of ['lessons','gradePlans']) {
    if (Array.isArray(a[key]) !== Array.isArray(b[key])) return null;
    if (a[key] && (a[key].length !== a.schedule.length || b[key].length !== b.schedule.length)) return null;
  }
  return b.schedule.flatMap((r,i) => isDeepStrictEqual(a.schedule[i], r) &&
    isDeepStrictEqual(a.lessons?.[i], b.lessons?.[i]) && isDeepStrictEqual(a.gradePlans?.[i], b.gradePlans?.[i])
    ? [] : [Number(r.session)]);
}

module.exports = { editLesson, changedLessonNumbers };
