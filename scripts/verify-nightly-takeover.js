'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { casesFor } = require('./evals/cases');
const { negativeControls } = require('./evals/fixture-preflight');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-takeover-'));
const day = '2026-11-13';
const at = day + 'T00:00:00Z';
const commit = 'a'.repeat(40);
const dir = path.join(root, 'evals', 'nightly-' + day);
const items = casesFor({ suite: 'smoke', split: 'all' }).map(({ id }) => ({ id, status: 'review' }));
const summary = {
  at, day, expected: items.length, items, counts: { review: items.length }, brokenSteps: [],
  rules: { commit, sourceFingerprint: 'a'.repeat(64) },
  controls: negativeControls(),
  budget: { calls: 18, phases: { generation: { calls: 9 }, judgement: { calls: 9 } } },
};

function verify(value) {
  fs.writeFileSync(path.join(dir, 'nightly-summary.json'), JSON.stringify(value));
  const run = spawnSync(process.execPath, [
    path.join(__dirname, 'deploy', 'verify-platform-nightly-takeover.js'),
    root, day, commit, String(Date.parse(at) / 1000), '123',
  ], { encoding: 'utf8' });
  if (run.error) throw run.error;
  return run;
}

try {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(root, 'platform-eval-' + day + '.json'),
    JSON.stringify({ invocationId: 'a'.repeat(32), pid: 123, instrumentHealthy: true, evaluationAt: at, mode: 'evaluation-only' }));
  const valid = verify(summary);
  assert.equal(valid.status, 0, valid.stderr);
  for (const patch of [
    { items: items.slice(1) },
    { controls: summary.controls.slice(1) },
    { budget: null },
    { budget: { calls: 18, phases: { generation: { calls: 18 }, judgement: { calls: 0 } } } },
    { rules: { ...summary.rules, sourceFingerprint: 'invalid' } },
    { counts: { passed: items.length } },
  ]) assert.notEqual(verify({ ...summary, ...patch }).status, 0);
  console.log('PASS nightly takeover receipt: complete accepted; six invalid variants rejected.');
} finally {
  fs.rmSync(root, { recursive: true });
}
