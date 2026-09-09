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

  // ① 讲稿证据包
  const packs = await sc.buildLectureEvidencePacks({ materials: [{ text: 'x' }], pages, topic: '漫剧', lessonNumber: 3, minutesPerPage: 5, retrieve });
  ok(packs.stats.pages === 4 && packs.stats.pagesWithEvidence === 3 && packs.byPage.get(2)[0].index === 1 && packs.byPage.get(3)[0].index === 2 && packs.byPage.get(4)[0].source === '案例.md', `① 每页一查：4 页中 3 页有证据，各页拿到自己的段（导入页无证据）`);
  ok(calls.length === 4 && calls.every((c) => c.opts.maxChars === 300) && packs.stats.budgetPerPage === 300 && packs.stats.mode === 'hybrid', `① 预算按分钟反推并有下限（5 分钟 × 25 × 60% = 75 → 下限 300 字）；混合检索`);
  const skeleton = ['═══ 骨架 ═══', '', '▶ P1 · 【课程导入】《导入》', '  要点：为什么要讲轴线', '', '▶ P2 · 【知识讲解】《光电传感器原理》', '  要点：光电效应', '', '▶ P3 · 【知识讲解】《180 度轴线》', '', '▶ P4 · 【案例展示】《沙冰店对峙》', ''].join('\n');
  const inj = sc.injectEvidenceIntoSkeleton(skeleton, packs.byPage);
  const p2 = inj.indexOf('▶ P2'); const p3 = inj.indexOf('▶ P3'); const ev2 = inj.indexOf('〔来源：教材.md·第1段〕');
  ok(ev2 > p2 && ev2 < p3 && /📎 本页证据/.test(inj) && /证据使用规则/.test(inj) && !/▶ P1[\s\S]*?📎[\s\S]*?▶ P2/.test(inj.slice(0, p2 + 5)), '① 证据插在对应页块下（P2 的证据在 P2 与 P3 之间；P1 无证据不插）+ 末尾规则');
  const only = sc.injectEvidenceIntoSkeleton(skeleton, packs.byPage, new Set([3]));
  ok(only.includes('〔来源：教材.md·第2段〕') && !only.includes('〔来源：教材.md·第1段〕'), '① onlyPages：并行组只带自己页的证据');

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
  const script = ['# 课 · 第 3 节', '## 第 1 页 · 《导入》', '同学们，为什么要讲轴线？', '## 第 2 页 · 《光电传感器原理》', '光电效应：光照到元件产生电流〔来源：教材.md·第1段〕，响应时间约 2 毫秒。灵敏度高达 95%。', '## 第 3 页 · 《180 度轴线》', '不越轴，人物左右关系不翻转〔来源：教材.md·第2段〕。'].join('\n');
  const a = sc.auditLectureScript({ script, pages, byPage: packs.byPage, materialsText: corpus.map((p) => p.text).join('\n'), mode: 'balanced', mark: true });
  ok(a.receipt.sections === 3 && a.receipt.missingPages.join(',') === '4' && a.receipt.citedPages === 2 && a.receipt.citationRate === 0.67 && a.receipt.pass === false, `③ 讲稿审计：3/4 页（缺第 4 页）· 标出处 2/3（67% ≥ 均衡 60%）· 因缺页 pass=false`);
  ok(a.receipt.unsupportedCount === 1 && a.receipt.unsupported[0].text === '95%' && a.script.includes('95%〔⚠无据·请核对〕') && !a.script.includes('2 毫秒〔⚠'), '③ 无据数字（95% 不在素材 / 课件里）标黄；有据的 2 毫秒不标');
  ok(a.receipt.keyCoverage === 1 && /来源账单：页页对应 3\/4（缺 4）/.test(a.receipt.summary) && /无据数字 1 处已标黄/.test(a.receipt.summary), `③ 要点覆盖 ${a.receipt.keyCoverage}，账单一句话可读`);
  const at = sc.auditLectureScript({ script, pages: pages.slice(0, 3), byPage: packs.byPage, materialsText: corpus.map((p) => p.text).join('\n'), mode: 'textbook', mark: false });
  ok(at.receipt.pass === false && !at.script.includes('⚠无据') && at.receipt.modeLabel === '以教材为本', '③ 以教材为本档要求 80%：67% 不过；mark:false 不改稿');
  const pptPages = [{ pageNumber: 1, pageType: '封面', title: 'x' }, { pageNumber: 2, pageType: '知识讲解', title: '光电效应原理', speakerNotes: '〔来源：教材.md·第1段〕' }, { pageNumber: 3, pageType: '知识讲解', title: '轴线', keyContent: ['180 度轴线'], speakerNotes: '' }, { pageNumber: 4, pageType: '课堂练习', title: '越轴判断练习', speakerNotes: '〔来源：教材.md·第2段〕' }];
  const pr = sc.auditPptPages({ pages: pptPages, designContent: design, pageBudget: { min: 9, max: 12 } });
  ok(pr.keyPointsCovered === 3 && pr.keyPointsMissing.join(',') === '色温冷暖' && pr.contentPages === 3 && pr.citedPages === 2 && pr.citationRate === 0.67 && pr.inBudget === false && pr.pass === false, `③ 课件审计：知识点 3/4（缺色温）· 内容页出处 2/3 · 页数 4 不在预算 9–12 内`);
  ok(sc.MODES.balanced.minCitationRate === 0.6 && sc.DEFAULT_MODE === 'balanced' && sc.modeOf({}) === 'balanced' && sc.modeOf({ sourceMode: 'textbook' }) === 'textbook' && sc.modeOf({ sourceMode: 'x' }) === 'balanced', '③ 三档：默认均衡 60%（老师拍板），非法值回默认');
  process.env.YUKE_SOURCE_CONTRACT = '0'; ok(!sc.enabled(), '③ 安全阀 YUKE_SOURCE_CONTRACT=0'); delete process.env.YUKE_SOURCE_CONTRACT; ok(sc.enabled(), '③ 默认开');

  // ③-b 定点重写（第 3 步，2026-09-08 老师「全部开工」）：只重写缺页 / 有证据没出处的页；教材档无据留白
  const aiCalls = [];
  const fakeAi = (reply) => ({ chatJson: async ({ userPrompt }) => { aiCalls.push(userPrompt); return typeof reply === 'function' ? reply(userPrompt) : reply; } });
  const a0 = sc.auditLectureScript({ script, pages, byPage: packs.byPage, materialsText: corpus.map((p) => p.text).join('\n'), mode: 'balanced', mark: false });
  const rw = await sc.reworkLectureScript({ script, pages, byPage: packs.byPage, audit: a0.receipt, mode: 'balanced', aiClient: fakeAi('## 第 4 页 · 《总结》\n本页小结：光电效应阈值频率〔来源：教材.md·第1段〕。'), systemPrompt: 'sys', skeletonBase: script, totalMinutes: 90 });
  ok(aiCalls.length === 1 && /只重写第 4 页/.test(aiCalls[0]) && /含末页：写收尾/.test(aiCalls[0]) && /不写开场/.test(aiCalls[0]), '③-b 均衡档：只把缺的第 4 页发去重写（含末页收尾、不写开场）');
  ok(rw.receipt.reworked.join(',') === '4' && rw.receipt.missingPages.length === 0 && rw.receipt.pass === true && /## 第 4 页 · 《总结》/.test(rw.script) && rw.script.indexOf('## 第 1 页') < rw.script.indexOf('## 第 4 页'), `③-b 拿回第 4 页按页序拼回，账单过（${rw.receipt.summary}）`);
  aiCalls.length = 0;
  const byPageNo4 = new Map([...packs.byPage].filter(([k]) => k !== 4));   // 第 4 页（案例展示）无证据；第 1 页（导入）无证据但属结构页
  const rwT = await sc.reworkLectureScript({ script, pages, byPage: byPageNo4, audit: sc.auditLectureScript({ script, pages, byPage: byPageNo4, mode: 'textbook', mark: false }).receipt, mode: 'textbook', aiClient: { chatJson: async () => { aiCalls.push(1); throw new Error('模型超时'); } }, systemPrompt: 'sys', skeletonBase: script, totalMinutes: 90 });
  ok(aiCalls.length === 1 && rwT.receipt.reworkTargets.join(',') === '3,4' && rwT.receipt.reworked.length === 0 && rwT.receipt.blankedPages.join(',') === '4' && /第 4 页[^\n]*\n+〔素材不足/.test(rwT.script) && /留白 4 页/.test(rwT.receipt.summary) && /## 第 1 页 · 《导入》\n同学们/.test(rwT.script), '③-b 教材档：目标 = 缺页 4 + 有据没出处的 3；重写失败保留原稿；无据内容页 4 留白，导入页 1 不留白');
  const rwF = await sc.reworkLectureScript({ script, pages: pages.slice(0, 3), byPage: packs.byPage, audit: sc.auditLectureScript({ script, pages: pages.slice(0, 3), byPage: packs.byPage, mode: 'free', mark: false }).receipt, mode: 'free', aiClient: fakeAi('x'), systemPrompt: 'sys', skeletonBase: script });
  ok(rwF.receipt.reworkTargets.length === 0 && rwF.receipt.reworked.length === 0 && rwF.receipt.blankedPages.length === 0, '③-b 自由档 / 已达标：不发重写、不留白');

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
  ok(/buildLectureEvidencePacks\(\{ materials: cmE, pages: pptOutline\.pages/.test(lh) && /pptSkeletonText = sc\.injectEvidenceIntoSkeleton\(pptSkeletonBase, evidencePacks\.byPage\)/.test(lh) && /textbookBlock = ''/.test(lh), '④ 讲稿：按课件页装配证据包，整块素材让位');
  ok(/skeletonForGroup: evidencePacks \? \(g\) => scP\.injectEvidenceIntoSkeleton\(pptSkeletonBase, evidencePacks\.byPage, new Set/.test(lh) && /skeletonForGroup = null/.test(read('src/main/services/lecture-draft-parallel.service.js')), '④ 并行版每组只带自己页的证据');
  ok(/sc\.auditLectureScript\(\{ script: draftScript/.test(lh) && /mode: sc\.modeOf\(wf\), mark: true/.test(lh) && /sourceReceipt,   \/\/ 2026-09-08 来源账单随产物落库/.test(lh) && /slice\(0, evidencePacks \? 30000 : 16000\)/.test(lh), '④ 讲稿：审计标黄 + 账单落库随返回；证据包时 prompt 上限 30000');
  ok(/if \(!a\.receipt\.pass\) \{/.test(lh) && /sc\.reworkLectureScript\(\{ script: draftScript, pages: pptOutline\.pages/.test(lh) && /draftScript = rw\.script; sourceReceipt = rw\.receipt;/.test(lh), '④ 讲稿：审计不过 → 定点重写一轮，稿子与账单替换');
  ok(/sourceMode = null,\s+\/\/ 2026-09-08 来源契约三档/.test(read('src/main/script/ppt-pipeline-v2.js')) && /mode: _scA\.modeOf\(\{ sourceMode \}\)/.test(read('src/main/script/ppt-pipeline-v2.js')) && /sourceMode = require\('\.\.\/\.\.\/services\/source-contract\.service'\)\.modeOf\(wf0\)/.test(read('src/main/ipc/v2/ppt.handlers.js')), '④ 课件：档位从课程设置（workflowState.sourceMode）读进管线审计');
  const pp = read('src/main/script/ppt-pipeline-v2.js');
  ok(/buildDesignEvidencePacks\(\{ materials: courseMaterials, designContent/.test(pp) && /contentPageBudget\(designContent/.test(pp) && /pageBudget \? pageBudget\.line : ''/.test(pp) && /auditPptPages\(\{ pages, designContent/.test(pp) && /rawPlan: \{ pages, mainAccentColor, sourceReceipt, visualReceipt: [^,]+, pageBudget/.test(pp), '④ 提纲：按知识点证据包 + 内容预算行 + 课件审计随 rawPlan');
  ok(/rawPlan\.sourceReceipt = r\.sourceReceipt/.test(read('src/main/ipc/v2/ppt.handlers.js')) && /sourceReceipt: \(rawPlan && rawPlan\.sourceReceipt\)/.test(read('src/main/ipc/v2/ppt.handlers.js')), '④ 课件 handler：账单随 rawPlan 与返回');
  const pm = read('prompts/ppt-page-detail.md');
  ok(!/课堂档|精讲档|16-18 页|10-12 页/.test(pm) && /配图页占比 ≥ 65%/.test(pm) && /自检（按本节实际页数）/.test(pm), '④ 页级 prompt：学时档已推倒，改按比例 + 页数由内容预算决定');
  ok(!/精讲档（10-12 页）/.test(read('src/main/v2/quality.js')) && !/广纺织标准 16-18 页\/4学时/.test(read('scripts/verify-delivery-gate.js')), '④ quality / 交付门禁文案同改（四层一致）');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
