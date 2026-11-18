'use strict';
const { ArkCourseClient } = require('./ark-course-client');
const { postJsonWithRetry } = require('./request-utils');
const { injectBaseline } = require('../agent/platform-baseline');
const { MOMA_BASE_URL } = require('./moma-config');

function responseFailure(message) {
  const error = new Error(message);
  error.retryable = false;
  return error;
}

// Reuse domain methods, but keep the transport independent of Ark-only options.
class MomaCourseClient extends ArkCourseClient {
  constructor({ apiKey, endpointId, purpose, visionEndpointId }) {
    super({ apiKey, endpointId, baseURL: MOMA_BASE_URL });
    Object.defineProperty(this, 'provider', { value: 'moma', enumerable: true });
    this.purpose = purpose;
    this.visionEndpointId = visionEndpointId || (purpose === 'vision' ? endpointId : '');
  }

  async request(messages, maxTokens, model = this.endpointId, options = {}) {
    // Check before transport even if a caller mutated the inherited baseURL.
    if (this.baseURL !== MOMA_BASE_URL) throw responseFailure('[MOMA_DESTINATION] MoMA 任务的请求地址已变化，本次已阻止发送。');
    const extraction = this.purpose === 'course_context';
    const schedule = this.purpose === 'schedule';
    const structured = extraction || schedule;
    const visual = this.purpose === 'visual_world';
    const body = { model, messages, max_tokens: maxTokens };
    // MoMA DeepSeek visual trial: low effort still returned reasoning tokens; scope only this tested model/purpose.
    if (!options.disableThinking && (visual || this.purpose === 'micro_planner') && model === 'deepseek-v4-pro-fy') body.reasoning_effort = 'low';
    // CWC design diagnostic: this gateway accepts low and still reports reasoning tokens.
    // Bound generation thinking at the shared adapter; the independent judge is unchanged.
    if (model === 'kimi-k3' && this.purpose !== 'judge' && !visual) body.reasoning_effort = 'low';
    // MoMA kimi-k3 rejects caller temperatures (e.g. reference analysis uses 0.2).
    // Omit the optional sampling knob for this exact gateway model; retain its default.
    if (model !== 'kimi-k3' && Number.isFinite(options.temperature)) body.temperature = options.temperature;
    if (options.responseFormat === true || options.responseFormat === 'json_object') body.response_format = { type: 'json_object' };
    if (options.disableThinking && model === 'deepseek-v4-pro-fy') body.thinking = { type: 'disabled' };
    // This gateway/model combination is tested separately; never apply vendor flags to other models.
    if (structured && model === 'deepseek-v4-pro-fy') {
      body.thinking = { type: 'disabled' };
      body.response_format = { type: 'json_object' };
      body.temperature = 0.1;
    }
    // Keep an explicit output budget. Unsupported parameters must fail visibly,
    // rather than silently retrying without a cost bound. Do not send Ark flags.
    let response;
    try {
      response = await postJsonWithRetry(`${this.baseURL}/chat/completions`, this.apiKey,
        body, { retries: 0, timeoutMs: structured ? 120000 : visual ? 240000 : 300000, timeoutIncludesBody: true });
    } catch (error) {
      if (error.code === 'GENERATION_CANCELLED') throw error;
      error.message = `[MOMA_UPSTREAM] MoMA 模型 ${model} 调用未完成；请检查模型服务后再继续，批量不自动重试。${error.message}`;
      error.retryable = false;
      throw error;
    }
    if (!response?.choices?.[0]?.message || typeof response.choices[0].message.content !== 'string') {
      throw responseFailure('[MOMA_RESPONSE] MoMA 返回格式与 Chat Completions 文档不一致，需核对接口；未将思考内容当作正文');
    }
    const content = this._noteResponse(response, maxTokens);
    this.lastMeta.model = String(response.model || model);
    this.lastMeta.provider = 'moma';
    if (this.lastMeta.finishReason === 'length') throw responseFailure(`[MOMA_TRUNCATED] MoMA 输出被截断（${model}；正文 ${content.length} 字；输出 ${this.lastMeta.tokensOut} tokens，其中推理 ${this.lastMeta.reasoningTokens}；预算 ${maxTokens}）；本次回复不作为完整产物使用，请调整任务或模型配置`);
    if (!content.trim()) throw responseFailure(`[MOMA_RESPONSE] MoMA 返回正文为空（模型 ${model}；finish_reason=${this.lastMeta.finishReason || 'unknown'}；输出 ${this.lastMeta.tokensOut} tokens，其中推理 ${this.lastMeta.reasoningTokens}；预算 ${maxTokens}）`);
    return content;
  }

  async chatJson({ systemPrompt, userPrompt, maxTokens = 8000, temperature, responseFormat, disableThinking }) {
    return this.request([
      { role: 'system', content: injectBaseline(systemPrompt) },
      { role: 'user', content: userPrompt },
    ], maxTokens, this.endpointId, { temperature, responseFormat, disableThinking });
  }

  async chatVision({ systemPrompt, userPrompt, imageData, imageDataList, imageFormat = 'png', maxTokens = 800 }) {
    if (!this.visionEndpointId) throw new Error('MoMA 图片理解模型未配置');
    const images = (Array.isArray(imageDataList) && imageDataList.length ? imageDataList : [imageData]).filter(Boolean).slice(0, 6);
    if (!images.length) throw new Error('chatVision: imageData 必填');
    const imageParts = images.map(value => ({ type: 'image_url', image_url: { url: String(value).startsWith('data:') ? value : `data:image/${imageFormat};base64,${value}` } }));
    return this.request([
      { role: 'system', content: injectBaseline(systemPrompt) },
      { role: 'user', content: [{ type: 'text', text: userPrompt }, ...imageParts] },
    ], maxTokens, this.visionEndpointId);
  }
}
module.exports = { MomaCourseClient };
