'use strict';
// Isolated storage and actual IPC handlers. Synthetic decision rows exercise
// publication guards only. This is not a calibrated evaluation of a real rule.
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const pg = require('../src/main/database/pg/client');
const schools = require('../src/main/services/school-assets.service');
const feedback = require('../src/main/services/teacher-feedback-store.service');
const release = require('../src/main/services/rule-release.service');
const access = require('../src/main/services/norm-pack-access.service');
const ipc = require('../src/main/ipc/v2/school-assets.handlers');

async function main() {
  const db = tenant => ({ kind: 'pg', tenant, getNotebookById: async id => id === 12 ? { id } : null });
  let active = db('teacher-a');
  const handlers = new Map();
  ipc.register({ handle: (name, handler) => handlers.set(name, handler) }, () => ({ db: active }));
  const call = (channel, payload) => handlers.get(`v2:${channel}`)(null, payload);
  for (const [id, name] of [['school-a', '测试学校'], ['school-b', '他校']]) {
    await schools.provisionOrganization('operator', { id, name });
  }
  for (const [tenant, role, organizationId] of [
    ['teacher-a', 'teacher', 'school-a'], ['admin-a', 'admin', 'school-a'], ['admin-b', 'admin', 'school-b'],
  ]) await schools.provisionMember('operator', { organizationId, tenant, role, active: true, expectedRevision: 0 });
  const { id } = await feedback.record('sample_edit', {
    notebookId: 12, lessonNumber: 2, stage: 'lecture', artifactId: 4, text: '需要引用证据',
    meta: { action: 'approveSample', hasReason: true,
      before: { artifactId: 4, hash: 'a'.repeat(40) }, after: { artifactId: 4, hash: 'b'.repeat(40) } },
  }, { tenant: active.tenant, jsonl: false });
  const payload = { organizationId: 'school-a', notebookId: 12 };
  const submitted = await call('schoolRuleCandidateSubmit', { ...payload, feedbackId: id, ruleText: '列出引用证据' });
  assert.equal(submitted.success, true);
  const candidateId = submitted.data.id;
  const input = { candidateId, baseId: 'generic-flexible', baseVersion: 1 };
  const frozenCases = [
    { id: 'a', lineage: 'x', split: 'development', expected: 'pass' },
    { id: 'b', lineage: 'y', split: 'regression', expected: 'block' },
  ];
  const { planHash, planKey, trialPack } = await release.freezePlan(input, frozenCases);
  const hash = 'a'.repeat(64);
  const row = (id, decision) => ({ id, decision, status: 'completed', inputHash: hash, outputHash: hash });
  const run = { ...input, planHash, planKey, frozenCases,
    cases: frozenCases.map(item => ({ ...item, inputHash: hash })),
    runnerHash: hash, judgeHash: hash, baseline: [row('a', 'pass'), row('b', 'pass')] };
  const publish = receiptHash => call('schoolRulePublish', { ...payload, candidateId, receiptHash });
  active = db('admin-a');
  assert.equal((await publish(hash)).success, false);
  await assert.rejects(release.recordEvaluation({ ...run, planKey: hash, trial: [] }), /冻结/);
  const initial = await release.recordEvaluation({ ...run, trial: [row('a', 'pass'), row('b', 'block')] });
  assert.equal(initial.passed, true);
  const failed = await release.recordEvaluation({ ...run, trial: [row('b', 'block')] });
  assert.equal(failed.passed, false);
  assert.equal((await publish(initial.receiptHash)).success, false);
  const retry = await release.recordEvaluation({ ...run, trial: [row('a', 'pass'), { ...row('b', 'block'), outputHash: 'b'.repeat(64) }] });
  active = db('teacher-a');
  assert.equal((await publish(retry.receiptHash)).success, false);
  active = db('admin-b');
  assert.equal((await call('schoolRulePublish', { organizationId: 'school-b', candidateId, receiptHash: retry.receiptHash })).success, false);
  active = db('admin-a');
  const listed = await call('schoolRuleReviewList', payload);
  assert.equal(listed.success, true, listed.error);
  assert.equal(listed.data[0].canPublish, true);
  const saved = await publish(retry.receiptHash);
  assert.deepEqual(saved, { success: true, data: { id: trialPack.id, version: trialPack.version } });
  assert.deepEqual(await publish(retry.receiptHash), saved);
  assert.equal((await access.list(db('teacher-a'))).some(pack => pack.id === trialPack.id), true);
  assert.equal((await access.list(db('admin-b'))).some(pack => pack.id === trialPack.id), false);
  assert.equal((await call('schoolRuleReviewList', payload)).data[0].status, 'published');
  await assert.rejects(release.recordEvaluation({ ...run, trial: [] }), /已发布/);
  assert.equal((await call('schoolRuleWithdraw', { ...payload, candidateId })).success, true);
  assert.equal((await call('schoolRuleReviewList', payload)).data[0].status, 'withdrawn');
  assert.equal((await access.list(db('teacher-a'))).some(pack => pack.id === trialPack.id), false);
  assert.equal((await publish(retry.receiptHash)).success, false);
  console.log('PASS school rule actual IPC: frozen plan, invalid/latest receipt, cross-school isolation, publication and idempotency');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
