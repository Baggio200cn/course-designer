'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-request-audit-'));
process.env.YUKE_DATA_ROOT = root;
const ctx = require('../src/server/context');
const { postJsonWithRetry } = require('../src/main/api/request-utils');
const originalFetch = global.fetch;
let status = 200;
global.fetch = async () => new Response(JSON.stringify(status === 200
  ? { request_id: 'body-id', usage: { prompt_tokens: 12, completion_tokens: 8 }, choices: [{ message: { content: 'PRIVATE RESULT' } }] }
  : { error: { message: 'Forbidden, TraceID: gateway-test-42', request_id: 'error-body-id' } }), { status, headers: { 'x-request-id': 'header-id' } });
(async () => {
  try {
    await ctx.runAs({ userId: 'teacher-fixture', scope: { channel: 'test:audit', jobId: 7, lessonNumber: 2 } }, async () => {
      await postJsonWithRetry('https://www.mobileopentokenaccess.com/maas/ai/test', 'PRIVATE KEY', { model: 'model-test', messages: ['PRIVATE SOURCE'], max_tokens: 800 }, { retries: 0, purpose: 'course_context' });
      status = 403;
      await assert.rejects(postJsonWithRetry('https://ark.cn-beijing.volces.com/api/v3/test', 'PRIVATE KEY', { model: 'model-test' }, { retries: 0 }));
    });
    const raw = fs.readFileSync(path.join(root, 'users/teacher-fixture/ai-request-events.jsonl'), 'utf8');
    const rows = raw.trim().split('\n').map(JSON.parse);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => [row.provider, row.httpStatus]), [['moma', 200], ['ark', 403]]);
    assert.equal(rows[0].headerRequestId, 'header-id');
    assert.equal(rows[0].bodyRequestId, 'body-id');
    assert.equal(rows[0].jobId, 7);
    assert.equal(rows[0].lessonNumber, 2);
    assert.equal(rows[0].tokensIn, 12);
    assert.equal(rows[1].tokensIn, null);
    assert.equal(rows[1].gatewayTraceId, 'gateway-test-42');
    assert.equal(rows[0].purpose, 'course_context');
    assert.equal(rows[0].outputTokenLimit, 800);
    assert(rows[0].requestBytes > 0);
    assert.equal(rows[0].credentialFingerprint, rows[1].credentialFingerprint);
    assert(!raw.includes('PRIVATE'));
    let attempts = 0;
    global.fetch = async () => {
      if (++attempts === 1) return new Response('{"error":{"message":"unavailable"}}', { status: 500, headers: { 'x-request-id': 'old-header' } });
      throw new Error('fetch failed');
    };
    await ctx.runAs({ userId: 'retry-fixture', scope: { channel: 'test:retry' } }, async () => {
      await assert.rejects(postJsonWithRetry('https://ark.cn-beijing.volces.com/api/v3/test', 'PRIVATE KEY', { model: 'test' }, { retries: 1, backoffMs: 1 }));
    });
    const retried = fs.readFileSync(path.join(root, 'users/retry-fixture/ai-request-events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(retried.length, 2);
    assert.deepEqual(retried.map(row => row.attempt), [1, 2]);
    assert.equal(retried[0].httpStatus, 500);
    assert.equal(retried[1].httpStatus, null);
    assert.equal(retried[1].headerRequestId, null, 'network failure must not inherit prior HTTP response metadata');
    console.log('PASS actual transport receipts: destination/provider/status/header and body IDs/tokens/job, with no keys, source or response content.');
  } finally { global.fetch = originalFetch; fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
