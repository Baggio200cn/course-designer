#!/usr/bin/env node
'use strict';
/**
 * nightly.js — 每晚冒烟卷（2026-10-05 老师拍板：Evals 是夜跑的技术底座）
 *
 *   每门课 1 节 × 教学设计 / 课件 / 讲稿，各 1 次（9 道训练题）→ 评判模型判 → 成绩单 →
 *   写 `.claude/autopilot/评测冒烟-最新.md`（给晨报审核读；审读顺序见 yuke-evals skill 第三节）。
 *   稳定性规则与差距引擎一致：同一题同一判据连续两晚不通过 = 稳定；只出现一次 = 观察。
 *   步骤故障返回非零并留报告；产品失败与待人工状态独立列出，不代表可自动发布。
 *
 * 调度：由服务器 nightly-report.js 调用；旧本机差距引擎已退役。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const RUNS = path.resolve(process.env.EVAL_NIGHTLY_RUNS_ROOT || path.join(ROOT, 'reports/evals/runs'));
const OUT_MD = path.resolve(process.env.EVAL_NIGHTLY_OUTPUT || path.join(ROOT, '.claude/autopilot/评测冒烟-最新.md'));
const { coverage, lock, writeJson } = require('../deploy/nightly-ops');
const { preflight, negativeControls } = require('./fixture-preflight');
const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);   // 按北京时间记日期
const PHASE_BUDGETS = { 'run.js': { phase: 'generation', limit: 100 }, 'judge.js': { phase: 'judgement', limit: 60 } };
const PLATFORM_GENERATION_MINUTES = 75;
const PLATFORM_JUDGEMENT_MINUTES = 35;
const PLATFORM_EVALUATION_MINUTES = PLATFORM_GENERATION_MINUTES + PLATFORM_JUDGEMENT_MINUTES;
const runDir = path.join(RUNS, `nightly-${day}`);
function runStep(script, args, deadline) {
  if (Date.now() >= deadline) return { name: script, status: null, error: '本晚时限已到，未启动此步骤' };
  const log = path.join(runDir, `${script}.log`);
  const fd = fs.openSync(log, 'a', 0o600);
  try {
    const r = spawnSync(process.execPath, ['--require', path.join(__dirname, 'nightly-budget.js'), path.join(__dirname, script), ...args], {
      cwd: ROOT, stdio: ['ignore', fd, fd], timeout: Math.max(1, deadline - Date.now()), killSignal: 'SIGKILL',
      env: { ...process.env, EVAL_NIGHTLY_BUDGET_FILE: path.join(runDir, 'budget.json'), EVAL_NIGHTLY_DEADLINE: String(deadline), EVAL_NIGHTLY_MAX_CALLS: '160',
        EVAL_NIGHTLY_PHASE: PHASE_BUDGETS[script]?.phase || '', EVAL_NIGHTLY_PHASE_LIMIT: String(PHASE_BUDGETS[script]?.limit || 0) },
    });
    return { name: script, status: r.status, signal: r.signal || '', error: r.error ? r.error.message : '', log: path.basename(log) };
  } finally { fs.closeSync(fd); }
}

function failSet(dir) {
  const m = new Map();
  if (!fs.existsSync(dir)) return m;
  for (const row of require('./report').load(dir, { stage1: true })) {
    if (row.kind !== 'scored') m.set(`${row.id}|__${row.kind}`, row.error || row.kind);
    else row.hardFails.forEach(id => m.set(`${row.id}|${id}`, row.failDetail[id] || ''));
  }
  return m;
}
function transitions(currentRows, previousRows, currentDay, previousDay) {
  const consecutive = new Date(`${currentDay}T00:00:00Z`) - new Date(`${previousDay}T00:00:00Z`) === 86400000;
  const failed = rows => rows.filter(r => r.kind === 'scored').flatMap(r => r.hardFails.map(id => `${r.id}|${id}`));
  const cur = failed(currentRows); const prev = consecutive ? failed(previousRows) : [];
  return { stable: cur.filter(k => prev.includes(k)), fresh: cur.filter(k => !prev.includes(k)),
    gone: prev.filter(k => { const [id, rule] = k.split('|'); return currentRows.some(r => r.id === id && r.kind === 'scored' && !r.hardFails.includes(rule)); }) };
}

async function main() {
  const expected = require('./cases').casesFor({ suite: 'smoke', split: 'all' });
  const plan = { cases: preflight(expected), controls: negativeControls(), provider: 'moma' };
  // Run offline review controls before opening a provider budget.
  const review = await require('./review-learning').measure();
  require('./review-reference').verify();
  plan.review = { library:review.library, counts:review.counts, pairs:review.denominator, approved:review.approved };
  if (!review.denominator || Object.values(review.counts).some(n=>n!==review.denominator))
    throw Error('复审离线对照未通过，请运行 npm run eval:review-learning 核对逐项结果');
  if (process.argv.includes('--preflight-only')) {
    process.stdout.write(JSON.stringify({ ...plan, paidCalls: 0 }, null, 2) + '\n');
    return;
  }
  const platformEvaluation = process.env.YUKE_PLATFORM_NIGHTLY === '1';
  const pauseFile = path.join(process.env.YUKE_DATA_ROOT || '/opt/yuke/data', platformEvaluation ? 'platform-eval-paused.flag' : 'nightly-paused.flag');
  if (fs.existsSync(pauseFile)) throw new Error('夜巡处于用户暂停状态，独立评测入口也不得启动');
  if (platformEvaluation) {
    const blocked = plan.cases.filter(item => item.status !== 'ready');
    const failedControls = plan.controls.filter(item => item.status !== 'expected-reject');
    if (blocked.length || failedControls.length) {
      const details = [...blocked, ...failedControls].map(item => `${item.id} (${item.reason || item.status})`);
      throw new Error(`新版评测预检未通过，未启动付费调用：${details.join('；')}`);
    }
  }
  const t0 = Date.now();
  const totalMinutes = platformEvaluation ? PLATFORM_EVALUATION_MINUTES : 45;
  const deadline = t0 + totalMinutes * 60000;
  const generationDeadline = platformEvaluation ? t0 + PLATFORM_GENERATION_MINUTES * 60000 : deadline;
  fs.mkdirSync(RUNS, { recursive: true });
  const release = lock(path.join(RUNS, '.nightly.lock'));
  process.once('exit', release);
  const summaryFile = path.join(runDir, 'nightly-summary.json');
  if (fs.existsSync(summaryFile)) {
    process.stdout.write(`本日夜测已有记录：${summaryFile}；不自动重采样。补跑须另设运行根目录。\n`);
    return;
  }
  const steps = [];
  let summary;
  let regression;
  const lines = [`# 评测冒烟卷 · ${day}`, '', '> `scripts/evals/nightly.js` 自动生成。审读顺序：基础设施 → 考卷落后于产品 → 评分器误判 → 产品问题（yuke-evals skill 第三节）。', ''];
  let judgeEndpoint = null;
  try {
    fs.mkdirSync(runDir, { recursive: true });
    writeJson(path.join(runDir, 'preflight.json'), plan);
    try {
      regression = { status: 'measured', paidCalls: 0, rows: require('./incident-replay').replay() };
    } catch (error) {
      regression = { status: 'instrument', paidCalls: 0, rows: [], error: String(error.message || error).slice(0, 200) };
    }
    writeJson(path.join(runDir, 'incident-replay.json'), regression);
    const anyReady = plan.cases.some(c => c.status === 'ready');
    if (anyReady) {
      const generationModel = process.env.MOMA_EVAL_GENERATION_MODEL || 'deepseek-v4-pro-fy';
      if (!process.env.MOMA_EVAL_GENERATION_API_KEY?.trim()) throw new Error('缺少 MoMA 评测生成专用密钥');
      const client = await require('./moma-judge-client').makeMomaJudgeClient({
        apiKey: process.env.MOMA_JUDGE_API_KEY, model: process.env.MOMA_JUDGE_MODEL || 'kimi-k3', generationModel,
      });
      judgeEndpoint = client.endpointId;
    }
    const run = runStep('run.js', ['--out', runDir, '--suite', 'smoke', '--repeats', '1', '--label', `nightly ${day}`], generationDeadline); steps.push(run);
    if (anyReady) steps.push(runStep('judge.js', ['--run', runDir, '--concurrency', '1'], deadline));
    // 成绩单不调用模型，超时后仍留10秒整理已收到的证据。
    const rp = runStep('report.js', ['--run', runDir, '--stage1'], Math.max(deadline, Date.now() + 10000)); steps.push(rp);
    const cur = failSet(runDir);
    const prevDir = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((d) => /^nightly-\d{4}-\d{2}-\d{2}$/.test(d) && d < `nightly-${day}`).sort().pop() : null;
    const files = fs.readdirSync(runDir).filter((x) => /\.r\d+\.json$/.test(x));
    const infra = [...cur.keys()].filter((k) => /\|__/.test(k));
    const currentRows = require('./report').load(runDir, { stage1: true });
    const previousRows = prevDir ? require('./report').load(path.join(RUNS, prevDir), { stage1: true }) : [];
    summary = coverage(currentRows, expected, steps);
    summary.controls = plan.controls;
    if (plan.controls.some(c => c.status !== 'expected-reject')) summary.complete = false;
    const missing = expected.filter(c => !currentRows.some(r => r.id === c.id)).length;
    lines.push('## 一句话', !summary.complete
      ? `⚠ 已记录 ${files.length}/${expected.length} 道题，缺题 ${missing}；已判产物不合格 ${summary.counts.failed} 道，产品生成失败 ${summary.counts['generation-failed']} 道，正向考题前置阻塞 ${summary.counts['fixture-blocked']} 道，待人工 ${summary.counts.review} 道。`
      : `✅ ${files.length} 道题均已确认合格（第1阶段人工监督）。`, '');
    lines.push('独立拒答对照（另计）：' + plan.controls.map(c => c.id + ' ' + c.status).join('、'), '');
    if (infra.length) lines.push('## 0 · 待人工确认、缺判与仪器状态（不算产品硬伤）', ...infra.map((k) => `- ${k.replace('|__', ' · ')}：${String(cur.get(k)).slice(0, 120)}`), '');
    const { stable, fresh, gone } = transitions(currentRows, previousRows, day, prevDir ? prevDir.slice(8) : '');
    lines.push('## 🔴 稳定（连续两晚不通过，可立项）', ...(stable.length ? stable.map((k) => `- ${k.replace('|', ' · ')}：${String(cur.get(k)).slice(0, 140)}`) : ['- 无']), '');
    lines.push('## 👁 观察中（今晚首次出现，明晚复核）', ...(fresh.length ? fresh.map((k) => `- ${k.replace('|', ' · ')}：${String(cur.get(k)).slice(0, 140)}`) : ['- 无']), '');
    if (gone.length) lines.push('## ✅ 昨晚不通过、今晚通过', ...gone.map((k) => `- ${k.replace('|', ' · ')}`), '');
    const card = (() => { try { return fs.readFileSync(path.join(runDir, 'scorecard.md'), 'utf8').split('\n## 二、')[0]; } catch (_) { return ''; } })();
    if (card) lines.push('## 成绩单摘要', card.split('\n').filter((l) => /^- |^\| 训练题|^\| 范围|^\|---/.test(l)).join('\n'), '');
    lines.push(`运行目录：${runDir} · 用时 ${Math.round((Date.now() - t0) / 60000)} 分钟；生成最多100次、评判最多60次，合计最多160次文本请求（含重试），总时限${totalMinutes}分钟；费用另见记录，并非人民币硬限额。`);
    for (const s of summary.brokenSteps) lines.push(`- 步骤异常 ${s.name}: status=${s.status}; signal=${s.signal}; ${s.error}；见 ${s.log}`);
  } catch (e) {
    lines.push('## 0 · 仪器与基础设施', `- 冒烟卷脚本自身失败：${String(e && e.message || e).slice(0, 200)}`);
    summary = coverage([], expected, [...steps, { name: 'nightly', status: null, error: String(e.message || e) }]);
  }
  const judge = require('./judge');
  let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(runDir, 'meta.json'), 'utf8')); } catch (_) { /* 缺meta已由步骤错误体现 */ }
  let budget = null; try { budget = JSON.parse(fs.readFileSync(path.join(runDir, 'budget.json'), 'utf8')); } catch (_) { /* 未调用时为空 */ }
  if (budget) lines.push(`实际请求：${budget.calls}/160；生成 ${budget.phases?.generation?.calls || 0}/100；评判 ${budget.phases?.judgement?.calls || 0}/60。`);
  summary.controls = plan.controls;
  if (plan.controls.some(c => c.status !== 'expected-reject')) summary.complete = false;
  const scope = { generation: { provider: 'moma', model: meta.textEndpoint || null, requests: budget?.phases?.generation?.calls ?? null },
    judgement: { provider: 'moma', model: judgeEndpoint, requests: budget?.phases?.judgement?.calls ?? null },
    products: ['design', 'ppt', 'lecture'], courses: ['fde', 'clean', 'gz'], unmeasured: ['CWC九节', '真实图片', 'JOJO对话与导出'] };
  writeJson(summaryFile, { ...summary, scope, regression, day, runDir, at: new Date().toISOString(), budget, rules: { policy: judge.STAGE1_POLICY, criteriaVersion: judge.CRITERIA_VERSION,
    sourceFingerprint: meta.fingerprint?.digest || null, commit: meta.git || null, textEndpoint: meta.textEndpoint || null } });
  fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
  fs.writeFileSync(OUT_MD, lines.join('\n') + '\n', 'utf8');
  process.stdout.write(lines.join('\n') + '\n');
  process.exitCode = summary.brokenSteps.length ? 1 : 0;
}
module.exports = { failSet, transitions, runStep, PLATFORM_EVALUATION_MINUTES };
if (require.main === module) { main().catch(e => { console.error(e.message); process.exitCode = 1; }); }
