#!/usr/bin/env node
'use strict';
/**
 * verify-source-contract.js — 来源契约门禁（2026-09-08 老师拍板：素材 > 设计；默认均衡；无据标黄不删）
 *   ① 讲稿证据包：每页一查、跨页去重、预算按分钟反推；插进骨架对应页下；并行组只带自己页
 *   ② 课件证据包：按知识点各配证据、渲染带出处；内容预算 → 目标页数区间（不按学时套）
 *   ③ 讲稿审计：页页对应 / 要点覆盖 / 引用率 / 无据数字标黄（默认均衡 ≥60%）；课件审计：知识点覆盖 / 内容页引用率 / 页数在预算内
 *   ④ 接线：讲稿 handler 装配 + 审计 + 账单落库；提纲装配 + 预算行 + 账单；并行版 skeletonForGroup；页级 prompt 无学时档；quality / 交付门禁文案同改；安全阀
 * 假检索器，不调 AI、不碰库。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  console.log('\n═══ verify-source-contract · 来源契约 ═══\n');
  const sc = require(path.join(ROOT, 'src/main/services/source-contract.service.js'));
  // 假检索：按关键词命中段落，尊重 excludeKeys / maxChars
  const corpus = [
    { source: '教材.md', index: 1, text: '光电传感器的工作原理是光电效应，光照射到光电元件上产生电流，响应时间约 2 毫秒。' },
    { source: '教材.md', index: 2, text: '180 度轴线规则：机位不越轴，人物左右关系不翻转。' },
    { source: '教材.md', index: 3, text: '色温 4000K 到 4800K 属于冷调，象征压抑。' },
    { source: '案例.md', index: 1, text: '沙冰店对峙案例：萧清语在画面左侧，醉汉在右侧。' },
  ];
  const calls = [];
  const retrieve = async (materials, q, opts) => {
    calls.push({ q, opts });
    const terms = [q.topic].concat(q.keyPoints || []).map((s) => String(s || '').replace(/[^一-龥a-zA-Z0-9]/g, '')).filter(Boolean);
    const ex = opts.excludeKeys instanceof Set ? opts.excludeKeys : new Set();
    let chars = 0; const passages = [];
    for (const p of corpus) {
      if (ex.has(`${p.source}#${p.index}`)) continue;
      if (!terms.some((t) => p.text.replace(/[^一-龥a-zA-Z0-9]/g, '').includes(t.slice(0, 4)))) continue;
      if (chars + p.text.length > opts.maxChars) break;
      passages.push(p); chars += p.text.length;
    }
    return { ok: passages.length > 0, passages, chars, receipt: { mode: 'hybrid' } };
  };
  const pages = [
    { pageNumber: 1, pageType: '课程导入', title: '导入', keyContent: ['为什么要讲轴线'] },
    { pageNumber: 2, pageType: '知识讲解', title: '光电传感器原理', keyContent: ['光电效应', '响应时间'] },
    { pageNumber: 3, pageType: '知识讲解', title: '180 度轴线', keyContent: ['不越轴'] },
    { pageNumber: 4, pageType: '案例展示', title: '沙冰店对峙', keyContent: ['萧清语左侧'] },
  ];

  // ①（2026-10-04）讲稿按页证据包 / 骨架注入随逐页讲稿形式删除；讲稿改专题讲义，见 verify-lecture-topic

  // ② 课件证据包 + 内容预算
  const design = { keyPoints: ['光电效应', '180 度轴线', '色温冷暖'], difficulties: ['越轴判断'], inClass: { phases: [{ phase: '导', teacherActions: '' }, { phase: '练·实操', teacherActions: '架机位；标轴线；拍一组' }] } };
  const dp = await sc.buildDesignEvidencePacks({ materials: [{ text: 'x' }], designContent: design, topic: '漫剧', lessonNumber: 3, retrieve });
  const rendered = sc.renderDesignEvidencePacks(dp.packs);
  ok(dp.stats.items === 4 && dp.stats.itemsWithEvidence >= 2 && /### 知识点：光电效应/.test(rendered) && /【教材\.md · 第1段】/.test(rendered) && /以证据（素材原文）为准/.test(rendered), `② 按知识点配证据（${dp.stats.itemsWithEvidence}/${dp.stats.items} 有证据），渲染带出处与"素材 > 设计"规则`);
  const b = sc.contentPageBudget(design, { totalHours: 2, evidenceItems: 3 });
  ok(b.K === 3 && b.D === 1 && b.P === 3 && b.min === 10 && b.max === 13 && /目标 10–13 页/.test(b.line) && /不按学时套/.test(b.line), `② 内容预算：K3 D1 P3 → 目标 ${b.min}–${b.max} 页（在 2 学时结果区间内）`);
  const b2 = sc.contentPageBudget({ keyPoints: ['a'], difficulties: [] }, { totalHours: 2 });
  ok(b2.min === 9 && b2.max === 9 && b2.teach === 2, '② 内容少的节：目标压到区间下限（9 页），不是模板 12 页');

  // ③ 审计
  const pptPages = [{ pageNumber: 1, pageType: '封面', title: 'x' }, { pageNumber: 2, pageType: '知识讲解', title: '光电效应原理', speakerNotes: '〔来源：教材.md·第1段〕' }, { pageNumber: 3, pageType: '知识讲解', title: '轴线', keyContent: ['180 度轴线'], speakerNotes: '' }, { pageNumber: 4, pageType: '课堂练习', title: '越轴判断练习', speakerNotes: '〔来源：教材.md·第2段〕' }];
  const pr = sc.auditPptPages({ pages: pptPages, designContent: design, pageBudget: { min: 9, max: 12 } });
  ok(pr.keyPointsCovered === 3 && pr.keyPointsMissing.join(',') === '色温冷暖' && pr.contentPages === 3 && pr.citedPages === 2 && pr.citationRate === 0.67 && pr.inBudget === false && pr.pass === false, `③ 课件审计：知识点 3/4（缺色温）· 内容页出处 2/3 · 页数 4 不在预算 9–12 内`);
  ok(sc.MODES.balanced.minCitationRate === 0.6 && sc.DEFAULT_MODE === 'balanced' && sc.modeOf({}) === 'balanced' && sc.modeOf({ sourceMode: 'textbook' }) === 'textbook' && sc.modeOf({ sourceMode: 'x' }) === 'balanced', '③ 三档：默认均衡 60%（老师拍板），非法值回默认');
  process.env.YUKE_SOURCE_CONTRACT = '0'; ok(!sc.enabled(), '③ 安全阀 YUKE_SOURCE_CONTRACT=0'); delete process.env.YUKE_SOURCE_CONTRACT; ok(sc.enabled(), '③ 默认开');

  // ③-c 内容素材参考 = 课程级事实源（2026-09-09 老师：课件参考里确认的 4 条链接，讲稿读不到）
  const wfRefs = { pptExternalReferences: [
    { _rid: 'a', purpose: 'content', confirmed: true, filename: '行业数据.html', content: '渗透率 38%。'.repeat(20) },
    { _rid: 'b', purpose: 'style', confirmed: true, filename: '某校课件.pptx', content: '版式说明。'.repeat(20) },
    { _rid: 'c', purpose: 'imageStyle', confirmed: true, filename: '风格图.png', content: '色调说明。'.repeat(20) },
    { _rid: 'd', purpose: 'content', confirmed: false, filename: '未确认.html', content: '还没确认。'.repeat(20) },
    { _rid: 'e', purpose: 'content', confirmed: true, filename: '抓取失败.html', content: '', digest: '我可以在你的课件里引用的要点共 12 条，含分镜提示词模板与机位构图规范。' },
  ] };
  const asMat = sc.refsAsMaterials(wfRefs);
  ok(asMat.length === 2 && asMat[0].fileName === '行业数据.html' && asMat[1].fileName === '抓取失败.html' && asMat[1].text.includes('12 条') && asMat[0].kind === '课件参考·内容素材', `③-c 只有已确认的 content 转成素材（形式源 style/imageStyle 与未确认的不进），正文抓不到时用解读兜底（${asMat.length} 条）`);
  const mergedM = sc.mergeCourseMaterials([{ fileName: '教材.md', text: '原有' }, { fileName: '行业数据.html', text: '同名已在备课空间' }], wfRefs);
  ok(mergedM.length === 3 && mergedM[1].text === '同名已在备课空间' && mergedM[2].fileName === '抓取失败.html', '③-c 并池：备课空间优先、同名不重复并入');
  ok(sc.mergeCourseMaterials([{ fileName: 'a' }], null).length === 1 && sc.mergeCourseMaterials(null, wfRefs).length === 2, '③-c 空值安全');
  {
    const lh2 = read('src/main/ipc/v2/lesson.handlers.js'), qh = read('src/main/ipc/v2/quiz.handlers.js'), hh = read('src/main/ipc/v2/homework.handlers.js');
    const wired = [lh2, qh, hh].filter((f) => /mergeCourseMaterials\(notebook\.courseMaterials, _wf\)/.test(f)).length;
    ok(wired === 3 && (lh2.match(/mergeCourseMaterials/g) || []).length === 2, `③-c 讲稿（草稿 + 正式稿）/ 测验 / 作业三处都并池（${wired}/3）`);
    ok(/确认后对课件、讲稿、测验、作业都生效/.test(read('src/renderer/src/v2/PptStage.jsx')), '③-c 界面写明内容素材的作用域（避免老师以为只管课件）');
  }

  // ④ 接线
  const lh = read('src/main/ipc/v2/lesson.handlers.js');
  ok(/sourceMode = null,\s+\/\/ 2026-09-08 来源契约三档/.test(read('src/main/script/ppt-pipeline-v2.js')) && /mode: _scA\.modeOf\(\{ sourceMode \}\)/.test(read('src/main/script/ppt-pipeline-v2.js')) && /sourceMode = require\('\.\.\/\.\.\/services\/source-contract\.service'\)\.modeOf\(wf0\)/.test(read('src/main/ipc/v2/ppt.handlers.js')), '④ 课件：档位从课程设置（workflowState.sourceMode）读进管线审计');
  const pp = read('src/main/script/ppt-pipeline-v2.js');
  ok(/buildDesignEvidencePacks\(\{ materials: courseMaterials, designContent/.test(pp) && /contentPageBudget\(designContent/.test(pp) && /pageBudget \? pageBudget\.line : ''/.test(pp) && /auditPptPages\(\{ pages, designContent/.test(pp) && /rawPlan: \{ pages, mainAccentColor, courseTheme, sourceReceipt, visualReceipt: [^,]+, pageBudget/.test(pp), '④ 提纲：按知识点证据包 + 内容预算行 + 课件审计随 rawPlan');
  ok(/rawPlan\.sourceReceipt = r\.sourceReceipt/.test(read('src/main/ipc/v2/ppt.handlers.js')) && /sourceReceipt: \(rawPlan && rawPlan\.sourceReceipt\)/.test(read('src/main/ipc/v2/ppt.handlers.js')), '④ 课件 handler：账单随 rawPlan 与返回');
  const pm = read('prompts/ppt-page-detail.md');
  ok(!/课堂档|精讲档|16-18 页|10-12 页/.test(pm) && !/配图页占比 ≥ 65%/.test(pm) && /不得为凑配图比例添加装饰图片/.test(pm), '④ 页级 prompt：不以固定配图比例强套模板，页数由内容预算决定');
  ok(!/精讲档（10-12 页）/.test(read('src/main/v2/quality.js')) && !/广纺织标准 16-18 页\/4学时/.test(read('scripts/verify-delivery-gate.js')), '④ quality / 交付门禁文案同改（四层一致）');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
