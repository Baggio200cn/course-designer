#!/usr/bin/env node
'use strict';
/**
 * verify-lecture-parallel.js — 讲稿草稿并行版（C 类实验开关）门禁（2026-09-08）
 *   ① 分组：14 页 → 3 组连续均匀；每组拿完整骨架但只写自己的页；开场只在第一组、收尾只在最后一组
 *   ② 并行：同时在飞 ≤ 4；拼接后 14 个页标题按序齐全，大标题只有一个
 *   ③ 缺页：某组漏页 → 重试一次补齐；仍缺记 stats.missingPages
 *   ④ 开关：默认关；env / payload 打开；handler 里失败退回单次
 * 假 aiClient，不调 AI。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('\n═══ verify-lecture-parallel · 讲稿草稿并行版 ═══\n');
  const svc = require(path.join(ROOT, 'src/main/services/lecture-draft-parallel.service.js'));
  const pages = Array.from({ length: 14 }, (_, i) => ({ pageNumber: i + 1, title: '第' + (i + 1) + '页标题', keyContent: ['要点'] }));
  const groups = svc.splitPagesIntoGroups(pages);
  ok(groups.length === 3 && groups.map((g) => g.pages.length).join(',') === '5,5,4' && groups[0].from === 1 && groups[2].to === 14, `① 14 页 → ${groups.length} 组（${groups.map((g) => g.pages.length).join(',')}），连续均匀`);
  const p0 = svc.buildGroupUserPrompt({ skeletonText: '骨架…', group: groups[0], groupIdx: 0, groupCount: 3, totalMinutes: 90, pagesTotal: 14, restParts: ['素材块'] });
  const p1 = svc.buildGroupUserPrompt({ skeletonText: '骨架…', group: groups[1], groupIdx: 1, groupCount: 3, totalMinutes: 90, pagesTotal: 14 });
  const p2 = svc.buildGroupUserPrompt({ skeletonText: '骨架…', group: groups[2], groupIdx: 2, groupCount: 3, totalMinutes: 90, pagesTotal: 14 });
  ok(/只写 P1 到 P5/.test(p0) && /负责本节\*\*开场\*\*/.test(p0) && /不写收尾/.test(p0) && /素材块/.test(p0), '① 第一组：只写 P1–P5、写开场、不写收尾、带素材块');
  ok(/只写 P6 到 P10/.test(p1) && /不写开场/.test(p1) && /不写收尾/.test(p1) && /不要从第 1 页重新编号/.test(p1), '① 中间组：不写开场不写收尾、页号沿用骨架');
  ok(/只写 P11 到 P14/.test(p2) && /负责本节\*\*收尾\*\*/.test(p2), '① 末组：写收尾');

  // ② 并行 + 拼接
  let inflight = 0; let maxInflight = 0; const calls = [];
  const fake = (opts = {}) => ({
    chatJson: async ({ userPrompt }) => {
      inflight++; maxInflight = Math.max(maxInflight, inflight); calls.push(userPrompt);
      const m = userPrompt.match(/只写 P(\d+) 到 P(\d+)/); const a = Number(m[1]); const b = Number(m[2]);
      await sleep(20); inflight--;
      const first = a === 1;
      const drop = opts.dropOnce && opts.dropOnce.a === a && !opts.dropOnce.done ? (opts.dropOnce.done = true, opts.dropOnce.page) : null;
      const body = [];
      if (first) body.push('# 课程 · 第 3 节 · 主题 · 课堂讲稿');
      for (let n = a; n <= b; n += 1) { if (n === drop) continue; body.push(`## 第 ${n} 页 · 《第${n}页标题》（约 6 分钟）`, '**教师讲述：**', '内容'.repeat(60), ''); }
      return body.join('\n');
    },
  });
  const r = await svc.generateDraftParallel({ aiClient: fake(), systemPrompt: 's', skeletonText: '骨架…', pages, totalMinutes: 90 });
  const nums = [...String(r.script).matchAll(/^##\s*第\s*(\d+)\s*页/gm)].map((m) => Number(m[1]));
  ok(maxInflight === 3 && r.stats.groups === 3, `② 3 组并行（在飞峰值 ${maxInflight}）`);
  ok(nums.join(',') === Array.from({ length: 14 }, (_, i) => i + 1).join(',') && (r.script.match(/^# /gm) || []).length === 1 && r.stats.missingPages.length === 0, '② 拼接后 14 页按序齐全、大标题只有一个、无缺页');

  // ③ 缺页重试
  const r2 = await svc.generateDraftParallel({ aiClient: fake({ dropOnce: { a: 6, page: 8 } }), systemPrompt: 's', skeletonText: '骨架…', pages, totalMinutes: 90 });
  ok(r2.stats.retries === 1 && r2.stats.missingPages.length === 0 && /## 第 8 页/.test(r2.script), '③ 第二组首轮漏第 8 页 → 重试一次补齐');
  const alwaysDrop = { chatJson: async ({ userPrompt }) => { const m = userPrompt.match(/只写 P(\d+) 到 P(\d+)/); const a = Number(m[1]); const b = Number(m[2]); return Array.from({ length: b - a + 1 }, (_, i) => a + i).filter((n) => n !== 3).map((n) => `## 第 ${n} 页 · 《t》\n内容`).join('\n'); } };
  const r3 = await svc.generateDraftParallel({ aiClient: alwaysDrop, systemPrompt: 's', skeletonText: '骨架…', pages, totalMinutes: 90 });
  ok(r3.stats.missingPages.join(',') === '3' && r3.stats.retries === 1, '③ 重试后仍缺 → stats.missingPages 如实记（[3]）');
  let threw = false; try { await svc.generateDraftParallel({ aiClient: fake(), systemPrompt: 's', skeletonText: '骨架…', pages: pages.slice(0, 3), totalMinutes: 30 }); } catch (e) { threw = /单次/.test(e.message); }
  ok(threw, '③ 页数不足以分组 → 抛错让 handler 走单次');

  // ④ 开关
  delete process.env.YUKE_EXP_LECTURE_PARALLEL;
  ok(!svc.isEnabled({}) && !svc.isEnabled({ experimental: {} }), '④ 默认关');
  ok(svc.isEnabled({ experimental: { parallelDraft: true } }), '④ payload.experimental.parallelDraft 打开');
  process.env.YUKE_EXP_LECTURE_PARALLEL = '1'; ok(svc.isEnabled({}), '④ env YUKE_EXP_LECTURE_PARALLEL=1 打开'); delete process.env.YUKE_EXP_LECTURE_PARALLEL;
  const lh = fs.readFileSync(path.join(ROOT, 'src/main/ipc/v2/lesson.handlers.js'), 'utf8');
  ok(/lecture-draft-parallel\.service/.test(lh) && /par\.isEnabled\(payload\)/.test(lh) && /并行草稿失败，退回单次/.test(lh) && /experiment: parallelStats/.test(lh), '④ handler：开关判定、失败退回单次、stats 随返回（给判官/夜跑看）');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
