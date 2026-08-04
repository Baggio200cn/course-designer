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
    requestId: String(requestId || '').trim()
  };
}

function buildApiErrorMessage({ status, detail, requestId, retries = 0 }) {
  const retrySuffix = retries > 0 ? `，系统已自动重试 ${retries} 次仍未成功` : '';
  let message = '';

  if (status === 429) {
    message = `文本服务当前繁忙${retrySuffix}，请稍后再试。`;
  } else if ([500, 502, 503, 504].includes(status)) {
    message = `文本服务暂时不可用${retrySuffix}，请稍后再试。`;
  } else if (status === 401 || status === 403) {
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

async function postJsonWithRetry(url, apiKey, body, options = {}) {
  recordDevApiCall(url);
  const {
    retries = 2,
    retryStatuses = [429, 500, 502, 503, 504],
    headers = {},
    backoffMs = 700,
    // 2026-06-10 修「批量配图跑一会自己停」：seedream 出图慢，偶有请求服务端不返回，
    //   fetch 无超时 → await 永久挂死 → 整个批量循环冻住。给每次请求加硬超时（默认 3 分钟，
    //   远高于正常出图 30-60s，不会误伤），超时则 abort 当作网络错误重试/跳过，循环继续。
    timeoutMs = 180000
  } = options;

  let lastNetworkError = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    // 秒停：发起前若已取消，立即快速失败（不再发 fetch）
    if (isGenerationCancelled()) throw makeCancelledError();
    let response;
    const ctrl = new AbortController();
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
        signal: ctrl.signal
      });
    } catch (networkErr) {
      clearTimeout(timer);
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
    _activeControllers.delete(ctrl);   // fetch 已返回，移除注册

    const raw = await response.text();
    if (response.ok) {
      try {
        return raw ? JSON.parse(raw) : {};
      } catch {
        throw new Error(`API 返回了非 JSON 响应：${String(raw || '').slice(0, 300)}`);
      }
    }

    const { detail, requestId } = extractApiDetail(raw);
    const shouldRetry = retryStatuses.includes(response.status) && attempt < retries;
    if (shouldRetry) {
      await delay(backoffMs * (attempt + 1));
      continue;
    }

    throw createApiError({
      status: response.status,
      detail,
      requestId,
      retries: attempt
    });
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

module.exports = {
  postJsonWithRetry,
  normalizeErrorMessage,
  isNetworkError,   // P0-D: 供上层 service 识别网络错误后做"暂停"决策
  // 秒停（2026-06-10）
  cancelActiveGeneration,   // 砍掉所有在飞 fetch + 开取消窗口
  isGenerationCancelled,    // 是否处于取消窗口
  isCancelError,            // 判断错误是否取消导致（供 pipeline 穿透兜底）
  makeCancelledError,       // 构造 CANCELLED 错误（供 pipeline 中止整节）
};
