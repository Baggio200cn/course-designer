'use strict';

const { fingerprint } = require('./course-material-write.service');
const { chunksOf } = require('./material-understanding.service');
const { deriveTags } = require('./material-library.service');

const dispositions = new Set(['required', 'optional', 'advanced', 'deferred', 'excluded']);
const activities = new Set(['explain', 'demonstrate', 'practice', 'review', 'buffer']);
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

function requiredText(value, limit, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    fail('BAD_TEACHING_PLAN', field + '需填写且在长度范围内。');
  }
  return value.trim();
}

function confirmPoints(materials, input) {
  if (!input || typeof input !== 'object') fail('BAD_TEACHING_PLAN', '请填写教学安排。');
  if (fingerprint(materials) !== input.sourceFingerprint) fail('STALE_SOURCES', '备课资料已变更，请重新核对。');
  if (!Array.isArray(input.points) || !input.points.length) fail('NO_POINTS', '请先核对至少一项知识点。');
  const pool = new Map();
  for (const material of materials) {
    if (!material.materialIntakeReview?.excluded) pool.set(String(material.id), material);
  }
  const indexes = new Map();
  const known = new Set();
  const points = input.points.map(row => {
    const id = requiredText(row.id, 100, '知识点编号');
    if (known.has(id)) fail('DUPLICATE_POINT', '知识点编号重复。');
    known.add(id);
    if (!dispositions.has(row.disposition)) fail('UNREVIEWED_POINT', '每项知识点都需要老师决定其教学用途。');
    const point = { id, title: requiredText(row.title, 200, '知识点'), objective: requiredText(row.objective, 600, '学习目标'),
      disposition: row.disposition, difficulty: row.difficulty, estimateMinutes: row.estimateMinutes,
      prerequisiteIds: row.prerequisiteIds || [], reason: row.disposition === 'required' ? '' : requiredText(row.reason, 600, '取舍理由') };
    if (!Number.isInteger(point.difficulty) || point.difficulty < 1 || point.difficulty > 5 ||
        !Number.isInteger(point.estimateMinutes) || point.estimateMinutes < 1 ||
        !Array.isArray(point.prerequisiteIds) || new Set(point.prerequisiteIds).size !== point.prerequisiteIds.length) {
      fail('BAD_POINT_ESTIMATE', '请给出有效的难度、预计分钟和先修点。');
    }
    if (row.sourceKind === 'teacher-design') {
      return { ...point, sourceKind: row.sourceKind, source: null, sourceNote: requiredText(row.sourceNote, 600, '教师设计说明') };
    }
    if (row.sourceKind !== 'material') fail('BAD_SOURCE_KIND', '请注明这是引用资料还是教师设计。');
    const source = row.source || {};
    const materialId = String(source.materialId);
    const material = pool.get(materialId);
    if (!material) fail('MISSING_SOURCE', '该知识点的来源已移除或排除。');
    const usage = deriveTags(material).includes('content') ? 'content' : 'background';
    if (point.disposition === 'required' && usage !== 'content') {
      fail('SOURCE_PURPOSE_MISMATCH', '必学知识点须引用已选作教学内容的资料，或注明教师设计。');
    }
    if (!indexes.has(materialId)) indexes.set(materialId, chunksOf(material).chunks);
    const cited = indexes.get(materialId).find(c => c.locator === source.locator && c.chunkHash === source.chunkHash);
    if (!cited) fail('CITATION_CHANGED', '该知识点的出处无法按当前资料版本定位。');
    if (material.materialUnderstanding?.exclusions?.some(item => item.locator === cited.locator && item.chunkHash === cited.chunkHash)) {
      fail('CITATION_EXCLUDED', '该段包含尚未采用的冲突依据，请选择其他已确认片段。');
    }
    return { ...point, sourceKind: row.sourceKind, source: { materialId, locator: cited.locator, chunkHash: cited.chunkHash,
      excerpt: cited.excerpt, usage } };
  });
  if (!points.some(point => point.disposition === 'required')) fail('NO_REQUIRED_POINTS', '请确认本课至少一项必学知识点。');
  const byId = new Map(points.map(p => [p.id, p]));
  const complete = new Set();
  const active = new Set();
  function visit(id) {
    if (complete.has(id)) return;
    if (active.has(id)) fail('CYCLIC_PREREQUISITES', '知识点之间存在循环先修关系。');
    active.add(id);
    for (const prerequisite of byId.get(id).prerequisiteIds) {
      if (!byId.has(prerequisite)) fail('BAD_PREREQUISITE', '知识点的先修项未登记。');
      visit(prerequisite);
    }
    active.delete(id);
    complete.add(id);
  }
  for (const point of points) visit(point.id);
  return { sourceFingerprint: input.sourceFingerprint, points };
}

