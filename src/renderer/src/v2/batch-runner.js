/*
 * batch-runner.js — 批量编排核心（2026-06 簇B-4：一键批量本阶段所有节）
 *
 * 老师确认决策：顺序 + 退避 + 断点续跑 + 失败清单。
 *   - 顺序：一节一节做（不并发），避免撞账号突发限流。   ← 2026-09-08 起见下面「并行」一节
 *   - 退避：限流类错误自动等待重试（指数退避）。
 *   - 断点续跑：isDone 命中的节直接跳过（已完成的不重做）。
 *   - 失败清单：失败的节记入 failed[]，老师可"只重试失败项"。
 *
 * ── 并行（2026-09-08 老师拍板「A+B」：批量按节投单）─────────────────────────
 *   Web 模式下每节生成 = 账本里一张单，Worker 有 4 个并发槽；此前前端一节 await 一节，
 *   一位老师跑 12 节讲稿只用了 1 个槽（30 分钟）。runBatch 加 concurrency：同时最多 K 节在飞，
 *   每节各自保留原来的退避重试；K=1 时行为与旧 runBatchSequential 逐字一致（桌面版仍用 1，
 *   桌面直连上游，撞突发限流的教训仍在）。上游全局闸门 MAX_INFLIGHT=4（request-utils）是硬上限，
 *   K 再大也只是排队，所以默认 K 与它对齐。
 *
 * 纯逻辑、可单测（不依赖 React / IPC）。UI 通过 onProgress 回调驱动进度条。
 */

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error('aborted'));
    const t = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
    }
  });
}

/** 默认限流判定：火山突发限流 / 通用 rate limit 文案 */
function defaultIsRateLimit(err) {
  return /burst|request burst|限流|rate limit|slow down|System protection|too many/i.test(String(err || ''));
}

// Same serialized provider failures as the server scheduler; no blind paid retries.
function stopsBatch(err) {
  return /\[MOMA_(?:UPSTREAM|RESPONSE|TRUNCATED)\]/.test(String(err || ''));
}

/**
 * 批量执行（K 路并行；K=1 即顺序）。
 * @param {Array<{lessonNumber:number}>} lessons
 * @param {(lesson)=>Promise<{ok?:boolean, error?:string}>} generateOne - 生成一节；返回 {ok:false,error} 或抛错都算失败
 * @param {Object} [opts]
 *   - concurrency=1                  同时在飞的节数（Web 模式面板传 4）
 *   - isDone(lesson):boolean         已完成则跳过（断点续跑）
 *   - onProgress(evt):void           进度回调 {phase, lessonNumber, index, total, attempt?, waitMs?, error?, doneCount, failCount, active}
 *                                    active = 此刻在飞的节次列表（并行时 UI 据此显示"正在生成第 2、3、4 节"）
 *   - baseBackoffMs=20000            限流退避基数（×attempt 递增）
 *   - normalBackoffMs=3000           非限流错误的轻退避
 *   - maxRetries=3                   每节最多尝试次数
 *   - isRateLimit(err):boolean
 *   - signal                         AbortSignal，可中途停止（在飞的节做完这一次尝试即止，不再开新节）
 * @returns {Promise<{ done:number[], failed:{lessonNumber,error}[], skipped:number[], aborted:boolean }>}
 *   done / failed / skipped 按节次列表原顺序排列（与顺序版一致，便于断言与展示）
 */
const ABORTED = Symbol('aborted');
/** 在飞请求与中止信号赛跑：信号先到就返回 ABORTED（请求本身不取消——它可能是张已登记的单，由调用方另砍） */
function raceAbort(p, signal) {
  if (!signal) return p;
  if (signal.aborted) return Promise.resolve(ABORTED);
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(ABORTED);
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(p).then((v) => { signal.removeEventListener('abort', onAbort); resolve(v); }, (e) => { signal.removeEventListener('abort', onAbort); reject(e); });
  });
}

