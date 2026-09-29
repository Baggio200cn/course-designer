/**
 * FlowSidePanel.jsx — 样章右栏（2026-09-29 课程会话重构 B3）
 *
 * 改过的件 + 每件一句理由（老师原话，flow.segments.prefsLog）、「不满意一句话」（SteerBox）、偏好提议列表
 * （D 批前只展示已记录的原话，不写偏好、不影响生成）、「样章通过 → 开始批量（预计 X Credit）」——预计值来自
 * v2:courseFlowGet 的 estimate（与后端 approveSample 的额度守卫同一个 credit.estimateFlow），点了先弹窗确认。
 */
import React, { useState } from 'react';
import SteerBox from './SteerBox';
import FlowModal from './FlowModal';
import { itemLabel, actionItemText, stageName } from './flow-labels';

export default function FlowSidePanel({ flow, estimate, act, busy, currentProduct }) {
  const ln = Number(flow.sampleLesson);
  const stages = (flow.plan && Array.isArray(flow.plan.stages)) ? flow.plan.stages : ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video'];
  const items = stages.map((s) => ({ key: `L${ln}:${s}`, label: `第 ${ln} 节 ${stageName(s)}` }));
  const prefs = ((flow.segments && Array.isArray(flow.segments.prefsLog)) ? flow.segments.prefsLog : []).slice().reverse();
  const reworked = Object.entries(flow.reworkCounts || {}).filter(([k]) => k.startsWith(`L${ln}:`));
  const problems = (flow.requiredAction && Array.isArray(flow.requiredAction.items)) ? flow.requiredAction.items : [];
  const running = Boolean(flow.activity);
  const need = estimate ? Number(estimate.need) || 0 : 0;
  const [approving, setApproving] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const approve = async () => {
    setErr('');
    const r = await act('approveSample', reason.trim() ? { reason: reason.trim() } : {});
    if (r && r.success) { setApproving(false); setReason(''); } else setErr((r && r.error) || '没开起来');
  };
  const defaultItem = items.some((i) => i.key === `L${ln}:${currentProduct}`) ? `L${ln}:${currentProduct}` : items[0].key;
  return (
    <aside className="flow-side" data-testid="flow-side">
      <div className="flow-side-head">
        <strong>样章 · 第 {ln} 节</strong>
        <span className="flow-hint">{running ? '生成中，左边随时可以看已出来的件' : (flow.status === 'sample_review' ? '待你审：翻一翻左边 6 个页签' : '')}</span>
      </div>
      {problems.length ? (
        <div className="flow-side-sec">
          <div className="flow-side-sub">待处理</div>
          <ul className="flow-list" data-testid="flow-sample-problems">{problems.map((p, i) => <li key={i}>{actionItemText(p)}</li>)}</ul>
        </div>
      ) : null}
      <div className="flow-side-sec">
        <div className="flow-side-sub">改过的件</div>
        {reworked.length ? (
          <ul className="flow-list" data-testid="flow-reworked">
            {reworked.map(([k, n]) => {
              const why = prefs.find((p) => p.item === k);
              return <li key={k}><b>{itemLabel(k)}</b> · 重做 {n} 次{why ? <div className="flow-quote">「{why.text}」</div> : null}</li>;
            })}
          </ul>
        ) : <div className="flow-hint">还没改过</div>}
      </div>
      <SteerBox items={items} defaultItem={defaultItem} busy={busy || running} onSubmit={(args) => act('steer', args)} />
      <div className="flow-side-sec">
        <div className="flow-side-sub">偏好提议 <small>（下一批起才参与生成；现在只记下你的原话）</small></div>
        {prefs.length ? (
          <ul className="flow-list" data-testid="flow-prefs">
            {prefs.slice(0, 8).map((p, i) => <li key={i}>「{p.text}」<small> · {p.scope === 'course' ? '全课' : '仅这节'}{p.item ? ` · ${itemLabel(p.item)}` : ''}</small></li>)}
          </ul>
        ) : <div className="flow-hint">还没有</div>}
      </div>
      <div className="flow-side-foot">
        <button type="button" className="wb-btn primary" disabled={busy || running || flow.status !== 'sample_review'} onClick={() => setApproving(true)} data-testid="flow-approve">
          样章通过 → 开始批量（预计 {need} Credit）
        </button>
        <button type="button" className="wb-btn quiet sm" disabled={busy || running} onClick={() => act('backToBlueprint')} data-testid="flow-back-bp">退回蓝图</button>
      </div>
      {approving ? (
        <FlowModal title="样章通过，开始整课批量" onClose={() => setApproving(false)} testid="flow-approve-modal">
          <p className="flow-p">其余各节按样章的做法逐环节生成（课件 → 讲稿 → 测验 → 作业 → 微课），一段一段在后台跑，可以关掉页面。</p>
          <p className="flow-p" data-testid="flow-estimate">预计 <b>{need}</b> Credit{estimate && estimate.metered ? `（学校剩余 ${estimate.remaining} Credit）` : '（本服务器未启用 Credit 计量，不扣费）'}{estimate && estimate.metered && !estimate.ok ? ' —— 不够，后端会拦下并写明还差多少' : ''}</p>
          <label className="flow-field flow-field--block">
            <span>满意在哪？（可选，一句话，记成偏好提议）</span>
            <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="flow-approve-reason" />
          </label>
          {err ? <div className="flow-error">{err}</div> : null}
          <div className="flow-actions">
            <button type="button" className="wb-btn primary" disabled={busy} onClick={approve} data-testid="flow-approve-go">开始批量</button>
          </div>
        </FlowModal>
      ) : null}
    </aside>
  );
}
