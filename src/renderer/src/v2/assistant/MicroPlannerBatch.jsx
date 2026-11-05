import React, { useEffect, useRef, useState } from 'react';
import { exportMicroCourse } from './micro-package';
const STAGE = 'micro_intro';
const live = x => ['queued', 'running', 'retry_wait'].includes(x?.status);
export default function MicroPlannerBatch({ notebookId, api, onSelectLesson, revision, expanded = false }) {
  const [data, setData] = useState(null), [run, setRun] = useState(null), [selected, setSelected] = useState([]);
  const [downloadRows,setDownloadRows]=useState([]);
  const [sample, setSample] = useState(''), [brief, setBrief] = useState(''), [notes, setNotes] = useState({});
  const sampleVersion=useRef(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const epoch = useRef(0), refreshSeq = useRef(0);
  const [opened, setOpened] = useState(false);
  const active = expanded && opened;
  const refresh = async () => {
    const seq = epoch.current, read = ++refreshSeq.current;
    try {
      const [c, r] = await Promise.all([api.microPlannerCourseV2({ notebookId }), api.batchRunStatusV2({ notebookId, stage: STAGE })]);
      if (seq !== epoch.current || read !== refreshSeq.current) return;
      if (!c?.success || !r?.success) throw new Error(c?.error || r?.error || '批量清单读取失败');
      setData(c.data); setRun(r.data);
    } catch (e) { if (seq === epoch.current && read === refreshSeq.current) setError(e.message); }
  };
  useEffect(() => {
    ++epoch.current; setData(null); setRun(null); setSelected([]); setDownloadRows([]); setSample(''); sampleVersion.current=null; setBrief(''); setNotes({}); setError(''); setNotice(''); setBusy(false);
  }, [notebookId]);
  useEffect(() => {
    ++epoch.current; setBusy(false);
    if (!active) return () => { ++epoch.current; };
    refresh(); let polling = false;
    const id = setInterval(async () => { if (!polling) { polling = true; await refresh(); polling = false; } }, 5000);
    return () => { ++epoch.current; clearInterval(id); };
  }, [notebookId, active]);
  useEffect(() => { if (active) refresh(); }, [revision]);
  const action = async fn => {
    const seq = epoch.current; setBusy(true); setError(''); setNotice('');
    try { await fn(seq); } catch (e) { if (seq === epoch.current) setError(e.message); }
    finally { if (seq === epoch.current) { setBusy(false); await refresh(); } }
  };
  const start = () => action(async seq => {
    const chosen = data.lessons.find(x => x.lessonNumber === Number(sample));
    if (!chosen?.confirmed || chosen.targetVersion!==sampleVersion.current) throw new Error('请重新选择一节已确认的当前样片');
    const r = await api.batchRunStartV2({ notebookId, stage: STAGE, sampleLessonNumber: chosen.lessonNumber,
      sampleVersion:sampleVersion.current,brief,items:selected.map(x=>({...x,note:notes[x.lessonNumber]||''})) });
    if (!r?.success) throw new Error(r?.error || '批量提交失败');
    if (seq !== epoch.current) return;
    setSelected([]); setNotice((r.data.reused?'已有批量任务':'已登记批量任务')+` #${r.data.runId}，关闭页面后继续运行。每节结果需分别审阅。`);
  });
  const stop = () => action(async seq => {
    const r = await api.batchRunCancelV2({ notebookId, stage: STAGE });
    if (!r?.success) throw new Error(r?.error || '停止失败');
    if (seq === epoch.current) setNotice('已请求停止：在途的一节结束后不再启动新课次。');
  });
  const exportSelected = () => action(async seq => {
    const result=await api.microPlannerCourseV2({notebookId,exportLessons:downloadRows});
    if(seq!==epoch.current) return;
    if(!result?.success) throw Error(result?.error||'无法读取所选片头包');
    const {states,skipped}=result.data;
    const explain=items=>items.map(s=>'第'+s.lessonNumber+'节：'+s.reason).join('；');
    if(!states.length) throw Error(explain(skipped)||'没有可下载的已确认方案');
    const output=await exportMicroCourse(states,skipped,{isCurrent:()=>seq===epoch.current,onProgress:setNotice});
    if(output && seq===epoch.current) setNotice('已输出 '+output.exported+' 节制作包。'+explain(output.skipped));
  });
  const pin=({lessonNumber,sourceVersion,targetVersion,sessionVersion})=>({lessonNumber,sourceVersion,targetVersion,sessionVersion});
  const picked=ln=>selected.some(x=>x.lessonNumber===ln);
  const isLive = live(run), disabled = busy || isLive, failed = run?.progress?.failed || [];
  return <details className="mp-batch" open={expanded || opened} onToggle={e => setOpened(e.currentTarget.open)}><summary>整课批量制作 · 先定一节样片，再逐节出包</summary>
    <p>选一节已确认的片头作样片，再勾选待制作课次。每节取用本节已确认的教学设计、课件和讲稿；样片仅提供时长与镜头制作方式。</p>
    {error && <p role="alert" className="mp-error">{error}</p>}{notice && <p role="status">{notice}</p>}
    <label>已确认样片 <select aria-label="已确认样片" value={sample} disabled={disabled} onChange={e => {
      setSample(e.target.value); sampleVersion.current=data?.lessons.find(x=>x.lessonNumber===Number(e.target.value))?.targetVersion??null;
    }}><option value="">请选择</option>{data?.lessons.filter(x => x.confirmed).map(x => <option key={x.lessonNumber} value={x.lessonNumber}>第{x.lessonNumber}节 · {x.durationSec}秒</option>)}</select></label>
    <label>整课共用的表达要求<textarea aria-label="整课共用的表达要求" value={brief} disabled={disabled} maxLength={2000} rows={2} onChange={e => setBrief(e.target.value)} placeholder="例如：教师口播为主，先抛本节实际问题，再说明学习后能完成什么；专业场景交 JOJO 制作。"/></label>
    <div className="mp-actions"><button disabled={disabled} onClick={() => setSelected(data?.lessons.filter(x=>x.eligible).map(pin)||[])}>选择全部待制作</button><button disabled={disabled} onClick={() => setSelected(data?.lessons.filter(x=>x.eligible&&failed.some(f=>f.lessonNumber===x.lessonNumber)).map(pin)||[])}>只选失败课次</button><button disabled={busy} onClick={refresh}>刷新批量清单</button></div>
    <div className="mp-batch-list">{data?.lessons.map(x => <article key={x.lessonNumber}>
      <label><input type="checkbox" aria-label={`制作第${x.lessonNumber}节候选`} checked={picked(x.lessonNumber)} disabled={disabled || (!x.eligible && !picked(x.lessonNumber))} onChange={e => setSelected(old => e.target.checked ? [...old,pin(x)] : old.filter(s=>s.lessonNumber!==x.lessonNumber))}/> 第{x.lessonNumber}节 · {x.topic}</label>
      <span>{x.reason}</span><button onClick={() => onSelectLesson?.(x.lessonNumber)}>查看第{x.lessonNumber}节</button>
      <small>{(x.sources||[]).map(s=>s.label+' · '+s.state).join('　')}</small>
      {!!x.shots?.length && <details><summary>{x.shots.length}个镜头 · 浏览或与 JOJO 局部修订</summary>{x.shots.map(s=><section key={s.id}>
        <b>镜头{s.id} · {s.seconds}秒</b><p>{s.narration}</p><small>{s.visual}</small>
        <button disabled={!x.sources?.every(r=>r.usable)} onClick={()=>onSelectLesson?.(x.lessonNumber,{shotId:s.id,field:'narration'})}>修改镜头{s.id}口播</button>
        <button disabled={!x.sources?.every(r=>r.usable)} onClick={()=>onSelectLesson?.(x.lessonNumber,{shotId:s.id,field:'visual'})}>修改镜头{s.id}画面</button>
      </section>)}</details>}
      {x.openingNotes?.map(note=><p key={note}>{note}</p>)}
      {picked(x.lessonNumber) && <input aria-label={`第${x.lessonNumber}节补充要求`} value={notes[x.lessonNumber] || ''} disabled={disabled} maxLength={800} placeholder="本节开场问题或特别要求（选填）" onChange={e => setNotes(old => ({ ...old, [x.lessonNumber]: e.target.value }))}/>}
      {failed.filter(f => f.lessonNumber === x.lessonNumber).map((f,i) => <p className="mp-error" key={i}>{f.error}</p>)}
      {run?.skipped?.filter(s=>s.lessonNumber===x.lessonNumber).map(s=><p key={s.lessonNumber}>本轮跳过 · {s.reason}</p>)}
    </article>)}</div>
    {run && run.status !== 'idle' && run.status !== 'unsupported' && <p role="status">任务 #{run.runId} · {isLive ? '制作中' : '本轮已结束'} · {run.progress?.text || run.error || run.status} {run.cancelRequested ? '· 停止请求已登记' : ''}</p>}
    <p>本次将逐节策划 {selected.length} 节，保留已有草稿。每节可能多次调用文字模型；费用以用量记录为准。这里不生成视频。</p>
    <div className="mp-actions"><button className="mp-primary" disabled={disabled || !sample || !brief.trim() || !selected.length} onClick={start}>生成所选 {selected.length} 节候选包</button><button disabled={busy || !isLive || run?.cancelRequested} onClick={stop}>停止后续课次</button></div>
    <fieldset><legend>下载已确认的制作包</legend>
      <button disabled={busy || !data?.lessons.some(x=>x.confirmed)} onClick={()=>setDownloadRows(data.lessons.filter(x=>x.confirmed).map(pin))}>勾选全部已确认课次</button>
      <button disabled={busy || !downloadRows.length} onClick={()=>setDownloadRows([])}>清空下载选择</button>
      {data?.lessons.filter(x=>x.confirmed || downloadRows.some(p=>p.lessonNumber===x.lessonNumber)).map(x=><label key={x.lessonNumber}>
        <input type="checkbox" aria-label={`下载第${x.lessonNumber}节`} disabled={busy} checked={downloadRows.some(p=>p.lessonNumber===x.lessonNumber)}
          onChange={e=>setDownloadRows(old=>e.target.checked?[...old,pin(x)]:old.filter(p=>p.lessonNumber!==x.lessonNumber))}/>
        第{x.lessonNumber}节 · {x.topic}{!x.confirmed && ' · 当前待复核'}
      </label>)}
      <button disabled={busy || !downloadRows.length} onClick={exportSelected}>下载所选 {downloadRows.length} 节制作包</button>
    </fieldset>
  </details>;
}
