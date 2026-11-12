import React from 'react';

export default function SlideGifTool({ api, notebookId, lessonNumber, page, updateCurrentPage, toLocalImgSrc }) {
  const [open, setOpen] = React.useState(false);
  const [sources, setSources] = React.useState(null);
  const [mode, setMode] = React.useState('steps');
  const [resourceId, setResourceId] = React.useState('');
  const [duration, setDuration] = React.useState(6);
  const [start, setStart] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [candidate, setCandidate] = React.useState(null);
  const [message, setMessage] = React.useState('');
  const identity = `${notebookId}:${lessonNumber}:${page.id}`;
  const active = React.useRef(identity); active.current = identity;
  const payload = { notebookId, lessonNumber, pageId: page.id, expectedPage: { title: page.title, keyContent: page.keyContent } };
  const accept = r => { if (!r?.success) throw Error(r?.error || '操作失败'); return r.data; };
  React.useEffect(() => { setOpen(false); setCandidate(null); setSources(null); setMessage(''); setBusy(false); }, [identity]);
  React.useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const poll = async () => {
      try { const data = accept(await api.slideGifStatus(payload)); if (alive && active.current === identity) { setCandidate(data); if (data?.state === 'rendering') setMessage(data.message); } } catch (_) { /* explicit operations display errors */ }
    };
    poll(); const timer = setInterval(poll, 2000);
    return () => { alive = false; clearInterval(timer); };
  }, [open, identity]);
  const load = async () => {
    setOpen(x => !x);
    if (!open) try { const data = accept(await api.slideGifSources(payload)); if (active.current === identity) setSources(data); } catch (e) { setMessage(e.message); }
  };
  const generate = async () => {
    setBusy(true); setMessage('已提交 GIF 制作任务，等待服务器处理');
    try { const result = accept(await api.generateSlideGif({ ...payload, mode, resourceId, duration: Number(duration), start: Number(start) })); if (active.current === identity) { setCandidate(result); setMessage(result.message); } }
    catch (e) { if (active.current === identity) setMessage(e.message); }
    finally { if (active.current === identity) setBusy(false); }
  };
  const running = busy || candidate?.state === 'rendering';
  return <section style={{ marginTop: 18, padding: 14, border: '1px solid #ddd', borderRadius: 10 }}>
    <button className="v2-btn" onClick={load}>教学动图 GIF · {open ? '收起' : '制作与预览'}</button>
    {open && <div style={{ marginTop: 12 }}>
      <p>将本页已有要点逐步呈现，或把本课程已有视频片段转为动图。无需调用模型；静态导出使用封面，PPT 放映可播放 GIF。</p>
      <label>制作方式 <select aria-label="GIF制作方式" value={mode} disabled={running} onChange={e => setMode(e.target.value)}><option value="steps">本页教学要点逐步显现</option><option value="video">本课程已有视频转 GIF</option></select></label>
      {mode === 'steps' ? <><p>仅使用已保存的要点，不自动编造专业动作。需 2–6 条简短要点。</p><ol>{sources?.steps?.map((s, i) => <li key={i}>{s}</li>)}</ol></> : <><p>视频须已保存到本课程，最大 200 MB；原文件保留。</p><select aria-label="GIF视频来源" value={resourceId} disabled={running} onChange={e => setResourceId(e.target.value)}><option value="">选择本课程视频</option>{sources?.videos?.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select><label> 起点（秒）<input aria-label="GIF起点" type="number" min="0" max="3600" value={start} disabled={running} onChange={e => setStart(e.target.value)} style={{ width: 70 }} /></label></>}
      <label> 动图时长（秒）<input aria-label="GIF时长" type="number" min="2" max="12" value={duration} disabled={running} onChange={e => setDuration(e.target.value)} style={{ width: 70 }} /></label>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}><button className="v2-btn" disabled={running || !sources || (mode === 'video' && !resourceId)} onClick={generate}>{running ? '制作中…' : '制作 GIF 候选'}</button>
        {running && <button className="v2-btn" onClick={async () => { try { const r = accept(await api.cancelSlideGif({ ...payload, candidateId: candidate?.id })); setMessage(r.cancelled ? '正在停止渲染…' : '任务尚未开始，请在任务面板取消排队单'); } catch (e) { setMessage(e.message); } }}>停止制作</button>}
      </div>
      {message && <p role="status">{message}</p>}
      {candidate?.state === 'failed' || candidate?.state === 'cancelled' ? <p role="alert">{candidate.message}</p> : null}
      {candidate?.animatedImagePath && ['ready', 'applied'].includes(candidate.state) && <div><img alt="GIF教学动画候选" src={toLocalImgSrc(candidate.animatedImagePath)} style={{ maxWidth: '100%', width: 480, objectFit: 'contain' }} /><p>请检查步骤、文字与专业表达。动画播放不等于科学性已审核。</p><button className="v2-btn" disabled={candidate.state === 'applied' || running} onClick={async () => { try { const result = accept(await api.applySlideGif({ ...payload, candidateId: candidate.id })); updateCurrentPage(result.patch); setCandidate({ ...candidate, state: 'applied' }); setMessage(result.message); } catch (e) { setMessage(e.message); } }}>{candidate.state === 'applied' ? '已采用，需要重新确认本节' : '采用此 GIF 配图'}</button></div>}
    </div>}
  </section>;
}
