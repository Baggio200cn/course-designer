/**
 * BlueprintLessonCard.jsx — 课程蓝图里的一节（2026-09-29 课程会话重构 B3）
 *
 * 行级小组件：教学目标（知识 / 技能 / 素养）、教学环节名与分钟、授课方式。本地草稿，失焦才提交——
 *   提交走现有 v2:saveDesign（原地更新这一份）→ v2:confirmDesign（老师亲手改过即老师确认，与高级模式「保存 → 确认」同一对 handler）。
 * 「一句话改这节」= v2:courseFlowAct reviseBlueprint{text, lessonNumbers:[本节]}（AI 带着这句话重做本节设计，复核通过才自动确认）。
 */
import React, { useEffect, useMemo, useState } from 'react';

import LessonBlueprintEditor from './LessonBlueprintEditor';

const OBJ_KEYS = [['knowledge', '知识'], ['skill', '技能'], ['emotion', '素养']];
const SEP = /[；;\n]+/;

/** 兼容两种设计结构：teachingObjectives{knowledge,skill,emotion}（现行）/ objective{knowledge,skill,literacy}（早期） */
function readObjectives(d) {
  const t = d && d.teachingObjectives;
  const o = d && d.objective;
  const src = t || o || {};
  return {
    knowledge: (src.knowledge || []).join('；'),
    skill: (src.skill || []).join('；'),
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

export default function BlueprintLessonCard({ api, notebookId, artifactId, row, design, problem, busy, onRevise, onSaved }) {
  const ln = Number(row.session);
  const base = useMemo(() => draftOf(design && design.content), [design]);
  const [draft, setDraft] = useState(base);
  const [tip, setTip] = useState('');
  const [text, setText] = useState('');
  useEffect(() => { setDraft(base); }, [base]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const commit = async () => {
    if (!design || !dirty) return;
    setTip('保存中…');
    const next = applyDraft(design.content, draft);
    const s = await api.saveDesignV2({ notebookId, artifactId: design.id, design: next }).catch((e) => ({ success: false, error: e.message }));
    if (!s?.success) { setTip(`保存失败：${s?.error || '未知'}`); return; }
    const c = await api.confirmDesignV2({ notebookId, artifactId: design.id }).catch((e) => ({ success: false, error: e.message }));
    setTip(c?.success ? '✅ 已保存并确认' : `已保存，确认失败：${c?.error || '未知'}`);
    if (onSaved) onSaved();
  };
  // 失焦：焦点离开整张卡片才提交（卡片内部换输入框不提交）
  const onBlurCard = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) commit(); };
  const total = draft.phases.reduce((s, p) => s + (Number(p.minutes) || 0), 0);
  const topic = row.content || row.topic || (design && design.content && design.content.lessonMeta && design.content.lessonMeta.topic) || '';
  return (
    <article className={`flow-card${problem ? ' has-problem' : ''}`} data-testid={`flow-bp-card-${ln}`} data-lesson={ln} onBlur={onBlurCard}>
      <header className="flow-card-head">
        <span className="flow-card-n">第 {ln} 节</span>
        <strong className="flow-card-title" title={topic}>{topic || '（进度表没写主题）'}</strong>
        <span className="flow-card-meta">{row.hours ? `${row.hours} 学时` : '缺学时'}{row.homework ? ` · 作业 ${row.homework} 次` : ' · 缺作业次数'}</span>
        {design ? <span className={`flow-badge ${design.confirmed ? 'is-ok' : 'is-todo'}`}>{design.confirmed ? '设计已确认' : '设计待处理'}</span> : <span className="flow-badge is-missing">教学设计尚未生成</span>}
      </header>
      <LessonBlueprintEditor api={api} notebookId={notebookId} artifactId={artifactId} session={ln} busy={busy} onSaved={onSaved} />
      {problem ? <div className="flow-card-problem" data-testid={`flow-bp-problem-${ln}`}>{problem}</div> : null}
      {design ? (
        <div className="flow-card-body">
          <div className="flow-card-sec">
            <div className="flow-card-sub">教学目标</div>
            {OBJ_KEYS.map(([k, label]) => (
              <label key={k} className="flow-row">
                <span>{label}</span>
                <input value={draft.obj[k]} onChange={(e) => setDraft((p) => ({ ...p, obj: { ...p.obj, [k]: e.target.value } }))} data-testid={`flow-bp-obj-${k}-${ln}`} placeholder="多条用「；」隔开" />
              </label>
            ))}
          </div>
          <div className="flow-card-sec">
            <div className="flow-card-sub">教学环节 <small>合计 {total} 分钟</small></div>
            {draft.phases.length ? draft.phases.map((p, i) => (
              <div key={i} className="flow-row flow-row--phase">
                <input value={p.phase} onChange={(e) => setDraft((d) => ({ ...d, phases: d.phases.map((x, j) => (j === i ? { ...x, phase: e.target.value } : x)) }))} data-testid={`flow-bp-phase-${ln}-${i}`} aria-label={`环节 ${i + 1} 名称`} />
                <input className="flow-min" value={p.minutes} inputMode="numeric" onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setDraft((d) => ({ ...d, phases: d.phases.map((x, j) => (j === i ? { ...x, minutes: v } : x)) })); }} data-testid={`flow-bp-min-${ln}-${i}`} aria-label={`环节 ${i + 1} 分钟`} />
                <span className="flow-unit">分钟</span>
              </div>
            )) : <div className="flow-hint">这份设计没有分环节</div>}
          </div>
          <label className="flow-row">
            <span>授课方式</span>
            <input value={draft.methods} onChange={(e) => setDraft((p) => ({ ...p, methods: e.target.value }))} data-testid={`flow-bp-methods-${ln}`} placeholder="如：讲授法、案例教学、任务驱动" />
          </label>
          <div className="flow-card-foot">
            <span className="flow-hint" data-testid={`flow-bp-tip-${ln}`}>{dirty ? '有改动，离开这张卡片自动保存' : tip}</span>
          </div>
        </div>
      ) : null}
      <div className="flow-card-say">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="一句话改这节，例如：实操环节改成小组对比两家门店陈列" data-testid={`flow-bp-say-${ln}`} />
        <button type="button" className="wb-btn sm" disabled={busy || !text.trim()} onClick={async () => { const r = await onRevise(text.trim(), [ln]); if (r && r.success) setText(''); }} data-testid={`flow-bp-say-go-${ln}`}>改这节</button>
      </div>
    </article>
  );
}
