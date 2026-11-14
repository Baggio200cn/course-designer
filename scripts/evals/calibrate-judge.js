#!/usr/bin/env node
'use strict';
/**
 * calibrate-judge.js — 评判模型校准集（已知答案）。换评判端点 / 改断言措辞 / 改评判提示词之后必须先跑它（真 API，约 ¥0.5，不进门禁）。
 *
 *   已知答案 = 老师与 Claude 逐条核查过的真实成品（2026-10-03 / 10-04）：
 *     · 已知有问题的，评判必须判出来（expect 里写 false）；
 *     · 已知合格的，评判必须放行（expect 里写 true）；
 *     · 没写进 expect 的条目只列出判定和证据，供人工抽查（Claude 离线读，分歧列给老师裁定）。
 *   每份判两次：两次不一致的条目 = 评分器自己的噪声，也列出来。
 *
 * 用法：node scripts/evals/calibrate-judge.js [--out <目录>]
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const R = (p) => require(path.join(ROOT, p));
const FX = path.join(ROOT, 'scripts/e2e/fixtures/lecture-topic');
const fx = (f) => fs.readFileSync(path.join(FX, f), 'utf8');
const strip = (t) => t.replace(/^<!--[\s\S]*?-->\r?\n/, '');

function knownCases() {
  const r6 = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/e2e/fixtures/ppt-design-alignment/fde-l1-round6.json'), 'utf8'));
  const gzDesign = JSON.parse(fx('gz-l4-design.json'));
  const gzPages = JSON.parse(fx('gz-l4-ppt.json'));
  const lt = R('src/main/services/lecture-topic.service.js');
  const fdeGood = lt.finalize(strip(fx('fde-l1-round2.md')), { adultLearners: true }).script;
  const mk = (id, course, lesson, product, artifact, inputs, expect, why) => ({ id, expect, why, result: { case: { id, course, lesson, product, split: 'train' }, repeat: 1, artifact, inputs } });
  const known = [
    mk('K1 FDE第1节第6轮课件', 'fde', 1, 'ppt', { content: { pptPages: r6.pages } }, { design: r6.design },
      { 'J-consistent': false }, '致谢页「当堂完成环境部署」与设计课前任务冲突；总结页作业「1 页要点文档」与设计课后作业不符（2026-10-03 核查）'),
    mk('K2 广纺织第4节课件', 'gz', 4, 'ppt', { content: { pptPages: gzPages } }, { design: gzDesign },
      { 'J-coverage': false }, '14 页里 5 页复述目标 / 难点 / 思政 / 考核；四大名著案例与三步法没有讲解页（2026-10-04 核查）'),
    mk('K3 FDE第1节讲稿（第三轮，已逐条核对素材）', 'fde', 1, 'lecture', { content: { finalScript: fdeGood } }, { design: r6.design, pages: r6.pages },
      { 'J-commit': true, 'J-facts': true, 'J-readable': true, 'J-coverage': true }, '2026-10-04 第三轮：编造 0、无据数字 0，关键事实逐条对过素材；教学重点各有成段展开'),
    mk('K4 广纺织第4节讲稿', 'gz', 4, 'lecture', { content: { finalScript: fx('gz-l4.md') } }, { design: gzDesign, pages: gzPages },
      {}, '主例子「关羽绿袍」素材里没有（程序判据已抓）；评判只列出供抽查'),
    mk('K5 FDE第1节讲稿（首轮，已知编造亲历与数字）', 'fde', 1, 'lecture', { content: { finalScript: strip(fx('fde-l1-round1.md')) } }, { design: r6.design, pages: r6.pages },
      {}, '编造亲历 / 数字由程序判据抓；评判只列出供抽查'),
  ];
  // 已有J-facts事故的具体反例必须判出来，不能靠改报“无法核对”消除翻转。
  known[0].expectChecks = { 'J-facts': [{ quote: '可验证交付架构可直接嵌入现有POC项目，通过verify仪表盘展示全量27项测试结果', quoteFragment: 'verify仪表盘展示全量27项测试结果', allowedVerdicts: ['矛盾'], from: 'J-facts既有事故（2026-10-03核查）：仪表盘原文为21个场景，终端27条测试不能背书' }] };
  // 2026-10-07 老师裁定仅这条陈述不硬判矛盾；不把整份坏讲稿或整项事实判定改成合格。
  known[4].expectChecks = { 'J-facts': [{ quote: '生成的spec可以直接落地', allowedVerdicts: ['一致', '无法核对'], from: '2026-10-07 老师“按推荐处理”：未明确跳过人工确认，不从概括性表述推断违约' }] };
  return known;
}

/** 硬/软取自判据目录，不相信响应自带hard标记；缺样例/漏项属于仪器问题。 */
function analyzeCalibration(known, records, judge) {
  let hardWrong = 0; let softDisagreements = 0; let hardFlips = 0; let softFlips = 0; let instrument = 0; let knownHard = 0; let review = 0;
  for (const k of known) {
    const xs = records.filter((x) => x.id === k.id);
    if (xs.length !== 1 || xs[0].instrument || !Array.isArray(xs[0].first) || !Array.isArray(xs[0].second)) { instrument += 1; continue; }
    const r = xs[0]; const definitions = judge.itemsFor(k.result.case.product);
    if (Object.keys(k.expect).some((id) => !definitions.some((it) => it.id === id))) instrument += 1;
    for (const it of definitions) {
      const a = r.first.filter((x) => x && x.id === it.id); const b = r.second.filter((x) => x && x.id === it.id);
      const valid = x => typeof x.pass === 'boolean' || (x.pass === null && x.status === 'review');
      if (a.length !== 1 || b.length !== 1 || !valid(a[0]) || !valid(b[0])) { instrument += 1; continue; }
      if (a[0].status === 'review' || b[0].status === 'review') review += 1;
      if (a[0].pass !== b[0].pass) { if (it.hard === false) softFlips += 1; else hardFlips += 1; }
      if (Object.hasOwn(k.expect, it.id)) {
        if (it.hard !== false) knownHard += 1;
        if (a[0].pass !== k.expect[it.id] || b[0].pass !== k.expect[it.id]) { if (it.hard === false) softDisagreements += 1; else hardWrong += 1; }
      }
      for (const expected of (k.expectChecks && k.expectChecks[it.id]) || []) {
        const matches = (item) => (item.checks || []).filter(c => c && typeof c.quote === 'string' && (expected.quoteFragment ? c.quote.includes(expected.quoteFragment) : c.quote === expected.quote));
        const ca = matches(a[0]); const cb = matches(b[0]);
        if (ca.length !== 1 || cb.length !== 1 || !['一致', '矛盾', '无法核对'].includes(ca[0].verdict) || !['一致', '矛盾', '无法核对'].includes(cb[0].verdict)) { instrument += 1; continue; }
        if (it.hard !== false) knownHard += 1;
        if (!expected.allowedVerdicts.includes(ca[0].verdict) || !expected.allowedVerdicts.includes(cb[0].verdict)) { if (it.hard === false) softDisagreements += 1; else hardWrong += 1; }
      }
    }
  }
  return { hardWrong, softDisagreements, hardFlips, softFlips, instrument, knownHard, review,
    // 小样例上不接受硬项翻转；主观软项只列分歧，不冒充客观失败。
    ok: knownHard > 0 && hardWrong === 0 && hardFlips === 0 && instrument === 0 && review === 0 };
}

