'use strict';

const assert = require('node:assert/strict');
const lineage = require('../src/main/services/product-lineage.service');
const { project } = require('../src/main/services/course-review-overview.service');
const { splitPassages } = require('../src/main/services/textbook-retrieval.service');

const db = { kind: 'pg', tenant: 'lineage-test' };
const notebook = { id: 9, name: '来源回归', courseMaterials: [{ id: 'm1', fileName: '教材.md', text: '第一段教学依据。\n\n第二段教学案例。' }] };
const artifact = (id, type, stage, content, lessonNumber = 1) => ({
  id, type, stage, content, metadata: { lessonNumber }, confirmed: true, status: 'confirmed',
});
const design = artifact(1, 'design_doc', 'design', { keyPoints: ['设备检查'], difficulties: ['识别异常'] });
const lecture = artifact(2, 'lecture_final', 'lecture', { finalScript: '讲稿依据' });
const page = (pageNumber, title) => ({ pageNumber, title, keyContent: ['教学内容'] });
function receipt(unit, stage, upstream, part, extra = {}) {
  const reference = lineage.artifactRef(upstream, lineage.projectedInput(upstream, part), part);
  return lineage.capture({ db, notebookId: notebook.id, lessonNumber: 1, stage, unit, references: [reference], ...extra });
}
const p1 = page(1, '第一张');
const p2 = page(2, '第二张');
const materials = lineage.suppliedPassages(notebook.courseMaterials, [{
  source: '教材.md', index: 1, text: splitPassages(notebook.courseMaterials[0].text)[0],
}]);
assert.equal(materials[0].materialId, 'm1');
assert.equal(lineage.suppliedPassages([...notebook.courseMaterials, { ...notebook.courseMaterials[0], id: 'm2' }],
  [{ source: '教材.md', index: 1, text: splitPassages(notebook.courseMaterials[0].text)[0] }])[0].materialHash, null);
p1.generationLineage = receipt(p1, 'ppt', design, { kind: 'design-section', sections: [{ key: 'keyPoints', limit: 2000 }] }, { materials });
p2.generationLineage = receipt(p2, 'ppt', design, { kind: 'design-section', sections: [{ key: 'difficulties', limit: 2000 }] });
const ppt = artifact(3, 'ppt_outline', 'ppt', { pptPages: [p1, p2] });
const question = { sourcePageNumber: 2, type: 'judge', stem: '是否需要检查？', correctAnswer: '对' };
question.generationLineage = receipt(question, 'quiz', ppt, { kind: 'quiz-page', number: 2 });
const quiz = artifact(4, 'quiz_set', 'quiz', { questions: [question] });
const task = { title: '完成检查', description: '填写记录', deliverables: '清单' };
task.generationLineage = receipt(task, 'homework', lecture, { kind: 'homework-lecture' });
const homework = artifact(5, 'homework_set', 'homework', { tasks: [task] });
const all = [design, lecture, ppt, quiz, homework];
const state = (artifacts, stage, book = notebook, tenant = db.tenant) =>
  project(book, artifacts, {}, tenant).lessons[0].items.find(item => item.stage === stage);
