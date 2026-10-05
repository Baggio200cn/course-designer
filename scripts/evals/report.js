#!/usr/bin/env node
'use strict';
/**
 * report.js — 驭课评测 · 成绩单（2026-10-05 Evals 重审）
 *
 *   读一次运行的全部结果，**按当前判据重判**（不采信运行时写下的旧判定），出三个数：
 *     ① 交付合格率：一份产物零硬伤（老师可直接用）的比例；
 *     ② 原稿修复数：系统替 AI 改了几处（越少越好）；
 *     ③ 花费与耗时：每份产物的 token、金额（产品内置估算价）、秒数。
 *   同时给出**噪声**：同一版本重复跑几次，整卷分数自己会波动多少——改动带来的变化超过它才算数。
 *
 *   留出题保护：留出题只出**总分**，不出逐题、逐判据明细（爬山时永远不读留出题的失败内容）。
 *     需要逐题明细做最终验收时显式加 --reveal-heldout（只在做保留 / 回滚 / 发版决定时用，并在 DECISIONS 记录）。
 *
 * 用法：node scripts/evals/report.js --run <运行目录> [--save <标签>] [--reveal-heldout] [--compare <基线成绩单.json>]
 *   --save <标签>  把成绩单摘要存进 scripts/evals/scorecards/<标签>.json（入库，作为版本升级的参考系）
 */
const fs = require('fs');
const path = require('path');
const graders = require('./graders');
const { gradeCtxOf, repairsOf } = require('./context');
const { COURSES } = require('./cases');

const arg = (name, dflt = '') => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? String(process.argv[i + 1] || '') : dflt; };
const RUN = path.resolve(arg('run'));
const REVEAL = process.argv.includes('--reveal-heldout');
const PRODUCT_LABEL = { design: '教学设计', ppt: '课件', lecture: '讲稿' };
const COURSE_LABEL = { fde: 'FDE 智能体课', clean: '整洁代码之道', gz: '广纺织服装传播' };
const pct = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—');
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

/** 确定性伪随机（成绩单可复现：同一批结果永远出同一组置信区间） */
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** 按题聚类的自助法 95% 区间：每道题的值 = 该题各次重复的合格比例 */
function bootstrapCI(perCase, seed = 20261005) {
  const n = perCase.length;
  if (!n) return [NaN, NaN];
  const r = rng(seed); const ms = [];
  for (let b = 0; b < 2000; b += 1) { let s = 0; for (let i = 0; i < n; i += 1) s += perCase[Math.floor(r() * n)]; ms.push(s / n); }
  ms.sort((a, b) => a - b);
  return [ms[Math.floor(0.025 * ms.length)], ms[Math.floor(0.975 * ms.length)]];
}

function load() {
  if (!fs.existsSync(RUN)) { process.stderr.write(`运行目录不存在：${RUN}\n`); process.exit(2); }
  const rows = [];
  for (const f of fs.readdirSync(RUN).filter((x) => /\.r\d+\.json$/.test(x))) {
    let r; try { r = JSON.parse(fs.readFileSync(path.join(RUN, f), 'utf8')); } catch (_) { continue; }
    const c = r.case;
    const row = { id: c.id, course: c.course, lesson: c.lesson, product: c.product, split: c.split, repeat: r.repeat, kind: 'scored', deliverable: false, hardFails: [], softFails: [], failDetail: {}, repairs: 0, cny: Number(r.cny) || 0, tokensIn: Number(r.tokensIn) || 0, tokensOut: Number(r.tokensOut) || 0, sec: (Number(r.ms) || 0) / 1000, calls: (r.calls || []).length, error: r.error || '' };
    if (r.skipped) row.kind = 'skipped';
    else if (r.errorKind === 'infra') row.kind = 'infra';
    else if (r.errorKind === 'instrument') row.kind = 'instrument';
    else if (!r.artifact) { row.hardFails = ['生成失败']; row.failDetail['生成失败'] = r.error; }   // 产品自己没出产物 = 不可交付
    else {
      const gctx = gradeCtxOf(r);
      const g = graders.grade(c.product, gctx);
      row.deliverable = g.deliverable; row.hardFails = g.hardFails; row.softFails = g.softFails;
      g.results.filter((x) => !x.pass).forEach((x) => { row.failDetail[x.id] = x.detail; });
      row.instrumentErrors = g.instrumentErrors || [];
      row.repairs = repairsOf(c.product, r.artifact, gctx).count;
      // 评判模型的判定（judge.js 写回结果文件；没跑评判时为空）
      if (r.judge && Array.isArray(r.judge.items)) {
        const jf = r.judge.items.filter((x) => x.hard !== false && x.pass === false).map((x) => x.id);
        row.softFails = row.softFails.concat(r.judge.items.filter((x) => x.hard === false && x.pass === false).map((x) => x.id));
        row.judged = true; row.judgeFails = jf;
        jf.forEach((id) => { row.failDetail[id] = (r.judge.items.find((x) => x.id === id) || {}).evidence || ''; });
        if (jf.length) { row.deliverable = false; row.hardFails = row.hardFails.concat(jf); }
      }
    }
    rows.push(row);
  }
  return rows;
}

