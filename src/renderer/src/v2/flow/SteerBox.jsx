/**
 * SteerBox.jsx — 「不满意，一句话改」（2026-09-29 课程会话重构 B3）
 *
 * 一句话 + 范围（仅这节 / 全课）+ 并排的否决理由点选（与后端 review.handlers REJECT_REASONS 同一组 code）。
 * 提交 = v2:courseFlowAct steer{item, …}：后端登记一段「重做」（该件 + 本节下游），重做次数有上限（拍板② 3 次）。
 * B2 的能力边界照实说：教学设计可以带着这句话重做（teacherInstruction）；其它件这一版按原要求重做，
 *   这句话记成偏好原话（args.reason → flow.segments.prefsLog）；D1 起后端同时把这句话（args.note）与勾的原因写成本课程的偏好**提议**，
 *   老师在偏好面板「采纳」后，之后的生成才带上——不假装"已按你的话改"。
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
    const note = text.trim();   // D1：老师自己写的那句话单独传（原因标签另按映射表转规范句），后端据此写偏好提议
    const args = isDesign ? { item: cur, text: said, scope, reasons, note } : { item: cur, reason: said, scope, reasons, note };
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
        placeholder={isDesign ? '例如：案例换成本地企业的真实案例，实操环节写清交什么' : '说说哪里不满意（这一版会按原要求重做这一件，你的话记成偏好提议）'} />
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
        {isDesign ? '教学设计会带着这句话重新生成，复核通过才自动确认。' : '除教学设计外，这一版按原要求重做该件（含本节下游）；你的话记成偏好提议，采纳后之后的生成会带上。'}
        {scope === 'course' ? ' 「全课」不会重做其它节；采纳这条偏好后，之后生成的各节都会带上。' : ''}
      </div>
      {msg ? <div className="flow-msg" data-testid="flow-steer-msg">{msg}</div> : null}
    </div>
  );
}
