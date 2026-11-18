'use strict';
// Local HTTP regression fixture. The provider is replaced before normal server boot.
const fs = require('node:fs');
const path = require('node:path');
const provider = require('../../src/main/api/provider-config');
provider.resolveProviderConfig = async () => ({});
provider.createAiClientByConfig = () => ({
  chatJson: async ({ userPrompt }) => {
    fs.appendFileSync(path.join(process.env.YUKE_DATA_ROOT, 'mock-model-calls.jsonl'), JSON.stringify({ at: Date.now() }) + '\n');
    const input = JSON.parse(userPrompt);
    await new Promise(resolve => setTimeout(resolve, 700));
    if (input.teacherRequest === 'force-failure') throw Error('synthetic provider failure');
    return JSON.stringify({ suggestions: input.materials.map(material => ({
      materialId: material.materialId, purposes: ['content'], lessonScope: [],
      reason: '根据所选资料摘录起草，请教师核对。'
    })) });
  }
});
require('../../src/server/server');
