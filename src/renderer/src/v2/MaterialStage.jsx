/**
 * MaterialStage — ⓪ 课程资料（Phase-10 第 0 阶段）
 *
 * 立项依据：.claude/phases/phase-10-course-context-layer.md
 *
 * 老师的原话（三轮反馈，本阶段因此而生）：
 *   「上传文件的功能最好放在一开始……那个时候我们手上是有完整的课标、人培方案这些东西」
 *   「一次课有 8 个环节，每个环节你都可以去修改……为什么不在最一开始的时候把框架建立得很细致呢？」
 *
 * 三个设计约束（对应立项文档的三条风险，改动前务必先读）：
 *   ① 可跳过 —— 不能做成"不传课标不让开始"，否则试用即死。故本阶段无"必须完成"门槛。
 *   ② 溯源到原文片段 —— 每个字段显示 _evidence.quote，低置信度默认不打勾；
 *      AI 自拟的章节名由确定性校验标黄（防"错误被授予权威"）。
 *   ③ 定向抽取 —— 原文只作溯源留存，下游吃的是结构化档案，不是几万字全文。
 */
import React, { useState, useEffect } from 'react';
import AssistantStatusAvatar from './AssistantStatusAvatar';

const MATERIAL_KINDS = ['课程标准', '人才培养方案', '专业教学进程表', '国家专业教学标准', '教材目录', '其他'];

const KIND_HINT = {
  '课程标准': '章节结构 / 篇名 / 章节学时的第一权威',
  '国家专业教学标准': '课程定位、总学时、职业面向',
  '人才培养方案': '本课在专业中的位置、先修/后续课程',
  '专业教学进程表': '开课学期、周学时、与其他课的时序',
  '教材目录': '补充参考',
  '其他': '补充参考',
};

