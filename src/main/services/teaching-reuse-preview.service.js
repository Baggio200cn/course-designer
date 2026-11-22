'use strict';

const { fingerprint } = require('./course-material-write.service');
const { version } = require('./artifact-revision.service');
const { latestBlueprint, bindToSchedule } = require('./teaching-plan-contract.service');
const { isArtifactConfirmed } = require('../v2/contracts');

const verifyKinds = new Set(['practice', 'review']);

function preview(notebook, artifacts) {
  const schedule = latestBlueprint(artifacts);
  const turn = artifacts.filter(item => item.type === 'teacher_conversation_turn' && item.status !== 'deleted' &&
    item.content?.phase === 'blueprint' && item.content?.status === 'ready' && item.content?.result?.schedule?.teachingPlan)
    .sort((a, b) => Date.parse(b.content.startedAt) - Date.parse(a.content.startedAt) || b.id - a.id)[0];
  const prep = artifacts.filter(item => item.type === 'course_context' && isArtifactConfirmed(item) && !item.dirty && item.status !== 'deleted')
    .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt) || b.id - a.id)[0];
  const stamp = JSON.stringify([fingerprint(notebook.courseMaterials || []), prep && version(prep), schedule && version(schedule)]);
  const fromTurn = turn && !turn.content.confirmedId && turn.content.stamp === stamp &&
    (!schedule || Date.parse(turn.content.startedAt) >= Date.parse(schedule.updatedAt || schedule.createdAt));
  const record = fromTurn ? turn : schedule;
  const data = fromTurn ? turn.content.result.schedule : schedule?.content;
  if (!record || !data?.teachingPlan) return { state: 'missing' };

  const materials = notebook.courseMaterials || [];
  let plan;
  try {
    plan = bindToSchedule(materials, data, data.teachingPlan);
  } catch (error) {
    if (!error.code) throw error;
    return { state: 'needs-review', reason: error.message };
  }
  const handoff = prep?.content?.preparationHandoff;
  const sourceById = new Map(materials.map(item => [String(item.id), item]));
  const points = Object.fromEntries(plan.points.map(point => {
    const material = sourceById.get(point.source?.materialId);
    const sourceScope = point.source?.scopeOnly ? 'catalog' : point.source ? 'material' : 'design';
    const needsEvidence = sourceScope === 'catalog' || /(?:待|请|需)(?:老师|教师)?(?:补充|核验|核对)/u.test(point.objective);
    return [point.id, {
      title: point.title, objective: point.objective, disposition: point.disposition,
      prerequisiteIds: point.prerequisiteIds,
      evidence: point.source ? { name: material?.fileName || material?.title || '备课资料', locator: point.source.locator } : null,
      sourceScope, needsEvidence,
      sourceNote: point.sourceNote,
    }];
  }));
  const lessons = plan.lessons.map((row, index) => ({
    session: row.session, minutes: row.minutes, grade: plan.gradePlans?.[index]?.level,
    topic: data.schedule[index]?.topic || data.schedule[index]?.chapterTitle || data.schedule[index]?.content,
    goal: plan.gradePlans?.[index]?.goal,
    points: [...new Set(row.activities.flatMap(activity => activity.pointIds))],
    checks: row.activities.filter(activity => verifyKinds.has(activity.kind) && activity.evidence)
      .map(activity => ({ evidence: activity.evidence, pointIds: activity.pointIds })),
  }));
  return {
    state: schedule?.dirty && !fromTurn ? 'needs-review' : fromTurn || !isArtifactConfirmed(schedule) ? 'draft' : 'confirmed',
    record: { id: record.id, revision: version(record), kind: fromTurn ? '蓝图对话交付' : '教学进度表' },
    elapsedMinutes: plan.totalMinutes, audience: plan.audience, lessons, points,
    courseLabel: handoff?.plan?.course?.title || notebook.name,
  };
}

module.exports = { preview };
