import useTeacherUnderstanding from '../useTeacherUnderstanding';
/**
 * SteerBox.jsx — 「不满意，一句话改」（2026-09-29 课程会话重构 B3 → 2026-09-30 D2 全环节化）
 *
 * 一句话 + 并排的原因点选（与后端 review.handlers REJECT_REASONS 同一组 code）。
 * 提交 = v2:courseFlowAct steer{item, note, reasons}：
 *   后端先把「这句话 + 勾的原因（按 D1 映射表转规范句）」合成**一条按节的生效偏好**（只管这一节、这一件的环节），
 *   再登记重做（该件 + 本节下游，重做次数上限 3）——重做时 AI 经偏好注入看到这句话；课件 / 讲稿 / 测验 / 作业 / 微课 / 设计都一样
 *   （设计另外照旧把这句话当 teacherInstruction）。前端不拼文字、不判上限：规范句、上限、同义合并都在后端。
 * 提交成功后给「升为全课」：= 该偏好 lessonScope 改 null（v2:teacherPrefsSave update），之后其它节生成也带上；不会重做其它节。
 */
import React, { useEffect, useState } from 'react';
import { REJECT_REASONS, itemLabel } from './flow-labels';

export const STEER_MAX = 120;   // 与后端 teacher-prefs.MAX_TEXT 同值（超了后端回 TEXT_TOO_LONG；这里只是输入框上限）

export default function SteerBox({ api, notebookId, items = [], defaultItem = '', busy = false, onSubmit, onPrefsChanged, compact = false }) {
  const [item, setItem] = useState(defaultItem || (items[0] && items[0].key) || '');
  const [text, setText] = useState('');
  const [reasons, setReasons] = useState([]);
  const [msg, setMsg] = useState('');
  const [made, setMade] = useState(null);   // 刚写成的偏好 { id, text, lessonScope, stages }
  const [promoting, setPromoting] = useState(false);
  // 左边切了页签（还没开始写）→「要改哪一件」跟着切；已经在写了就不动老师的选择
  useEffect(() => { if (defaultItem && !text.trim() && !reasons.length) setItem(defaultItem); }, [defaultItem]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = item || defaultItem;
  const toggle = (code) => setReasons((prev) => (prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code]));
  const lessonItem = /^L(\d+):([a-z]+)$/.exec(cur);
  const dialogue=useTeacherUnderstanding(api,{notebookId,stage:lessonItem?.[2] || 'report',lessonNumber:Number(lessonItem?.[1]) || undefined},[cur,reasons],text, setText);
  const submit = async understood => {
    if(typeof understood!=='string') return dialogue.review(text.trim()||'根据已选择的问题重做',{item:itemLabel(cur),reasons},summary=>submit(summary));
    if (!cur) { setMsg('先选要改哪一件'); return; }
    setMsg(''); setMade(null);
    const r = await onSubmit({ item: cur, note: text.trim(), reasons });
    if (r && r.success) {
      const p = r.data && r.data.steerPref;
      setText(''); setReasons([]);
      setMade(p || null);
      setMsg(p ? `已登记重做：${itemLabel(cur)}。这句话已记成这一节的偏好（生效）：「${p.text}」，AI 重做时会照着改。` : '已登记重做，AI 在后台跑，完成后这里自动刷新');
    } else setMsg(`没登记上：${(r && r.error) || '未知'}`);
  };
  const promote = async () => {
    if (!made || typeof api?.teacherPrefsSaveV2 !== 'function') return;
    setPromoting(true);
    try {
      const r = await api.teacherPrefsSaveV2({ notebookId, op: 'update', id: made.id, lessonScope: null });
      if (r?.success) { setMade({ ...made, lessonScope: null }); setMsg(`已升为全课：之后生成的各节都会带上「${made.text}」（不会重做其它节）`); if (onPrefsChanged) onPrefsChanged(); }
      else setMsg(`没升上：${r?.error || '未知'}`);
    } finally { setPromoting(false); }
  };
  return (
    <div className={`flow-steer${compact ? ' is-compact' : ''}`} data-testid="flow-steer">
      {dialogue.panel}
      <div className="flow-steer-head">不满意？一句话改</div>
      {items.length > 1 ? (
        <select value={cur} onChange={(e) => setItem(e.target.value)} data-testid="flow-steer-item" aria-label="要改哪一件">
          {items.map((it) => <option key={it.key} value={it.key}>{it.label || itemLabel(it.key)}</option>)}
        </select>
      ) : <div className="flow-steer-target">要改：{itemLabel(cur)}</div>}
      <textarea rows={3} value={text} maxLength={STEER_MAX} onChange={(e) => setText(e.target.value)} data-testid="flow-steer-text"
        placeholder="例如：每页加一个客户现场的真实场景 / 题目全部改成情境题" />
      <div className="flow-steer-reasons" role="group" aria-label="常见原因">
        {REJECT_REASONS.map(([code, label]) => (
          <button type="button" key={code} className={`flow-chip${reasons.includes(code) ? ' is-on' : ''}`} aria-pressed={reasons.includes(code)} data-testid={`flow-reason-${code}`} onClick={() => toggle(code)}>{label}</button>
        ))}
      </div>
      <div className="flow-steer-foot">
        <span className="flow-hint">{text.length}/{STEER_MAX} 字</span>
        <button type="button" className="wb-btn primary sm" disabled={busy || (!text.trim() && !reasons.length)} onClick={submit} data-testid="flow-steer-submit">按这句话重做</button>
      </div>
      <div className="flow-hint">
        这句话（和勾的原因）会记成<b>这一节这一件</b>的偏好并立即生效，然后重做该件（含本节下游）；想让其它节也照这句话做，提交后点「升为全课」。
      </div>
      {msg ? <div className="flow-msg" data-testid="flow-steer-msg">{msg}</div> : null}
      {made ? (
        <div className="flow-actions">
          {made.lessonScope
            ? <button type="button" className="wb-btn sm" disabled={promoting} onClick={promote} data-testid="flow-steer-promote">升为全课</button>
            : <span className="flow-hint" data-testid="flow-steer-course">已是全课偏好</span>}
        </div>
      ) : null}
    </div>
  );
}
