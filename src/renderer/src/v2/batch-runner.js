/*
 * batch-runner.js — 批量编排核心（2026-06 簇B-4：一键批量本阶段所有节）
 *
 * 老师确认决策：顺序 + 退避 + 断点续跑 + 失败清单。
 *   - 顺序：一节一节做（不并发），避免撞账号突发限流。
 *   - 退避：限流类错误自动等待重试（指数退避）。
 *   - 断点续跑：isDone 命中的节直接跳过（已完成的不重做）。
 *   - 失败清单：失败的节记入 failed[]，老师可"只重试失败项"。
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

/**
 * 顺序批量执行。
 * @param {Array<{lessonNumber:number}>} lessons
 * @param {(lesson)=>Promise<{ok?:boolean, error?:string}>} generateOne - 生成一节；返回 {ok:false,error} 或抛错都算失败
 * @param {Object} [opts]
 *   - isDone(lesson):boolean         已完成则跳过（断点续跑）
 *   - onProgress(evt):void           进度回调 {phase, lessonNumber, index, total, attempt?, waitMs?, error?, doneCount, failCount}
 *   - baseBackoffMs=20000            限流退避基数（×attempt 递增）
 *   - normalBackoffMs=3000           非限流错误的轻退避
 *   - maxRetries=3                   每节最多尝试次数
 *   - isRateLimit(err):boolean
 *   - signal                         AbortSignal，可中途停止
 * @returns {Promise<{ done:number[], failed:{lessonNumber,error}[], skipped:number[], aborted:boolean }>}
 */
async function runBatchSequential(lessons, generateOne, opts = {}) {
  const list = Array.isArray(lessons) ? lessons : [];
  const isDone = typeof opts.isDone === 'function' ? opts.isDone : () => false;
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const isRateLimit = typeof opts.isRateLimit === 'function' ? opts.isRateLimit : defaultIsRateLimit;
  const baseBackoff = Number(opts.baseBackoffMs) || 20000;
  const normalBackoff = Number(opts.normalBackoffMs) || 3000;
  const maxRetries = Math.max(1, Number(opts.maxRetries) || 3);
  const signal = opts.signal;

  const result = { done: [], failed: [], skipped: [], aborted: false };

  for (let i = 0; i < list.length; i += 1) {
    const lesson = list[i];
    const ln = lesson && lesson.lessonNumber;
    if (signal && signal.aborted) { result.aborted = true; break; }
    if (isDone(lesson)) {
      result.skipped.push(ln);
      onProgress({ phase: 'skip', lessonNumber: ln, index: i, total: list.length, doneCount: result.done.length, failCount: result.failed.length });
      continue;
    }
    let ok = false;
    let lastErr = '';
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      if (signal && signal.aborted) { result.aborted = true; break; }
      onProgress({ phase: 'start', lessonNumber: ln, index: i, total: list.length, attempt, doneCount: result.done.length, failCount: result.failed.length });
      try {
        const r = await generateOne(lesson);
        if (r && r.ok === false) { lastErr = r.error || '生成失败'; }
        else { ok = true; break; }
      } catch (e) { lastErr = (e && e.message) || String(e); }
      // 还有重试机会 → 退避
      if (attempt < maxRetries) {
        const rl = isRateLimit(lastErr);
        const waitMs = (rl ? baseBackoff : normalBackoff) * attempt;
        onProgress({ phase: 'retry', lessonNumber: ln, index: i, total: list.length, attempt, waitMs, error: lastErr, doneCount: result.done.length, failCount: result.failed.length });
        try { await sleep(waitMs, signal); } catch { result.aborted = true; break; }
      }
    }
    if (result.aborted) break;
    if (ok) {
      result.done.push(ln);
      onProgress({ phase: 'done', lessonNumber: ln, index: i, total: list.length, doneCount: result.done.length, failCount: result.failed.length });
    } else {
      result.failed.push({ lessonNumber: ln, error: lastErr });
      onProgress({ phase: 'failed', lessonNumber: ln, index: i, total: list.length, error: lastErr, doneCount: result.done.length, failCount: result.failed.length });
    }
  }
  return result;
}

export { runBatchSequential, defaultIsRateLimit };
