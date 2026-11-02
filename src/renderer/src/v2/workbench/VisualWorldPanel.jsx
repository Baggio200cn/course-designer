import React, { useEffect, useMemo, useState, useRef } from 'react';

/**
 * VisualWorldPanel — 「本课视觉世界」锚点库编辑面板（2026-09-08 老师拍板③）
 *   放在「课程 → 课件参考」里：配图取材只从这些锚点里取；老师可增删、可改档位；「AI 抽取」从语境 / 素材 / 设计 / 参考图重建。
 *   数据存 workflowState.visualWorld，经 v2:saveVisualWorld / v2:buildVisualWorld；读经 saveVisualWorldV2(checkOnly)。
 */
const KINDS = ['实物', '场景', '动作', '工具', '人物'];
const REALM_IN = { '制作': 'craft', '案例': 'story', 'craft': 'craft', 'story': 'story' };
const REALM_OUT = { craft: '制作', story: '案例' };
const MODE_OPTS = [['auto', '自动判（锚点 ≥12 个就本课优先）'], ['course', '本课优先（三类页都必须落在本课世界）'], ['balanced', '均衡（直接页优先本课，抽象页可贴近课程的类比）'], ['analogy', '类比优先（旧规则，给视觉贫瘠的课）']];
const AUTO_MIN = 12;

