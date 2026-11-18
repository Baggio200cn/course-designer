'use strict';
const names = { ark: '火山引擎', moma: 'MoMA' };
function providerOf(url) {
  let parsed;
  try { parsed = new URL(String(url)); } catch (_) { return null; }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) return null;
  if (parsed.hostname === 'www.mobileopentokenaccess.com' && parsed.pathname.startsWith('/maas/ai/')) return 'moma';
  if (parsed.hostname === 'ark.cn-beijing.volces.com' && parsed.pathname.startsWith('/api/')) return 'ark';
  if (parsed.hostname === 'operator.las.cn-beijing.volces.com' && parsed.pathname.startsWith('/api/')) return 'ark';
  if (parsed.hostname === 'openspeech.bytedance.com' && parsed.pathname.startsWith('/api/')) return 'ark';
  return null;
}
function denied(code, expected, actual) {
  const error = new Error(code === 'PROVIDER_NOT_CONFIGURED'
    ? '尚未选择模型服务商，本次未发送请求，请先保存模型设置。'
    : `服务商校验未通过：当前任务只允许${names[expected] || '已配置服务商'}，请求目标${names[actual] || '不在允许范围'}，已在发送前阻止；不会自动切换服务商。`);
  Object.assign(error, { code, retryable: false, noRetry: true, expectedProvider: expected || null, actualProvider: actual || null });
  return error;
}
async function assertDestination(url, expectedProvider, metadata = {}) {
  try {
    const actual = providerOf(url);
    if (expectedProvider && (!names[expectedProvider] || actual !== expectedProvider)) throw denied('PROVIDER_ROUTE_BLOCKED', expectedProvider, actual);
    // Web and Worker install the same authoritative account snapshot resolver.
    const selected = typeof global.__yukeSelectedProvider === 'function' ? await global.__yukeSelectedProvider() : null;
    if (selected != null) {
      if (!names[selected]) throw denied('PROVIDER_NOT_CONFIGURED', null, actual);
      if (actual !== selected) throw denied('PROVIDER_ROUTE_BLOCKED', selected, actual);
    }
    return { actualProvider: actual, expectedProvider: selected || expectedProvider || null };
  } catch (error) {
    if (/^PROVIDER_/.test(String(error.code || ''))) {
      require('../../server/ai-request-audit').observe({ url, ...metadata, error, ms: 0,
        transport: { blocked: true, expectedProvider: error.expectedProvider || expectedProvider } });
      Object.defineProperty(error, 'providerBoundaryRecorded', { value: true });
    }
    throw error;
  }
}
async function fetchModel(url, options = {}, expectedProvider) {
  const started = Date.now();
  const apiKey = String(options.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
  let boundary;
  try { boundary = await assertDestination(url, expectedProvider, { apiKey }); }
  catch (error) {
    if (!error.providerBoundaryRecorded) require('../../server/ai-request-audit').observe({ url, apiKey, error, ms: 0,
      transport: { blocked: true, expectedProvider: error.expectedProvider || expectedProvider, method: options.method || 'GET' } });
    throw error;
  }
  const transport = { expectedProvider: boundary.expectedProvider, method: options.method || 'GET', attempt: 1 };
  try {
    const response = await fetch(url, { ...options, redirect: options.redirect === 'manual' ? 'manual' : 'error' });
    transport.httpStatus = response.status;
    transport.requestId = response.headers?.get?.('x-request-id') || response.headers?.get?.('x-tt-logid') || null;
    require('../../server/ai-request-audit').observe({ url, apiKey, ms: Date.now()-started, transport,
      ...(!response.ok && !(options.redirect === 'manual' && response.status >= 300 && response.status < 400) ? { error: { status: response.status } } : {}) });
    return response;
  } catch (error) {
    require('../../server/ai-request-audit').observe({ url, apiKey, error, ms: Date.now()-started, transport });
    throw error;
  }
}
module.exports = { providerOf, assertDestination, fetchModel };
