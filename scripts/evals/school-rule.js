#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const release = require('../../src/main/services/rule-release.service');
const human = require('./human-review');
const judge = require('./judge');
const graders = require('./graders');
const { gradeCtxOf } = require('./context');
const { verifyResult } = require('./run');
const { allCases } = require('./cases');
const pg = require('../../src/main/database/pg/client');

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function readRun(directory, pack, cases, frozenAt) {
  const meta = read(path.join(directory, 'meta.json'));
  const fingerprint = meta.fingerprint;
  const { version, settings, groups } = fingerprint || {};
  if (!meta.finishedAt || !Number.isFinite(Date.parse(meta.startedAt)) || new Date(meta.startedAt) < frozenAt
    || hash({ version, settings, groups }) !== fingerprint?.digest
    || settings.repeats !== 1 || settings.rulePackHash !== hash(pack)
    || settings.modelRevision === 'unverified-provider-deployment'
    || settings.cases.length !== cases.length || settings.cases.some(item => item.split !== 'train')) {
    throw new Error('运行未结束，或规则快照、模型版本、训练卷与计划不符。');
  }
  const ledger = human.readLedger(directory);
  const result = cases.map(item => {
    const source = settings.cases.find(c => c.id === item.id);
    if (!source || !/^[a-z0-9_-]+$/i.test(item.id)) throw new Error('评测题目与冻结计划不符。');
    const resultFile = path.join(directory, `${item.id}.r1.json`);
    if (!fs.existsSync(resultFile)) return { id: item.id, status: 'missing' };
    const r = read(resultFile);
    verifyResult(r, source, 1, fingerprint);
    const reviewed = human.decisionFor(r, ledger);
    if (!reviewed || r.error || r.fingerprintMismatch) return { id: item.id, status: 'unreviewed' };
    if (r.judge.endpoint === settings.textEndpoint) throw new Error('规则验证需要独立评判端点。');
    const grade = graders.grade(r.case.product, gradeCtxOf(r));
    if (grade.instrumentErrors?.length) return { id: item.id, status: 'instrument' };
    return {
      id: item.id, status: 'completed', outputHash: human.fingerprint(r),
      inputHash: hash({ id: item.id, case: source, inputs: r.inputs, fixtures: groups.fixtures.digest }),
      decision: grade.deliverable && reviewed.items.every(decision => decision.pass) ? 'pass' : 'block',
      reviewHash: hash(reviewed),
      judge: { endpoint: r.judge.endpoint, effort: r.judge.reasoningEffort, criteria: r.judge.criteriaVersion },
    };
  });
  const { rulePackHash, ...commonSettings } = settings;
  return { result, runnerHash: hash({ version, settings: commonSettings, groups }) };
}

async function main() {
  const [command, planFile, ...args] = process.argv.slice(2);
  if (!planFile || !['prepare', 'record'].includes(command)) {
    throw new Error('用法：school-rule.js prepare <计划文件> <候选号> <基线包> <基线版本> <已审核用例JSON>，或 record <计划文件> <基线运行目录> <候选运行目录>');
  }
  if (command === 'prepare') {
    const [id, baseId, version, casesFile] = args;
    const baseVersion = Number(version);
    const candidateId = Number(id);
    const available = new Map(allCases().filter(item => item.split === 'train').map(item => [item.id, item]));
    const cases = read(casesFile);
    if (!Array.isArray(cases) || !cases.length || cases.some(item => !item.id || !item.lineage
      || !['pass', 'block'].includes(item.expected) || !['development', 'regression'].includes(item.split))) {
      throw new Error('须提供事先审核的开发与回归用例，注明课例来源及预期判定。');
    }
    for (const item of cases) {
      const fixture = available.get(item.id);
      if (!fixture || item.lineage !== fixture.course) throw new Error('请使用公开训练题及其课程来源作为 lineage。');
    }
    if (new Set(cases.map(item => item.id)).size !== cases.length
      || !cases.some(item => item.split === 'development') || !cases.some(item => item.split === 'regression')
      || cases.some(item => cases.some(other => item.lineage === other.lineage && item.split !== other.split))) {
      throw new Error('开发集与回归集必须同时存在，题号唯一，且课程来源不能跨集。');
    }
    const plan = await release.freezePlan({ candidateId, baseId, baseVersion }, cases);
    const output = [
      [planFile, { candidateId, baseId, baseVersion, planHash: plan.planHash, planKey: plan.planKey, cases }],
      [`${planFile}.baseline.json`, plan.baselinePack],
      [`${planFile}.trial.json`, plan.trialPack],
    ];
    if (output.some(([file]) => fs.existsSync(file))) throw new Error('计划输出已存在，请使用新路径。');
    const written = [];
    try {
      for (const [file, value] of output) {
        const fd = fs.openSync(file, 'wx', 0o600);
        written.push(file);
        try { fs.writeFileSync(fd, JSON.stringify(value, null, 2)); } finally { fs.closeSync(fd); }
      }
    } catch (error) {
      for (const file of written) fs.unlinkSync(file);
      throw error;
    }
    return;
  }
  const [baselineDir, trialDir] = args;
  const { candidateId, baseId, baseVersion, planHash, planKey, cases } = read(planFile);
  const plan = await release.prepare({ candidateId, baseId, baseVersion });
  if (plan.planHash !== planHash) throw new Error('基线或候选内容变化，请重新冻结计划。');
  const frozenAt = await release.verifyPlan(plan, planKey, cases);
  const baseline = readRun(baselineDir, plan.baselinePack, cases, frozenAt);
  const trial = readRun(trialDir, plan.trialPack, cases, frozenAt);
  if (baseline.runnerHash !== trial.runnerHash) throw new Error('两轮的代码、考卷或运行配置不一致。');
  const judgeProfiles = new Set([...baseline.result, ...trial.result].filter(row => row.judge).map(row => hash(row.judge)));
  if (judgeProfiles.size > 1) throw new Error('两轮未使用同一独立评判配置。');
  const frozen = cases.map((item, index) => ({ ...item, inputHash: baseline.result[index].inputHash || hash(item) }));
  const outcome = await release.recordEvaluation({
    candidateId, baseId, baseVersion, planHash, planKey, frozenCases: cases, cases: frozen,
    baseline: baseline.result, trial: trial.result, runnerHash: baseline.runnerHash,
    judgeHash: hash({ criteria: judge.CRITERIA_VERSION, profiles: [...judgeProfiles] }),
  });
  console.log(JSON.stringify(outcome));
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => pg.closeAll());

module.exports = { readRun, main };
