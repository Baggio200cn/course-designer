'use strict';

// Model values transcribed from the user-supplied MoMA API PDFs (2026-10-27).
const MOMA_BASE_URL = 'https://www.mobileopentokenaccess.com/maas/ai/aiFactoryServer/v1/apis/1/v1';
const MOMA_MODELS = Object.freeze({ text: 'kimi-k3', vision: 'DoubaoSeed20Lite-auto-c', judge: 'deepseek-v4-pro-fy' });

async function resolveMomaConfig({ payload = {}, db, purpose }) {
  const slot = purpose === 'micro_planner' ? 'micro_planner' : purpose === 'visual_world' ? 'visual_world' : purpose === 'schedule' ? 'schedule' : purpose === 'course_context' ? 'course_context' : purpose === 'judge' ? 'judge' : purpose === 'vision' ? 'vision' : purpose === 'lecture_formal' ? 'lecture_formal' : 'text';
  const read = async key => String(await db?.getApiKey?.(key) || '').trim();
  const configuredModel = String(payload.endpointId || payload.model || await read(`moma_model_${slot}`) ||
    (slot === 'lecture_formal' ? await read('moma_model_text') : slot === 'visual_world' ? 'deepseek-v4-pro-fy' : '') ||
    (slot === 'micro_planner' ? 'kimi-k3' : ['course_context', 'schedule'].includes(slot) ? 'deepseek-v4-pro-fy' : '')).trim();
  // MoMA /models and live call verified 2026-10-27: PDF alias returns 404.
  const model = configuredModel === 'deepseek-v4-pro' ? 'deepseek-v4-pro-fy' : configuredModel;
  const apiKey = String(payload.apiKey || await read(slot === 'judge' ? 'moma_judge_key' : 'moma') || '').trim();
  if (slot === 'judge' && model && model === await read('moma_model_text')) {
    throw new Error('MoMA 评测模型必须与教学文字生成模型分开配置');
  }
  return { provider: 'moma', model, endpointId: model, apiKey, baseURL: MOMA_BASE_URL,
    _endpointTrace: `db.moma_model_${slot}`, purpose: slot };
}

module.exports = { MOMA_BASE_URL, MOMA_MODELS, resolveMomaConfig };
