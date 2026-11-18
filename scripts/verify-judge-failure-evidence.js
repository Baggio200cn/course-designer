'use strict';
// Offline regression: rejected responses remain inspectable, never become a passing result.
const assert = require('assert/strict');
const context = require('./evals/context');
const original = context.gradeCtxOf;
context.gradeCtxOf = () => ({ notebook: {}, design: { keyPoints: ['副作用'] }, pages: [], lecture: { finalScript: '实际讲稿正文，用于检验引用是否存在。' } });
const judge = require('./evals/judge');
const sample = { case: { id: 'receipt-test', product: 'lecture', course: 'clean', lesson: 4 }, artifact: { content: {} } };
async function main() {
  const client = { apiKey: 'SECRET_MUST_NOT_SERIALIZE', lastMeta: {},
    async chatJson() { this.lastMeta = { finishReason: 'stop', model: 'test-model', tokensIn: 3, tokensOut: 2, apiKey: 'SECRET_MUST_NOT_SERIALIZE' }; return '{invalid JSON'; } };
  await assert.rejects(() => judge.judgeCall(client, sample, { group: 'design', onlyId: 'J-readable' }), error => {
    assert.equal(error.instrument, true);
    assert.equal(error.judgeEvidence.attempts.length, 2);
    assert.equal(error.judgeEvidence.attempts[0].raw, '{invalid JSON');
    assert.equal(error.judgeEvidence.attempts[1].responseModel, 'test-model');
    assert.match(error.judgeEvidence.attempts[1].request.user, /程序拒绝上次回复/);
    assert(!JSON.stringify(error.judgeEvidence).includes('SECRET_MUST_NOT_SERIALIZE'));
    return true;
  });
  let calls = 0;
  let deniedCalls = 0;
  await assert.rejects(() => judge.judgeCall({ async chatJson() {
    deniedCalls++; throw Object.assign(new Error('MoMA denied'), { status: 403, retryable: false });
  } }, sample, { group: 'design', onlyId: 'J-readable' }), error => {
    assert.equal(deniedCalls, 1);
    assert.equal(error.judgeEvidence.attempts.length, 1);
    return true;
  });
  let retryCalls = 0;
  const recovered = await judge.judgeCall({ async chatJson() { return ++retryCalls === 1 ? '{bad' : '{"J-readable":{"checks":[]}}'; } }, sample, { group: 'design', onlyId: 'J-readable' });
  assert.equal(recovered.items[0].pass, true);
  assert.equal(recovered.trace.rejectedAttempts[0].raw, '{bad');
  assert.match(recovered.trace.request.user, /程序拒绝上次回复/);
  const transport = { async chatJson() { calls++; throw new Error('offline transport failure'); } };
  await assert.rejects(() => judge.judgeCall(transport, sample, { group: 'design', onlyId: 'J-readable' }), error => {
    assert.equal(calls, 2);
    assert.equal(error.judgeEvidence.attempts[0].raw, '');
    assert.equal(error.judgeEvidence.attempts[0].tokensIn, 0);
    return true;
  });
  const badQuote = JSON.stringify({ 'J-coverage': { checks: [{ point: '副作用', covered: true, quotes: ['这句引用从未出现在正文中', '第二句虚构引用也不在正文中'] }] } });
  await assert.rejects(() => judge.judgeCall({ async chatJson() { return badQuote; } }, sample, { group: 'design', onlyId: 'J-coverage' }), error => {
    assert.match(error.message, /讲稿覆盖引用不在正文/);
    assert.equal(error.judgeEvidence.attempts[0].raw, badQuote);
    assert.equal(error.judgeEvidence.attempts.length, 2);
    return true;
  });
  // Each concurrent criterion settles before failure is persisted. Extraction failures also survive.
  const failing = { fork() { return { async chatJson() { await new Promise(resolve => setTimeout(resolve, 5)); throw new Error('known offline failure'); } }; }, async chatJson() { throw new Error('known extraction failure'); } };
  await assert.rejects(() => judge.judgeOne(failing, structuredClone(sample)), error => {
    assert.equal(error.judgeEvidence.failures.length, judge.judgeCalls('lecture').length);
    assert.deepEqual(error.judgeEvidence.completedParts, []);
    assert.equal(error.items, undefined);
    assert(error.judgeEvidence.failures.some(x => x.criterion === 'J-readable' && x.evidence.attempts.length === 2));
    return true;
  });
  const mixed = { async chatJson({ userPrompt }) {
    if (userPrompt.endsWith('请输出 JSON：{"J-readable": {…}}')) return '{"J-readable":{"checks":[]}}';
    throw new Error('other criteria unavailable');
  } };
  await assert.rejects(() => judge.judgeOne(mixed, structuredClone(sample)), error => {
    assert.equal(error.judgeEvidence.completedParts.length, 1);
    assert.equal(error.judgeEvidence.completedParts[0].items[0].id, 'J-readable');
    assert.equal(error.items, undefined, 'partial successes must not count as a completed judge');
    return true;
  });
  console.log('PASS: rejected raw replies, retry prompts, metadata allowlist, transport failures and concurrent failure receipts');
}
main().finally(() => { context.gradeCtxOf = original; }).catch(error => { console.error(error); process.exitCode = 1; });
