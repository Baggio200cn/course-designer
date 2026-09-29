/**
 * SteerBox.jsx — 「不满意，一句话改」（2026-09-29 课程会话重构 B3）
 *
 * 一句话 + 范围（仅这节 / 全课）+ 并排的否决理由点选（与后端 review.handlers REJECT_REASONS 同一组 code）。
 * 提交 = v2:courseFlowAct steer{item, …}：后端登记一段「重做」（该件 + 本节下游），重做次数有上限（拍板② 3 次）。
 * B2 的能力边界照实说：教学设计可以带着这句话重做（teacherInstruction）；其它件这一版按原要求重做，
 *   这句话记成偏好原话（args.reason → flow.segments.prefsLog，D 批起才参与生成）——不假装"已按你的话改"。
 */
import React, { useEffect, useState } from 'react';
import { REJECT_REASONS, itemLabel } from './flow-labels';

export default function SteerBox({ items = [], defaultItem = '', busy = false, onSubmit, compact = false }) {
  const [item, setItem] = useState(defaultItem || (items[0] && items[0].key) || '');
  const [text, setText] = useState('');
  const [scope, setScope] = useState('lesson');
  const [reasons, setReasons] = useState([]);
  const [msg, setMsg] = useState('');
  // 左边切了页签（还没开始写）→「要改哪一件」跟着切；已经在写了就不动老师的选择
  useEffect(() => { if (defaultItem && !text.trim() && !reasons.length) setItem(defaultItem); }, [defaultItem]);   // eslint-disable-line react-hooks/exhaustive-deps
  const cur = item || defaultItem;
  const isDesign = /:design$/.test(cur);
  const toggle = (code) => setReasons((prev) => (prev.includes(code) ? prev.filter((x) => x !== code) : [...prev, code]));
  const submit = async () => {
    if (!cur) { setMsg('先选要改哪一件'); return; }
    const said = [text.trim(), ...reasons.map((c) => (REJECT_REASONS.find(([k]) => k === c) || [c, c])[1])].filter(Boolean).join('；');
    const args = isDesign ? { item: cur, text: said, scope, reasons } : { item: cur, reason: said, scope, reasons };
    setMsg('');
    const r = await onSubmit(args);
    if (r && r.success) { setText(''); setReasons([]); setMsg('已登记重做，AI 在后台跑，完成后这里自动刷新'); }
    else setMsg(`没登记上：${(r && r.error) || '未知'}`);
  };
  return (
    <div className={`flow-steer${compact ? ' is-compact' : ''}`} data-testid="flow-steer">
      <div className="flow-steer-head">不满意？一句话改</div>
      {items.length > 1 ? (
        <select value={cur} onChange={(e) => setItem(e.target.value)} data-testid="flow-steer-item" aria-label="要改哪一件">
          {items.map((it) => <option key={it.key} value={it.key}>{it.label || itemLabel(it.key)}</option>)}
        </select>
      ) : <div className="flow-steer-target">要改：{itemLabel(cur)}</div>}
      <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} data-testid="flow-steer-text"
        placeholder={isDesign ? '例如：案例换成本地企业的真实案例，实操环节写清交什么' : '说说哪里不满意（这一版会按原要求重做这一件，你的话先记成偏好）'} />
      <div className="flow-steer-reasons" role="group" aria-label="常见原因">
        {REJECT_REASONS.map(([code, label]) => (
          <button type="button" key={code} className={`flow-chip${reasons.includes(code) ? ' is-on' : ''}`} aria-pressed={reasons.includes(code)} data-testid={`flow-reason-${code}`} onClick={() => toggle(code)}>{label}</button>
        ))}
      </div>
      <div className="flow-steer-foot">
        <span className="flow-seg" role="radiogroup" aria-label="范围">
          <label><input type="radio" name="flow-steer-scope" checked={scope === 'lesson'} onChange={() => setScope('lesson')} data-testid="flow-scope-lesson" />仅这节</label>
          <label><input type="radio" name="flow-steer-scope" checked={scope === 'course'} onChange={() => setScope('course')} data-testid="flow-scope-course" />全课</label>
        </span>
        <button type="button" className="wb-btn primary sm" disabled={busy || (!text.trim() && !reasons.length)} onClick={submit} data-testid="flow-steer-submit">按这句话重做</button>
      </div>
      <div className="flow-hint">
        {isDesign ? '教学设计会带着这句话重新生成，复核通过才自动确认。' : '除教学设计外，这一版按原要求重做该件（含本节下游）；你的话记成偏好原话。'}
        {scope === 'course' ? ' 「全课」这一版只记录，不会改其它节。' : ''}
      </div>
      {msg ? <div className="flow-msg" data-testid="flow-steer-msg">{msg}</div> : null}
    </div>
  );
}
