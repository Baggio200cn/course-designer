'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ctx = require('./context');
const clean = value => value == null ? null : String(value).replace(/[\r\n]/g, '').slice(0, 180);
const number = value => Number.isFinite(value) && value >= 0 ? value : null;
function observe({ url, apiKey, body, result, error, ms, purpose, transport = {} }) {
  const tenant = ctx.currentUserId();
  if (!tenant) return;
  try {
    const host = new URL(url).hostname;
    const provider = host === 'www.mobileopentokenaccess.com' ? 'moma' : /(^|\.)volces\.com$/.test(host) || host === 'openspeech.bytedance.com' ? 'ark' : 'other';
    const scope = ctx.currentScope() || {};
    const entry = { at: new Date().toISOString(), eventId: crypto.randomUUID(), tenant,
      provider, expectedProvider: clean(transport.expectedProvider), targetHost: host, model: clean(body?.model),
      channel: clean(scope.channel), notebookId: scope.notebookId ?? null, lessonNumber: scope.lessonNumber ?? null,
      jobId: scope.jobId ?? null, runId: clean(scope.runId), policyVersion: scope.momaPolicyVersion ?? null,
      codeVersion: clean(process.env.YUKE_BUILD_SHA || require('../../package.json').version),
      credentialFingerprint: apiKey ? crypto.createHash('sha256').update(String(apiKey)).digest('hex').slice(0, 16) : null,
      status: transport.blocked ? 'blocked' : error ? 'failed' : 'accepted', method: transport.method || 'POST', attempt: transport.attempt ?? null, httpStatus: transport.httpStatus ?? error?.status ?? null,
      headerRequestId: clean(transport.requestId), bodyRequestId: clean(result?.request_id || result?.requestId || error?.requestId),
      purpose: clean(purpose), gatewayTraceId: clean(error?.gatewayTraceId), outputTokenLimit: number(body?.max_tokens),
      requestBytes: body ? Buffer.byteLength(JSON.stringify(body)) : null,
      tokensIn: number(result?.usage?.prompt_tokens), tokensOut: number(result?.usage?.completion_tokens), ms,
      errorCode: error ? clean(error.code || error.status || 'ERROR') : null };
    fs.appendFileSync(path.join(ctx.userRoot(tenant), 'ai-request-events.jsonl'), JSON.stringify(entry) + '\n', { mode: 0o600 });
  } catch (error) { console.warn('[ai-request-audit] 回执未写入：' + (error.code || 'io')); }
}
module.exports = { observe };