function summarize(rows) {
  const scored = rows.filter((r) => r.kind === 'scored');
  const byCase = new Map();
  scored.forEach((r) => { if (!byCase.has(r.id)) byCase.set(r.id, []); byCase.get(r.id).push(r); });
  const caseRate = (rs) => mean(rs.map((r) => (r.deliverable ? 1 : 0)));
  const block = (filter) => {
    const ids = [...byCase.keys()].filter((id) => filter(byCase.get(id)[0]));
    const per = ids.map((id) => caseRate(byCase.get(id)));
    const runs = ids.flatMap((id) => byCase.get(id));
    const reps = [...new Set(runs.map((r) => r.repeat))].sort((a, b) => a - b);
    const perRepeat = reps.map((k) => { const xs = runs.filter((r) => r.repeat === k); return xs.length ? mean(xs.map((r) => (r.deliverable ? 1 : 0))) : NaN; }).filter(Number.isFinite);
    const flips = ids.filter((id) => { const xs = byCase.get(id); return xs.length > 1 && new Set(xs.map((r) => r.deliverable)).size > 1; }).length;
    return {
      cases: ids.length, runs: runs.length, deliverRate: mean(per), ci: bootstrapCI(per),
      perRepeat, noise: perRepeat.length > 1 ? Math.max(...perRepeat) - Math.min(...perRepeat) : NaN, flipCases: flips,
      repairs: mean(runs.map((r) => r.repairs)), cny: mean(runs.map((r) => r.cny)), sec: mean(runs.map((r) => r.sec)), tokensIn: mean(runs.map((r) => r.tokensIn)), tokensOut: mean(runs.map((r) => r.tokensOut)), calls: mean(runs.map((r) => r.calls)),
    };
  };
  const out = { splits: {}, products: {}, courses: {}, failBoard: {} };
  for (const split of ['train', 'heldout']) {
    out.splits[split] = block((r) => r.split === split);
    out.products[split] = {}; out.courses[split] = {};
    for (const p of Object.keys(PRODUCT_LABEL)) out.products[split][p] = block((r) => r.split === split && r.product === p);
    for (const c of Object.keys(COURSES)) out.courses[split][c] = block((r) => r.split === split && r.course === c);
  }
  out.all = block(() => true);
  // 判据失败榜（只统计训练题；留出题不出明细）
  const train = scored.filter((r) => r.split === 'train');
  const applicable = {};
  const board = {};
  train.forEach((r) => { [...r.hardFails, ...r.softFails].forEach((id) => { board[id] = board[id] || { fails: 0, cases: new Set(), sample: '' }; board[id].fails += 1; board[id].cases.add(r.id); if (!board[id].sample) board[id].sample = `${r.id}：${String(r.failDetail[id] || '').slice(0, 110)}`; }); applicable[r.product] = (applicable[r.product] || 0) + 1; });
  out.failBoard = Object.entries(board).map(([id, v]) => ({ id, fails: v.fails, cases: v.cases.size, sample: v.sample })).sort((a, b) => b.fails - a.fails);
  out.plumbing = { infra: rows.filter((r) => r.kind === 'infra').length, instrument: rows.filter((r) => r.kind === 'instrument').length + scored.filter((r) => (r.instrumentErrors || []).length).length, skipped: rows.filter((r) => r.kind === 'skipped').length, generationFailed: scored.filter((r) => r.hardFails.includes('生成失败')).length, judged: scored.filter((r) => r.judged).length, scored: scored.length };
  out.totals = { cny: scored.reduce((s, r) => s + r.cny, 0), tokensIn: scored.reduce((s, r) => s + r.tokensIn, 0), tokensOut: scored.reduce((s, r) => s + r.tokensOut, 0), minutes: scored.reduce((s, r) => s + r.sec, 0) / 60, calls: scored.reduce((s, r) => s + r.calls, 0) };
  return out;
}

