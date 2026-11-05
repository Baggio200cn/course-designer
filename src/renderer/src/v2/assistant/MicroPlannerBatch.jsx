import React, { useEffect, useRef, useState } from 'react';
import { exportMicroCourse } from './micro-package';
const STAGE = 'micro_intro';
const live = x => ['queued', 'running', 'retry_wait'].includes(x?.status);
export default function MicroPlannerBatch({ notebookId, api, onSelectLesson, revision, expanded = false }) {
  const [data, setData] = useState(null), [run, setRun] = useState(null), [selected, setSelected] = useState([]);
  const [sample, setSample] = useState(''), [brief, setBrief] = useState(''), [notes, setNotes] = useState({});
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
      setSelected(old => old.filter(n => c.data.lessons.some(x => x.lessonNumber === n && x.eligible)));
    } catch (e) { if (seq === epoch.current && read === refreshSeq.current) setError(e.message); }
  };
  useEffect(() => {
    ++epoch.current; setData(null); setRun(null); setSelected([]); setSample(''); setBrief(''); setNotes({}); setError(''); setNotice(''); setBusy(false);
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
    if (!chosen?.confirmed) throw new Error('先在工作区确认一节样片方案，再选择它作为样片');
    const r = await api.batchRunStartV2({ notebookId, stage: STAGE, sampleLessonNumber: chosen.lessonNumber,
      sampleVersion: chosen.targetVersion, brief, items: data.lessons.filter(x => selected.includes(x.lessonNumber)).map(x => ({ ...x, note: notes[x.lessonNumber] || '' })) });
    if (!r?.success) throw new Error(r?.error || '批量提交失败');
    if (seq !== epoch.current) return;
    setSelected([]); setNotice(`已登记批量任务 #${r.data.runId}，关闭页面后继续运行。每节结果需分别审阅。`);
  });
  const stop = () => action(async seq => {
    const r = await api.batchRunCancelV2({ notebookId, stage: STAGE });
    if (!r?.success) throw new Error(r?.error || '停止失败');
    if (seq === epoch.current) setNotice('已请求停止：在途的一节结束后不再启动新课次。');
  });
  const exportAll = () => action(async seq => {
    const current = await api.microPlannerCourseV2({ notebookId });
    if (!current?.success) throw new Error(current?.error || '读取清单失败');
    const states = [];
    for (const row of current.data.lessons.filter(x => x.confirmed)) {
      const r = await api.microPlannerReadV2({ notebookId, lessonNumber: row.lessonNumber });
      if (seq !== epoch.current) return;
      if (!r?.success || !r.data.target?.confirmed || r.data.target?.stale || r.data.target?.dirty) throw new Error(`第${row.lessonNumber}节已变化，请重新核对后输出`);
      states.push(r.data);
    }
    if (!states.length) throw new Error('尚无可输出的已确认片头方案');
    if (seq === epoch.current) await exportMicroCourse(states, current.data.lessons.filter(x => !x.confirmed));
  });
  const isLive = live(run), disabled = busy || isLive, failed = run?.progress?.failed || [];
  return <details className="mp-batch" open={expanded || opened} onToggle={e => setOpened(e.currentTarget.open)}><summary>整课批量制作 · 先定一节样片，再逐节出包</summary>
    <p>先确认一节片头方案，填写整课共用的表达要求，再勾选课次。沿用样片时长；每节只引用自己的课件与讲稿，样片事实不会复制到其他节。</p>
    {error && <p role="alert" className="mp-error">{error}</p>}{notice && <p role="status">{notice}</p>}
    <label>已确认样片 <select aria-label="已确认样片" value={sample} disabled={disabled} onChange={e => setSample(e.target.value)}><option value="">请选择</option>{data?.lessons.filter(x => x.confirmed).map(x => <option key={x.lessonNumber} value={x.lessonNumber}>第{x.lessonNumber}节 · {x.durationSec}秒</option>)}</select></label>
    <label>整课共用的表达要求<textarea aria-label="整课共用的表达要求" value={brief} disabled={disabled} maxLength={2000} rows={2} onChange={e => setBrief(e.target.value)} placeholder="例如：教师口播为主，先抛本节实际问题，再说明学习后能完成什么；专业场景交 JOJO 制作。"/></label>
    <div className="mp-actions"><button disabled={disabled} onClick={() => setSelected(data?.lessons.filter(x => x.eligible).map(x => x.lessonNumber) || [])}>选择全部待制作</button><button disabled={disabled} onClick={() => setSelected(failed.map(x => x.lessonNumber).filter(n => data?.lessons.some(x => x.lessonNumber === n && x.eligible)))}>只选失败课次</button><button disabled={busy} onClick={refresh}>刷新批量清单</button></div>
    <div className="mp-batch-list">{data?.lessons.map(x => <article key={x.lessonNumber}>
      <label><input type="checkbox" aria-label={`制作第${x.lessonNumber}节候选`} checked={selected.includes(x.lessonNumber)} disabled={disabled || !x.eligible} onChange={e => setSelected(old => e.target.checked ? [...old, x.lessonNumber] : old.filter(n => n !== x.lessonNumber))}/> 第{x.lessonNumber}节 · {x.topic}</label>
      <span>{x.reason}</span><button onClick={() => onSelectLesson?.(x.lessonNumber)}>查看第{x.lessonNumber}节</button>
      {x.openingNotes?.map(note=><p key={note}>{note}</p>)}
      {selected.includes(x.lessonNumber) && <input aria-label={`第${x.lessonNumber}节补充要求`} value={notes[x.lessonNumber] || ''} disabled={disabled} maxLength={800} placeholder="本节开场问题或特别要求（选填）" onChange={e => setNotes(old => ({ ...old, [x.lessonNumber]: e.target.value }))}/>}
      {failed.filter(f => f.lessonNumber === x.lessonNumber).map((f,i) => <p className="mp-error" key={i}>{f.error}</p>)}
    </article>)}</div>
    {run && run.status !== 'idle' && run.status !== 'unsupported' && <p role="status">任务 #{run.runId} · {isLive ? '制作中' : '本轮已结束'} · {run.progress?.text || run.error || run.status} {run.cancelRequested ? '· 停止请求已登记' : ''}</p>}
    <p>本次最多 {selected.length} 次策划调用，逐节串行；失败不自动重试，已有候选和已确认方案保留。费用以实际用量记录为准。本步骤不调用视频模型。</p>
    <div className="mp-actions"><button className="mp-primary" disabled={disabled || !sample || !brief.trim() || !selected.length} onClick={start}>生成所选 {selected.length} 节候选包</button><button disabled={busy || !isLive || run?.cancelRequested} onClick={stop}>停止后续课次</button><button disabled={busy || !data?.lessons.some(x => x.confirmed)} onClick={exportAll}>输出整课已确认制作包</button></div>
  </details>;
}
