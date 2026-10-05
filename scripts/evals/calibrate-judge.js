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
  return [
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
}

(async () => {
  const oi = process.argv.indexOf('--out');
  const outDir = oi >= 0 ? path.resolve(process.argv[oi + 1]) : path.join(ROOT, 'reports/evals/judge-calibration');
  fs.mkdirSync(outDir, { recursive: true });
  const judge = require('./judge');
  const ep = fs.readFileSync(path.join(ROOT, '.claude/autopilot/judge-endpoint.txt'), 'utf8').trim();
  process.env.YUKE_DEV_ACCOUNTING = '1'; process.env.YUKE_DEV_TAG = 'eval-judge';
  const client = judge.makeJudgeClient(ep);
  const once = (result) => judge.judgeOne(client, result);
  let wrong = 0; let flips = 0; const report = [];
  for (const k of knownCases()) {
    let a; let b;
    try { [a, b] = await Promise.all([once(k.result), once(k.result)]); } catch (e) { console.log(`✗ ${k.id}：仪器错误 ${e.message}`); wrong += 1; continue; }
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
    report.push({ id: k.id, why: k.why, expect: k.expect, first: a.items, second: b.items });
  }
  fs.writeFileSync(path.join(outDir, `calibration-${new Date().toISOString().slice(0, 10)}.json`), JSON.stringify({ endpoint: ep, at: new Date().toISOString(), report }, null, 1));
  console.log(`\ncalibrate-judge：已知答案判错 ${wrong} 条 · 两次判定不一致 ${flips} 条 · 评判端点 ${ep}`);
  process.exit(wrong ? 1 : 0);
})().catch((e) => { console.error('calibrate-judge 失败：', e && e.stack || e); process.exit(1); });
