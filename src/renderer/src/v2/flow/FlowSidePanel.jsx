/**
 * FlowSidePanel.jsx — 样章右栏（2026-09-29 课程会话重构 B3 → 2026-09-30 D2）
 *
 * ① 「你改过的 N 件」（D2）：数据来自 v2:courseFlowGet 的 sampleEdits——后端拿进入样章待审时记的快照与现在逐件比哈希（件 = 节 × 环节），
 *    前端不自己比。每件旁一句理由（可不写）；「样章通过」时把理由随 edits 交给后端：**每条理由写成一条偏好提议**
 *    （只管该件的环节、不限节），没写理由的改动只列出、不生成偏好；第一版不做 AI 归纳。老师在左边 / 高级模式改完点「刷新」就能看到。
 * ② 重做过的件（会话自己的 steer 重做，rework_counts）+ 老师原话。
 * ③ 「不满意一句话改」（SteerBox：写成这一节这一件的生效偏好 + 重做）；④ 老师偏好面板（PrefsPanel）；
 * ⑤ 「样章通过 → 开始批量（预计 X Credit）」——预计值来自 v2:courseFlowGet 的 estimate（与后端 approveSample 的额度守卫同一个 credit.estimateFlow），点了先弹窗确认。
 */
import React, { useState } from 'react';
import SteerBox from './SteerBox';
import FlowModal from './FlowModal';
import PrefsPanel from './PrefsPanel';
import { itemLabel, actionItemText, stageName } from './flow-labels';

export const EDIT_REASON_MAX = 120;

