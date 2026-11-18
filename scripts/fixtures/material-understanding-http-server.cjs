'use strict';
const fs = require('node:fs');
const path = require('node:path');
const provider = require('../../src/main/api/provider-config');
provider.resolveProviderConfig = async () => ({});
provider.createAiClientByConfig = () => ({ chatJson: async ({ userPrompt }) => {
  fs.appendFileSync(path.join(process.env.YUKE_DATA_ROOT, 'mock-model-calls.jsonl'), '{}\n');
  const input = JSON.parse(userPrompt);
  await new Promise(resolve => setTimeout(resolve, 200));
  if (input.teacherRequest === 'force-failure') throw Object.assign(new Error('synthetic failure'), { code: 'SYNTHETIC_PROVIDER_FAILURE' });
  return { suggestions: input.materials.map(item => ({ materialId: item.materialId,
    purposes: ['content'], lessonScope: [1], evidenceRole: 'primary-source', reason: '核对合成课时依据。',
    citations: item.chunks.slice(0, 1), signals: [] })), conflicts: input.phase === 'synthesis' ? [{
    materialIds: input.materials.map(item => item.materialId), question: '本节采用120分钟还是100分钟？',
    citations: input.materials.map(item => ({ ...item.chunks[0], excerpt: item.chunks[0].excerpt.split('。')[0] + '。' }))
  }] : [] };
} });
require('../../src/server/server');
