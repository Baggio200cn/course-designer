'use strict';
const { resolveMomaConfig } = require('../../src/main/api/moma-config');
const { MomaCourseClient } = require('../../src/main/api/moma-course-client');

// Shared MoMA adapter for fixed evaluations and calibration.
async function makeMomaJudgeClient({ db, apiKey, model, generationModel }) {
  const config = await resolveMomaConfig({ db, purpose: 'judge', payload: { apiKey, model } });
  if (!config.apiKey || !config.endpointId) throw new Error('缺少 MoMA 独立评测密钥或 Model ID');
  if (!generationModel) throw new Error('需提供产物生成模型，用于校验评测独立性');
  const normalize = value => String(value).trim().toLowerCase().replace(/^deepseek-v4-pro$/, 'deepseek-v4-pro-fy');
  if (normalize(config.endpointId) === normalize(generationModel)) {
    throw new Error('MoMA 评测模型与生成模型相同，拒绝评判');
  }
  const fork = () => {
    const client = new MomaCourseClient(config);
    client.fork = fork;
    return client;
  };
  return fork();
}
module.exports = { makeMomaJudgeClient };
