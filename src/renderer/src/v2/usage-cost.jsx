/**
 * usage-cost.jsx — 环节级 AI 用量显示（P1，2026-08-24 老师拍板）
 *
 * 老师原话：「在每个教学环节，批量生产完一批素材后，合计消耗的 token 数量和预估的
 * 支持费用，让老师更加珍惜 agent 的使用」。对应《智能体上下文效率》第 8 条：
 * 成本与质量一起评测——先让钱可见，才谈得上优化。
 *
 * 仅 Web 版生效（用量记账 usage.jsonl 只存在于服务器；桌面版两个组件都渲染 null，
 * 零影响）。数据源：GET /api/usage/summary（服务端按 channel→环节 归因聚合）。
 */
'use strict';
import React, { useEffect, useState } from 'react';

const IS_WEB = typeof window !== 'undefined' && !!window.__YUKE_WEB__;
const BASE = IS_WEB ? ((window.__YUKE_WEB__ && window.__YUKE_WEB__.base) || '/yuke') : '';

/** 拉取用量汇总；失败/桌面环境返回 null（调用方按"无账单"处理，绝不阻断生成流程） */
export async function fetchUsageSummary(notebookId) {
  if (!IS_WEB) return null;
  try {
    const r = await fetch(`${BASE}/api/usage/summary${notebookId ? `?notebookId=${notebookId}` : ''}`, { credentials: 'include' });
    if (!r.ok) return null;
    return await r.json();
  } catch (_) { return null; }
}

const fmtW = (n) => (Number(n) >= 10000 ? (n / 10000).toFixed(1) + '万' : String(Math.round(n) || 0));

/** 课程头部小徽章：本课程累计花费 + 账户余额（点批量后自动刷新） */
export function CourseCostChip({ notebookId }) {
  const [s, setS] = useState(null);
  useEffect(() => {
    if (!IS_WEB || !notebookId) { setS(null); return undefined; }
    let alive = true;
    const load = () => fetchUsageSummary(notebookId).then((x) => { if (alive) setS(x); });
    load();
    const h = () => load();
    window.addEventListener('yuke:cost-updated', h);
    return () => { alive = false; window.removeEventListener('yuke:cost-updated', h); };
  }, [notebookId]);
  if (!IS_WEB || !s || !s.total || !s.total.calls) return null;
  const stages = Object.entries(s.byStage || {}).map(([k, v]) => `${k} ¥${v.cny.toFixed(2)}`).join(' · ');
  return (
    <span
      className="v2-chip"
      title={`本课程 AI 用量：${s.total.calls} 次调用 · tokens ${fmtW(s.total.tokensIn)}/${fmtW(s.total.tokensOut)}\n${stages}\n${s.quota && s.quota.unlimited ? '管理员账号 · 不限额（用量照常统计）' : `账户余额 ¥${s.quota && s.quota.remaining != null ? s.quota.remaining.toFixed(2) : '?'}`}`}
      style={{ cursor: 'help' }}
    >
      💰 本课程 ¥{s.total.cny.toFixed(2)}{s.quota && s.quota.unlimited ? ' · 不限额' : (s.quota && s.quota.remaining != null ? ` · 余 ¥${s.quota.remaining.toFixed(1)}` : '')}
    </span>
  );
}

/** 批量完成后的账单条（BatchLessonPanel 在结果区渲染） */
export function BatchCostBill({ bill }) {
  if (!IS_WEB || !bill || !bill.calls) return null;
  return (
    <div style={{ marginTop: 8, padding: '8px 12px', background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 8, fontSize: 13, color: '#075985' }}>
      💰 本批 AI 账单：调用 {bill.calls} 次 · tokens {fmtW(bill.tokensIn)} / {fmtW(bill.tokensOut)} · <strong>约 ¥{bill.cny.toFixed(2)}</strong>
      {bill.perLesson != null ? ` · 平均每节 ¥${bill.perLesson.toFixed(3)}` : ''}
      {bill.remaining != null ? ` ｜ 账户余额 ¥${bill.remaining.toFixed(2)}` : ''}
    </div>
  );
}