export default function VisualWorldPanel({ api, notebookId }) {
  const [vw, setVw] = useState({ anchors: [], mode: 'auto' });
  const [text, setText] = useState('');
  const [savedText, setSavedText] = useState('');
  const [savedMode, setSavedMode] = useState('auto');
  const [fingerprint, setFingerprint] = useState('');
  const [candidate, setCandidate] = useState(null);
  const [busy, setBusy] = useState('');
  const [tip, setTip] = useState('');
  const [rejected, setRejected] = useState([]);
  const [flagged, setFlagged] = useState([]);
  const generation = useRef(0);
  const activeNotebook = useRef(notebookId); activeNotebook.current = notebookId;
  const canUse = Boolean(api && typeof api.saveVisualWorldV2 === 'function' && notebookId);
  const dirty = text !== savedText || vw.mode !== savedMode;
  const format = anchors => anchors.filter(a => a?.enabled !== false).map(a => `${a.term}｜${a.kind || '实物'}${a.realm === 'story' ? '｜案例' : ''}`).join('\n');
  const modeLabel = mode => ({ course: '本课优先', balanced: '均衡', analogy: '类比优先' }[mode]);
  const load = async (notify = true) => {
    if (!canUse) return false;
    const token = ++generation.current;
    setBusy('load'); if (notify) setTip('正在读取服务器已保存的锚点库…');
    try {
      const r = await api.saveVisualWorldV2({ notebookId, checkOnly: true });
      if (!r?.success) throw new Error(r?.error || '读取失败');
      if (token !== generation.current) return false;
      const w = r.data.visualWorld || { anchors: [], mode: 'auto' };
      setVw(w); setText(format(w.anchors)); setSavedText(format(w.anchors)); setSavedMode(w.mode);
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
  const effective = vw.mode === 'auto' ? (parsed.length >= AUTO_MIN ? 'course' : 'balanced') : vw.mode;
  const label = modeLabel(effective);
  const save = async (applyCandidate = false) => {
    setBusy('save'); setTip('正在保存…');
    try {
      const r = await api.saveVisualWorldV2({ notebookId, anchors: parsed, mode: vw.mode,
        expectedHash: fingerprint, ...(applyCandidate ? { candidateId: candidate.id } : {}) });
      if (!r?.success) { setRejected(r?.data?.rejected || []); throw new Error(r?.error || '保存失败'); }
      if (activeNotebook.current !== notebookId) return;
      if (!await load(false)) { if (activeNotebook.current === notebookId) setTip('保存成功，但重新读取失败；请重试读取确认服务器版本。'); return; }
      setTip(`已保存 ${r.data.visualWorld.anchors.length} 个锚点 · 生效档位：${modeLabel(r.data.effectiveMode)}；原库已保留历史版本。`);
    } catch (e) { if (activeNotebook.current === notebookId) setTip(`保存失败：${e.message}`); }
    finally { if (activeNotebook.current === notebookId) setBusy(''); }
  };
  const build = async () => {
    if (dirty) { setTip('请先保存编辑或重新读取已保存版本，再进行 AI 推理。'); return; }
    setBusy('build'); setTip('AI正在分组推理（最多6组，每组最多4分钟）；请查看下方任务进度。只生成候选，不替换原库。');
    try {
      const r = await api.buildVisualWorldV2({ notebookId, replace: true });
      if (!r?.success) throw new Error(r?.error || '未知错误');
      if (activeNotebook.current !== notebookId) return;
      setCandidate(r.data.candidate); setRejected([]);
      setTip(`AI候选 ${r.data.candidate.visualWorld.anchors.length} 个；原库 ${r.data.visualWorld.anchors.length} 个未改动。请核对来源与用途后决定是否采用。`);
    } catch (e) { if (activeNotebook.current === notebookId) setTip(`AI推理失败：${e.message}。原锚点库和当前编辑内容均保留。`); }
    finally { if (activeNotebook.current === notebookId) setBusy(''); }
  };
  const reload = () => { if (!dirty || window.confirm('重新读取会放弃尚未保存的编辑，读取服务器版本。继续？')) load(); };
  const incoming = candidate?.visualWorld?.anchors || [];
  const added = incoming.filter(a => !vw.anchors.some(old => old.term === a.term));
  const removed = vw.anchors.filter(a => !incoming.some(next => next.term === a.term));
  if (!canUse) return null;
  return (
    <section className="v2-card" data-testid="visual-world-panel" style={{ marginTop: 12 }}>
      <h4 style={{ margin: '0 0 6px' }}>🎬 本课视觉世界 · 配图取材锚点库</h4>
      <div className="v2-hint" style={{ marginBottom: 8 }}>
        每页配图「画什么」只从这里取：实物 / 场景 / 动作 / 工具 / 人物，一行一个，用「｜」分隔类型（如 <code>分镜工程表｜实物</code>）。
        备课素材里示例作品 / 案例剧本的人物与场景属于「案例故事世界」，第三段写「案例」（如 <code>前世灵堂｜场景｜案例</code>），只用于案例页与情境导入页，且不超过三分之一；不写的默认是「制作世界」（这门课的人工作时手边真实存在的东西），配图取材以它为主。
        抽象页（学习目标 / 考评标准 / 小结）也只允许本课世界内的类比或相关联想；渲染风格另由「配图风格参考」统一，这里不管风格。
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <label style={{ fontSize: 12 }}>取材档位：
          <select disabled={!!busy} value={vw.mode} onChange={(e) => setVw({ ...vw, mode: e.target.value })} data-testid="visual-world-mode" style={{ marginLeft: 4, fontSize: 12 }}>
            {MODE_OPTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <span className="v2-chip" data-testid="visual-world-effective">编辑档位：{label} · 锚点 {parsed.length} 个（制作 {parsed.filter((a) => a.realm !== 'story').length} · 案例 {parsed.filter((a) => a.realm === 'story').length}）</span>
      </div>
      <textarea disabled={!!busy} value={text} onChange={(e) => setText(e.target.value)} rows={Math.min(14, Math.max(5, parsed.length + 1))} data-testid="visual-world-text"
        placeholder={'分镜工程表｜实物\n摄影棚绿幕｜场景\n手在数位板上勾线｜动作\n场记板｜工具\n前世灵堂｜场景｜案例'} style={{ width: '100%', fontSize: 12, fontFamily: 'inherit' }} />
      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <button type="button" className="v2-btn primary" disabled={!!busy} onClick={() => save(false)} data-testid="visual-world-save">{busy === 'save' ? '保存中…' : '💾 保存锚点库'}</button>
        <button type="button" className="v2-btn" disabled={!!busy} onClick={build} data-testid="visual-world-build" title="均衡读取素材与已确认设计，生成带依据的候选；确认采用前不会替换现有锚点">{busy === 'build' ? 'AI 深度推理中…' : '✨ AI 深度提炼（先预览）'}</button>
        <button type="button" className="v2-btn" disabled={!!busy} onClick={reload} data-testid="visual-world-reload">{busy === 'load' ? '读取中…' : '↻ 重新读取已保存版本'}</button>
      </div>
      {tip ? <div className="v2-hint" style={{ marginTop: 6 }} data-testid="visual-world-tip">{tip}</div> : null}
      {dirty && <div role="status">当前编辑尚未保存，配图仍使用服务器已保存版本。</div>}
      {candidate && <div data-testid="visual-world-candidate" style={{ padding: 14, marginTop: 12, border: '1px solid #93c5fd', borderRadius: 10 }}>
        <h4>待审阅候选：{incoming.length}个 · 原库：{vw.anchors.length}个</h4>
        <p>新增 {added.length} 个，移除 {removed.length} 个。确认采用前，后续配图继续使用原库。</p>
        <p>参与素材 {candidate.receipt?.materialSources ?? '—'} 份；输入来源 {candidate.receipt?.inputSources ?? '—'} 个（节选 {candidate.receipt?.excerptedSources ?? '—'} 个）；引用来源 {candidate.receipt?.citedSources ?? '—'} 个；需查看过滤项 {candidate.receipt?.rejected?.length || 0} 条。节选覆盖不等于全文读完。</p>
        {removed.length > 0 && <details><summary>将移除的旧锚点</summary>{removed.map(a => a.term).join('、')}</details>}
        <div style={{ maxHeight: 340, overflow: 'auto' }}>
          {incoming.map(a => <div key={a.term} style={{ borderBottom: '1px solid #ddd', padding: 8 }}>
            <strong>{a.term} · {a.kind} · {a.grounding === 'association' ? '课程内联想（待审）' : '直接取材（待审）'}</strong>
            <div>来源：{a.sourceName || a.sourceId} · 引文：{a.evidence}</div><div>配图用途：{a.why}</div><div>适用范围：{a.lessonNumbers?.length ? `第${a.lessonNumbers.join("、")}节` : "来源未标课次，使用时仍需核对是否适合本节"}</div>
          </div>)}
        </div>
        {!!candidate.receipt?.rejected?.length && <details><summary>未纳入候选的条目及原因</summary>{candidate.receipt.rejected.map((a,i) => <div key={i}>{a.term}：{a.reason}</div>)}</details>}
        <button type="button" className="v2-btn primary" disabled={!!busy || dirty} data-testid="visual-world-apply" onClick={() => { if (window.confirm(`已核对候选来源和用途，采用这${incoming.length}个锚点替换现有${vw.anchors.length}个？原版本保留历史。`)) save(true); }}>确认采用候选锚点</button>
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
    </section>
  );
}
