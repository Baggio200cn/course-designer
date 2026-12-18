import React, { useEffect, useMemo, useState } from 'react';


const OBJ_KEYS = [['knowledge', '知识'], ['skill', '技能'], ['emotion', '素养']];
const SEP = /[；;\n]+/;

/** 兼容两种设计结构：teachingObjectives{knowledge,skill,emotion}（现行）/ objective{knowledge,skill,literacy}（早期） */
function readObjectives(d) {
  const t = d && d.teachingObjectives;
  const o = d && d.objective;
  const src = t || o || {};
  return {
    knowledge: (src.knowledge || []).join('；'),
    skill: (src.skill || src.skills || []).join('；'),
    emotion: (src.emotion || src.literacy || []).join('；'),
  };
}
const minutesOf = (dur) => { const m = /(\d+(?:\.\d+)?)/.exec(String(dur == null ? '' : dur)); return m ? String(Number(m[1])) : ''; };
const methodsOf = (d) => (Array.isArray(d && d.teachingMethods) ? d.teachingMethods : (Array.isArray(d && d.methods) ? d.methods : []))
  .map((m) => (typeof m === 'string' ? m : (m && m.name) || '')).filter(Boolean).join('、');

function draftOf(design) {
  const d = design || {};
  return {
    obj: readObjectives(d),
    phases: (((d.inClass || {}).phases) || []).map((p) => ({ phase: String((p && (p.phase || p.name)) || ''), minutes: minutesOf(p && p.duration) })),
    methods: methodsOf(d),
  };
}

/** 把草稿写回设计（只动这三处，其余字段原样保留） */
export function applyDraft(design, draft) {
  const d = JSON.parse(JSON.stringify(design || {}));
  const split = (s) => String(s || '').split(SEP).map((x) => x.trim()).filter(Boolean);
  if (d.objective && !d.teachingObjectives) d.objective = { ...d.objective, knowledge: split(draft.obj.knowledge), skill: split(draft.obj.skill), literacy: split(draft.obj.emotion) };
  else d.teachingObjectives = { ...(d.teachingObjectives || {}), knowledge: split(draft.obj.knowledge), skill: split(draft.obj.skill), emotion: split(draft.obj.emotion) };
  const phases = ((d.inClass || {}).phases) || [];
  d.inClass = { ...(d.inClass || {}), phases: phases.map((p, i) => {
    const e = draft.phases[i]; if (!e) return p;
    const dur = typeof p.duration === 'number' ? (Number(e.minutes) || 0) : (e.minutes ? `${Number(e.minutes)} 分钟` : String(p.duration || ''));
    return { ...p, ...(p.name !== undefined && p.phase === undefined ? { name: e.phase } : { phase: e.phase }), duration: dur };
  }) };
  const names = String(draft.methods || '').split(/[、,，;；\n]+/).map((x) => x.trim()).filter(Boolean);
  const key = Array.isArray(d.teachingMethods) || !Array.isArray(d.methods) ? 'teachingMethods' : 'methods';
  const old = Array.isArray(d[key]) ? d[key] : [];
  d[key] = names.map((n) => { const hit = old.find((m) => (typeof m === 'string' ? m : m && m.name) === n); return hit && typeof hit === 'object' ? hit : (key === 'methods' ? { name: n, brief: '', stage: '' } : { name: n, desc: '', applicable: '' }); });
  return d;
}

function PhasePreview({phase}) {
  const entries = [['教师活动',phase?.teacherActions], ['学员活动',phase?.studentActions], ['设计意图',phase?.designIntent || phase?.evaluation]];
  return <div className="review-phase">{entries.map(([name,value]) =>
    typeof value==='string' && value.trim() ? <p key={name}><strong>{name}</strong>{value}</p> : null)}</div>;
}

