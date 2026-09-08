#!/usr/bin/env node
'use strict';
/**
 * verify-jobs-v1.js — 任务台（批 2 · 2026-09-07）行为门禁：外审四点逐条验
 *
 *   ① 登记即回单号（enqueue 不跑活）；同键幂等（老师点两次 = 一张单）
 *   ② Worker 领单逐步做：进度事件落表、断点落表、结果落表
 *   ③ 按单号/租户查看：别的租户看不到；列表按课过滤
 *   ④ Worker 崩了可恢复且不重复：租约过期 → 下一任接手、attempt+1、checkpoint 带回、handler 据断点只补不重做；
 *      失败重试到上限判 failed；取消：排队的立刻取消、在跑的心跳看到后丢弃结果
 *
 * 零外部依赖：pglite 内存库 + 内存里注册的测试 handler（不碰真 handler、不调 AI）。
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
const { runWorkerLoop } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, { timeout = 8000, step = 40 } = {}) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > timeout) return null; await sleep(step); } }

// 假 ctx：runAs 记录租户；setScope 记录归因
const seen = { tenants: [], scopes: [] };
const ctx = { runAs(c, fn) { seen.tenants.push(c.userId); return fn(); }, setScope(sc) { seen.scopes.push(sc); } };
// 测试 handler
const writes = [];   // "落库"记录：用来数产物有没有重复
const handlers = new Map();
handlers.set('test:echo', async (event, payload) => ({ success: true, data: { got: payload, attempt: event.__job.attempt } }));
handlers.set('test:steps', async (event, payload) => {
  for (let i = 1; i <= 3; i++) { event.sender.send('test:progress', { i, of: 3 }); await event.__job.setProgress({ step: i, total: 3, text: '第 ' + i + ' 步' }); await sleep(30); }
  return { success: true, data: { done: 3 } };
});
handlers.set('test:flaky', async (event, payload) => { if (event.__job.attempt <= (payload.failTimes || 0)) throw new Error('第 ' + event.__job.attempt + ' 次故意失败'); return { success: true, data: { attempt: event.__job.attempt } }; });
handlers.set('test:badreq', async () => { const e = new Error('参数不对'); e.code = 'BAD_REQUEST'; throw e; });
let holdResolve = null; const hold = () => new Promise((r) => { holdResolve = r; });
// 模拟"落库后崩溃"：第一任把产物写了、记了断点，然后卡住（模拟被 kill）；第二任看到断点只更新不新建
handlers.set('test:resume', async (event, payload) => {
  const cp = event.__job.checkpoint || {};
  if (cp.savedId) { writes.push({ id: cp.savedId, op: 'update', attempt: event.__job.attempt }); return { success: true, data: { id: cp.savedId, resumed: true } }; }
  const id = 900 + writes.length; writes.push({ id, op: 'create', attempt: event.__job.attempt });
  await event.__job.setCheckpoint({ savedId: id });
  if (payload.crashAfterSave) { await hold(); }   // 第一任在这里"死掉"（租约过期）
  return { success: true, data: { id, resumed: false } };
});
handlers.set('test:slow', async (event) => { await sleep(600); return { success: true, data: { cancelled: event.__job.isCancelled() } }; });

(async () => {
  console.log('\n═══ verify-jobs-v1 · 任务台四点 ═══\n');
  await client.ensureSchema();

  // ① 登记即回单号 + 幂等
  const t0 = Date.now();
  const e1 = await store.enqueue({ tenant: 'T1', channel: 'test:echo', payload: { notebookId: 7, lessonMeta: { lessonNumber: 2 } }, idempotencyKey: store.idempotencyKeyFor('test:echo', { notebookId: 7, lessonMeta: { lessonNumber: 2 } }), scope: store.scopeFor({ notebookId: 7, lessonMeta: { lessonNumber: 2 } }) });
  ok(e1.job.id > 0 && e1.job.status === 'queued' && !e1.reused && Date.now() - t0 < 1500, `① 登记即回单号 #${e1.job.id}（status=queued，${Date.now() - t0}ms，不跑活）`);
  const e2 = await store.enqueue({ tenant: 'T1', channel: 'test:echo', payload: { notebookId: 7, lessonMeta: { lessonNumber: 2 } }, idempotencyKey: e1.job.idempotencyKey });
  ok(e2.reused && e2.job.id === e1.job.id, '① 同键再登记 → 回同一张单（reused）');
  const e3 = await store.enqueue({ tenant: 'T2', channel: 'test:echo', payload: { notebookId: 7 }, idempotencyKey: e1.job.idempotencyKey });
  ok(!e3.reused && e3.job.id !== e1.job.id, '① 幂等键按租户隔离：别的租户同键是另一张单');
  ok(e1.job.scope && e1.job.scope.notebookId === 7 && e1.job.scope.lessonNumber === 2, '① scope 从 payload 抽出（notebookId / lessonMeta.lessonNumber）');

  // ③ 按租户查看
  ok((await store.get(e1.job.id, 'T2')) === null && (await store.get(e1.job.id, 'T1')).id === e1.job.id, '③ get 按租户隔离：T2 看不到 T1 的单');
  await store.enqueue({ tenant: 'T1', channel: 'test:echo', payload: { notebookId: 8 }, scope: { notebookId: 8 } });
  ok((await store.list({ tenant: 'T1', notebookId: 7 })).length === 1 && (await store.list({ tenant: 'T1' })).length === 2, '③ list 按课过滤 / 全部');

  // ② Worker 领单干活
  const w1 = runWorkerLoop({ handlers, ctx }, { name: 'w1', pollMs: 40, leaseSec: 2, heartbeatMs: 300, concurrency: 2, log: () => {} });
  const done1 = await until(async () => { const j = await store.get(e1.job.id); return j.status === 'done' ? j : null; });
  ok(done1 && done1.result && done1.result.success && done1.result.data.got.notebookId === 7 && done1.attempt === 1 && done1.worker === 'w1', '② Worker 领单 → 调 handler → 结果落表（attempt=1，worker=w1）');
  ok(seen.tenants.includes('T1') && seen.scopes.some((s) => s.channel === 'test:echo' && s.notebookId === 7 && s.jobId === e1.job.id), '② handler 在租户上下文里跑，归因 scope 带 jobId');
  const st = await store.enqueue({ tenant: 'T1', channel: 'test:steps', payload: {} });
  const doneSt = await until(async () => { const j = await store.get(st.job.id); return j.status === 'done' ? j : null; });
  const evs = await store.pollEvents(0, 100);
  const mine = evs.filter((e) => e.jobId === st.job.id);
  ok(doneSt && doneSt.progress && doneSt.progress.step === 3 && mine.length === 3 && mine.map((e) => e.payload.i).join(',') === '1,2,3', '② 进度事件落表按序（3 条）+ progress 落表（3/3）');
  ok(mine.every((e) => e.tenant === 'T1' && e.channel === 'test:progress'), '② 事件带租户与原通道名（API 进程按此转推 SSE）');
  const alive = await store.workersAlive(60);
  ok(alive.some((w) => w.name === 'w1'), '② Worker 心跳落表（workersAlive 里有 w1）');

  // ④a 失败重试到上限
  const fl = await store.enqueue({ tenant: 'T1', channel: 'test:flaky', payload: { failTimes: 1 }, maxAttempts: 3 });
  const jf = await until(async () => { const j = await store.get(fl.job.id); return j.status === 'done' ? j : null; }, { timeout: 4000 });
  ok(!jf, '④ 失败后退避 30 秒再试（4 秒内不会完成）——排队里带着上次错误');
  const jfq = await store.get(fl.job.id);
  ok(jfq.status === 'queued' && /故意失败/.test(jfq.error) && jfq.attempt === 1, `④ 状态回 queued、error 记着「${(jfq.error || '').slice(0, 12)}」、attempt=1`);
  await client.query('UPDATE jobs SET not_before = now() WHERE id = $1', [fl.job.id]);   // 把退避拨快
  const jf2 = await until(async () => { const j = await store.get(fl.job.id); return j.status === 'done' ? j : null; });
  ok(jf2 && jf2.attempt === 2 && jf2.result.data.attempt === 2, '④ 第 2 次成功：attempt=2，结果落表');
  const fx = await store.enqueue({ tenant: 'T1', channel: 'test:flaky', payload: { failTimes: 9 }, maxAttempts: 2 });
  for (let i = 0; i < 3; i++) { await until(async () => { const j = await store.get(fx.job.id); return j.status === 'queued' && j.attempt > 0 ? j : (j.status === 'failed' ? j : null); }); await client.query('UPDATE jobs SET not_before = now() WHERE id = $1', [fx.job.id]); }
  const jfx = await until(async () => { const j = await store.get(fx.job.id); return j.status === 'failed' ? j : null; });
  ok(jfx && jfx.attempt === 2 && /故意失败/.test(jfx.error), `④ 重试到上限（2 次）判 failed，不无限重试（attempt=${jfx && jfx.attempt}）`);
  const br = await store.enqueue({ tenant: 'T1', channel: 'test:badreq', payload: {}, maxAttempts: 3 });
  const jbr = await until(async () => { const j = await store.get(br.job.id); return j.status === 'failed' ? j : null; });
  ok(jbr && jbr.attempt === 1 && /参数不对/.test(jbr.error), '④ BAD_REQUEST 类错误不重试，直接 failed');
  const unk = await store.enqueue({ tenant: 'T1', channel: 'test:nobody', payload: {} });
  const junk = await until(async () => { const j = await store.get(unk.job.id); return j.status === 'failed' ? j : null; });
  ok(junk && /没有注册通道/.test(junk.error), '④ 未注册通道 → failed 并说明');

  // ④b 取消
  w1.stop(); await sleep(100);
  const cq = await store.enqueue({ tenant: 'T1', channel: 'test:echo', payload: { x: 1 } });
  const cqr = await store.cancel(cq.job.id, 'T1');
  ok(cqr.status === 'cancelled' && cqr.finishedAt, '④ 排队中的单取消 → 立刻 cancelled');
  ok((await store.cancel(cq.job.id, 'T2')) === null, '④ 别的租户取消不了');
  const w2 = runWorkerLoop({ handlers, ctx }, { name: 'w2', pollMs: 40, leaseSec: 2, heartbeatMs: 100, concurrency: 2, log: () => {} });
  const sl = await store.enqueue({ tenant: 'T1', channel: 'test:slow', payload: {} });
  await until(async () => { const j = await store.get(sl.job.id); return j.status === 'running' ? j : null; });
  const slc = await store.cancel(sl.job.id, 'T1');
  ok(slc.status === 'running' && slc.cancelRequested, '④ 在跑的单：只打取消标记（handler 不能中途掐）');
  const slj = await until(async () => { const j = await store.get(sl.job.id); return store.TERMINAL.has(j.status) ? j : null; });
  ok(slj && slj.status === 'cancelled' && slj.result === null, '④ 心跳看到取消 → 完成时丢弃结果、状态 cancelled');

  // ④c 崩溃恢复 + 不重复写（核心判据）
  const rs = await store.enqueue({ tenant: 'T1', channel: 'test:resume', payload: { crashAfterSave: true }, maxAttempts: 3 });
  const running = await until(async () => { const j = await store.get(rs.job.id); return j.status === 'running' && j.checkpoint && j.checkpoint.savedId ? j : null; });
  ok(running && running.attempt === 1 && writes.length === 1 && writes[0].op === 'create', '④ 第一任落库 + 记断点 savedId 后"死掉"（租约 2 秒）');
  w2.stop({ kill: true });   // 模拟 Worker 进程被 kill：不再心跳、不再续租；handler 悬在 hold() 里
  await sleep(2600);
  const w3 = runWorkerLoop({ handlers, ctx }, { name: 'w3', pollMs: 40, leaseSec: 2, heartbeatMs: 100, log: () => {} });
  const resumed = await until(async () => { const j = await store.get(rs.job.id); return j.status === 'done' ? j : null; });
  ok(resumed && resumed.worker === 'w3' && resumed.attempt === 2 && /接手续跑/.test(resumed.error || ''), `④ 租约过期 → w3 接手，attempt=2，error 注明接手（${resumed && resumed.worker}）`);
  ok(resumed && resumed.result.data.resumed === true && resumed.result.data.id === writes[0].id, '④ 第二任拿到断点 savedId，只做「更新」');
  ok(writes.length === 2 && writes.filter((w) => w.op === 'create').length === 1, `④ 产物只有一份：create 1 次、update 1 次（writes=${writes.length}）`);
  if (holdResolve) holdResolve();   // 放开第一任：它的结果必须被丢弃
  await sleep(300);
  const after = await store.get(rs.job.id);
  ok(after.status === 'done' && after.worker === 'w3' && after.attempt === 2, '④ 第一任迟到的返回被丢弃（租约已归 w3），状态不被改写');
  w3.stop();

  // 2026-09-08 租户公平：T1 先投 3 张慢单、T2 再投 1 张 → 2 个槽先各给一个租户，不让 T1 独占
  let holdAll = null; const holdP = new Promise((r) => { holdAll = r; });
  handlers.set('test:holdall', async () => { await holdP; return { success: true }; });
  for (let i = 0; i < 3; i++) await store.enqueue({ tenant: 'T1', channel: 'test:holdall', payload: { i } });
  const fB = (await store.enqueue({ tenant: 'T2', channel: 'test:holdall', payload: { i: 9 } })).job.id;
  const w4 = runWorkerLoop({ handlers, ctx }, { name: 'w4', pollMs: 40, leaseSec: 5, heartbeatMs: 300, concurrency: 2, log: () => {} });
  const two = await until(async () => { const l = (await store.list({ tenant: 'T1', status: 'running' })).concat(await store.list({ tenant: 'T2', status: 'running' })); return l.length === 2 ? l : null; });
  ok(two && two.some((j) => j.tenant === 'T1') && two.some((j) => j.tenant === 'T2'), '租户公平：T1 投 3 张在前，2 个槽仍是 T1、T2 各一张（在跑越少的租户先领）');
  holdAll();
  await until(async () => (await store.list({ tenant: 'T1' })).filter((j) => j.status === 'done').length === 3 && (await store.get(fB)).status === 'done');
  w4.stop();

  // 统计
  const stt = await store.stats();
  ok(stt.done >= 4 && stt.failed >= 3 && stt.cancelled >= 2 && stt.live === 0, `stats：done=${stt.done} failed=${stt.failed} cancelled=${stt.cancelled} live=${stt.live}`);
  const lastSeq = await store.latestEventSeq();
  ok(lastSeq >= 3, 'latestEventSeq 可作转推游标');

  await client.closeAll();
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
