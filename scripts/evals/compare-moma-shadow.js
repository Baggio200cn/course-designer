'use strict';
// Offline preflight by default. Only --execute creates a NEW private study directory and calls MoMA.
const fs = require('fs');
const path = require('path');
const { allCases } = require('./cases');
const judge = require('./judge');
const human = require('./human-review');
const { makeMomaJudgeClient } = require('./moma-judge-client');
const { install } = require('./nightly-budget');
const models = ['kimi-k3', 'deepseek-v4-pro-fy'];
const hash = value => require('crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');

function prepare(spec, dir) {
  if (spec.version !== 1 || !Array.isArray(spec.samples) || !spec.samples.length || spec.samples.length > 12 ||
    !Number.isInteger(spec.rounds) || spec.rounds < 1 || spec.rounds > 3 ||
    !Number.isInteger(spec.maxCalls) || spec.maxCalls < 1 || spec.maxCalls > 160) throw Error('需冻结 1–12 份样本、1–3 轮、1–160 次全组共享请求上限');
  const known = allCases();
  const seen = new Set();
  const samples = spec.samples.map(item => {
    const c = known.find(x => x.id === item.id);
    if (!c || c.split !== 'train' || !Number.isInteger(item.repeat) || item.repeat < 1 || seen.has(c.id)) throw Error('对照只使用唯一、明确指定的训练题');
    seen.add(c.id);
    if (!item.generationModel || !item.generationModelRecord || /^(ep-|unknown|unverified)/i.test(item.generationModel) ||
      /kimi[-_]?k3|deepseek[-_]?v4[-_]?pro/i.test(item.generationModel)) throw Error('须登记有出处的生成模型；两位独立候选不能评自己的作品');
    const run = path.resolve(dir, spec.sourceRun);
    const r = JSON.parse(fs.readFileSync(path.join(run, c.id + '.r' + item.repeat + '.json'), 'utf8'));
    if (r.case?.id !== c.id || r.case.split !== 'train' || r.repeat !== item.repeat || !r.artifact ||
        item.contextHash !== judge.judgingContextHash(r)) throw Error('冻结产物、上游、规则或题号与清单不符');
    if ((r.calls || []).some(call => /kimi[-_]?k3|deepseek[-_]?v4[-_]?pro/i.test(call.model || ''))) throw Error('调用凭据显示有候选模型参与生成，不纳入独立对照');
    const decision = human.decisionFor(r, human.readLedger(run));
    if (!decision) throw Error('样本缺当前有效人工标准，质量未测：' + c.id);
    // Keep the teacher's decision out of the judging input; both models get the same extraction candidates.
    const input = { case: r.case, repeat: r.repeat, inputs: r.inputs, artifact: r.artifact, judgeFacts: r.judgeFacts, judgeCommitments: r.judgeCommitments };
    return { input, gold: decision.items, goldFingerprint: decision.fingerprint, sampleHash: hash(input),
      contextHash: item.contextHash, generationModel: item.generationModel, generationModelRecord: item.generationModelRecord };
  });
  return { spec, samples };
}

function summarizeStudy(study, receipts) {
  const paired = new Set();
  for (const s of study.samples) for (let round = 1; round <= study.spec.rounds; round++) {
    if (models.every(model => receipts.some(r => r.status === 'judged' && r.sampleHash === s.sampleHash && r.round === round && r.model === model))) {
      paired.add(s.sampleHash + ':' + round);
    }
  }
  const rate = (numerator, denominator) => ({
    numerator, denominator, value: denominator ? numerator / denominator : null,
  });
  const candidates = models.map(model => {
    let missed = 0, blocked = 0, bad = 0, good = 0, pending = 0, instrument = 0, missing = 0, httpFailures = 0;
    const latencies = [];
    let reportedInputTokens = 0, reportedOutputTokens = 0, requests = 0;
    for (const s of study.samples) for (let round = 1; round <= study.spec.rounds; round++) {
      const matches = receipts.filter(r => r.model === model && r.sampleHash === s.sampleHash && r.round === round);
      if (!matches.length) { missing++; continue; }
      if (matches.length !== 1) throw Error('重复回执，拒绝挑选结果');
      const r = matches[0];
      if (r.contextHash !== s.contextHash || r.goldFingerprint !== s.goldFingerprint || r.criteriaVersion !== judge.CRITERIA_VERSION) throw Error('回执未绑定同卷规则和人工标准');
      if (Number.isFinite(r.elapsedMs) && r.elapsedMs >= 0) latencies.push(r.elapsedMs);
      requests += r.requests; httpFailures += r.httpFailures;
      if (r.status !== 'judged') { instrument++; continue; }
      reportedInputTokens += r.judge.tokensIn || 0; reportedOutputTokens += r.judge.tokensOut || 0;
      if (!paired.has(s.sampleHash + ':' + round)) continue;
      for (const rule of judge.itemsFor(s.input.case.product).filter(x => x.hard !== false)) {
        const machine = r.judge.items.find(x => x.id === rule.id);
        const expected = s.gold.find(x => x.id === rule.id);
        if (!machine || !expected) throw Error('缺少参评硬项');
        if (expected.pass) good++; else bad++;
        if (machine.pass == null || machine.status === 'review' || machine.reviewRequired) pending++;
        else if (!expected.pass && machine.pass) missed++;
        else if (expected.pass && !machine.pass) blocked++;
      }
    }
    return { model, falsePass: [missed, bad], falseBlock: [blocked, good], pending: [pending, bad + good], instrument, missing,
      rates: {
        falsePass: rate(missed, bad), falseBlock: rate(blocked, good),
        pending: rate(pending, bad + good), requestFailure: rate(httpFailures, requests),
        unavailableJudgement: rate(instrument + missing, study.samples.length * study.spec.rounds),
      },
      latency: { measured: latencies.length, meanMs: latencies.length
        ? latencies.reduce((total, ms) => total + ms, 0) / latencies.length : null },
      requests, httpFailures, reportedInputTokens, reportedOutputTokens, actualCostCNY: null, quality: bad + good ? 'reviewed-subset' : 'unmeasured' };
  });
  return { expectedPairs: study.samples.length * study.spec.rounds, pairedComplete: paired.size, candidates };
}

