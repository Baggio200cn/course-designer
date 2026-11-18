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
const TIMED_OUT = Symbol('job-timed-out');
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

// ── 2026-09-19 单张任务最长运行时限（事故：一张卡死的配图单占槽 9 小时，4 槽占满即全平台停摆）──────
//   心跳续租是定时器发的，不看 handler 是否在推进——卡死的单在账本眼里永远"活着"。所以必须有一个
//   与 handler 无关的硬时限：到点 → 判超时、释放槽位、让出租约。handler 的 Promise 无法强杀，只能弃用其结果
//   （同时把取消标记置上，认取消标记的 handler 会自己收手）；泄漏数累计到阈值由外层触发有序重启。
const DEFAULT_MAX_MIN = Math.max(1, Number(process.env.YUKE_JOB_MAX_MIN) || 25);
const CHANNEL_MAX_MIN = {
  'videos:generateT2V': 90,             // MoMA长视频按8秒分段，60秒实测单段耗时约3–4分钟；保留任务回执，避免默认25分钟中断
  'v2:pptLessonBatchStep': 45, 'v2:lectureLessonBatchStep': 45, 'v2:quizLessonBatchStep': 30, 'v2:homeworkLessonBatchStep': 30,
  'v2:generatePptPlan': 40, 'v2:generateReport': 40, 'v2:generateMicroVideo': 40, 'course:runPipeline': 60,
  'v2:buildMaterialIndex': 60,           // 整本教材首次建索引；分批落库，超时重试从断点接着嵌
  'v2:generatePptPageCandidates': 15, 'v2:regeneratePptPage': 15, 'images:generateGeneric': 15, 'images:generateStructured': 15,
  'v2:autoPathRun': 180,
  'v2:batchRun': 240,
  'v2:courseFlowStep': 360,   // 2026-09-29 课程会话段单：一段 = 一个环节整课（超时 → 重领按段断点续跑）
  'v2:imageBatchRun': 360,   // 2026-09-27 配图运行单：全课几十上百张（超时 → 重领按 donePageIds 续跑）   // 2026-09-27 批量运行单：整批在一张单里跑（超时 → 重领按断点续跑）   // 2026-09-27 P0-1：原来拼成 v2:autopathRun，目标直达实际按默认 25 分钟就被判超时失败（门禁 verify-run-events 断言每个键都是已注册通道）
};
function maxRunMsFor(channel, override = null) {
  if (override && Number(override[channel]) > 0) return Number(override[channel]);
  if (override && Number(override['*']) > 0) return Number(override['*']);
  return (CHANNEL_MAX_MIN[channel] || DEFAULT_MAX_MIN) * 60000;
}

/**
 * 跑一张单到底。deps：{ handlers: Map(channel→fn), ctx }
 */
