import React, { useState } from 'react';

export default function PreparationHandoffPanel({ api, notebookId, fingerprint, onChanged, onOpenBlueprint, disabled, initial }) {
  const [audience, setAudience] = useState(initial?.audience || '');
  const [goal, setGoal] = useState(initial?.goal || '');
  const [minutes, setMinutes] = useState(String(initial?.minutes || 45));
  const [boundaries, setBoundaries] = useState(initial?.boundaries || '');
  const [busy, setBusy] = useState(false);
  const [approvedFingerprint, setApprovedFingerprint] = useState(initial?.fingerprint);
  const [notice, setNotice] = useState(initial?.fingerprint === fingerprint ? '备课交接已确认。到「课程蓝图」即可起草这一节。' : initial ? '资料已变更，请重新核对并确认。' : '');

  async function confirm() {
    setBusy(true);
    setNotice('');
    try {
      const saved = await api.saveCourseContextV2({
        notebookId, preparationHandoff: { audience, goal, minutes, boundaries, expectedFingerprint: fingerprint }
      });
      if (!saved?.success) throw Error(saved?.error || '备课交接暂未保存。');
      const result = await api.confirmCourseContextV2({ notebookId, artifactId: saved.data.artifact.id });
      if (!result?.success) throw Error(result?.error || '备课交接暂未确认。');
      setApprovedFingerprint(fingerprint);
      setNotice('备课交接已确认。到「课程蓝图」即可起草这一节。');
      await onChanged?.();
    } catch (error) {
      setNotice(error.message);
    } finally { setBusy(false); }
  }

  return <details style={{ marginTop: 12 }}>
    <summary>单节分享课：确认备课并交给课程蓝图</summary>
    <p>核对老师决定的课程信息和资料边界。系统会随交接保留来源及待核状态。</p>
    <label>适用对象 <input value={audience} maxLength={300} onChange={e => setAudience(e.target.value)} /></label>
    <label>时长（分钟） <input type="number" value={minutes} min="1" max="240" onChange={e => setMinutes(e.target.value)} /></label>
    <label style={{ display: 'block' }}>学员学完能做什么
      <textarea style={{ width: '100%' }} value={goal} maxLength={2000} onChange={e => setGoal(e.target.value)} />
    </label>
    <label style={{ display: 'block' }}>资料怎么用、还要核对或补什么
      <textarea style={{ width: '100%' }} value={boundaries} maxLength={2000} onChange={e => setBoundaries(e.target.value)} />
    </label>
    <button className="v2-btn v2-btn-primary" type="button" onClick={confirm}
      disabled={disabled || busy || !fingerprint || !audience.trim() || !goal.trim() || !boundaries.trim() || !Number(minutes)}>
      {busy ? '正在确认备课交接…' : '确认备课交接'}
    </button>
    {notice && <p role="status">{notice}</p>}
    {approvedFingerprint === fingerprint && approvedFingerprint && onOpenBlueprint && <button
      type="button" className="v2-btn v2-btn-primary" onClick={onOpenBlueprint}>查看课程蓝图</button>}
  </details>;
}
