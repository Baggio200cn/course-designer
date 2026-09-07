'use strict';
/**
 * worker.js — 领单干活的循环（批 2 · 2026-09-07）
 *
 * 一个 Worker 进程里跑这个循环：从 jobs 表领单 → 在该租户上下文里调**同一个** IPC handler（_invoke 注册表，
 * 不复制逻辑）→ handler 发的进度事件写 job_events（API 进程转推 SSE）→ 结果/错误写回 jobs。
 * 每 30 秒续一次租约；租约 90 秒。进程被 kill：租约过期后别的 Worker 领走续跑，attempt+1，checkpoint 原样带回。
 *
 * 也能在 API 进程内跑（pglite 单进程模式 / 本地门禁）：runWorkerLoop({ inprocess: true })。
 */
const os = require('os');
const { AsyncLocalStorage } = require('async_hooks');
const store = require('./job-store');
const jobAls = new AsyncLocalStorage();
/** 当前正在本进程里跑的单（handler 及其调用链内可读；不在单里 → null） */
function currentJob() { return jobAls.getStore() || null; }

function makeEvent(job, hooks) {
  return {
    __internal: true,
    __job: {
      id: job.id,
      attempt: job.attempt,
      checkpoint: job.checkpoint || {},
      setCheckpoint: (patch) => store.setCheckpoint(job.id, patch).then((cp) => { job.checkpoint = cp || job.checkpoint; return cp; }),
      setProgress: (progress) => store.setProgress(job.id, progress),
      isCancelled: () => hooks.cancelled(),
    },
    sender: {
      send(channel, payload) {
        // 原来是 webContents.send → SSE；现在落表，由 API 进程转推。失败不阻断 handler。
        store.appendEvent(job.id, job.tenant, channel, payload).catch((e) => console.warn('[worker] 事件落表失败：' + e.message));
      },
    },
  };
}

/**
 * 跑一张单到底。deps：{ handlers: Map(channel→fn), ctx }
 */
async function runOne(job, workerName, deps, { leaseSec = 90, heartbeatMs = 30000, life = null } = {}) {
  const { handlers, ctx } = deps;
  const fn = handlers.get(job.channel);
  if (typeof fn !== 'function') {
    await store.fail(job.id, `Worker 里没有注册通道 ${job.channel}`, { retryable: false, workerName });
    return;
  }
  let cancelled = false; let lost = false;
  const hb = setInterval(async () => {
    if (life && life.killed) { lost = true; return; }   // 进程"已死"（门禁里模拟 kill）：不再续租，让别人接手
    try {
      const r = await store.heartbeat(job.id, workerName, leaseSec);
      if (r.lost) { lost = true; }
      if (r.cancelRequested) cancelled = true;
    } catch (_) { /* 下一次再试 */ }
  }, heartbeatMs);
  const event = makeEvent(job, { cancelled: () => cancelled });
  const userCtx = job.tenant === '_system' ? { userId: null } : { userId: job.tenant };
  try {
    const result = await jobAls.run({ id: job.id, tenant: job.tenant, channel: job.channel }, () => ctx.runAs(userCtx, () => {
      const sc = job.scope || {};
      if (typeof ctx.setScope === 'function') ctx.setScope({ channel: job.channel, notebookId: sc.notebookId || null, lessonNumber: sc.lessonNumber == null ? null : sc.lessonNumber, jobId: job.id });
      return fn(event, job.payload);
    }));
    clearInterval(hb);
    if (lost || (life && life.killed)) { console.warn(`[worker] #${job.id} 租约已不在本 Worker 手上，本次结果丢弃`); return; }
    if (cancelled) { await store.markCancelled(job.id, workerName); return; }
    await store.complete(job.id, result === undefined ? null : result, workerName);
  } catch (e) {
    clearInterval(hb);
    if (lost || (life && life.killed)) return;
    const retryable = !(e && (e.code === 'BAD_REQUEST' || e.retryable === false));
    await store.fail(job.id, e, { retryable, workerName });
    console.warn(`[worker] #${job.id} ${job.channel} 失败（第 ${job.attempt} 次）：${String(e && e.message || e).slice(0, 200)}`);
  }
}

/**
 * 主循环。返回 { stop() }。
 * opts.channels：只领这些通道（null=全部）；opts.concurrency：同时跑几张（默认 1，AI 上游本就串行慢）。
 */
function runWorkerLoop(deps, opts = {}) {
  const name = opts.name || `${os.hostname()}:${process.pid}${opts.inprocess ? ':inprocess' : ''}`;
  const pollMs = opts.pollMs || 1000;
  const leaseSec = opts.leaseSec || 90;
  const heartbeatMs = opts.heartbeatMs || Math.max(1000, Math.floor(leaseSec * 1000 / 3));
  const concurrency = Math.max(1, opts.concurrency || 1);
  let running = 0; let stopped = false; let timer = null; let hbTimer = null;
  const life = { killed: false };   // stop({ kill: true }) = 模拟进程死亡：正在跑的单停止续租
  const log = opts.log || ((m) => console.log('[worker] ' + m));

  async function tick() {
    if (stopped) return;
    try {
      while (running < concurrency) {
        const got = await store.claim(name, { leaseSec, channels: opts.channels || null });
        if (!got) break;
        if (got.exhausted) { log(`#${got.job.id} ${got.job.channel} 超过重试上限，判 failed`); continue; }
        running += 1;
        log(`领单 #${got.job.id} ${got.job.channel} 租户 ${got.job.tenant}${got.resumed ? '（接手续跑，第 ' + got.job.attempt + ' 次）' : ''}`);
        runOne(got.job, name, deps, { leaseSec, heartbeatMs, life })
          .catch((e) => console.error('[worker] runOne 异常：' + (e && e.stack || e)))
          .finally(() => { running -= 1; if (!stopped) setTimeout(tick, 10); });
      }
    } catch (e) {
      console.error('[worker] 领单异常：' + (e && e.message || e));
    }
    if (!stopped) timer = setTimeout(tick, pollMs);
  }
  hbTimer = setInterval(() => { store.workerHeartbeat(name, { running, concurrency, pid: process.pid, inprocess: Boolean(opts.inprocess) }).catch(() => {}); }, Math.min(15000, Math.max(1000, opts.workerHeartbeatMs || 15000)));
  store.workerHeartbeat(name, { running: 0, concurrency, pid: process.pid, inprocess: Boolean(opts.inprocess) }).catch((e) => console.warn('[worker] 心跳落表失败：' + e.message));
  timer = setTimeout(tick, 50);
  return {
    name,
    stop(opts = {}) { stopped = true; if (opts.kill) life.killed = true; if (timer) clearTimeout(timer); if (hbTimer) clearInterval(hbTimer); },
    get running() { return running; },
  };
}

module.exports = { runWorkerLoop, runOne, makeEvent, currentJob };
