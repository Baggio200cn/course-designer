#!/usr/bin/env node
'use strict';
/**
 * nightly.js — 每晚冒烟卷（2026-10-05 老师拍板：Evals 是夜跑的技术底座）
 *
 *   每门课 1 节 × 教学设计 / 课件 / 讲稿，各 1 次（9 道训练题）→ 评判模型判 → 成绩单 →
 *   写 `.claude/autopilot/评测冒烟-最新.md`（给晨报审核读；审读顺序见 yuke-evals skill 第三节）。
 *   稳定性规则与差距引擎一致：同一题同一判据连续两晚不通过 = 稳定；只出现一次 = 观察。
 *   本脚本自己永远正常退出（红灯写在报告里，不靠退出码传递），不影响同一晚的其它任务。
 *
 * 用法：node scripts/evals/nightly.js          （npm run autopilot:nightly 在差距引擎之后调用）
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const RUNS = path.join(ROOT, 'reports/evals/runs');
const OUT_MD = path.join(ROOT, '.claude/autopilot/评测冒烟-最新.md');
const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);   // 按北京时间记日期
const runDir = path.join(RUNS, `nightly-${day}`);
const node = (script, args) => spawnSync(process.execPath, [path.join(__dirname, script), ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 90 * 60 * 1000 });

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

function main() {
  const t0 = Date.now();
  const lines = [`# 评测冒烟卷 · ${day}`, '', '> `scripts/evals/nightly.js` 自动生成。审读顺序：基础设施 → 考卷落后于产品 → 评分器误判 → 产品问题（yuke-evals skill 第三节）。', ''];
  try {
    fs.mkdirSync(runDir, { recursive: true });
    const run = node('run.js', ['--out', runDir, '--suite', 'smoke', '--repeats', '1', '--label', `nightly ${day}`]);
    const jd = node('judge.js', ['--run', runDir]);
    const rp = node('report.js', ['--run', runDir, '--stage1']);
    const cur = failSet(runDir);
    const prevDir = fs.existsSync(RUNS) ? fs.readdirSync(RUNS).filter((d) => /^nightly-\d{4}-\d{2}-\d{2}$/.test(d) && d < `nightly-${day}`).sort().pop() : null;
    const files = fs.readdirSync(runDir).filter((x) => /\.r\d+\.json$/.test(x));
    const infra = [...cur.keys()].filter((k) => /\|__/.test(k));
    const real = [...cur.keys()].filter((k) => !/\|__/.test(k));
    const failedCases = new Set(real.map((k) => k.split('|')[0]));
    const currentRows = require('./report').load(runDir, { stage1: true });
    const previousRows = prevDir ? require('./report').load(path.join(RUNS, prevDir), { stage1: true }) : [];
    const expected = require('./cases').casesFor({ suite: 'smoke', split: 'all' });
    const missing = expected.filter(c => !currentRows.some(r => r.id === c.id)).length;
    lines.push('## 一句话', (real.length || infra.length || missing || !files.length)
      ? `⚠ 已记录 ${files.length}/${expected.length} 道题，缺题 ${missing}；已确认硬伤 ${failedCases.size} 道（${real.length} 条）；待确认/待判/仪器/基础设施状态 ${infra.length} 条。`
      : `✅ ${files.length} 道题均已确认合格（第1阶段人工监督）。`, '');
    if (infra.length) lines.push('## 0 · 待人工确认、缺判与仪器状态（不算产品硬伤）', ...infra.map((k) => `- ${k.replace('|__', ' · ')}：${String(cur.get(k)).slice(0, 120)}`), '');
    const { stable, fresh, gone } = transitions(currentRows, previousRows, day, prevDir ? prevDir.slice(8) : '');
    lines.push('## 🔴 稳定（连续两晚不通过，可立项）', ...(stable.length ? stable.map((k) => `- ${k.replace('|', ' · ')}：${String(cur.get(k)).slice(0, 140)}`) : ['- 无']), '');
    lines.push('## 👁 观察中（今晚首次出现，明晚复核）', ...(fresh.length ? fresh.map((k) => `- ${k.replace('|', ' · ')}：${String(cur.get(k)).slice(0, 140)}`) : ['- 无']), '');
    if (gone.length) lines.push('## ✅ 昨晚不通过、今晚通过', ...gone.map((k) => `- ${k.replace('|', ' · ')}`), '');
    const card = (() => { try { return fs.readFileSync(path.join(runDir, 'scorecard.md'), 'utf8').split('\n## 二、')[0]; } catch (_) { return ''; } })();
    if (card) lines.push('## 成绩单摘要', card.split('\n').filter((l) => /^- |^\| 训练题|^\| 范围|^\|---/.test(l)).join('\n'), '');
    lines.push(`运行目录：reports/evals/runs/nightly-${day}/ · 用时 ${Math.round((Date.now() - t0) / 60000)} 分钟${run.status !== 0 ? ` · 运行器退出码 ${run.status}` : ''}${jd.status !== 0 ? ` · 评判退出码 ${jd.status}（${String(jd.stderr || '').trim().split('\n').pop() || ''}）` : ''}${rp.status !== 0 ? ` · 成绩单退出码 ${rp.status}` : ''}`);
  } catch (e) {
    lines.push('## 0 · 仪器与基础设施', `- 冒烟卷脚本自身失败：${String(e && e.message || e).slice(0, 200)}`);
  }
  try { fs.writeFileSync(OUT_MD, lines.join('\n') + '\n', 'utf8'); } catch (_) { /* 写不上也不抛 */ }
  process.stdout.write(lines.join('\n') + '\n');
  process.exit(0);
}
module.exports = { failSet, transitions };
if (require.main === module) main();
