import preservation from '../../../shared/teaching-preservation';
import useTeacherUnderstanding from './useTeacherUnderstanding';
import React, { useState } from 'react';
import assistantLogo from '../assets/blueprint-assistant.png';

export default function BlueprintAssistantPanel({ api, notebookId, artifactId, rows, dirty, onApply }) {
  const [session, setSession] = useState('');
  const [instruction, setInstruction] = useState('');
  const [proposal, setProposal] = useState(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const chosen = session || String(rows[0]?.session || '');
  const ready = Boolean(artifactId && chosen && !dirty);

  const dialogue=useTeacherUnderstanding(api,{notebookId,stage:'blueprint',lessonNumber:Number(chosen)},rows,instruction, setInstruction);
  async function request(event,understood) {
    event?.preventDefault();
    if (!ready || !instruction.trim() || pending) return;
    if(!understood) return dialogue.review(instruction,rows,summary=>request(null,summary));
    setPending(true);
    setMessage('');
    try {
      const result = await api.generateScheduleV2({
        notebookId, blueprintRevision: { artifactId, session: Number(chosen), instruction: instruction.trim()+'\n已确认的理解：'+understood, priorSuggestion: proposal?.after }
      });
      if (!result?.success) throw Error(result?.error || '这次建议未返回，请稍后再试。');
      const {before,after,session}=result.data||{};
      if(!before || !after || Number(session)!==Number(chosen) || !after.content?.trim() ||
        (before.content===after.content && before.method===after.method))
        throw Error('本节未取得有效改动，当前安排保留。');
      preservation.protect(before,after,instruction);
      setProposal(result.data);
      setInstruction('');
    } catch (error) { setMessage(error.message); }
    finally { setPending(false); }
  }

  function apply() {
    if (!proposal) return;
    if (!onApply(proposal)) {
      setMessage('课表已变化，请保存当前版本，再重新提出建议。');
      return;
    }
    setProposal(null);
    setMessage('已放入当前课表草稿。核对后可以保存，或继续调整。');
  }

  return <section id="schedule-blueprint-assistant" className="v2-panel" aria-label="课程蓝图助手">
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12 }}>
      <img src={assistantLogo} alt="" width="48" height="48" style={{ objectFit: 'contain', background: '#fff8ef', borderRadius: 12 }} />
      <div><h3 style={{ margin: 0 }}>课程蓝图助手</h3><p style={{ margin: 0 }}>逐节商量进度表</p></div>
    </div>
    {dialogue.panel}
    <form onSubmit={request}>
      <label style={{ display: 'block', marginBottom: 8 }}>要调整哪一节
        <select value={chosen} disabled={!ready || pending} style={{ width: '100%' }}
          onChange={event => { setSession(event.target.value); setProposal(null); setMessage(''); }}>
          {!rows.length && <option value="">尚无课次</option>}
          {rows.map(row => <option key={row.session} value={String(row.session)}>第 {row.session} 节</option>)}
        </select>
      </label>
      <label>告诉助手怎么改
        <textarea rows={4} value={instruction} maxLength={1800} disabled={!ready || pending} style={{ width: '100%' }}
          placeholder="例如：保留时长，把本节活动改成先看案例，再由学员分组核对。"
          onChange={event => setInstruction(event.target.value)} />
      </label>
      {!ready && <p>{dirty ? '请先保存当前修改，再请助手调整。' : '请先在左侧生成并保存教学进度表。'}</p>}
      <button type="submit" className="v2-btn v2-btn-primary" disabled={!ready || pending || !instruction.trim()}>
        {pending ? '正在拟修改建议…' : proposal ? '按新意见继续改' : '请助手拟修改'}
      </button>
    </form>
    {proposal && <div style={{ background: '#f6f7f3', marginTop: 12, padding: 12, borderRadius: 10 }}>
      <strong>第 {proposal.session} 节的修改建议</strong>
      <p><b>当前安排</b><br />{proposal.before.content}<br />{proposal.before.method}</p>
      <p><b>建议安排</b><br />{proposal.after.content}<br />{proposal.after.method}</p>
      <p>{proposal.reason}</p>
      <p>使用模型 {proposal.model}</p>
      <div className="v2-inline-actions">
        <button type="button" className="v2-btn v2-btn-primary" onClick={apply} disabled={!ready || pending}>放入课表草稿</button>
        <button type="button" className="v2-btn" onClick={() => setProposal(null)} disabled={pending}>保留原安排</button>
      </div>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
