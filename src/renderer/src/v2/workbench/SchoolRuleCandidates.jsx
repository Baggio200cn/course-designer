import React, { useEffect, useState } from 'react';
import useUnsavedWork from './useUnsavedWork';

const labels = { proposed: '待验证', validation_failed: '验证未通过', validated: '验证通过', published: '已发布', withdrawn: '已撤回' };
const outcomes = { fixed: '已纠正', unchanged: '保持符合预期', regressed: '出现回归', unresolved: '仍未纠正', unmeasured: '未测' };

export default function SchoolRuleCandidates({ api, notebookId, organizationId, leaveGuard }) {
  const [data, setData] = useState(null);
  const [feedbackId, setFeedbackId] = useState('');
  const [ruleText, setRuleText] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [reviews, setReviews] = useState([]);
  const [selected, setSelected] = useState(null);
  useUnsavedWork({ leaveGuard, busy, dirty: Boolean(ruleText.trim()) });

  useEffect(() => {
    let live = true;
    api.schoolRuleCandidateListV2({ notebookId: Number(notebookId), organizationId }).then(result => {
      if (!live) return;
      if (result?.success) setData(result.data);
      else setError(result?.error || '读取规则候选失败。');
    }).catch(e => { if (live) setError(e.message); });
    api.schoolRuleReviewListV2({ organizationId }).then(result => {
      if (!live) return;
      if (result?.success) setReviews(result.data);
      else setError(result?.error || '读取验证状态失败。');
    }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [api, notebookId, organizationId, refresh]);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.schoolRuleCandidateSubmitV2({
        notebookId: Number(notebookId), organizationId, feedbackId: Number(feedbackId), ruleText,
      });
      if (!result?.success) throw new Error(result?.error || '提交失败。');
      setRuleText('');
      setMessage('候选已保存，等待验证。');
      setRefresh(value => value + 1);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function publish() {
    if (busy || !selected?.canPublish) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.schoolRulePublishV2({
        organizationId, candidateId: selected.id, receiptHash: selected.receiptHash,
      });
      if (!result?.success) throw new Error(result?.error || '发布失败。');
      setSelected(null);
      setMessage(`已发布规则包第 ${result.data.version} 版。可在课程规范包中选用。`);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); setRefresh(value => value + 1); }
  }

  async function withdraw(candidate) {
    if (busy || !window.confirm('撤回后，本校老师不能再选用此包。已经采用的课程需由老师另行改选。确定撤回吗？')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const result = await api.schoolRuleWithdrawV2({ organizationId, candidateId: candidate.id });
      if (!result?.success) throw new Error(result?.error || '撤回失败。');
      setMessage('规则包已撤回。');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); setRefresh(value => value + 1); }
  }

  return <section aria-label="校本规则候选">
    <h3>校本规则候选</h3>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {data?.evidence.length === 0 && <p>本课程暂无带修改理由和版本记录的样章反馈。</p>}
    {!!data?.evidence.length && <form onSubmit={submit}>
      <label>选择样章修改记录<select value={feedbackId} disabled={busy} onChange={e => setFeedbackId(e.target.value)} required>
        <option value="">请选择</option>
        {data.evidence.map(item => <option key={item.feedbackId} value={item.feedbackId}>
          第 {item.lessonNumber} 节 · {item.reason}
        </option>)}
      </select></label>
      <label>建议复用的规则<textarea value={ruleText} maxLength={1000} disabled={busy} onChange={e => setRuleText(e.target.value)} required /></label>
      <button type="submit" disabled={busy || !feedbackId || !ruleText.trim()}>提交规则候选</button>
    </form>}
    {!!reviews.length && <ul>{reviews.map(candidate => <li key={candidate.id}>
      <p>{candidate.text} · {labels[candidate.status]}</p>
      {candidate.validation && <p>对照规范包 {candidate.validation.baseId} 第 {candidate.validation.baseVersion} 版</p>}
      {!!candidate.results.length && <details><summary>查看验证结果（{candidate.results.length} 项）</summary>
        <ul>{candidate.results.map(row => <li key={row.id}>{row.id} · {outcomes[row.outcome]}</li>)}</ul>
        <p>验证凭据 <code>{candidate.receiptHash}</code></p>
      </details>}
      {candidate.canPublish && <button type="button" disabled={busy} onClick={() => setSelected(candidate)}>审阅并发布</button>}
      {candidate.canWithdraw && <button type="button" disabled={busy} onClick={() => withdraw(candidate)}>撤回发布</button>}
      {selected?.id === candidate.id && <div>
        <p>确认发布「{selected.validation.packName}」。本校老师可按需选用。</p>
        <button type="button" disabled={busy} onClick={publish}>确认发布</button>
        <button type="button" disabled={busy} onClick={() => setSelected(null)}>取消</button>
      </div>}
    </li>)}</ul>}
  </section>;
}
