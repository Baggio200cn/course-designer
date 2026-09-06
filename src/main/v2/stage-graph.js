/**
 * stage-graph.js — 阶段依赖图的两条纯函数（v4.8 第②批 · 2026-09-06）
 *
 * 唯一真源仍是 contracts.STAGE_REQUIREMENTS（H1 保护，不改），这里只做"图上走一走"：
 *   downstreamStages(upstream)  上游改了 → 哪些阶段的产物要标"需重看"（传递闭包）
 *   upstreamStages(target)      要做 target → 必须先有哪些阶段（传递闭包，按 STAGE_ORDER 排）
 *
 * 为什么不再按数组顺序线性切：Codex P1-1 + 实测——homework 改了不该把 video 标脏（video 只依赖 lecture），
 * 旧的 markDownstreamDirty 按 STAGE_ORDER 往后全标，是过度失效；material 不在旧数组里则完全不标（静默空操作）。
 *
 * material 特例：契约刻意不把 material 写成任何阶段的硬前置（可跳过），但课程语境档案是所有环节的软依赖，
 * 所以 downstreamStages('material') = STAGE_ORDER 里 material 之后的全部阶段；upstreamStages 永远不含 material。
 */
const { STAGE_ORDER, STAGE_REQUIREMENTS } = require('./contracts');

function orderOf(stage) { return STAGE_ORDER.indexOf(stage); }
function sortByOrder(list) { return Array.from(new Set(list)).filter((s) => orderOf(s) >= 0).sort((a, b) => orderOf(a) - orderOf(b)); }

/** 直接依赖 upstream 的阶段 */
function directDependents(upstream) {
  return Object.keys(STAGE_REQUIREMENTS).filter((st) => (STAGE_REQUIREMENTS[st] || []).some((r) => r.stage === upstream));
}

function downstreamStages(upstream) {
  const up = String(upstream || '');
  if (orderOf(up) < 0) return [];
  if (up === 'material') return STAGE_ORDER.slice(orderOf('material') + 1);
  const out = new Set();
  const queue = [up];
  while (queue.length) {
    const cur = queue.shift();
    directDependents(cur).forEach((d) => { if (!out.has(d)) { out.add(d); queue.push(d); } });
  }
  return sortByOrder(Array.from(out));
}

function upstreamStages(target) {
  const t = String(target || '');
  if (orderOf(t) < 0) return [];
  const out = new Set();
  const queue = [t];
  while (queue.length) {
    const cur = queue.shift();
    (STAGE_REQUIREMENTS[cur] || []).forEach((r) => { if (r.stage !== 'material' && !out.has(r.stage)) { out.add(r.stage); queue.push(r.stage); } });
  }
  return sortByOrder(Array.from(out));
}

module.exports = { downstreamStages, upstreamStages, directDependents };
