#!/usr/bin/env node
'use strict';
/**
 * verify-ai-routing.js — 推理档位路由门禁（2026-09-08）
 *   ① 完整性：job-channels.json 里每个调 AI 的通道都在 ai-routing.json 有类别；类别合法；没有多余通道
 *   ② 现阶段只有 extract 关推理（minimal）；其余类别不发参数（换档须走 H15）
 *   ③ 行为：scope 里是抽取通道 → 客户端发 reasoning_effort=minimal；创作通道 → 不发；显式 purpose 优先；
 *      端点不认该参数（400 提到它）→ 去掉重试一次成功；YUKE_AI_ROUTING=0 → 全部不发
 * 零外部依赖：monkeypatch request-utils.postJsonWithRetry，不调真 API。
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

(async () => {
  console.log('\n═══ verify-ai-routing · 推理档位按用途路由 ═══\n');
  const chans = require(path.join(ROOT, 'src/main/jobs/job-channels.json')).channels;
  const routing = require(path.join(ROOT, 'src/main/api/ai-routing.js'));
  const table = routing.TABLE;
  const classes = new Set(Object.keys(table.classes));
  // Queued rendering is a long-running job, not an AI invocation.
  const nonAiJobs = new Set(['v2:generateSlideGif', 'v2:lectureAddSource']);
  const missing = chans.filter((c) => !nonAiJobs.has(c) && !table.channels[c]);
  const extra = Object.keys(table.channels).filter((c) => !chans.includes(c));
  const badCls = Object.entries(table.channels).filter(([, v]) => !classes.has(v));
  ok(chans.includes('v2:generateSlideGif') && !table.channels['v2:generateSlideGif'], 'GIF 本地渲染进任务队列，但不分配模型或推理档');
  ok(missing.length === 0, `① 45 个调 AI 通道都有类别（缺：${missing.join(',') || '无'}）`);
  ok(extra.length === 0 && badCls.length === 0, `① 没有多余通道 / 非法类别（多余：${extra.join(',') || '无'}；非法：${badCls.map((x) => x[0]).join(',') || '无'}）`);
  ok(routing.CLASS_EFFORT.extract === 'minimal' && routing.CLASS_EFFORT.visual === 'high' && Object.entries(routing.CLASS_EFFORT).filter(([k, v]) => !['extract', 'visual'].includes(k) && v).length === 0, '② 抽取minimal，视觉世界high，其余默认');
  for (const c of ['v2:extractCourseContext', 'v2:previewCourseInfoFromFiles', 'v2:courseFactsDraft', 'v2:analyzeReference']) ok(routing.classForChannel(c) === 'extract', `② ${c} 归 extract`);
  ok(routing.classForChannel('v2:lessonGenerateDraft') === 'create' && !('v2:lessonGenerateFormal' in (routing.CHANNEL_CLASS || {})) && /* 2026-10-04 正式稿不再调 AI（只清洗 + 整理 + 体检），移出路由表 */ routing.classForChannel('v2:generateSchedule') === 'schedule', '② 讲稿草稿 create / 正式稿 review / 进度表 schedule');

  // ③ 行为：monkeypatch 网络层
  const ru = require(path.join(ROOT, 'src/main/api/request-utils.js'));
  const sent = [];
  let failFirstWithEffort = false;
  ru.postJsonWithRetry = async (url, apiKey, body) => {
    sent.push(body);
    if (failFirstWithEffort && body.reasoning_effort) { failFirstWithEffort = false; throw new Error('HTTP 400: invalid parameter reasoning_effort'); }
    return { choices: [{ message: { content: '{"ok":true}' } }] };
  };
  // ark-course-client 在模块加载时解构了 postJsonWithRetry —— 清缓存后再 require，让它拿到补丁版
  delete require.cache[require.resolve(path.join(ROOT, 'src/main/api/ark-course-client.js'))];
  delete require.cache[require.resolve(path.join(ROOT, 'src/main/api/provider-config.js'))];
  const pc = require(path.join(ROOT, 'src/main/api/provider-config.js'));
  const ctx = require(path.join(ROOT, 'src/server/context.js'));
  const fakeDb = { getApiKey: async (k) => ({ai_provider:'ark', ark:'sk-test', ark_endpoint_text:'ep-test'})[k] || null };

  const runIn = (channel, fn) => ctx.runAs({ userId: 'T' }, async () => { ctx.setScope({ channel, notebookId: 1, lessonNumber: null }); return fn(); });
  await runIn('v2:extractCourseContext', async () => {
    const cfg = await pc.resolveProviderConfig({ db: fakeDb });
    ok(cfg.reasoningEffort === 'minimal' && cfg._route.via === 'channel:v2:extractCourseContext', '③ scope=抽取通道 → 档位 minimal（按通道路由，调用点零改动）');
    const client = pc.createAiClientByConfig(cfg);
    await client.chatJson({ systemPrompt: 's', userPrompt: 'u' });
    ok(sent[sent.length - 1].reasoning_effort === 'minimal' && sent[sent.length - 1].model === 'ep-test', '③ 请求体带 reasoning_effort=minimal');
    await client.chatVision({ systemPrompt: 's', userPrompt: 'u', imageData: 'AAAA' });
    ok(sent[sent.length - 1].reasoning_effort === 'minimal' && Array.isArray(sent[sent.length - 1].messages[1].content), '③ 视觉调用同样带档位（参考解读走 extract）');
  });
  await runIn('v2:lessonGenerateDraft', async () => {
    const cfg = await pc.resolveProviderConfig({ db: fakeDb });
    const client = pc.createAiClientByConfig(cfg);
    await client.chatJson({ systemPrompt: 's', userPrompt: 'u' });
    ok(cfg.reasoningEffort === null && !('reasoning_effort' in sent[sent.length - 1]), '③ scope=创作通道 → 不发参数（模型默认，行为与从前一致）');
  });
  await runIn('v2:lessonGenerateDraft', async () => {
    const cfg = await pc.resolveProviderConfig({ db: fakeDb, purpose: 'course_context' });
    ok(cfg.reasoningEffort === 'minimal' && cfg._route.via === 'purpose:course_context', '③ 显式 purpose 优先于 scope 通道');
  });
  await runIn('v2:extractCourseContext', async () => {
    failFirstWithEffort = true;
    const client = pc.createAiClientByConfig(await pc.resolveProviderConfig({ db: fakeDb }));
    const before = sent.length;
    const r = await client.chatJson({ systemPrompt: 's', userPrompt: 'u' });
    ok(sent.length === before + 2 && sent[before].reasoning_effort === 'minimal' && !('reasoning_effort' in sent[before + 1]) && /ok/.test(r), '③ 端点不认该参数（400）→ 去掉重试一次成功，不让路由弄挂旧端点');
  });
  await runIn('v2:buildVisualWorld', async () => {
    const client = pc.createAiClientByConfig(await pc.resolveProviderConfig({ db: fakeDb, purpose: 'visual_world' }));
    await client.chatJson({ systemPrompt: 's', userPrompt: 'u' });
    ok(sent.at(-1).reasoning_effort === 'high', '③ 视觉世界实际Ark请求高推理档');
  });
  const cfgNoScope = await pc.resolveProviderConfig({ db: fakeDb });
  ok(cfgNoScope.reasoningEffort === null && cfgNoScope._route.via === 'none', '③ 没有 scope 也没有 purpose → 不路由（桌面版 / 系统调用不受影响）');
  process.env.YUKE_AI_ROUTING = '0';
  await runIn('v2:extractCourseContext', async () => {
    const cfg = await pc.resolveProviderConfig({ db: fakeDb });
    ok(cfg.reasoningEffort === null && cfg._route.via === 'disabled', '③ 安全阀 YUKE_AI_ROUTING=0 → 全部不发');
  });
  delete process.env.YUKE_AI_ROUTING;

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
