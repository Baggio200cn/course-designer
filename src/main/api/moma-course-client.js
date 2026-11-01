'use strict';
const { ArkCourseClient } = require('./ark-course-client');
const { postJsonWithRetry } = require('./request-utils');
const { injectBaseline } = require('../agent/platform-baseline');
const { MOMA_BASE_URL } = require('./moma-config');

// Reuse domain methods, but keep the transport independent of Ark-only options.
class MomaCourseClient extends ArkCourseClient {
  constructor({ apiKey, endpointId, purpose, visionEndpointId }) {
    super({ apiKey, endpointId, baseURL: MOMA_BASE_URL });
    this.purpose = purpose;
    this.visionEndpointId = visionEndpointId || (purpose === 'vision' ? endpointId : '');
  }

  async request(messages, maxTokens, model = this.endpointId) {
    const extraction = this.purpose === 'course_context';
    const body = { model, messages, max_tokens: maxTokens };
    // This gateway/model combination is tested separately; never apply vendor flags to other models.
    if (extraction && model === 'deepseek-v4-pro-fy') {
      body.thinking = { type: 'disabled' };
      body.response_format = { type: 'json_object' };
      body.temperature = 0.1;
    }
    // Keep an explicit output budget. Unsupported parameters must fail visibly,
    // rather than silently retrying without a cost bound. Do not send Ark flags.
    const response = await postJsonWithRetry(`${this.baseURL}/chat/completions`, this.apiKey,
      body, { retries: 0, ...(extraction ? { timeoutMs: 120000, timeoutIncludesBody: true } : {}) });
    if (!response?.choices?.[0]?.message || typeof response.choices[0].message.content !== 'string') {
      throw new Error('MoMA 返回格式与 Chat Completions 文档不一致，需核对接口；未将思考内容当作正文');
    }
    const content = this._noteResponse(response, maxTokens);
    this.lastMeta.model = String(response.model || model);
    this.lastMeta.provider = 'moma';
    if (!content.trim()) throw new Error(`MoMA 返回正文为空（模型 ${model}；finish_reason=${this.lastMeta.finishReason || 'unknown'}；输出 ${this.lastMeta.tokensOut} tokens，其中推理 ${this.lastMeta.reasoningTokens}；预算 ${maxTokens}）`);
    return content;
  }

  async chatJson({ systemPrompt, userPrompt, maxTokens = 8000 }) {
    return this.request([
      { role: 'system', content: injectBaseline(systemPrompt) },
      { role: 'user', content: userPrompt },
    ], maxTokens);
  }

  async chatVision({ systemPrompt, userPrompt, imageData, imageFormat = 'png', maxTokens = 800 }) {
    if (!this.visionEndpointId) throw new Error('MoMA 图片理解模型未配置');
    if (!imageData) throw new Error('chatVision: imageData 必填');
    const url = String(imageData).startsWith('data:') ? imageData : `data:image/${imageFormat};base64,${imageData}`;
    return this.request([
      { role: 'system', content: injectBaseline(systemPrompt) },
      { role: 'user', content: [{ type: 'text', text: userPrompt }, { type: 'image_url', image_url: { url } }] },
    ], maxTokens, this.visionEndpointId);
  }
}
module.exports = { MomaCourseClient };
