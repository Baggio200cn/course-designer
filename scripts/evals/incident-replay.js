'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');
const { negativeControls, inspectCase } = require('./fixture-preflight');
const { casesFor } = require('./cases');
const registry = require('./fixtures/incident-regressions-v1.json');
const ROOT = path.resolve(__dirname, '../..');
const checks = {
  citation: 'scripts/verify-judge-failure-evidence.js', provider: 'scripts/verify-moma-provider.js',
  batch: 'scripts/verify-moma-workflow-failures.js', media: 'scripts/verify-moma-media.js', jojo: 'scripts/test-micro-agent-tools.js',
};
const signals = {
  'theme-precondition': /PPT_(?:THEME|REFS)_MISSING|课件参考闸门未过|考卷前置阻塞|已确认视觉主题/,
  'judge-citation': /讲稿覆盖引用不在正文|不足两条不同原句/,
  'kimi-temperature': /(?:temperature.*not supported for kimi-k3|kimi-k3.*temperature)/i,
  'moma-timeout': /MOMA_UPSTREAM|upstream request timeout/i,
  'seedance-refused': /(?:券余额|券额度)不足|voucher_balance/,
  'jojo-edit': /本轮对话已保存，片头稿未改动|没有返回完整制作方案|未拿到写入权限/,
};
function validateRegistry(data) {
  const groups = new Map();
  const ids = new Set();
  if (data.version !== 1 || !Array.isArray(data.cases)) throw Error('事故库版本异常');
  for (const c of data.cases) {
    if (!c.lineage || !c.expected || !c.source || !['regression', 'tuning', 'heldout'].includes(c.split) ||
        !Object.hasOwn(signals, c.id) || ids.has(c.id) || (c.check !== 'preflight' && !Object.hasOwn(checks, c.check))) throw Error('事故用例身份或验证项无效');
    if (groups.has(c.lineage) && groups.get(c.lineage) !== c.split) throw Error('同源素材不能横跨调参、回归或留出集');
    ids.add(c.id);
    groups.set(c.lineage, c.split);
  }
}

// Read the original diagnostic in memory. Export only controlled identifiers and counts.
// Teacher names, notebook identifiers, filenames, excerpts, requests, and keys never become a fixture here.
function candidateIndex(events) {
  validateRegistry(registry);
  const counts = new Map(); let unmatched = 0;
  for (const event of events) {
    const message = [event.key, event.detail, event.error].filter(x => typeof x === 'string').join(' ');
    const hits = registry.cases.filter(c => c.split !== 'heldout' && signals[c.id].test(message));
    if (!hits.length) unmatched++;
    for (const c of hits) counts.set(c.id, (counts.get(c.id) || 0) + 1);
  }
  return { schema: 'ops-regression-candidates-v1', disposition: 'needs-reproduction',
    received: events.length, unmatched, matches: Array.from(counts, ([id, count]) => ({ id, count })) };
}

function replay({ id = null } = {}) {
  validateRegistry(registry);
  const selected = registry.cases.filter(c => c.split === 'regression' && (!id || c.id === id));
  if (!selected.length) throw Error('没有匹配的公开回归用例');
  const tmpRoot = path.resolve(os.tmpdir());
  const dataRoot = fs.mkdtempSync(path.join(tmpRoot, 'yuke-offline-replay-'));
  // Do not inherit database URLs, school credentials, model settings or production data paths.
  const env = { YUKE_DATA_ROOT: dataRoot, YUKE_PG_URL: 'pglite://memory', NODE_ENV: 'test' };
  for (const key of ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  function runCase(c) {
    if (c.check === 'preflight') {
      const actual = casesFor({ suite: 'smoke' }).filter(c => c.product === 'ppt').map(c => inspectCase(c));
      const ok = actual.length > 0 && negativeControls().every(x => x.status === 'expected-reject') && actual.every(row => ['ready', 'fixture-blocked'].includes(row.status));
      return { id: c.id, status: ok ? 'passed' : 'failed' };
    }
    const args = ['--require', path.join(__dirname, 'offline-replay-guard.js')];
    if (c.check === 'jojo') args.push('-e', "require(process.argv[1])().catch(e => {console.error(e);process.exitCode=1;})");
    args.push(path.join(ROOT, checks[c.check]));
    const result = spawnSync(process.execPath, args, { cwd: ROOT, env, timeout: 120000, encoding: 'utf8' });
    return { id: c.id, check: c.check, status: result.status === 0 && !result.error && !result.signal ? 'passed' : 'failed',
      exitCode: result.status, signal: result.signal || null };
  }
  try { return selected.map(runCase); }
  finally {
    if (path.dirname(path.resolve(dataRoot)) === tmpRoot && path.basename(dataRoot).startsWith('yuke-offline-replay-')) {
      fs.rmSync(dataRoot, { recursive: true, force: true });
    }
  }
}

module.exports = { replay, candidateIndex, validateRegistry };
if (require.main === module) {
  try {
    const arg = name => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
    let output;
    if (arg('--from-queue')) {
      const queue = JSON.parse(fs.readFileSync(arg('--from-queue'), 'utf8'));
      if (!queue.items || Array.isArray(queue.items)) throw Error('请提供 repair-queue.json');
      output = candidateIndex(Object.values(queue.items));
    } else {
      const rows = replay({ id: arg('--case') });
      output = { scope: 'isolated-regression', paidCalls: 0, semanticQuality: 'unmeasured', rows };
      if (rows.some(x => x.status !== 'passed')) process.exitCode = 1;
    }
    console.log(JSON.stringify(output, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
