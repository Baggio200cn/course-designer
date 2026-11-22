import React, { useState } from 'react';

const choices = [
  ['required', '必学'], ['optional', '选学'], ['advanced', '进阶'], ['deferred', '留到以后讲'], ['excluded', '本课程不采用'],
];
const activityLabels = { explain: '讲解', demonstrate: '示范', practice: '练习', review: '核验', buffer: '待安排时间' };

export default function BlueprintKnowledgePanel({ api, notebookId, artifactId, rows, plan, dirty, onApply }) {
  const [selection, setSelection] = useState(null);
  const [preview, setPreview] = useState(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const ready = Boolean(artifactId && rows.length && !dirty);
  const titles = new Map((preview?.points || []).map(point => [point.id, point.title]));

  async function request(payload, onSuccess) {
    setPending(true);
    setMessage('');
    try {
      const result = await api.getScheduleDataV2({ notebookId, ...payload });
      if (!result?.success) throw new Error(result?.error || '处理失败，请稍后重试。');
      onSuccess(result.data);
    } catch (error) { setMessage(error.message); }
    finally { setPending(false); }
  }

  function load() {
    request({ knowledgeCandidates: true }, ({ sourceFingerprint, candidates }) => {
      const saved = new Map((plan?.points || []).map(point => [point.id, point]));
      const points = candidates.map(candidate => {
        const point = saved.get(candidate.id);
        saved.delete(candidate.id);
        return { sourceKind: 'material', difficulty: 3, estimateMinutes: 10, ...point, ...candidate };
      });
      for (const point of saved.values()) points.push(point);
      setSelection({ sourceFingerprint, points: points.map(point => {
        const lesson = plan?.lessons.find(item => item.activities.some(activity => activity.pointIds.includes(point.id)));
        const evidence = lesson?.activities.find(activity => activity.evidence && activity.pointIds.includes(point.id))?.evidence;
        return { ...point, session: lesson?.session || '', evidence: evidence || '' };
      }) });
      setPreview(null);
    });
  }

  function edit(id, patch) {
    setSelection(current => ({ ...current, points: current.points.map(point => point.id === id ? { ...point, ...patch } : point) }));
    setPreview(null);
  }

  function addPoint() {
    const point = { id: crypto.randomUUID(), sourceKind: 'teacher-design', title: '', objective: '',
      sourceNote: '', difficulty: 3, estimateMinutes: 10, session: '', evidence: '' };
    setSelection(current => ({ ...current, points: [...current.points, point] }));
    setPreview(null);
  }

  return <section className="v2-panel" aria-label="知识点与课次安排">
    <h3>知识点与课次安排</h3>
    <p>{plan ? `本版安排了 ${plan.points.filter(point => point.disposition === 'required').length} 个必学知识点。`
      : '从已采用的备课资料读取候选知识点，也可以补充老师设计的内容。'}</p>
    {!ready && <p>请先保存当前教学进度表。</p>}
    <button type="button" className="v2-btn" disabled={!ready || pending} onClick={load}>
      {selection ? '重新读取候选知识点' : '核对知识点'}
    </button>
    {selection && <fieldset disabled={!ready || pending}>
      <legend>确定教什么、在哪一节教</legend>
      {!selection.points.length && <p>当前资料没有已采用的知识点建议。可回备课空间采用建议，或补充教师设计。</p>}
      {selection.points.map(point => <details key={point.id}>
        <summary>{point.title || '教师新增知识点'} · {choices.find(([value]) => value === point.disposition)?.[1] || '待决定'}</summary>
        <label>知识点 <input value={point.title} maxLength={200} onChange={event => edit(point.id, { title: event.target.value })} /></label>
        {point.sourceKind === 'material' ? <p>{point.sourceName || '备课资料'} · {point.source?.locator}<br />{point.source?.excerpt}</p>
          : <label>教师设计说明 <input value={point.sourceNote || ''} maxLength={600} onChange={event => edit(point.id, { sourceNote: event.target.value })} /></label>}
        <div className="v2-inline-actions">
          <label>教学用途 <select value={point.disposition || ''} onChange={event => edit(point.id, { disposition: event.target.value })}>
            <option value="">请选择</option>
            {choices.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
          <label>学习目标 <input value={point.objective || ''} maxLength={600} placeholder="学员学完能做什么" onChange={event => edit(point.id, { objective: event.target.value })} /></label>
        </div>
        {point.disposition && point.disposition !== 'required' && <label>取舍理由 <input value={point.reason || ''} maxLength={600} onChange={event => edit(point.id, { reason: event.target.value })} /></label>}
        {point.disposition && !['deferred', 'excluded'].includes(point.disposition) && <div className="v2-inline-actions">
          <label>安排课次 <select value={point.session} onChange={event => edit(point.id, { session: Number(event.target.value) || '' })}>
            <option value="">请选择</option>
            {rows.map(row => <option value={row.session} key={row.session}>第 {row.session} 节</option>)}
          </select></label>
          <label>难度（1–5） <input type="number" min="1" max="5" value={point.difficulty} onChange={event => edit(point.id, { difficulty: Number(event.target.value) })} /></label>
          <label>预计分钟 <input type="number" min="2" value={point.estimateMinutes} onChange={event => edit(point.id, { estimateMinutes: Number(event.target.value) })} /></label>
          <label>核验产物 <input value={point.evidence} maxLength={600} placeholder="例如：提交一张有出处的核对单" onChange={event => edit(point.id, { evidence: event.target.value })} /></label>
        </div>}
      </details>)}
      <div className="v2-inline-actions">
        <button type="button" className="v2-btn" onClick={addPoint}>补充知识点</button>
        <button type="button" className="v2-btn v2-btn-primary" disabled={!selection.points.length} onClick={() =>
          request({ artifactId, knowledgeDraft: selection }, setPreview)}>预览课次安排</button>
      </div>
    </fieldset>}
    {pending && <p role="status">正在处理…</p>}
    {preview && <div>
      <h4>待核对的课次安排</h4>
      {preview.lessons.map(lesson => <details key={lesson.session}>
        <summary>第 {lesson.session} 节 · {lesson.minutes} 分钟</summary>
        <ul>{lesson.activities.map((activity, index) => <li key={index}>
          {activityLabels[activity.kind]} · {activity.minutes} 分钟 {activity.pointIds.map(id => titles.get(id)).join('、')}
          {activity.evidence && ` · ${activity.evidence}`}
        </li>)}</ul>
      </details>)}
      <button type="button" className="v2-btn v2-btn-primary" disabled={!ready || pending} onClick={() => {
        onApply(preview);
        setPreview(null);
        setMessage('已放入当前课表草稿。核对后点击「保存并确认」。');
      }}>放入教学进度表草稿</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>;
}
