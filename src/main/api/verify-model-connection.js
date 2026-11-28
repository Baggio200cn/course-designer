'use strict';

const { AsyncLocalStorage } = require('node:async_hooks');
const { MOMA_BASE_URL } = require('./moma-config');
const { postJsonWithRetry } = require('./request-utils');

// Only this fixed, single text probe may target a saved profile before activation.
const verification = new AsyncLocalStorage();
async function verifyModelConnection(db, provider) {
  if (!['ark','moma'].includes(provider)) throw Error('请选择要验证的服务商');
  const endpointId = await db.getApiKey(provider === 'ark' ? 'ark_endpoint_text' : 'moma_model_text');
  const key = await db.getApiKey(provider);
  if (!key || !endpointId) throw Error('请先保存此服务商的 API Key 和默认文本接入点');
  const base = provider === 'ark' ? 'https://ark.cn-beijing.volces.com/api/v3' : MOMA_BASE_URL;
  const reply = await verification.run(provider, () => postJsonWithRetry(base + '/chat/completions', key,
    {model:endpointId, messages:[{role:'user',content:'只回答 OK。'}], max_tokens:256},
    {expectedProvider:provider, retries:0, timeoutMs:45000, purpose:'verify_connection'}));
  if (!reply?.choices?.[0]?.message?.content?.trim()) throw Error('服务商已响应，未返回可读的测试文本');
  return {provider,endpointId,verifiedAt:new Date().toISOString()};
}
module.exports = { verifyModelConnection, verificationProvider:()=>verification.getStore() };
