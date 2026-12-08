import React, { useEffect, useMemo, useState, useRef } from 'react';

/**
 * VisualWorldPanel — 「本课视觉世界」锚点库编辑面板（2026-09-08 老师拍板③）
 *   放在「课程 → 课件参考」里：配图取材只从这些锚点里取；老师可增删、可改档位；「AI 抽取」从语境 / 素材 / 设计 / 参考图重建。
 *   数据存 workflowState.visualWorld，经 v2:saveVisualWorld / v2:buildVisualWorld；读经 saveVisualWorldV2(checkOnly)。
 */
const KINDS = ['实物', '场景', '动作', '工具', '人物'];
const REALM_IN = { '制作': 'craft', '案例': 'story', 'craft': 'craft', 'story': 'story' };
const REALM_OUT = { craft: '制作', story: '案例' };
const MODE_OPTS = [
  ['auto', '助手推荐', '根据本节重点、学段和已有素材推荐取材方式，并说明理由。'],
  ['course', '本课取材', '从课程原文和案例中找对象、动作与场景，缺少依据的地方标为待补。'],
  ['balanced', '本课＋类比', '能直接展示的用本课素材，抽象难点再用贴近学生经验的类比。'],
  ['analogy', '类比讲解', '用学生熟悉的事物解释难点，同时标出相似与不同之处。'],
];

