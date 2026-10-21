'use strict';
// 只读既有评测记录，不调用模型，不把凭据完整当作判断正确，不导出留出题。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const human = require('./human-review');
const judge = require('./judge');
const hash = x => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const state = x => x?.status === 'review' || x?.reviewRequired || x?.pass == null ? 'review' : x.pass === true ? 'pass' : 'fail';
const metric = (numerator, denominator) => ({ numerator, denominator, rate: denominator ? numerator / denominator : null });

function receipt(result, file, ledger) {
  if (result.case?.split !== 'train') throw new Error('判断凭据仅导出训练题');
  let valid = false; let decision = null; const warnings = [];
  try { valid = human.reviewable(result); decision = human.decisionFor(result, ledger); }
  catch (e) { warnings.push(e.message); }
  if (!valid) warnings.push('未取得完整、当前版本的语义判定；不进入准确率分母');
  const rules = judge.itemsFor(result.case.product);
  const claims = rules.map(rule => {
    const matches = (result.judge?.items || []).filter(x => x.id === rule.id);
    const item = matches.length === 1 ? matches[0] : null;
    const manual = decision?.items.find(x => x.id === rule.id);
    return { rule: rule.id, hard: rule.hard !== false, machine: item ? state(item) : 'missing',
      human: manual ? (manual.pass ? 'pass' : 'fail') : null,
      finalAuthority: manual ? 'human' : 'pending-human',
      rationale: item?.basis || item?.evidence || item?.note || '',
      manualBasis: manual?.basis || null,
      checks: (item?.checks || []).map((c, i) => ({
        locator: `${file}#/judge/items/${result.judge.items.indexOf(item)}/checks/${i}`,
        target: c.targetId || null, statement: c.quote || c.ppt || c.point || null, excerpts: c.quotes || [],
        covered: typeof c.covered === 'boolean' ? c.covered : null,
        verdict: c.verdict || (typeof c.conflict === 'boolean' ? (c.conflict ? 'conflict' : 'no-conflict') : null),
        sources: c.sourceQuotes || [], basis: c.basis || c.source || c.design || null,
        evidenceAudit: item.evidenceAudit || null,
      })),
    };
  });
  return { id: result.case.id, repeat: result.repeat, sourceFile: file, sourceHash: hash(result),
    artifactHash: result.artifact ? hash(result.artifact) : null, inputsHash: hash(result.inputs || {}),
    policy: result.judge?.stage1Policy || human.POLICY, criteriaVersion: result.judge?.criteriaVersion || null,
    judgeContextHash: result.judge?.contextHash || null, endpoint: result.judge?.endpoint || null,
    generationFingerprint: result.fingerprint || null, humanFingerprint: decision?.fingerprint || null,
    upstreamConfirmation: result.inputs?.designConfirmation || null,
    originalProgramResults: result.grade?.results || [],
    selectionLocators: { facts: `${file}#/judgeFacts`, commitments: `${file}#/judgeCommitments`, fullArtifact: `${file}#/artifact` },
    // 不复刻整个大文件。原文、被排除候选和原始请求可按地址回查；未检查全文不算漏抽已验证。
    extractionReviewed: decision?.extractionReviewed === true,
    reviewer: decision?.reviewer || null, reviewedAt: decision?.recordedAt || null,
    validForComparison: valid && Boolean(decision), warnings, claims };
}

