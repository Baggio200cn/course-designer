'use strict';

const { fingerprint } = require('./course-material-write.service');
const { chunksOf } = require('./material-understanding.service');
const { deriveTags } = require('./material-library.service');
const { evidenceKind } = require('../../shared/blueprint-evidence');
const { createHash } = require('node:crypto');
const { isArtifactConfirmed } = require('../v2/contracts');
const { version } = require('./artifact-revision.service');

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
  const revisions = new Map();
  const known = new Set();
  const points = input.points.map(row => {
    const id = requiredText(row.id, 100, '知识点编号');
    if (known.has(id)) fail('DUPLICATE_POINT', '知识点编号重复。');
    known.add(id);
    if (!dispositions.has(row.disposition)) fail('UNREVIEWED_POINT', '每项知识点都需要老师决定其教学用途。');
    const point = { ...require('./blueprint-delivery.service').citation(row.preparationCitation), id, title: requiredText(row.title, 200, '知识点'), objective: requiredText(row.objective, 600, '学习目标'),
      disposition: row.disposition, difficulty: row.difficulty, estimateMinutes: row.estimateMinutes,
      prerequisiteIds: row.prerequisiteIds || [], reason: row.disposition === 'required' ? '' : requiredText(row.reason, 600, '取舍理由') };
    const invalidEstimate = [];
    if (!Number.isInteger(point.difficulty) || point.difficulty < 1 || point.difficulty > 5) invalidEstimate.push('difficulty 须为 1–5 的整数');
    if (!Number.isInteger(point.estimateMinutes) || point.estimateMinutes < 1) invalidEstimate.push('estimateMinutes 须为正整数');
    if (!Array.isArray(point.prerequisiteIds) || new Set(point.prerequisiteIds).size !== point.prerequisiteIds.length) {
      invalidEstimate.push('prerequisiteIds 须为无重复编号的数组');
    }
    if (invalidEstimate.length) fail('BAD_POINT_ESTIMATE', '知识点「' + id + '」的 ' + invalidEstimate.join('，') + '。');
    if (row.sourceKind === 'teacher-design') {
      return { ...point, sourceKind: row.sourceKind, source: null, sourceNote: requiredText(row.sourceNote, 600, '教师设计说明') };
    }
    if (row.sourceKind !== 'material') fail('BAD_SOURCE_KIND', '请注明这是引用资料还是教师设计。');
    const resolve = source => {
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
      if (['video-page', 'image-page'].includes(evidenceKind({ excerpt: cited.excerpt, url: material.sourceUrl || material.webProvenance?.sourceUrl }))) {
        fail('VIDEO_SOURCE_UNREAD', '「' + point.title + '」的来源缺少文字正文。请在备课空间补充文字依据，再起草蓝图。');
      }
      if (material.materialUnderstanding?.exclusions?.some(item => item.locator === cited.locator && item.chunkHash === cited.chunkHash)) {
        fail('CITATION_EXCLUDED', '该段包含尚未采用的冲突依据，请选择其他已确认片段。');
      }
      if (!revisions.has(materialId)) revisions.set(materialId, require('./material-version.service').materialRevision(material));
      const materialRevision = revisions.get(materialId);
      if (source.materialRevision && source.materialRevision !== materialRevision) {
        fail('CITATION_CHANGED', '资料版本已变化，请核对知识点的出处后重新确认。');
      }
      return { materialId, materialRevision, name: material.fileName || material.name || materialId,
        locator: cited.locator, chunkHash: cited.chunkHash, excerpt: cited.excerpt, usage,
        ...(material.selection?.code ? { scopeOnly: true } : {}) };
    };
    const source = resolve(row.source || {});
    const additionalSources = (row.additionalSources || []).map(resolve);
    return { ...point, sourceKind: row.sourceKind, source, ...(additionalSources.length ? { additionalSources } : {}) };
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

function confirmSchedule(confirmed, input, policy = {}) {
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
    const planned = lesson.activities.map((activity, plannedIndex) => {
      const diagnostic = activity.kind === 'diagnostic';
      // Only a server-checked method pack may admit a non-graded initial probe.
      if (diagnostic && (policy.diagnosticAllowed !== true || activity.graded ||
          !Array.isArray(activity.pointIds) || !activity.pointIds.length)) {
        fail('DIAGNOSTIC_NOT_ALLOWED', '先核实诊断活动的风险和用途，诊断不能计分。');
      }
      if ((!diagnostic && !activities.has(activity.kind)) || !Number.isInteger(activity.minutes) || activity.minutes < 1 || !Array.isArray(activity.pointIds)) {
        fail('BAD_ACTIVITY', '第 ' + lesson.session + ' 节第 ' + (plannedIndex + 1) +
          ' 项活动需使用标准类型、正整数分钟和知识点编号数组。');
      }
      if (activity.kind === 'buffer' && activity.pointIds.length) fail('BAD_ACTIVITY', '机动时间不能计作知识点覆盖。');
      lessonMinutes += activity.minutes;
      const seen = new Set();
      const previouslyTaught = new Set(taught);
      const teaches = activity.kind === 'explain' || activity.kind === 'demonstrate';
      const verifies = activity.kind === 'practice' || activity.kind === 'review';
      const evidence = (verifies || diagnostic) && activity.pointIds.length ? requiredText(activity.evidence, 600, '活动验收产物') : '';
      for (const id of activity.pointIds) {
        const point = points.get(id);
        if (!point || seen.has(id) || ['deferred', 'excluded'].includes(point.disposition)) {
          fail('UNAVAILABLE_POINT', '活动含未确认、暂缓或重复的知识点。');
        }
        seen.add(id);
        if (point.prerequisiteIds.some(id => !previouslyTaught.has(id))) fail('PREREQUISITE_ORDER', '请在更早的活动安排先修内容。');
        if (teaches) taught.add(id);
        if (verifies && !previouslyTaught.has(id)) {
          throw Object.assign(Error('请在第 ' + lesson.session + ' 节验证「' + point.title + '」(' + id + ') 前先安排讲解或示范。'), {
            code: 'PRACTICE_BEFORE_TEACHING', lesson: lesson.session, pointId: id, activityIndex: plannedIndex,
          });
        }
        if (verifies) checked.add(id);
      }
      return { ...require('./blueprint-delivery.service').normalize(activity), ...(diagnostic ? { graded: false } : {}), kind: activity.kind, minutes: activity.minutes, pointIds: [...activity.pointIds], evidence };
    });
    if (lessonMinutes !== lesson.minutes) fail('LESSON_DURATION_UNBALANCED', '本节各活动用时与课时不一致。');
    courseMinutes += lesson.minutes;
    return { session: lesson.session, minutes: lesson.minutes, activities: planned };
  });
  if (courseMinutes !== input.totalMinutes) fail('COURSE_DURATION_UNBALANCED', '课次合计与整课时长不一致。');
  const missing = confirmed.points.filter(point => point.disposition === 'required' &&
    (!taught.has(point.id) || !checked.has(point.id)));
  if (missing.length) {
    throw Object.assign(Error('这些必学点缺讲解、示范或验收安排：' + missing.map(p => p.title).join('、')), {
      code: 'REQUIRED_COVERAGE_MISSING',
      missingInstruction: missing.filter(point => !taught.has(point.id)).map(point => point.id),
      missingVerification: missing.filter(point => !checked.has(point.id)).map(point => point.id),
    });
  }
  return { sourceFingerprint: confirmed.sourceFingerprint, totalMinutes: courseMinutes, lessons };
}