export default function MaterialStage({
  selectedNotebookId,
  api,
  assistantStatus,
  busy,
  courseName = '',
  onContextConfirmed,
}) {
  const [materials, setMaterials] = useState([]);
  const [context, setContext] = useState(null);
  const [artifactId, setArtifactId] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [anchorCheck, setAnchorCheck] = useState(null);
  const [extracting, setExtracting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dirty, setDirty] = useState(false);

  // ── 载入已有状态 ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!selectedNotebookId || typeof api?.getCourseContextV2 !== 'function') return;
    (async () => {
      try {
        const r = await api.getCourseContextV2({ notebookId: selectedNotebookId });
        if (r?.success) {
          setMaterials(Array.isArray(r.data.materials) ? r.data.materials : []);
          setContext(r.data.context || null);
          setArtifactId(r.data.artifactId || null);
          setConfirmed(Boolean(r.data.confirmed));
        }
      } catch (_) { /* 静默：第 0 阶段可跳过，读不到不该打断老师 */ }
    })();
  }, [selectedNotebookId, api]);

  const persistMaterials = async (next) => {
    setMaterials(next);
    if (typeof api?.saveCourseMaterialsV2 === 'function') {
      try { await api.saveCourseMaterialsV2({ notebookId: selectedNotebookId, materials: next }); } catch (_) { /* ignore */ }
    }
  };

  // ── 上传 ────────────────────────────────────────────────────────────────
  const onPick = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    setUploading(true);
    try {
      const added = [];
      for (const file of files) {
        if (file.size > 20 * 1024 * 1024) { window.alert(`「${file.name}」超过 20MB，请压缩或拆分`); continue; }
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        let text = '';
        try {
          if (['txt', 'md', 'csv', 'json'].includes(ext)) {
            text = await file.text();
          } else {
            const base64 = await new Promise((res, rej) => {
              const fr = new FileReader();
              fr.onload = () => res(String(fr.result).split(',')[1] || '');
              fr.onerror = rej;
              fr.readAsDataURL(file);
            });
            const call = ext === 'pdf' ? api?.readPdfContent
              : ext === 'pptx' ? api?.readPptxContent
              : ext === 'docx' ? api?.readDocxContent : null;
            if (!call) {
              window.alert(`不支持 .${ext}\n\n支持：.docx / .pdf / .pptx / .txt / .md\n（.doc 请先另存为 .docx）`);
              continue;
            }
            const r = await call({ base64, filename: file.name, maxChars: 60000 });
            if (!r?.success) { window.alert(`「${file.name}」解析失败：${r?.error || '未知'}`); continue; }
            text = String(r.data?.text || '');
          }
        } catch (err) {
          window.alert(`「${file.name}」读取失败：${err?.message || err}`);
          continue;
        }
        if (text.trim().length < 20) {
          window.alert(`「${file.name}」读不到文字。\n\n如果是扫描件 PDF（图片版），请改传 Word 版本。`);
          continue;
        }
        const n = file.name;
        const kind = /人才培养|培养方案/.test(n) ? '人才培养方案'
          : /进程表|教学进程/.test(n) ? '专业教学进程表'
          : /专业教学标准|^\d{6}/.test(n) ? '国家专业教学标准'
          : /课程标准|课标/.test(n) ? '课程标准'
          : /教材|目录/.test(n) ? '教材目录' : '课程标准';
        added.push({
          id: `m_${Date.now()}_${added.length}`,
          fileName: n, kind, text, chars: text.length, uploadedAt: new Date().toISOString(),
        });
      }
      if (added.length) await persistMaterials([...materials, ...added]);
    } finally { setUploading(false); }
  };

  // ── 抽取 ────────────────────────────────────────────────────────────────
  const onExtract = async () => {
    if (!materials.length) { window.alert('请先上传课程标准 / 人才培养方案等文件'); return; }
    setExtracting(true);
    try {
      const r = await api.extractCourseContextV2({ notebookId: selectedNotebookId, materials });
      if (!r?.success) { window.alert(`抽取失败：${r?.error || '未知错误'}`); return; }
      setContext(r.data.context);
      setArtifactId(r.data.artifactId);
      setAnchorCheck(r.data.anchorCheck || null);
      setConfirmed(false);
      setDirty(false);
      if (r.data.materialStat?.truncated) {
        window.alert(
          `素材共 ${r.data.materialStat.totalChars} 字，已按权威度排序后取前 ${r.data.materialStat.usedChars} 字。\n` +
          '课程标准已优先完整读取；若发现靠后章节缺失，请在下方补填。'
        );
      }
    } finally { setExtracting(false); }
  };

  const patchChapter = (idx, field, value) => {
    setContext((prev) => {
      if (!prev) return prev;
      const chapters = [...(prev.chapters || [])];
      chapters[idx] = { ...chapters[idx], [field]: value };
      return { ...prev, chapters };
    });
    setDirty(true);
  };

  const onSave = async () => {
    if (!artifactId || !context) return;
    const r = await api.saveCourseContextV2({ artifactId, context });
    if (r?.success) { setDirty(false); setConfirmed(false); }
    else window.alert(`保存失败：${r?.error || '未知'}`);
  };

  const onConfirm = async () => {
    if (!artifactId) return;
    if (dirty) { window.alert('有未保存的修改，请先点「保存校对结果」'); return; }
    const r = await api.confirmCourseContextV2({ artifactId, notebookId: selectedNotebookId });
    if (r?.success) {
      setConfirmed(true);
      if (typeof onContextConfirmed === 'function') onContextConfirmed();
    } else window.alert(`确认失败：${r?.error || '未知'}`);
  };

  const unverifiedTitles = new Set((anchorCheck?.unverified || []).map((u) => u.title));
  const totalChars = materials.reduce((a, b) => a + (b.chars || 0), 0);

  return (
    <section className="v2-stage-layout" style={{ display: 'block' }}>
      <div className="v2-stage-center">

        {/* 说明 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>⓪ 课程资料</h3>
            <AssistantStatusAvatar status={assistantStatus} />
          </div>
          <div className="v2-status-box">
            <span>这一步做什么</span>
            <strong>
              把你手上的<b>课程标准 / 人才培养方案 / 专业教学进程表 / 国家专业教学标准</b>传上来，
              AI 提取成「课程语境档案」——章节骨架、专业定位、能力目标、考核权重。
              你逐项核对确认后，后面 8 个阶段都以它为准。
              <br />
              <span style={{ color: '#0369a1' }}>
                ✅ 这一步<b>可以跳过</b>——直接去「① 教学进度表」也能用，只是 AI 少了依据、需要你后面多改几处。
              </span>
            </strong>
          </div>
        </div>

        {/* 上传 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>1. 上传课程文件</h3>
            <span className="v2-hint">{materials.length ? `已传 ${materials.length} 份 · 共 ${totalChars} 字` : '支持 .docx / .pdf / .pptx / .txt / .md'}</span>
          </div>
          <label className="v2-btn v2-btn-primary" style={{ cursor: uploading ? 'wait' : 'pointer', margin: 0 }}>
            {uploading ? '正在解析…' : '📎 选择文件（可多选）'}
            <input type="file" multiple accept=".docx,.pdf,.pptx,.txt,.md,.csv,.json"
              style={{ display: 'none' }} onChange={onPick} disabled={uploading} />
          </label>

          {materials.length > 0 && (
            <ul style={{ margin: '10px 0 0', padding: 0, listStyle: 'none' }}>
              {materials.map((m) => (
                <li key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', fontSize: 13 }}>
                  <select value={m.kind} style={{ fontSize: 12 }}
                    onChange={(e) => persistMaterials(materials.map((x) => (x.id === m.id ? { ...x, kind: e.target.value } : x)))}>
                    {MATERIAL_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.fileName}>
                    {m.fileName}
                  </span>
                  <span className="v2-hint" style={{ fontSize: 11 }}>{KIND_HINT[m.kind] || ''} · {m.chars} 字</span>
                  <button className="yk-mini-btn" onClick={() => persistMaterials(materials.filter((x) => x.id !== m.id))}>移除</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 抽取 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>2. 提取课程语境档案</h3>
            <span className="v2-hint">AI 只做忠实提取，读不到的会留空让你补，不编造</span>
          </div>
          <button className="v2-btn v2-btn-primary" onClick={onExtract} disabled={busy || extracting || !materials.length}>
            {extracting ? '正在提取…（约 20-60 秒）' : '🔍 从文件提取'}
          </button>
        </div>

        {/* 校对 */}
        {context ? (
          <>
            {anchorCheck?.checked && anchorCheck.unverified?.length > 0 ? (
              <div className="v2-panel" style={{ background: '#fef3c7', border: '1px solid #f59e0b' }}>
                <div className="v2-panel-head">
                  <h3>⚠ 溯源提醒</h3>
                  <span className="v2-hint">
                    以下 {anchorCheck.unverified.length} 个章节名<b>在你上传的原文里找不到</b>，
                    可能是 AI 自己拟的，请核对后修正
                  </span>
                </div>
              </div>
            ) : null}

            <div className="v2-panel">
              <div className="v2-panel-head">
                <h3>3. 校对章节骨架</h3>
                <span className="v2-hint">共 {(context.chapters || []).length} 章 · 篇名会直接用于教学进度表</span>
              </div>
              {(context.chapters || []).length === 0 ? (
                <p className="v2-hint">没提取到章节——可能素材里没有章节表，请在「① 教学进度表」阶段手工补。</p>
              ) : (
                <table className="v2-table" style={{ width: '100%' }}>
                  <thead>
                    <tr><th style={{ width: 60 }}>章</th><th>章节名（篇名）</th><th style={{ width: 80 }}>学时</th><th style={{ width: '32%' }}>原文出处</th></tr>
                  </thead>
                  <tbody>
                    {(context.chapters || []).map((c, i) => {
                      const suspect = unverifiedTitles.has(c.title);
                      const low = c._evidence?.confidence === 'low';
                      return (
                        <tr key={i} style={suspect ? { background: '#fffbeb' } : undefined}>
                          <td><input value={c.no || ''} style={{ width: 50 }} onChange={(e) => patchChapter(i, 'no', e.target.value)} /></td>
                          <td>
                            <input
                              value={c.title || ''}
                              style={{ width: '100%', border: suspect ? '1px solid #f59e0b' : undefined }}
                              placeholder="素材里没读到篇名——请按课标补填"
                              onChange={(e) => patchChapter(i, 'title', e.target.value)}
                            />
                            {suspect ? <span style={{ fontSize: 11, color: '#b45309' }}>⚠ 原文中未找到，疑似 AI 自拟</span> : null}
                          </td>
                          <td>
                            <input type="number" value={c.hours ?? ''} style={{ width: 64 }}
                              onChange={(e) => patchChapter(i, 'hours', e.target.value === '' ? null : Number(e.target.value))} />
                          </td>
                          <td style={{ fontSize: 11, color: '#64748b' }}>
                            {c._evidence?.quote
                              ? <span title={c._evidence.quote}>「{String(c._evidence.quote).slice(0, 28)}…」<br />—— {c._evidence.sourceKind}{low ? ' · 低置信' : ''}</span>
                              : <span style={{ color: '#b45309' }}>无出处（老师手填或 AI 未给）</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* 专业定位 */}
            <div className="v2-panel">
              <div className="v2-panel-head"><h3>4. 专业定位</h3><span className="v2-hint">来自人才培养方案 / 专业教学进程表</span></div>
              <ul className="v2-bullet-list">
                <li>专业：{context.programContext?.majorName || <em>未读到</em>} · {context.programContext?.level || ''} · {context.programContext?.courseRole || ''}</li>
                <li>先修课程：{(context.programContext?.prerequisiteCourses || []).join('、') || <em>未读到</em>}</li>
                <li>后续课程：{(context.programContext?.followUpCourses || []).join('、') || <em>未读到</em>}</li>
                <li>面向岗位：{(context.programContext?.supportedJobRoles || []).join('、') || <em>未读到</em>}</li>
                <li>总学时：{context.totalHours ?? <em>未读到</em>}（理论 {context.theoryHours ?? '—'} / 实践 {context.practiceHours ?? '—'}）</li>
              </ul>
            </div>

            {/* 冲突 + 待补 */}
            {(context.conflicts || []).length > 0 && (
              <div className="v2-panel" style={{ background: '#fef2f2', border: '1px solid #fca5a5' }}>
                <div className="v2-panel-head"><h3>⚠ 多份文件对不上</h3><span className="v2-hint">AI 已按权威度取值，请你确认</span></div>
                <ul className="v2-bullet-list">
                  {context.conflicts.map((c, i) => (
                    <li key={i}><strong>{c.field}</strong>：{c.values} → 采用 <strong>{c.adopted}</strong>（{c.reason}）</li>
                  ))}
                </ul>
              </div>
            )}
            {(context.unresolved || []).length > 0 && (
              <div className="v2-panel">
                <div className="v2-panel-head">
                  <h3>📝 需要你补充（{context.unresolved.length} 项）</h3>
                  <span className="v2-hint">素材里没写的，AI 留空了——这是正确行为，不是错误</span>
                </div>
                <ul className="v2-bullet-list">
                  {context.unresolved.map((u, i) => <li key={i}>{u.askTeacher || u.field}<span className="v2-hint">（{u.reason}）</span></li>)}
                </ul>
              </div>
            )}

            {/* 操作 */}
            <div className="v2-panel">
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="v2-btn" onClick={onSave} disabled={!dirty}>💾 保存校对结果</button>
                <button className="v2-btn v2-btn-primary" onClick={onConfirm} disabled={confirmed || dirty}>
                  {confirmed ? '✅ 已确认' : '确认并用于后续阶段'}
                </button>
                <span className="v2-hint">
                  {confirmed ? '后续「① 教学进度表」将直接采用这份档案的章节骨架' : '确认后，进度表的章节名会逐字采用上方内容'}
                </span>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
