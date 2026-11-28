'use strict';
const { postJsonWithRetry } = require('./request-utils');
const { injectBaseline } = require('../agent/platform-baseline');

// Keep the native assistant message intact between tool turns, including reasoning_content.
// Only the harness sees it; public conversations never expose reasoning or credentials.
async function chatAgent(client, { messages, tools, toolChoice = 'auto', maxTokens, timeoutMs, signal, jsonObject = false }) {
  const momaBase = require('./moma-config').MOMA_BASE_URL;
  const provider = client.provider || (client.baseURL === momaBase ? 'moma' : 'ark');
  const moma = provider === 'moma';
  if (moma && client.baseURL !== momaBase) throw Object.assign(new Error('MoMA 助手的请求地址已变化，本次已阻止发送。'), { retryable: false });
  await require('./provider-boundary').assertDestination(`${client.baseURL}/chat/completions`, provider);
  const body = { model: client.endpointId, messages: messages.map((m, i) => i === 0 && m.role === 'system'
    ? { ...m, content: injectBaseline(m.content) } : m), ...(jsonObject ? {response_format:{type:'json_object'}} : {tools,tool_choice:toolChoice}), max_tokens: maxTokens };
  if (moma && ['kimi-k3', 'deepseek-v4-pro-fy'].includes(client.endpointId)) body.reasoning_effort = 'low';
  else if (!moma && client.reasoningEffort) body.reasoning_effort = client.reasoningEffort;
  let response;
  try {
    response = await postJsonWithRetry(`${client.baseURL}/chat/completions`, client.apiKey, body,
      { retries: 0, expectedProvider: provider, timeoutMs, timeoutIncludesBody: true, signal });
  } catch (error) { if (moma) error.retryable = false; throw error; }
  client._noteResponse(response, maxTokens);
  client.lastMeta.provider = moma ? 'moma' : 'ark';
  client.lastMeta.model = String(response.model || client.endpointId);
  const message = response.choices?.[0]?.message;
  if (client.lastMeta.finishReason === 'length') throw Object.assign(new Error('助手回复达到本轮输出上限，未覆盖已有草稿；请缩小修改范围'),{code:'AGENT_OUTPUT_LIMIT'});
  if (!message || (!message.content?.trim() && !message.tool_calls?.length)) throw Object.assign(new Error('助手没有返回正文或工具请求，已有对话与草稿保留'),{code:'AGENT_EMPTY_REPLY'});
  if (message.tool_calls && (!Array.isArray(message.tool_calls) || message.tool_calls.length > 10)) throw new Error('助手工具请求格式不正确');
  return message;
}
module.exports = { chatAgent };
