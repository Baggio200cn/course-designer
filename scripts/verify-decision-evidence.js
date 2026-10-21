'use strict';
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const e = require('./evals/decision-evidence');
const b = require('./evals/check-decision-boundaries');
const human = require('./evals/human-review');
const judge = require('./evals/judge');
const ops = require('./deploy/nightly-ops');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-decision-evidence-'));
let count = 0;
const test = (name, fn) => { fn(); count++; console.log(`✓ ${name}`); };
try {
  const r = { case: { id: 'test-design', course: 'gz', lesson: 5, product: 'design', split: 'train' }, repeat: 1,
    artifact: { content: {} }, inputs: {}, judge: { endpoint: 'test-only', stage1Policy: human.POLICY,
      criteriaVersion: judge.CRITERIA_VERSION, items: judge.itemsFor('design').map(x => ({ id: x.id, pass: true, checks: [] })) } };
  r.judge.contextHash = judge.judgingContextHash(r);
  const filename = 'test-design.r1.json';
  fs.writeFileSync(path.join(temp, filename), JSON.stringify(r));
  test('机器全绿但无人工时，漏放和误拦均未测', () => {
    const m = e.collect(temp).metrics;
    assert.equal(m.falsePass.rate, null); assert.equal(m.falseBlock.rate, null); assert.equal(m.humanReviewedArtifacts, 0);
  });
  const decision = { id: r.case.id, repeat: 1, fingerprint: human.fingerprint(r), reviewer: 'TEST ONLY', reason: 'synthetic verification', extractionReviewed: true,
    items: r.judge.items.map((x, i) => ({ id: x.id, pass: i !== 0, basis: 'TEST ONLY basis' })) };
  test('真实人工验证路径比较，能计入机器绿灯漏判', () => {
    const receipt = e.receipt(r, filename, [decision]); const m = e.summarize([receipt]);
    assert(receipt.validForComparison); assert.equal(m.falsePass.numerator, 1); assert.equal(m.falsePass.denominator, 1);
  });
  test('产物变化使旧人工结论失效', () => {
    const changed = { ...r, artifact: { content: { title: 'changed' } } };
    const m = e.summarize([e.receipt(changed, filename, [decision])]); assert.equal(m.comparedRules, 0);
  });
  test('人工未复核全文抽取不能进入比较', () => {
    const x = e.receipt(r, filename, [{ ...decision, extractionReviewed: false }]);
    assert(!x.validForComparison); assert(x.warnings.length);
  });
  test('误拦、漏放和待定分母独立，未知不算通过', () => {
    const m = e.summarize([{ validForComparison: true, claims: [
      { human: 'pass', machine: 'fail' }, { human: 'fail', machine: 'pass' },
      { human: 'fail', machine: 'review' }, { human: 'pass', machine: 'review' },
    ] }]);
    assert.equal(m.falsePass.rate, .5); assert.equal(m.falseBlock.rate, .5); assert.equal(m.deferredAmongReviewed.rate, .5);
  });
  test('软项建议不计为硬拦截错误', () => {
    const m = e.summarize([{ validForComparison: true, claims: [{ hard: false, human: 'pass', machine: 'fail' }] }]);
    assert.equal(m.comparedRules, 0); assert.equal(m.falseBlock.rate, null);
  });
  test('留出题不导出，损坏文件单列', () => {
    fs.writeFileSync(path.join(temp, 'heldout.r1.json'), JSON.stringify({ ...r, case: { ...r.case, split: 'heldout', id: 'SECRET' } }));
    fs.writeFileSync(path.join(temp, 'broken.r1.json'), '{');
    const result = e.collect(temp); assert.equal(result.heldoutExcluded, 1); assert.equal(result.errors.length, 1);
    assert.equal(result.metrics.receiptCoverage.denominator, 2, '损坏记录不能从凭据覆盖分母消失');
    assert(!JSON.stringify(result).includes('SECRET'));
  });
  test('重复生成凭据幂等且不修改原始记录', () => {
    const before = fs.readFileSync(path.join(temp, filename), 'utf8'); const a = e.write(temp); const z = e.write(temp);
    assert.equal(a.file, z.file); assert.equal(fs.readFileSync(path.join(temp, filename), 'utf8'), before);
    assert(e.lines(a).join('\n').includes('未测'));
  });
  test('夜巡真实汇总入口接入凭据，非只测独立工具', () => {
    const lines = ops.collectOps({ reportsDir: path.join(temp, 'reports'), day: '2026-10-20', findings: [],
      evalSummary: { runDir: temp, items: [], counts: {}, brokenSteps: [] }, version: 'TEST' });
    assert(lines.some(x => x.includes('判断凭据与双向核查'))); assert(lines.some(x => x.includes('未测')));
  });
  test('凭据读取失败不伪造零错误', () => {
    const lines = ops.collectOps({ reportsDir: path.join(temp, 'reports2'), day: '2026-10-20', findings: [],
      evalSummary: { runDir: path.join(temp, 'absent'), items: [], counts: {}, brokenSteps: [] }, version: 'TEST' });
    assert(lines.some(x => x.includes('生成失败')));
  });
  test('24个案例12组对照，盲卷不含答案和判据理由', () => {
    assert.equal(b.suite.cases.length, 24); assert.equal(new Set(b.suite.cases.map(x => x.pair)).size, 12);
    for (const x of b.blind().cases) { assert.equal(x.verdict, null); assert(!('expected' in x)); assert(!('basis' in x)); }
  });
  test('没有观测，覆盖为0且准确率未测', () => {
    const result = b.evaluate({ suiteHash: b.signature, observer: 'TEST', cases: [] });
    assert.equal(result.coverage.rate, 0); assert.equal(result.exact.rate, null);
  });
  test('错放、误拦、未知与缺题不会被洗成绿灯', () => {
    const result = b.evaluate({ suiteHash: b.signature, observer: 'TEST', cases: [
      { id: 'C01', verdict: 'fail', reason: 'deliberate false block' },
      { id: 'C18', verdict: 'pass', reason: 'deliberate false pass' },
      { id: 'C02', verdict: 'review', reason: 'unknown stays review' },
    ] });
    assert.equal(result.falseBlock.rate, 1); assert.equal(result.falsePass.rate, 1); assert.equal(result.expectedReview.rate, 1);
    assert.equal(result.coverage.denominator, 24); assert.equal(result.exact.numerator, 1);
  });
  test('拒绝旧卷、重复记录和无理由判断', () => {
    assert.throws(() => b.evaluate({ suiteHash: 'old', observer: 'TEST', cases: [] }));
    const row = { id: 'C01', verdict: 'pass', reason: 'TEST' };
    assert.throws(() => b.evaluate({ suiteHash: b.signature, observer: 'TEST', cases: [row, row] }));
    assert.throws(() => b.evaluate({ suiteHash: b.signature, observer: 'TEST', cases: [{ ...row, reason: '' }] }));
  });
  console.log(`verify-decision-evidence: ${count} scenarios passed`);
} finally {
  assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()));
  assert(path.basename(temp).startsWith('yuke-decision-evidence-'));
  fs.rmSync(temp, { recursive: true, force: true });
}
