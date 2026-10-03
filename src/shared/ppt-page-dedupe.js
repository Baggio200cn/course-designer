'use strict';
/**
 * ppt-page-dedupe.js — 课件要点的长度上限与跨页去重（2026-10-03 老师「修，然后合并并且部署」；零 AI，唯一实现）
 *
 * 老师核查 FDE 第 1 节第 4 轮：
 *   ① S6 第 1 条止于「……挖掘模糊」——生成端每条要点 slice(0, 70) 静默截断（ppt-pipeline-v2 页详情归一）。
 *      导出端本来就会处理长要点（缩字号 → 两栏 → 续页），生成端不需要硬切。
 *   ② 「两两结对模拟访谈的替代方案」出现在 4 页、「调研会前自我校验」S6 / S8 各一条——各页并发生成，互相看不见。
 *
 * 规则：
 *   capPoint：≤ 120 字原样；更长的在 120 字内最后一个标点处断开（不在词中间切），找不到合适标点才硬切。
 *   dedupeAcrossPages：按页序，一条要点与前面任一页的要点「双字重合 / 较短一方 ≥ 65%」→ 视为重复，从后面这页删掉。
 *     只删知识讲解 / 课程导入 / 课堂练习 / 内容页这类讲解页；操作步骤、路线图、验收标准、总结收束、谢谢、封面不动（步骤要连贯、总结本来就要回顾）。
 *     每页至少留 2 条；要删的多于可删的，先删最像的。
 *   阈值 65% 用 FDE 第 1 节真页面校准：真重复（替代方案 0.66–0.76、自我校验 0.82）都在线上，讲同一主题但不重复的（0.45–0.64）都在线下。
 * 生成端只对非五段课程调用（广纺织产物与改动前逐字一致，铁律 6）。
 */

const CAP = 120;
function capPoint(text, max = CAP) {
  const s = String(text == null ? '' : text).trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const cut = Math.max(head.lastIndexOf('，'), head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf('、'), head.lastIndexOf(','), head.lastIndexOf(';'));
  return cut >= max * 0.6 ? head.slice(0, cut) : head;
}

const PROTECTED_RE = /操作步骤|路线图|验收标准|总结|谢谢|感谢|封面|封底/;
const bigrams = (s) => {
  const t = String(s == null ? '' : s).replace(/[^一-龥A-Za-z0-9]/g, '');
  const out = new Set();
  for (let i = 0; i + 1 < t.length; i += 1) out.add(t.slice(i, i + 2));
  return out;
};
function pointSimilarity(a, b) {
  const A = bigrams(a); const B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const x of A) if (B.has(x)) n += 1;
  return n / Math.min(A.size, B.size);
}
const pointText = (p) => (p && typeof p === 'object' ? [p.text, p.main, p.title, p.desc].filter(Boolean).join('') : String(p == null ? '' : p));

/** 就地去重；返回改动清单 [{ pageNumber, removed, like: { pageNumber, text }, similarity }] */
function dedupeAcrossPages(pages, { threshold = 0.65, minKeep = 2 } = {}) {
  const changes = [];
  if (!Array.isArray(pages)) return changes;
  const seen = [];   // { pageNumber, text }
  for (const p of pages) {
    const items = Array.isArray(p && p.keyContent) ? p.keyContent : [];
    if (p && !PROTECTED_RE.test(String(p.pageType || '')) && !isOverviewPage(p) && items.length > minKeep) {
      const dup = items.map((it, i) => {
        let best = null;
        for (const s of seen) { const sim = pointSimilarity(pointText(it), s.text); if (sim >= threshold && (!best || sim > best.sim)) best = { sim, s }; }
        return best ? { i, best } : null;
      }).filter(Boolean).sort((x, y) => y.best.sim - x.best.sim).slice(0, Math.max(0, items.length - minKeep));
      if (dup.length) {
        const drop = new Set(dup.map((d) => d.i));
        dup.forEach((d) => changes.push({ pageNumber: p.pageNumber, removed: pointText(items[d.i]), like: { pageNumber: d.best.s.pageNumber, text: d.best.s.text }, similarity: Math.round(d.best.sim * 100) / 100 }));
        p.keyContent = items.filter((_, i) => !drop.has(i));
      }
    }
    // 2026-10-03 老师核查第 1 节第 5 轮：S2「学习目标」第 1 条被删、只剩 2 条——封面隐藏要点（导出不显示）复述了三个目标，被当成「前面讲过」。
    //   概括全课的页（封面 / 路线图 / 学习目标 / 内容总览 / 谢谢…）本来就是在预告后面的内容，不作为「讲过」的依据；它们自己的要点也不删。
    if (!isOverviewPage(p)) (Array.isArray(p && p.keyContent) ? p.keyContent : []).forEach((it) => seen.push({ pageNumber: p.pageNumber, text: pointText(it) }));
  }
  return changes;
}
const OVERVIEW_TYPE_RE = /封面|封底|路线图|谢谢|感谢/;
const OVERVIEW_TITLE_RE = /学习目标|教学目标|本节目标|课程目标|内容总览|课程概览|本节概览|目录/;
function isOverviewPage(p) { return Boolean(p) && (OVERVIEW_TYPE_RE.test(String(p.pageType || '')) || OVERVIEW_TITLE_RE.test(String(p.title || ''))); }

module.exports = { capPoint, dedupeAcrossPages, pointSimilarity, isOverviewPage, CAP, PROTECTED_RE };
