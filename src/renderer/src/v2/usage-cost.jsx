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

/**
 * StageStatsTable — 各环节耗时 + AI 用量表（F38/F40 唯一实现）。
 * 课程库面板（阶段01右栏）与 💰 徽章浮层共用。
 * stats 来自 v2:courseStageStats（耗时/调用/tokens）；usage 来自 /api/usage/summary（¥，仅 Web）。
 */
export function StageStatsTable({ stats, usage }) {
  if (!stats) return null;
  // stage id → usage.jsonl 聚合桶名（server stageOfUsage 的中文键）
  const USAGE_KEY = { material: '备课', schedule: '进度表', design: '教学设计', ppt: '课件', lecture: '讲稿', quiz: '测验', homework: '作业', video: '微课', report: '报告' };
  // 2026-09-11：学校订阅账号（quota.mode==='credit'）服务端不下发 ¥——这里也不显示 ¥ 列
  const hasCny = !!(usage && usage.total && usage.total.cny != null && !(usage.quota && usage.quota.mode === 'credit'));
  const cnyOf = (stage) => { const v = usage?.byStage?.[USAGE_KEY[stage]]; return v ? Number(v.cny) || 0 : 0; };
  const imgCny = usage?.byStage?.['配图'];
  const otherCny = usage?.byStage?.['其他'];
  const th = { padding: '2px 4px' };
  const thR = { padding: '2px 4px', textAlign: 'right' };
  return (
    <div>
      <table style={{ width: '100%', fontSize: 11, borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ color: '#78716C', textAlign: 'left' }}>
            <th style={th}>环节</th><th style={th}>耗时</th>
            <th style={thR}>AI调用</th><th style={thR}>tokens</th>
            {hasCny ? <th style={thR}>预估¥</th> : null}
          </tr>
        </thead>
        <tbody>
          {(stats.stages || []).filter((s) => s.count > 0 || (s.ai && s.ai.calls > 0)).map((s) => (
            <tr key={s.stage} style={{ borderTop: '1px solid #F5F1E8', color: '#44403C' }}>
              <td style={th}>{s.done ? '✓ ' : ''}{s.title}</td>
              <td style={th}>{s.spanText}</td>
              <td style={thR}>{s.ai?.calls || 0}{s.ai?.fails ? <span style={{ color: '#DC2626' }}>（败{s.ai.fails}）</span> : ''}</td>
              <td style={thR}>{fmtW((s.ai?.tokensIn || 0) + (s.ai?.tokensOut || 0))}</td>
              {hasCny ? <td style={thR}>{cnyOf(s.stage).toFixed(2)}</td> : null}
            </tr>
          ))}
          {hasCny && imgCny && imgCny.calls ? (
            <tr style={{ borderTop: '1px solid #F5F1E8', color: '#78716C' }}>
              <td style={th}>课件配图（生图）</td><td style={th}>—</td>
              <td style={thR}>{imgCny.calls}</td><td style={thR}>—</td>
              <td style={thR}>{(Number(imgCny.cny) || 0).toFixed(2)}</td>
            </tr>
          ) : null}
          {stats.aiOther && stats.aiOther.calls ? (
            <tr style={{ borderTop: '1px solid #F5F1E8', color: '#78716C' }}>
              <td style={th}>其他调用</td><td style={th}>—</td>
              <td style={thR}>{stats.aiOther.calls}</td>
              <td style={thR}>{fmtW(stats.aiOther.tokensIn + stats.aiOther.tokensOut)}</td>
              {hasCny ? <td style={thR}>{otherCny ? (Number(otherCny.cny) || 0).toFixed(2) : '—'}</td> : null}
            </tr>
          ) : null}
          {hasCny ? (
            <tr style={{ borderTop: '1px solid #E7E0D2', color: '#292524', fontWeight: 600 }}>
              <td style={th}>合计</td><td style={th}>{stats.totalSpanText}</td>
              <td style={thR}>{usage.total.calls || 0}</td>
              <td style={thR}>{fmtW((usage.total.tokensIn || 0) + (usage.total.tokensOut || 0))}</td>
              <td style={thR}>¥{(Number(usage.total.cny) || 0).toFixed(2)}</td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <div className="v2-hint" style={{ fontSize: 10, marginTop: 4, lineHeight: 1.6 }}>
        {stats.note}{hasCny ? '；¥ 为按端点价目的预估值（与账户配额同一把尺），非火山引擎账单' : ''}
      </div>
    </div>
  );
}

/**
 * 课程头部徽章（F40 升级为实时统计入口）：
 *   - 徽章常显：¥ + tokens（老师「没有看到实时 tokens」）
 *   - 点击展开浮层：各环节耗时/调用/tokens/预估¥ 全表，**每次点开现拉最新数据**
 *   - 记账本身是实时的（每次 AI 调用服务端立即写 usage.jsonl）；此前徽章只在
 *     页面加载/批量完成后刷新——现在点开即最新，另保留 yuke:cost-updated 监听
 */
export function CourseCostChip({ notebookId }) {
  const [s, setS] = useState(null);
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const loadAll = async () => {
    if (!notebookId) return;
    setLoading(true);
    try {
      const [u, r] = await Promise.all([
        fetchUsageSummary(notebookId),
        (typeof window !== 'undefined' && window.electronAPI?.courseStageStatsV2)
          ? window.electronAPI.courseStageStatsV2({ notebookId }) : Promise.resolve(null),
      ]);
      setS(u);
      if (r?.success) setStats(r.data);
    } finally { setLoading(false); }
  };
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
  return (
    <span style={{ position: 'relative', display: 'inline-block' }}>
      <span
        className="v2-chip"
        onClick={() => { const next = !open; setOpen(next); if (next) loadAll(); }}
        title="点击查看各环节耗时 · AI 调用 · tokens · 预估费用（点开即拉取最新）"
        style={{ cursor: 'pointer' }}
      >
        {s.quota && s.quota.mode === 'credit'
          ? `🎫 本课程已用 ${Number((s.credit && s.credit.courseUsed) || 0).toLocaleString()} Credit · 学校余 ${Number(s.quota.remaining || 0).toLocaleString()} Credit（约 ${s.quota.lessonsLeft || 0} 节）`
          : <>💰 本课程 ¥{(Number(s.total.cny) || 0).toFixed(2)} · {fmtW((s.total.tokensIn || 0) + (s.total.tokensOut || 0))} tokens
            {s.quota && s.quota.unlimited ? ' · 不限额' : (s.quota && s.quota.remaining != null ? ` · 余 ¥${s.quota.remaining.toFixed(1)}` : '')}</>}
        {' '}{open ? '▲' : '▼'}
      </span>
      {open ? (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 60,
          width: 380, maxWidth: '90vw', padding: '10px 12px',
          background: '#fff', border: '1px solid #E7E0D2', borderRadius: 8,
          boxShadow: '0 8px 24px rgba(0,0,0,.12)',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
            <strong style={{ fontSize: 12, color: '#57534E', flex: 1 }}>📊 各环节耗时 · AI 用量（实时）</strong>
            <button className="yk-mini-btn" onClick={loadAll} title="重新拉取">{loading ? '⏳' : '🔄'}</button>
            <button className="yk-mini-btn" onClick={() => setOpen(false)} title="收起">✕</button>
          </div>
          {stats ? <StageStatsTable stats={stats} usage={s} /> : <div className="v2-hint" style={{ fontSize: 11 }}>{loading ? '⏳ 正在拉取…' : '暂无统计数据'}</div>}
        </div>
      ) : null}
    </span>
  );
}

/** 批量完成后的账单条（BatchLessonPanel 在结果区渲染） */
export function BatchCostBill({ bill }) {
  if (!IS_WEB || !bill || !bill.calls) return null;
  if (bill.creditMode) {
    return (
      <div style={{ marginTop: 8, padding: '8px 12px', background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 8, fontSize: 13, color: '#075985' }}>
        🎫 本批扣费：<strong>{bill.credit != null ? `${bill.credit} Credit` : '—'}</strong>（重新生成不扣）
        {bill.remaining != null ? ` ｜ 学校剩余 ${Number(bill.remaining).toLocaleString()} Credit（约 ${Math.floor(Number(bill.remaining) / 100)} 节）` : ''}
      </div>
    );
  }
  return (
    <div style={{ marginTop: 8, padding: '8px 12px', background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 8, fontSize: 13, color: '#075985' }}>
      💰 本批 AI 账单：调用 {bill.calls} 次 · tokens {fmtW(bill.tokensIn)} / {fmtW(bill.tokensOut)} · <strong>约 ¥{bill.cny.toFixed(2)}</strong>
      {bill.perLesson != null ? ` · 平均每节 ¥${bill.perLesson.toFixed(3)}` : ''}
      {bill.remaining != null ? ` ｜ 账户余额 ¥${bill.remaining.toFixed(2)}` : ''}
    </div>
  );
}
