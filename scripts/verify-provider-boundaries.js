'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-provider-boundary-'));
process.env.YUKE_DATA_ROOT = root;
const ctx = require('../src/server/context');
const boundary = require('../src/main/api/provider-boundary');
const { postJsonWithRetry } = require('../src/main/api/request-utils');
const { ArkCourseClient } = require('../src/main/api/ark-course-client');
const { MomaCourseClient } = require('../src/main/api/moma-course-client');
const { MOMA_BASE_URL } = require('../src/main/api/moma-config');
const { stopsBatch } = require('../src/shared/ai-failure-policy');
const ARK = 'https://ark.cn-beijing.volces.com/api/v3';
const savedFetch = global.fetch, savedProvider = global.__yukeSelectedProvider, savedQuota = global.__yukeQuotaGate;
const calls = []; let quota = 0, status = 200;
global.__yukeSelectedProvider = async () => ctx.current()?.selected ?? null;
global.__yukeQuotaGate = async () => { quota++; };
global.fetch = async (url, options) => {
  calls.push({ url: String(url), redirect: options.redirect, model: JSON.parse(options.body || "{}").model });
  return new Response(JSON.stringify(status === 200 ? { usage: { prompt_tokens: 2, completion_tokens: 1 },
    choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }] } : { error: { message: 'declined' } }), { status });
};
const run = (selected, fn) => ctx.runAs({ userId: 'synthetic-' + (selected || 'missing'), selected,
  scope: { channel: 'test:provider-boundary', jobId: 7 } }, fn);