assert.deepEqual(state(all, 'ppt').sourceUnits.map(x => x.state), ['unchanged', 'unchanged']);
const changedDesign = { ...design, content: { ...design.content, keyPoints: ['设备登记'] } };
assert.deepEqual(state([changedDesign, ...all.slice(1)], 'ppt').sourceUnits.map(x => x.state), ['changed', 'unchanged']);
const changedSource = { ...notebook, courseMaterials: [{ ...notebook.courseMaterials[0], text: '新版教材' }] };
assert.deepEqual(state(all, 'ppt', changedSource).sourceUnits.map(x => x.state), ['changed', 'unchanged']);
const changedQuizSource = { ...ppt, content: { pptPages: [p1, { ...p2, title: '变化的第二页' }] } };
assert.equal(state([design, lecture, changedQuizSource, quiz, homework], 'quiz').basisState, 'changed');
const otherPage = { ...ppt, content: { pptPages: [{ ...p1, title: '变化的第一页' }, p2] } };
assert.equal(state([design, lecture, otherPage, quiz, homework], 'quiz').basisState, 'unchanged');
const unrelated = artifact(20, 'lecture_final', 'lecture', { finalScript: '其他课次修改' }, 2);
assert.equal(state([...all, unrelated], 'homework').basisState, 'unchanged');
assert.equal(state([...all, { ...lecture, id: 21, content: { finalScript: '更新讲稿' } }], 'homework').basisState, 'changed');
const longScript = '甲'.repeat(10000) + '\n## 总结与作业\n提交来源台账';
const longLecture = { ...lecture, content: { finalScript: longScript } };
const taskWithExcerpt = { ...task };
taskWithExcerpt.generationLineage = receipt(taskWithExcerpt, 'homework', longLecture, { kind: 'homework-lecture-excerpt' });
const auditHomeworkTail = (unit, finalScript) => lineage.audit({ tenant: db.tenant, notebook,
  artifact: { content: { tasks: [unit] } }, artifacts: [{ ...longLecture, content: { finalScript } }],
  stage: 'homework', lessonNumber: 1 }).state;
assert.equal(auditHomeworkTail(taskWithExcerpt, longScript), 'unchanged');
assert.equal(auditHomeworkTail(taskWithExcerpt, longScript.replace('来源台账', '修订台账')), 'changed');
const taskWithLegacyExcerpt = { ...task };
taskWithLegacyExcerpt.generationLineage = receipt(taskWithLegacyExcerpt, 'homework', longLecture, { kind: 'homework-lecture' });
assert.equal(auditHomeworkTail(taskWithLegacyExcerpt, longScript.replace('来源台账', '修订台账')), 'unchanged');
const reviewedTask = { ...taskWithLegacyExcerpt };
reviewedTask.reviewedLineage = receipt(reviewedTask, 'homework', longLecture,
  { kind: 'homework-lecture-section', title: '总结与作业' }, { origin: 'manual-source-review' });
assert.equal(auditHomeworkTail(reviewedTask, longScript.replace('来源台账', '修订台账')), 'changed');
assert.equal(auditHomeworkTail(reviewedTask, longScript.replace(/^甲/, '乙')), 'unchanged');
const [savedReviewed, editedReviewed] = lineage.filterForSave(
  { tasks: [reviewedTask, { ...reviewedTask, deliverables: '新版清单' }] },
  { db, notebookId: notebook.id, lessonNumber: 1, stage: 'homework' }).tasks;
assert.equal(savedReviewed, reviewedTask);
assert.equal(editedReviewed.reviewedLineage, undefined);
assert.equal(editedReviewed.generationLineage, undefined);
assert.equal(state(all, 'quiz', notebook, 'another-tenant').basisState, 'unknown');
assert.equal(state(all, 'quiz', { ...notebook, id: 10 }).basisState, 'unknown');
const edited = { ...question, correctAnswer: '错' };
assert.equal(lineage.filterForSave({ questions: [question, edited] },
  { db, notebookId: 9, lessonNumber: 1, stage: 'quiz' }).questions[1].generationLineage, undefined);
assert.equal(lineage.filterForSave({ questions: [question] },
  { db, notebookId: 9, lessonNumber: 1, stage: 'quiz' }).questions[0], question);