export default function BlueprintLessonCard({ api, notebookId, row, design, problem, busy, onSaved, onContinue, onEditing }) {
  const ln = Number(row.session);
  const base = useMemo(() => draftOf(design && design.content), [design]);
  const [draft, setDraft] = useState(base);
  const [tip, setTip] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const ready = design?.confirmed && ['confirmed','exported'].includes(design.status) && !design.dirty;
  useEffect(() => { setDraft(base); }, [base]);
  useEffect(() => { onEditing?.(dirty || saving); return () => onEditing?.(false); }, [dirty, saving, onEditing]);
  const download = async () => {
    if (!ready || dirty || saving || busy) return;
    setSaving(true);
    try {
      const r = await api.exportDesignWordV2({notebookId,artifactId:design.id,lessonNumber:ln,requireConfirmed:true,
        expectedContent:design.content,expectedUpdatedAt:design.updatedAt});
      setTip(r?.cancelled ? '' : r?.success ? '已导出本节确认稿' : r?.error || '下载失败');
    } catch(e) { setTip(e.message); }
    finally { setSaving(false); }
  };
  const save = async confirm => {
    if (!design || saving || busy) return;
    setSaving(true);
    setTip('');
    try {
      if (dirty) {
        const r = await api.saveDesignV2({ notebookId, artifactId: design.id, design: applyDraft(design.content, draft) });
        if (!r?.success) throw Error(r?.error || '保存失败');
      }
      if (confirm) {
        const r = await api.confirmDesignV2({ notebookId, artifactId: design.id });
        if (!r?.success) throw Error(r?.error || '确认失败');
      }
      await onSaved?.();
      setTip(confirm ? '老师已确认本节教学设计' : '草稿已保存');
    } catch (e) { setTip(e.message || '操作失败，请重试'); }
    finally { setSaving(false); }
  };
  const total = draft.phases.reduce((s, p) => s + (Number(p.minutes) || 0), 0);
  const topic = row.content || row.topic || (design && design.content && design.content.lessonMeta && design.content.lessonMeta.topic) || '';
  return (
    <article className={`flow-card${problem ? ' has-problem' : ''}`} data-testid={`flow-bp-card-${ln}`} data-lesson={ln}>
      <header className="flow-card-head">
        <span className="flow-card-n">第 {ln} 节</span>
        <strong className="flow-card-title" title={topic}>{topic || '（进度表没写主题）'}</strong>
        <span className="flow-card-meta">{row.hours ? `${row.hours} 学时` : '缺学时'}{row.homework ? ` · 作业 ${row.homework} 次` : ' · 缺作业次数'}</span>
        {design ? <span className={`flow-badge ${ready ? 'is-ok' : 'is-todo'}`}>{ready ? '设计已确认' : '设计待确认'}</span> : <span className="flow-badge is-missing">教学设计尚未生成</span>}
      </header>
      {problem ? <div className="flow-card-problem" data-testid={`flow-bp-problem-${ln}`}>{problem}</div> : null}
      {design ? (
        <fieldset className="flow-card-body" disabled={busy || saving}>
          <div className="flow-card-sec">
            <div className="flow-card-sub">教学目标</div>
            {OBJ_KEYS.map(([k, label]) => (
              <label key={k} className="flow-row">
                <span>{label}</span>
                <textarea rows={2} className="review-objective" value={draft.obj[k]} onChange={(e) => setDraft((p) => ({ ...p, obj: { ...p.obj, [k]: e.target.value } }))} data-testid={`flow-bp-obj-${k}-${ln}`} placeholder="多条用「；」隔开" />
              </label>
            ))}
          </div>
          <div className="flow-card-sec">
            <div className="flow-card-sub">教学环节 <small>合计 {total} 分钟</small></div>
            {draft.phases.length ? draft.phases.map((p, i) => (
              <React.Fragment key={i}><div className="flow-row flow-row--phase">
                <input value={p.phase} onChange={(e) => setDraft((d) => ({ ...d, phases: d.phases.map((x, j) => (j === i ? { ...x, phase: e.target.value } : x)) }))} data-testid={`flow-bp-phase-${ln}-${i}`} aria-label={`环节 ${i + 1} 名称`} />
                <input className="flow-min" value={p.minutes} inputMode="numeric" onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setDraft((d) => ({ ...d, phases: d.phases.map((x, j) => (j === i ? { ...x, minutes: v } : x)) })); }} data-testid={`flow-bp-min-${ln}-${i}`} aria-label={`环节 ${i + 1} 分钟`} />
                <span className="flow-unit">分钟</span>
              </div>
              <PhasePreview phase={design.content.inClass.phases[i]} />
              </React.Fragment>
            )) : <div className="flow-hint">这份设计没有分环节</div>}
          </div>
          <label className="flow-row">
            <span>授课方式</span>
            <input value={draft.methods} onChange={(e) => setDraft((p) => ({ ...p, methods: e.target.value }))} data-testid={`flow-bp-methods-${ln}`} placeholder="如：讲授法、案例教学、任务驱动" />
          </label>
          <div className="flow-card-foot">
            <span className="flow-hint" role="status" data-testid={`flow-bp-tip-${ln}`}>{tip || (dirty ? '有未保存的修改' : '')}</span>
            {dirty && <button type="button" className="wb-btn sm" onClick={() => setDraft(base)}>撤销修改</button>}
            {dirty && <button type="button" className="wb-btn sm" onClick={() => save(false)}>保存草稿</button>}
            {(!ready || dirty) && <button type="button" className="wb-btn primary" onClick={() => save(true)}>确认本节教学设计</button>}
            {ready && !dirty && api.exportDesignWordV2 && <button className="wb-btn sm" type="button" disabled={saving || busy} onClick={download}>下载本节教学设计</button>}
            {ready && !dirty && <button type="button" className="wb-btn primary" onClick={() => onContinue(ln)} data-testid={`flow-bp-continue-${ln}`}>进入第 {ln} 节配套材料</button>}
          </div>
        </fieldset>
      ) : null}
    </article>
  );
}
