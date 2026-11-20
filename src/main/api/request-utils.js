function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ── 秒停：生成取消核心（2026-06-10）─────────────────────────────────────────
//   所有 AI/出图网络都走 postJsonWithRetry，这里维护"活跃请求注册表 + 取消窗口"：
//   取消时一把 abort 掉所有在飞 fetch（杀当前在跑的节），并开一个短窗口让"已排队/紧接着发起"
//   的请求也快速失败 → 配合 pipeline 让 CANCELLED 穿透兜底，实现真·秒停。
const _activeControllers = new Set();
let _cancelUntilTs = 0;
const CANCEL_WINDOW_MS = 3000;

function cancelActiveGeneration() {
  _cancelUntilTs = Date.now() + CANCEL_WINDOW_MS;
  let n = 0;
  for (const c of _activeControllers) { try { c.abort(); n += 1; } catch { /* ignore */ } }
  _activeControllers.clear();
  return n;   // 被砍掉的在飞请求数
}
function isGenerationCancelled() { return Date.now() < _cancelUntilTs; }
function makeCancelledError() {
  const e = new Error('已手动停止生成');
  e.code = 'GENERATION_CANCELLED';
  return e;
}
function isCancelError(err) {
  return !!err && (err.code === 'GENERATION_CANCELLED'
    || err.name === 'AbortError'
    || /abort(ed)?/i.test(String(err.message || '')));
}