function draftFromSelections(materials, schedule, input) {
  const confirmed = confirmPoints(materials, input);
  const placements = new Map(input.points.map(row => [row.id, row]));
  const byId = new Map(confirmed.points.map(point => [point.id, point]));
  const ordered = new Set();
  function add(point) {
    if (ordered.has(point)) return;
    point.prerequisiteIds.forEach(id => add(byId.get(id)));
    ordered.add(point);
  }
  confirmed.points.forEach(add);
  const lessons = (schedule.schedule || []).map(row => ({
    session: Number(row.session),
    minutes: Number(row.durationMinutes ?? Number(row.hours) * Number(schedule.header?.minutesPerHour)),
    activities: [],
  }));
  const bySession = new Map(lessons.map(lesson => [lesson.session, lesson]));
  for (const point of ordered) {
    const placement = placements.get(point.id);
    if (['deferred', 'excluded'].includes(point.disposition)) continue;
    if (!placement.session && point.disposition !== 'required') continue;
    const lesson = bySession.get(placement.session);
    if (!lesson) fail('MISSING_POINT_SESSION', '请为「' + point.title + '」选择课次。');
    if (point.estimateMinutes < 2) fail('BAD_POINT_ESTIMATE', '「' + point.title + '」的讲解和核验合计至少需要 2 分钟。');
    const checkMinutes = Math.max(1, Math.floor(point.estimateMinutes / 3));
    lesson.activities.push(
      { kind: 'explain', minutes: point.estimateMinutes - checkMinutes, pointIds: [point.id] },
      { kind: 'review', minutes: checkMinutes, pointIds: [point.id], evidence: placement.evidence },
    );
  }
  for (const lesson of lessons) {
    const remaining = lesson.minutes - lesson.activities.reduce((sum, activity) => sum + activity.minutes, 0);
    if (remaining < 0) fail('LESSON_OVERBOOKED', '第 ' + lesson.session + ' 节超出 ' + -remaining + ' 分钟，请调整课次或预计用时。');
    if (remaining > 0) lesson.activities.push({ kind: 'buffer', minutes: remaining, pointIds: [] });
  }
  const { audience, boundaries, visualDirection, teachingSkill } = schedule.teachingPlan || {};
  return { ...confirmed, ...confirmSchedule(confirmed, { lessons, totalMinutes: lessons.reduce((sum, lesson) => sum + lesson.minutes, 0) }),
    ...require('./teaching-skill.service').bind(teachingSkill), ...(audience ? { audience } : {}), ...(boundaries ? { boundaries } : {}), ...(visualDirection ? { visualDirection } : {}) };
}

