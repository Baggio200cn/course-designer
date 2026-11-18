'use strict';
// Isolated schema smoke: synthetic source only, no database connection or course write.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { parseArgs } = require('node:util');
const service = require('../src/main/services/material-understanding.service');
const writes = require('../src/main/services/course-material-write.service');

async function runSmoke({ real = false, settings = {}, output } = {}) {
  const materials = [
    { id: 'synthetic-source-01', fileName: '合成教材.md', tags: ['content'], lessonScope: [1], text: '第1节 合成测试：纸桥承重。先观察，再记录，最后核对记录。课堂共120分钟。考核只用定性标准，不设正式百分比。' },
    { id: 'synthetic-ppt-01', fileName: '第1节合成课件.pptx', tags: [], lessonScope: [1], text: '第1节 纸桥承重课件。用纸桥示例说明观察、记录、核对。此文件是成品示例，不是教材。' },
    { id: 'synthetic-lecture-01', fileName: '第1节合成讲稿.docx', tags: [], lessonScope: [1], text: '第1节 纸桥承重讲稿。请先观察纸桥，再记录观察结果，最后核对。此讲稿作为表达样式，不提供额外事实。' }
  ];
  const notebook = { id: 900000000001, name: '不保存的合成接口测试', courseMaterials: materials };
  const original = JSON.stringify(notebook);
  const context = service.prepare(notebook, {
    materialIds: materials.map(item => item.id), expectedFingerprint: writes.fingerprint(materials),
    request: '三份资料都只对应第1节；核对原文，配对课件与讲稿。教材提供内容依据；成品只作示例或样式，不提升为教材。不要新增事实和权重。'
  }, []);
  let client;
  let model = 'mock';
  if (real) {
    assert.equal(settings.ai_provider, 'moma', '真实模式只允许明确配置的 MoMA，不回退其他服务商');
    assert(settings.moma && settings.moma_model_course_context, '需要已配置的 MoMA key 和 course_context 模型');
    const provider = require('../src/main/api/provider-config');
    const config = await provider.resolveProviderConfig({ db: { getApiKey: async key => settings[key] }, purpose: 'course_context' });
    assert.equal(config.provider, 'moma');
    client = provider.createAiClientByConfig(config);
    assert(client && client.provider === 'moma'); model = config.endpointId;
  } else {
    client = { chatJson: async ({ userPrompt }) => {
      const input = JSON.parse(userPrompt);
      return { suggestions: input.materials.map(item => ({ materialId: item.materialId,
        purposes: item.outputKind === 'source' ? ['content'] : ['example', 'style'], lessonScope: [1],
        evidenceRole: item.outputKind === 'source' ? 'primary-source' : 'teaching-output',
        reason: '仅按给定合成原文核对用途。', citations: item.chunks.slice(0, 1), signals: [] })), conflicts: [] };
    } };
  }
  let calls = 0;
  const phases = [];
  const bounded = { chatJson: async request => {
    assert(++calls <= 3, '合成验收最多三次文字请求，超限前停止，不自动重试');
    const input = JSON.parse(request.userPrompt);
    assert.equal(input.materials.length, 3, '不允许混入额外材料或真实课程数据');
    assert(request.userPrompt.length < 12000);
    phases.push(input.phase);
    return client.chatJson(request);
  } };
  const result = await service.draft(bounded, context);
  assert.equal(JSON.stringify(notebook), original, '草稿不能修改来源');
  assert.equal(result.coverage.totalChunks, result.coverage.coveredChunks);
  assert.equal(result.coverage.totalCharacters, result.coverage.coveredCharacters);
  assert.equal(result.suggestions.length, 3);
  assert.equal(result.pairs.length, 1, '必须按正文第1节配对课件与讲稿');
  for (const item of result.suggestions.filter(row => row.materialId !== 'synthetic-source-01')) {
    assert.equal(item.evidenceRole, 'teaching-output');
    assert(item.purposes.every(tag => ['example', 'style'].includes(tag)));
  }
  assert(result.conflicts.some(item => item.id === 'teaching-output-use'), '成品采用须留教师判断');
  const receipt = { success: true, mode: real ? 'real-moma-synthetic-only' : 'mock', model,
    calls, phases, saved: false, adopted: false, coverage: result.coverage,
    result, note: '合成接口与严格schema验收，不代表真实教材语义质量已验收；未执行视觉请求。' };
  if (output) fs.writeFileSync(output, JSON.stringify(receipt, null, 2));
  return receipt;
}
if (require.main === module) {
  const { values } = parseArgs({ options: { real: { type: 'boolean', default: false }, 'settings-file': { type: 'string' }, output: { type: 'string' } } });
  Promise.resolve().then(() => {
    if (values.real && !values['settings-file']) throw Object.assign(new Error('显式真实模式需要受控 settings-file'), { code: 'SMOKE_CONFIG_REQUIRED' });
    const settings = values.real ? JSON.parse(fs.readFileSync(values['settings-file'], 'utf8').replace(/^\uFEFF/, '')) : {};
    return runSmoke({ real: values.real, settings, output: values.output });
  }).then(receipt => console.log(JSON.stringify({ success: true, mode: receipt.mode, calls: receipt.calls, saved: false })))
    .catch(error => { console.error(JSON.stringify({ success: false, code: /^[A-Z_0-9]+$/.test(error.code || '') ? error.code : 'SYNTHETIC_SCHEMA_SMOKE_FAILED' })); process.exitCode = 1; });
}
module.exports = { runSmoke };
