'use strict';
const assert = require('node:assert/strict');
const transport = require.resolve('../src/main/api/request-utils');
const calls = [];
let response;
require.cache[transport] = { id: transport, filename: transport, loaded: true, exports: {
  postJsonWithRetry: async (...args) => { calls.push(args); return response; },
} };
const { resolveProviderConfig, createAiClientByConfig } = require('../src/main/api/provider-config');
const { makeMomaJudgeClient } = require('./evals/moma-judge-client');
const values = { ark: 'ark-secret', ark_endpoint_text: 'ep-original', moma: 'moma-secret',
  moma_model_text: 'kimi-k3', moma_model_vision: 'DoubaoSeed20Lite-auto-c',
  moma_model_judge: 'deepseek-v4-pro-fy', moma_judge_key: 'judge-secret' };
const db = { getApiKey: async key => values[key] };
(async () => {
  assert.equal((await resolveProviderConfig({ db })).endpointId, 'ep-original');
  const config = await resolveProviderConfig({ db, payload: { provider: 'moma' } });
  assert.equal(config.endpointId, 'kimi-k3');
  assert.equal(config.apiKey, 'moma-secret');
  const client = createAiClientByConfig(config);
  response = { model: 'kimi-k3', choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 8, completion_tokens: 10 } };
  assert.equal(await client.chatJson({ systemPrompt: 'JSON', userPrompt: 'test' }), '{"ok":true}');
  assert.equal(calls[0][0], 'https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1/chat/completions');
  assert.equal(calls[0][1], 'moma-secret');
  assert.deepEqual(Object.keys(calls[0][2]).sort(), ['max_tokens', 'messages', 'model']);
  assert.equal(calls[0][2].max_tokens, 8000);
  assert.equal(client.lastMeta.tokensIn, 8);
  const judge = await makeMomaJudgeClient({ db, generationModel: 'kimi-k3' });
  assert.equal(judge.endpointId, 'deepseek-v4-pro-fy');
  const legacy = await resolveProviderConfig({ db, payload: { provider: 'moma', model: 'deepseek-v4-pro' }, purpose: 'judge' });
  assert.equal(legacy.endpointId, 'deepseek-v4-pro-fy');
  assert.equal(judge.apiKey, 'judge-secret');
  assert.notEqual(judge.fork(), judge);
  await assert.rejects(makeMomaJudgeClient({ db, generationModel: 'deepseek-v4-pro-fy' }), /相同/);
  await assert.rejects(makeMomaJudgeClient({ db }), /生成模型/);
  await assert.rejects(resolveProviderConfig({ db: { getApiKey: async key => key === 'ark' ? 'ark-secret' : '' }, payload: { provider: 'moma' } }), /MoMA/);
  values.ai_provider = 'moma';
  const selected = await resolveProviderConfig({ db, payload: { provider: 'ark', endpointId: 'ep-legacy', apiKey: 'legacy-key' } });
  assert.equal(selected.endpointId, 'kimi-k3');
  assert.equal(selected.apiKey, 'moma-secret');
  assert.equal(selected.visionEndpointId, 'DoubaoSeed20Lite-auto-c');
  const extraction = await resolveProviderConfig({ db, purpose: 'course_context' });
  assert.equal(extraction.endpointId, 'deepseek-v4-pro-fy');
  assert.equal(extraction.apiKey, 'moma-secret');
  await createAiClientByConfig(extraction).chatJson({ systemPrompt: 'extract', userPrompt: 'file', maxTokens: 6000 });
  assert.deepEqual(calls.at(-1)[2].thinking, { type: 'disabled' });
  assert.equal(calls.at(-1)[3].timeoutIncludesBody, true);
  assert.equal(calls.at(-1)[3].timeoutMs, 120000);
  assert.equal(calls.at(-1)[3].retries, 0);
  values.moma_model_course_context = 'custom-extractor';
  const custom = await resolveProviderConfig({ db, purpose: 'course_context' });
  assert.equal(custom.endpointId, 'custom-extractor');
  await createAiClientByConfig(custom).chatJson({ systemPrompt: 'extract', userPrompt: 'file' });
  assert.equal(calls.at(-1)[2].thinking, undefined);
  assert.equal((await resolveProviderConfig({ db, purpose: 'lecture_formal' })).endpointId, 'kimi-k3');
  assert.equal((await resolveProviderConfig({ db, purpose: 'judge' })).endpointId, 'deepseek-v4-pro-fy');
  assert.equal((await require('../src/main/api/ark-embedding-client').resolveEmbeddingConfig(db)).enabled, false);
  response = { model: 'vision', choices: [{ message: { content: 'red' } }] };
  await createAiClientByConfig(selected).chatVision({ systemPrompt: 'read image', userPrompt: 'color', imageData: 'abc' });
  assert.equal(calls.at(-1)[2].model, 'DoubaoSeed20Lite-auto-c');
  delete values.ai_provider;
  response = { output: [{ type: 'reasoning', summary: [{ text: 'not an answer' }] }] };
  await assert.rejects(client.chatJson({ systemPrompt: 'JSON', userPrompt: 'test' }), /格式/);
  response = { choices: [{ message: { content: '', reasoning_content: 'thinking' } }] };
  await assert.rejects(client.chatJson({ systemPrompt: 'JSON', userPrompt: 'test' }), /为空/);
  console.log('MoMA config/transport/isolation/failure checks passed (mock transport; live API not tested)');
})().catch(error => { console.error(error); process.exitCode = 1; });
