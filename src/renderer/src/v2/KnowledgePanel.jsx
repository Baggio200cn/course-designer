/**
 * KnowledgePanel — 知识层（本体 v2 一期 · 2026-08-21 老师六设定点拍板）
 *
 * 三件事，都在「课程资料」阶段完成、一次性：
 *   ① 标注素材库：切段/类型/数字锚点/权威/绑节 + 术语候选（零 AI，秒级）
 *   ② 术语表确认：系统候选 30-60 条，老师接受/改名/合并/删除（拍板 2 的一次性成本）
 *   ③ 课程级事实：进程表解析 + AI 草稿 → 老师改定 → 此后所有环节生成只许引用（拍板 4）
 */
import React, { useEffect, useState } from 'react';

// 2026-08-22 老师：「术语表确认和课程级事实确认后，是不是应该有提醒进入下一个环节？」
//   → 每步保存后 tip 里直接写"下一步是什么"；②③都完成时底部出绿色就绪条 + 「进入下一阶段：教学进度表 →」按钮
//   （onGoNextStage 由 MaterialStage 透传 V2App 的 selectStage('schedule')，与骨架「已确认」走同一条路）。
export default function KnowledgePanel({ api, selectedNotebookId, busy, onGoNextStage }) {
  const [data, setData] = useState(null);            // {glossary, courseFacts, stats}
  const [items, setItems] = useState([]);            // 术语表编辑态
  const [showExtra, setShowExtra] = useState(false);
  const [facts, setFacts] = useState(null);          // 课程事实编辑态
  const [aiNote, setAiNote] = useState('');
  const [working, setWorking] = useState('');
  const [tip, setTip] = useState('');
  // F55（2026-08-27 老师「确认按钮点击没反应」）：反馈此前只在面板顶部 tip——
  //   考核框架表单在很靠下的位置，反馈滚出视野=看着没反应。加保存中态+按钮旁就地反馈。
  const [factsSaving, setFactsSaving] = useState(false);
  const [factsTip, setFactsTip] = useState('');

  const load = async () => {
    if (!selectedNotebookId || typeof api?.knowledgeGetV2 !== 'function') return;
    const r = await api.knowledgeGetV2(selectedNotebookId);
    if (r?.success) {
      setData(r.data);
      setItems((r.data.glossary?.items || []).map((g) => ({ ...g })));
      if (r.data.courseFacts) setFacts(r.data.courseFacts);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [selectedNotebookId]);

  const doAnnotate = async () => {
    setWorking('正在标注素材库（切段 / 类型 / 数字锚点 / 术语候选）…');
    try {
      const r = await api.knowledgeAnnotateV2({ notebookId: selectedNotebookId });
      if (!r?.success) { window.alert(`标注失败：${r?.error || '未知'}`); return; }
      const s = r.data.stats;
      setTip(`✅ 标注完成：${s.materials} 份素材 · ${s.segments} 段 · ${s.numbers} 个数字锚点 · ${s.segmentsWithConcepts} 段命中概念 · 术语候选 ${s.glossaryMain} 条（另 ${s.glossaryExtra} 条备选）`);
      await load();
    } finally { setWorking(''); }
  };
  const setItem = (id, patch) => setItems((prev) => prev.map((g) => (g.id === id ? { ...g, ...patch } : g)));
  const mergeInto = (srcId, dstId) => setItems((prev) => {
    const src = prev.find((g) => g.id === srcId); const dst = prev.find((g) => g.id === dstId);
    if (!src || !dst) return prev;
    return prev.filter((g) => g.id !== srcId).map((g) => (g.id === dstId ? { ...g, altLabels: [...new Set([...(g.altLabels || []), src.prefLabel, ...(src.altLabels || [])])] } : g));
  });
  const saveGlossary = async () => {
    setWorking('正在保存术语表并重新命中概念…');
    try {
      const r = await api.glossarySaveV2({ notebookId: selectedNotebookId, items });
      if (!r?.success) { window.alert(`保存失败：${r?.error || '未知'}`); return; }
      const factsDone = Boolean(data?.courseFacts?.confirmed);
      setTip(`✅ 术语表 v${r.data.glossary.version} 已保存：已确认 ${r.data.confirmedCount} 条。${factsDone ? '知识层已就绪——可点下方「进入下一阶段：教学进度表」。' : '下一步：③ 点「生成草稿」→ 改定平台/身份/考核 → 「确认课程级事实」。'}`);
      await load();
    } finally { setWorking(''); }
  };
  const draftFacts = async () => {
    setWorking('正在解析进程表 + AI 抽取课程级事实草稿…');
    try {
      const r = await api.courseFactsDraftV2({ notebookId: selectedNotebookId });
      if (!r?.success) { window.alert(`草稿失败：${r?.error || '未知'}`); return; }
      setFacts(r.data.draft); setAiNote(r.data.aiNote || '');
    } finally { setWorking(''); }
  };
  const saveFacts = async () => {
    if (!facts || factsSaving) return;
    // F54：保存前把权重规范化——数字或 ''（留空=产物不写百分比），NaN/杂质一律清成 ''
    const cleaned = {
      ...facts,
      assessment: {
        ...(facts.assessment || {}),
        components: (facts.assessment?.components || []).map((c) => {
          const n = Number(c.weight);
          return { ...c, weight: (c.weight === '' || c.weight == null || Number.isNaN(n)) ? '' : n };
        }),
      },
    };
    setFactsSaving(true);
    setFactsTip('⏳ 正在写入…');
    try {
      const r = await api.courseFactsSaveV2({ notebookId: selectedNotebookId, facts: cleaned });
      if (!r?.success) { setFactsTip(`❌ 保存失败：${r?.error || '未知'}`); window.alert(`保存失败：${r?.error || '未知'}`); return; }
      const glossaryDone = confirmedN > 0;
      setFactsTip(`✅ 已确认 v${r.data.courseFacts.version}——此后各环节生成只许引用这份事实`);
      setTip(`✅ 课程级事实 v${r.data.courseFacts.version} 已确认——此后各环节生成只许引用这份事实。${glossaryDone ? '知识层已就绪——可点下方「进入下一阶段：教学进度表」。' : '下一步：② 回到术语表，接受/改定后「保存术语表」。'}`);
      await load();
    } finally { setFactsSaving(false); }
  };
  const setFact = (path, value) => setFacts((prev) => {
    const next = JSON.parse(JSON.stringify(prev || {}));
    const keys = path.split('.'); let o = next;
    for (let i = 0; i < keys.length - 1; i++) { o[keys[i]] = o[keys[i]] || {}; o = o[keys[i]]; }
    o[keys[keys.length - 1]] = value; return next;
  });

  const mainItems = items.filter((g) => g.status !== 'extra' && g.status !== 'rejected');
  const extraItems = items.filter((g) => g.status === 'extra');
  const confirmedN = items.filter((g) => g.status === 'confirmed').length;
  const stats = data?.stats;
  // 三步就绪判定：①标注过 ②术语表有已确认条目 ③课程级事实已确认
  const step1Done = Boolean(stats?.annotatedAt);
  const step2Done = confirmedN > 0;
  const step3Done = Boolean(data?.courseFacts?.confirmed);
  const allDone = step1Done && step2Done && step3Done;
  const mark = (d) => (d ? '✅' : '⬜');

  return (
    <div className="v2-panel" style={{ border: '1px solid #A5B4FC', background: '#F5F3FF' }}>
      <div className="v2-panel-head">
        <h3>🧭 知识层（一次性准备 · 本体 v2）</h3>
        <span className="v2-hint">{mark(step1Done)} ① 标注素材（零 AI，规则切段）→ {mark(step2Done)} ② 确认术语表 → {mark(step3Done)} ③ 确认课程级事实 → 教学进度表。做完后各环节生成共用同一套术语与事实。</span>
      </div>
      {working ? <p className="v2-hint">{working}</p> : null}
      {tip ? <p style={{ fontSize: 12, color: '#4338CA' }}>{tip}</p> : null}

      {/* ① 标注 */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <button className="v2-btn v2-btn-primary" onClick={doAnnotate} disabled={busy || Boolean(working) || !selectedNotebookId}>① 标注素材库</button>
        {stats ? <span className="v2-hint">上次：{stats.materials} 份 · {stats.segments} 段 · {stats.numbers} 数字锚点 · 术语候选 {stats.glossaryMain}（{String(stats.annotatedAt || '').slice(0, 16).replace('T', ' ')}）</span> : <span className="v2-hint">还没标注过</span>}
      </div>

      {/* ② 术语表 */}
      {items.length ? (
        <details open style={{ marginBottom: 8 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>② 术语表确认（主候选 {mainItems.length} 条 · 已确认 {confirmedN}）</summary>
          <p className="v2-hint" style={{ fontSize: 12 }}>正式名=产物里统一用的叫法；别名=其他写法会自动归到它。接受/改名/合并到另一条/删除。技能句不在此列。</p>
          <div style={{ maxHeight: 360, overflow: 'auto', border: '1px solid #E0E7FF', borderRadius: 6, background: '#fff' }}>
            <table className="v2-table" style={{ fontSize: 12, width: '100%' }}>
              <thead><tr><th>节</th><th>正式名（可改）</th><th>别名</th><th>命中段</th><th>操作</th></tr></thead>
              <tbody>
                {(showExtra ? [...mainItems, ...extraItems] : mainItems).map((g) => (
                  <tr key={g.id} style={{ background: g.status === 'confirmed' ? '#ECFDF5' : (g.status === 'extra' ? '#F8FAFC' : '#fff') }}>
                    <td>{g.firstLesson || '-'}</td>
                    <td><input value={g.prefLabel} onChange={(e) => setItem(g.id, { prefLabel: e.target.value })} style={{ width: '100%', fontSize: 12 }} /></td>
                    <td style={{ color: '#64748b', maxWidth: 220 }}>{(g.altLabels || []).join(' / ')}</td>
                    <td>{g.segmentHits || 0}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="yk-mini-btn" style={{ color: g.status === 'confirmed' ? '#9CA3AF' : '#166534' }} onClick={() => setItem(g.id, { status: g.status === 'confirmed' ? 'candidate' : 'confirmed' })}>{g.status === 'confirmed' ? '取消确认' : '✓ 接受'}</button>
                      <select style={{ fontSize: 11, marginLeft: 4, maxWidth: 120 }} value="" onChange={(e) => { if (e.target.value) mergeInto(g.id, e.target.value); }}>
                        <option value="">合并到…</option>
                        {mainItems.filter((x) => x.id !== g.id).map((x) => <option key={x.id} value={x.id}>{x.prefLabel.slice(0, 16)}</option>)}
                      </select>
                      <button className="yk-mini-btn" style={{ color: '#dc2626', marginLeft: 4 }} onClick={() => setItem(g.id, { status: 'rejected' })}>删</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 6, alignItems: 'center' }}>
            <button className="v2-btn v2-btn-xs" onClick={() => setItems((prev) => prev.map((g) => (g.status === 'candidate' ? { ...g, status: 'confirmed' } : g)))}>全部接受主候选</button>
            <button className="v2-btn v2-btn-xs" onClick={() => setShowExtra((v) => !v)}>{showExtra ? '收起备选' : `展开备选（${extraItems.length}）`}</button>
            <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={saveGlossary} disabled={Boolean(working)}>💾 保存术语表</button>
          </div>
        </details>
      ) : null}

      {/* ③ 课程级事实 */}
      <details open>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>③ 课程级事实{data?.courseFacts?.confirmed ? `（已确认 v${data.courseFacts.version}）` : '（未确认）'}</summary>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '6px 0' }}>
          <button className="v2-btn v2-btn-xs" onClick={draftFacts} disabled={Boolean(working)}>生成草稿（进程表解析 + AI 抽取）</button>
          {aiNote ? <span className="v2-hint" style={{ fontSize: 12 }}>{aiNote}</span> : null}
        </div>
        {facts ? (
          <div style={{ background: '#fff', border: '1px solid #E0E7FF', borderRadius: 6, padding: 10, fontSize: 12 }}>
            <div className="v2-grid-two">
              <div><label className="v2-label">作业/资料平台（全课统一）</label><input value={facts.platform || ''} onChange={(e) => setFact('platform', e.target.value)} placeholder="如：学习通" /></div>
              <div><label className="v2-label">学生身份/岗位表述（全课统一）</label><input value={facts.identity?.roleLine || ''} onChange={(e) => setFact('identity.roleLine', e.target.value)} placeholder="如：服装陈列与展示设计专业学生 / 未来陈列师" /></div>
            </div>
            <label className="v2-label" style={{ marginTop: 6 }}>考核框架（全课统一一套；权重留空=产物不写百分比）</label>
            {(facts.assessment?.components || []).map((c, i) => (
              <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
                <input style={{ flex: 1 }} value={c.name || ''} placeholder="维度" onChange={(e) => { const comps = [...facts.assessment.components]; comps[i] = { ...c, name: e.target.value }; setFact('assessment.components', comps); }} />
                {/* F54（2026-08-27 老师「填50加%号变NaN不能删改」）：旧逻辑每键 Number() 强转，
                    "50%"→NaN 后怎么删都是 NaN 死循环。现输入时剥非数字字符（%、空格随便带），
                    显示时把已存的 NaN 解困为空。 */}
                <input style={{ width: 70 }} value={(typeof c.weight === 'number' && Number.isNaN(c.weight)) ? '' : (c.weight ?? '')} placeholder="权重%"
                  onChange={(e) => {
                    const raw = e.target.value.replace(/[^0-9.]/g, '');
                    const comps = [...facts.assessment.components];
                    comps[i] = { ...c, weight: raw === '' ? '' : (Number(raw) || (raw === '0' ? 0 : raw)) };
                    setFact('assessment.components', comps);
                  }} />
                <input style={{ flex: 2 }} value={c.criteria || ''} placeholder="评分标准" onChange={(e) => { const comps = [...facts.assessment.components]; comps[i] = { ...c, criteria: e.target.value }; setFact('assessment.components', comps); }} />
                <button className="yk-mini-btn" onClick={() => setFact('assessment.components', facts.assessment.components.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
            <button className="v2-btn v2-btn-xs" onClick={() => setFact('assessment.components', [...(facts.assessment?.components || []), { name: '', weight: '', criteria: '' }])}>+ 加一项</button>
            <div style={{ marginTop: 8 }} className="v2-hint">
              {(facts.lessons || []).length
                ? <>篇章结构（进程表解析）：{(facts.parts || []).map((p) => `${p.name}（第${p.sessions?.[0]}–${p.sessions?.[p.sessions.length - 1]}次课）`).join('；') || '—'}　·　共 {(facts.lessons || []).length} 次课</>
                : <>篇章结构：未识别到表格式的《教学进程表》（Markdown 大纲不算），篇章以课程语境档案为准，不影响后续生成</>}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={saveFacts} disabled={factsSaving}>
                {factsSaving ? '⏳ 确认中…' : '✅ 确认课程级事实'}
              </button>
              {/* F55：就地反馈——成功/失败紧贴按钮显示，不再只在面板顶部（滚出视野=看着没反应） */}
              {factsTip ? (
                <span style={{
                  fontSize: 12, fontWeight: 600, padding: '3px 10px', borderRadius: 6,
                  background: factsTip.startsWith('✅') ? '#DCFCE7' : factsTip.startsWith('❌') ? '#FEE2E2' : '#DBEAFE',
                  color: factsTip.startsWith('✅') ? '#166534' : factsTip.startsWith('❌') ? '#991B1B' : '#1E40AF',
                }}>{factsTip}</span>
              ) : (
                <span className="v2-hint" style={{ fontSize: 12 }}>确认后：各环节生成时注入"只许引用"的事实块；考核权重不再各节自编</span>
              )}
            </div>
          </div>
        ) : <p className="v2-hint" style={{ fontSize: 12 }}>点「生成草稿」开始；系统先从进程表解析篇章与每课安排，AI 只抽取课标/建设报告里**明确写出**的考核/平台/身份，抽不到就留空等您填。</p>}
      </details>

      {/* 就绪条：②③都完成才出现；给老师一个明确的"下一步在哪" */}
      {allDone ? (
        <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 8, background: '#ECFDF5', border: '1px solid #86EFAC', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, color: '#166534' }}>✅ 知识层就绪：术语表 v{data?.glossary?.version || '-'}（已确认 {confirmedN} 条）+ 课程级事实 v{data?.courseFacts?.version || '-'}。后续各环节生成都会带上这套术语与事实。</span>
          {typeof onGoNextStage === 'function' ? (
            <button className="v2-btn v2-btn-sm v2-btn-primary" onClick={onGoNextStage} disabled={busy}>进入下一阶段：教学进度表 →</button>
          ) : null}
        </div>
      ) : (step1Done ? (
        <p className="v2-hint" style={{ fontSize: 12, marginTop: 8 }}>
          下一步：{!step2Done ? '② 接受/改定术语后点「保存术语表」' : '③ 点「生成草稿」改定后「确认课程级事实」'}（完成后这里会出现「进入下一阶段」按钮）。
        </p>
      ) : null)}
    </div>
  );
}
