import React, { useEffect, useRef, useState } from 'react';
import { westie } from './WorkflowRole';
import { METHOD_LABELS, exportMicroPackage } from './micro-package';
import './micro-planner.css';
const api = window.electronAPI;
const token = new URLSearchParams(window.location.search).get('microPlanner');
export default function MicroPlannerPage() {
  const [context, setContext] = useState(null), [connected, setConnected] = useState(false), [state, setState] = useState(null);
  const [message, setMessage] = useState(''), [duration, setDuration] = useState(60), [busy, setBusy] = useState(false), [error, setError] = useState(''), [receipt, setReceipt] = useState(''), [accepted, setAccepted] = useState(false), [elapsed, setElapsed] = useState(0);
  const heartbeat = useRef(0), request = useRef(0), contextRef = useRef(null), edited = useRef(false);
  contextRef.current = context;
  const notify = type => window.opener?.postMessage({ type, token, notebookId: contextRef.current?.notebookId }, window.location.origin);
  const load = async ctx => {
    const seq = ++request.current;
    try {
      const r = await api.microPlannerReadV2(ctx);
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '读取失败');
      setState(r.data); edited.current = false; setAccepted(false); setError('');
    } catch (e) { if (seq === request.current) setError(e.message); }
  };
  useEffect(() => {
    document.title = 'JOJO · 微课片头策划';
    const listener = event => {
      if (event.origin !== window.location.origin || event.source !== window.opener || event.data?.token !== token || event.data?.type !== 'yuke:planner-context') return;
      heartbeat.current = Date.now(); setConnected(true);
      const c = event.data.context;
      if (!c || !c.notebookId || !c.lessonNumber) { setContext(null); setState(null); ++request.current; return; }
      setContext(old => old?.notebookId === c.notebookId && old?.lessonNumber === c.lessonNumber && old?.stage === c.stage ? old : c);
    };
    window.addEventListener('message', listener); notify('yuke:planner-ready');
    const timer = setInterval(() => {
      setConnected(Boolean(window.opener && !window.opener.closed && Date.now() - heartbeat.current < 7000));
      notify('yuke:planner-ready');
    }, 2000);
    return () => { window.removeEventListener('message', listener); clearInterval(timer); ++request.current; };
  }, []);
  useEffect(() => {
    edited.current = false; setState(null); setAccepted(false); setMessage(''); setReceipt(''); setError(''); setBusy(false);
    if (context?.notebookId && context?.lessonNumber) load(context);
  }, [context?.notebookId, context?.lessonNumber]);
  useEffect(() => {
    if (!busy) return;
    const start = Date.now(); setElapsed(0);
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);
  useEffect(() => {
    const off = api?.onInvalidate?.(event => {
      if (!busy && !edited.current && Number(event?.notebookId) === Number(contextRef.current?.notebookId)) load(contextRef.current);
    });
    return typeof off === 'function' ? off : undefined;
  }, [busy]);
  const operate = async mode => {
    const seq = ++request.current, ctx = context;
    setBusy(true); setError(''); setReceipt(''); setAccepted(false);
    try {
      const r = await api.microPlannerChatV2({ ...ctx, mode, durationSec: duration, message: message.trim() || '请依据当前讨论生成教师口播片头制作包。', sourceVersion: state.sourceVersion, sessionVersion: state.sessionVersion });
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '策划未完成');
      edited.current = false; setState(r.data); setMessage('');
    } catch (e) { if (seq === request.current) setError(e.message); }
    finally { if (seq === request.current) setBusy(false); }
  };
  const adopt = async () => {
    const seq = ++request.current; setBusy(true); setError('');
    try {
      const r = await api.microPlannerApplyV2({ ...context, proposalId: state.proposal.id, plan: state.proposal.plan, accepted });
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '保存失败');
      setReceipt(r.data.message || '本候选已保存为草稿'); edited.current = false; setBusy(false); notify('yuke:planner-applied'); await load(context);
    } catch (e) { if (seq === request.current) setError(e.message); }
    finally { if (seq === request.current) setBusy(false); }
  };
  const plan = state?.proposal?.plan, canPlan = state?.sources?.filter(x => ['ppt_outline', 'lecture_final'].includes(x.type)).every(x => x.usable);
  const editShot = (id, field, value) => { edited.current = true; setAccepted(false); setState(old => ({ ...old, proposal: { ...old.proposal, plan: { ...old.proposal.plan, shots: old.proposal.plan.shots.map(s => s.id === id ? { ...s, [field]: value } : s) } } })); };
  return <main className="mp-page">
    <header className="mp-head"><img src={westie} alt="JOJO 西高地策划助手"/><div><h1>微课片头策划</h1><p>和老师一起，把本节内容变成口播与分镜</p></div><span className={`mp-link ${connected ? 'is-live' : ''}`}>{connected ? '页面已连接' : '页面未连接'}</span></header>
    {!connected && <p role="status">请保留课程页面，从课程中的 JOJO 按钮打开本窗口。连接恢复后才能继续操作。</p>}
    {!context ? <p>请先在课程页面选择一门课和课次。</p> : <>
      <section className="mp-context"><strong>{context.courseName} · 第 {context.lessonNumber} 节</strong><p>跟随课程页面的课次。切换课程时，本窗口也会切换；对话按课次保存。</p><button disabled={busy || !connected} onClick={() => load(context)}>刷新来源与对话</button></section>
      {error && <p className="mp-error" role="alert">{error}</p>}{receipt && <p role="status" className="mp-success">{receipt}</p>}
      {state && <>
        <section aria-label="本节来源" className="mp-sources">{state.sources.map(s => <div key={s.type}><b>{s.label}</b><span>{s.state}</span><small>{s.id ? `记录 ${s.id}` : '待准备'}</small></div>)}</section>
        {!canPlan && <p>可以先讨论方向；制作包需要本节课件与讲稿均已确认。</p>}
        <section className="mp-messages" aria-label="策划对话">{state.messages.length ? state.messages.map((m, i) => <article key={i} className={m.role}><b>{m.role === 'user' ? '老师' : 'JOJO'}</b><p>{m.text}</p></article>) : <p>先聊这节课的开场：给谁看、要引出什么问题、用老师口播还是演示画面。已确认的课件和讲稿可直接作为依据。</p>}</section>
        <label htmlFor="mp-message">这次想怎么做</label><textarea id="mp-message" rows={3} value={message} maxLength={4000} onChange={e => setMessage(e.target.value)} placeholder="例如：先给两种开场方向，再用1分钟引出本节的实践任务。" disabled={busy}/>
        <div className="mp-actions"><label>片头时长 <select value={duration} disabled={busy} onChange={e => setDuration(Number(e.target.value))}>{[30,45,60,90].map(n => <option key={n} value={n}>{n}秒</option>)}</select></label>
          <button onClick={() => operate('discuss')} disabled={busy || !connected || !message.trim()}>发送讨论</button>
          <button className="mp-primary" onClick={() => operate('plan')} disabled={busy || !connected || !canPlan}>生成制作包候选</button></div>
        {busy && <p role="status">正在处理 · {elapsed}秒。策划调用会登记在课程过程表中；不会自动重试或生成付费视频。</p>}
        {plan && <section className="mp-proposal" aria-label="制作包候选"><h2>{plan.title} · {plan.durationSec}秒</h2><p>{plan.goal}</p>
          <p>候选使用 {state.proposal.model || '已配置的策划模型'}。这是制作方案，尚未生成视频。</p>
          <details><summary>与当前微课方案比较</summary><div className="mp-diff"><div><h3>当前已保存</h3><pre>{JSON.stringify(state.currentPlan?._introPackage || state.currentPlan || '尚无方案', null, 2)}</pre></div><div><h3>本次候选</h3><pre>{JSON.stringify(plan, null, 2)}</pre></div></div></details>
          {plan.shots.map(s => <article className="mp-shot" key={s.id}><h3>镜头 {s.id} · {s.seconds}秒 · {METHOD_LABELS[s.method]}</h3>
            <label>画面<textarea aria-label={`镜头${s.id}画面`} rows={2} value={s.visual} disabled={busy || Boolean(state.proposal.appliedArtifactId)} onChange={e => editShot(s.id, 'visual', e.target.value)}/></label>
            <label>口播<textarea aria-label={`镜头${s.id}口播`} rows={2} value={s.narration} disabled={busy || Boolean(state.proposal.appliedArtifactId)} onChange={e => editShot(s.id, 'narration', e.target.value)}/></label>
            {s.prompt && <label>提示词<textarea aria-label={`镜头${s.id}提示词`} rows={2} value={s.prompt} disabled={busy || Boolean(state.proposal.appliedArtifactId)} onChange={e => editShot(s.id, 'prompt', e.target.value)}/></label>}
            <small>口播约{s.narration.replace(/\s/g, '').length}字 / {s.seconds}秒，请试读校时。来源：{s.sources.map(id => state.sources.find(x => String(x.id) === String(id))?.label || id).join('、')}</small><p className="mp-review">需核对：{s.review}</p></article>)}
          <h3>教师准备</h3><ul>{plan.teacherTasks.map((t,i) => <li key={i}>{t}</li>)}</ul>
          <label className="mp-check"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} disabled={busy}/><span>我已比较方案，采用为本节草稿；内容与视频仍需审阅。</span></label>
          <div className="mp-actions"><button className="mp-primary" onClick={adopt} disabled={busy || !connected || !accepted || Boolean(state.proposal.appliedArtifactId)}>保存为本节草稿</button><button disabled={busy} onClick={() => exportMicroPackage(state.proposal, state).catch(e => setError(e.message))}>下载制作包 ZIP</button></div>
          <p>下载制作包，供 JOJO Director 后续制作：包含口播、逐个镜头的画面与时长、提示词、字幕草稿和制作信息文件。需人工交接，当前不会自动上传或生成视频；字幕需按实际录音校时，复杂专业场景仍需核验。</p>
        </section>}
      </>}
    </>}
  </main>;
}
