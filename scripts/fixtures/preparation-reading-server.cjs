'use strict';
const fs = require('node:fs');
const provider = require('../../src/main/api/provider-config');
const dbModule = require('../../src/main/database/db-pg');
const tenant = 'YK-PREP-READ';

async function main() {
  const db = dbModule.fromTenant(tenant);
  const live = Boolean(process.env.YUKE_PREP_READ_KEY);
  await db.saveApiKey('ai_provider', 'moma');
  await db.saveApiKey('moma', live ? process.env.YUKE_PREP_READ_KEY : 'fixture-value');
  await db.saveApiKey('moma_model_course_context', 'kimi-k3');
  await db.saveApiKey('moma_model_schedule', 'kimi-k3');
  await db.saveApiKey('moma_model_vision', process.env.YUKE_PREP_READ_VISION || 'DoubaoSeed20Lite-auto-c');
  delete process.env.YUKE_PREP_READ_KEY;
  if (live) {
    const create = provider.createAiClientByConfig;
    provider.createAiClientByConfig = config => {
      if (config.provider !== 'moma') throw Error('验收只能使用已配置的 MoMA 路由。');
      const client = create(config);
      const json = client.chatJson.bind(client);
      client.chatJson = async options => {
        const result = await json(options);
        let shape;
        try { shape = Object.keys(typeof result === 'string' ? JSON.parse(result) : result).slice(0, 12); }
        catch { shape = ['non-json']; }
        console.log('preparation-model-shape', JSON.stringify({ model: config.endpointId,
          hasSummary: shape.includes('summary'), hasRefs: shape.includes('refs'), keys: shape.length }));
        return result;
      };
      return client;
    };
  }
  if (!live) {
    await db.saveApiKey('moma_model_text', 'kimi-k3');
    let failed = false;
    const referenceTheme = require('../deploy/fixtures/nightly-ppt-references.json')[0].courseTheme;
    const mock = async ({ userPrompt }) => {
      if (userPrompt.includes('REF-TXT-319')) return JSON.stringify({ digest: '文本解读 REF-TXT-319' });
      if (userPrompt.includes('REF-PPT-208')) return JSON.stringify({ digest: '课件解读 REF-PPT-208', courseTheme: referenceTheme });
      const input = JSON.parse(userPrompt);
      const { fragments, file } = input;
      if (input.levels) return { draft:{teachingSkill:{profile:'applied',misconception:'只背结论',correction:'演练后复述'}}, goals: input.levels.map(level => ({ level, goal: level + '学员能完成一项适龄避险演练并复述报告要点。' })) };
      if (input.gradePlans) {
        if (input.screenshotObservation && !input.screenshotObservation.includes('图书馆')) throw Error('排课未收到独立的截图观察数据');
        return { reason: '按学段组织', points: [{ id: 'p', title: '避险与报告演练',
        objective: '完成报告', difficulty: 2, estimateMinutes: 15, sourceNumber: 1 }],
        lessons: input.gradePlans.map(row => ({ title: row.level + '模拟演练', minutes: 45,
          activities: [{ kind: 'explain', minutes: 15, pointIds: ['p'] },
            { kind: 'practice', minutes: 30, pointIds: ['p'], evidence: '提交模拟报告' }] })) };
      }
      if (file === '可重试.md' && fragments.some(fragment => fragment.text.includes('第二批')) && !failed) {
        failed = true; throw Error('验收注入：第二批读取中断');
      }
      await new Promise(resolve => setTimeout(resolve, 100));
      return { reviewed: fragments.map(fragment => fragment.n),
        summary: '已逐段读取。', refs: [{ n: 1, quote: fragments[0].text.slice(0, 55) }] };
    };
    provider.createAiClientByConfig = () => ({ chatJson: mock,
      chatVision: async ({ userPrompt, imageData, imageDataList }) => {
        if (userPrompt?.includes('实际幻灯片页图') && imageDataList?.every(page => page.startsWith('data:image/png;base64,')) && imageDataList.length) return JSON.stringify({ digest: '课件解读 REF-PPT-208', courseTheme: referenceTheme });
        if (userPrompt?.includes('配图视觉风格') && Buffer.from(imageData || '', 'base64').length > 100) return JSON.stringify({ digest: '配图解读 REF-IMG-472', directive: '保留图中标题层次' });
        return '图书馆开放公告，周三开放，周四整理。标题和日期以原图为准。';
      } });
    require('../../src/main/services/web-extractor.service').extractFromUrl = async url => ({
      success: true, data: { url, text: '行业公开网页用于练习核对文字与出处。', extraction: { state: 'complete' } },
    });
    const passages = [
      { id: 'fixture-official', title: '校园灾害避险演练', excerpt: '校园灾害避险与应急报告演练开始前，各组先阅读校园情境卡，找出集合地点，并向教师报告所处位置。' },
      { id: 'fixture-report', title: '灾害避险与应急报告练习', excerpt: '灾害避险练习结束后，各组填写模拟报告，核对记录中的地点、时间和观察到的情况。' },
    ];
    require('../../src/main/services/preparation-public-search.service').search = async (_topic, { existing = [] } = {}) =>
      passages.filter(item => !existing.some(old => old.id === item.id)).slice(0, 1)
        .map(item => ({ ...item, url: 'https://example.org/' + item.id, publisher: '验收来源', readAt: new Date().toISOString() }));
  }
  require('../../src/server/server');
}
main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
