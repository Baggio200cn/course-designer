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
 *     只允许完整全卷、每题至少 3 次、所有记录有效判定的成绩单；缺题或缺判时仍写本地诊断，但拒绝入库。
 *   完整交付率只计硬项齐全的记录；未评判/仪器错误单列，并同时报告有效评分覆盖率与仅程序评分。
 */
const fs = require('fs');
const path = require('path');
const graders = require('./graders');
const { gradeCtxOf, repairsOf } = require('./context');
const { COURSES, allCases } = require('./cases');
const { itemsFor } = require('./judge');
const human = require('./human-review');
const { noArtifactKind } = require('./fixture-preflight');

const arg = (name, dflt = '') => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? String(process.argv[i + 1] || '') : dflt; };
const SCORING_VERSION = 'complete-hard-judgments-v4-fixture-preflight';
const PRODUCT_LABEL = { design: '教学设计', ppt: '课件', lecture: '讲稿' };
const COURSE_LABEL = { fde: 'FDE 智能体课', clean: '整洁代码之道', gz: '广纺织服装传播' };
const pct = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '—');
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

// 比较语义判定，不比较措辞、引用顺序或模型自报的hard字段。
function hardDisagreements(first, second, hard) {
  const signature = item => (item.checks || []).map(c => {
    const decision = {};
    for (const key of ['verdict', 'supported', 'conflict', 'covered']) if (Object.hasOwn(c, key)) decision[key] = c[key];
    return JSON.stringify({ target: c.targetId || c.quote || c.point || c.aspect || '', decision });
  }).sort();
  return hard.flatMap(rule => {
    const a = first.find(x => x.id === rule.id); const b = second.find(x => x.id === rule.id);
    const itemChanged = a.pass !== b.pass;
    const checksChanged = JSON.stringify(signature(a)) !== JSON.stringify(signature(b));
    return itemChanged || checksChanged ? [{ id: rule.id, reason: itemChanged ? '硬项通过结论翻转' : '硬项内部逐条判断不一致', first: { pass: a.pass, checks: a.checks || [] }, second: { pass: b.pass, checks: b.checks || [] } }] : [];
  });
}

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

