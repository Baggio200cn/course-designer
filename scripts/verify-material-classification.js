'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Pg = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const writes = require('../src/main/services/course-material-write.service');
const classification = require('../src/main/services/material-classification.service');
const provider = require('../src/main/api/provider-config');

async function main() {
  const db = Pg.fromTenant('material-classification');
  const nb = await db.createNotebook({ name: '合成课程', courseMaterials: [
    { id: 'm1', fileName: '教材.md', text: '第1节操作原理', tags: ['content'] },
    { id: 'm2', fileName: '参考.pptx', text: '参考样式', tags: ['style'] }
  ] });
  await db.createArtifact({ notebookId: nb.id, type: 'schedule_table', confirmed: true, content: { schedule: [{ session: 1 }] } });
  const payload = { notebookId: nb.id, materialIds: ['m1'], request: '第一节用来讲原理', expectedFingerprint: writes.fingerprint(nb.courseMaterials) };
  const context = classification.prepare(nb, payload, await db.getArtifactsByNotebook(nb.id));
  const good = { suggestions: [{ materialId: 'm1', purposes: ['content'], lessonScope: [1], reason: '所选摘录包含原理说明，请老师核对。' }] };
  assert.deepEqual(classification.validate(good, context).suggestions, good.suggestions);
  assert.deepEqual(classification.validate('```json\n' + JSON.stringify(good) + '\n```', context).suggestions, good.suggestions);
  for (const invalid of [
    { ...good, text: '不得注入新正文' },
    { suggestions: [{ ...good.suggestions[0], materialId: 'm2' }] },
    { suggestions: [{ ...good.suggestions[0], materialId: '教材.md' }] },
    { suggestions: [{ ...good.suggestions[0], purposes: ['invented'] }] },
    { suggestions: [{ ...good.suggestions[0], lessonScope: [2] }] },
    { suggestions: [{ ...good.suggestions[0], text: '替换原文' }] },
    { suggestions: [] }
  ]) assert.throws(() => classification.validate(invalid, context), { code: 'INVALID_CLASSIFICATION' });
  assert.throws(() => classification.prepare(nb, { ...payload, expectedFingerprint: 'old' }), { code: 'MATERIALS_CHANGED' });

  let calls = 0;
  let alterDuringCall = false;
  const oldResolve = provider.resolveProviderConfig;
  const oldCreate = provider.createAiClientByConfig;
  provider.resolveProviderConfig = async () => ({});
  provider.createAiClientByConfig = () => ({ chatJson: async request => {
    calls++;
    const supplied = JSON.parse(request.userPrompt);
    assert.equal(supplied.materials.length, 1);
    assert.equal(supplied.materials[0].materialId, 'm1');
    assert.equal(supplied.requiredOutput.suggestions[0].materialId, 'm1');
    assert(!supplied.requiredOutput.suggestions.some(item => item.materialId === '教材.md'));
    assert(!request.userPrompt.includes('参考样式'), '未选素材不得传入模型');
    if (alterDuringCall) await writes.append(db, nb.id, { id: 'm3', fileName: '新.md', text: '并发素材' });
    return JSON.stringify(good);
  } });
  try {
    delete require.cache[require.resolve('../src/main/ipc/v2/material.handlers')];
    const handlers = {};
    require('../src/main/ipc/v2/material.handlers').register({ handle: (key, action) => { handlers[key] = action; } }, () => ({ db }));
    const handler = handlers['v2:draftMaterialClassification'];
    const before = await db.getNotebookById(nb.id);
    const draft = await handler({}, payload);
    assert(draft.success, draft.error);
    assert.deepEqual(await db.getNotebookById(nb.id), before, '起草不能保存或确认素材');
    assert.equal(calls, 1);
    assert.equal((await handler({}, { ...payload, expectedFingerprint: 'stale' })).code, 'MATERIALS_CHANGED');
    assert.equal(calls, 1, '预审失败不得调用模型');
    alterDuringCall = true;
    assert.equal((await handler({}, payload)).code, 'MATERIALS_CHANGED');
    assert.equal(calls, 2);
    const foreign = await Pg.fromTenant('classification-other').createNotebook({ name: '他人课程' });
    assert.equal((await handler({}, { ...payload, notebookId: foreign.id })).code, 'NOT_FOUND');
    assert.equal(calls, 2, '越权课程不得调用模型');
  } finally {
    provider.resolveProviderConfig = oldResolve;
    provider.createAiClientByConfig = oldCreate;
  }
  console.log('PASS material classification: strict selected IDs/tags/scope, bounded excerpt prompt, draft no-write, preflight no-call, concurrent source guard, tenant isolation; provider mocked.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