async function blocked(selected, fn, code = 'PROVIDER_ROUTE_BLOCKED') {
  const before = calls.length, quotaBefore = quota;
  await run(selected, () => assert.rejects(fn, error => {
    assert.equal(error.code, code); assert.equal(error.retryable, false); assert(stopsBatch(error)); return true;
  }));
  assert.equal(calls.length, before, 'blocked route must never reach fetch');
  assert.equal(quota, quotaBefore, 'blocked route must stop before quota accounting');
}
(async () => {
  try {
    for (const [selected, base] of [['ark', ARK], ['moma', MOMA_BASE_URL]]) {
      await run(selected, () => postJsonWithRetry(base + '/chat/completions', 'SYNTHETIC_PRIVATE_KEY', { model: 'fixture' }, { retries: 0, expectedProvider: selected }));
      assert.equal(calls.at(-1).redirect, 'error');
    }
    await run('ark', async () => {
      const {resolveProviderConfig, createAiClientByConfig} = require('../src/main/api/provider-config');
      const saved = {ai_provider:'ark', ark:'SYNTHETIC_PRIVATE_KEY', ark_endpoint_text:'ep-default',
        ark_endpoint_lecture_formal:'ep-formal', ark_endpoint_purpose_vision:'ep-vision'};
      const db = {getApiKey: async key => saved[key]};
      for (const purpose of ['course_context','schedule','teaching_text','micro_planner','visual_world']) {
        assert.equal((await resolveProviderConfig({db,purpose})).endpointId,'ep-default');
        saved['ark_endpoint_purpose_'+purpose] = 'ep-' + purpose;
        const client = createAiClientByConfig(await resolveProviderConfig({db,purpose}));
        await client.chatJson({systemPrompt:'fixture',userPrompt:'fixture'});
        assert.equal(calls.at(-1).model,'ep-'+purpose);
        assert.equal(calls.at(-1).url,ARK+'/chat/completions');
      }
      const formal = createAiClientByConfig(await resolveProviderConfig({db,purpose:'lecture_formal'}));
      await formal.chatJson({systemPrompt:'fixture',userPrompt:'fixture'});
      assert.equal(calls.at(-1).model,'ep-formal');
      await formal.chatVision({systemPrompt:'fixture',userPrompt:'fixture',imageData:'YQ=='});
      assert.equal(calls.at(-1).model,'ep-vision');
      delete saved.ark_endpoint_purpose_vision;
      const legacy = createAiClientByConfig(await resolveProviderConfig({db,purpose:'teaching_text'}));
      await legacy.chatVision({systemPrompt:'fixture',userPrompt:'fixture',imageData:'YQ=='});
      assert.equal(calls.at(-1).model,'ep-default');
    });
    await blocked('moma', () => postJsonWithRetry(ARK + '/chat/completions', 'SYNTHETIC_PRIVATE_KEY', {}, { retries: 2 }));
    await blocked('ark', () => postJsonWithRetry(MOMA_BASE_URL + '/chat/completions', 'SYNTHETIC_PRIVATE_KEY', {}, { retries: 2 }));
    await blocked('', () => postJsonWithRetry(ARK + '/chat/completions', 'SYNTHETIC_PRIVATE_KEY', {}), 'PROVIDER_NOT_CONFIGURED');
    const ark = new ArkCourseClient({ apiKey: 'SYNTHETIC_PRIVATE_KEY', endpointId: 'ep-fixture' });
    const moma = new MomaCourseClient({ apiKey: 'SYNTHETIC_PRIVATE_KEY', endpointId: 'fixture', purpose: 'text' });
    await blocked('moma', () => ark.chatJson({ systemPrompt: 'fixture', userPrompt: 'fixture' }));
    await blocked('ark', () => moma.chatJson({ systemPrompt: 'fixture', userPrompt: 'fixture' }));
    ark.baseURL = MOMA_BASE_URL;
    assert.equal(ark.provider, 'ark');
    await blocked('ark', () => ark.chatAgent({ messages: [], maxTokens: 10 }));
    await blocked('ark', () => ark.chatVision({ systemPrompt: 'fixture', userPrompt: 'fixture', imageData: 'YQ==' }));
    await blocked('ark', () => boundary.fetchModel(MOMA_BASE_URL + '/videos/id', { headers: { Authorization: 'Bearer SYNTHETIC_PRIVATE_KEY' } }, 'moma'));
    await blocked('moma', () => boundary.fetchModel(ARK + '/contents/generations/tasks/id', {}, 'ark'));
    for (const url of ['https://www.mobileopentokenaccess.com.evil.test/maas/ai/test', 'http://ark.cn-beijing.volces.com/api/v3/test',
      'https://user@ark.cn-beijing.volces.com/api/v3/test', 'https://unknown.invalid/api/v3/test']) {
      await blocked('ark', () => postJsonWithRetry(url, 'SYNTHETIC_PRIVATE_KEY', {}, { expectedProvider: 'ark' }));
    }
    await blocked('moma', () => require('../src/main/api/volc-voice-clone').synthesizeVoice({ apiKey: 'SYNTHETIC_PRIVATE_KEY', speakerId: 'fixture', text: 'fixture' }));
    status = 403;
    const before403 = calls.length;
    await run('moma', () => assert.rejects(moma.chatJson({ systemPrompt: 'fixture', userPrompt: 'fixture' })));
    assert.equal(calls.length, before403 + 1); assert.equal(boundary.providerOf(calls.at(-1).url), 'moma');
    status = 200;
    await Promise.all(['ark', 'moma'].map(selected => run(selected, async () => {
      await new Promise(resolve => setTimeout(resolve, selected === 'ark' ? 4 : 1));
      await postJsonWithRetry((selected === 'ark' ? ARK : MOMA_BASE_URL) + '/chat/completions', 'SYNTHETIC_PRIVATE_KEY', {}, { expectedProvider: selected });
    })));
    const rows = fs.readdirSync(path.join(root, 'users')).flatMap(user => {
      const file = path.join(root, 'users', user, 'ai-request-events.jsonl');
      return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse) : [];
    });
    assert(rows.some(row => row.status === 'blocked' && row.expectedProvider === 'ark' && row.provider === 'moma'));
    assert(rows.some(row => row.status === 'blocked' && row.expectedProvider === 'moma' && row.provider === 'ark'));
    assert(rows.some(row => row.status === 'blocked' && row.targetHost === 'openspeech.bytedance.com' && row.provider === 'ark'));
    assert(rows.filter(row => row.status === 'blocked').every(row => row.httpStatus == null));
    assert(!JSON.stringify(rows).includes('SYNTHETIC_PRIVATE_KEY'));
    console.log('PASS bidirectional boundary: saved account beats direct clients, stale URLs, JSON/vision/tools/video/voice, missing config, spoofed destinations, 403 single call, concurrent isolation, blocked receipts; no real model calls.');
  } finally {
    global.fetch = savedFetch; global.__yukeSelectedProvider = savedProvider; global.__yukeQuotaGate = savedQuota;
    if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw Error('Unexpected test directory');
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
