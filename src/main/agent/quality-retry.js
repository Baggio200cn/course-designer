/**
 * quality-retry.js — 通用"生成 → 校验 → 修正重试"策略（v4.8 第④批 · Codex P1-2 · 2026-09-06）
 *
 * 审计问题：retry-loop 只服务讲稿正式稿（retryHint 追加进 styleRubric），是单一实现；
 * 取消只有 3 秒时间窗口，没有任务语义。这里把"尝试上限 / 接受判定 / 修正 / 选优 / 取消"抽成一个策略函数，
 * retry-loop.generateWithRetry 改为它的兼容包装（输出形状一字不变，原断言照样过）。
 *
 * withQualityRetry({ generate, validate, repair, policy })
 *   generate(params, attempt)          → result（可 async）
 *   validate(result, attempt, params)  → { accepted: boolean, quality: any, snapshot?: object }（可 async）
 *   repair(params, verdict, attempt)   → 下一轮 params（可 async；缺省=不改）
 *   policy.maxAttempts                 1..5，缺省 3
 *   policy.initialParams               第一轮 params
 *   policy.isCancelled()               每轮开始前询问；true → 抛 Error('cancelled')（与 request-utils.isGenerationCancelled 对接）
 *   policy.signal                      AbortSignal（aborted 同上）
 *   policy.onAttempt(snapshot)         每轮回调（异常吞掉）
 *   policy.pickBest(candidates)        耗尽时选优；缺省最后一次
 * 返回 { result, quality, attempts, exhausted, attemptLog }
 */
async function withQualityRetry({ generate, validate, repair, policy = {} } = {}) {
  if (typeof generate !== 'function') throw new Error('withQualityRetry: generate 必须是函数');
  if (typeof validate !== 'function') throw new Error('withQualityRetry: validate 必须是函数');
  const maxAttempts = Math.min(Math.max(1, Number(policy.maxAttempts) || 3), 5);
  const onAttempt = typeof policy.onAttempt === 'function' ? policy.onAttempt : null;
  const cancelled = () => (typeof policy.isCancelled === 'function' && policy.isCancelled() === true) || (policy.signal && policy.signal.aborted === true);
  let params = policy.initialParams;
  const candidates = [];
  const attemptLog = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (cancelled()) { const e = new Error('cancelled'); e.code = 'CANCELLED'; e.attemptLog = attemptLog; throw e; }
    let result;
    try { result = await generate(params, attempt); }
    catch (err) { attemptLog.push({ attempt, error: err.message, accepted: false }); throw err; }
    const verdict = (await validate(result, attempt, params)) || {};
    const accepted = verdict.accepted === true;
    const snapshot = { attempt, accepted, ...(verdict.snapshot || {}) };
    attemptLog.push(snapshot);
    candidates.push({ result, quality: verdict.quality, attempt, verdict });
    if (onAttempt) { try { onAttempt(snapshot); } catch (_) { /* 回调异常不影响主流程 */ } }
    if (accepted) return { result, quality: verdict.quality, attempts: attempt, exhausted: false, attemptLog };
    if (attempt < maxAttempts && typeof repair === 'function') {
      const next = await repair(params, verdict, attempt);
      if (next !== undefined) params = next;
    }
  }
  const best = typeof policy.pickBest === 'function' ? (policy.pickBest(candidates) || candidates[candidates.length - 1]) : candidates[candidates.length - 1];
  return { result: best.result, quality: best.quality, attempts: maxAttempts, exhausted: true, attemptLog, bestAttempt: best.attempt };
}

module.exports = { withQualityRetry };
