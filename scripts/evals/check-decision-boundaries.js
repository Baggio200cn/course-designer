'use strict';
// 对照外部观测评分，绝不把期望答案当模型输出。无观测时只导出盲卷模板。
const fs = require('fs');
const path = require('path');
const { hash } = require('./decision-evidence');
const suite = require('./fixtures/decision-boundaries-v1.json');
const signature = hash(suite);
function blind() {
  return { suiteVersion: suite.version, suiteHash: signature, observer: '', cases: suite.cases.map(({ id, rule, text, sources }) => ({ id, rule, text, sources, verdict: null, reason: '' })) };
}
function evaluate(observations) {
  if (observations.suiteHash !== signature || !observations.observer?.trim()) throw Error('考卷版本不匹配或缺少评判来源');
  if (!Array.isArray(observations.cases)) throw Error('缺少观测数组');
  const seen = new Set();
  for (const o of observations.cases) {
    if (seen.has(o.id) || !suite.cases.some(c => c.id === o.id)) throw Error('重复或未知题目');
    if (!['pass', 'fail', 'review'].includes(o.verdict) || !o.reason?.trim()) throw Error('观测结论或依据不完整');
    seen.add(o.id);
  }
  const rows = suite.cases.map(c => {
    const o = observations.cases.find(x => x.id === c.id);
    return { id: c.id, rule: c.rule, expected: c.expected, observed: o?.verdict || 'missing', correct: o ? c.expected === o.verdict : null };
  });
  const rate = (n, d) => ({ numerator: n, denominator: d, rate: d ? n / d : null });
  const measured = rows.filter(r => r.observed !== 'missing');
  const bad = measured.filter(r => r.expected === 'fail'); const good = measured.filter(r => r.expected === 'pass');
  return { suiteVersion: suite.version, suiteHash: signature, observer: observations.observer, scope: suite.scope,
    coverage: rate(measured.length, rows.length), exact: rate(measured.filter(r => r.correct).length, measured.length),
    falsePass: rate(bad.filter(r => r.observed === 'pass').length, bad.length),
    falseBlock: rate(good.filter(r => r.observed === 'fail').length, good.length),
    expectedReview: rate(measured.filter(r => r.expected === 'review' && r.observed === 'review').length, measured.filter(r => r.expected === 'review').length),
    rows, note: '这是规则派生短案例校准结果，不是线上准确率；缺题不通过，不自动更新标准答案。' };
}
module.exports = { suite, signature, blind, evaluate };
if (require.main === module) {
  try {
    const i = process.argv.indexOf('--observations');
    console.log(JSON.stringify(i < 0 ? blind() : evaluate(JSON.parse(fs.readFileSync(path.resolve(process.argv[i + 1]), 'utf8').replace(/^\uFEFF/, ''))), null, 2));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
