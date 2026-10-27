'use strict';
const { ArkCourseClient } = require('./ark-course-client');
const { postJsonWithRetry } = require('./request-utils');
const { injectBaseline } = require('../agent/platform-baseline');
const { MOMA_BASE_URL } = require('./moma-config');

// Reuse domain methods, but keep the transport independent of Ark-only options.
class MomaCourseClient extends ArkCourseClient {
  constructor({ apiKey, endpointId, purpose }) {
    super({ apiKey, endpointId, baseURL: MOMA_BASE_URL });
    this.purpose = purpose;
  }

  async request(messages, maxTokens) {
    // Keep an explicit output budget. Unsupported parameters must fail visibly,
    // rather than silently retrying without a cost bound. Do not send Ark flags.
    const response = await postJsonWithRetry(`${this.baseURL}/chat/completions`, this.apiKey,
      { model: this.endpointId, messages, max_tokens: maxTokens }, { retries: 0 });
    if (!response?.choices?.[0]?.message || typeof response.choices[0].message.content !== 'string') {
      throw new Error('MoMA 返回格式与 Chat Completions 文档不一致，需核对接口；未将思考内容当作正文');
    }
    const content = this._noteResponse(response, maxTokens);
    this.lastMeta.model = String(response.model || this.endpointId);
    this.lastMeta.provider = 'moma';
    if (!content.trim()) throw new Error('MoMA 返回正文为空');
    return content;
  }

  async chatJson({ systemPrompt, userPrompt, maxTokens = 8000 }) {
    return this.request([
      { role: 'system', content: injectBaseline(systemPrompt) },
      { role: 'user', content: userPrompt },
    ], maxTokens);
  }

  async chatVision({ systemPrompt, userPrompt, imageData, imageFormat = 'png', maxTokens = 800 }) {
    if (!imageData) throw new Error('chatVision: imageData 必填');
    const url = String(imageData).startsWith('data:') ? imageData : `data:image/${imageFormat};base64,${imageData}`;
    return this.request([
      { role: 'system', content: injectBaseline(systemPrompt) },
      { role: 'user', content: [{ type: 'text', text: userPrompt }, { type: 'image_url', image_url: { url } }] },
    ], maxTokens);
  }
}
module.exports = { MomaCourseClient };