async function execute(study, out) {
  const apiKey = process.env.MOMA_JUDGE_API_KEY;
  if (!apiKey) throw Error('缺独立 MoMA 评判密钥');
  fs.mkdirSync(out, { mode: 0o700 }); // Existing run (even partial) cannot silently trigger another paid attempt.
  const save = (file, data) => fs.writeFileSync(path.join(out, file), JSON.stringify(data, null, 2), { flag: 'wx', mode: 0o600 });
  save('study.json', { spec: study.spec, models, criteriaVersion: judge.CRITERIA_VERSION,
    frozen: study.samples.map(s => ({ id: s.input.case.id, sampleHash: s.sampleHash, contextHash: s.contextHash, goldFingerprint: s.goldFingerprint })) });
  const receipts = [];
  let counter;
  const transport = global.fetch;
  const budgetFile = path.join(out, 'budget.json');
  const restore = install({ file: budgetFile, limit: study.spec.maxCalls, deadline: Date.now() + 45 * 60000 }, async (...args) => {
    counter.requests++;
    try { const response = await transport(...args); if (!response.ok) counter.httpFailures++; return response; }
    catch (error) { counter.httpFailures++; throw error; }
  });
  try {
    for (let round = 1; round <= study.spec.rounds; round++) for (const s of study.samples) {
      for (const model of (round % 2 ? models : [...models].reverse())) {
        if (fs.existsSync(budgetFile) && JSON.parse(fs.readFileSync(budgetFile, 'utf8')).calls >= study.spec.maxCalls) break;
        counter = { requests: 0, httpFailures: 0 };
        const receipt = { model, round, sampleHash: s.sampleHash, contextHash: s.contextHash,
          goldFingerprint: s.goldFingerprint, criteriaVersion: judge.CRITERIA_VERSION };
        const started = process.hrtime.bigint();
        try {
          const client = await makeMomaJudgeClient({ apiKey, model, generationModel: s.generationModel });
          receipt.judge = await judge.judgeOne(client, structuredClone(s.input));
          receipt.status = 'judged';
        } catch (error) {
          receipt.status = 'instrument';
          receipt.error = String(error.message || error).replaceAll(apiKey, '[redacted]').slice(0, 400);
          receipt.failureEvidence = (error.judgeEvidence?.failures || []).map(f => ({
            criterion: f.criterion, attempts: (f.evidence?.attempts || []).map(a => ({
              model: a.responseModel, finishReason: a.finishReason, tokensIn: a.tokensIn, tokensOut: a.tokensOut,
              rawHash: typeof a.raw === 'string' && a.raw ? hash(a.raw) : null
            }))
          }));
        }
        receipt.elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
        Object.assign(receipt, counter); receipts.push(receipt);
        save(s.input.case.id + '-' + model + '-r' + round + '.json', receipt);
      }
    }
    const summary = summarizeStudy(study, receipts);
    save('comparison.json', summary);
    return summary;
  } finally { restore(); }
}
module.exports = { prepare, execute, summarizeStudy };
if (require.main === module) (async () => {
  const option = key => { const i = process.argv.indexOf(key); return i < 0 ? '' : process.argv[i + 1] || ''; };
  if (!option('--manifest')) throw Error('使用 --manifest 本地冻结清单；默认仅预检');
  const manifest = path.resolve(option('--manifest'));
  const study = prepare(JSON.parse(fs.readFileSync(manifest, 'utf8')), path.dirname(manifest));
  if (process.argv.includes('--execute')) {
    if (!option('--out')) throw Error('显式执行需指定新的 --out 目录');
    console.log(JSON.stringify(await execute(study, path.resolve(option('--out'))), null, 2));
  } else console.log(JSON.stringify({ mode: 'preflight', samples: study.samples.length, models, rounds: study.spec.rounds,
    maxCalls: study.spec.maxCalls, calls: 0, quality: 'unmeasured' }, null, 2));
})().catch(e => { console.error(e.message); process.exitCode = 1; });