function safeJsonParse(raw) {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function extractApiDetail(raw) {
  const parsed = safeJsonParse(raw);
  const detail = parsed?.error?.message || parsed?.message || parsed?.error?.detail || raw || 'Unknown error';
  const requestId =
    parsed?.error?.request_id ||
    parsed?.request_id ||
    parsed?.requestId ||
    String(detail || '').match(/request id[:：]\s*([a-z0-9_-]+)/i)?.[1] ||
    '';
  return {
    parsed,
    detail: String(detail || '').trim() || 'Unknown error',
    requestId: String(requestId || '').trim(),
    gatewayTraceId: String(detail).match(/\bTrace\s*ID[:：]\s*([a-z0-9_-]{1,100})(?![a-z0-9_-])/i)?.[1] || null
  };
}

/**
 * 识别火山方舟的「突发流量保护」（2026-08-05 老师实测触发）
 *
 * 原文：System protection triggered by request burst.
 *       Please slow down traffic growth and increase requests gradually before retrying.
 *
 * ⚠ 它和普通 429 的处方**相反**：普通限流等一下再发就行；突发保护是因为"请求增长太快"，
 *   短间隔重试＝继续制造 burst＝把保护窗口不断续期。老师那次「自动重试 2 次仍未成功」
 *   正是 700ms/1400ms 的线性快重试火上浇油。此类错误必须指数级放慢。
 */
function isBurstProtection(detail, status) {
  const t = String(detail || '').toLowerCase();
  return /request burst|system protection|slow down traffic/i.test(t)
    || (status === 429 && /gradually/i.test(t));
}

function buildApiErrorMessage({ status, detail, requestId, retries = 0 }) {
  const retrySuffix = retries > 0 ? `，系统已自动重试 ${retries} 次仍未成功` : '';
  let message = '';

  if (isBurstProtection(detail, status)) {
    // 给老师可执行的指引，而不是甩一段英文
    message = `AI 服务触发了「短时请求过多」保护${retrySuffix}。`
      + `建议：等待 1-2 分钟再点生成；避免同时生成多个产物（如一边生成信息图一边生成课件）。`
      + `这不是你的操作错误，也不会丢失已保存的内容。`;
  } else if (status === 429) {
    message = `AI 服务当前繁忙（HTTP 429）${retrySuffix}，请稍后再试。`;
  } else if ([500, 502, 503, 504].includes(status)) {
    message = `AI 服务暂时不可用${retrySuffix}，请稍后再试。`;
  } else if (status === 403) {
    message = '模型网关拒绝了本次请求（403），请用回执标识核查拒绝原因。';
  } else if (status === 401) {
    message = `接口鉴权失败（${status}），请检查 API Key 和 Endpoint 配置。`;
  } else if (status === 404) {
    message = '接口地址或模型 Endpoint 不可用，请检查文本 Endpoint 配置。';
  } else {
    message = `接口调用失败（${status}）。`;
  }

  const detailText = String(detail || '').trim();
  const detailSuffix =
    detailText && !/service is currently unable to handle additional requests/i.test(detailText)
      ? ` 详情：${detailText}`
      : '';
  const requestSuffix = requestId ? ` 请求ID：${requestId}` : '';
  return `${message}${detailSuffix}${requestSuffix}`.trim();
}

function createApiError({ status, detail, requestId, retries = 0 }) {
  const error = new Error(buildApiErrorMessage({ status, detail, requestId, retries }));
  error.status = status;
  error.detail = detail;
  error.requestId = requestId;
  error.retries = retries;
  return error;
}

/**
 * Phase-7.7 P0-D：识别网络层错误（SSL handshake / 超时 / DNS / 连接重置）
 * 这些是 HTTP 状态码之外的错误，需要单独的重试 + 降级路径
 */
function isNetworkError(err) {
  if (!err) return false;
  const msg = String(err.message || err || '').toLowerCase();
  const code = String(err.code || err.cause?.code || '').toUpperCase();
  return /handshake|ssl|tls|econnreset|enotfound|etimedout|fetch failed|network|aborted/i.test(msg)
    || ['ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNABORTED'].includes(code);
}

// ── 开发侧调用记账（2026-08-04 · 零操作用量归因方案）───────────────────────
// 背景：所有安装包共用一把火山 API Key，控制台账单无法区分"老师在用"和"我在跑夜跑/实验"。
//   用户不想在控制台分配多把 key，故改为：开发侧自己记账，控制台总量减去本台账 = 外部真实使用。
// 仅当环境变量 YUKE_DEV_ACCOUNTING=1 时启用（夜跑/e2e 脚本设置），老师的安装包永远不写。
// 落盘：.claude/autopilot/dev-api-usage.jsonl（一行一天，累计次数）——只计次数不计内容，无隐私数据。
function recordDevApiCall(url) {
  if (process.env.YUKE_DEV_ACCOUNTING !== '1') return;
  try {
    const fs = require('fs');
    const path = require('path');
    const file = path.join(__dirname, '../../../.claude/autopilot/dev-api-usage.jsonl');
    const day = new Date().toISOString().slice(0, 10);
    const tag = process.env.YUKE_DEV_TAG || 'unknown';   // 'nightly' / 'e2e' / 'experiment'
    let rows = [];
    try {
      rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch { /* 首次运行文件不存在 */ }
    const key = `${day}|${tag}`;
    let row = rows.find((r) => `${r.date}|${r.tag}` === key);
    if (!row) { row = { date: day, tag, calls: 0 }; rows.push(row); }
    row.calls += 1;
    fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  } catch { /* 记账失败绝不影响主流程 */ }
}


// ── 全局请求闸门（2026-08-05 老师实测「突发流量保护」后新增）─────────────────
//
// 为什么需要：PPT 管线自己有 4 并发，但**全应用没有全局节流**。老师一边生成课件、
//   一边点信息图，再叠加后台夜跑跑在同一把 API Key 上 → 瞬时并发轻松破十，
//   正好命中方舟的「request burst」保护。退避只是事后补救，节流才是治本。
//
// 两道约束（都很轻，不改变任何业务语义，只影响请求"何时"发出）：
//   ① 同时在飞请求 ≤ MAX_INFLIGHT；
//   ② 相邻两次请求启动间隔 ≥ MIN_GAP_MS —— 直接对应 API 给的处方
//      "slow down traffic growth and increase requests gradually"。
// 2026-09-08 老师拍板：闸门可配置（YUKE_AI_MAX_INFLIGHT，默认 4；Worker 单元放 8）。突发保护怕的是陡增，MIN_GAP 已管起步
const MAX_INFLIGHT = Math.max(1, Number(process.env.YUKE_AI_MAX_INFLIGHT) || 4);
const MIN_GAP_MS = Math.max(0, Number(process.env.YUKE_AI_MIN_GAP_MS) || 150);
if (process.env.YUKE_AI_MAX_INFLIGHT) console.log(`[request-utils] 全局闸门 MAX_INFLIGHT=${MAX_INFLIGHT}（env）`);
let _inflight = 0;
let _nextAllowedAt = 0;      // 下一个允许发车的时刻（原子领号用）
const _waiters = [];

function _releaseGate() {
  _inflight = Math.max(0, _inflight - 1);
  const next = _waiters.shift();
  if (next) next();
}

async function _acquireGate() {
  if (_inflight >= MAX_INFLIGHT) {
    await new Promise((resolve) => _waiters.push(resolve));
  }
  _inflight += 1;
  // 原子领号：**先同步占住时刻再 await**。
  //   早先写法是"读 _lastStartAt → 算差值 → sleep"，多个并发请求会读到同一个基准、
  //   睡同样时长、然后齐步发车（实测 3 个请求间隔 0ms）—— 那本身就是新的 burst。
  //   现在每个请求同步把 _nextAllowedAt 往后推 MIN_GAP_MS，天然排成队。
  const now = Date.now();
  const startAt = Math.max(now, _nextAllowedAt);
  _nextAllowedAt = startAt + MIN_GAP_MS;
  const wait = startAt - now;
  if (wait > 0) await delay(wait);
}

// ── 2026-08-27 B6（审计🟡⑦）：AI 端点健康观测——连续失败熔断告警（不自动换端点，H15）──
//   按 kind（text/image）维护连续失败计数：≥3 标 degraded 并打告警日志；任一次成功清零。
//   状态经 getAiHealth() 暴露给 /healthz 与 admin/status（维护工程师晨会/晨报的数据源）。
const _aiHealth = { text: { consecFails: 0, degraded: false, lastError: '', lastAt: '' }, image: { consecFails: 0, degraded: false, lastError: '', lastAt: '' } };
function _aiHealthMark(kind, ok, err) {
  const h = _aiHealth[kind] || _aiHealth.text;
  if (ok) { if (h.degraded) console.warn(`[ai-health] ${kind} 端点恢复正常（此前连续失败 ${h.consecFails} 次）`); h.consecFails = 0; h.degraded = false; return; }
  h.consecFails += 1;
  h.lastError = String((err && err.message) || err || '').slice(0, 160);
  h.lastAt = new Date().toISOString();
  if (h.consecFails >= 3 && !h.degraded) { h.degraded = true; console.error(`[ai-health] ⚠ ${kind} 端点连续失败 ${h.consecFails} 次，标记 degraded：${h.lastError}`); }
}
function getAiHealth() { return JSON.parse(JSON.stringify(_aiHealth)); }

async function postJsonWithRetry(url, apiKey, body, options = {}) {
  let boundary;
  try { boundary = await require('./provider-boundary').assertDestination(url, options.expectedProvider, { apiKey, body }); }
  catch (error) {
    if (!error.providerBoundaryRecorded) require('../../server/ai-request-audit').observe({ url, apiKey, body, error, ms: 0, transport: { blocked: true, expectedProvider: error.expectedProvider } });
    throw error;
  }
  // 2026-08-23 Phase-11 Web 版：配额闸 + 用量计费钩子（桌面版不设置这两个全局 → 零影响）。
  //   老师拍板：邀请码试用额度默认 ¥100，超出后请客户自填 key；这里是全部 AI 调用的单一咽喉。
  //   2026-09-11：闸可能是异步的（学校额度池在 Postgres 里查配图超额），这里 await——同步返回的旧闸 await 也等价。
  if (typeof global.__yukeQuotaGate === 'function') await global.__yukeQuotaGate({ url, apiKey });
  recordDevApiCall(url);
  await _acquireGate();
  // 2026-08-24 AI 工程上线检查第⑤条：全链路 trace。本函数是**全部 AI 调用的单一咽喉**，
  //   在这里记一次，等于给每一次生成装了行车记录仪。trace 模块内部吞掉一切异常，
  //   成功与失败都记（失败的 trace 比成功的更有诊断价值）。
  const _t0 = Date.now();
  const _kind = /images\/generations/.test(String(url)) ? 'image' : 'text';
  const transport = {};
  transport.expectedProvider = boundary.expectedProvider;
  const auditAttempt = detail => { transport.recorded = true; require('../../server/ai-request-audit').observe({ url, apiKey, body, ...detail, purpose: options.purpose }); };
  try {
    const result = await _postJsonWithRetryInner(url, apiKey, body, { ...options, transport, auditAttempt, boundary });
    require('../../server/moma-usage').observe(url, body, result, Date.now()-_t0);
    if (typeof global.__yukeUsageHook === 'function') {
      try {
        global.__yukeUsageHook({ kind: _kind, url: String(url), apiKey, tokensIn: Number(result?.usage?.prompt_tokens) || 0, tokensOut: Number(result?.usage?.completion_tokens) || 0 });
      } catch (_) { /* 计费失败不影响业务 */ }
    }
    try { require('./trace').record({ url, body, result, ms: Date.now() - _t0, ok: true, kind: _kind }); } catch (_) { /* trace 永不影响业务 */ }
    _aiHealthMark(_kind, true);   // B6：成功清零连续失败计数
    return result;
  } catch (err) {
    if (transport.attempt && !transport.recorded) auditAttempt({ error: err, ms: Date.now()-_t0, transport: { ...transport } });
    require('../../server/moma-usage').observe(url, body, null, Date.now()-_t0, err);
    try { require('./trace').record({ url, body, error: err, ms: Date.now() - _t0, ok: false, kind: _kind }); } catch (_) { /* 同上 */ }
    _aiHealthMark(_kind, false, err);   // B6：连续失败 ≥3 → 标记 degraded 并告警日志
    throw err;
  } finally {
    _releaseGate();
  }
}

async function _postJsonWithRetryInner(url, apiKey, body, options = {}) {
  const {
    retries = 2,
    retryStatuses = [429, 500, 502, 503, 504],
    headers = {},
    backoffMs = 700,
    // 2026-06-10 修「批量配图跑一会自己停」：seedream 出图慢，偶有请求服务端不返回，
    //   fetch 无超时 → await 永久挂死 → 整个批量循环冻住。给每次请求加硬超时，
    //   超时则 abort 当作网络错误重试/跳过，循环继续。
    // F78（2026-08-27 老师实测第2节两次报错）：180s → 300s。当年定 180s 时参照的是
    //   出图 30-60s；但**讲稿出稿实测常态就要 127-173s**（trace 实证：同一 17826 字
    //   prompt 耗时 140/167/173/525/542s，端点速度波动极大），180s 余量几乎为零，
    //   端点稍慢即超时，重试 2 次共耗 9 分钟仍失败＝白烧三次算力。
    timeoutMs = 300000,
    timeoutIncludesBody = false
  } = options;

  let lastNetworkError = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    // 秒停：发起前若已取消，立即快速失败（不再发 fetch）
    if (isGenerationCancelled() || options.signal?.aborted) throw makeCancelledError();
    const attemptStarted = Date.now();
    if (options.transport) { for (const key of Object.keys(options.transport)) delete options.transport[key]; options.transport.attempt = attempt + 1; options.transport.expectedProvider = options.boundary?.expectedProvider || null; }
    let response;
    let timedRaw;
    const ctrl = new AbortController();
    const cancelScoped = () => ctrl.abort();
    options.signal?.addEventListener('abort', cancelScoped, { once: true });
    _activeControllers.add(ctrl);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch { /* ignore */ } }, timeoutMs);
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          ...headers
        },
        body: JSON.stringify(body),
        signal: ctrl.signal,
        redirect: 'error'
      });
      if (options.transport) Object.assign(options.transport, { httpStatus: response.status,
        requestId: response.headers?.get?.('x-request-id') || response.headers?.get?.('x-tt-logid') || response.headers?.get?.('request-id') || null });
      if (timeoutIncludesBody) timedRaw = await response.text();
    } catch (networkErr) {
      options.auditAttempt?.({ error: networkErr, ms: Date.now()-attemptStarted, transport: { ...options.transport } });
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancelScoped);
      _activeControllers.delete(ctrl);   // 用完移除，防泄漏
      // 超时 abort：不是用户取消，当作网络错误 → 重试 / 跳过（绝不把循环冻死）
      if (timedOut) {
        if (attempt < retries) {
          console.warn(`[request-utils] 请求超时（${timeoutMs}ms，第 ${attempt + 1}/${retries + 1} 次），${backoffMs * (attempt + 1)}ms 后重试`);
          await delay(backoffMs * (attempt + 1));
          continue;
        }
        const terr = new Error(`请求超时（已重试 ${attempt} 次，每次上限 ${timeoutMs}ms）`);
        terr.code = 'TIMEOUT';
        throw terr;
      }
      // 秒停：被 abort（或处于取消窗口）→ 直接抛 CANCELLED，不重试
      if (isCancelError(networkErr) || isGenerationCancelled()) throw makeCancelledError();
      // Phase-7.7 P0-D：网络层错误（SSL handshake / 连接超时等）也走重试 + backoff
      if (isNetworkError(networkErr) && attempt < retries) {
        lastNetworkError = networkErr;
        console.warn(`[request-utils] 网络层错误（第 ${attempt + 1}/${retries + 1} 次），${backoffMs * (attempt + 1)}ms 后重试：${String(networkErr.message || '').slice(0, 100)}`);
        await delay(backoffMs * (attempt + 1));
        continue;
      }
      // 重试耗尽 / 非网络错误 → 抛明确的网络错误（让上层识别）
      const err = new Error(
        `网络连接失败（已重试 ${attempt} 次）：${String(networkErr.message || networkErr).slice(0, 200)}`
      );
      err.code = 'NETWORK_ERROR';
      err.cause = networkErr;
      err.retries = attempt;
      throw err;
    }
    clearTimeout(timer);               // fetch 已返回，撤销超时
    options.signal?.removeEventListener('abort', cancelScoped);
    _activeControllers.delete(ctrl);   // fetch 已返回，移除注册

    const raw = timeoutIncludesBody ? timedRaw : await response.text();
    if (response.ok) {
      try {
        const result = raw ? JSON.parse(raw) : {};
        options.auditAttempt?.({ result, ms: Date.now()-attemptStarted, transport: { ...options.transport } });
        return result;
      } catch {
        const error = new Error(`API 返回了非 JSON 响应：${String(raw || '').slice(0, 300)}`);
        options.auditAttempt?.({ error, ms: Date.now()-attemptStarted, transport: { ...options.transport } });
        throw error;
      }
    }

    const { detail, requestId, gatewayTraceId } = extractApiDetail(raw);
    const apiError = createApiError({ status: response.status, detail, requestId, retries: attempt });
    apiError.gatewayTraceId = gatewayTraceId;
    options.auditAttempt?.({ error: apiError, ms: Date.now()-attemptStarted, transport: { ...options.transport } });
    const shouldRetry = retryStatuses.includes(response.status) && attempt < retries;
    if (shouldRetry) {
      // 2026-08-05 老师实测修复：
      //   突发保护 → 指数退避（3s / 9s / 27s）+ 抖动，遵循 API 自己给的处方"gradually"；
      //   其余可重试错误 → 也从线性升为指数（0.7s / 1.4s 对 500/503 偏短）。
      //   抖动防止多个并发请求在同一时刻齐步重试（那本身就是新的 burst）。
      const burst = isBurstProtection(detail, response.status);
      // 2026-09-20 录屏实测：普通 429（上游容量满）此前只等 0.7s / 1.4s 就放弃——出图一张要 30-50 秒，容量不可能在 2 秒内腾出来，
      //   首轮 11 张失败 7 张。429 起步改 4 秒（4s / 8s）；5xx 仍按调用方给的 backoffMs。
      const base = burst ? 3000 : (response.status === 429 ? Math.max(4000, backoffMs) : backoffMs);
      const factor = burst ? Math.pow(3, attempt) : Math.pow(2, attempt);
      const jitter = Math.floor(Math.random() * 400);
      const waitMs = Math.min(30000, base * factor) + jitter;
      console.warn(
        `[request-utils] ${burst ? '突发流量保护' : 'HTTP ' + response.status}` +
        `（第 ${attempt + 1}/${retries + 1} 次），${waitMs}ms 后重试`
      );
      await delay(waitMs);
      continue;
    }

    throw apiError;
  }

  // 重试耗尽且最后一次是网络错误（理论上上面已 throw，这里是兜底）
  if (lastNetworkError) {
    const err = new Error(`网络连接失败（已重试 ${retries + 1} 次）：${String(lastNetworkError.message || '').slice(0, 200)}`);
    err.code = 'NETWORK_ERROR';
    err.cause = lastNetworkError;
    throw err;
  }
  throw new Error('接口请求失败：未知错误');
}

