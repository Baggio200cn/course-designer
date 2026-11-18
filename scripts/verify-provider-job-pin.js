'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-provider-pin-'));
process.env.YUKE_DATA_ROOT = temporary;
const pg = require('../src/main/database/pg/client');
const Db = require('../src/main/database/db-pg');
const jobs = require('../src/main/jobs/job-store');
const { runOne } = require('../src/main/jobs/worker');
const ctx = require('../src/server/context');
const policy = require('../src/server/moma-policy');
const profiles = require('../src/server/provider-profile');
const { resolveProviderConfig, createAiClientByConfig } = require('../src/main/api/provider-config');
const originalFetch = global.fetch, originalSelection = global.__yukeSelectedProvider;
const calls = [];
const dbs = new Map();
global.fetch = async url => {
  calls.push({ tenant: ctx.currentUserId(), host: new URL(url).hostname });
  return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
};
global.__yukeSelectedProvider = () => policy.readPinnedKey(dbs.get(ctx.currentUserId()), 'ai_provider', ctx.current());
async function settings(db, provider, suffix = '') {
  for (const [key, value] of Object.entries({ ai_provider: provider, moma: 'synthetic-moma-key' + suffix,
    moma_model_text: 'synthetic-moma-model' + suffix, ark: 'synthetic-ark-key' + suffix, ark_endpoint_text: 'ep-synthetic-ark' + suffix })) await db.saveApiKey(key, value);
}
const handlers = new Map([['test:provider-pin', async (event, payload) => {
  if (payload.failFirst && event.__job.attempt === 1) throw Object.assign(new Error('Synthetic failure before submission'), { retryable: false });
  const raw = dbs.get(ctx.currentUserId());
  const db = { getApiKey: key => policy.readPinnedKey(raw, key, ctx.current()) };
  const config = await resolveProviderConfig({ db });
  await createAiClientByConfig(config).chatJson({ systemPrompt: 'JSON', userPrompt: 'Synthetic only', maxTokens: 20 });
  return { success: true };
}]]);
const requeue = id => pg.query("UPDATE jobs SET status='queued',not_before=now(),cancel_requested=false,max_attempts=8 WHERE id=$1", [id]);
async function runClaim(worker, id) {
  const claim = await jobs.claim(worker, { channels: ['test:provider-pin'] });
  assert.equal(claim.job.id, id);
  await runOne(claim.job, worker, { handlers, ctx });
  return jobs.get(id);
}
async function main() {
  const a = Db.fromTenant('provider-job-a'), b = Db.fromTenant('provider-job-b');
  dbs.set(a.tenant, a); dbs.set(b.tenant, b);
  await settings(a, 'moma'); await settings(b, 'ark', '-b');
  const first = await jobs.enqueue({ tenant: a.tenant, channel: 'test:provider-pin', payload: { failFirst: true },
    scope: { notebookId: 3, providerPin: { provider: 'ark', fingerprint: 'forged' } } });
  assert.deepEqual(first.job.scope.providerPin, profiles.fromSettings(await a.momaAccountSettings()), 'caller cannot forge persisted pin');
  const rawJob = JSON.stringify(first.job);
  assert(!rawJob.includes('synthetic-moma-key') && !rawJob.includes('synthetic-ark-key'), 'scope must not persist credentials');
  assert.equal((await runClaim('pin-worker-1', first.job.id)).status, 'failed');
  assert.equal(calls.length, 0);
  await settings(a, 'ark');
  await requeue(first.job.id);
  const changed = await runClaim('pin-worker-2', first.job.id);
  assert.equal(changed.status, 'failed');
  assert.match(changed.error, /模型服务配置已变化/);
  assert.equal(calls.length, 0, 'requeued old MoMA task must stop before an Ark submission');
  await settings(a, 'moma');
  await requeue(first.job.id);
  assert.equal((await runClaim('pin-worker-3', first.job.id)).status, 'done', 'restoring the exact profile permits the original task');
  assert.equal(calls.at(-1).host, 'www.mobileopentokenaccess.com');
  // Exercise the reverse switch and same-provider model/key changes as well.
  for (const [before, after, suffix] of [['ark', 'moma', ''], ['ark', 'ark', '-changed'], ['moma', 'moma', '-changed']]) {
    await settings(a, before);
    const pinned = await jobs.enqueue({ tenant: a.tenant, channel: 'test:provider-pin', payload: { failFirst: true } });
    assert.equal((await runClaim('pin-profile-first', pinned.job.id)).status, 'failed');
    const callCount = calls.length;
    await settings(a, after, suffix);
    await requeue(pinned.job.id);
    const refused = await runClaim('pin-profile-second', pinned.job.id);
    assert.equal(refused.status, 'failed');
    assert.match(refused.error, /模型服务配置已变化/);
    assert.equal(calls.length, callCount, 'changed provider/model/key profile must stop before submission');
  }
  await settings(a, 'moma');
  const parallelA = await jobs.enqueue({ tenant: a.tenant, channel: 'test:provider-pin', payload: {} });
  const parallelB = await jobs.enqueue({ tenant: b.tenant, channel: 'test:provider-pin', payload: {} });
  await assert.rejects(policy.saveArkSetting(b, { userId: b.tenant }, 'ark_endpoint_text', 'ep-disallowed-during-job'), /排队或运行任务/);
  assert.equal(await b.getApiKey('ark_endpoint_text'), 'ep-synthetic-ark-b');
  const claims = [await jobs.claim('parallel-a', { channels: ['test:provider-pin'] }), await jobs.claim('parallel-b', { channels: ['test:provider-pin'] })];
  assert.deepEqual(new Set(claims.map(item => item.job.id)), new Set([parallelA.job.id, parallelB.job.id]));
  await Promise.all(claims.map((item, index) => runOne(item.job, 'parallel-' + (index ? 'b' : 'a'), { handlers, ctx })));
  assert.equal((await jobs.get(parallelA.job.id)).status, 'done');
  assert.equal((await jobs.get(parallelB.job.id)).status, 'done');
  assert(calls.some(call => call.tenant === b.tenant && call.host === 'ark.cn-beijing.volces.com'));
  assert(!calls.some(call => call.tenant === a.tenant && call.host === 'ark.cn-beijing.volces.com'));
  await policy.saveArkSetting(b, { userId: b.tenant }, 'ark_endpoint_text', 'ep-allowed-after-job');
  assert.equal(await b.getApiKey('ark_endpoint_text'), 'ep-allowed-after-job');
  const legacy = await jobs.enqueue({ tenant: 'provider-job-empty', channel: 'test:echo', payload: {}, scope: { providerPin: { provider: 'moma', fingerprint: 'forged' } } });
  assert(!legacy.job.scope?.providerPin);
  console.log('PASS real PG+Worker persisted pins: client scope cannot override profile; both provider switches and same-provider key/model changes stop requeued tasks before submission; exact-profile retry and concurrent isolated accounts succeed; active jobs block Ark settings changes; no secrets persisted. Mock fetch only.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  global.fetch = originalFetch; global.__yukeSelectedProvider = originalSelection;
  await pg.closeAll();
  assert.equal(path.dirname(path.resolve(temporary)), path.resolve(os.tmpdir()));
  assert(path.basename(temporary).startsWith('yuke-provider-pin-'));
  fs.rmSync(temporary, { recursive: true, force: true });
});