function bindToSchedule(materials, schedule, plan) {
  const confirmed = confirmPoints(materials, plan);
  const rows = schedule.schedule || [];
  if (!Array.isArray(plan.lessons) || plan.lessons.length !== rows.length ||
      rows.some((row, index) => Number(row.session) !== plan.lessons[index]?.session ||
        Number(row.durationMinutes ?? Number(row.hours) * Number(schedule.header?.minutesPerHour)) !== plan.lessons[index]?.minutes)) {
    fail('PLAN_SCHEDULE_MISMATCH', '知识点安排的课次与分钟须和教学进度表一致，请核对后重试。');
  }
  const audience = typeof plan.audience === 'string' ? plan.audience.trim().slice(0, 300) : '';
  const boundaries = typeof plan.boundaries === 'string' ? plan.boundaries.trim().slice(0, 2000) : '';
  const visualDirection = typeof plan.visualDirection === 'string' ? plan.visualDirection.trim().slice(0, 500) : '';
  const gradePlans = Array.isArray(plan.gradePlans) && plan.gradePlans.length === rows.length &&
    plan.gradePlans.every(item => ['小学', '初中', '高中'].includes(item?.level) && typeof item.goal === 'string' && item.goal.length <= 280)
    ? plan.gradePlans.map(({ level, goal }) => ({ level, goal })) : null;
  const scheduled = confirmSchedule(confirmed, plan);
  scheduled.lessons = scheduled.lessons.map((lesson, i) => ({
    ...lesson,
    ...Object.fromEntries(['goal','keyPoints','difficulties'].filter(k => typeof rows[i]?.[k] === 'string' && rows[i][k].trim()).map(k => [k, rows[i][k].trim()])),
  }));
  return { ...confirmed, ...scheduled, ...require('./teaching-skill.service').bind(plan.teachingSkill), ...(audience ? { audience } : {}),
    ...(boundaries ? { boundaries } : {}), ...(visualDirection ? { visualDirection } : {}), ...(gradePlans ? { gradePlans } : {}) };
}

function basisForLesson(plan, session) {
  const lesson = plan?.lessons?.find(row => row.session === Number(session));
  if (!lesson) return null;
  const ids = new Set(lesson.activities.flatMap(activity => activity.pointIds));
  const grade = plan.gradePlans?.[plan.lessons.indexOf(lesson)];
  return { ...require('./teaching-skill.service').bind(plan.teachingSkill), minutes: lesson.minutes, activities: lesson.activities, points: plan.lessonSourcePoints?.[lesson.session] || plan.points.filter(point => ids.has(point.id)),
    ...(lesson.goal ? { goal: lesson.goal } : {}), ...(lesson.keyPoints ? { keyPoints: lesson.keyPoints } : {}),
    ...(lesson.difficulties ? { difficulties: lesson.difficulties } : {}),
    ...(grade ? { audience: grade.level, gradeGoal: grade.goal } : plan.audience ? { audience: plan.audience } : {}),
    ...(plan.boundaries ? { boundaries: plan.boundaries } : {}),
    ...(plan.visualDirection ? { visualDirection: plan.visualDirection } : {}) };
}

