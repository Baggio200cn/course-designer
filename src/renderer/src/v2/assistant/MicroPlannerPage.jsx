import ChatText from '../TeachingText';
import { ScreenshotAttachment, ScreenshotObservation, useConversationScreenshot } from '../ConversationScreenshot';
import { reviewShot } from '../../../../shared/micro-shot-review';
import React, { useEffect, useRef, useState } from 'react';
import { westie } from './WorkflowRole';
import { METHOD_LABELS, exportMicroPackage } from './micro-package';
import IntroPlanView from './IntroPlanView';
import MicroPlannerBatch from './MicroPlannerBatch';
import MicroDraftView, { downloadDraft } from './MicroDraftView';
import MicroClipPreview from './MicroClipPreview';
import './micro-planner.css';
import ReadingSplit from '../workbench/ReadingSplit';

function Speaker({teacher}) {
  return teacher ? <b className="mp-teacher">老师您：</b> : <img className="mp-avatar" src={westie} alt="JOJO"/>;
}
export default function MicroPlannerPage({ context, api = window.electronAPI, onSaved, onSelectLesson }) {
  const screenshot = useConversationScreenshot(api);
  const [state, setState] = useState(null), [message, setMessage] = useState('');
  const [duration, setDuration] = useState(60), [busy, setBusy] = useState(''), [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState(''), [receipt, setReceipt] = useState('');
  const [run, setRun] = useState(null), [statusDelayed, setStatusDelayed] = useState(false);
  const activeRequest = useRef(null), activeJob = useRef(null), recovering = useRef(false);
  const followChat=useRef(true), resultRef=useRef(null);
  const pendingEdit=useRef(null),composer=useRef(null);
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
    ++request.current; operating.current = false; edited.current = false; screenshot.clear();
    activeRequest.current = null; activeJob.current = null; recovering.current = false; setRun(null); setStatusDelayed(false);
    const focused=pendingEdit.current;
    const useFocused=focused && focused.notebookId===context?.notebookId && focused.lessonNumber===Number(context?.lessonNumber);
    setState(null); setMessage(useFocused?focused.message:''); setReceipt(''); setError(''); setBusy(''); setHistoryResult(null); setEditing(false); setShowBatch(false);
    if (connected) load(context);
    return () => { ++request.current; };
  }, [context?.notebookId, context?.lessonNumber]);
  useEffect(()=>{
    if(state && pendingEdit.current?.lessonNumber===Number(state.lessonNumber) && pendingEdit.current?.notebookId===context?.notebookId) {
      pendingEdit.current=null;
      composer.current?.focus();
    }
  },[state,context?.notebookId]);
  const openBatchLesson=(n,scope)=>{
    if(edited.current && !window.confirm('有未保存的手动修改，仍要切换吗？')) return;
    const message=scope?'只修改第'+scope.shotId+'镜'+(scope.field==='narration'?'口播':'画面')+'：':'';
    pendingEdit.current=scope?{notebookId:context.notebookId,lessonNumber:Number(n),message}:null;
    setShowBatch(false);
    if(Number(n)===Number(context.lessonNumber)) { if(scope) setMessage(message);load(context); }
    else onSelectLesson?.(n);
  };
  useEffect(() => {
    if (!connected || !api.microPlannerStatusV2) return;
    let alive = true, polling = false, initialized = false;
    const queued = ({detail}) => {
      if (!detail?.job?.id || !detail.requestId || detail.requestId !== activeRequest.current) return;
      activeJob.current = detail.job.id; setRun(detail.job);
    };
    window.addEventListener('yuke:micro-chat-queued', queued);
    const poll = async () => {
      if (polling) return;
      polling = true;
      const req = activeRequest.current, id = activeJob.current;
      try {
        const r = await api.microPlannerStatusV2({ ...context, ...(id ? {runId:id} : {}) });
        if (!alive || req !== activeRequest.current) return;
        if (!r?.success) throw Error('status');
        initialized = true;
        setStatusDelayed(false);
        if (!r.data || (activeJob.current ? Number(r.data.id) !== Number(activeJob.current) : req && r.data.requestId !== req)) return;
        const job = r.data, live = ['running', 'queued'].includes(job.status);
        setRun(old => old?.id === job.id && old.cancelRequested && live ? {...job,cancelRequested:true} : job);
        if (live && !operating.current && !edited.current && !activeRequest.current) { recovering.current = true; activeJob.current = job.id; activeRequest.current = job.requestId || null; operating.current = true; setMessage(job.message || ''); setBusy('reply'); }
        if (!live && recovering.current) {
          recovering.current = false; operating.current = false; setBusy(''); await load(context);
          if (!alive || activeJob.current !== job.id) return;
          if (job.error || ['failed','cancelled'].includes(job.status)) setError(job.error || (job.status === 'failed' ? '本轮失败，原有草稿保留。' : '本轮已停止，原有草稿保留。')); else setMessage('');
        }
      } catch (_) { if (alive && req === activeRequest.current) setStatusDelayed(true); }
      finally { polling = false; }
    };
    poll(); const timer = setInterval(() => { if (operating.current || !initialized) poll(); }, 1800);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('yuke:micro-chat-queued', queued); };
  }, [context?.notebookId, context?.lessonNumber, api]);
  useEffect(() => {
    if (!busy) return;
    const start = Date.parse(run?.createdAt) || Date.now();
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick(); const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [busy, run?.createdAt]);
  useEffect(() => { const el = messagesRef.current; if (el && followChat.current) el.scrollTop = el.scrollHeight; }, [state?.messages?.length, busy, run?.progress?.at, statusDelayed, error]);
  useEffect(()=>{
    if (resultRef.current && (state?.receipt?.outcome==='draft_updated' || state?.receipt?.route==='directions')) resultRef.current.scrollTop=0;
  },[state?.sessionVersion,state?.draft?.id]);
  useEffect(() => {
    const off = api?.onInvalidate?.(event => {
      if (!operating.current && !edited.current && Number(event?.notebookId) === Number(contextRef.current?.notebookId)) load(contextRef.current);
    });
    return typeof off === 'function' ? off : undefined;
  }, [api]);
  const savedPlan = state?.currentPlan?._introPackage;
  const candidate = Boolean(state?.proposal?.plan && !state.proposal.appliedArtifactId);
  const staleCandidate = candidate && (state.proposal.sourceVersion !== state.sourceVersion || (state.proposal.targetVersion || null) !== state.targetVersion);
  const partial = Boolean(!candidate && state?.draft?.id && !state.draft.plan);
  const latestPlan = candidate ? state.proposal.plan : partial ? null : savedPlan, plan = historyResult ? historyResult.plan : latestPlan;
  const draft = historyResult?.draft || state?.draft;
  const canPlan = ['ppt_outline', 'lecture_final'].every(type => state?.sources?.some(x => x.type === type && x.usable));
  const confirmed = Boolean(!candidate && !partial && state?.target?.confirmed && !state.target.stale && !state.target.dirty);
  const send = async (override,approvalId,reviewNarration=false) => {
    const attach = typeof override !== 'string' && screenshot.image;
    const outgoing = (typeof override === 'string' ? override : message.trim()) ||
      (attach ? '先说明截图中可见的信息，结合本节课程提出片头画面或口播建议。' : '');
    if (operating.current || !outgoing || !state) return;
    if (typeof override==='string') setMessage(outgoing);
    followChat.current=true;
    const seq = ++request.current, ctx = context;
    activeRequest.current = globalThis.crypto?.randomUUID?.() || `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`; activeJob.current = null; setRun(null); setStatusDelayed(false);
    operating.current = true; setBusy('reply'); setError(''); setReceipt(''); setHistoryResult(null); setShowBatch(false); setEditing(false);
    try {
      // A message may be conversation, source lookup, partial writing, or a full package.
      const screenshotText = attach ? await screenshot.read(ctx.notebookId) : undefined;
      if (seq !== request.current) return;
      const r = await api.microPlannerChatV2({ ...ctx, mode: 'agent', dialogueVersion:2, approvalId, reviewNarration, requestId: activeRequest.current, durationSec: duration,
        message: outgoing, screenshotText, sourceVersion: state.sourceVersion, sessionVersion: state.sessionVersion,
        ...(candidate && !staleCandidate ? { draftPlan: state.proposal.plan, manualFields:state.proposal.manualFields } : {}) });
      if (seq !== request.current) return;
      if (!r?.success) throw new Error(r?.error || '回复未完成，请稍后再试');
      const keepLocal = edited.current && r.data.receipt?.outcome !== 'draft_updated' && candidate && r.data.proposal?.id === state.proposal.id;
      if (!keepLocal) edited.current = false;
      setState(keepLocal ? { ...r.data, proposal: state.proposal } : r.data); setMessage(''); if (attach) screenshot.clear();
      if (r.data.receipt?.outcome === 'draft_updated') {
        const previous = new Map((state.proposal?.plan?.shots || savedPlan?.shots || []).map(shot => [shot.id, shot.narration]));
        const changed = (r.data.proposal?.plan?.shots || []).filter(shot => previous.has(shot.id) && previous.get(shot.id) !== shot.narration);
        setReceipt(changed.length ? '口播已保存：镜头 ' + changed.map(shot => shot.id).join('、') + '。可在右侧「口播」查看。' : '本轮改动已保存，可在右侧查看。');
      }
      else if (r.data.receipt?.understanding) setReceipt('请核对右侧的本轮理解，或继续补充要求。');
      else if (r.data.receipt?.route==='directions') setReceipt('开场备选已保存到右侧，当前制作包保持原样。');
      else if (r.data.receipt) setReceipt(keepLocal ? '对话已保存。您手动编辑的内容仍待保存。' : '本轮对话已保存，片头稿未改动。');
    } catch (e) {
      if (seq === request.current) {
        setError(e.message);
        setReceipt('本轮未取得已保存的新稿，请核对右侧当前版本。');
      }
    } finally { if (seq === request.current) { operating.current = false; setBusy(''); } }
  };
  const stop = async () => {
    if (!run?.id || !api.microPlannerCancelV2) return;
    const id = run.id, seq = request.current;
    try {
      const r = await api.microPlannerCancelV2({ ...context, runId: id });
      if (seq !== request.current) return;
      if (!r?.success) throw Error(r?.error || '停止请求未送达，请重试');
      setRun(old => old?.id === id ? { ...old, cancelRequested: true } : old);
    } catch (e) { if (seq === request.current) setError(e.message); }
  };
  const save = async (finalize = false, reviewSources = false) => {
    if (operating.current || historyResult) return;
    const seq = ++request.current, ctx = context;
    operating.current = true; setBusy(finalize ? 'confirm' : 'save'); setError(''); setReceipt('');
    let persisted = false;
    try {
      let artifactId = state.target?.id;
      if (candidate) {
        // The explicit save/confirm click adopts the displayed draft. Chat never confirms.
        const r = await api.microPlannerApplyV2({ ...ctx, proposalId: state.proposal.id, plan: state.proposal.plan, accepted: true,
          sessionVersion:state.sessionVersion, manualFields:state.proposal.manualFields });
        if (seq !== request.current) return;
        if (!r?.success) throw new Error(r?.error || '保存失败');
        artifactId = r.data.artifactId; persisted = true; edited.current = false;
      }
      if (finalize) {
        const r = await api.confirmMicroVideoV2({ notebookId: ctx.notebookId, artifactId, lessonNumber: ctx.lessonNumber,
          ...(reviewSources ? { reviewedSources: { targetVersion: state.targetVersion, sourceVersion: state.sourceVersion } } : {}) });
        if (seq !== request.current) return;
        if (!r?.success) throw new Error(r?.error || '草稿已保存，但确认失败，请核对后重试');
        persisted = true;
        if (r.data?.warning) { setReceipt(r.data.warning); return; }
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
  const downloadConfirmed = async () => {
    if (!confirmed || !savedPlan || historyResult || operating.current) return;
    const seq=request.current; operating.current=true; setBusy('export'); setError(''); setReceipt('正在整理逐镜首尾参考图…');
    try {
      await exportMicroPackage({plan:savedPlan,sourceVersion:savedPlan.sourceVersion},state);
      if(seq===request.current) setReceipt('制作包已交给浏览器下载，包含逐镜首尾参考图和拍摄设计稿。');
    } catch(e) { if(seq===request.current){setReceipt('');setError(e.message);} }
    finally { if(seq===request.current){operating.current=false;setBusy('');} }
  };
  const editShot = (id, field, value) => {
    editVersion.current++; edited.current = true;
    setState(old => ({ ...old, proposal: { ...old.proposal,
      manualFields:[...new Set([...(old.proposal.manualFields||[]),id+'/'+field])],plan: { ...old.proposal.plan,
      shots: old.proposal.plan.shots.map(s => s.id === id ? { ...s, [field]: value } : s) } } }));
  };
  const currentStale = staleCandidate || (partial && state.draft.sourceVersion !== state.sourceVersion) || (!candidate && !partial && (state?.target?.stale || state?.target?.dirty));
  const legacyText=!plan && !draft?.id && state?.messages?.filter(m=>m.role==='assistant' && !m.result && m.text?.length>500 && /(?:教学包|制作包|交付包)/.test(m.text) && /分镜/.test(m.text)).at(-1)?.text;
  return <section className="mp-page" data-testid="micro-planner-workspace">
    <header className="mp-head"><img src={westie} alt="JOJO 西高地策划助手"/><div><h2>和 JOJO 聊聊这节课的开场</h2><small>{context?.courseName} · 第 {context?.lessonNumber} 节</small></div>
      {state && <details className="mp-source-menu"><summary>已连接本节资料</summary><section aria-label="本节来源" className="mp-sources">{state.sources.map(s => <details key={s.type}><summary><b>{s.label}</b><span>{s.state}</span></summary><p>{s.title}</p><pre>{s.preview || '此项尚未确认，暂不作为依据。'}</pre>{s.previewTruncated && <small>本处展示前24000字。</small>}</details>)}<button disabled={Boolean(busy)} onClick={() => { if (!edited.current || window.confirm('有未保存的手动修改，刷新会放弃这些修改，是否继续？')) load(context); }}>刷新来源与对话</button></section></details>}
    </header>
    {!connected ? <p>请先选择课程和课次。</p> : !state ? <p role="status">正在读取本节对话…{error}</p> : <>
      <ReadingSplit className="mp-columns" kind="dialogue">
        <aside className="mp-dialogue" aria-label="JOJO 助手对话">
          <section className="mp-messages" ref={messagesRef} onScroll={e=>{const el=e.currentTarget;followChat.current=el.scrollHeight-el.scrollTop-el.clientHeight<45;}} aria-label="策划对话" aria-live="polite">
            <article className="assistant mp-welcome"><Speaker/><p>{canPlan ? '您可以直接提问。需要改稿时，我会先说明准备改哪里；您同意后，右边会显示新稿供您核对。' : '我们可以先聊开场。请先确认本节课件与讲稿，我才能据此写完整片头包。'}</p></article>
            {state.messages.map((m,i) => <article key={i} className={m.role}><Speaker teacher={m.role==='user'}/><>{m.role === 'assistant' && m.text.length > 480 ? <details><summary>{m.text.split('\n')[0].slice(0,100)} · 展开完整回复</summary><ChatText text={m.text}/></details> : <ChatText text={m.text}/>}</>{m.role === 'assistant' && !m.result && m.actions && /(?:已更新|已经.{0,24}更新了|已修改|已经.{0,24}修改了).{0,24}(?:口播|片头包)/.test(m.text) && <p>本轮记录中没有新稿，右栏保留此前版本。</p>}{m.actions?.length > 0 && <details><summary>本轮实际操作</summary><ul>{m.actions.map((a,j) => <li key={j}>{a}</li>)}</ul></details>}{m.result && <button className="mp-result-link" onClick={() => { setHistoryResult([state.proposal?.id, state.draft?.id].includes(m.result.id) ? null : m.result); setEditing(false); setShowBatch(false); }}>{m.result.plan ? '查看这轮片头包' : '查看这轮草稿'}</button>}</article>)}
            {busy === 'reply' && <><article className="user"><Speaker teacher/><p>{message}</p></article><article className="assistant mp-working" aria-label="JOJO 本轮工作状态"><Speaker/>
              <p role="status">{statusDelayed ? '状态暂时未更新，正在重新连接' : run?.cancelRequested ? '正在停止本轮调用' : run?.status === 'queued' ? '已排队，等待助手开始' : run?.status === 'done' ? '正在读取本轮结果' : ['failed','cancelled'].includes(run?.status) ? '正在读取本轮结束信息' : run?.progress?.text || (run?.id ? '正在准备本节资料' : '已发送，正在连接助手')}</p>
              {run?.progress?.events?.some(e=>['action','warning'].includes(e.phase)) && <ul aria-label="本轮最近操作">{run.progress.events.filter(e=>['action','warning'].includes(e.phase)).slice(-3).map((e,i)=><li key={i}>{e.text}</li>)}</ul>}
              <small aria-live="off">已用 {elapsed} 秒</small> <button onClick={stop} disabled={!run?.id || run.cancelRequested}>停止本轮</button></article></>}
            {error && <p className="mp-error" role="alert">{/证据必须逐字出现|引用编号无效/.test(error)
              ? '这次引用的文字未能与本节原文对应，片头包未更新。请重新发送本轮要求。'
              : error}</p>}
          </section>
          <div className="mp-compose">

            <label className="mp-sr-only" htmlFor="mp-message">这次想怎么做</label>
            <textarea ref={composer} id="mp-message" rows={2} value={busy==='reply'?'':message} maxLength={4000} disabled={Boolean(busy)} {...screenshot.dropProps} onPaste={screenshot.paste} onChange={e => setMessage(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} placeholder="直接聊天，例如：开头换成一个提问，口播再自然一点。"/>
            <ScreenshotAttachment screenshot={screenshot} disabled={Boolean(busy)} />
            <div className="mp-compose-actions"><label>片头 <select aria-label="片头时长" value={duration} disabled={Boolean(busy)} onChange={e => setDuration(Number(e.target.value))}>{[30,45,60,90].map(n => <option key={n} value={n}>{n}秒</option>)}</select></label><small>Enter 发送 · Shift+Enter 换行</small><button className="mp-primary" onClick={send} disabled={Boolean(busy) || (!message.trim() && !screenshot.image)}>发送</button></div>
          </div>
        </aside>
        <section className="mp-result" ref={resultRef} aria-label="微课片头工作区">
          {!showBatch && !historyResult && state.receipt?.understanding && <section className="mp-review" aria-label="本轮理解">
            <h4>本轮要求 · 助手理解</h4><p>{state.receipt.understanding.summary}</p>
            <button type="button" className="mp-primary" disabled={Boolean(busy) || !!edited.current || !!message.trim()} onClick={()=>send('理解正确，按此更新草稿',state.receipt.understanding.id)}>理解正确，更新草稿</button>
          </section>}
          <ScreenshotObservation text={state?.messages?.findLast(row => row.screenshotText)?.screenshotText} />
          <div className="mp-result-head"><h3>{showBatch ? '批量制作与下载' : historyResult ? '以前这轮的结果' : '当前片头包'}</h3>
            {showBatch || historyResult ? <button onClick={() => { setShowBatch(false); setHistoryResult(null); }}>返回最新结果</button> : candidate && <button disabled={Boolean(busy) || staleCandidate} onClick={() => setEditing(v => !v)}>{editing ? '完成手动编辑' : '手动编辑'}</button>}</div>
          <div hidden={showBatch}>
            {!plan && !draft?.id && !legacyText && !state.directions && <div className="mp-empty"><img src={westie} alt=""/><p>从一句想法开始。<br/>备选方向、口播与分镜将出现在这里。</p></div>}
            {state.canApplyReviewedNarration && !historyResult && <button className="mp-primary" disabled={!!busy || !!edited.current} onClick={()=>send('采用聊天中的口播，写入右侧草稿',undefined,true)}>采用这版口播并更新草稿</button>}
            {legacyText && !historyResult && <section><h4>之前聊过的片头稿</h4><details><summary>浏览聊天中的原稿</summary><p style={{whiteSpace:'pre-wrap'}}>{legacyText}</p></details><button disabled={!!busy} onClick={()=>send('请根据上面最近的交付包和本节已确认资料，整理成完整制作包，供我逐项浏览。')}>把这份稿整理到工作区</button></section>}
            {state.directions && !historyResult && <details className="mp-choices" key={JSON.stringify(state.directions.options)} open={['directions','direction_edit'].includes(state.receipt?.route) || (!plan && !draft?.id)}><summary>本轮开场备选 · {state.directions.options.length}种{state.directions.page ? ' · 取材于课件第'+state.directions.page+'页' : ''}</summary>{state.directions.revision && <div className="mp-revision" aria-label="本轮首句修改"><strong>已采用第 {state.directions.revision.number} 版 · 第一镜口播</strong><p>原句：{state.directions.revision.before}</p><p>改为：{state.directions.revision.after}</p></div>}<div>{state.directions.options.map(o=><article key={o.number}><b>{o.number} · {o.title}</b><p>{o.opening}</p><small>{o.why}</small><br/><button disabled={!!busy || !!edited.current} onClick={()=>send('采用第'+o.number+'种，只改第一镜口播。')}>用这个方向写第一镜</button></article>)}</div></details>}
            {!plan && draft?.id && <MicroDraftView draft={draft}/>}
            {partial && !currentStale && !historyResult && draft?.pendingShot && <button disabled={!!busy} onClick={()=>send('采用右侧第'+draft.pendingShot.shotId+'镜'+({narration:'口播',visual:'画面',prompt:'提示词'})[draft.pendingShot.field])}>采用这段内容</button>}
            {!historyResult && Object.keys(state.preferences || {}).length > 0 && <details className="mp-review"><summary>已记住的老师要求</summary>{Object.entries(state.preferences).map(([key,value]) => <p key={key}>{key}：{value}</p>)}</details>}
            {draft?.changes?.length > 0 && <p className="mp-review">此版修改：{draft.changes.join('、')}</p>}
            {draft?.diff?.length > 0 && <details className="mp-review"><summary>查看文字改动</summary>{draft.diff.map((d,i) => <article key={i}><b>{d.label}</b>{d.before && <p>原文：{d.before}</p>}<p>改为：{d.after}</p></article>)}</details>}
            {historyResult && <p className="mp-review">正在回看历史版本；保存、确认和下载始终针对最新结果。</p>}
            {currentStale && !historyResult && <p className="mp-error">本节资料已变化，请发消息让 JOJO 按最新资料调整后再确认。</p>}
            {currentStale && !candidate && !partial && !historyResult && savedPlan && state?.sources?.every(source => source.usable) &&
              <button disabled={Boolean(busy)} onClick={() => save(true, true)}>已核对新版资料，沿用并确认片头包</button>}
            {plan && !historyResult && !currentStale && <MicroClipPreview key={[state.notebookId,state.lessonNumber,state.sessionVersion,state.clip?.key].join('/')} state={state} plan={plan} api={api} disabled={!!busy||edited.current} focus={state.receipt?.route==='preview'}/>}
            {plan && !(editing && candidate && !historyResult) && <IntroPlanView key={historyResult?.id || draft?.id || 'plan'} initialTab={state.receipt?.fields?.includes('visual')?'分镜':state.receipt?.fields?.includes('narration')?'口播':state.receipt?.fields?.includes('prompt')?'提示词':'分镜'} plan={plan} stale={false} notice=""/>}
            {plan && <details className="mp-review"><summary>逐镜试读、字幕与拍摄核对</summary><p>按每秒约3–4个朗读单位粗估，不含停顿；术语、数字请按实际口播试读。</p>{plan.shots.map(reviewShot).map(s=><article key={s.id}><b>镜头{s.id} · {s.method} · 预留{s.seconds}秒</b><p>试读估计 {s.min}–{s.max} 秒{s.tight?' · 可能偏紧，建议精简后试读':''}</p><p>字幕草稿：<span>{s.subtitle}</span></p><p>拍摄前核对：{s.review}</p></article>)}</details>}
            {draft?.evidence?.length > 0 && <details className="mp-review"><summary>所用来源原文（仍需专业核对）</summary>{draft.evidence.map((e,i) => <p key={i}>{e.label}：{e.quote}</p>)}</details>}
            {plan && editing && candidate && !historyResult && <section aria-label="制作包编辑"><h3>{plan.title} · {plan.durationSec}秒</h3><p>{plan.goal}</p>{plan.shots.map(s => <article className="mp-shot" key={s.id}><h4>镜头{s.id} · {s.seconds}秒 · {METHOD_LABELS[s.method]}</h4>
              <label>画面<textarea aria-label={`镜头${s.id}画面`} rows={2} value={s.visual} disabled={Boolean(busy)} onChange={e => editShot(s.id, 'visual', e.target.value)}/></label>
              <label>口播<textarea aria-label={`镜头${s.id}口播`} rows={2} value={s.narration} disabled={Boolean(busy)} onChange={e => editShot(s.id, 'narration', e.target.value)}/></label>
              {s.prompt && <label>提示词<textarea aria-label={`镜头${s.id}提示词`} rows={2} value={s.prompt} disabled={Boolean(busy)} onChange={e => editShot(s.id, 'prompt', e.target.value)}/></label>}<small>约{s.narration.replace(/\s/g,'').length}字 / {s.seconds}秒，请试读校时。</small><p>核对：{s.review}</p>
            </article>)}</section>}
            {state.currentPlan && !savedPlan && <details className="mp-legacy"><summary>查看原有微课方案</summary><pre>{JSON.stringify(state.currentPlan,null,2)}</pre></details>}
          </div>
          <div hidden={!showBatch}><MicroPlannerBatch notebookId={context.notebookId} api={api} revision={state.targetVersion} expanded={showBatch} onSelectLesson={openBatchLesson}/></div>
        </section>
      </ReadingSplit>
      <footer className="mp-footer" aria-label="方案保存与输出"><div className="mp-footer-state" role="status">{receipt || (edited.current ? '手动修改尚未保存' : confirmed ? '本节已确认' : latestPlan ? '右侧为当前片头包，等待您确认' : '每轮回复会自动保存')}<small>制作包含口播、逐镜首尾参考图与提示词；不会自动上传或生成视频。</small></div>
        <div className="mp-actions">
          {candidate && <button disabled={Boolean(busy) || currentStale || Boolean(historyResult)} onClick={() => save(false)}>保存草稿</button>}
          {partial && <button disabled={Boolean(busy) || Boolean(historyResult)} onClick={() => downloadDraft(state.draft)}>下载当前草稿</button>}
          <button className="mp-primary" disabled={Boolean(busy) || !latestPlan || currentStale || confirmed || Boolean(historyResult)} onClick={() => save(true)}>{confirmed ? '已确认本节片头包' : '确认本节片头包'}</button>
          <button title={confirmed ? '下载口播、分镜首尾图、逐镜提示词和 JOJO 交接说明' : '确认本节片头包后可下载'} disabled={Boolean(busy) || !confirmed || !savedPlan || Boolean(historyResult)} onClick={downloadConfirmed}>{busy==='export'?'正在打包…':'下载制作包'}</button>
          <button disabled={Boolean(busy)} onClick={() => { setHistoryResult(null); setShowBatch(v => !v); }}>批量制作与下载</button>
        </div>
      </footer>
    </>}
  </section>;
}
