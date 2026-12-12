import useTeacherUnderstanding from './useTeacherUnderstanding';
import React, { useState } from 'react';
import assistantLogo from '../assets/blueprint-assistant.png';
import SupportContact from './SupportContact';

export default function BlueprintDraftPanel({ api, notebookId, dirty, onApply }) {
  const [instruction, setInstruction] = useState('');
  const [proposal, setProposal] = useState(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const points = new Map((proposal?.schedule.teachingPlan.points || []).map(point => [point.id, point]));

  const dialogue=useTeacherUnderstanding(api,{notebookId,stage:'blueprint'},proposal?.schedule?.schedule,instruction, setInstruction);
  async function draft(understood) {
    if(typeof understood!=='string') return dialogue.review(instruction.trim()||'起草整门课的蓝图',proposal?.schedule,summary=>draft(summary));
    setPending(true);
    setError(false);
    setMessage('');
    try {
      const previousOutline = (proposal?.schedule.schedule || []).map(row =>
        `第 ${row.session} 节 ${row.content} · ${row.durationMinutes} 分钟`).join('\n').slice(0, 2400);
      const response = await api.generateScheduleV2({ notebookId, blueprintDraft: { instruction:instruction+"\n已确认的理解："+understood, previousOutline } });
      if (!response?.success) throw Error(response?.error || '这次没有得到完整方案。');
      setProposal(response.data);
    } catch (failure) {
      setError(true);
      setMessage(failure.message);
    } finally { setPending(false); }
  }

  return <section className="v2-panel" aria-label="课程蓝图助手起草">
    <div className="v2-inline-actions"><img src={assistantLogo} width="48" height="48" alt="" /><h3>课程蓝图助手</h3></div>
    <p>我会根据已确认的备课资料和课时，先拟整门课的安排。你可以提出调整，再决定是否采用。</p>
    {dialogue.panel}
    <label>告诉助手怎么排
      <textarea rows={2} style={{ width: '100%' }} maxLength={1800} value={instruction}
        placeholder="例如：第一节先让学生练习核对原文，多留一点讨论时间。"
        onChange={event => setInstruction(event.target.value)} />
    </label>
    <button type="button" className="v2-btn v2-btn-primary" disabled={dirty || pending} onClick={draft}>
      {pending ? '正在起草课程蓝图…' : proposal ? '按新意见重新起草' : '请助手起草整课蓝图'}
    </button>
    {proposal && <div>
      <h4>建议分为 {proposal.schedule.schedule.length} 节</h4>
      <p>{proposal.reason}</p>
      {proposal.schedule.schedule.map(row => <details key={row.session}>
        <summary>第 {row.session} 节 · {row.content} · {row.durationMinutes} 分钟</summary>
        <ul>{[...new Set(proposal.schedule.teachingPlan.lessons[row.session - 1].activities.flatMap(activity => activity.pointIds))]
          .map(id => <li key={id}>{points.get(id)?.title}<blockquote>{points.get(id)?.source?.excerpt}</blockquote></li>)}</ul>
        <p>{proposal.schedule.teachingPlan.lessons[row.session - 1].activities.filter(activity => activity.evidence).map(activity => activity.evidence).join('、')}</p>
      </details>)}
      <button type="button" className="v2-btn" disabled={dirty || pending || error} onClick={() => {
        onApply(proposal.schedule);
        setProposal(null);
        setMessage('蓝图已放入课表草稿。核对后点击「保存并确认」。');
      }}>采用为课表草稿</button>
    </div>}
    {message && <p role={error ? 'alert' : 'status'}>{message}</p>}
    {error && <SupportContact issue="课程蓝图起草" />}
  </section>;
}