function render(sum, rows, meta, base) {
  const titleOf = Object.fromEntries(graders.catalog().map((g) => [g.id, g.title]));
  const L = [];
  const delta = (cur, prev) => (prev && Number.isFinite(prev) && Number.isFinite(cur) ? `（基线 ${pct(prev)}，${cur >= prev ? '+' : ''}${((cur - prev) * 100).toFixed(1)}）` : '');
  const line = (name, b, pb) => `| ${name} | ${b.cases} 题 / ${b.runs} 份 | **${pct(b.deliverRate)}** ${delta(b.deliverRate, pb && pb.deliverRate)} | ${pct(b.ci[0])}–${pct(b.ci[1])} | ${Number.isFinite(b.noise) ? `±${(b.noise * 50).toFixed(1)}` : '—'} | ${Number.isFinite(b.repairs) ? b.repairs.toFixed(1) : '—'} | ¥${Number.isFinite(b.cny) ? b.cny.toFixed(3) : '—'} | ${Number.isFinite(b.sec) ? Math.round(b.sec) : '—'}s |`;
  L.push(`# 驭课评测成绩单`, '', `- 运行：${meta.label || ''} · 代码 ${meta.git || '?'} · 生成端点 ${meta.textEndpoint || '?'} · 每题 ${meta.repeats || '?'} 次 · ${String(meta.startedAt || '').slice(0, 16)} 起`);
  L.push(`- 计分 ${sum.plumbing.scored} 份（其中评判模型已判 ${sum.plumbing.judged} 份）；基础设施失败 ${sum.plumbing.infra} 份（不计分，续跑会重做）；仪器问题 ${sum.plumbing.instrument}；缺上游锚跳过 ${sum.plumbing.skipped}；生成失败 ${sum.plumbing.generationFailed}（计为不合格）`);
  L.push(`- 合计：${sum.totals.calls} 次调用 · 输入 ${(sum.totals.tokensIn / 1e4).toFixed(1)} 万 token · 输出 ${(sum.totals.tokensOut / 1e4).toFixed(1)} 万 token · 约 ¥${sum.totals.cny.toFixed(2)}（${meta.pricing ? meta.pricing.note : '估算'}）· 生成耗时合计 ${sum.totals.minutes.toFixed(0)} 分钟`);
  if (sum.plumbing.judged < sum.plumbing.scored) L.push(`- ⚠ 有 ${sum.plumbing.scored - sum.plumbing.judged} 份还没经过评判模型：下面的合格率只按程序判据算，**偏高**。`);
  L.push('', '## 一、总分', '', '| 范围 | 规模 | 交付合格率 | 95% 区间 | 重复波动 | 原稿修复数 | 每份花费 | 每份耗时 |', '|---|---|---|---|---|---|---|---|');
  L.push(line('训练题', sum.splits.train, base && base.splits.train));
  L.push(line('留出题', sum.splits.heldout, base && base.splits.heldout));
  L.push('', '「重复波动」= 同一版本各次重复之间整卷合格率的最大差的一半。改动前后的差值不超过它，就不能算真变化。');
  for (const split of ['train', 'heldout']) {
    L.push('', `## ${split === 'train' ? '二、训练题' : '三、留出题'}分项`, '', '| 分项 | 规模 | 交付合格率 | 95% 区间 | 重复波动 | 原稿修复数 | 每份花费 | 每份耗时 |', '|---|---|---|---|---|---|---|---|');
    for (const p of Object.keys(PRODUCT_LABEL)) L.push(line(PRODUCT_LABEL[p], sum.products[split][p], base && base.products[split][p]));
    for (const c of Object.keys(COURSES)) L.push(line(COURSE_LABEL[c], sum.courses[split][c], base && base.courses[split][c]));
  }
  L.push('', '## 四、判据失败榜（只含训练题）', '', '| 判据 | 说明 | 不通过份数 | 涉及题数 | 一例 |', '|---|---|---|---|---|');
  sum.failBoard.forEach((x) => L.push(`| ${x.id} | ${titleOf[x.id] || (x.id === '生成失败' ? '产品没有出产物' : '评判模型判据')} | ${x.fails} | ${x.cases} | ${x.sample.replace(/\|/g, '/').replace(/\n/g, ' ')} |`));
  if (!sum.failBoard.length) L.push('| — | 训练题没有不通过的判据 | 0 | 0 | |');
  const show = rows.filter((r) => r.kind === 'scored' && (REVEAL || r.split === 'train'));
  const ids = [...new Set(show.map((r) => r.id))].sort();
  L.push('', `## 五、逐题（${REVEAL ? '含留出题——仅限验收决定时查看' : '只含训练题；留出题不出明细'}）`, '', '| 题 | 各次结果 | 不通过的判据 |', '|---|---|---|');
  ids.forEach((id) => { const rs = show.filter((r) => r.id === id).sort((a, b) => a.repeat - b.repeat); L.push(`| ${id} | ${rs.map((r) => (r.deliverable ? '✓' : '✗')).join(' ')} | ${[...new Set(rs.flatMap((r) => [...r.hardFails, ...r.softFails.map((x) => `(${x})`)]))].join('、') || ''} |`); });
  return L.join('\n') + '\n';
}