function normalizeErrorMessage(error) {
  if (!error) return '未知错误';
  if (typeof error === 'string') return error;
  return String(error.message || error.detail || '未知错误');
}

/**
 * 2026-09-19 带超时的下载（事故：夜跑配图单 `fetch(imageUrl)` 无超时，对端不回数据 → 卡死 9 小时占一个执行槽）。
 *   超时覆盖**整个下载**（含读 body），不只是拿到响应头。失败按退避重试；返回 { ok, status, buffer }，不抛 HTTP 状态错。
 */
async function downloadWithTimeout(url, { timeoutMs = 60000, retries = 2, backoffMs = 1500, headers = undefined } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => { try { ctrl.abort(); } catch (_) { /* ignore */ } }, timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal, ...(headers ? { headers } : {}) });
      if (!res.ok) { clearTimeout(timer); if (res.status >= 500 && attempt < retries) { await delay(backoffMs * (attempt + 1)); continue; } return { ok: false, status: res.status, buffer: null }; }
      const buffer = Buffer.from(await res.arrayBuffer());
      clearTimeout(timer);
      return { ok: true, status: res.status, buffer };
    } catch (e) {
      clearTimeout(timer);
      lastErr = ctrl.signal.aborted ? new Error(`下载超时（${Math.round(timeoutMs / 1000)} 秒内未完成）`) : e;
      if (attempt < retries) await delay(backoffMs * (attempt + 1));
    }
  }
  throw lastErr || new Error('下载失败');
}

module.exports = {
  postJsonWithRetry,
  buildApiErrorMessage,   // 2026-09-20：供门禁断言「页面端重试正则认得服务端文案」
  downloadWithTimeout,
  getAiHealth,
  normalizeErrorMessage,
  isNetworkError,   // P0-D: 供上层 service 识别网络错误后做"暂停"决策
  // 秒停（2026-06-10）
  cancelActiveGeneration,   // 砍掉所有在飞 fetch + 开取消窗口
  isGenerationCancelled,    // 是否处于取消窗口
  isCancelError,            // 判断错误是否取消导致（供 pipeline 穿透兜底）
  makeCancelledError,       // 构造 CANCELLED 错误（供 pipeline 中止整节）
};