export default function FlowSidePanel({ api, flow, estimate, act, busy, currentProduct, sampleEdits = null, onRefresh }) {
  const ln = Number(flow.sampleLesson);
  const stages = (flow.plan && Array.isArray(flow.plan.stages)) ? flow.plan.stages : ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video'];
  const items = stages.map((s) => ({ key: `L${ln}:${s}`, label: `第 ${ln} 节 ${stageName(s)}` }));
  const prefs = ((flow.segments && Array.isArray(flow.segments.prefsLog)) ? flow.segments.prefsLog : []).slice().reverse();
  const reworked = Object.entries(flow.reworkCounts || {}).filter(([k]) => k.startsWith(`L${ln}:`));
  const problems = (flow.requiredAction && Array.isArray(flow.requiredAction.items)) ? flow.requiredAction.items : [];
  const running = Boolean(flow.activity);
  const need = estimate ? Number(estimate.need) || 0 : 0;
  const edits = Array.isArray(sampleEdits) ? sampleEdits : [];
  const [approving, setApproving] = useState(false);
  const [reason, setReason] = useState('');
  const [why, setWhy] = useState({});   // { 'L1:quiz': '理由' }——本地草稿，示范课通过时一起交
  const [err, setErr] = useState('');
  const [prefsBump, setPrefsBump] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  async function downloadFirstLesson() {
    setDownloading(true);
    setDownloadError('');
    try {
      const response = await fetch(`${window.__YUKE_WEB__.base}/api/export/first-lesson?nb=${flow.notebookId}`);
      if (!response.ok) throw Error((await response.json()).__error || '请稍后再下载。');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = '第一节配套材料.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) { setDownloadError(error.message); }
    finally { setDownloading(false); }
  }
  const withReason = edits.filter((e) => String(why[e.item] || '').trim());
  const approve = async () => {
    setErr('');
    const args = {
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      ...(withReason.length ? { edits: withReason.map((e) => ({ item: e.item, reason: String(why[e.item]).trim() })) } : {}),
    };
    const r = await act('approveSample', args);
    if (r && r.success) { setApproving(false); setReason(''); setWhy({}); } else setErr((r && r.error) || '没开起来');
  };
  const refresh = async () => { if (!onRefresh) return; setRefreshing(true); try { await onRefresh(); } finally { setRefreshing(false); } };
  const openApprove = () => { setApproving(true); if (onRefresh) onRefresh(); };
  const defaultItem = items.some((i) => i.key === `L${ln}:${currentProduct}`) ? `L${ln}:${currentProduct}` : items[0].key;
  return (
    <aside className="flow-side" data-testid="flow-side">
      <div className="flow-side-head">
        <strong>第 {ln} 节 · 教学材料审核</strong>
        <span className="flow-hint">{running ? '生成中，左边随时可以看已出来的件' : (flow.status === 'sample_review' ? '待你审：翻一翻左边 6 个页签' : '')}</span>
      </div>
      {problems.length ? (
        <div className="flow-side-sec">
          <div className="flow-side-sub">待处理</div>
          <ul className="flow-list" data-testid="flow-sample-problems">{problems.map((p, i) => <li key={i}>{actionItemText(p)}</li>)}</ul>
        </div>
      ) : null}
      <div className="flow-side-sec" data-testid="flow-edits" data-count={edits.length}>
        <div className="flow-side-sub">
          你改过的 {edits.length} 件
          {onRefresh ? <button type="button" className="wb-btn quiet sm" disabled={refreshing} onClick={refresh} data-testid="flow-edits-refresh" title="在左边或高级模式里改完，点这里重新比对">刷新</button> : null}
        </div>
        {edits.length ? (
          <ul className="flow-list flow-edits">
            {edits.map((e) => (
              <li key={e.item} data-testid={`flow-edit-${e.item}`}>
                <b>{itemLabel(e.item)}</b>{e.kind === 'added' ? ' · 你补的' : ' · 你改过'}
                <input type="text" className="flow-edit-why" maxLength={EDIT_REASON_MAX} value={why[e.item] || ''} placeholder="为什么这样改？（可不写；写了就记成这一环节的偏好提议）"
                  onChange={(ev) => { const v = ev.target.value; setWhy((m) => ({ ...m, [e.item]: v })); }} data-testid={`flow-edit-reason-${e.item}`} aria-label={`${itemLabel(e.item)} 改动理由`} />
              </li>
            ))}
          </ul>
        ) : <div className="flow-hint">{Array.isArray(sampleEdits) ? '还没改过（在左边或高级模式里改完点「刷新」）' : '读取中…'}</div>}
      </div>
      <div className="flow-side-sec">
        <div className="flow-side-sub">重做过的件</div>
        {reworked.length ? (
          <ul className="flow-list" data-testid="flow-reworked">
            {reworked.map(([k, n]) => {
              const w = prefs.find((p) => p.item === k);
              return <li key={k}><b>{itemLabel(k)}</b> · 重做 {n} 次{w ? <div className="flow-quote">「{w.prefText || w.text}」</div> : null}</li>;
            })}
          </ul>
        ) : <div className="flow-hint">还没重做过</div>}
      </div>
      <SteerBox api={api} notebookId={flow.notebookId} items={items} defaultItem={defaultItem} busy={busy || running} onSubmit={(args) => act('steer', args)} onPrefsChanged={() => setPrefsBump((n) => n + 1)} />
      <PrefsPanel api={api} notebookId={flow.notebookId} refreshKey={`${flow.rev}:${prefsBump}`} compact />
      <div className="flow-side-foot">
        {flow.plan?.firstLessonOnly ? <>
          {problems.length > 0 && <button type="button" className="wb-btn primary"
            disabled={busy || running || flow.status !== 'sample_review'} onClick={() => act('continueSample')}>继续制作剩余材料</button>}
          {window.__YUKE_WEB__?.base && <button type="button" className="wb-btn"
            disabled={busy || running || downloading || flow.status !== 'sample_review'} onClick={downloadFirstLesson}>
            {downloading ? '正在打包…' : '下载第一节配套材料'}
          </button>}
          {downloadError && <p role="alert">{downloadError}</p>}
        </>
        : <button type="button" className="wb-btn primary" disabled={busy || running || flow.status !== 'sample_review'} onClick={openApprove} data-testid="flow-approve">
          确认这节课，制作其余课次（预计 {need} Credit）
        </button>}
        <button type="button" className="wb-btn quiet sm" disabled={busy || running} onClick={() => act('backToBlueprint')} data-testid="flow-back-bp">退回蓝图</button>
      </div>
      {approving ? (
        <FlowModal title="确认这节课，开始制作其余课次" onClose={() => setApproving(false)} testid="flow-approve-modal">
          <p className="flow-p">其余各节按示范课的做法逐环节生成（课件 → 讲稿 → 测验 → 作业 → 微课），一段一段在后台跑，可以关掉页面。</p>
          <p className="flow-p" data-testid="flow-estimate">预计 <b>{need}</b> Credit{estimate && estimate.metered ? `（学校剩余 ${estimate.remaining} Credit）` : '（本服务器未启用 Credit 计量，不扣费）'}{estimate && estimate.metered && !estimate.ok ? ' —— 不够，后端会拦下并写明还差多少' : ''}</p>
          <p className="flow-p" data-testid="flow-approve-edits">你改过 {edits.length} 件，写了理由的 {withReason.length} 条会记成偏好提议（在偏好面板「采纳」后，之后的生成才带上）；没写理由的只记下改过，不生成偏好。</p>
          <label className="flow-field flow-field--block">
            <span>满意在哪？（可选，一句话，记成偏好提议——采纳后整课生成才带上）</span>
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
