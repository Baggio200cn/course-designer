'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Db = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const { chunksOf } = require('../src/main/services/material-understanding.service');
const { fingerprint } = require('../src/main/services/course-material-write.service');
const { buildScheduleHint } = require('../src/main/services/design.service');
const lectureContext = require('../src/main/services/lecture-context.service');
const lecturePreparation = require('../src/main/services/lecture-preparation.service');
const { register } = require('../src/main/ipc/v2/schedule.handlers');
require('../src/main/services/auto-archive.service').archiveConfirmedArtifact = async () => ({ ok: true });

async function main() {
  const db = Db.fromTenant('teaching-plan-fixture');
  const book = await db.createNotebook({ name: '教学安排回归课', totalHours: 2, minutesPerHour: 45 });
  const materials = [{ id: 'src-1', fileName: '课堂资料.md', tags: ['content'], text: '用台账记录原始任务和交接证据。' }];
  await db.updateNotebook(book.id, { courseMaterials: materials });
  const stored = (await db.getNotebookById(book.id)).courseMaterials;
  const [source] = chunksOf(stored[0]).chunks;
  const point = { id: 'trace', title: '交接证据', objective: '学员能保存交接证据', disposition: 'required',
    difficulty: 2, estimateMinutes: 30, sourceKind: 'material', source };
  const plan = {
    sourceFingerprint: fingerprint(stored),
    totalMinutes: 90,
    points: [point],
    lessons: [
      { session: 1, minutes: 45, activities: [{ kind: 'explain', minutes: 45, pointIds: ['trace'] }] },
      { session: 2, minutes: 45, activities: [{ kind: 'practice', minutes: 45, pointIds: ['trace'], evidence: '填写任务交接台账' }] }
    ],
  };
  const rows = [1, 2].map(session => ({ session, chapter: '一', hours: 1, durationMinutes: 45,
    content: '交接练习 ' + session, method: '讲练', homework: 0 }));
  const schedule = { header: { courseName: book.name, totalHours: 2, minutesPerHour: 45 }, schedule: rows };
  const handlers = new Map();
  register({ handle: (name, handler) => handlers.set(name, handler) }, () => ({ db }));
  const call = (name, payload) => handlers.get('v2:' + name)({}, { notebookId: book.id, ...payload });
  const bad = await call('saveSchedule', { schedule: { ...schedule, teachingPlan: { ...plan, lessons: plan.lessons.slice(0, 1) } } });
  assert.equal(bad.success, false);
  assert.match(bad.error, /课次与分钟/);
  assert.equal((await db.getArtifactsByNotebook(book.id)).length, 0);
  const saved = await call('saveSchedule', { schedule: { ...schedule, teachingPlan: plan } });
  assert(saved.success, saved.error);
  const artifactId = saved.data.artifactId;
  const confirmed = await call('confirmSchedule', { artifactId });
  assert(confirmed.success, confirmed.error);
  const reread = await db.getArtifactById(artifactId);
  assert.equal(reread.status, 'confirmed');
  assert.equal(reread.content.teachingPlan.points[0].source.chunkHash, source.chunkHash);
  const microPlanner = require('../src/main/services/micro-planner.service');
  const asVideoSource = await microPlanner.read(db, { notebookId: book.id, lessonNumber: 2 });
  assert.equal(asVideoSource.sources.find(item => item.type === 'schedule_table').id, artifactId);
  assert.equal(asVideoSource.blueprint.lesson.activities[0].evidence, '填写任务交接台账');
  const courseBlueprint = require('../src/main/services/teaching-plan-contract.service').readCourseBlueprint([reread], stored);
  assert.equal(courseBlueprint.plan.lessons.length, 2);
  const rev = require('../src/main/services/material-version.service').materialRevision(stored[0]);
  assert.equal(reread.content.teachingPlan.points[0].source.materialRevision, rev);
  assert.equal(asVideoSource.blueprint.lesson.points[0].source.materialRevision, rev);
  const legacy = JSON.parse(JSON.stringify(reread));
  delete legacy.content.teachingPlan.points[0].source.materialRevision;
  assert.equal(require('../src/main/services/teaching-plan-contract.service').readCourseBlueprint([legacy], stored).plan.points[0].source.materialRevision, rev);
  let reportPrompt = '';
  const report = await require('../src/main/services/report.service').generate({
    aiClient: { chatJson: async ({ userPrompt }) => { reportPrompt = userPrompt; return '{"courseName":"教学安排回归课"}'; } },
    courseName: book.name,
    scheduleData: reread.content,
    plannedLessons: courseBlueprint.plan.lessons,
  });
  assert(report.success, report.error);
  assert.match(reportPrompt, /老师确认的课程蓝图（教学计划）/);
  assert.match(reportPrompt, /缺少证据的项目标待补/);
  assert.match(reportPrompt, /填写任务交接台账/);
  assert.deepEqual((await handlers.get('v2:getScheduleData')({}, book.id)).data.schedule.teachingPlan, reread.content.teachingPlan);
  assert.match(buildScheduleHint(reread.content, 2), /填写任务交接台账/);
  assert.doesNotMatch(buildScheduleHint(reread.content, 1), /填写任务交接台账/);
  const lessonArtifacts = [reread, ...['design_doc', 'ppt_outline'].map((type, index) => ({
    id: 50 + index, type, status: 'confirmed', confirmed: true, metadata: { lessonNumber: 2 }, content: {}
  }))];
  assert.match(lectureContext.build({ artifacts: lessonArtifacts, lessonNumber: 2 }), /填写任务交接台账/);
  const legacyClientSave = await call('saveSchedule', { artifactId, schedule });
  assert(legacyClientSave.success, legacyClientSave.error);
  assert.equal((await db.getArtifactById(artifactId)).confirmed, false);
  assert.deepEqual(legacyClientSave.data.schedule.teachingPlan, reread.content.teachingPlan);
  await db.updateNotebook(book.id, { courseMaterials: [{ ...stored[0], text: '老师补了一份新的交接规则。' }] });
  const stale = await call('confirmSchedule', { artifactId });
  assert.equal(stale.success, false);
  assert.match(stale.error, /资料已变更/);
  assert.equal((await db.getArtifactById(artifactId)).status, 'draft');
  const preparation = lecturePreparation.prepare({
    notebook: await db.getNotebookById(book.id), artifacts: lessonArtifacts, lessonNumber: 2,
  });
  assert(preparation.blocking.some(message => /资料已变更/.test(message)));
  const outdatedVideo = await microPlanner.read(db, { notebookId: book.id, lessonNumber: 2 });
  assert.match(outdatedVideo.blueprintError, /确认最新课程蓝图/);
  assert.notEqual(outdatedVideo.sourceVersion, asVideoSource.sourceVersion);
  const auditContent = { suggestions: [{ materialId: stored[0].id, lessonScope: [2], signals: [
    { kind: 'knowledge', text: '观察交接证据', citations: [source] },
    { kind: 'knowledge', text: '虚构引用', citations: [{ ...source, chunkHash: 'mismatch' }] },
    { kind: 'duration', text: '时间', citations: [source] },
  ] }] };
  const draft = await db.createArtifact({ notebookId: book.id, type: 'material_understanding_draft', stage: 'material',
    content: auditContent, metadata: { adoption: { review: true } } });
  await db.updateNotebook(book.id, { courseMaterials: [{ ...stored[0], materialUnderstanding: { draftId: draft.id } }] });
  const loadCandidates = () => handlers.get('v2:getScheduleData')({}, { notebookId: book.id, knowledgeCandidates: true });
  const result = await loadCandidates();
  assert.deepEqual(result.data.candidates.map(candidate => candidate.title), ['观察交接证据']);
  const selection = { sourceFingerprint: result.data.sourceFingerprint, points: [{
    ...result.data.candidates[0], sourceKind: 'material', disposition: 'required',
    difficulty: 3, estimateMinutes: 12, session: 2, objective: '标注交接证据的出处', evidence: '提交证据核对单',
  }] };
  const previewChoices = () => handlers.get('v2:getScheduleData')({}, { notebookId: book.id, artifactId, knowledgeDraft: selection });
  const preview = await previewChoices();
  assert.equal(preview.success, true, preview.error);
  assert.equal(preview.data.lessons.find(lesson => lesson.session === 2).activities[1].evidence, '提交证据核对单');
  assert.equal((await db.getArtifactById(artifactId)).content.teachingPlan.points[0].title, reread.content.teachingPlan.points[0].title);
  selection.points[0].estimateMinutes = 1000;
  assert.match((await previewChoices()).error, /超出/);
  selection.points[0].estimateMinutes = 12;
  await db.updateNotebook(book.id, { courseMaterials: [{ ...stored[0], tags: ['example'], materialUnderstanding: { draftId: draft.id } }] });
  assert.deepEqual((await loadCandidates()).data.candidates, []);
  assert.match((await previewChoices()).error, /备课资料已变更/);
}

main().then(() => console.log('PASS teaching plan: source snapshot, schedule alignment, lesson basis, legacy save, stale confirm.'))
  .catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
