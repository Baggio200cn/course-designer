import React, { useEffect, useRef, useState } from 'react';
import { westie } from './WorkflowRole';
import { METHOD_LABELS, exportMicroPackage } from './micro-package';
import IntroPlanView from './IntroPlanView';
import MicroPlannerBatch from './MicroPlannerBatch';
import './micro-planner.css';

export default function MicroPlannerPage({ context, api = window.electronAPI, onSaved, onSelectLesson }) {
  const [state, setState] = useState(null), [message, setMessage] = useState('');
  const [duration, setDuration] = useState(60), [busy, setBusy] = useState(''), [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState(''), [receipt, setReceipt] = useState('');
  const [historyResult, setHistoryResult] = useState(null), [editing, setEditing] = useState(false), [showBatch, setShowBatch] = useState(false);
  const request = useRef(0), contextRef = useRef(null), edited = useRef(false), operating = useRef(false), editVersion = useRef(0), messagesRef = useRef(null);
  contextRef.current = context;
  const connected = Boolean(context?.notebookId && context?.lessonNumber);
  const load = async ctx => {
    const seq = ++request.current, editAtStart = editVersion.current;
    try {
      const r = await api.microPlannerReadV2(ctx);
      if (seq !== request.current || editAtStart !== editVersion.current) return;
      if (!r?.success) throw new Error(r?.error || '读取失败');
      setState(r.data); setDuration(r.data.proposal?.plan?.durationSec || r.data.currentPlan?._introPackage?.durationSec || 60);
      edited.current = false; setHistoryResult(null); setEditing(false); setError('');
    } catch (e) { if (seq === request.current) setError(e.message); }
  };
  useEffect(() => {
    ++request.current; operating.current = false; edited.current = false;
    setState(null); setMessage(''); setReceipt(''); setError(''); setBusy(''); setHistoryResult(null); setEditing(false); setShowBatch(false);
    if (connected) load(context);
    return () => { ++request.current; };
  }, [context?.notebookId, context?.lessonNumber]);
  useEffect(() => {
    if (!busy) return;
    const start = Date.now(); setElapsed(0);
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);
  useEffect(() => { const el = messagesRef.current; if (el) el.scrollTop = el.scrollHeight; }, [state?.messages?.length, busy]);
  useEffect(() => {
    const off = api?.onInvalidate?.(event => {
      if (!operating.current && !edited.current && Number(event?.notebookId) === Number(contextRef.current?.notebookId)) load(contextRef.current);
    });
    return typeof off === 'function' ? off : undefined;
  }, [api]);
  const savedPlan = state?.currentPlan?._introPackage;
  const candidate = Boolean(state?.proposal?.plan && !state.proposal.appliedArtifactId);
  const staleCandidate = candidate && (state.proposal.sourceVersion !== state.sourceVersion || (state.proposal.targetVersion || null) !== state.targetVersion);
  const latestPlan = candidate ? state.proposal.plan : savedPlan, plan = historyResult?.plan || latestPlan;
  const canPlan = ['ppt_outline', 'lecture_final'].every(type => state?.sources?.some(x => x.type === type && x.usable));
  const confirmed = Boolean(!candidate && state?.target?.confirmed && !state.target.stale && !state.target.dirty);
  const send = async () => {
    if (operating.current || !message.trim() || !state) return;
    const seq = ++request.current, ctx = context;
    operating.current = true; setBusy('reply'); setError(''); setReceipt(''); setHistoryResult(null); setShowBatch(false); setEditing(false);
    try {
      // One send action: ready sources produce a reply and the updated package together.
      const r = await api.microPlannerChatV2({ ...ctx, mode: canPlan ? 'plan' : 'discuss', durationSec: duration,
        message: message.trim(), sourceVersion: state.sourceVersion, sessionVersion: state.sessionVersion,
        ...(candidate && !staleCandidate ? { draftPlan: state.proposal.plan } : {}) });
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '回复未完成，请稍后再试');
      edited.current = false; setState(r.data); setMessage('');
    } catch (e) { if (seq === request.current) setError(e.message); }
    finally { if (seq === request.current) { operating.current = false; setBusy(''); } }
  };
  const save = async (finalize = false) => {
    if (operating.current || historyResult) return;
    const seq = ++request.current, ctx = context;
    operating.current = true; setBusy(finalize ? 'confirm' : 'save'); setError(''); setReceipt('');
    let persisted = false;
    try {
      let artifactId = state.target?.id;
      if (candidate) {
        // The explicit save/confirm click adopts the displayed draft. Chat never confirms.
        const r = await api.microPlannerApplyV2({ ...ctx, proposalId: state.proposal.id, plan: state.proposal.plan, accepted: true });
        if (seq !== request.current) return;
        if (!r?.success) throw new Error(r?.error || '保存失败');
        artifactId = r.data.artifactId; persisted = true; edited.current = false;
      }
      if (finalize) {
        const r = await api.confirmMicroVideoV2({ notebookId: ctx.notebookId, artifactId });
        if (seq !== request.current) return;
        if (!r?.success) throw new Error(r?.error || '草稿已保存，但确认失败，请核对后重试');
        persisted = true;
      }
      if (seq === request.current) setReceipt(finalize ? '本节片头包已确认，可以下载，也可以批量制作其他课次。' : '已保存为本节草稿，可继续聊天修改。');
    } catch (e) { if (seq === request.current) setError(e.message); }
    finally {
      if (persisted && seq === request.current) {
        try {
          const r = await api.microPlannerReadV2(ctx);
          if (seq === request.current && r?.success) { setState(r.data); setEditing(false); onSaved?.(); }
          else if (seq === request.current) setError('保存已完成，但页面刷新失败，请点击刷新核对。');
        } catch (e) { if (seq === request.current) setError('保存已完成，但页面刷新失败：' + e.message); }
      }
      if (seq === request.current) { operating.current = false; setBusy(''); }
    }
  };
  const editShot = (id, field, value) => {
    editVersion.current++; edited.current = true;
    setState(old => ({ ...old, proposal: { ...old.proposal, plan: { ...old.proposal.plan,
      shots: old.proposal.plan.shots.map(s => s.id === id ? { ...s, [field]: value } : s) } } }));
  };
  const currentStale = staleCandidate || (!candidate && (state?.target?.stale || state?.target?.dirty));
  return <section className="mp-page" data-testid="micro-planner-workspace">
    <header className="mp-head"><img src={westie} alt="JOJO 西高地策划助手"/><div><h2>和 JOJO 聊聊这节课的开场</h2><small>{context?.courseName} · 第 {context?.lessonNumber} 节</small></div>
      {state && <details className="mp-source-menu"><summary>已连接本节资料</summary><section aria-label="本节来源" className="mp-sources">{state.sources.map(s => <details key={s.type}><summary><b>{s.label}</b><span>{s.state}</span></summary><p>{s.title}</p><pre>{s.preview || '此项尚未确认，暂不作为依据。'}</pre>{s.previewTruncated && <small>本处展示前24000字。</small>}</details>)}<button disabled={Boolean(busy)} onClick={() => { if (!edited.current || window.confirm('有未保存的手动修改，刷新会放弃这些修改，是否继续？')) load(context); }}>刷新来源与对话</button></section></details>}
    </header>
    {!connected ? <p>请先选择课程和课次。</p> : !state ? <p role="status">正在读取本节对话…{error}</p> : <>
      <div className="mp-columns">
        <aside className="mp-dialogue" aria-label="JOJO 助手对话">
          <section className="mp-messages" ref={messagesRef} aria-label="策划对话" aria-live="polite">
            <article className="assistant mp-welcome"><b>JOJO</b><p>{canPlan ? '本节课件和讲稿已连接。想怎样开场？告诉我您的想法，我会边聊边更新右边的片头包，满意后再确认。' : '我们可以先聊开场。请先确认本节课件与讲稿，我才能据此写完整片头包。'}</p></article>
            {state.messages.map((m,i) => <article key={i} className={m.role}><b>{m.role === 'user' ? '您' : 'JOJO'}</b><p>{m.text}</p>{m.result && <button className="mp-result-link" onClick={() => { setHistoryResult(m.result.id === state.proposal?.id ? null : m.result); setEditing(false); setShowBatch(false); }}>查看这轮片头包</button>}</article>)}
            {busy === 'reply' && <><article className="user"><b>您</b><p>{message}</p></article><article className="assistant"><p role="status">JOJO 正在回复并整理本轮结果 · {elapsed}秒</p></article></>}
            {error && <p className="mp-error" role="alert">{error}</p>}
          </section>
          <div className="mp-compose">
            <label className="mp-sr-only" htmlFor="mp-message">这次想怎么做</label>
            <textarea id="mp-message" rows={3} value={message} maxLength={4000} disabled={Boolean(busy)} onChange={e => setMessage(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} placeholder="直接聊天，例如：开头换成一个提问，口播再自然一点。"/>
            <div className="mp-compose-actions"><label>片头 <select aria-label="片头时长" value={duration} disabled={Boolean(busy)} onChange={e => setDuration(Number(e.target.value))}>{[30,45,60,90].map(n => <option key={n} value={n}>{n}秒</option>)}</select></label><small>Enter 发送 · Shift+Enter 换行</small><button className="mp-primary" onClick={send} disabled={Boolean(busy) || !message.trim()}>发送</button></div>
          </div>
        </aside>
        <section className="mp-result" aria-label="微课片头工作区">
          <div className="mp-result-head"><h3>{showBatch ? '批量制作与下载' : historyResult ? '以前这轮的结果' : '当前片头包'}</h3>
            {showBatch || historyResult ? <button onClick={() => { setShowBatch(false); setHistoryResult(null); }}>返回最新结果</button> : candidate && <button disabled={Boolean(busy) || staleCandidate} onClick={() => setEditing(v => !v)}>{editing ? '完成手动编辑' : '手动编辑'}</button>}</div>
          <div hidden={showBatch}>
            {!plan && <div className="mp-empty"><img src={westie} alt=""/><p>从一句想法开始。<br/>每轮讨论后的口播、分镜和提示词会显示在这里。</p></div>}
            {historyResult && <p className="mp-review">正在回看历史版本；保存、确认和下载始终针对最新结果。</p>}
            {currentStale && !historyResult && <p className="mp-error">本节资料已变化，请发消息让 JOJO 按最新资料调整后再确认。</p>}
            {plan && !(editing && candidate && !historyResult) && <IntroPlanView plan={plan} stale={false} notice=""/>}
            {plan && editing && candidate && !historyResult && <section aria-label="制作包编辑"><h3>{plan.title} · {plan.durationSec}秒</h3><p>{plan.goal}</p>{plan.shots.map(s => <article className="mp-shot" key={s.id}><h4>镜头{s.id} · {s.seconds}秒 · {METHOD_LABELS[s.method]}</h4>
              <label>画面<textarea aria-label={`镜头${s.id}画面`} rows={2} value={s.visual} disabled={Boolean(busy)} onChange={e => editShot(s.id, 'visual', e.target.value)}/></label>
              <label>口播<textarea aria-label={`镜头${s.id}口播`} rows={2} value={s.narration} disabled={Boolean(busy)} onChange={e => editShot(s.id, 'narration', e.target.value)}/></label>
              {s.prompt && <label>提示词<textarea aria-label={`镜头${s.id}提示词`} rows={2} value={s.prompt} disabled={Boolean(busy)} onChange={e => editShot(s.id, 'prompt', e.target.value)}/></label>}<small>约{s.narration.replace(/\s/g,'').length}字 / {s.seconds}秒，请试读校时。</small><p>核对：{s.review}</p>
            </article>)}</section>}
            {state.currentPlan && !savedPlan && <details className="mp-legacy"><summary>查看原有微课方案</summary><pre>{JSON.stringify(state.currentPlan,null,2)}</pre></details>}
          </div>
          <div hidden={!showBatch}><MicroPlannerBatch notebookId={context.notebookId} api={api} revision={state.targetVersion} expanded={showBatch} onSelectLesson={n => { if (!edited.current || window.confirm('有未保存的手动修改，仍要切换吗？')) { setShowBatch(false); if (Number(n) === Number(context.lessonNumber)) load(context); else onSelectLesson?.(n); } }}/></div>
        </section>
      </div>
      <footer className="mp-footer" aria-label="方案保存与输出"><div className="mp-footer-state" role="status">{receipt || (edited.current ? '手动修改尚未保存' : confirmed ? '本节已确认' : latestPlan ? '对话与本轮结果已保存，等待您确认' : '每轮回复会自动保存')}<small>制作包含口播、分镜与提示词；不会自动上传或生成视频。</small></div>
        <div className="mp-actions">
          {candidate && <button disabled={Boolean(busy) || currentStale || Boolean(historyResult)} onClick={() => save(false)}>保存草稿</button>}
          <button className="mp-primary" disabled={Boolean(busy) || !latestPlan || currentStale || confirmed || Boolean(historyResult)} onClick={() => save(true)}>{confirmed ? '已确认本节片头包' : '确认本节片头包'}</button>
          <button disabled={Boolean(busy) || !latestPlan || Boolean(historyResult)} onClick={() => exportMicroPackage(candidate ? state.proposal : { plan: savedPlan, sourceVersion: savedPlan.sourceVersion },state).catch(e => setError(e.message))}>下载制作包</button>
          <button disabled={Boolean(busy)} onClick={() => { setHistoryResult(null); setShowBatch(v => !v); }}>批量制作与下载</button>
        </div>
      </footer>
    </>}
  </section>;
}