function confirmSchedule(confirmed, input) {
  if (!Number.isInteger(input.totalMinutes) || input.totalMinutes < 1 ||
      !Array.isArray(input.lessons) || !input.lessons.length) fail('BAD_SCHEDULE', '请填写课程总时长和实际课次。');
  const points = new Map(confirmed.points.map(p => [p.id, p]));
  const taught = new Set();
  const checked = new Set();
  let courseMinutes = 0;
  const sessions = new Set();
  const lessons = input.lessons.map(lesson => {
    if (!Number.isSafeInteger(lesson.session) || lesson.session < 1 || sessions.has(lesson.session) ||
        !Number.isInteger(lesson.minutes) || lesson.minutes < 1 || !Array.isArray(lesson.activities) || !lesson.activities.length) {
      fail('BAD_LESSON', '请填写本节时长和活动。');
    }
    sessions.add(lesson.session);
    let lessonMinutes = 0;
    const planned = lesson.activities.map(activity => {
      if (!activities.has(activity.kind) || !Number.isInteger(activity.minutes) || activity.minutes < 1 || !Array.isArray(activity.pointIds)) {
        fail('BAD_ACTIVITY', '活动类型、时长或知识点无效。');
      }
      if (activity.kind === 'buffer' && activity.pointIds.length) fail('BAD_ACTIVITY', '机动时间不能计作知识点覆盖。');
      lessonMinutes += activity.minutes;
      const seen = new Set();
      const previouslyTaught = new Set(taught);
      const teaches = activity.kind === 'explain' || activity.kind === 'demonstrate';
      const verifies = activity.kind === 'practice' || activity.kind === 'review';
      const evidence = verifies && activity.pointIds.length ? requiredText(activity.evidence, 600, '活动验收产物') : '';
      for (const id of activity.pointIds) {
        const point = points.get(id);
        if (!point || seen.has(id) || ['deferred', 'excluded'].includes(point.disposition)) {
          fail('UNAVAILABLE_POINT', '活动含未确认、暂缓或重复的知识点。');
        }
        seen.add(id);
        if (point.prerequisiteIds.some(id => !previouslyTaught.has(id))) fail('PREREQUISITE_ORDER', '请在更早的活动安排先修内容。');
        if (teaches) taught.add(id);
        if (verifies && !previouslyTaught.has(id)) fail('PRACTICE_BEFORE_TEACHING', '请先安排讲解或示范，再安排验证。');
        if (verifies) checked.add(id);
      }
      return { kind: activity.kind, minutes: activity.minutes, pointIds: [...activity.pointIds], evidence };
    });
    if (lessonMinutes !== lesson.minutes) fail('LESSON_DURATION_UNBALANCED', '本节各活动用时与课时不一致。');
    courseMinutes += lesson.minutes;
    return { session: lesson.session, minutes: lesson.minutes, activities: planned };
  });
  if (courseMinutes !== input.totalMinutes) fail('COURSE_DURATION_UNBALANCED', '课次合计与整课时长不一致。');
  const missing = confirmed.points.filter(point => point.disposition === 'required' &&
    (!taught.has(point.id) || !checked.has(point.id)));
  if (missing.length) fail('REQUIRED_COVERAGE_MISSING', '这些必学点缺讲解、示范或验收安排：' + missing.map(p => p.title).join('、'));
  return { sourceFingerprint: confirmed.sourceFingerprint, totalMinutes: courseMinutes, lessons };
}

function bindToSchedule(materials, schedule, plan) {
  const confirmed = confirmPoints(materials, plan);
  const rows = schedule.schedule || [];
  if (!Array.isArray(plan.lessons) || plan.lessons.length !== rows.length ||
      rows.some((row, index) => Number(row.session) !== plan.lessons[index]?.session ||
        Number(row.durationMinutes ?? Number(row.hours) * Number(schedule.header?.minutesPerHour)) !== plan.lessons[index]?.minutes)) {
    fail('PLAN_SCHEDULE_MISMATCH', '知识点安排的课次与分钟须和教学进度表一致，请核对后重试。');
  }
  return { ...confirmed, ...confirmSchedule(confirmed, plan) };
}

function basisForLesson(plan, session) {
  const lesson = plan?.lessons?.find(row => row.session === Number(session));
  if (!lesson) return null;
  const ids = new Set(lesson.activities.flatMap(activity => activity.pointIds));
  return { activities: lesson.activities, points: plan.points.filter(point => ids.has(point.id)) };
}

module.exports = { confirmPoints, confirmSchedule, bindToSchedule, basisForLesson };