(function main() {
  const rows = load();
  if (!rows.length) { process.stderr.write('这个目录里没有评测结果\n'); process.exit(2); }
  let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(RUN, 'meta.json'), 'utf8')); } catch (_) { meta = {}; }
  const sum = summarize(rows);
  const basePath = arg('compare');
  const base = basePath ? JSON.parse(fs.readFileSync(path.resolve(basePath), 'utf8')).summary : null;
  const md = render(sum, rows, meta, base);
  fs.writeFileSync(path.join(RUN, 'scorecard.md'), md, 'utf8');
  const card = { meta, summary: sum, generatedAt: new Date().toISOString(), graderCount: graders.catalog().length };
  fs.writeFileSync(path.join(RUN, 'scorecard.json'), JSON.stringify(card, null, 1), 'utf8');
  const label = arg('save');
  if (label) {
    const dir = path.join(__dirname, 'scorecards');
    fs.mkdirSync(dir, { recursive: true });
    // 入库的摘要不含逐题失败原文（留出题保护），只含各级总分 + 训练题判据失败榜
    fs.writeFileSync(path.join(dir, `${label}.json`), JSON.stringify(card, null, 1) + '\n', 'utf8');
    fs.writeFileSync(path.join(dir, `${label}.md`), md.split('\n## 五、逐题')[0] + '\n', 'utf8');
  }
  process.stdout.write(md.split('\n## 五、逐题')[0] + `\n（逐题明细见 ${path.join(RUN, 'scorecard.md')}）\n`);
})();
