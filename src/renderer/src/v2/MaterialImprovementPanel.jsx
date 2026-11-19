import React, { useEffect, useRef, useState } from 'react';

export default function MaterialImprovementPanel({ notebookId, api, materials, fingerprint, disabled, onOpenMaterial }) {
  const [goal, setGoal] = useState('面向没有技术背景的移动运营商客户经理和企业FDE，把讲稿改成能直接通读的白话讲演稿。首次术语用具体例子和类比解释；说明案例输入、学生操作和结果如何帮助理解知识点。保留原有事实、公式、数字和出处，不凭空补造项目内容。先给我一节样稿，再继续其余各节。');
  const [selected, setSelected] = useState(null);
  const [audience, setAudience] = useState('没有编程或智能体开发经验的移动运营商客户经理、企业FDE初学者');
  const [view, setView] = useState({ plan: null, candidates: [], jobs: [] });
  const [lesson, setLesson] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const epoch = useRef(0);
  const currentView = useRef(view); currentView.current = view;
  const polling = useRef(false);
  const targets = materials.filter(item => (item.materialUnderstanding?.outputKind === 'lecture' || /讲稿|讲课稿|讲演稿|课堂讲述/.test(item.fileName || '')
    || /讲稿正文/.test(String(item.text || '').slice(0, 1600))) && !/\.pptx?$/i.test(item.fileName || ''));
  const ids = selected || targets.map(item => item.id);
  const read = async (ticket, summaryOnly = false) => {
    const response = await api.getMaterialImprovementV2({ notebookId, ...(summaryOnly ? { summaryOnly: true } : {}) });
    if (ticket !== epoch.current) return;
    if (!response?.success) throw Error(response?.error || '无法载入改稿记录，请重试。');
    if (summaryOnly) {
      const signature = data => JSON.stringify((data.candidates || []).map(item => [item.candidateId, item.candidateVersion, item.adopted]));
      if (signature(response.data) !== signature(currentView.current)) return read(ticket);
      setView(previous => ({ ...previous, jobs: response.data.jobs, stale: response.data.stale }));
    } else setView(response.data);
    setLesson(current => current || response.data.plan?.steps[0]?.lessonNumber || null);
  };
  useEffect(() => {
    const ticket = ++epoch.current;
    setView({ plan: null, candidates: [], jobs: [] }); setLesson(null); setSelected(null); setError(''); setMessage(''); setBusy('');
    read(ticket).catch(failure => { if (ticket === epoch.current) setError(failure.message); });
    return () => { ++epoch.current; };
  }, [notebookId]);
  useEffect(() => {
    if (!view.plan || !view.jobs?.some(job => ['queued', 'running'].includes(job.status))) return undefined;
    const ticket = epoch.current;
    const timer = setInterval(async () => {
      if (polling.current) return;
      polling.current = true;
      try { await read(ticket, true); }
      catch (failure) { if (ticket === epoch.current) setError(failure.message); }
      finally { polling.current = false; }
    }, 4000);
    return () => clearInterval(timer);
  }, [notebookId, view.plan?.planId, JSON.stringify(view.jobs)]);
  const perform = async (name, action) => {
    const ticket = epoch.current;
    setBusy(name); setError(''); setMessage('');
    try { await action(ticket); }
    catch (failure) { if (ticket === epoch.current) setError(failure.message); }
    finally { if (ticket === epoch.current) { setBusy(''); await read(ticket).catch(failure => { if (ticket === epoch.current) setError(failure.message); }); } }
  };
  const plan = () => perform('plan', async ticket => {
    const response = await api.planMaterialImprovementV2({ notebookId, goal, audience, targetMaterialIds: ids, expectedFingerprint: fingerprint });
    if (ticket !== epoch.current) return;
    if (!response?.success) throw Error(response?.error || '本次改稿尚未安排。');
    setLesson(response.data.steps[0].lessonNumber); setFeedback('');
    setMessage('改稿范围已保存。先看一节样稿，满意后再让助手继续其余课次。');
  });
  const run = numbers => perform('run', async ticket => {
    const response = await Promise.allSettled(numbers.map(lessonNumber => api.runMaterialImprovementLessonV2({
      notebookId, planId: view.plan.planId, lessonNumber,
      retry: view.candidates.some(item => item.lessonNumber === lessonNumber),
      ...(numbers.length === 1 && feedback.trim() ? { feedback } : {}),
    })));
    if (ticket !== epoch.current) return;
    const failed = response.filter(item => item.status === 'rejected' || !item.value?.success);
    setFeedback('');
    setMessage(failed.length ? `${failed.length} 节尚未完成，成功的改进稿已保存；打开未完成的课次即可单独重试。` : '改进稿已保存。请通读正文，再决定是否采用。');
  });
  const candidate = view.candidates.find(item => item.lessonNumber === lesson);
  const active = Boolean(busy) || view.jobs?.some(job => ['queued', 'running'].includes(job.status));
  const remaining = view.plan?.steps.filter(step => !view.candidates.some(item => item.lessonNumber === step.lessonNumber)).map(step => step.lessonNumber) || [];
  const adopt = () => perform('adopt', async ticket => {
    const response = await api.adoptMaterialImprovementV2({ notebookId, planId: view.plan.planId, candidateId: candidate.candidateId, candidateVersion: candidate.candidateVersion });
    if (ticket !== epoch.current) return;
    if (!response?.success) throw Error(response?.error || '本次尚未采用。');
    setMessage('已保存为新的教学参考改进稿；旧文件和课程中已确认的课件、讲稿完整保留。');
  });
  const download = () => {
    const blob = new Blob([candidate.body], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = `第${lesson}节-讲稿改进稿.md`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <section className="v2-panel" aria-label="教学改进助手">
    <h3>🧺 和备课助手一起把课讲明白</h3>
    <p>说明学生是谁、哪里难懂、希望怎么改。助手先做样稿，你看过再继续。改稿记录会保存，刷新后可以接着做。</p>
    <label htmlFor="material-improvement-audience">这份讲稿面向谁</label>
    <input id="material-improvement-audience" value={audience} maxLength={300} disabled={active} onChange={event => setAudience(event.target.value)} style={{ width: '100%', marginBottom: 12 }} />
    <label htmlFor="material-improvement-goal">这次想改善什么</label>
    <textarea id="material-improvement-goal" value={goal} maxLength={4000} disabled={active} onChange={event => setGoal(event.target.value)} style={{ width: '100%', minHeight: 110 }} />
    <details><summary>本次要改的讲稿（{ids.length} 份）</summary>
      {targets.map(item => <label key={item.id} style={{ display: 'block', margin: 10 }}><input type="checkbox" checked={ids.includes(item.id)} disabled={active} onChange={event => setSelected(event.target.checked ? [...ids, item.id] : ids.filter(id => id !== item.id))} /> {item.fileName}</label>)}
      {!targets.length && <p>先放入带“讲稿”名称的Word或文字文件。课件会作为参考保留。</p>}
    </details>
    <button className="v2-btn v2-btn-primary" disabled={disabled || active || !ids.length || !goal.trim()} onClick={plan}>{busy === 'plan' ? '正在保存改稿安排…' : view.plan ? '按新目标重新安排' : '请助手安排改稿'}</button>
    {error && <p role="alert" style={{ color: '#9A3412' }}>{error}</p>}
    {message && <p role="status">{message}</p>}
    {view.plan && <>
      <p>本轮目标：{view.plan.goal}</p>
      {view.stale && <p role="alert">资料或用途已更新。这轮旧稿仍可回看，请按新目标重新安排后再生成或采用。</p>}
      <nav aria-label="讲稿改进课次" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {view.plan.steps.map(step => {
          const item = view.candidates.find(value => value.lessonNumber === step.lessonNumber);
          const job = view.jobs?.find(value => value.lessonNumber === step.lessonNumber);
          const status = job && ['queued', 'running'].includes(job.status) ? '助手处理中' : item?.adopted ? '已采用' : item?.decisions.length ? '等你决定' : item ? '有改进稿' : job?.status === 'failed' ? '未完成' : '待起草';
          return <button className={`v2-btn ${lesson === step.lessonNumber ? 'v2-btn-primary' : ''}`} key={step.lessonNumber} onClick={() => { setLesson(step.lessonNumber); setFeedback(''); }}>第{step.lessonNumber}节 · {status}</button>;
        })}
      </nav>
      {!view.stale && !candidate && <button className="v2-btn v2-btn-primary" disabled={disabled || active} onClick={() => run([lesson])}>{busy === 'run' ? '助手正在起草…' : `先做第${lesson}节样稿 / 重试本节`}</button>}
      {candidate && <article aria-label={`第${lesson}节讲稿改进结果`}>
        <details><summary>助手处理了哪些教学问题</summary><ul>{candidate.diagnosis.map((item, index) => <li key={index}>{item}</li>)}</ul></details>
        <details><summary>对照原稿</summary><div style={{ whiteSpace: 'pre-wrap', maxHeight: 360, overflowY: 'auto' }}>{candidate.before}</div></details>
        <h4>第{lesson}节 · 改进后的讲稿</h4>
        <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.9, maxHeight: 520, overflowY: 'auto', padding: 16, background: '#FFFEFA' }}>{candidate.body}</div>
        <details><summary>回查本轮依据</summary>{candidate.citations.map((item, index) => <div key={index} style={{ padding: '8px 0' }}><p>{item.fileName} · {item.locator} · {item.role === 'primary' ? '原始依据' : '待改原稿或课件参考'}<br />{item.excerpt}</p>{onOpenMaterial && <button className="v2-btn" onClick={() => onOpenMaterial(item)}>打开原文核对</button>}</div>)}</details>
        {candidate.decisions.length > 0 && <div><h4>只需你决定这些事</h4><ul>{candidate.decisions.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
        {!candidate.adopted && <><label htmlFor="material-improvement-feedback">补充意见，或回答上面的问题</label><textarea id="material-improvement-feedback" value={feedback} maxLength={4000} onChange={event => setFeedback(event.target.value)} style={{ width: '100%', minHeight: 85 }} /><button className="v2-btn" disabled={disabled || active || view.stale || !feedback.trim()} onClick={() => run([lesson])}>按我的补充更新本节</button></>}
        <div style={{ position: 'sticky', bottom: 0, zIndex: 2, padding: 14, background: '#FFFEFA', borderTop: '1px solid #DED8CA', display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button className="v2-btn v2-btn-primary" disabled={disabled || active || view.stale || candidate.adopted || candidate.decisions.length > 0} style={{ background: '#24221F', color: '#fff' }} onClick={adopt}>{candidate.adopted ? '这份改进稿已采用' : '核对完成，采用这份改进稿'}</button>
          <button className="v2-btn" onClick={download}>下载讲稿文字</button>
          {remaining.length > 0 && <button className="v2-btn" disabled={disabled || active || view.stale} onClick={() => run(remaining)}>按本轮安排改其余{remaining.length}节</button>}
        </div>
        <p className="v2-hint">这是待你审阅的教学改进稿。程序检查不代表学生已经理解，采用也不会覆盖原课程的确认结果。</p>
      </article>}
    </>}
  </section>;
}
