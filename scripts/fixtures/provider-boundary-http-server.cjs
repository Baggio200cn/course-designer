'use strict';
// Synthetic transport only: load the real server, boot hook, tenant context and clients.
const fs = require('node:fs');
const path = require('node:path');
global.fetch = async (url, options = {}) => {
  const destination = new URL(String(url));
  if (!['ark.cn-beijing.volces.com', 'www.mobileopentokenaccess.com'].includes(destination.hostname)) throw Error('Unexpected fixture network destination');
  fs.appendFileSync(path.join(process.env.YUKE_DATA_ROOT, 'mock-calls.jsonl'), JSON.stringify({ host: destination.hostname }) + '\n');
  return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
};
require('../../src/server/server');
const shim = require('../../src/server/electron-shim');
const context = require('../../src/server/context');
shim.handlers.set('fixture:providerSetup', async (_event, payload) => {
  const db = shim.dbFor(context.currentUserId());
  for (const [key, value] of Object.entries({ ai_provider: payload.provider, ark: 'fixture-ark-secret', ark_endpoint_text: 'ep-fixture', moma: 'fixture-moma-secret', moma_model_text: 'kimi-k3' })) await db.saveApiKey(key, value);
  return { bootHookInstalled: typeof global.__yukeSelectedProvider === 'function' };
});
shim.handlers.set('fixture:providerRequest', async (_event, payload) => {
  const selected = await global.__yukeSelectedProvider();
  try {
    let client;
    if (payload.opposite) {
      const provider = selected === 'moma' ? 'ark' : 'moma';
      const Client = provider === 'ark' ? require('../../src/main/api/ark-course-client').ArkCourseClient : require('../../src/main/api/moma-course-client').MomaCourseClient;
      client = new Client({ apiKey: 'fixture-direct-secret', endpointId: provider === 'ark' ? 'ep-fixture' : 'kimi-k3' });
    } else {
      const factory = require('../../src/main/api/provider-config');
      client = factory.createAiClientByConfig(await factory.resolveProviderConfig({ db: shim.dbFor(context.currentUserId()), payload }));
    }
    const result = await client.chatJson({ systemPrompt: 'Synthetic integration test', userPrompt: '{}', maxTokens: 32 });
    return { selected, result };
  } catch (error) { return { selected, code: error.code, retryable: error.retryable, noRetry: error.noRetry }; }
});