assert.equal(state(all, 'quiz').sourceUnits[0].sources[0].candidatePage, 2);
assert.equal(state(all, 'homework').sourceUnits[0].label, '任务 1 · 完成检查');
assert(!JSON.stringify(state(all, 'ppt')).includes('passageHash'));
const context = artifact(70, 'course_context', 'material', {
  courseResources: { textbook: 'original textbook' }, unrelated: 'old',
}, null);
const designUnit = { keyPoints: ['objective'] };
designUnit.generationLineage = receipt(designUnit, 'design', context, { kind: 'design-context' }, { incomplete: true });
const designAudit = upstream => lineage.audit({
  tenant: db.tenant, notebook, artifact: { content: designUnit }, artifacts: [upstream], stage: 'design', lessonNumber: 1,
});
assert.equal(designAudit({ ...context, content: { ...context.content, unrelated: 'new' } }).state, 'unknown');
assert.equal(designAudit({ ...context, content: { courseResources: { textbook: 'replacement textbook' } } }).state, 'changed');
assert.equal(designAudit({ ...context, confirmed: false }).state, 'changed');
console.log('PASS product lineage: selective source change, material versions, ambiguity, tenant/course isolation, manual edit, candidate page locator, safe projection.');

async function verifyLecturePrerequisites() {
  const provider = require('../src/main/api/provider-config');
  const originalResolve = provider.resolveProviderConfig;
  const services = [
    ['quiz', 'generateQuizFromPpt'],
    ['homework', 'generateHomeworkFromLecture'],
  ];
  const calls = [];
  const handlers = {};
  const originals = [];
  let currentLecture;
  let currentBlueprint;
  let changeBlueprintDuringGeneration = false;
  let savedQuiz;
  let savedHomework;
  const dirtyCalls = [];
  const { version } = require('../src/main/services/artifact-revision.service');
  provider.resolveProviderConfig = async () => ({});
  const originalClient = provider.createAiClientByConfig;
  provider.createAiClientByConfig = () => ({});
  try {
    for (const [stage, method] of services) {
      const service = require(`../src/main/services/${stage}.service`);
      originals.push([service, method, service[method]]);
      service[method] = async ({ lectureScript, courseFactsText }) => {
        calls.push([stage, lectureScript]);
        if (currentBlueprint) {
          assert.match(courseFactsText, /老师确认的本节蓝图/);
          assert.match(courseFactsText, /检查交接依据/);
        }
        if (changeBlueprintDuringGeneration) currentBlueprint = { ...currentBlueprint, confirmed: false, status: 'draft' };
        return { success: true, quizSet: { questions: currentBlueprint ? [{ ...question }] : [] },
          homeworkSet: { tasks: currentBlueprint ? [{ ...task }] : [] }, supplied: [] };
      };
      require(`../src/main/ipc/v2/${stage}.handlers`).register({
        handle: (channel, fn) => { handlers[channel] = fn; },
      }, () => ({ db: { ...db, listArtifacts: async () => [ppt, currentLecture, quiz, homework, currentBlueprint].filter(Boolean), getNotebookById: async () => notebook,
        markDownstreamDirty: async (...args) => { dirtyCalls.push(args); },
        updateArtifact: async (id, patch, options) => {
          const current = stage === 'quiz' ? (savedQuiz || quiz) : (savedHomework || homework);
          if (options?.expectedRevision && options.expectedRevision !== version(current)) throw Error('正文已变化');
          const saved = { ...current, ...patch, id };
          if (stage === 'quiz') savedQuiz = saved; else savedHomework = saved;
          return saved;
        } } }));
    }
    const args = { notebookId: notebook.id, lessonNumber: 1, options: { taskCount: 1 } };
    for (const patch of [
      { confirmed: false, status: 'draft' },
      { dirty: true },
      { content: { draftScript: '待审正文', finalScript: ' ' } },
    ]) {
      currentLecture = { ...lecture, ...patch };
      for (const [stage] of services) {
        const result = await handlers[`v2:${stage}Generate`]({}, args);
        assert.equal(result.code, 'LECTURE_NOT_CONFIRMED');
        assert.equal(result.noRetry, true);
      }
    }
    assert.deepEqual(calls, []);
    currentLecture = { ...lecture, content: { ...lecture.content, draftScript: '待审正文' } };
    for (const [stage] of services) assert.equal((await handlers[`v2:${stage}Generate`]({}, args)).success, true);
    assert.deepEqual(calls, [['quiz', lecture.content.finalScript], ['homework', lecture.content.finalScript]]);
    const confirmedBlueprint = { id: 90, notebookId: notebook.id, stage: 'schedule', type: 'schedule_table',
      status: 'confirmed', confirmed: true, content: {
        schedule: [{ session: 1, durationMinutes: 45, homework: 1 }],
        teachingPlan: { sourceFingerprint: require('../src/main/services/course-material-write.service').fingerprint(notebook.courseMaterials || []),
          totalMinutes: 45, points: [{ id: 'handoff', title: '检查交接依据', objective: '指出交接依据',
            disposition: 'required', difficulty: 1, estimateMinutes: 30, sourceKind: 'teacher-design', sourceNote: '教师示例' }],
          lessons: [{ session: 1, minutes: 45, activities: [
            { kind: 'explain', minutes: 20, pointIds: ['handoff'] },
            { kind: 'practice', minutes: 25, pointIds: ['handoff'], evidence: '交接卡' },
          ] }],
        },
      } };
    const contract = require('../src/main/services/teaching-plan-contract.service');
    confirmedBlueprint.content.teachingPlan = contract.bindToSchedule(
      notebook.courseMaterials || [], confirmedBlueprint.content, confirmedBlueprint.content.teachingPlan
    );
    for (const [stage] of services) {
      currentBlueprint = confirmedBlueprint;
      const result = await handlers[`v2:${stage}Generate`]({}, args);
      assert.equal(result.success, true, result.error);
      const unit = stage === 'quiz' ? result.data.quizSet.questions[0] : result.data.homeworkSet.tasks[0];
      const ref = unit.generationLineage.references.find(item => item.part.kind === 'blueprint-lesson');
      assert.equal(ref.id, currentBlueprint.id);
      assert.equal(ref.part.version, version(currentBlueprint));
    }
    changeBlueprintDuringGeneration = true;
    const raced = await handlers['v2:quizGenerate']({}, args);
    assert.equal(raced.success, false);
    assert.match(raced.error, /确认最新课程蓝图|蓝图已变化/);
    changeBlueprintDuringGeneration = false;
    currentBlueprint = undefined;
    const script = (context, exit) => '## 导入\n' + context + '\n## 退出测验\n' + exit;
    currentLecture = { ...lecture, content: { finalScript: script('原导入', '原退出题依据') } };
    const manualQuestion = { ...question, stem: '请从原文找依据' };
    const saveArgs = { notebookId: notebook.id, quizId: quiz.id, metadata: quiz.metadata,
      content: { questions: [manualQuestion] },
      reviewedSources: [{ questionIndex: 0, pageNumber: 2, sectionTitle: '退出测验', pptId: ppt.id, lectureId: lecture.id }] };
    assert.equal((await handlers['v2:quizSave']({}, { ...saveArgs, quizId: 999 })).success, false);
    assert.equal((await handlers['v2:quizSave']({}, { ...saveArgs, reviewedSources: [
      { ...saveArgs.reviewedSources[0], sectionTitle: '不存在' },
    ] })).success, false);
    assert.equal(savedQuiz, undefined);
    assert.equal((await handlers['v2:quizSave']({}, saveArgs)).success, true);
    const auditManual = (finalScript, sourcePpt = ppt) => lineage.audit({ tenant: db.tenant, notebook,
      artifact: savedQuiz, artifacts: [sourcePpt, { ...lecture, content: { finalScript } }], stage: 'quiz', lessonNumber: 1 });
    assert.equal(auditManual(script('新导入', '原退出题依据')).state, 'unchanged');
    assert.equal(auditManual(script('新导入', '新退出题依据')).state, 'changed');
    assert.equal(auditManual(script('新导入', '原退出题依据'), changedQuizSource).state, 'changed');
    assert.equal(auditManual(currentLecture.content.finalScript).units[0].origin, 'manual-source-review');
    assert.equal(savedQuiz.status, 'draft');
    const homeworkArgs = { notebookId: notebook.id, homeworkId: homework.id, metadata: homework.metadata,
      content: { tasks: [task] },
      reviewedSources: [{ taskIndex: 0, pageNumber: 2, sectionTitle: '退出测验', pptId: ppt.id, lectureId: lecture.id }] };
    assert.equal((await handlers['v2:homeworkSave']({}, { ...homeworkArgs, homeworkId: 999 })).success, false);
    assert.equal((await handlers['v2:homeworkSave']({}, { ...homeworkArgs, reviewedSources: [
      { ...homeworkArgs.reviewedSources[0], pageNumber: 99 },
    ] })).success, false);
    assert.equal((await handlers['v2:homeworkSave']({}, homeworkArgs)).success, true);
    const savedTask = savedHomework.content.tasks[0];
    assert.deepEqual(savedTask.generationLineage, task.generationLineage);
    assert.equal(savedTask.reviewedLineage.origin, 'manual-source-review');
    const auditTask = (sourcePpt) => lineage.audit({ tenant: db.tenant, notebook,
      artifact: savedHomework, artifacts: [sourcePpt, currentLecture], stage: 'homework', lessonNumber: 1 }).state;
    assert.equal(auditTask(otherPage), 'unchanged');
    assert.equal(auditTask(changedQuizSource), 'changed');
    for (const [stage, args, current] of [['quiz', saveArgs, savedQuiz], ['homework', homeworkArgs, savedHomework]]) {
      const result = await handlers['v2:' + stage + 'Save']({}, { ...args, expectedRevision: 'stale' });
      assert.equal(result.success, false);
      assert.match(result.error, /正文已变化/);
      assert.equal(stage === 'quiz' ? savedQuiz : savedHomework, current);
    }
    assert(dirtyCalls.length > 0);
    assert(dirtyCalls.every(([, , , lessons]) => lessons?.length === 1 && lessons[0] === 1));
    assert.equal(savedQuiz.content.questions[0].generationLineage, undefined);
    assert.ok(savedQuiz.content.questions[0].reviewedLineage);
    assert.equal((await handlers['v2:quizSave']({}, { ...saveArgs, content: { questions: [question] } })).success, true);
    assert.deepEqual(savedQuiz.content.questions[0].generationLineage, question.generationLineage);
    assert.equal(auditManual(currentLecture.content.finalScript).units[0].origin, 'manual-source-review');
    const archive = require('../src/main/services/auto-archive.service');
    const originalArchive = archive.archiveConfirmedArtifact;
    const archiveCalls = [];
    archive.archiveConfirmedArtifact = async args => { archiveCalls.push(args); };
    try {
      for (const [stage, product] of [['quiz', savedQuiz], ['homework', savedHomework]]) {
        const result = await handlers['v2:' + stage + 'Confirm']({}, { notebookId: notebook.id, [stage + 'Id']: product.id });
        assert.equal(result.success, true, result.error);
        assert.deepEqual(dirtyCalls.at(-1), [notebook.id, stage, stage + '-confirmed', [1]]);
        assert.equal(archiveCalls.at(-1).artifactId, product.id);
      }
    } finally {
      archive.archiveConfirmedArtifact = originalArchive;
    }
    console.log('PASS quiz save: reviewed sources are scoped, signed, and track only the bound slide and lecture section.');
    console.log('PASS quiz/homework: reject draft, dirty and blank lecture; use confirmed final text.');
    console.log('PASS quiz/homework: include the same confirmed lesson blueprint and reject a change during generation.');
  } finally {
    provider.resolveProviderConfig = originalResolve;
    provider.createAiClientByConfig = originalClient;
    for (const [service, method, original] of originals) service[method] = original;
  }
}

verifyLecturePrerequisites().catch(error => { console.error(error); process.exitCode = 1; });
