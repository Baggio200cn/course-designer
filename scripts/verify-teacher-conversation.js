'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const dbModule = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const { wrapIpcMain } = require('../src/main/ipc/_invoke');
const providers = require('../src/main/api/provider-config');
require('../src/main/services/auto-archive.service').archiveConfirmedArtifact = async () => ({ ok: true });

async function main() {
  const db = dbModule.fromTenant('assistant-conversation-fixture');
  const other = dbModule.fromTenant('different-teacher');
  const deps = () => ({ db });
  const registry = new Map();
  const ipc = wrapIpcMain({ handle: (name, callback) => registry.set(name, callback) });
  const send = (channel, payload) => registry.get('v2:' + channel)({}, payload);
  const notebook = await db.createNotebook({ name: '核验证据', courseMaterials: [{
    id: 'original', fileName: '证据核对.md', tags: ['content'], text: '定位原文，使用适用日期区分公告和转载，并提交可复核的结论。',
  }] });
  let failNext = false;
  let calls = 0;
  let incompletePrep = false;
  providers.resolveProviderConfig = async ({ purpose }) => {
    assert(['course_context','schedule'].includes(purpose));
    return { provider: 'moma', endpointId: 'kimi-k3', apiKey: 'synthetic' };
  };
  providers.createAiClientByConfig = () => ({ chatJson: async ({ userPrompt }) => {
    calls++;
    if (incompletePrep) return '{"reply":';
    if (failNext) { failNext = false; throw Error('模拟服务超时'); }
    const value = JSON.parse(userPrompt);
    if (value.teacher) return {
      reply: '已整理对象与学时。',
      draft: { audience: '初中一年级', goal: '能定位原文并填写核对单', boundaries: '课堂仅使用公告样例',
        totalHours: 2, minutesPerHour: 45, hoursPerSession: 1 },
      points: [{ title: '定位原文', materialId: 'original', locator: value.evidence[0].passages[0].locator }],
      exercise: { title: '公告练习单', text: '找出适用日期，标注原句。', materialId: 'original', locator: value.evidence[0].passages[0].locator },
    };
    assert.equal(value.totalMinutes, 90);
    assert.equal(value.requiredPoints[0].title, '定位原文');
    assert.equal(value.requiredPoints[0].sourceNumber, 1);
    assert.equal(value.teacherExercise.title, '公告练习单');
    const revised = value.teacherRequest.includes('20 分钟');
    if (revised) assert.match(value.previousUnapprovedOutline, /review 10 分钟/);
    return { reason: revised ? '已调整复核时间。' : '两节各 45 分钟。', visualDirection: '用两份公告对照与时间轴。',
      points: [{ id: 'p', title: '定位原文', objective: '能标记出处', difficulty: 2, estimateMinutes: 12, prerequisiteIds: [], sourceNumber: 1 }],
      lessons: [0, 1].map((_, i) => ({ title: i ? '提交结论' : '读懂公告', minutes: 45, activities: [
        { kind: 'explain', minutes: revised ? 25 : 35, pointIds: ['p'] },
        { kind: 'review', minutes: revised ? 20 : 10, pointIds: ['p'], evidence: '核对单' },
      ] })) };
  } });
  require('../src/main/ipc/v2/material.handlers').register(ipc, deps);
  require('../src/main/ipc/v2/schedule.handlers').register(ipc, deps);
  const basis = phase => ({ notebookId: notebook.id, phase });
  const read = async phase => (await send('getTeacherConversation', basis(phase))).data;
  const submit = async (phase, key, message, previous, extra = {}) => {
    const result = await send('sendTeacherConversation', { ...basis(phase), key, message, expectedRevision: previous.revision, expectedStamp: previous.stamp, ...extra });
    assert(result.success, result.error);
    return result.data;
  };
  const confirm = async (phase, state) => send('confirmTeacherConversation', {
    ...basis(phase), turnId: state.revision, expectedStamp: state.stamp, adoptExercise: phase === 'prep',
  });
  const blocked = await submit('blueprint', 'no-prep-01', '请排课', await read('blueprint'));
  assert.equal(blocked.turns[0].status, 'failed');
  assert.equal(calls, 0);
  const prep = await submit('prep', 'prep-first-01', '请整理初中备课，2 学时，每学时 45 分钟', await read('prep'));
  assert.equal(prep.turns[0].result.points[0].title, '定位原文');
  assert((await confirm('prep', prep)).success);
  let blueprint = await submit('blueprint', 'blue-start-01', '请按备课稿安排两节课', await read('blueprint'));
  assert.equal(blueprint.turns.at(-1).result.schedule.teachingPlan.totalMinutes, 90);
  failNext = true;
  blueprint = await submit('blueprint', 'blue-revise-01', '复核留 20 分钟', blueprint);
  assert.equal(blueprint.turns.at(-1).status, 'failed');
  assert.equal((await read('blueprint')).turns.at(-2).result.schedule.teachingPlan.totalMinutes, 90);
  blueprint = await submit('blueprint', 'blue-revise-01', '复核留 20 分钟', blueprint);
  assert.equal(blueprint.turns.at(-1).status, 'ready');
  assert.equal(blueprint.turns.at(-1).result.schedule.teachingPlan.lessons[0].activities[1].minutes, 20);
  const duplicate = await submit('blueprint', 'blue-revise-01', '复核留 20 分钟', blueprint);
  assert.equal(duplicate.turns.length, 3);
  assert.equal(calls, 4);
  const signed = await confirm('blueprint', blueprint);
  assert(signed.success, signed.error);
  assert.equal(signed.data.confirmed.content.teachingPlan.visualDirection, '用两份公告对照与时间轴。');
  const source = require('../src/main/services/teaching-plan-contract.service').readLessonBlueprint(
    await db.getArtifactsByNotebook(notebook.id), (await db.getNotebookById(notebook.id)).courseMaterials, 1);
  assert.equal(source.lesson.visualDirection, '用两份公告对照与时间轴。');
  assert.equal(source.lesson.points[0].title, '定位原文');
  const fresh = await submit('blueprint', 'blue-revise-02', '保留两节课', await read('blueprint'));
  const beforeQuestion = calls;
  const reply = await submit('blueprint', 'blue-evidence-01',
    '你这个是什么意思，素材文本内容就是这些吗？知识点在哪里？', fresh, { screenshotText: '图中有课次、活动和所引用的片段。' });
  assert.equal(calls, beforeQuestion, 'checking sources does not regenerate the schedule');
  const answer = reply.turns.at(-1);
  assert.equal(answer.status, 'ready');
  assert.equal(answer.result.evidenceQuestion, true);
  assert.match(answer.result.reply, /知识点与依据/);
  assert.equal(answer.result.schedule.teachingPlan.totalMinutes, 90);
  assert.equal(answer.screenshotText, '图中有课次、活动和所引用的片段。');
  const evidence = require('../src/shared/blueprint-evidence');
  const footer = '国家应急广播 >科普动画 遇雷电天气时的应急避险技巧 国家应急广播网版权所有，未经书面授权禁止使用';
  assert.equal(evidence.evidenceKind({excerpt:footer}), 'video-page');
  assert.equal(evidence.evidenceKind({excerpt:'编号：F03；课程名称：试点课；小学：✓'}), 'catalog');
  assert.equal(evidence.evidenceKind({excerpt:'原文给出具体教学要点。版权所有。'}), 'excerpt');
  await require('../src/main/services/course-material-write.service').append(db, notebook.id, {
    id: 'new', fileName: '补充资料.md', tags: ['content'], text: '课后需填一份独立核对单。',
  });
  assert.equal((await confirm('blueprint', reply)).code, 'CONVERSATION_CHANGED');
  const boundary = require('../src/main/services/teacher-conversation.service');
  await assert.rejects(boundary.read(other, basis('prep')), { code: 'NOT_FOUND' });
  const book = await db.createNotebook({name: '多来源勾选', courseMaterials: [{id: 'toc', fileName: '目录', text: '测试课目录'}]});
  const course = {materialId: 'toc', code: 'T01', title: '公告核对', locator: '第一行', excerpt: '公告核对测试课', levels: ['初中']};
  await db.createArtifact({notebookId: book.id, type: require('../src/main/services/preparation-source-reading.service').TYPE,
    stage: 'material', title: '读取目录', content: {state: 'ready', catalog: [course], materialId: 'toc'}});
  const supplements = Array.from({length: 15}, (_, index) => ({id: 'source-' + index, title: '练习资料 ' + index,
    excerpt: '核对通知的发布主体与日期，并将判断依据逐条写入课堂记录。', url: 'https://example.org/source/' + index}));
  const payload = {notebookId: book.id, phase: 'prep'};
  const {stamp} = await boundary.read(db, payload);
  const savedTurn = await db.createArtifact({notebookId: book.id, type: 'teacher_conversation_turn', stage: 'material', title: '教师选用素材',
    content: {phase: 'prep', status: 'ready', stamp, startedAt: new Date().toISOString(), result: {
      draft: {audience: '初中', goal: '核对公告', boundaries: '仅用于模拟', totalHours: 1, minutesPerHour: 45, hoursPerSession: 1},
      work: {course, directoryUse: true, levels: course.levels, goals: [{level: '初中', goal: '核对原文'}], deliverables: {schedule: 1}, supplements}
    }}});
  const selected = supplements.slice(1).map(row => row.id);
  const receipt = await boundary.confirm(db, {...payload, turnId: savedTurn.id, expectedStamp: stamp, supplementIds: selected});
  assert.deepEqual(receipt.confirmed.content.preparationHandoff.plan.supplements.map(row => row.id), selected);
  const prepBeforeError = await read('prep');
  incompletePrep = true;
  const failedPrep = await submit('prep', 'prep-incomplete-json', '仅核对第1节的资料来源', prepBeforeError);
  assert.equal(failedPrep.turns.at(-1).status, 'failed');
  assert.match(failedPrep.turns.at(-1).error, /未返回可读取的完整草稿/);
  assert.equal(failedPrep.confirmed.id, prepBeforeError.confirmed.id);
  incompletePrep = false;
  const retriedPrep = await submit('prep', 'prep-incomplete-json', '仅核对第1节的资料来源', failedPrep);
  assert.equal(retriedPrep.turns.at(-1).status, 'ready');
  console.log('PASS teacher conversation: confirmed prerequisites, source-backed prep, whole-course teaching plan, multi-turn retry, replay, revision conflict, tenant isolation and downstream read.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