function latestBlueprint(artifacts) {
  return artifacts.filter(item => item.type === 'schedule_table' && item.stage === 'schedule' && item.status !== 'deleted')
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0) ||
      Number(b.id) - Number(a.id))[0];
}

function readCourseBlueprint(artifacts, materials) {
  if (!artifacts.some(item => item.type === 'schedule_table' && item.status !== 'deleted' && item.content?.teachingPlan)) return null;
  const artifact = latestBlueprint(artifacts);
  if (!isArtifactConfirmed(artifact) || artifact.dirty || !artifact.content?.teachingPlan) {
    fail('BLUEPRINT_NOT_CONFIRMED', '请先确认最新课程蓝图及知识点安排。');
  }
  const plan = require('./blueprint-source-review.service').validateCourse(artifact,materials);
  return { artifact, version: version(artifact), plan };
}

function readLessonBlueprint(artifacts, materials, lessonNumber) {
  const latest = latestBlueprint(artifacts);
  const original = latest?.content?.teachingPlan;
  if (original && isArtifactConfirmed(latest) && !latest.dirty &&
      (latest.metadata?.lessonSourceReviews || original.sourceFingerprint !== fingerprint(materials))) {
    const reviews = require('./blueprint-source-review.service');
    const lesson = reviews.readVerifiedLesson(latest,materials,Number(lessonNumber));
    return require('./lesson-requirements.service').binding(latest,lesson,lessonNumber,reviews.lessonVersion(latest,Number(lessonNumber)));
  }
  const blueprint = readCourseBlueprint(artifacts, materials);
  if (!blueprint) return null;
  const lesson = basisForLesson(blueprint.plan, lessonNumber);
  if (!lesson) fail('MISSING_BLUEPRINT_LESSON', '最新课程蓝图没有本节的知识点安排。');
  return require('./lesson-requirements.service').binding(blueprint.artifact,lesson,lessonNumber,blueprint.version);
}

async function assertBlueprintUnchanged(db, notebookId, lessonNumber, expected) {
  if (!expected) return;
  const artifacts = await db.listArtifacts({ notebookId });
  const notebook = await db.getNotebookById(notebookId);
  const current = lessonNumber == null
    ? readCourseBlueprint(artifacts, notebook?.courseMaterials || [])
    : readLessonBlueprint(artifacts, notebook?.courseMaterials || [], lessonNumber);
  if (current?.version !== expected.version) fail('BLUEPRINT_CHANGED', '生成期间课程蓝图已变化，请按最新确认版重新生成。');
}

function knowledgeCandidates(materials, drafts) {
  const adopted = new Map(drafts.filter(draft => draft.type === 'material_understanding_draft' &&
    draft.status !== 'deleted' && draft.metadata?.adoption).map(draft => [Number(draft.id), draft]));
  const candidates = new Map();
  for (const material of materials) {
    if (!deriveTags(material).includes('content')) continue;
    const draft = adopted.get(Number(material.materialUnderstanding?.draftId));
    const suggestion = draft?.content?.suggestions?.find(item => String(item.materialId) === String(material.id));
    const signals = suggestion?.signals?.filter(signal => signal.kind === 'knowledge') || [];
    if (!signals.length) continue;
    const { chunks } = chunksOf(material);
    const excluded = new Set((material.materialUnderstanding?.exclusions || []).map(ref => ref.chunkHash));
    for (const signal of signals) {
      const title = String(signal.text || '').trim();
      if (!title || title.length > 180) continue;
      const references = signal.citations || [];
      const source = chunks.find(chunk => !excluded.has(chunk.chunkHash) &&
        references.some(ref => String(ref.materialId) === String(material.id) &&
          ref.locator === chunk.locator && ref.chunkHash === chunk.chunkHash &&
          ref.excerpt && chunk.excerpt.includes(ref.excerpt)));
      if (!source) continue;
      const id = createHash('sha256').update(JSON.stringify([String(material.id), source.locator, source.chunkHash, title])).digest('hex');
      candidates.set(id, { id, title, source, sourceName: material.fileName || '', suggestedLessons: suggestion.lessonScope || [] });
    }
  }
  return { sourceFingerprint: fingerprint(materials), candidates: [...candidates.values()] };
}

module.exports = { confirmPoints, confirmSchedule, draftFromSelections, bindToSchedule, basisForLesson, knowledgeCandidates, latestBlueprint, readCourseBlueprint, readLessonBlueprint, assertBlueprintUnchanged };
