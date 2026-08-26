import React, { useEffect, useState } from 'react';

/**
 * KnowledgeGraphPanel — 本体 v2 二期：知识点清单（系统提议 · 老师过目）+ 覆盖矩阵（2026-08-22）
 * 挂在教学设计阶段（路 B：不重跑设计，从已确认设计抽知识点）。
 * 规则：表格输入一律"本地草稿 + 失焦提交"（2026-08-21 DECISIONS 准则），不经过大组件状态。
 */
const STATUS_BG = { confirmed: '#ECFDF5', rejected: '#FEF2F2', proposed: '#fff' };

const KpRow = React.memo(function KpRow({ node, onPatch }) {
  const [label, setLabel] = useState(node.teacherLabel || node.label);
  useEffect(() => { setLabel(node.teacherLabel || node.label); }, [node.teacherLabel, node.label]);
  const st = node.status || 'proposed';
  return (
    <tr style={{ background: STATUS_BG[st] || '#fff' }}>
      <td style={{ whiteSpace: 'nowrap', fontSize: 11, color: '#64748b' }}>{(node.kinds || []).map((k) => ({ knowledge: '知', keypoint: '重', difficulty: '难' }[k] || k)).join('/')}</td>
      <td>
        <input value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => { if (label.trim() && label.trim() !== (node.teacherLabel || node.label)) onPatch(node.id, { teacherLabel: label.trim() }); }} style={{ width: '100%', fontSize: 12, textDecoration: st === 'rejected' ? 'line-through' : 'none' }} />
        <div style={{ fontSize: 11, color: '#94a3b8' }}>
          {node.maybeSkill ? <span style={{ color: '#b45309' }}>疑似技能句（能力描述，不是可考知识点？）· </span> : null}
          {node.orphan ? <span style={{ color: '#b45309' }}>设计里已找不到（设计改过）· </span> : null}
          {(node.termIds || []).length ? `挂术语 ${node.termIds.length} 条 · ` : ''}
          {(node.alsoIn || []).length ? `也出现在第 ${node.alsoIn.join('、')} 节 · ` : ''}
          来源：{(node.sourceTexts || [])[0] || '-'}
        </div>
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        <button className="yk-mini-btn" style={{ color: st === 'confirmed' ? '#9CA3AF' : '#166534' }} onClick={() => onPatch(node.id, { status: st === 'confirmed' ? 'proposed' : 'confirmed' })}>{st === 'confirmed' ? '取消' : '✓ 接受'}</button>
        <button className="yk-mini-btn" style={{ color: st === 'rejected' ? '#9CA3AF' : '#dc2626', marginLeft: 4 }} onClick={() => onPatch(node.id, { status: st === 'rejected' ? 'proposed' : 'rejected' })}>{st === 'rejected' ? '恢复' : '删'}</button>
      </td>
    </tr>
  );
});

