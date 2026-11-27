import React, { useState } from 'react';
import FlowModal from './FlowModal';

const fields = [
  ['content', '课次主题'], ['goal', '教学目标'], ['keyPoints', '教学重点'],
  ['difficulties', '教学难点'], ['method', '授课方式'], ['homework', '作业次数'],
];
const activityNames = { explain: '讲解', demonstrate: '示范', practice: '练习', review: '复核', buffer: '机动' };

function draftFrom({ row, lessonPlan }) {
  return Object.fromEntries(fields.map(([key]) => [key, String(row[key] ?? (key === 'goal' ? lessonPlan?.gradeGoal ?? '' : ''))]));
}

export default function LessonBlueprintEditor({ api, notebookId, artifactId, session, busy, onSaved }) {
  const [mode, setMode] = useState('');
  const [snapshot, setSnapshot] = useState(null);
  const [draft, setDraft] = useState({});
  const [minutes, setMinutes] = useState([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const open = async (next) => {
    setMode(next); setSnapshot(null); setError(''); setPending(true); setNotice('');
    try {
      const result = await api.saveScheduleV2({ notebookId, artifactId, lessonEdit: { session, readOnly: true } });
      if (!result?.success || !result.data?.row) throw new Error(result?.error || '读取失败，请重试');
      setSnapshot(result.data); setDraft(draftFrom(result.data));
      setMinutes((result.data.lessonPlan?.activities || []).map(item => String(item.minutes)));
    } catch (e) { setError(e.message); } finally { setPending(false); }
  };
  const save = async () => {
    const original = draftFrom(snapshot);
    const changes = {};
    for (const [key] of fields) {
      if (draft[key].trim() !== original[key].trim()) changes[key] = key === 'homework' ? Number(draft[key]) : draft[key].trim();
    }
    const activities = snapshot.lessonPlan?.activities || [];
    if (minutes.some((m, i) => Number(m) !== activities[i].minutes)) changes.activityMinutes = minutes.map(Number);
    if (!Object.keys(changes).length) { setMode(''); return; }
    setPending(true); setError('');
    try {
      const result = await api.saveScheduleV2({ notebookId, artifactId, lessonEdit: { session, version: snapshot.version, changes } });
      if (!result?.success) throw new Error(result?.error || '保存失败，请重试');
      setNotice('本节蓝图已保存'); setMode(''); await onSaved?.();
    } catch (e) { setError(e.message); } finally { setPending(false); }
  };
  const plan = snapshot?.lessonPlan;
  const edit = mode === 'edit';
  return <>
    <div className="flow-actions">
      <button type="button" className="wb-btn sm" onClick={() => open('preview')}>预览本节蓝图</button>
      <button type="button" className="wb-btn sm" disabled={busy} onClick={() => open('edit')}>手动编辑</button>
      {notice && <small role="status">{notice}</small>}
    </div>
    {mode && <FlowModal wide expandable title={`第 ${session} 节课的蓝图`} onClose={pending ? undefined : () => setMode('')}>
      <div className="lesson-blueprint-sheet">
        {error && <p role="alert" className="flow-error">{error}</p>}
        {!snapshot && pending && <p role="status">正在读取本节蓝图…</p>}
        {snapshot && <>
          <p>{[plan?.audience, plan?.minutes ? plan.minutes + ' 分钟' : snapshot.row.hours + ' 学时'].filter(Boolean).join(' · ')}</p>
          {fields.map(([key, label]) => <div key={key}>
            {edit ? <label><b>{label}</b>{key === 'homework'
              ? <input type="number" min="1" max="6" value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
              : <textarea rows={key === 'content' ? 1 : 2} value={draft[key]} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />}</label>
              : <><b>{label}</b><p>{draft[key] || '尚未填写'}</p></>}
          </div>)}
          <h4>教学环节{plan?.minutes ? `（共 ${plan.minutes} 分钟）` : ''}</h4>
          {(plan?.activities || []).map((item, i) => <div key={i}>
            {edit ? <label>{activityNames[item.kind] || item.kind}（分钟）<input type="number" min="1" value={minutes[i]} onChange={e => setMinutes(minutes.map((v, j) => j === i ? e.target.value : v))} /></label>
              : <b>{activityNames[item.kind] || item.kind} · {item.minutes} 分钟</b>}
            <p>{(item.pointIds || []).map(id => plan.points?.find(pt => pt.id === id)?.title).filter(Boolean).join('、')}</p>
            {item.evidence && <p>学生任务：{item.evidence}</p>}
          </div>)}
          {!plan?.activities?.length && <p>进度表尚未记录分环节安排。</p>}
          <h4>知识点与依据</h4>
          {(plan?.points || []).map(pt => <details key={pt.id}><summary>{pt.title}</summary><p>{pt.objective}</p>
            <p>{[pt.sourceName, pt.source?.locator, pt.source?.excerpt || pt.sourceNote].filter(Boolean).join(' · ') || '待补充依据'}</p></details>)}
          {!plan?.points?.length && <p>本节尚未关联知识点。</p>}
          <div className="flow-actions">
            {edit ? <><button type="button" className="wb-btn primary" disabled={pending || busy} onClick={save}>保存本节蓝图</button>
              <button type="button" className="wb-btn" disabled={pending} onClick={() => setMode('')}>取消</button></>
              : <button type="button" className="wb-btn primary" disabled={busy} onClick={() => setMode('edit')}>手动编辑</button>}
          </div>
        </>}
      </div>
    </FlowModal>}
  </>;
}