function summarize(receipts) {
  let bad = 0, good = 0, missed = 0, blocked = 0, deferred = 0, pending = 0, compared = 0, machineDecisions = 0;
  for (const r of receipts) for (const c of r.claims) {
    if (c.hard === false) continue; // 软项意见不是拦截，不混入误拦分母。
    machineDecisions++;
    if (c.machine === 'review' || c.machine === 'missing') pending++;
    if (!r.validForComparison || c.human === null) continue;
    compared++;
    if (c.human === 'fail') { bad++; if (c.machine === 'pass') missed++; }
    else { good++; if (c.machine === 'fail') blocked++; }
    if (c.machine === 'review' || c.machine === 'missing') deferred++;
  }
  return { scope: '已绑定当前版本的人工复核判据子集；不是全量线上准确率',
    recordedRecords: receipts.length, humanReviewedArtifacts: receipts.filter(x => x.validForComparison).length,
    comparedRules: compared, falsePass: metric(missed, bad), falseBlock: metric(blocked, good),
    deferredAmongReviewed: metric(deferred, compared), machinePending: metric(pending, machineDecisions),
    receiptCoverage: metric(receipts.filter(x => x.artifactHash && x.criteriaVersion && x.judgeContextHash && x.endpoint).length, receipts.length),
    note: '凭据字段齐全不证明判断正确；未人工复核不能记为零误判。' };
}

function collect(runDir) {
  if (!runDir || !fs.existsSync(runDir)) throw new Error('评测运行目录缺失');
  const ledger = human.readLedger(runDir); const receipts = []; const errors = []; let heldoutExcluded = 0;
  for (const file of fs.readdirSync(runDir).filter(x => /\.r\d+\.json$/.test(x)).sort()) {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(runDir, file), 'utf8'));
      if (r.case?.split === 'heldout') { heldoutExcluded++; continue; }
      receipts.push(receipt(r, file, ledger));
    } catch (e) { errors.push({ file, error: e.message }); }
  }
  const metrics = summarize(receipts);
  metrics.unreadableRecords = errors.length;
  metrics.receiptCoverage = metric(metrics.receiptCoverage.numerator, receipts.length + errors.length);
  return { schema: 'decision-evidence-v1', extractorHash: hash(fs.readFileSync(__filename, 'utf8')), heldoutExcluded, errors, receipts, metrics };
}
function write(runDir) {
  const evidence = collect(runDir);
  // 内容寻址 sidecar：不改原始判卷，不覆写旧凭据。
  const file = `decision-evidence-${hash(evidence).slice(0, 16)}.json`;
  const target = path.join(runDir, file); const body = JSON.stringify(evidence, null, 2) + '\n';
  try { fs.writeFileSync(target, body, { flag: 'wx', mode: 0o600 }); }
  catch (e) { if (e.code !== 'EEXIST' || fs.readFileSync(target, 'utf8') !== body) throw e; }
  return { ...evidence, file };
}
function lines(evidence) {
  const m = evidence.metrics;
  const fmt = x => x.rate === null ? '未测（分母为0）' : `${x.numerator}/${x.denominator}（${(x.rate * 100).toFixed(1)}%）`;
  return ['','### 判断凭据与双向核查',
    `- 凭据：${evidence.file}；训练记录 ${m.recordedRecords} 份（含缺产物），当前版本人工复核 ${m.humanReviewedArtifacts} 份。`,
    `- 人工复核硬项子集：漏放 ${fmt(m.falsePass)}；误拦 ${fmt(m.falseBlock)}；暂缓判断 ${fmt(m.deferredAmongReviewed)}。`,
    `- 机器待复核/缺判占比 ${fmt(m.machinePending)}；凭据字段完整度 ${fmt(m.receiptCoverage)}（不代表正确率）。`,
    `- ${m.scope}；留出题明细未导出。凭据读取错误 ${evidence.errors.length} 条。`,
    '- 全文漏抽、知识正确性与关键动作执行效果仍需专项验证；本功能不自动确认、修改或发布教学产物。'];
}
module.exports = { receipt, summarize, collect, write, lines, hash };
if (require.main === module) {
  try { const i = process.argv.indexOf('--run'); if (i < 0 || !process.argv[i + 1]) throw Error('用法：decision-evidence.js --run <目录>'); const e = write(path.resolve(process.argv[i + 1])); console.log(lines(e).join('\n')); if (e.errors.length) process.exitCode = 1; }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