function load(RUN, options = {}) {
  if (!fs.existsSync(RUN)) throw new Error(`运行目录不存在：${RUN}`);
  const rows = [];
  const ledger = human.readLedger(RUN);
  for (const f of fs.readdirSync(RUN).filter((x) => /\.r\d+\.json$/.test(x))) {
    let r; try { r = JSON.parse(fs.readFileSync(path.join(RUN, f), 'utf8')); } catch (_) {
      rows.push({ id: f, split: 'unknown', kind: 'instrument', hardFails: [], softFails: [], failDetail: {}, cny: 0, tokensIn: 0, tokensOut: 0, sec: 0, calls: 0 });
      continue;
    }
    if (!r || !r.case || !Object.hasOwn(PRODUCT_LABEL, r.case.product)) {
      rows.push({ id: f, split: 'unknown', kind: 'instrument', hardFails: [], softFails: [], failDetail: {}, cny: 0, tokensIn: 0, tokensOut: 0, sec: 0, calls: 0 });
      continue;
    }
    const c = r.case;
    const row = { id: c.id, course: c.course, lesson: c.lesson, product: c.product, split: c.split, repeat: r.repeat, kind: 'scored', deliverable: false, hardFails: [], softFails: [], failDetail: {}, repairs: 0, cny: Number(r.cny) || 0, tokensIn: Number(r.tokensIn) || 0, tokensOut: Number(r.tokensOut) || 0, sec: (Number(r.ms) || 0) / 1000, calls: (r.calls || []).length, error: r.error || '' };
    const executionProblem = noArtifactKind(r);
    if (r.skipped) row.kind = 'skipped';
    else if (executionProblem) row.kind = executionProblem;
    else if (!r.artifact) { row.programDeliverable = false; row.hardFails = ['生成失败']; row.failDetail['生成失败'] = r.error; }   // 产品自己没出产物 = 不可交付
    else {
      try {
        const gctx = gradeCtxOf(r);
        const g = graders.grade(c.product, gctx);
        row.deliverable = g.deliverable; row.hardFails = g.hardFails; row.softFails = g.softFails;
        g.results.filter((x) => !x.pass).forEach((x) => { row.failDetail[x.id] = x.detail; });
        row.instrumentErrors = g.instrumentErrors || [];
        row.programDeliverable = row.instrumentErrors.length ? null : g.deliverable;
        row.repairs = repairsOf(c.product, r.artifact, gctx).count;
        // 评判模型的判定（judge.js 写回结果文件；没跑评判时为空）
        const expected = itemsFor(c.product);
        const hard = expected.filter((x) => x.hard !== false);
        const ji = r.judge && r.judge.items;
        const validItems = items => Array.isArray(items) && items.every((x) => x && typeof x === 'object' && (x.checks === undefined || (Array.isArray(x.checks) && x.checks.every(c => c && typeof c === 'object'))))
          && hard.every((it) => items.filter((x) => x.id === it.id).length === 1 && items.some(x => x.id === it.id && (typeof x.pass === 'boolean' || (x.pass === null && x.status === 'review'))));
        row.stage1 = Boolean(r.judge && r.judge.stage1Policy) || options.stage1 === true || process.argv.includes('--stage1');
        const decision = row.stage1 ? human.decisionFor(r, ledger) : null;
        const hasSecond = Object.hasOwn(r, 'judge2');
        const invalidSecond = hasSecond && (!r.judge || !r.judge2 || r.judge2.instrument || !validItems(r.judge2.items)
          || ['criteriaVersion', 'contextHash'].some(key => r.judge[key] && r.judge2[key] && r.judge[key] !== r.judge2[key]));
        if (row.instrumentErrors.length || invalidSecond || (r.judge && (r.judge.instrument || !validItems(ji))) || (row.stage1 && r.judge && !human.reviewable(r))) {
          row.kind = 'instrument';
          row.error = r.judge?.error || r.judge2?.error || row.error;
        }
        else if (!r.judge && hard.length) row.kind = 'pending';
        else if (!decision && ((row.reviewReasons = [
          ...(hasSecond ? hardDisagreements(ji, r.judge2.items, hard) : []),
          ...ji.filter(x => x.status === 'review' || x.reviewRequired).map(x => ({ id: x.id, reason: '依据不足待复核', first: x })),
          ...(row.stage1 ? [{ id: 'stage1-human', reason: '首批全部语义项须人工核验（含通过和排除项）', first: r.judge.items, second: r.judge2 && r.judge2.items }] : []),
        ]).length)) row.kind = 'review';
        else {
          const finalItems = decision ? decision.items : ji;
          if (decision) row.humanReview = { reviewer: decision.reviewer, fingerprint: decision.fingerprint, recordedAt: decision.recordedAt };
          // 硬/软由判据目录决定，不能由模型结果里的 hard 标记降级。
          const jf = hard.filter((it) => finalItems.find((x) => x.id === it.id).pass === false).map((it) => it.id);
          row.softFails = row.softFails.concat(expected.filter((it) => it.hard === false && finalItems.some((x) => x.id === it.id && x.pass === false)).map((it) => it.id));
          row.judged = true; row.judgeFails = jf;
          jf.forEach((id) => { const item = finalItems.find((x) => x.id === id) || {}; row.failDetail[id] = item.evidence || item.basis || ''; });
          if (jf.length) { row.deliverable = false; row.hardFails = row.hardFails.concat(jf); }
        }
        if (row.kind !== 'scored') row.deliverable = null;
      } catch (e) { row.kind = 'instrument'; row.deliverable = null; row.programDeliverable = null; row.error = `计分执行出错：${e.message}`; }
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
    const observed = rows.filter(filter);
    const program = observed.filter((r) => typeof r.programDeliverable === 'boolean');
    const ids = [...byCase.keys()].filter((id) => filter(byCase.get(id)[0]));
    const per = ids.map((id) => caseRate(byCase.get(id)));
    const runs = ids.flatMap((id) => byCase.get(id));
    const reps = [...new Set(runs.map((r) => r.repeat))].sort((a, b) => a - b);
    const perRepeat = reps.map((k) => { const xs = runs.filter((r) => r.repeat === k); return xs.length ? mean(xs.map((r) => (r.deliverable ? 1 : 0))) : NaN; }).filter(Number.isFinite);
    const flips = ids.filter((id) => { const xs = byCase.get(id); return xs.length > 1 && new Set(xs.map((r) => r.deliverable)).size > 1; }).length;
    return {
      cases: ids.length, runs: runs.length, deliverRate: mean(per), ci: bootstrapCI(per),
      recorded: observed.length, coverage: observed.length ? runs.length / observed.length : NaN,
      programRuns: program.length, programRate: mean(program.map((r) => r.programDeliverable ? 1 : 0)),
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
  out.plumbing = { infra: rows.filter((r) => r.kind === 'infra').length, instrument: rows.filter((r) => r.kind === 'instrument').length, review: rows.filter((r) => r.kind === 'review').length, pending: rows.filter((r) => r.kind === 'pending').length, skipped: rows.filter((r) => r.kind === 'skipped').length, generationFailed: scored.filter((r) => r.hardFails.includes('生成失败')).length, judged: scored.filter((r) => r.judged).length, scored: scored.length, recorded: rows.length };
  out.plumbing.fixtureBlocked = rows.filter(r => r.kind === 'fixture-blocked').length;
  // 计分排除仪器失败，但已经发生的生成花费不能随之消失。
  out.totals = { cny: rows.reduce((s, r) => s + r.cny, 0), tokensIn: rows.reduce((s, r) => s + r.tokensIn, 0), tokensOut: rows.reduce((s, r) => s + r.tokensOut, 0), minutes: rows.reduce((s, r) => s + r.sec, 0) / 60, calls: rows.reduce((s, r) => s + r.calls, 0) };
  return out;
}

function render(sum, rows, meta, base, REVEAL = false) {
  const titleOf = Object.fromEntries(graders.catalog().map((g) => [g.id, g.title]));
  const L = [];
  const delta = (cur, prev) => (Number.isFinite(prev) && Number.isFinite(cur) ? `（基线 ${pct(prev)}，${cur >= prev ? '+' : ''}${((cur - prev) * 100).toFixed(1)}）` : '');
  const line = (name, b, pb) => `| ${name} | ${b.cases} 题 / ${b.runs}/${b.recorded} 份有效 | **${pct(b.deliverRate)}** ${delta(b.deliverRate, pb && pb.deliverRate)} | ${pct(b.ci[0])}–${pct(b.ci[1])} | ${Number.isFinite(b.noise) ? `±${(b.noise * 50).toFixed(1)}` : '—'} | ${Number.isFinite(b.repairs) ? b.repairs.toFixed(1) : '—'} | ${meta.provider === 'moma' ? '见账单' : '¥' + (Number.isFinite(b.cny) ? b.cny.toFixed(3) : '—')} | ${Number.isFinite(b.sec) ? Math.round(b.sec) : '—'}s |`;
  L.push(`# 驭课评测成绩单`, '', `- 运行：${meta.label || ''} · 代码 ${meta.git || '?'} · 生成端点 ${meta.textEndpoint || '?'} · 每题 ${meta.repeats || '?'} 次 · ${String(meta.startedAt || '').slice(0, 16)} 起`);
  if (rows.some(r => r.stage1)) L.push(`- 第1阶段人工监督试运行：已人工确认 ${rows.filter(r => r.humanReview).length} 份；不作为自动评判或207份正式全卷基线。模型原判断保留在结果文件，人工结论另存台账。`, '- 费用范围：下列费用沿用生成记录，尚不包含全部评判、抽取和人工成本，不能视为此次评测总成本。');
  L.push(`- 计分 ${sum.plumbing.scored} 份（其中评判模型完整硬项已判 ${sum.plumbing.judged} 份）；待评判 ${sum.plumbing.pending}；待人工复核 ${sum.plumbing.review}；基础设施失败 ${sum.plumbing.infra} 份（不计分，续跑会重做）；仪器问题 ${sum.plumbing.instrument}；缺上游锚跳过 ${sum.plumbing.skipped}；生成失败 ${sum.plumbing.generationFailed}（计为不合格）`);
  L.push(`- 有效评分覆盖率：${sum.plumbing.judged}/${sum.plumbing.recorded}（分母为已有记录，只计对产物已完成硬项判定的份数）。正向考题前置阻塞 ${sum.plumbing.fixtureBlocked}。未落记录的缺题见整卷覆盖。`);
  L.push(`- 仅程序判据：${sum.all.programRuns} 份，合格率 ${pct(sum.all.programRate)}；此数不代替完整交付合格率。`);
  L.push(`- 合计：${sum.totals.calls} 次调用 · 输入 ${(sum.totals.tokensIn / 1e4).toFixed(1)} 万 token · 输出 ${(sum.totals.tokensOut / 1e4).toFixed(1)} 万 token · ${meta.provider === 'moma' ? '费用待对账' : '约 ¥' + sum.totals.cny.toFixed(2)}（${meta.pricing ? meta.pricing.note : '估算'}）· 生成耗时合计 ${sum.totals.minutes.toFixed(0)} 分钟`);
  if (sum.plumbing.pending || sum.plumbing.instrument || sum.plumbing.review) L.push('- ⚠ 待评判、待人工复核或仪器错误未计入交付率，不得据此宣称整卷通过。');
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
  if (!sum.failBoard.length) L.push('| — | 可判训练记录中没有不通过的判据（缺判不代表通过） | 0 | 0 | |');
  const show = rows.filter((r) => REVEAL || r.split === 'train');
  const ids = [...new Set(show.map((r) => r.id))].sort();
  L.push('', `## 五、逐题（${REVEAL ? '含留出题——仅限验收决定时查看' : '只含训练题；留出题不出明细'}）`, '', '| 题 | 各次结果 | 不通过的判据 |', '|---|---|---|');
  ids.forEach((id) => { const rs = show.filter((r) => r.id === id).sort((a, b) => a.repeat - b.repeat); L.push(`| ${id} | ${rs.map((r) => r.kind === 'scored' ? (r.deliverable ? '✓' : '✗') : ({ pending: '待评判', review: '待人工复核', instrument: '不可判定', infra: '基础设施失败', skipped: '缺锚跳过', 'fixture-blocked': '考卷前置阻塞' }[r.kind] || '不可判定')).join(' ')} | ${[...new Set(rs.filter((r) => r.kind === 'scored').flatMap((r) => [...r.hardFails, ...r.softFails.map((x) => `(${x})`)]))].join('、') || ''} |`); });
  return L.join('\n') + '\n';
}

function assertSaveable(rows, meta) {
  if (rows.some(r => r.stage1)) throw new Error('第1阶段人工监督试运行不能保存为自动发布的正式全卷基线');
  if (meta.suite !== 'full' || meta.split !== 'all' || !Number.isInteger(meta.repeats) || meta.repeats < 3) throw new Error('发布成绩单要求全卷、训练与留出全部参加、每题至少 3 次');
  const expected = new Map(allCases().flatMap((c) => Array.from({ length: meta.repeats }, (_, i) => [`${c.id}#${i + 1}`, c])));
  const seen = new Set();
  for (const r of rows) {
    const key = `${r.id}#${r.repeat}`; const c = expected.get(key);
    if (!c || seen.has(key) || r.kind !== 'scored' || r.course !== c.course || r.product !== c.product || r.lesson !== c.lesson || r.split !== c.split) throw new Error('发布成绩单存在缺判、仪器错误、重复或考题身份不匹配');
    seen.add(key);
  }
  if (seen.size !== expected.size) throw new Error(`发布成绩单缺题：有效 ${seen.size}/${expected.size} 份`);
}

function main({ stage1 = true } = {}) {
  if (!arg('run')) throw new Error('必须提供 --run <运行目录>');
  const RUN = path.resolve(arg('run'));
  const rows = load(RUN, { stage1 });
  if (!rows.length) throw new Error('这个目录里没有评测结果');
  let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(RUN, 'meta.json'), 'utf8')); } catch (_) { meta = {}; }
  const sum = summarize(rows);
  const basePath = arg('compare');
  const baseCard = basePath ? JSON.parse(fs.readFileSync(path.resolve(basePath), 'utf8')) : null;
  if (baseCard && baseCard.scoringVersion !== SCORING_VERSION) throw new Error('基线计分口径不同，必须按当前计分器重出成绩单后再比较');
  const base = baseCard ? baseCard.summary : null;
  const md = render(sum, rows, meta, base, process.argv.includes('--reveal-heldout'));
  fs.writeFileSync(path.join(RUN, 'scorecard.md'), md, 'utf8');
  const card = { scoringVersion: SCORING_VERSION, meta, summary: sum, generatedAt: new Date().toISOString(), graderCount: graders.catalog().length };
  fs.writeFileSync(path.join(RUN, 'scorecard.json'), JSON.stringify(card, null, 1), 'utf8');
  // 只导出训练题待复核证据；留出题仍只出总数，不能在调试时泄漏。
  fs.writeFileSync(path.join(RUN, 'review-queue.json'), JSON.stringify({ scoringVersion: SCORING_VERSION,
    heldoutCount: rows.filter(r => r.kind === 'review' && r.split === 'heldout').length,
    items: rows.filter(r => r.kind === 'review' && r.split === 'train').map(r => ({ id: r.id, repeat: r.repeat, reasons: r.reviewReasons })) }, null, 2), 'utf8');
  const label = arg('save');
  if (label) {
    if (!/^[\w.-]+$/.test(label) || label === '.' || label === '..') throw new Error('--save 标签只能包含字母、数字、下划线、点和连字符');
    assertSaveable(rows, meta);
    const dir = path.join(__dirname, 'scorecards');
    fs.mkdirSync(dir, { recursive: true });
    // 入库的摘要不含逐题失败原文（留出题保护），只含各级总分 + 训练题判据失败榜
    fs.writeFileSync(path.join(dir, `${label}.json`), JSON.stringify(card, null, 1) + '\n', 'utf8');
    fs.writeFileSync(path.join(dir, `${label}.md`), md.split('\n## 五、逐题')[0] + '\n', 'utf8');
  }
  process.stdout.write(md.split('\n## 五、逐题')[0] + `\n（逐题明细见 ${path.join(RUN, 'scorecard.md')}）\n`);
}

module.exports = { load, summarize, render, assertSaveable, SCORING_VERSION, main };
if (require.main === module) {
  try { main(); } catch (e) { process.stderr.write(`成绩单失败：${e.message}\n`); process.exitCode = 2; }
}
