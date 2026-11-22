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
  providers.resolveProviderConfig = async ({ purpose }) => {
    assert(['course_context','schedule'].includes(purpose));
    return { provider: 'moma', endpointId: 'kimi-k3', apiKey: 'synthetic' };
  };
  providers.createAiClientByConfig = () => ({ chatJson: async ({ userPrompt }) => {
    calls++;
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
  const submit = async (phase, key, message, previous) => {
    const result = await send('sendTeacherConversation', { ...basis(phase), key, message, expectedRevision: previous.revision, expectedStamp: previous.stamp });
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
  await require('../src/main/services/course-material-write.service').append(db, notebook.id, {
    id: 'new', fileName: '补充资料.md', tags: ['content'], text: '课后需填一份独立核对单。',
  });
  assert.equal((await confirm('blueprint', fresh)).code, 'CONVERSATION_CHANGED');
  const boundary = require('../src/main/services/teacher-conversation.service');
  await assert.rejects(boundary.read(other, basis('prep')), { code: 'NOT_FOUND' });
  const longSource = await db.createNotebook({ name: '长对话夹具', courseMaterials: [
    ...Array.from({ length: 32 }, (_, i) => ({ id: 'extra-' + i, fileName: '辅助资料' + i + '.md',
      tags: ['content'], text: '这里保存课堂资料和两张参考图。' })),
    { id: 'late', fileName: '深处的原文.md', tags: ['content'],
      text: '背景介绍。'.repeat(1600) + '\n\n' + '戊辰潮汛口令是本轮资料检索标记。' },
  ] });
  const longPayload = { notebookId: longSource.id, phase: 'prep' };
  let longState = await boundary.read(db, longPayload);
  const testClient = { async chatJson({ userPrompt }) {
    const request = JSON.parse(userPrompt);
    if (request.teacher.includes('最后核对')) {
      assert(request.relatedEarlierRequests.some(turn => turn.includes('戊辰潮汛口令')));
      const hit = request.evidence.find(item => item.id === 'late')?.passages.find(item => /戊辰潮汛口令/.test(item.excerpt));
      assert(hit);
      return { reply: '已找到教材末尾的检索标记。', points: [{ title: '末尾依据', sourceNumber: hit.sourceNumber }] };
    }
    return { reply: '已记下。' };
  } };
  for (const [index, message] of ['记住戊辰潮汛口令', '分组活动', '讨论顺序', '准备白板',
    '课堂导入', '交作业', '最后核对戊辰潮汛口令'].entries()) {
    longState = await boundary.turn(db, { ...longPayload, key: 'long-turn-' + index, message,
      expectedRevision: longState.revision, expectedStamp: longState.stamp }, {}, {
      resolveProviderConfig: async () => ({ provider: 'moma', apiKey: 'synthetic' }), createAiClientByConfig: () => testClient,
    });
  }
  assert.equal(longState.turns.at(-1).result.points[0].materialId, 'late');
  console.log('PASS teacher conversation: confirmed prerequisites, source-backed prep, whole-course teaching plan, multi-turn retry, replay, revision conflict, tenant isolation and downstream read.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