export default function KnowledgeGraphPanel({ api, notebookId, busy }) {
  const [graph, setGraph] = useState(null);
  const [coverage, setCoverage] = useState(null);
  const [tab, setTab] = useState('kp');
  const [working, setWorking] = useState('');
  const [tip, setTip] = useState('');
  const [dirty, setDirty] = useState(false);
  const [lessonFilter, setLessonFilter] = useState(0);

  const load = async () => {
    if (!notebookId || typeof api?.knowledgeGetV2 !== 'function') return;
    // knowledgeGet 只带 glossary/facts；图谱通过 coverage 接口顺带取（persist:false 不落快照）
    if (typeof api.knowledgeCoverageV2 === 'function') {
      const r = await api.knowledgeCoverageV2({ notebookId, persist: false });
      if (r?.success) { setGraph(r.data.graph); setCoverage(r.data.coverage); }
      else setGraph(null);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [notebookId]);

  const build = async () => {
    setWorking('正在从已确认的教学设计抽取知识点（零 AI）…');
    try {
      const r = await api.knowledgeGraphBuildV2({ notebookId });
      if (!r?.success) { window.alert(`提议失败：${r?.error || '未知'}`); return; }
      setGraph(r.data.graph); setDirty(false);
      const s = r.data.graph.stats;
      setTip(`✅ 已提议 ${s.nodes} 个知识点（${s.lessons} 节 · 均 ${s.avgPerLesson} 条/节 · 挂术语 ${s.withTerm} · 前置关系 ${s.prereqEdges} 条）。请逐节过目：接受/改名/删，然后「确认知识点清单」。`);
      setTab('kp');
    } finally { setWorking(''); }
  };
  const patch = (id, p) => { setGraph((g) => ({ ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, ...p } : n)) })); setDirty(true); };
  const acceptLesson = (ln) => { setGraph((g) => ({ ...g, nodes: g.nodes.map((n) => (n.lessonNumber === ln && n.status === 'proposed' ? { ...n, status: 'confirmed' } : n)) })); setDirty(true); };
  const acceptAll = () => { setGraph((g) => ({ ...g, nodes: g.nodes.map((n) => (n.status === 'proposed' ? { ...n, status: 'confirmed' } : n)) })); setDirty(true); };
  const save = async () => {
    if (!graph) return;
    setWorking('正在保存知识点清单…');
    try {
      const edits = graph.nodes.map((n) => ({ id: n.id, status: n.status, teacherLabel: n.teacherLabel || '' }));
      const r = await api.knowledgeGraphSaveV2({ notebookId, edits });
      if (!r?.success) { window.alert(`保存失败：${r?.error || '未知'}`); return; }
      setGraph(r.data.graph); setDirty(false);
      const s = r.data.graph.stats;
      setTip(`✅ 知识点清单已确认：${s.confirmed} 条已接受 · ${s.rejected} 条删除 · ${s.proposed} 条待过目。之后课件/讲稿/测验/作业/微课生成都会带上"本节知识点 + 术语 + 衔接链"。下一步：生成后回来点「算覆盖矩阵」看哪条没讲到/没考到。`);
    } finally { setWorking(''); }
  };
  const runCoverage = async () => {
    setWorking('正在算覆盖矩阵（知识点 × 课件/讲稿/测验/作业/微课）…');
    try {
      const r = await api.knowledgeCoverageV2({ notebookId });
      if (!r?.success) { window.alert(`计算失败：${r?.error || '未知'}`); return; }
      setCoverage(r.data.coverage); setTab('coverage');
      const s = r.data.coverage.stats;
      setTip(`覆盖矩阵：${s.kpTotal} 个知识点，五类产物全覆盖 ${s.fullyCovered} 个，有缺口 ${s.gaps} 个（按阶段命中：${r.data.coverage.stages.map((st) => `${st.title} ${s.covered[st.key]?.hit}/${s.covered[st.key]?.applicable}`).join(' · ')}）。缺口会在各环节「批量复核」里以提示级 INV9 出现。`);
    } finally { setWorking(''); }
  };

  const lessons = graph?.lessons || [];
  const nodesOf = (ln) => (graph?.nodes || []).filter((n) => n.lessonNumber === ln);
  const s = graph?.stats;

  return (
    <div className="v2-panel" style={{ border: '1px solid #A5B4FC', background: '#F5F3FF' }}>
      <div className="v2-panel-head">
        <h3>🧩 知识点清单 · 知识图谱（系统提议 · 老师过目）</h3>
        <span className="v2-hint">知识点 = 一道题能单独考的最小单位，从已确认的教学设计里抽（不重跑设计）。确认后注入后续所有环节；覆盖矩阵告诉您哪条没讲到/没考到。</span>
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <button className="v2-btn v2-btn-primary" onClick={build} disabled={busy || Boolean(working) || !notebookId}>{graph ? '重新提议（保留已接受/已删）' : '① 提议知识点'}</button>
        {graph ? <button className="v2-btn" onClick={save} disabled={busy || Boolean(working) || !dirty}>💾 确认知识点清单{dirty ? '（有改动）' : ''}</button> : null}
        {graph ? <button className="v2-btn" onClick={runCoverage} disabled={busy || Boolean(working)}>② 算覆盖矩阵</button> : null}
        {s ? <span className="v2-hint">v{graph.version} · {s.nodes} 条 · 已接受 {s.confirmed} · 待过目 {s.proposed} · 已删 {s.rejected}{s.orphan ? ` · 失联 ${s.orphan}` : ''}</span> : <span className="v2-hint">还没提议过</span>}
      </div>
      {working ? <p className="v2-hint">{working}</p> : null}
      {tip ? <p style={{ fontSize: 12, color: '#4338CA' }}>{tip}</p> : null}

      {graph ? (
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          <button className={`v2-btn v2-btn-xs ${tab === 'kp' ? 'v2-btn-primary' : ''}`} onClick={() => setTab('kp')}>知识点清单</button>
          <button className={`v2-btn v2-btn-xs ${tab === 'coverage' ? 'v2-btn-primary' : ''}`} onClick={() => setTab('coverage')} disabled={!coverage}>覆盖矩阵{coverage ? `（缺口 ${coverage.stats.gaps}）` : ''}</button>
          <select style={{ fontSize: 12 }} value={lessonFilter} onChange={(e) => setLessonFilter(Number(e.target.value))}>
            <option value={0}>全部节次</option>
            {lessons.map((l) => <option key={l.lessonNumber} value={l.lessonNumber}>第{l.lessonNumber}节 {l.title}</option>)}
          </select>
          {tab === 'kp' ? <button className="v2-btn v2-btn-xs" onClick={acceptAll}>全部接受待过目</button> : null}
        </div>
      ) : null}

      {graph && tab === 'kp' ? (
        <div style={{ border: '1px solid #E0E7FF', borderRadius: 6, background: '#fff' }}>{/* 2026-08-22 老师「知识点清单不能全部显示」：去掉 420px 内滚动盒，随页面整体滚动，10 节全部可见 */}
          {/* F41b（2026-08-27 老师「删除1条后还需要点本节全部接受吗」）：把操作顺序写在脸上 */}
          <div style={{ padding: '6px 8px', fontSize: 11, color: '#6D28D9', background: '#FAF5FF', borderBottom: '1px solid #E0E7FF', lineHeight: 1.7 }}>
            处理方式：①先把不要的点「删」→ ②点「本节全部接受」收下其余（<strong>已删的不会复活</strong>，只把"待过目"变为接受）→ ③最后点上方【💾 确认知识点清单】才真正保存生效。
          </div>
          {lessons.filter((l) => !lessonFilter || l.lessonNumber === lessonFilter).map((l) => (
            <div key={l.lessonNumber}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 8px', background: '#EEF2FF', fontSize: 12, fontWeight: 600 }}>
                <span>第{l.lessonNumber}节 · {l.title}（{nodesOf(l.lessonNumber).filter((n) => n.status !== 'rejected').length} 条）</span>
                <button className="yk-mini-btn" onClick={() => acceptLesson(l.lessonNumber)}
                  title="把本节所有『待过目』标为已接受；您已删除的保持删除、不会复活">本节全部接受</button>
              </div>
              <table className="v2-table" style={{ fontSize: 12, width: '100%' }}>
                <tbody>{nodesOf(l.lessonNumber).map((n) => <KpRow key={n.id} node={n} onPatch={patch} />)}</tbody>
              </table>
            </div>
          ))}
        </div>
      ) : null}

      {graph && tab === 'coverage' && coverage ? (
        <div style={{ maxHeight: 640, overflow: 'auto', border: '1px solid #E0E7FF', borderRadius: 6, background: '#fff' }}>
          <table className="v2-table" style={{ fontSize: 12, width: '100%' }}>
            <thead><tr><th>节</th><th>知识点</th>{coverage.stages.map((st) => <th key={st.key} style={{ textAlign: 'center' }}>{st.title}</th>)}</tr></thead>
            <tbody>
              {coverage.rows.filter((r) => !lessonFilter || r.lessonNumber === lessonFilter).map((r) => (
                <tr key={r.kpId} style={{ background: r.missing.length ? '#FFFBEB' : '#fff' }}>
                  <td>{r.lessonNumber}</td>
                  <td>{r.label}</td>
                  {coverage.stages.map((st) => { const c = r.cells[st.key]; return <td key={st.key} style={{ textAlign: 'center', color: c.state === 'hit' ? '#166534' : c.state === 'miss' ? '#dc2626' : '#9CA3AF' }} title={c.where?.join(' ')}>{c.state === 'hit' ? `✓${c.count}` : c.state === 'miss' ? '✗' : '—'}</td>; })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="v2-hint" style={{ padding: '4px 8px' }}>✓n = 命中 n 个页/段/题/任务/镜头；✗ = 该产物里没出现（缺口）；— = 该节还没这类产物。缺口不拦，只在复核里提示（老师拍板 6）。</p>
        </div>
      ) : null}
    </div>
  );
}
