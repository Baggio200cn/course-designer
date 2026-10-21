'use strict';
// 夜巡只积累证据与修复候选；此模块不修改代码、判据或线上配置。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dayOf = (now = Date.now()) => new Date(Number(now) + 8 * 3600000).toISOString().slice(0, 10);
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}
function lock(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 不自动删除陈旧锁：不能把另一台机器/刚启动的进程误认成已退出。
  const fd = fs.openSync(file, 'wx', 0o600);
  fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  fs.closeSync(fd);
  return () => fs.unlinkSync(file);
}
function coverage(rows, expected, steps = []) {
  const counts = { passed: 0, failed: 0, review: 0, pending: 0, skipped: 0, infra: 0, instrument: 0, missing: 0 };
  const items = expected.map(c => {
    const matches = rows.filter(r => r.id === c.id);
    const r = matches[0];
    const status = matches.length > 1 ? 'instrument' : !r ? 'missing' : r.kind === 'scored'
      ? (r.hardFails.length ? 'failed' : r.deliverable === true ? 'passed' : 'instrument')
      : Object.hasOwn(counts, r.kind) ? r.kind : 'instrument';
    counts[status]++;
    return { id: c.id, status, hardFails: r?.hardFails || [], error: r?.error || '' };
  });
  const brokenSteps = steps.filter(s => s.status !== 0 || s.signal || s.error);
  return { expected: expected.length, counts, items, brokenSteps, complete: !brokenSteps.length && counts.passed === expected.length && expected.length > 0 };
}
function collectOps({ reportsDir, day, findings, evalSummary, version }) {
  const dir = path.join(reportsDir, 'ops');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'repair-queue.json');
  const release = lock(`${file}.lock`);
  try {
  let queue = { version: 1, items: {} };
  if (fs.existsSync(file)) queue = JSON.parse(fs.readFileSync(file, 'utf8'));
  const evidence = findings.map(f => ({ category: f.level === 'instr' ? 'instrument' : 'investigate', key: `${f.section}|${f.code}`, detail: f.detail }));
  for (const item of evalSummary.items || []) {
    if (item.status === 'passed') continue;
    evidence.push({ category: item.status === 'failed' ? 'confirmed-failure' : item.status === 'review' ? 'human-review' : 'instrument',
      key: `eval|${item.id}|${item.status}`, detail: item.error || item.hardFails.join(',') || item.status });
  }
  for (const s of evalSummary.brokenSteps || []) evidence.push({ category: 'instrument', key: `eval-step|${s.name}`, detail: `status=${s.status}; signal=${s.signal || ''}; ${s.error || ''}` });
  const ids = new Set();
  for (const e of evidence) {
    const id = hash(e.key).slice(0, 16); ids.add(id);
    const prior = queue.items[id];
    queue.items[id] = { ...prior, id, ...e, detail: String(e.detail).slice(0, 500), firstSeen: prior?.firstSeen || day, lastSeen: day,
      dates: [...new Set([...(prior?.dates || []), day])].sort().slice(-60), state: prior?.state === 'closed' ? 'candidate' : prior?.state || 'candidate',
      ...(prior?.state === 'closed' ? { reopenedAt: day } : {}) };
  }
  // 本晚没出现 ≠ 已修复；测试未覆盖、缺材料、进程中断都不能关闭旧问题。
  writeJson(file, queue);
  const snapshot = { day, version, at: new Date().toISOString(), findings: [...ids], eval: evalSummary };
  writeJson(path.join(dir, `${day}.json`), snapshot);
  const dates = fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map(f => f.slice(0, 10))
    .filter(d => d <= day && Date.parse(`${day}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`) < 7 * 86400000).sort();
  const all = dates.map(d => JSON.parse(fs.readFileSync(path.join(dir, `${d}.json`), 'utf8')));
  const recurring = Object.values(queue.items).filter(i => i.dates.filter(d => dates.includes(d)).length >= 2 && i.state !== 'closed');
  const c = evalSummary.counts || {};
  const lines = ['## F · 新评测与待办（人工监督）',
    `- 规则：${evalSummary.rules?.policy || '未取得'}；规则指纹：${evalSummary.rules?.criteriaVersion || '未取得'}。`,
    `- 9题覆盖：通过 ${c.passed || 0}，不通过 ${c.failed || 0}，待人工 ${c.review || 0}，待判 ${c.pending || 0}，缺材料跳过 ${c.skipped || 0}，缺题 ${c.missing || 0}，基础设施 ${c.infra || 0}，仪器 ${c.instrument || 0}。`,
    `- 运行异常步骤 ${(evalSummary.brokenSteps || []).length}；完整验收：${evalSummary.complete ? '人工确认的本次9题通过' : '尚未完成，不能自动发布'}。`,
    `- 评测文本请求：${evalSummary.budget?.calls ?? '未记录'}/${evalSummary.budget?.limit ?? '未记录'}；生成 ${evalSummary.budget?.phases?.generation?.calls ?? '未记录'}，评判 ${evalSummary.budget?.phases?.judgement?.calls ?? '未记录'}（含重试，HTTP检查另计）。`,
    '- 新事故先进入修复/考题候选。评测标准、标准答案和上游确认状态不会自动修改。',
    '', '## G · 最近7日总结与版本建议',
    `- 有记录 ${dates.length}/7 天；缺日报的日期不推定通过。新评测完整验收 ${all.filter(s => s.eval.complete).length} 晚。`,
    `- 重复出现的未关闭问题 ${recurring.length} 项。优先修仪器/缺材料，再处理已复现的产品缺陷；版本建议仅供人工排期。`,
    ...recurring.slice(0, 15).map(i => `- [${i.category}] ${i.id} · ${i.key} · 本窗口 ${i.dates.filter(d => dates.includes(d)).length} 天`),
    '', '## H · 受控修复出口',
    '- 候选 → 复现并分类 → 独立分支修复 → 针对性回归 → PR → 老师批准合并与部署。待人工语义判断和单次日志不直接变成代码修改。',
    `- 本晚记录 ${ids.size} 个候选；完整台账：reports/ops/repair-queue.json。处置证据由 repair-workflow.js 记录；本报告不会执行合并或部署。`,
  ];
  if (evalSummary.runDir) {
    try {
      const evidence = require('../evals/decision-evidence');
      lines.push(...evidence.lines(evidence.write(evalSummary.runDir)));
    } catch (e) {
      lines.push('', '### 判断凭据与双向核查', '- 凭据生成失败；漏放/误拦指标未测，不能视为零错误。');
      writeJson(path.join(dir, `evidence-error-${day}.json`), { error: e.message, at: new Date().toISOString() });
    }
  }
  fs.writeFileSync(path.join(dir, `summary-${day}.md`), lines.join('\n') + '\n');
  return lines;
  } finally { release(); }
}
module.exports = { dayOf, writeJson, lock, coverage, collectOps };
