#!/usr/bin/env node
'use strict';
// 人工确认与模型输出分开保存。训练题证据包；不提供留出题逐条导出入口。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const judge = require('./judge');
const { gradeCtxOf } = require('./context');
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const POLICY = 'teaching-boundary-v1-2026-10-09';
const RULE_HASH = hash(['judge.js', 'report.js', 'human-review.js', 'graders.js'].map(name => fs.readFileSync(path.join(__dirname, name), 'utf8')));
function fingerprint(result) {
  return hash({ policy: POLICY, rules: RULE_HASH, criteria: judge.CRITERIA_VERSION, result, context: gradeCtxOf(result) });
}
function reviewable(result) {
  if (!result.artifact || result.skipped || result.errorKind || !result.judge || result.judge.instrument) return false;
  const expected = judge.itemsFor(result.case.product);
  return [result.judge, ...(Object.hasOwn(result, 'judge2') ? [result.judge2] : [])].every(j => j && !j.instrument
    && j.criteriaVersion === judge.CRITERIA_VERSION && j.contextHash === judge.judgingContextHash(result)
    && Array.isArray(j.items) && expected.every(it => {
      const rows = j.items.filter(x => x && x.id === it.id);
      return rows.length === 1 && (typeof rows[0].pass === 'boolean' || (rows[0].pass === null && rows[0].status === 'review'));
    }));
}
function validateDecision(result, decision) {
  if (!reviewable(result)) throw new Error('判定缺失/旧版本/仪器问题不能用人工通过覆盖；须先补齐当前评判');
  if (result.case.split !== 'train') throw new Error('第1阶段人工工具只处理训练题；留出题不导出');
  if (!decision || decision.fingerprint !== fingerprint(result)) throw new Error('确认不属于当前产物/依据/规则/模型判定');
  if (typeof decision.reviewer !== 'string' || !decision.reviewer.trim() || typeof decision.reason !== 'string' || !decision.reason.trim()
    || decision.extractionReviewed !== true) throw new Error('须填写确认人、理由并确认已检查抽取及排除范围');
  const expected = judge.itemsFor(result.case.product);
  if (!Array.isArray(decision.items) || decision.items.length !== expected.length || !expected.every(it => {
    const rows = decision.items.filter(x => x && x.id === it.id);
    return rows.length === 1 && typeof rows[0].pass === 'boolean' && typeof rows[0].basis === 'string' && rows[0].basis.trim();
  })) throw new Error('须逐项填写全部语义判据的人工结论和依据（含软项）');
  return decision;
}
function readLedger(run) {
  const file = path.join(run, 'human-decisions.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
}
function decisionFor(result, ledger) {
  const matching = ledger.filter(d => d.id === result.case.id && d.repeat === result.repeat && d.fingerprint === fingerprint(result));
  if (!matching.length) return null;
  return validateDecision(result, matching[matching.length - 1]);
}
function evidencePack(result) {
  if (result.case.split !== 'train') throw new Error('不导出留出题明细');
  return { id: result.case.id, repeat: result.repeat, fingerprint: fingerprint(result), policy: POLICY,
    reviewable: reviewable(result), criteriaVersion: judge.CRITERIA_VERSION,
    artifact: result.artifact, inputs: result.inputs, selections: { facts: result.judgeFacts, commitments: result.judgeCommitments },
    context: gradeCtxOf(result), first: result.judge, second: result.judge2 || null,
    // 提供原文及全部候选，以便人检查漏抽/误排；不冒充缺失的历史原始请求。
    requests: judge.judgeCalls(result.case.product).map(cfg => {
      const r = judge.buildJudgeRequest(result, cfg.group, cfg.onlyId);
      return { id: cfg.onlyId, system: r.system, user: r.user };
    }),
    decisionTemplate: { id: result.case.id, repeat: result.repeat, fingerprint: fingerprint(result), reviewer: '', reason: '', extractionReviewed: false,
      items: judge.itemsFor(result.case.product).map(it => ({ id: it.id, pass: null, basis: '' })) } };
}
function main() {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : ''; };
  if (!arg('run')) throw new Error('用法：human-review.js --run <目录> [--import <人工确认JSON>]');
  const run = path.resolve(arg('run'));
  const results = fs.readdirSync(run).filter(f => /\.r\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(path.join(run, f), 'utf8')));
  if (arg('import')) {
    const decision = JSON.parse(fs.readFileSync(path.resolve(arg('import')), 'utf8'));
    const matching = results.filter(r => r.case.id === decision.id && r.repeat === decision.repeat);
    if (matching.length !== 1) throw new Error('找不到唯一对应题目');
    validateDecision(matching[0], decision);
    // 先验证旧台账，避免在损坏台账后继续追加。已有结论只追加新记录，不覆盖。
    readLedger(run);
    fs.appendFileSync(path.join(run, 'human-decisions.jsonl'), JSON.stringify({ ...decision, recordedAt: new Date().toISOString() }) + '\n');
    process.stdout.write('人工确认已追加；运行report.js重新出具第1阶段报告。\n');
  } else {
    const items = results.filter(r => r.case.split === 'train' && r.artifact).map(evidencePack);
    fs.writeFileSync(path.join(run, 'human-evidence.json'), JSON.stringify({ policy: POLICY, heldoutCount: results.filter(r => r.case.split === 'heldout').length, items }, null, 2));
    process.stdout.write(`已导出${items.length}份训练题证据卡（含通过项）；尚未填写任何人工结论。\n`);
  }
}
module.exports = { POLICY, fingerprint, reviewable, validateDecision, decisionFor, readLedger, evidencePack, main };
if (require.main === module) { try { main(); } catch (e) { process.stderr.write(`${e.message}\n`); process.exitCode = 2; } }
