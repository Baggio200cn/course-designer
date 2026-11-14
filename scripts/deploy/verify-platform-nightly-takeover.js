'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [reports, day, commit, started, pid] = process.argv.slice(2);
const summary = JSON.parse(fs.readFileSync(path.join(reports, 'evals', 'nightly-' + day, 'nightly-summary.json')));
const receipt = JSON.parse(fs.readFileSync(path.join(reports, 'platform-eval-' + day + '.json')));
assert(/^[a-f0-9]{32}$/.test(receipt.invocationId) && Number(pid) > 0 && receipt.pid === Number(pid));
assert.equal(receipt.evaluationAt, summary.at);
assert.equal(receipt.instrumentHealthy, true);
assert.equal(receipt.mode, 'evaluation-only');
assert.equal(summary.day, day);
assert(Date.parse(summary.at) >= Number(started) * 1000, '评测结果早于新版服务启动');
assert(summary.rules?.commit && commit.startsWith(summary.rules.commit));
assert.match(summary.rules.sourceFingerprint || '', /^[a-f0-9]{64}$/);
assert.equal(summary.brokenSteps.length, 0);
const expected = require('../evals/cases').casesFor({ suite: 'smoke', split: 'all' }).map(item => item.id).sort();
assert.equal(summary.expected, expected.length);
assert.deepEqual(summary.items.map(item => item.id).sort(), expected);
assert(summary.items.every(item => ['passed', 'failed', 'generation-failed', 'review'].includes(item.status)));
const actualCounts = {};
for (const { status } of summary.items) actualCounts[status] = (actualCounts[status] || 0) + 1;
for (const status of new Set([...Object.keys(actualCounts), ...Object.keys(summary.counts)])) {
  assert.equal(summary.counts[status], actualCounts[status] || 0, status);
}
const controls = require('../evals/fixture-preflight').negativeControls();
const recordedControls = (summary.controls || []).map(({ id, expected, observed, status }) => ({ id, expected, observed, status }));
assert.deepEqual(recordedControls.sort((a, b) => a.id.localeCompare(b.id)),
  controls.sort((a, b) => a.id.localeCompare(b.id)));
assert(controls.every(item => item.status === 'expected-reject'));
const calls = summary.budget?.calls;
const generation = summary.budget?.phases?.generation?.calls;
const judgement = summary.budget?.phases?.judgement?.calls;
assert([calls, generation, judgement].every(n => Number.isInteger(n) && n >= 0));
assert(calls === generation + judgement && calls <= 160 && generation > 0 && generation <= 100 && judgement > 0 && judgement <= 60);
