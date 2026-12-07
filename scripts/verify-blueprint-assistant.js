'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Db = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const config = require('../src/main/api/provider-config');
require('../src/main/services/auto-archive.service').archiveConfirmedArtifact = async () => ({ ok: true });
async function main() {
  let model = 'deepseek-v4-pro-fy';
  let provider = 'moma';
  let calls = 0;
  config.resolveProviderConfig = async () => ({ provider, endpointId: model, apiKey: 'fixture-key' });
  let wrongDuration = false;
  let badOrderOnce = false;
  let repairedOrder = false;
  let useBuffer = false;
  let groupPrerequisites = false;
  let wrongSourceOnce = false;
  let groupedAndMissing = false;
  let verificationGap = false;
  config.createAiClientByConfig = () => ({
    chatJson: async ({ userPrompt }) => {
      calls++;
      const turn = JSON.parse(userPrompt);
      if (turn.evidence) {
        assert.deepEqual(turn.evidence.map(item => item.name), ['证据核对.md']);
        assert.equal(turn.totalMinutes, 90);
        assert.equal(turn.audience, '初中一年级');
        const minutes = turn.fixedLessonMinutes || [35, 55];
        if (wrongDuration) minutes[0]--;
        const points = ['原文定位', '提交核验结论'].map((title, i) => ({ id: 'point-' + i, title,
          objective: '学员能演示' + title, difficulty: 2, estimateMinutes: 20,
          prerequisiteIds: i ? ['point-0'] : [], sourceNumber: i ? [{ number: '1' }] : 1 }));
        const lessons = minutes.map((m, i) => ({ title: points[i].title, minutes: m, activities: [
            { kind: 'explain', minutes: m - 10, pointIds: [points[i].id] },
            { kind: 'review', minutes: 10, pointIds: [points[i].id], evidence: '交一张核对单' },
          ] }));
        if (useBuffer) {
          const first = lessons[0].activities;
          first[0].minutes -= 7;
          first.reverse();
          first.push({ kind: 'buffer', minutes: 7, pointIds: [] });
        }
        if (groupPrerequisites) {
          lessons[0].activities[0].pointIds = ['point-1', 'point-0'];
          lessons[0].activities[0].minutes -= 5;
          lessons[0].activities.push({ kind: 'buffer', minutes: 5 });
        }
        if (groupedAndMissing) {
          points.push({ ...points[1], id: 'point-2', title: '回溯原文', prerequisiteIds: ['point-1'] });
          lessons[0].activities = [
            { kind: 'explain', minutes: 28, pointIds: ['point-0', 'point-1'] },
            { kind: 'review', minutes: 10, pointIds: ['point-0', 'point-2'], evidence: '交一张核对单' },
            { kind: 'buffer', minutes: 7, pointIds: [] },
          ];
        }
        if (verificationGap) {
          points.push({ ...points[0], id: 'point-2', title: '查验依据' });
          lessons[0].activities[0].pointIds.push('point-2');
          lessons[0].activities[0].minutes -= 5;
          lessons[0].activities.push({ kind: 'buffer', minutes: 5, pointIds: [] });
        }
        if (badOrderOnce) { lessons[0].activities.reverse(); badOrderOnce = false; }
        if (wrongSourceOnce) { points[0].sourceNumber = 0; wrongSourceOnce = false; }
        if (turn.correction) {
          assert.match(turn.correction, /先安排讲解|未匹配任何已给片段/);
          repairedOrder = true;
        }
        return { reason: '先看证据，再练习提交。', points, lessons };
      }
      assert.equal(turn.current.hours, 1);
      assert.equal(turn.course, 'Blueprint QA');
      if (calls === 2) assert.equal(turn.priorSuggestion.content, '独立练习后做同伴反馈');
      return { content: calls === 1 ? '独立练习后做同伴反馈' : '独立练习后做一分钟同伴反馈', method: '分组练习', reason: '保留学时，增加同伴观察' };
    }
  });
  const db = Db.fromTenant('blueprint-release-fixture');
  const course = await db.createNotebook({ name: 'Blueprint QA' });
  const other = await db.createNotebook({ name: 'Different course' });
  const saved = await db.createArtifact({ notebookId: course.id, type: 'schedule_table', stage: 'schedule', confirmed: true, status: 'confirmed',
    content: { schedule: [{ session: 1, hours: 1, content: '独立练习', method: '练习' }] } });
  const handlers = new Map();
  require('../src/main/ipc/v2/schedule.handlers').register({ handle: (name, handler) => handlers.set(name, handler) }, () => ({ db }));
  const invoke = (notebookId, instruction, priorSuggestion) => handlers.get('v2:generateSchedule')({}, {
    notebookId, blueprintRevision: { artifactId: saved.id, session: 1, instruction, priorSuggestion }
  });
  assert.equal((await invoke(course.id, '补充同伴反馈')).success, false);
  model = 'kimi-k3';
  assert.equal((await invoke(other.id, '补充同伴反馈')).success, false);
  assert.equal(calls, 0);
  const first = await invoke(course.id, '补充同伴反馈');
  assert(first.success, first.error);
  provider = 'ark';
  model = 'ep-blueprint-fixture';
  const second = await invoke(course.id, '限时一分钟', first.data.after);
  assert(second.success, second.error);
  assert.equal(second.data.model,model);
  assert.equal(second.data.after.content, '独立练习后做一分钟同伴反馈');
  assert.equal(second.data.before.hours, 1);
  assert.equal(calls, 2);
  const reread = await db.getArtifactById(saved.id);
  assert(reread.confirmed);
  assert.deepEqual(reread.content, saved.content);
  assert.equal((await db.getArtifactsByNotebook(course.id)).length, 1);
  const plannerCourse = await db.createNotebook({ name: '自动拆课回归', learnerProfile: '初中一年级', totalHours: 2, minutesPerHour: 45, hoursPerSession: 1,
    courseMaterials: [
      { id: 'a', fileName: '证据核对.md', tags: ['content'], text: '定位原文后提交可以复核的结论。' },
      { id: 'b', fileName: '风格.md', tags: ['style'], text: '可用蓝色作标题。' },
    ] });
  const start = () => handlers.get('v2:generateSchedule')({}, { notebookId: plannerCourse.id, blueprintDraft: { instruction: '留出动手时间' } });
  assert.match((await start()).error, /先在备课助手/);
  await db.createArtifact({ notebookId: plannerCourse.id, type: 'course_context', stage: 'material', confirmed: true,
    status: 'confirmed', content: { courseGoal: '标注原文并核验' } });
  badOrderOnce = true;
  const fixed = await start();
  assert(fixed.success, fixed.error);
  assert.equal(fixed.data.model.provider,'ark');
  assert.equal(fixed.data.model.requested,model);
  assert(repairedOrder);
  assert.deepEqual(fixed.data.schedule.teachingPlan.lessons.map(item => item.minutes), [45, 45]);
  useBuffer = true;
  const beforeBuffer = calls;
  const repaired = await start();
  assert(repaired.success, repaired.error);
  assert.equal(calls - beforeBuffer, 1);
  assert.match(repaired.data.reason, /机动时间划出 6 分钟/);
  assert.equal(repaired.data.schedule.teachingPlan.lessons[0].activities[0].kind, 'explain');
  wrongSourceOnce = true;
  const beforeCorrection = calls;
  const corrected = await start();
  assert(corrected.success, corrected.error);
  assert.equal(calls - beforeCorrection, 2);
  assert.match(corrected.data.reason, /机动时间划出 6 分钟/);
  useBuffer = false;
  groupPrerequisites = true;
  const grouped = await start();
  assert(grouped.success, grouped.error);
  const activities = grouped.data.schedule.teachingPlan.lessons[0].activities;
  assert.deepEqual(activities.map(item => item.pointIds), [['point-0'], ['point-1'], ['point-0'], []]);
  assert.deepEqual(activities.map(item => item.minutes), [15, 15, 10, 5]);
  assert.equal(activities[2].evidence, '交一张核对单');
  groupPrerequisites = false;
  groupedAndMissing = true;
  const combined = await start();
  assert(combined.success, combined.error);
  assert.deepEqual(combined.data.schedule.teachingPlan.lessons[0].activities.map(item => item.pointIds),
    [['point-0'], ['point-1'], ['point-2'], ['point-0', 'point-2'], []]);
  groupedAndMissing = false;
  verificationGap = true;
  const beforeCheck = calls;
  const completed = await start();
  assert(completed.success, completed.error);
  const checked = completed.data.schedule.teachingPlan.lessons[0];
  assert.equal(calls - beforeCheck, 1);
  assert.deepEqual(checked.activities.map(item => item.minutes), [30, 10, 3, 2]);
  assert.deepEqual(checked.activities[3].pointIds, ['point-2']);
  assert.match(checked.activities[3].evidence, /查验依据/);
  assert.match(completed.data.reason, /补 2 分钟课堂核验/);
  verificationGap = false;
  wrongDuration = true;
  assert.match((await start()).error, /固定课次时长/);
  wrongDuration = false;
  await db.updateNotebook(plannerCourse.id, { hoursPerSession: 0 });
  const flexible = await start();
  assert(flexible.success, flexible.error);
  assert.deepEqual(flexible.data.schedule.schedule.map(item => item.durationMinutes), [35, 55]);
  assert.equal((await db.listArtifacts({ notebookId: plannerCourse.id })).filter(item => item.type === 'schedule_table').length, 0);
  const accepted = await handlers.get('v2:saveSchedule')({}, { notebookId: plannerCourse.id, schedule: flexible.data.schedule });
  assert(accepted.success, accepted.error);
  assert.deepEqual(accepted.data.schedule.teachingPlan.lessons.map(item => item.minutes), [35, 55]);
  const { draft } = require('../src/main/services/blueprint-draft.service');
  const boundaries = '使用虚构校园消息，课堂展示采用平和的生活场景。';
  for (const audience of ['小学五年级', '初中一年级', '高中一年级']) {
    const result = await draft({ notebook: { ...plannerCourse, learnerProfile: '旧表单学情' },
      handoff: { audience, boundaries, goal: '按证据核对消息', minutes: 45, sources: [{ id: 'a' }] },
      client: { async chatJson({ userPrompt }) {
        assert.equal(JSON.parse(userPrompt).audience, audience);
        assert.equal(JSON.parse(userPrompt).boundaries, boundaries);
        return { reason: '学段传递回归', points: [{ id: 'p1', title: '核对原文', objective: '回查来源',
          difficulty: 2, estimateMinutes: 20, sourceNumber: 1 }], lessons: [{ title: '消息核验', minutes: 45,
          activities: [{ kind: 'explain', minutes: 20, pointIds: ['p1'] },
            { kind: 'practice', minutes: 25, pointIds: ['p1'], evidence: '提交核对记录' }] }] };
      } },
    });
    assert.equal(result.schedule.teachingPlan.audience, audience);
    assert.equal(result.schedule.teachingPlan.boundaries, boundaries);
  }
  const { chunksOf } = require('../src/main/services/material-understanding.service');
  const longMaterials = Array.from({ length: 9 }, (_, i) => ({
    id: 'lesson-' + (i + 1), fileName: '教材第' + (i + 1) + '节.md', tags: ['content'],
    text: ['学习目标：核对第' + (i + 1) + '节任务及出处。',
      ...Array.from({ length: 130 }, (_, j) => '第' + (i + 1) + '节练习说明' + j + '。' + '核对候选结论、字段及所采用的原文。'.repeat(16)),
      '教师确认的期末回查原句' + (i + 1)].join('\n\n'),
  }));
  const pinnedSource = chunksOf(longMaterials[8]).chunks.at(-1);
  const selectedSource = chunksOf(longMaterials[7]).chunks.at(-1);
  longMaterials[7].teachingConflictChoices = { choice: { question: '采用哪条原文？', refs: [selectedSource] } };
  const { excerptRequired } = require('../src/main/services/blueprint-reading.service');
  const mandatoryRows = Array.from({ length: 50 }, (_, i) => ({ number: i + 1, excerpt: '长'.repeat(780) + '必须核实现场记录' }));
  assert(JSON.stringify(mandatoryRows).length > 32000);
  const condensed = await excerptRequired(mandatoryRows, [], [], async (_system, fields) => {
    assert(JSON.stringify(fields).length < 32000);
    return { quotes: fields.evidence.map(row => ({ number: row.number, excerpt: '必须核实现场记录' })) };
  });
  assert.deepEqual(condensed.map(row => row.number), mandatoryRows.map(row => row.number));
  await assert.rejects(excerptRequired(mandatoryRows, [], [], async () => ({ quotes: [] })), /回查原文/);
  const cache = {};
  const generated = [];
  let failuresAtThree = 2;
  let invalidOutline = true;
  const routeRequests = [];
  const progress = [];
  const runLong = () => draft({
    reading: { cache, progress: event => progress.push(event.text), save: (key, value) => { cache[key] = value; } },
    notebook: { name: '九节课长资料回归', courseMaterials: longMaterials },
    handoff: { planMode: 'course', totalHours: 18, hoursPerSession: 2, minutesPerHour: 60,
      sources: longMaterials.map(({ id }) => ({ id })), knowledgePoints: [{ title: '期末回查', source: pinnedSource }] },
    client: { async chatJson({ userPrompt }) {
      assert(userPrompt.length <= 32000);
      const request = JSON.parse(userPrompt);
      if (request.passages) {
        return { cards: request.passages.map(row => ({ title: row.name, refs: [row.index] })) };
      }
      if (request.materials) {
        if (invalidOutline) { invalidOutline = false; return '{"lessons":['; }
        assert.deepEqual(request.fixedLessonMinutes, Array(9).fill(120));
        assert.equal(request.totalMinutes, 1080);
        return { lessons: longMaterials.map(item => ({ title: item.fileName, objective: '核对依据' })) };
      }
      if (request.entries) {
        const routes = request.entries.map(({ id, title }) => {
          const session = title === '期末回查' ? 9 : title === '采用哪条原文？' ? 8 : longMaterials.findIndex(item => item.fileName === title) + 1;
          return { id, uses: session === 2 ? [{ session, use: '引入' }, { session: 4, use: '实作' }] : [{ session, use: '教学' }] };
        });
        routeRequests.push(routes.map(r => r.id));
        if (routeRequests.length === 1) return { routes: [...routes.slice(1).reverse(), routes[1], { id: 'unrelated', uses: [] }] };
        assert.deepEqual(routeRequests[1], routeRequests[0].slice(0, 2));
        return { routes: routes.reverse() };
      }
      const i = request.session - 1;
      generated.push(request.session);
      const firstAttempt = generated.filter(session => session === i + 1).length === 1;
      const required = request.requiredPoints[0];
      if (i === 8) assert.equal(request.evidence.find(item => item.number === required.sourceNumber).excerpt, pinnedSource.excerpt);
      if (i === 7) assert.equal(request.evidence.find(item => item.number === request.teacherDecisions[0].sourceNumbers[0]).excerpt, selectedSource.excerpt);
      assert(request.evidence.every(item => item.name === longMaterials[i].fileName || (i === 3 && item.name === longMaterials[1].fileName)));
      if (i === 3) assert(request.teachingUses.some(item => item.use === '实作'));
      const point = { id: 'local', title: required?.title || '能力核对' + i, objective: '提交一份可以回查的记录',
        difficulty: 2, estimateMinutes: 25, prerequisiteIds: [], sourceNumber: required?.sourceNumber || request.evidence[0].number };
      const response = { reason: '保留本课原文', points: [point], lessons: [{ title: request.lesson.title, minutes: 120, activities: [
        { kind: 'explain', minutes: 45, pointIds: [point.id] },
        { kind: 'practice', minutes: 75, pointIds: [point.id], evidence: '提交原文与记录' },
      ] }] };
      if (i === 2 && failuresAtThree-- > 0) point.difficulty = 6;
      if (i === 3 && firstAttempt) point.sourceNumber = -1;
      if (i === 4 && firstAttempt) response.lessons[0].minutes = 60;
      if (i === 5 && firstAttempt) point.prerequisiteIds = [point.id];
      if (i === 6 && firstAttempt) response.lessons[0].activities[0].pointIds = [];
      if (i === 7 && firstAttempt) point.estimateMinutes = 0;
      if (i === 8 && firstAttempt) point.title = '遗漏已确认知识点';
      return response;
    } },
  });
  await assert.rejects(runLong, /第 3 节.*BAD_POINT_ESTIMATE.*difficulty/);
  const courseDraft = await runLong();
  assert.equal(routeRequests.length, 2);
  assert(progress.some(text => text.includes('资料分配第')) && progress.some(text => text.includes('回查第 4 节')));
  assert.deepEqual(generated, [1,2,3,3,3,4,4,5,5,6,6,7,7,8,8,9,9]);
  assert.deepEqual(courseDraft.schedule.teachingPlan.lessons.map(item => item.minutes), Array(9).fill(120));
  assert.equal(courseDraft.schedule.teachingPlan.points.at(-1).source.chunkHash, pinnedSource.chunkHash);
  const firstPlan = require('../src/main/ipc/v2/course-flow.handlers').defaultPlan({ firstLessonOnly: true });
  assert.deepEqual(firstPlan.batchStages, []);
  assert.deepEqual(firstPlan.stages, ['design', 'ppt', 'lecture', 'quiz', 'homework']);
  const approval = await handlers.get('v2:confirmSchedule')({}, { notebookId: plannerCourse.id, artifactId: accepted.data.artifactId });
  assert(approval.success, approval.error);
  const { readLessonBlueprint } = require('../src/main/services/teaching-plan-contract.service');
  const approvedBlueprint = readLessonBlueprint(await db.listArtifacts({ notebookId: plannerCourse.id }),
    plannerCourse.courseMaterials, 1);
  assert.equal(approvedBlueprint.lesson.audience, '初中一年级');
  const flow = require('../src/main/ipc/v2/course-flow.handlers');
  const initial = await flow.bootstrap(db, plannerCourse.id, firstPlan, {});
  assert.equal(initial.status, 'blueprint_pending');
  assert.equal(initial.sampleLesson, 1);
  const sample = await flow.computeFacts(db, db.tenant, { notebookId: plannerCourse.id, plan: firstPlan, sampleLesson: 1 }, 'confirmBlueprint', { sampleLesson: 1 });
  assert.equal(sample.blueprintReady, true);
  assert(sample._blueprintVersion);
  assert.equal((await db.listArtifacts({ notebookId: plannerCourse.id })).filter(item => item.type === 'design_doc').length, 0);
  const exportService = require('../src/main/services/first-lesson-export.service');
  await assert.rejects(exportService.prepare(db, plannerCourse.id), /请先确认第一节/);
  const specs = require('../src/main/services/auto-archive.service').STAGE_EXPORT;
  for (const stage of firstPlan.stages) {
    for (const lessonNumber of [1, 2]) await db.createArtifact({ notebookId: plannerCourse.id, stage, type: specs[stage].type,
      status: 'confirmed', confirmed: true, metadata: { lessonNumber }, content: { sample: lessonNumber,
        ...(stage === 'lecture' ? { finalScript: '学员用课上提供的资料定位原文，再按交接标准完成核对记录。'.repeat(5) } : {}),
      } });
  }
  const delivery = await exportService.prepare(db, plannerCourse.id);
  assert.equal(delivery.artifacts.length, 5);
  assert(delivery.artifacts.every(artifact => artifact.metadata.lessonNumber === 1 && artifact.content.sample === 1));
  await db.updateArtifact(delivery.artifacts[1].id, { dirty: true });
  await assert.rejects(exportService.prepare(db, plannerCourse.id), /教学课件/);
}
main().then(() => console.log('PASS blueprint: Kimi route guard, cross-course rejection, follow-up proposals, no confirmed schedule overwrite. Simulated model.'))
  .catch(err => { console.error(err); process.exitCode = 1; }).finally(() => pg.closeAll());