async function runBatch(lessons, generateOne, opts = {}) {
  const list = Array.isArray(lessons) ? lessons : [];
  const isDone = typeof opts.isDone === 'function' ? opts.isDone : () => false;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const isRateLimit = typeof opts.isRateLimit === 'function' ? opts.isRateLimit : defaultIsRateLimit;
  const baseBackoff = Number(opts.baseBackoffMs) || 20000;
  const normalBackoff = Number(opts.normalBackoffMs) || 3000;
  const maxRetries = Math.max(1, Number(opts.maxRetries) || 3);
  const concurrency = Math.max(1, Math.floor(Number(opts.concurrency) || 1));
  const signal = opts.signal;

  const result = { done: [], failed: [], skipped: [], aborted: false, pausedReason: '', pending: [] };
  const outcome = new Array(list.length);   // 按原顺序收集，最后再摊到 done/failed/skipped
  const active = [];                          // 在飞的节次（按开跑顺序）
  const snapshot = (extra) => ({ total: list.length, doneCount: result.done.length, failCount: result.failed.length, active: active.slice(), ...extra });
  const settle = (i, kind, v) => { outcome[i] = { kind, v }; if (kind === 'done') result.done.push(v); else if (kind === 'failed') result.failed.push(v); else result.skipped.push(v); };

  let cursor = 0;
  async function runOne(i) {
    const lesson = list[i];
    const ln = lesson && lesson.lessonNumber;
    if (isDone(lesson)) {
      settle(i, 'skipped', ln);
      onProgress(snapshot({ phase: 'skip', lessonNumber: ln, index: i }));
      return;
    }
    active.push(ln);
    let ok = false;
    let lastErr = '';
    let abortedHere = false;   // 这一节是在中止里停下的（不记失败）——与顺序版一致：中止的节既不算成功也不算失败
    try {
      for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
        if ((signal && signal.aborted) || result.pausedReason) { result.aborted = true; abortedHere = true; break; }
        onProgress(snapshot({ phase: 'start', lessonNumber: ln, index: i, attempt }));
        try {
          // 2026-09-08 老师「按停止不能马上停」：此前要等在飞的这一节自己回来（下单请求卡住就永远回不来）。
          //   现在中止信号和在飞请求赛跑：一按停止立刻放手（服务端那张单由 __yukeCancelLiveJobs 另砍），本节不记成功也不记失败。
          const r = await raceAbort(generateOne(lesson), signal);
          if (r === ABORTED) { result.aborted = true; abortedHere = true; break; }
          if (r && stopsBatch(r.error)) {
            lastErr = r.error; result.pausedReason = lastErr; result.aborted = true;
            ok = r.ok !== false; break; // Optional repair failed after the main artifact was saved.
          }
          if (r && r.ok === false) { lastErr = r.error || '生成失败'; if (stopsBatch(lastErr)) { result.pausedReason = lastErr; result.aborted = true; break; } if (r.noRetry) break; }   // noRetry：确定性失败（缺设计 / 参考没确认）不进退避重试
          else { ok = true; break; }
        } catch (e) { lastErr = (e && e.message) || String(e); }
        if (stopsBatch(lastErr)) { result.pausedReason = lastErr; result.aborted = true; break; }
        if (attempt < maxRetries) {
          const rl = isRateLimit(lastErr);
          const waitMs = (rl ? baseBackoff : normalBackoff) * attempt;
          onProgress(snapshot({ phase: 'retry', lessonNumber: ln, index: i, attempt, waitMs, error: lastErr }));
          try { await sleep(waitMs, signal); } catch { result.aborted = true; abortedHere = true; break; }
        }
      }
    } finally {
      const k = active.indexOf(ln); if (k >= 0) active.splice(k, 1);
    }
    if (ok) {
      settle(i, 'done', ln);
      onProgress(snapshot({ phase: 'done', lessonNumber: ln, index: i }));
    } else if (!abortedHere) {
      settle(i, 'failed', { lessonNumber: ln, error: lastErr });
      onProgress(snapshot({ phase: 'failed', lessonNumber: ln, index: i, error: lastErr }));
    }
  }
  async function lane() {
    while (cursor < list.length) {
      if ((signal && signal.aborted) || result.pausedReason) { result.aborted = true; return; }
      const i = cursor++;
      await runOne(i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, () => lane()));

  // 按原顺序重排（并行时完成顺序 ≠ 节次顺序）
  result.done = []; result.failed = []; result.skipped = [];
  for (const o of outcome) { if (!o) continue; if (o.kind === 'done') result.done.push(o.v); else if (o.kind === 'failed') result.failed.push(o.v); else result.skipped.push(o.v); }
  result.pending = list.filter((_, i) => !outcome[i]).map(it => it.lessonNumber);
  return result;
}

/** 顺序批量执行（K=1）——保留原名，行为与 2026-06 版逐字一致 */
async function runBatchSequential(lessons, generateOne, opts = {}) {
  return runBatch(lessons, generateOne, { ...opts, concurrency: 1 });
}

export { runBatch, runBatchSequential, defaultIsRateLimit };