export default function VisualWorldPanel({ api, notebookId, saveDraftRef, saveReferences, onReturn }) {
  const [vw, setVw] = useState({ anchors: [], mode: 'auto' });
  const [text, setText] = useState('');
  const [savedText, setSavedText] = useState('');
  const [savedMode, setSavedMode] = useState('auto');
  const [fingerprint, setFingerprint] = useState('');
  const [candidate, setCandidate] = useState(null);
  const [viewed, setViewed] = useState('');
  const [busy, setBusy] = useState('');
  const [tip, setTip] = useState('');
  const [rejected, setRejected] = useState([]);
  const [flagged, setFlagged] = useState([]);
  const generation = useRef(0);
  const activeNotebook = useRef(notebookId); activeNotebook.current = notebookId;
  const canUse = Boolean(api && typeof api.saveVisualWorldV2 === 'function' && notebookId);
  const dirty = text !== savedText || vw.mode !== savedMode;
  const format = anchors => anchors.filter(a => a?.enabled !== false).map(a => `${a.term}｜${a.kind || '实物'}${a.realm === 'story' ? '｜案例' : ''}`).join('\n');
  const modeLabel = mode => MODE_OPTS.find(([key]) => key === mode)?.[1];
  const load = async (notify = true) => {
    if (!canUse) return false;
    const token = ++generation.current;
    setBusy('load'); if (notify) setTip('正在读取服务器已保存的锚点库…');
    try {
      const r = await api.saveVisualWorldV2({ notebookId, checkOnly: true });
      if (!r?.success) throw new Error(r?.error || '读取失败');
      if (token !== generation.current) return false;
      const w = r.data.visualWorld || { anchors: [], mode: 'auto' };
      setVw({ ...w,mode:r.data.draft?.mode || r.data.candidate?.visualWorld?.mode || w.mode }); setText(r.data.draft?.text ?? r.data.candidate?.teacherNotes ?? format(w.anchors)); setSavedText(format(w.anchors)); setSavedMode(w.mode);
      setFingerprint(r.data.fingerprint || ''); setCandidate(r.data.candidate || null);
      setFlagged(r.data.flagged || []); setRejected([]);
      if (notify) setTip(`已重新读取 ${w.anchors.length} 个已保存锚点 · 生效档位：${modeLabel(r.data.effectiveMode)}。此按钮不调用 AI。`);
      return true;
    } catch (e) { if (token === generation.current) setTip(`读取失败：${e.message}。当前编辑内容已保留。`); return false; }
    finally { if (token === generation.current) setBusy(''); }
  };
  useEffect(() => { setVw({anchors: [], mode: 'auto'}); setFingerprint(''); setSavedMode('auto'); setCandidate(null); setText(''); setSavedText(''); setTip(''); load(); return () => { generation.current++; }; }, [notebookId]); // eslint-disable-line react-hooks/exhaustive-deps
  const parsed = useMemo(() => text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const [term, kind, realm] = l.split(/[｜|]/).map(s => String(s || '').trim());
    const old = vw.anchors.find(a => a.term === term) || {};
    return { ...old, term, kind: KINDS.includes(kind) ? kind : '实物', realm: REALM_IN[realm] || 'craft', from: 'teacher', enabled: true };
  }).filter(a => a.term), [text, vw.anchors]);
  const label = modeLabel(vw.mode);
  const save = async (applyCandidate = false) => {
    setBusy('save'); setTip('正在保存…');
    try {
      const r = await api.saveVisualWorldV2({ notebookId, anchors: parsed, mode: vw.mode,
        expectedHash: fingerprint, ...(applyCandidate ? { candidateId: candidate.id, sampleId:viewed, teacherNotes:text } : {}) });
      if (!r?.success) { setRejected(r?.data?.rejected || []); throw new Error(r?.error || '保存失败'); }
      if (activeNotebook.current !== notebookId) return;
      if (!await load(false)) { if (activeNotebook.current === notebookId) setTip('保存成功，但重新读取失败；请重试读取确认服务器版本。'); return; }
      setTip(`已保存 ${r.data.visualWorld.anchors.length} 个锚点 · 生效档位：${modeLabel(r.data.effectiveMode)}；原库已保留历史版本。`);
    } catch (e) { if (activeNotebook.current === notebookId) setTip(`保存失败：${e.message}`); }
    finally { if (activeNotebook.current === notebookId) setBusy(''); }
  };
  const build = async (retrySample = false) => {
    setBusy('build'); setTip('AI正在分组推理（最多6组，每组最多4分钟）；请查看下方任务进度。只生成候选，不替换原库。');
    try {
      const r = await api.buildVisualWorldV2({ notebookId, replace: true, mode:vw.mode, expectedHash:fingerprint, teacherNotes:text, ...(retrySample ? {retrySample:true,candidateId:candidate.id} : {}) });
      if (!r?.success) throw new Error(r?.error || '未知错误');
      if (activeNotebook.current !== notebookId) return;
      setCandidate(r.data.candidate); setRejected([]);
      setTip(r.data.candidate.sample?.dataUrl ? '建议与示例图已就绪，请核对后决定是否采用。' : r.data.candidate.effectiveMode === 'analogy' && !r.data.candidate.sampleError ? '请先核对下面的类比讲解，再决定是否生成示例图。' : '文字建议已保存。示例图尚未生成，可单独重试。');
    } catch (e) { if (activeNotebook.current === notebookId) setTip(`AI推理失败：${e.message}。原锚点库和当前编辑内容均保留。`); }
    finally { if (activeNotebook.current === notebookId) setBusy(''); }
  };
  const reload = () => { if (!dirty || window.confirm('重新读取会放弃尚未保存的编辑，读取服务器版本。继续？')) load(); };
  const finish = async () => {
    if (busy || !fingerprint) return false;
    setBusy('return');
    try {
      await saveReferences?.();
      const result = await api.saveVisualWorldV2({notebookId,draftOnly:true,draft:{mode:vw.mode,text},expectedHash:fingerprint});
      if (!result?.success) throw Error(result?.error || '保存失败');
      onReturn?.();
      return true;
    } catch (e) { setTip('未能保存并返回：'+e.message); return false; }
    finally { setBusy(''); }
  };
  useEffect(() => {
    if (saveDraftRef) saveDraftRef.current = finish;
    return () => { if (saveDraftRef) saveDraftRef.current = null; };
  });
  const incoming = candidate?.visualWorld?.anchors || [];
  const isAnalogy = candidate?.effectiveMode === 'analogy';
  const complete = a => a.grounding==='association' && a.mapping?.trim() && a.limitation?.trim();
  const example = candidate?.sample ? incoming.find(a=>a.term===candidate.sample.term) : incoming.find(complete);
  const validExample = !isAnalogy || (example && complete(example));
  const added = incoming.filter(a => !vw.anchors.some(old => old.term === a.term));
  const removed = vw.anchors.filter(a => !incoming.some(next => next.term === a.term));
  if (!canUse) return null;
  return (
    <><section className="v2-card" data-testid="visual-world-panel" style={{ marginTop: 12 }}>
      <h4 style={{ margin: '0 0 6px' }}>🎬 本课视觉世界 · 配图取材锚点库</h4>
      <div className="v2-hint" style={{ marginBottom: 8 }}>
        选择这门课的配图怎样取材。助手会按所选方式提出画面建议，说明适用知识点和理由，供你预览、修改和采用。
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <label style={{ fontSize: 12 }}>取材档位：
          <select disabled={!!busy} value={vw.mode} onChange={(e) => setVw({ ...vw, mode: e.target.value })} data-testid="visual-world-mode" style={{ marginLeft: 4, fontSize: 12 }}>
            {MODE_OPTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <span className="v2-chip" data-testid="visual-world-effective">编辑档位：{label} · 锚点 {parsed.length} 个（制作 {parsed.filter((a) => a.realm !== 'story').length} · 案例 {parsed.filter((a) => a.realm === 'story').length}）</span>
      </div>
      <p className="v2-hint">{MODE_OPTS.find(([key]) => key === vw.mode)?.[2]}</p>
      <textarea disabled={!!busy} value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(14, Math.max(5, parsed.length + 1))} data-testid="visual-world-text"
        aria-label="取材对象或修改意见" placeholder="可填入希望呈现的对象，每行一项，如：校园公告栏｜实物" style={{ width: '100%', fontSize: 12, fontFamily: 'inherit' }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <button type="button" className="v2-btn primary" disabled={!!busy || !fingerprint} onClick={() => build()} data-testid="visual-world-build">{busy === 'build' ? '正在处理配图建议…' : '按此档位提炼配图建议'}</button>
        <button type="button" className="v2-btn" disabled={!!busy || vw.mode !== savedMode || !dirty || !!candidate} onClick={() => save(false)} data-testid="visual-world-save">采用手动编辑的取材对象</button>
        <button type="button" className="v2-btn" disabled={!!busy} onClick={reload} data-testid="visual-world-reload">{busy === 'load' ? '读取中…' : '↻ 重新读取已保存版本'}</button>
      </div>
      {tip ? <div className="v2-hint" style={{ marginTop: 6 }} data-testid="visual-world-tip">{tip}</div> : null}
      {dirty && <div role="status">当前编辑尚未保存，配图仍使用服务器已保存版本。</div>}
      {candidate && <div data-testid="visual-world-candidate" style={{ padding: 14, marginTop: 12, border: '1px solid #93c5fd', borderRadius: 10 }}>
        <h4>待审阅候选：{incoming.length}个 · 原库：{vw.anchors.length}个</h4>
        <strong>本次档位：{modeLabel(candidate.visualWorld.mode)}</strong>
        {candidate.visualWorld.recommendationReason && <p>推荐{modeLabel(candidate.visualWorld.recommendedMode)}：{candidate.visualWorld.recommendationReason}</p>}
        {isAnalogy && <section><h4>{candidate.sample ? '这张示例图讲什么' : '准备画什么'}</h4>
          {validExample ? <><p>用「{example.term}」解释「{example.knowledgePoint}」</p><p>对应关系：{example.mapping}</p><p>类比到哪里为止：{example.limitation}</p></> : <p role="status">当前示例缺少可核对的类比。请调整取材要求，再点「按此档位提炼配图建议」。</p>}
          <p>本批含 {incoming.filter(complete).length} 条完整类比，{incoming.filter(a=>a.grounding==='direct').length} 条原文直观展示。</p>
        </section>}
        {candidate.sample?.dataUrl && <p>{candidate.sample.styleReference ? '本图采用：'+candidate.sample.styleReference.filename+' · '+({light:'轻度借鉴',standard:'标准借鉴',close:'紧贴画风'}[candidate.sample.styleReference.strength] || '已确认画风') : Object.hasOwn(candidate.sample,'styleReference') ? '本图未使用创意参考图' : '历史样图未记录画风来源'}</p>}
        {candidate.sample?.dataUrl ? <figure>
          <img key={candidate.sample.id} src={candidate.sample.dataUrl} alt={candidate.sample.term || '取材建议示例图'}
            style={{ maxWidth:'100%', maxHeight:420 }} onLoad={() => setViewed(candidate.sample.id)} />
          <figcaption>{candidate.sample.term} · {candidate.sample.why}{candidate.sample.provider && candidate.sample.model && <small> · {candidate.sample.provider === 'ark' ? '火山引擎' : 'MoMA'} · {candidate.sample.model}</small>}</figcaption>
        </figure> : <div role="status">
          <p>{candidate.sampleError?.message || (typeof candidate.sampleError === 'string' ? candidate.sampleError : '此方案尚无示例图。')}</p>
          <button type="button" className="v2-btn" disabled={!!busy || !validExample || vw.mode !== candidate.visualWorld.mode || text !== (candidate.teacherNotes || '')} onClick={() => build(true)}>{isAnalogy && !candidate.sampleError ? '按这个类比生成一张示例图' : '仅重试示例图'}</button>
        </div>}
        <p>新增 {added.length} 个，移除 {removed.length} 个。确认采用前，后续配图继续使用原库。</p>
        <p>参与素材 {candidate.receipt?.materialSources ?? '—'} 份；输入来源 {candidate.receipt?.inputSources ?? '—'} 个（节选 {candidate.receipt?.excerptedSources ?? '—'} 个）；引用来源 {candidate.receipt?.citedSources ?? '—'} 个；需查看过滤项 {candidate.receipt?.rejected?.length || 0} 条。节选覆盖不等于全文读完。</p>
        {removed.length > 0 && <details><summary>将移除的旧锚点</summary>{removed.map(a => a.term).join('、')}</details>}
        <div style={{ maxHeight: 340, overflow: 'auto' }}>
          {incoming.map(a => <div key={a.term} style={{ borderBottom: '1px solid #ddd', padding: 8 }}>
            <strong>{a.term} · {a.kind} · {a.grounding === 'association' ? '课程内联想（待审）' : '直接取材（待审）'}</strong>
            <div>来源：{a.sourceName || a.sourceId} · 引文：{a.evidence}</div><div>配图用途：{a.why}</div><div>适用范围：{a.lessonNumbers?.length ? `第${a.lessonNumbers.join("、")}节` : "来源未标课次，使用时仍需核对是否适合本节"}</div>
            {a.knowledgePoint && <div>知识点：{a.knowledgePoint}</div>}
            {a.grounding === 'association' ? <><div>类比对应：{a.mapping || '缺少说明，请重新提炼'}</div><div>类比边界：{a.limitation || '缺少说明，请重新提炼'}</div></> : <div>本项直接展示原文对象，无需类比。</div>}
          </div>)}
        </div>
        {!!candidate.receipt?.rejected?.length && <details><summary>未纳入候选的条目及原因</summary>{candidate.receipt.rejected.map((a,i) => <div key={i}>{a.term}：{a.reason}</div>)}</details>}
        <button type="button" className="v2-btn primary" disabled={!!busy || !validExample || !viewed || viewed !== candidate.sample?.id || vw.mode !== candidate.visualWorld.mode || (candidate.teacherNotes != null && text !== candidate.teacherNotes)} data-testid="visual-world-apply" onClick={() => { if (window.confirm('确认采用这份配图建议和示例图？')) save(true); }}>确认采用本次方案</button>
      </div>}
      {rejected.length ? (
        <div role="alert" data-testid="visual-world-rejected" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', fontSize: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>本次未保存，原库保留。请修正以下 {rejected.length} 条——锚点只写画面里的东西，名字/文字不要写进去：</div>
          {rejected.map((x) => <div key={'r' + x.term} data-testid="visual-world-rejected-item">✗ 「{x.term}」{x.reason}</div>)}
        </div>
      ) : null}
      {flagged.length ? (
        <div data-testid="visual-world-flagged" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, background: '#FEFCE8', border: '1px solid #FDE047', color: '#854D0E', fontSize: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>⚠ 库里已有 {flagged.length} 条锚点含名字/文字（仍在用、没有删），请在上面改成外观描述后保存：</div>
          {flagged.map((x) => <div key={'f' + x.term} data-testid="visual-world-flagged-item">「{x.term}」{x.reason}</div>)}
        </div>
      ) : null}
    </section>{onReturn && <footer className="reference-editor-footer">
      <span role="status">{candidate ? '有待审核的示例方案' : dirty ? '取材编辑将保存为草稿' : '课程参考与视觉世界'}</span>
      <button type="button" className="v2-btn primary" disabled={!!busy || !fingerprint} onClick={finish}>保存并返回课程</button>
    </footer>}</>
  );
}
