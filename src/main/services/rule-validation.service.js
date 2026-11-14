'use strict';

const { createHash } = require('node:crypto');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fingerprint = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// Consume decisions produced by the internal runner, never browser-submitted
// scores. Both arms must use the same frozen cases and judging configuration.
function compare({ candidate, cases, baseline, trial, runnerHash, judgeHash }) {
  if (!candidate?.id || !candidate.organizationId || !candidate.ruleText
    || !fingerprint(runnerHash) || !fingerprint(judgeHash)) throw new Error('候选或运行配置缺少版本凭据。');
  if (!Array.isArray(cases) || !Array.isArray(baseline) || !Array.isArray(trial)) {
    throw new Error('缺少冻结用例或对照运行结果。');
  }
  const ids = new Set();
  const splits = new Map();
  for (const item of cases) {
    if (!item.id || !item.lineage || ids.has(item.id) || !fingerprint(item.inputHash)
      || !['development', 'regression'].includes(item.split)
      || !['pass', 'block', 'review'].includes(item.expected)
      || (splits.has(item.lineage) && splits.get(item.lineage) !== item.split)) {
      throw new Error('冻结用例重复、缺少依据或存在同源跨集。');
    }
    ids.add(item.id);
    splits.set(item.lineage, item.split);
  }
  if (new Set(splits.values()).size !== 2) throw new Error('需要独立的开发集和回归集。');
  function index(rows) {
    const map = new Map();
    for (const row of rows) {
      if (!ids.has(row.id) || map.has(row.id)) throw new Error('运行包含重复或未冻结的用例。');
      map.set(row.id, row);
    }
    return map;
  }
  const control = index(baseline);
  const experiment = index(trial);
  const results = cases.map(item => {
    const previous = control.get(item.id);
    const current = experiment.get(item.id);
    const valid = [previous, current].every(row => row?.inputHash === item.inputHash
      && row.status === 'completed' && fingerprint(row.outputHash)
      && ['pass', 'block', 'review'].includes(row.decision));
    const before = valid ? previous.decision : null;
    const after = valid ? current.decision : null;
    return { id: item.id, split: item.split, expected: item.expected, before, after,
      outcome: !valid ? 'unmeasured' : after === item.expected
        ? (before === after ? 'unchanged' : 'fixed')
        : (before === item.expected ? 'regressed' : 'unresolved') };
  });
  const passed = results.some(row => row.split === 'regression' && row.outcome === 'fixed')
    && results.every(row => row.outcome === 'fixed' || row.outcome === 'unchanged');
  const receipt = {
    candidateHash: digest(candidate), datasetHash: digest(cases), runnerHash, judgeHash,
    baselineHash: digest(baseline), trialHash: digest(trial), passed, results,
  };
  return { ...receipt, receiptHash: digest(receipt) };
}

module.exports = { compare };
