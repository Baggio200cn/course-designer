'use strict';
// Read-only provider audit: synthetic settings and local fetch only, never a paid call.
const assert = require('node:assert/strict');
const { resolveProviderConfig, createAiClientByConfig } = require('../src/main/api/provider-config');
const { ArkEmbeddingClient } = require('../src/main/api/ark-embedding-client');
const { MOMA_BASE_URL } = require('../src/main/api/moma-config');
const ctx = require('../src/server/context');
const baseline = process.argv.includes('--prove-baseline');
const originalFetch = global.fetch;
const calls = [];
let content = '{"ok":true}';
global.fetch = async (url, options = {}) => {
  calls.push({ host: new URL(url).hostname, method: options.method || 'GET', model: options.body ? JSON.parse(options.body).model : null });
  return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }],
    data: { embedding: [0.1, 0.2] }, usage: { prompt_tokens: 2, completion_tokens: 2 } }),
  { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const settings = { ai_provider: 'ark', ark: 'synthetic-ark-credential', ark_endpoint_text: 'ep-synthetic-ark',
  moma: 'synthetic-moma-credential', moma_model_text: 'synthetic-moma-model', moma_model_vision: 'synthetic-vision-model' };
const db = { getApiKey: async key => settings[key] };

async function main() {
  const found = [];
  const config = await resolveProviderConfig({ db, payload: { provider: 'moma' } });
  assert.equal(config.provider, 'ark', 'saved provider wins over payload');
  await createAiClientByConfig(config).chatJson({ systemPrompt: 'JSON', userPrompt: 'synthetic', maxTokens: 30 });
  assert.equal(calls.at(-1).host, 'ark.cn-beijing.volces.com');
  async function rejectBeforeTransport(label, makeClient, run) {
    const client = makeClient();
    client.baseURL = MOMA_BASE_URL;
    const before = calls.length;
    let error;
    try { await run(client); } catch (failure) { error = failure; }
    const sent = calls.slice(before);
    if (baseline) found.push({ label, blocked: sent.length === 0 && Boolean(error), requestHosts: sent.map(call => call.host) });
    else {
      assert(error, label + ': expected explicit provider/destination rejection');
      assert.equal(sent.length, 0, label + ': must not contact another provider');
    }
  }
  const makeArk = () => createAiClientByConfig(config);
  await rejectBeforeTransport('Ark text client redirected to MoMA', makeArk,
    client => client.chatJson({ systemPrompt: 'JSON', userPrompt: 'synthetic', maxTokens: 30 }));
  await rejectBeforeTransport('Ark vision client redirected to MoMA', makeArk,
    client => client.chatVision({ systemPrompt: 'JSON', userPrompt: 'synthetic', imageData: 'AA==', maxTokens: 30 }));
  await rejectBeforeTransport('Ark tool conversation redirected to MoMA', makeArk,
    client => client.chatAgent({ messages: [{ role: 'user', content: 'synthetic' }], maxTokens: 30 }));
  await rejectBeforeTransport('Ark embedding client redirected to MoMA',
    () => new ArkEmbeddingClient({ apiKey: settings.ark, endpointId: 'ep-synthetic-embedding' }),
    client => client.embedText('synthetic embedding'));
  const mixed = await ctx.runAs({ userId: 'provider-reverse-audit' }, () => resolveProviderConfig({ db,
    payload: { provider: 'moma', apiKey: settings.moma, endpointId: settings.moma_model_text } }));
  const credentialsIsolated = mixed.apiKey === settings.ark && mixed.endpointId === settings.ark_endpoint_text;
  if (baseline) found.push({ label: 'Account selected Ark ignores other-provider credentials in legacy payload', blocked: credentialsIsolated });
  else assert(credentialsIsolated, 'authenticated Ark must use saved Ark credentials/model, matching MoMA isolation');
  if (!baseline) {
    content = '<!DOCTYPE html><html><body>synthetic fixture</body></html>';
    const { InfographicCardService } = require('../src/main/services/infographic-card.service');
    const cards = new InfographicCardService(db);
    await ctx.runAs({ userId: 'provider-reverse-audit' }, () => cards.generateHtml({
      provider: 'moma', endpointId: settings.moma_model_text, promptFinal: 'synthetic fixture',
    }));
    assert.equal(calls.at(-1).host, 'ark.cn-beijing.volces.com');
    assert.equal(calls.at(-1).model, settings.ark_endpoint_text, 'infographic ignores stale browser model in authenticated account');
  }
  console.log(JSON.stringify({ mode: baseline ? 'baseline-reproduction' : 'regression', checks: baseline ? 5 : 6,
    actualNetworkCalls: 0, transport: 'local mock fetch', ...(baseline ? { findings: found } : { passed: true }) }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { global.fetch = originalFetch; });
