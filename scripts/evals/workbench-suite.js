'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { evaluatePptReferenceGate } = require('../../src/main/services/ppt-reference-gate.service');
const { fingerprint } = require('../../src/main/services/course-material-write.service');
const { reminderWindow } = require('../../src/main/services/teacher-retention-inventory.service');

const checks = {
  reference({ confirmed, theme }) {
    const refs = ['style', 'content', 'imageStyle'].map((purpose, i) => ({ purpose, confirmed: confirmed[i] }));
    if (theme) refs[0].courseTheme = {
      background: '#FFFFFF', textColor: '#202020', accentColor: '#16745A', titleFont: 'Arial', bodyFont: 'Arial',
      density: 'one concept per page', layout: 'headline and one example', marginPercent: 6, contentLayout: 'stacked',
    };
    return evaluatePptReferenceGate({ refs }).code || 'passed';
  },
  material({ field, before, after }) {
    return fingerprint([{ id: 'fixture', [field]: before }]) === fingerprint([{ id: 'fixture', [field]: after }])
      ? 'unchanged' : 'changed';
  },
  retention({ stored, now }) {
    return reminderWindow(stored, new Date(now));
  },
};

const split = process.argv[2] || 'train';
assert(['train', 'heldout'].includes(split));
const bytes = fs.readFileSync(path.join(__dirname, 'fixtures', 'workbench-v1.json'));
const { version, cases } = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const ids = new Set();
const families = new Map();
for (const item of cases) {
  assert(item.id && !ids.has(item.id) && Object.hasOwn(checks, item.check));
  assert(['train', 'heldout'].includes(item.split) && item.family && item.why && Object.hasOwn(item, 'expected'));
  assert(!families.has(item.family) || families.get(item.family) === item.split);
  ids.add(item.id);
  families.set(item.family, item.split);
}
const selected = cases.filter(item => item.split === split);
assert(selected.length);
const rows = selected.map(item => {
  try {
    assert.deepEqual(checks[item.check](item.input), item.expected);
    return { id: item.id, status: 'passed' };
  } catch {
    return { id: item.id, status: 'failed' };
  }
});
console.log(JSON.stringify({ version, split, sha256: createHash('sha256').update(bytes).digest('hex'), rows, paidCalls: 0 }, null, 2));
process.exitCode = rows.some(row => row.status !== 'passed') ? 1 : 0;