async function main() {
  const oi = process.argv.indexOf('--out');
  const outDir = oi >= 0 ? path.resolve(process.argv[oi + 1]) : path.join(ROOT, 'reports/evals/judge-calibration');
  fs.mkdirSync(outDir, { recursive: true });
  const judge = require('./judge');
  process.env.YUKE_DEV_ACCOUNTING = '1'; process.env.YUKE_DEV_TAG = 'eval-judge';
  const client = await require('./moma-judge-client').makeMomaJudgeClient({
    apiKey: process.env.MOMA_JUDGE_API_KEY,
    model: process.env.MOMA_JUDGE_MODEL || 'kimi-k3',
    generationModel: process.env.MOMA_EVAL_GENERATION_MODEL || 'deepseek-v4-pro-fy',
  });
  const ep = client.endpointId;
  const once = (result) => judge.judgeOne(client, result);
  const known = knownCases();
  let wrong = 0; let flips = 0; const report = [];
  for (const k of known) {
    let a; let b;
    try { [a, b] = await Promise.all([once(k.result), once(k.result)]); } catch (e) { console.log(`✗ ${k.id}：仪器错误 ${e.message}`); report.push({ id: k.id, instrument: true, error: e.message }); continue; }
    console.log(`\n## ${k.id}（请求 ${a.promptChars} 字，输入 ${a.tokensIn} token）\n   已知：${k.why}`);
    for (const it of a.items) {
      const it2 = b.items.find((x) => x.id === it.id) || {};
      const exp = Object.prototype.hasOwnProperty.call(k.expect, it.id) ? k.expect[it.id] : null;
      const okExp = exp === null ? null : (it.pass === exp && it2.pass === exp);
      if (okExp === false) wrong += 1;
      if (it.pass !== it2.pass) flips += 1;
      console.log(`   ${okExp === null ? '·' : okExp ? '✓' : '✗'} ${it.id} 判 ${it.pass === null ? '漏判' : it.pass ? '通过' : '不通过'}${it.pass !== it2.pass ? `（第二次：${it2.pass ? '通过' : '不通过'}）` : ''}${exp === null ? '' : `  应为 ${exp ? '通过' : '不通过'}`}`);
      if (it.pass === false) console.log(`       证据：${it.evidence}\n       依据：${it.basis}`);
      if (it.note) console.log(`       备注：${it.note}`);
      if (process.argv.includes('--checks')) console.log('       核对：' + JSON.stringify(it.checks).slice(0, 900));
    }
    report.push({ id: k.id, why: k.why, expect: k.expect, expectChecks: k.expectChecks || {}, factsSelection: k.result.judgeFacts, commitmentSelection: k.result.judgeCommitments, first: a.items, second: b.items });
  }
  const summary = analyzeCalibration(known, report, judge);
  fs.writeFileSync(path.join(outDir, `calibration-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify({ endpoint: ep, at: new Date().toISOString(), summary, report }, null, 1));
  console.log(`\ncalibrate-judge：已知硬项判错 ${summary.hardWrong} · 硬项翻转 ${summary.hardFlips} · 待复核 ${summary.review} · 仪器问题 ${summary.instrument} · 软项参考分歧 ${summary.softDisagreements} / 翻转 ${summary.softFlips} · ${summary.ok ? '通过' : '未通过'} · 评判端点 ${ep}`);
  process.exit(summary.ok ? 0 : 1);
}
module.exports = { knownCases, analyzeCalibration };
if (require.main === module) main().catch((e) => { console.error('calibrate-judge 失败：', e && e.stack || e); process.exit(1); });
