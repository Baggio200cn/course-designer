import React, { useEffect, useRef, useState } from 'react';
import { westie } from './WorkflowRole';
import { METHOD_LABELS, exportMicroPackage } from './micro-package';
import IntroPlanView from './IntroPlanView';
import MicroPlannerBatch from './MicroPlannerBatch';
import './micro-planner.css';
export default function MicroPlannerPage({ context, api = window.electronAPI, onSaved, onSelectLesson }) {
  const [state, setState] = useState(null);
  const connected = Boolean(context?.notebookId && context?.lessonNumber);
  const [message, setMessage] = useState(''), [duration, setDuration] = useState(60), [busy, setBusy] = useState(false), [error, setError] = useState(''), [receipt, setReceipt] = useState(''), [accepted, setAccepted] = useState(false), [elapsed, setElapsed] = useState(0);
  const request = useRef(0), contextRef = useRef(null), edited = useRef(false), operating = useRef(false);
  const editVersion = useRef(0);
  contextRef.current = context;
  const load = async ctx => {
    const seq = ++request.current, editAtStart = editVersion.current;
    try {
      const r = await api.microPlannerReadV2(ctx);
      if (seq !== request.current || editAtStart !== editVersion.current) return;
      if (!r?.success) throw new Error(r?.error || '读取失败');
      setState(r.data); setDuration(r.data.proposal?.plan?.durationSec || r.data.currentPlan?._introPackage?.durationSec || 60); edited.current = false; setAccepted(false); setError('');
    } catch (e) { if (seq === request.current) setError(e.message); }
  };
  useEffect(() => {
    ++request.current; operating.current = false; edited.current = false; setState(null); setAccepted(false); setMessage(''); setReceipt(''); setError(''); setBusy(false);
    if (context?.notebookId && context?.lessonNumber) load(context);
    return () => { ++request.current; };
  }, [context?.notebookId, context?.lessonNumber]);
  useEffect(() => {
    if (!busy) return;
    const start = Date.now(); setElapsed(0);
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);
  useEffect(() => {
    const off = api?.onInvalidate?.(event => {
      if (!operating.current && !edited.current && Number(event?.notebookId) === Number(contextRef.current?.notebookId)) load(contextRef.current);
    });
    return typeof off === 'function' ? off : undefined;
  }, [busy]);
  const operate = async mode => {
    const seq = ++request.current, ctx = context;
    operating.current = true; setBusy(true); setError(''); setReceipt(''); setAccepted(false);
    try {
      const r = await api.microPlannerChatV2({ ...ctx, mode, durationSec: duration, message: message.trim() || '请依据当前讨论生成教师口播片头制作包。', sourceVersion: state.sourceVersion, sessionVersion: state.sessionVersion,
        ...(state.proposal && !state.proposal.appliedArtifactId && state.proposal.sourceVersion === state.sourceVersion && (state.proposal.targetVersion || null) === state.targetVersion ? { draftPlan: state.proposal.plan } : {}) });
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '策划未完成');
      edited.current = false; setState(r.data); setMessage('');
    } catch (e) { if (seq === request.current) setError(e.message); }
    finally { if (seq === request.current) { operating.current = false; setBusy(false); } }
  };
  const adopt = async () => {
    const seq = ++request.current; operating.current = true; setBusy(true); setError('');
    try {
      const r = await api.microPlannerApplyV2({ ...context, proposalId: state.proposal.id, plan: state.proposal.plan, accepted });
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '保存失败');
      setReceipt('制作包已保存为本节草稿，请审阅右侧已保存方案并确认。'); edited.current = false; operating.current = false; setBusy(false); onSaved?.(); await load(context);
    } catch (e) { if (seq === request.current) setError(e.message); }
    finally { if (seq === request.current) { operating.current = false; setBusy(false); } }
  };
  const confirm = async () => {
    const seq = ++request.current; operating.current = true; setBusy(true); setError('');
    try {
      const r = await api.confirmMicroVideoV2({ notebookId: context.notebookId, artifactId: state.target.id });
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '确认失败');
      setReceipt('本节微课片头方案已确认。实际视频仍需制作与审核。'); operating.current = false; setBusy(false); onSaved?.(); await load(context);
    } catch (e) { if (seq === request.current) setError(e.message); }
    finally { if (seq === request.current) { operating.current = false; setBusy(false); } }
  };
  const plan = state?.proposal?.plan, candidate = Boolean(plan && !state.proposal.appliedArtifactId);
  const staleCandidate = candidate && (state.proposal.sourceVersion !== state.sourceVersion || (state.proposal.targetVersion || null) !== state.targetVersion);
  const savedPlan = state?.currentPlan?._introPackage;
  const canPlan = ['ppt_outline', 'lecture_final'].every(type => state?.sources?.some(x => x.type === type && x.usable));
  const editShot = (id, field, value) => { editVersion.current++; edited.current = true; setAccepted(false); setState(old => ({ ...old, proposal: { ...old.proposal, plan: { ...old.proposal.plan, shots: old.proposal.plan.shots.map(s => s.id === id ? { ...s, [field]: value } : s) } } })); };
  return <section className="mp-page" data-testid="micro-planner-workspace">
    <header className="mp-head"><img src={westie} alt="JOJO 西高地策划助手"/><div><h2>JOJO · 微课片头工作台</h2><p>讨论方向 → 编辑制作包 → 保存并确认 → 下载交接</p></div></header>
    {!connected ? <p>请先在左侧选择一门课和课次。</p> : <>
      <section className="mp-context"><strong>{context.courseName} · 第 {context.lessonNumber} 节</strong><p>与左侧课次同步，对话和制作包按节保存。切换前请保存候选中的手动修改。</p><button disabled={busy} onClick={() => { if (!edited.current || window.confirm('候选中有未保存的修改，刷新会放弃这些修改，是否继续？')) load(context); }}>刷新来源与对话</button></section>
      {error && <p className="mp-error" role="alert">{error}</p>}{receipt && <p role="status" className="mp-success">{receipt}</p>}
      {state && <>
        <div className="mp-columns">
        <aside className="mp-dialogue" aria-label="JOJO 助手对话">
        <h3>与 JOJO 讨论</h3>
        <section aria-label="本节来源" className="mp-sources">{state.sources.map(s => <details key={s.type}><summary><b>{s.label}</b><span>{s.state}</span></summary><p>{s.title}</p><pre>{s.preview || '尚无已确认的内容可引用，请到对应环节准备并确认。'}</pre>{s.previewTruncated && <small>本处展示前24000字；完整内容请查看对应环节。</small>}</details>)}</section>
        {!canPlan && <p>可以先讨论方向；制作包需要本节课件与讲稿均已确认。</p>}
        <section className="mp-messages" aria-label="策划对话">{state.messages.length ? state.messages.map((m, i) => <article key={i} className={m.role}><b>{m.role === 'user' ? '老师' : 'JOJO'}</b><p>{m.text}</p></article>) : <p>先聊这节课的开场：给谁看、要引出什么问题、用老师口播还是演示画面。已确认的课件和讲稿可直接作为依据。</p>}</section>
        <label htmlFor="mp-message">这次想怎么做</label><textarea id="mp-message" rows={3} value={message} maxLength={4000} onChange={e => setMessage(e.target.value)} placeholder="例如：先给两种开场方向，再用1分钟引出本节的实践任务。" disabled={busy}/>
        <div className="mp-actions"><label>片头时长 <select value={duration} disabled={busy} onChange={e => setDuration(Number(e.target.value))}>{[30,45,60,90].map(n => <option key={n} value={n}>{n}秒</option>)}</select></label>
          <button onClick={() => operate('discuss')} disabled={busy || !connected || !message.trim()}>发送讨论</button>
          <button className="mp-primary" onClick={() => operate('plan')} disabled={busy || !connected || !canPlan}>{candidate || savedPlan ? '按对话修改方案' : '生成制作包候选'}</button></div>
        {busy && <p role="status">正在处理 · {elapsed}秒。策划调用会登记在课程过程表中；不会自动重试或生成付费视频。</p>}
        </aside>
        <div className="mp-result" aria-label="微课片头工作区">
        <h3>{candidate ? '本次候选 · 待保存' : savedPlan ? '已保存方案' : '制作结果'}</h3>
        {!candidate && !savedPlan && <p className="mp-empty">先在左侧讨论方向，再生成制作包。口播、分镜与修改结果将在这里显示。</p>}
        {candidate && <section className="mp-proposal" aria-label="制作包候选"><h2>{plan.title} · {plan.durationSec}秒</h2><p>{plan.goal}</p>
          {staleCandidate && <p className="mp-error">来源或已保存方案已变化，这份候选不能采用。请在左侧重新生成方案。</p>}
          <p>候选使用 {state.proposal.model || '已配置的策划模型'}。这是制作方案，尚未生成视频。</p>
          <details><summary>与当前微课方案比较</summary><div className="mp-diff"><div><h3>当前已保存</h3><pre>{JSON.stringify(state.currentPlan?._introPackage || state.currentPlan || '尚无方案', null, 2)}</pre></div><div><h3>本次候选</h3><pre>{JSON.stringify(plan, null, 2)}</pre></div></div></details>
          {plan.shots.map(s => <article className="mp-shot" key={s.id}><h3>镜头 {s.id} · {s.seconds}秒 · {METHOD_LABELS[s.method]}</h3>
            <label>画面<textarea aria-label={`镜头${s.id}画面`} rows={2} value={s.visual} disabled={busy || Boolean(state.proposal.appliedArtifactId)} onChange={e => editShot(s.id, 'visual', e.target.value)}/></label>
            <label>口播<textarea aria-label={`镜头${s.id}口播`} rows={2} value={s.narration} disabled={busy || Boolean(state.proposal.appliedArtifactId)} onChange={e => editShot(s.id, 'narration', e.target.value)}/></label>
            {s.prompt && <label>提示词<textarea aria-label={`镜头${s.id}提示词`} rows={2} value={s.prompt} disabled={busy || Boolean(state.proposal.appliedArtifactId)} onChange={e => editShot(s.id, 'prompt', e.target.value)}/></label>}
            <small>口播约{s.narration.replace(/\s/g, '').length}字 / {s.seconds}秒，请试读校时。来源：{s.sources.map(id => state.sources.find(x => String(x.id) === String(id))?.label || id).join('、')}</small><p className="mp-review">需核对：{s.review}</p></article>)}
          <h3>教师准备</h3><ul>{plan.teacherTasks.map((t,i) => <li key={i}>{t}</li>)}</ul>
        </section>}
        {!candidate && savedPlan && <IntroPlanView plan={savedPlan} stale={state.target?.stale || state.target?.dirty}/>}
        {state.currentPlan && !state.currentPlan._introPackage && <details className="mp-legacy"><summary>查看已保存的旧版方案（只读）</summary><p>旧内容仍保留在课程中。通过左侧助手生成新候选，比较后再采用。</p><pre>{JSON.stringify(state.currentPlan, null, 2)}</pre></details>}
        </div></div>
        <footer className="mp-footer" aria-label="方案保存与输出">
          {candidate && <label className="mp-check"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} disabled={busy}/><span>我已比较方案，采用为本节草稿；内容与视频仍需审阅。</span></label>}
          <div className="mp-actions">
            {candidate && <button onClick={adopt} disabled={busy || !accepted || staleCandidate}>保存为本节草稿</button>}
            <button className="mp-primary" onClick={confirm} disabled={busy || candidate || !savedPlan || !state.target?.id || state.target?.confirmed || state.target?.stale || state.target?.dirty}>{state.target?.confirmed && !candidate && !state.target?.stale ? '已确认本节方案' : '确认本节方案'}</button>
            <button disabled={busy || (!candidate && !savedPlan)} onClick={() => exportMicroPackage(candidate ? state.proposal : { plan: savedPlan, sourceVersion: savedPlan.sourceVersion }, state).catch(e => setError(e.message))}>输出制作包 ZIP</button>
          </div>
          <small>{candidate ? '右侧是候选，保存后才能确认。' : '确认的是制作方案，实际视频仍需制作与审核。'} 输出包需人工交接 JOJO Director，不会自动上传或生成视频。</small>
        </footer>
        <MicroPlannerBatch notebookId={context.notebookId} api={api} revision={state.targetVersion} onSelectLesson={n => { if (!edited.current || window.confirm('候选中有未保存修改，请先保存。仍要切换课次吗？')) { if (Number(n) === Number(context.lessonNumber)) load(context); else onSelectLesson?.(n); } }}/>
      </>}
    </>}
  </section>;
}
