'use strict';
/**
 * ark-embedding-client.js — 火山方舟多模态向量化（doubao-embedding-vision）客户端（2026-09-08）
 *
 * 用途：素材段落 / 检索查询 → 1024 维向量，做「关键词 + 向量」混合检索（textbook-retrieval.service）。
 * 不是生成模型：不发 reasoning_effort，不走 ai-routing。
 *
 * 端点解析（全局默认，老师不用配）：settings `ark_endpoint_embedding` → env YUKE_ARK_EMBED_ENDPOINT → 内置默认。
 * 请求走 request-utils.postJsonWithRetry（全局闸门 / 重试 / 取消 / 记账钩子与其他 AI 调用同一套）。
 * 响应形状容错：{ data: { embedding } } 或 { data: [{ embedding }] }。
 */
const { postJsonWithRetry } = require('./request-utils');

const DEFAULT_EMBED_ENDPOINT = 'ep-m-20260907175121-ssclp';   // doubao-embedding-vision-250615（老师 2026-09-07 在方舟创建）
const BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3';
const MAX_TEXT_CHARS = 4000;   // 单段上限（段落本来 ≤600 字；查询词串很短）

async function resolveEmbeddingConfig(db) {
  if (await require('./provider-selection').selectedProvider(db) === 'moma') {
    return { endpointId: '', apiKey: '', enabled: false, reason: 'MoMA 未配置向量模型，使用关键词检索' };
  }
  const get = async (k) => { try { return db && typeof db.getApiKey === 'function' ? await db.getApiKey(k) : null; } catch (_) { return null; } };
  const endpointId = String((await get('ark_endpoint_embedding')) || process.env.YUKE_ARK_EMBED_ENDPOINT || DEFAULT_EMBED_ENDPOINT).trim();
  const apiKey = String((await get('ark')) || '').trim();
  return { endpointId, apiKey, enabled: process.env.YUKE_VECTOR_RETRIEVAL !== '0' && Boolean(apiKey) && Boolean(endpointId) };
}

function pickEmbedding(res) {
  const d = res && res.data;
  if (d && Array.isArray(d.embedding)) return d.embedding;
  if (Array.isArray(d) && d[0] && Array.isArray(d[0].embedding)) return d[0].embedding;
  if (res && Array.isArray(res.embedding)) return res.embedding;
  return null;
}

class ArkEmbeddingClient {
  constructor({ apiKey, endpointId, baseURL = BASE_URL }) {
    this.apiKey = apiKey; this.endpointId = endpointId; this.baseURL = baseURL;
  }
  /** 一段文本 → 向量 */
  async embedText(text) {
    const t = String(text || '').slice(0, MAX_TEXT_CHARS);
    if (!t.trim()) throw new Error('embedText: 空文本');
    const res = await postJsonWithRetry(`${this.baseURL}/embeddings/multimodal`, this.apiKey, {
      model: this.endpointId,
      input: [{ type: 'text', text: t }],
    }, { retries: 2, timeoutMs: 60000, expectedProvider: 'ark' });
    const v = pickEmbedding(res);
    if (!v || !v.length) throw new Error('向量接口没有返回 embedding（响应形状：' + Object.keys(res || {}).join(',') + '）');
    return v;
  }
  /** 一张图（base64 或 data URL）→ 向量（配图风格图搜图用；本期未接） */
  async embedImage(imageData, imageFormat = 'png') {
    const url = String(imageData).startsWith('data:') ? imageData : `data:image/${imageFormat};base64,${imageData}`;
    const res = await postJsonWithRetry(`${this.baseURL}/embeddings/multimodal`, this.apiKey, {
      model: this.endpointId,
      input: [{ type: 'image_url', image_url: { url } }],
    }, { retries: 2, timeoutMs: 60000, expectedProvider: 'ark' });
    const v = pickEmbedding(res);
    if (!v || !v.length) throw new Error('向量接口没有返回 embedding');
    return v;
  }
  /** 多段文本并行（默认 4 路；上游全局闸门另有 MAX_INFLIGHT=4 硬上限） */
  async embedTexts(texts, { concurrency = 4, onProgress = null } = {}) {
    const out = new Array(texts.length); let cursor = 0; let done = 0;
    async function lane(self) {
      while (cursor < texts.length) {
        const i = cursor++;
        try { out[i] = await self.embedText(texts[i]); } catch (e) { out[i] = null; console.warn('[embed] 第 ' + (i + 1) + ' 段失败：' + e.message); }
        done += 1; if (onProgress) { try { onProgress(done, texts.length); } catch (_) { /* ignore */ } }
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, texts.length) }, () => lane(this)));
    return out;
  }
}

async function createEmbeddingClient(db) {
  const cfg = await resolveEmbeddingConfig(db);
  if (!cfg.enabled) return null;
  return new ArkEmbeddingClient({ apiKey: cfg.apiKey, endpointId: cfg.endpointId });
}

module.exports = { ArkEmbeddingClient, createEmbeddingClient, resolveEmbeddingConfig, pickEmbedding, DEFAULT_EMBED_ENDPOINT };
