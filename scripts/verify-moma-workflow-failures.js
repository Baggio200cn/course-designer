'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { scheduleBatch } = require('../src/main/ipc/v2/batch-run.handlers');
const { withConcurrency } = require('../src/main/script/ppt-pipeline-v2');
const { stopsBatch } = require('../src/shared/ai-failure-policy');
const js = fs.readFileSync(require.resolve('../src/renderer/src/v2/batch-runner.js'), 'utf8').replace(/export \{[^}]+\};?/, 'globalThis.runBatch = runBatch;');
const sandbox = { setTimeout, clearTimeout }; vm.runInNewContext(js, sandbox);
(async () => {
  const items = [1, 2, 3, 4].map(lessonNumber => ({ lessonNumber }));
  for (const marker of ['MOMA_UPSTREAM', 'MOMA_RESPONSE', 'MOMA_TRUNCATED']) {
    const error = `AI 调用失败：[${marker}] 模型测试失败`;
    assert(stopsBatch(error)); assert(stopsBatch(new Error(error)));
    let calls = [];
    const s = await scheduleBatch(items, { concurrency: 1, hooks: { onEvent() {}, sleepMs: async () => { throw Error('Must not retry'); }, runItem: async it => { calls.push(it.lessonNumber); return it.lessonNumber === 1 ? { ok: true } : { ok: false, error }; } } });
    assert.deepEqual(calls, [1, 2]); assert.deepEqual(s.done, [1]); assert.deepEqual(s.pending, [3, 4]); assert.equal(s.failed.length, 1); assert.equal(s.pausedReason, error);
    calls = [];
    const f = await sandbox.runBatch(items, async it => { calls.push(it.lessonNumber); if (it.lessonNumber === 2) throw Error(error); return { ok: true }; });
    assert.deepEqual(calls, [1, 2]); assert.equal(f.pausedReason, error); assert.equal(f.pending.length, 2);
    let pageCalls = 0;
    await assert.rejects(withConcurrency(items, 1, async () => { pageCalls++; throw Error(error); }), new RegExp(marker));
    assert.equal(pageCalls, 1, 'PPT must not fill failed provider responses with empty fallback pages');
  }
  let calls = [];
  const parallel = await scheduleBatch(items, { concurrency: 2, hooks: { onEvent() {}, runItem: async it => {
    calls.push(it.lessonNumber);
    if (it.lessonNumber === 1) return { ok: false, error: '[MOMA_UPSTREAM] 504' };
    await new Promise(r => setTimeout(r, 10)); return { ok: true };
  } } });
  assert.deepEqual(calls, [1, 2]); assert.deepEqual(parallel.done, [2]); assert.deepEqual(parallel.pending, [3, 4]);
  const repairFailure = { ok: true, error: '[MOMA_UPSTREAM] optional repair failed' };
  let live;
  const repaired = await scheduleBatch(items, { concurrency: 1, hooks: { onState(s) { live = s; }, onEvent() {}, runItem: async () => {
    assert.deepEqual(live.active, [1], 'Live progress must see the scheduler state before completion');
    return { ...repairFailure };
  } } });
  assert.deepEqual(repaired.done, [1]); assert.equal(repaired.failed.length, 0); assert.deepEqual(repaired.pending, [2, 3, 4]); assert(repaired.pausedReason);
  const browserRepair = await sandbox.runBatch(items, async () => ({ ...repairFailure }));
  assert.equal(browserRepair.done.length, 1); assert.equal(browserRepair.failed.length, 0); assert.equal(browserRepair.pending.length, 3); assert(browserRepair.pausedReason);
  assert(!stopsBatch('内容未覆盖重点')); assert(!stopsBatch('火山接口暂时繁忙'));
  console.log('MoMA failed-provider stop: server, browser, concurrent in-flight completion and PPT page queue passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
