'use strict';
/**
 * ppt-progress.service.js — 课件管线进度 → 任务台进度条（2026-09-08 老师「真进度条」）
 *
 * 管线每页做完都发事件（outline-start / outline-done / detail-page-done / detail-all-done / all-done），
 * 此前只推给桌面渲染进程，Worker 里没人接 → 任务台只能显示固定 35%。这里把事件映射成 { step, total, text }
 * 写进单子；总步数 = 页数 + 2（提纲 + 收尾），逐页递进。纯函数，可测。
 */
function createPptProgressMapper() {
  let total = 0;
  return function map(evt) {
    const phase = evt && evt.phase;
    if (phase === 'outline-start') return { step: 0, total: 2, text: '规划提纲…' };
    if (phase === 'outline-done') { total = Number(evt.totalPages) || 0; return { step: 1, total: total + 2, text: `提纲 ${total} 页，开始逐页生成…` }; }
    if (phase === 'detail-start') { total = Number(evt.totalPages) || total; return { step: 1, total: total + 2, text: `逐页生成（${evt.concurrency || 4} 路并行）…` }; }
    if (phase === 'detail-page-done') { const cur = Number(evt.current) || 0; total = Number(evt.total) || total; return { step: 1 + cur, total: total + 2, text: `第 ${cur}/${total} 页 · ${String(evt.pageTitle || '').slice(0, 24)}` }; }
    if (phase === 'detail-all-done') return { step: total + 1, total: total + 2, text: '页面完成，收尾（练习页 / 编号）…' };
    if (phase === 'all-done') return { step: total + 2, total: total + 2, text: `完成：${Number(evt.totalPages) || total} 页` };
    return null;
  };
}
module.exports = { createPptProgressMapper };