async function runOne(job, workerName, deps, { leaseSec = 90, heartbeatMs = 30000, life = null, maxRunMs = null } = {}) {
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
  const limitMs = maxRunMsFor(job.channel, maxRunMs);
  let deadlineTimer = null; let timedOut = false;
  const deadline = new Promise((resolve) => { deadlineTimer = setTimeout(() => { timedOut = true; resolve(TIMED_OUT); }, limitMs); if (deadlineTimer.unref) deadlineTimer.unref(); });
  try {
    const work = jobAls.run({ id: job.id, tenant: job.tenant, channel: job.channel }, () => ctx.runAs(userCtx, () => {
      const sc = job.scope || {};
      // flowId：课程会话段单（2026-09-29）——段里子步骤记的运行事件据此带上 flow_id（boot.runEvent 读 scope）
      if (typeof ctx.setScope === 'function') ctx.setScope({ channel: job.channel, notebookId: sc.notebookId || null, lessonNumber: sc.lessonNumber == null ? null : sc.lessonNumber, jobId: job.id, ...(sc.flowId ? { flowId: sc.flowId } : {}), ...(sc.providerPin ? { providerPin: sc.providerPin } : {}) });
      return fn(event, job.payload);
    }));
    const result = await Promise.race([work, deadline]);
    clearTimeout(deadlineTimer);
    if (result === TIMED_OUT) {
      clearInterval(hb);
      cancelled = true;                       // 认取消标记的 handler 自己收手
      Promise.resolve(work).catch(() => {});  // 弃用的 Promise 以后再抛错也不算未处理异常
      if (life) life.leaked = (life.leaked || 0) + 1;
      const mins = Math.round(limitMs / 60000);
      console.error(`[worker] ⏱ #${job.id} ${job.channel} 超过最长运行时限 ${mins} 分钟（第 ${job.attempt} 次），判超时并释放槽位；本进程已弃用 ${life ? life.leaked : 1} 张卡死的单`);
      if (!(lost || (life && life.killed))) {
        const e = new Error(`任务超过最长运行时限 ${mins} 分钟，已中止（多半是上游接口长时间无响应）。${job.attempt < 2 ? '系统会自动重试一次。' : '请稍后重试；若反复出现请联系管理员。'}`);
        e.code = 'JOB_TIMEOUT';
        await store.fail(job.id, e, { retryable: job.attempt < 2, backoffSec: 20, workerName });
      }
      return;
    }
    clearInterval(hb);
    if (lost || (life && life.killed)) { console.warn(`[worker] #${job.id} 租约已不在本 Worker 手上，本次结果丢弃`); return; }
    if (cancelled) { await store.markCancelled(job.id, workerName); return; }
    await store.complete(job.id, result === undefined ? null : result, workerName);
  } catch (e) {
    clearInterval(hb); clearTimeout(deadlineTimer);
    if (timedOut) return;                    // 已按超时处理过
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
  const life = { killed: false, leaked: 0 };   // stop({ kill: true }) = 模拟进程死亡：正在跑的单停止续租；leaked = 超时弃用的卡死单数
  const log = opts.log || ((m) => console.log('[worker] ' + m));

  // ── 2026-09-19 有序自愈（事故：Worker 堆涨到 1.2 GB 后 OOM 崩溃，崩之前已僵死 3 小时）──────────
  //   水位过线（堆 / 常驻内存 / 弃用的卡死单数）→ draining：不再领新单，手头的跑完就交给 onDrainExit（外部 Worker
  //   = 以非零码退出让 systemd 拉起；进程内 Worker 不传该回调 = 只告警不退出）。排空等太久也退：在跑的单靠租约机制接手。
  const health = opts.health || defaultHealth;
  const heapRatioMax = Number(opts.heapRatioMax) || Number(process.env.YUKE_WORKER_HEAP_RATIO) || 0.72;
  const rssMaxMb = Number(opts.rssMaxMb) || Number(process.env.YUKE_WORKER_RSS_MAX_MB) || 1800;
  const leakedMax = Number(opts.leakedMax) || 3;
  const drainWaitMs = Number(opts.drainWaitMs) || 10 * 60000;
  let draining = null;   // { reason, since }
  let drainTimer = null; let warnedAt = 0;
  function checkHealth() {
    if (stopped || draining) return;
    let h; try { h = health(); } catch (_) { return; }
    let reason = '';
    if (h.heapLimit > 0 && h.heapUsed / h.heapLimit > heapRatioMax) reason = `堆内存 ${Math.round(h.heapUsed / 1048576)} MB 超过上限的 ${Math.round(heapRatioMax * 100)}%`;
    else if (h.rss / 1048576 > rssMaxMb) reason = `常驻内存 ${Math.round(h.rss / 1048576)} MB 超过 ${rssMaxMb} MB`;
    else if (life.leaked >= leakedMax) reason = `已弃用 ${life.leaked} 张卡死的单（其 Promise 仍占着资源）`;
    if (!reason) return;
    if (typeof opts.onDrainExit !== 'function') {   // 进程内 Worker（与网页同进程）：不能退出，也就不能停领——只告警，10 分钟一次
      if (Date.now() - warnedAt > 600000) { warnedAt = Date.now(); console.error(`[worker] ⚠ ${reason}（进程内 Worker：无法自愈重启，请人工重启服务）`); }
      return;
    }
    draining = { reason, since: Date.now() };
    console.error(`[worker] ♻ 进入排空：${reason}——不再领新单，在跑 ${running} 张，跑完后有序重启`);
    maybeExit();
  }
  function maybeExit() {
    if (!draining || typeof opts.onDrainExit !== 'function' || stopped) return;
    const waited = Date.now() - draining.since;
    if (running === 0 || waited > drainWaitMs) {
      stopped = true; if (timer) clearTimeout(timer); if (hbTimer) clearInterval(hbTimer); if (drainTimer) clearInterval(drainTimer);
      try { opts.onDrainExit({ reason: draining.reason, running, waitedMs: waited }); } catch (e) { console.error('[worker] onDrainExit 异常：' + (e && e.message || e)); }
    }
  }
  drainTimer = setInterval(() => { checkHealth(); maybeExit(); }, Number(opts.healthCheckMs) || 30000);
  if (drainTimer.unref) drainTimer.unref();

  async function tick() {
    if (stopped) return;
    try {
      while (running < concurrency && !draining) {
        const got = await store.claim(name, { leaseSec, channels: opts.channels || null });
        if (!got) break;
        if (got.exhausted) { log(`#${got.job.id} ${got.job.channel} 超过重试上限，判 failed`); continue; }
        running += 1;
        log(`领单 #${got.job.id} ${got.job.channel} 租户 ${got.job.tenant}${got.resumed ? '（接手续跑，第 ' + got.job.attempt + ' 次）' : ''}`);
        runOne(got.job, name, deps, { leaseSec, heartbeatMs, life, maxRunMs: opts.maxRunMs || null })
          .catch((e) => console.error('[worker] runOne 异常：' + (e && e.stack || e)))
          .finally(() => { running -= 1; checkHealth(); maybeExit(); if (!stopped) setTimeout(tick, 10); });
      }
    } catch (e) {
      console.error('[worker] 领单异常：' + (e && e.message || e));
    }
    if (!stopped) timer = setTimeout(tick, pollMs);
  }
  hbTimer = setInterval(() => {
    let mem = null; try { const h = health(); mem = { heapMB: Math.round(h.heapUsed / 1048576), rssMB: Math.round(h.rss / 1048576) }; } catch (_) { /* ignore */ }
    store.workerHeartbeat(name, { running, concurrency, pid: process.pid, inprocess: Boolean(opts.inprocess), leaked: life.leaked, draining: draining ? draining.reason : null, ...(mem || {}) }).catch(() => {});
  }, Math.min(15000, Math.max(1000, opts.workerHeartbeatMs || 15000)));
  store.workerHeartbeat(name, { running: 0, concurrency, pid: process.pid, inprocess: Boolean(opts.inprocess) }).catch((e) => console.warn('[worker] 心跳落表失败：' + e.message));
  timer = setTimeout(tick, 50);
  return {
    name,
    stop(opts = {}) { stopped = true; if (opts.kill) life.killed = true; if (timer) clearTimeout(timer); if (hbTimer) clearInterval(hbTimer); if (drainTimer) clearInterval(drainTimer); },
    get running() { return running; },
    get draining() { return draining ? draining.reason : null; },
    get leaked() { return life.leaked; },
    checkHealth,
  };
}
function defaultHealth() {
  const m = process.memoryUsage();
  let heapLimit = 0; try { heapLimit = require('v8').getHeapStatistics().heap_size_limit; } catch (_) { /* ignore */ }
  return { heapUsed: m.heapUsed, heapLimit, rss: m.rss };
}

module.exports = { runWorkerLoop, runOne, makeEvent, currentJob, maxRunMsFor, CHANNEL_MAX_MIN, DEFAULT_MAX_MIN };
