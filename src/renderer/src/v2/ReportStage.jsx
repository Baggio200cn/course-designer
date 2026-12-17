/**
 * ReportStage — 教学实施报告阶段（驭课 Agent v4.3.3 8 阶段流程）
 *
 * 8 阶段的最终阶段，无下游解锁。
 *
 * UI 三视图：📝 文字预览 / ✏️ 编辑（含老师手填）/ { } JSON
 * 导出 4 格式：📄 Word / 📋 Markdown / 🌐 HTML / 📕 PDF
 *
 * 老师手填的关键区块：
 *   - implementationOutcomes（5 项实施成效）
 *   - reflectionAndImprovement（4 项反思改进）
 */
import React, {useState, useEffect, useRef } from 'react';
import useTeacherUnderstanding from './useTeacherUnderstanding';
import AssistantStatusAvatar from './AssistantStatusAvatar';
import ArtifactPanel from './ArtifactPanel';
// v4.3.3 新版 · 报告最大化预览
import { PreviewFullscreen, PreviewFullscreenToggle } from './PreviewFullscreen';

const OUTCOME_LABELS = {
  studentEngagement: '学生参与度',
  workCompletion: '作品完成度',
  skillTransfer: '技能迁移',
  industryAlignment: '行业对接',
  ideologicalImpact: '思政育人',
};

const REFLECTION_LABELS = {
  achievements: '主要成效',
  issues: '存在问题',
  improvements: '改进措施',
  futurePlans: '未来规划',
};

function arr(v) { return Array.isArray(v) ? v : []; }
function arrToText(v) { return Array.isArray(v) ? v.join('\n') : ''; }
function textToArr(t) { return String(t || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean); }

// 2026-08-21 老师建议：实施数据可上传截图/文本文件作证据，汇总进报告（文本走统一解析链，截图尽力 OCR）
import { readFileToText, IMG_EXT } from './file-ingest';

const reportLabels={
  courseName:'课程',school:'学校',teacher:'教师',academicYear:'学年',semester:'学期',teachingObjectives:'教学目标',
  skill:'技能',knowledge:'知识',emotion:'素养',keyPointsAndDifficulties:'教学重难点',keyPoints:'重点',
  difficulties:'难点',preInClassPostFlow:'教学流程',preClass:'课前',inClassPhases:'课中',postClass:'课后',
  teachingMethods:'教学方法',overallArrangement:'总体安排',informatization:'信息化',platform:'平台',
  purpose:'用途',tools:'工具',microVideoUsage:'微课应用',phase:'环节',name:'名称',content:'内容',time:'时长',
};
function reportChanges(before,after,where='报告'){
  if(before===after)return [];
  if((before&&typeof before==='object')||(after&&typeof after==='object')){
    const left=before&&typeof before==='object'?before:{};
    const right=after&&typeof after==='object'?after:{};
    const keys=[...new Set([...Object.keys(left),...Object.keys(right)])];
    const rows=keys.filter(k=>!k.startsWith('_')&&k!=='dossier').flatMap((k,i)=>
      reportChanges(left[k],right[k],where+' · '+(reportLabels[k]||('第 '+(i+1)+' 项'))));
    if(before&&typeof before!=='object')rows.unshift({where,before});
    if(after&&typeof after!=='object')rows.push({where,after});
    return rows;
  }
  return [{where,before,after}];
}
export default function ReportStage(props){
  return <ReportWorkspace key={props.selectedNotebookId} {...props}/>;
}
function ReportWorkspace({
  selectedNotebookId,   // 2026-08-07：实施数据录入需要（存到 notebook.implementationData）
  reportState,
  setReportState,
  assistantStatus,
  busy,
  handleGenerateReport,
  handleSaveReport,
  handleConfirmReport,
  handleExportReport,    // 新：(format: 'word'|'markdown'|'html'|'pdf') => void
  artifacts,
  dt,
  api,
  courseName,
  onRegisterActions,   // 批 4：外壳的「让 AI 改」
}) {
  const report = reportState.report || null;
  // 2026-08-22 老师「先输出 html，在上面编辑，确认后刷新，再出 word/pdf」：
  //   版式预览设为默认视图；编辑发生在**应用内**的版式上（改动写回数据库），
  //   而不是在导出的静态 HTML 文件里改（那样改动回不来，之后导 Word/PDF 会全丢）。
  const [viewMode, setViewMode] = useState('layout');   // layout | preview | edit | json
  // v4.3.3 新版：报告最大化预览
  const [previewFs, setPreviewFs] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingFormat, setExportingFormat] = useState(null);
  // ── 版式预览（可就地编辑）──────────────────────────────────────────
  const [layoutHtml, setLayoutHtml] = useState('');
  const [layoutLoading, setLayoutLoading] = useState(false);
  const [layoutErr, setLayoutErr] = useState('');
  const loadLayout = React.useCallback(async () => {
    if (!selectedNotebookId || !report || typeof api?.reportPreviewHtmlV2 !== 'function') return;
    setLayoutLoading(true); setLayoutErr('');
    try {
      // F89：应用内 iframe 预览同样分运行时——Web 版走 /files 端点，桌面版仍用 local-img://。
      //   __YUKE_WEB__ 由 server.js 注入，是判断"我在浏览器里"的唯一可靠标志。
      const web = (typeof window !== 'undefined' && window.__YUKE_WEB__) || null;
      const r = await api.reportPreviewHtmlV2({
        notebookId: selectedNotebookId, content: report, editable: true,
        ...(web ? { mediaMode: 'http', filesBase: String(web.base || '') + '/files' } : {}),
      });
      if (r?.success) setLayoutHtml(r.data.html || '');
      else { setLayoutErr(r?.error || '未知错误'); setLayoutHtml(''); }
    } catch (e) { setLayoutErr(e.message); setLayoutHtml(''); }
    finally { setLayoutLoading(false); }
  }, [selectedNotebookId, report, api]);
  useEffect(() => { if (viewMode === 'layout') loadLayout(); /* eslint-disable-next-line */ }, [viewMode, selectedNotebookId]);
  // 2026-08-21 报告 2.0：AI 讨论修改（精修）
  const [chatInstruction, setChatInstruction] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [chatReceipt, setChatReceipt] = useState('');
  const [proposal,setProposal]=useState(null);
  const current=useRef(null);
  const dialogue=useTeacherUnderstanding(api,{notebookId:selectedNotebookId,stage:'report'},
    [reportState.artifactId,reportState.version,report],chatInstruction,setChatInstruction);
  current.current=report;
  useEffect(()=>{current.current=report;return ()=>{current.current=null;};},[report]);
  const doChatPatch = async arg => {
    const instruction = (typeof arg==='string'?arg:chatInstruction).trim();
    if(!instruction||!report||chatBusy||dialogue.working)return;
    setChatReceipt('');setProposal(null);
    const {dossier,_dossier,...summaryContext}=report;
    await dialogue.review(instruction,summaryContext,async summary=>{
      if(current.current!==report)return;
      setChatBusy(true);
      try{
        const r=await api.reportChatPatchV2({notebookId:selectedNotebookId,artifactId:reportState.artifactId,
          expectedRevision:reportState.version,instruction:instruction+'\n已确认的理解：'+summary,currentReport:report});
        if(current.current!==report){setChatReceipt('正在查看的报告已改变，旧候选没有套用。');return;}
        if(!r?.success||!r.data?.report)throw Error(r?.error||'未取得报告候选。');
        const rows=reportChanges(report,r.data.report);
        if(!rows.length)throw Error('没有检测到正文变动，原报告已保留。');
        setProposal({before:report,after:r.data.report,rows});
      }catch(error){setChatReceipt(error.message);}
      finally{setChatBusy(false);}
    });
  };
  useEffect(()=>{
    if(typeof onRegisterActions==='function')onRegisterActions({chat:async text=>{
      if(!report)throw Error('报告尚未生成。');
      await doChatPatch(text);
      return '请在实施报告中核对本轮回复与修改对照。';
    }});
  });
  const offered=proposal&&proposal.before===report;
  function adoptProposal(){
    if(!offered||current.current!==report)return;
    setReportState(prev=>prev.report===report?{...prev,report:proposal.after,confirmed:false}:prev);
    setDirty(true);setProposal(null);setViewMode('preview');setChatReceipt('候选已放入编辑区。保存后才能交接。');
  }

  useEffect(() => { setDirty(false); }, [reportState.artifactId]);

  const upstreamCount = report?._stats?.upstreamCount ?? 0;
  const fillProgress = report?._stats?.teacherFillProgress || { filled: 0, totalSlots: 9, ratio: 0 };
  const outcomes = report?.implementationOutcomes || {};
  const reflection = report?.reflectionAndImprovement || {};

  // 编辑通用函数（路径式更新）
  const updatePath = (path, value) => {
    setDirty(true);
    setReportState((prev) => {
      const r = JSON.parse(JSON.stringify(prev.report || {}));
      const segs = path.split('.');
      let cursor = r;
      for (let i = 0; i < segs.length - 1; i++) {
        if (!cursor[segs[i]]) cursor[segs[i]] = {};
        cursor = cursor[segs[i]];
      }
      cursor[segs[segs.length - 1]] = value;
      return { ...prev, report: r };
    });
  };

  // 版式预览里的就地编辑：iframe 失焦 → postMessage → 写进报告对象（与表单编辑同一条 updatePath）
  const updatePathRef = useRef(updatePath);
  updatePathRef.current = updatePath;
  useEffect(() => {
    const onMsg = (ev) => {
      const m = ev && ev.data;
      if (!m || m.type !== 'yk-report-edit' || !m.field) return;
      updatePathRef.current(m.field, m.kind === 'list' ? (Array.isArray(m.value) ? m.value : []) : String(m.value == null ? '' : m.value));
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const updateOutcome = (key, field, value) => updatePath(`implementationOutcomes.${key}.${field}`, value);
  const updateReflection = (key, value) => updatePath(`reflectionAndImprovement.${key}`, textToArr(value));

  const onSave = async () => {
    if (!report) return false;
    setSaving(true);
    try {
      // v4.3.3 codex 复审（2026-05-31）：只在保存成功时清 dirty，并把成功与否返回给导出守卫。
      const ok = await handleSaveReport(reportState);
      if (ok) setDirty(false);
      return ok;
    } finally { setSaving(false); }
  };

  const onExport = async (format) => {
    // v4.3.3 导出守卫（老师测试 2026-05-30）：有未保存改动时先提示保存，
    //   避免导出"上次保存版"（不含新改动）——这是老师误以为"内容丢了"的根源。
    //   导出读的是 DB 里最新已保存的报告，先 onSave 落库再导出，保证导出=当前编辑内容。
    let reference=reportState;
    if (dirty) {
      const ok = window.confirm(
        '当前有未保存修改。导出读取的是"上次保存版"，不含这些新改动。\n\n' +
        '点"确定"先保存再导出（推荐）；点"取消"放弃本次导出。'
      );
      if (!ok) return;
      // v4.3.3 codex 复审（2026-05-31）：保存失败则保持 dirty 并中止导出，绝不导出"上次保存版"。
      const saved = await onSave();
      if(saved?.version)reference=saved;
      if (!saved) { window.alert('保存失败，已中止导出。请检查后重试。'); return; }
    }
    setExportingFormat(format);
    try {
      await handleExportReport(format,reference);
    } finally {
      setExportingFormat(null);
    }
  };

  // ══ 2026-08-07（D 项）实施数据录入 ════════════════════════════════════
  //   2026-08-21：字段小组件——键入状态本地化，失焦才提交回父级（打字不经过 570 行大组件）
  const ImplFields = React.useMemo(() => React.memo(function ImplFields({ fields, initial, onCommit }) {
    const [draft, setDraft] = React.useState(() => ({ ...(initial || {}) }));
    return (
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {fields.map(([k, label, ph]) => (
          <div key={k}>
            <div style={{ fontSize: 12, color: '#475569', marginBottom: 2 }}>{label}</div>
            <input type="text" value={draft[k] || ''} placeholder={ph}
              onChange={(e) => { const v = e.target.value; setDraft((d) => ({ ...d, [k]: v })); }}
              onBlur={() => onCommit(k, draft[k] || '')}
              style={{ width: '100%', boxSizing: 'border-box', padding: '5px 8px', fontSize: 13, border: '1px solid #cfd8e3', borderRadius: 6 }} />
          </div>
        ))}
      </div>
    );
  }), []);
  //   报告「教学效果」的唯一合法来源。国赛获奖报告常见失分点第一条就是
  //   "教学效果无具体数据对比"——但这些数据只存在于课程跑完之后，
  //   任何素材里都没有，必须老师手填。全部可空：空 = 还没实施，
  //   报告相应留空，绝不让 AI 用"预计/有望"编成效。
  const IMPL_FIELDS = [
    ['attendanceRate', '出勤率', '如：平均 95%'],
    ['homeworkRate', '作业提交率', '如：87%'],
    ['quizAvg', '测验平均分', '如：82 分'],
    ['passRate', '及格率', '如：96%'],
    ['excellentRate', '优秀率', '如：31%'],
    ['practiceCompletion', '实训作品完成度', '如：23/23 组全部提交'],
    ['preToPost', '前测→后测对比', '如：前测均分 61 → 后测 82'],
    ['typicalCase', '典型学生案例', '如：某生作品获校级展示'],
  ];
  const [implData, setImplData] = React.useState(null);
  const [implSaved, setImplSaved] = React.useState('');
  const [implStamp, setImplStamp] = React.useState(0);   // 外部整体载入时 +1，强制字段子组件重挂载
  // 2026-08-21 老师「空白处填写不了」：① effect 依赖里去掉 api 引用（父级每次重渲染都可能
  //   触发重新拉库→把刚打的字覆盖掉）；② 只在切换笔记本时载入一次（首载保护）；
  //   ③ 字段改为本地草稿+失焦提交的小组件（与讲稿基础信息同款），打字不经过大组件状态。
  React.useEffect(() => {
    if (!selectedNotebookId || typeof api?.getNotebookById !== 'function') { setImplData({}); return; }
    let alive = true;
    api.getNotebookById(selectedNotebookId).then((r) => {
      if (!alive) return;
      setImplData((r?.success && r.data && r.data.implementationData) || {});
      setImplStamp((s) => s + 1);
    }).catch(() => { if (alive) setImplData({}); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNotebookId]);
  const saveImpl = async () => {
    const r = await api.saveImplementationDataV2({ notebookId: selectedNotebookId, data: implData || {} });
    setImplSaved(r?.success ? '✅ 已保存 —— 重新生成报告后生效' : ('保存失败：' + (r?.error || '未知')));
  };
  // ── F88（2026-08-29 老师「我忘记点那个确认保存按钮了」）──────────────────────
  //   老师填完 8 项实施数据直接去生成报告，数字全丢——因为这些字段只写进组件 state，
  //   要再点一次「💾 保存实施数据」才落库，而系统对"填了没存"零提示。
  //   同一类病 F74 已在讲稿基础信息上治过（onCommit 即自动落库），报告阶段漏了。
  //   ⚠ 必须传合并后的 next 本体，不能在这里读 implData —— setState 是异步的，
  //     读到的是上一版，会把刚填的那格写丢（F77b 踩过的同一个 React 闭包陷阱）。
  const autoSaveImpl = async (next) => {
    if (!selectedNotebookId || typeof api?.saveImplementationDataV2 !== 'function') return;
    try {
      const r = await api.saveImplementationDataV2({ notebookId: selectedNotebookId, data: next || {} });
      setImplSaved(r?.success ? '✅ 已自动保存' : ('⚠ 自动保存失败：' + (r?.error || '未知') + ' —— 请点下方「💾 保存实施数据」重试'));
    } catch (e) {
      setImplSaved('⚠ 自动保存失败：' + (e?.message || '请求异常') + ' —— 请点下方「💾 保存实施数据」重试');
    }
  };
  const implFilled = IMPL_FIELDS.filter(([k]) => String((implData || {})[k] || '').trim()).length;
  // 2026-08-21 实证材料上传/移除
  const [evidenceNote, setEvidenceNote] = React.useState('');
  const [evidenceBusy, setEvidenceBusy] = React.useState('');
  const fileToBase64 = (file) => new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result || '')); fr.onerror = reject; fr.readAsDataURL(file); });
  const onUploadEvidence = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !selectedNotebookId) return;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const ext = String(f.name.split('.').pop() || '').toLowerCase();
      setEvidenceBusy(`正在处理 ${i + 1}/${files.length}：${f.name}…`);
      try {
        let payload;
        if (IMG_EXT.includes(ext)) {
          const base64 = await fileToBase64(f);
          let ocr = '';
          try { const r = await readFileToText(f, api, { maxChars: 6000 }); if (r?.ok) ocr = String(r.text || ''); } catch (_) { ocr = ''; }
          payload = { kind: 'image', base64, text: ocr };
        } else {
          const r = await readFileToText(f, api, { maxChars: 20000 });
          if (!r?.ok) { window.alert(`「${f.name}」解析失败：${r?.error || '不支持的格式'}`); continue; }
          payload = { kind: 'text', text: String(r.text || '') };
        }
        const res = await api.reportAttachEvidenceV2({ notebookId: selectedNotebookId, name: f.name, note: evidenceNote.trim(), ...payload });
        if (!res?.success) { window.alert(`「${f.name}」上传失败：${res?.error || '未知'}`); continue; }
        setImplData((prev) => ({ ...(prev || {}), attachments: res.data.implementationData?.attachments || [] }));
      } catch (err) {
        window.alert(`「${f.name}」处理异常：${err.message}`);
      }
    }
    setEvidenceBusy('');
    setEvidenceNote('');
    setImplSaved('✅ 实证材料已存入课程库 08-教学实施报告/证据 —— 重新生成报告后进入"教学效果"');
  };
  const onRemoveEvidence = async (a) => {
    if (!window.confirm(`移除「${a.name}」？文件会移到证据目录的 _removed 子目录（不会丢）。`)) return;
    const res = await api.reportRemoveEvidenceV2({ notebookId: selectedNotebookId, id: a.id });
    if (!res?.success) { window.alert(`移除失败：${res?.error || '未知'}`); return; }
    setImplData((prev) => ({ ...(prev || {}), attachments: res.data.implementationData?.attachments || [] }));
  };

  return (
    <section className="v2-stage-layout">
      <div className="v2-stage-center">
        {/* 2026-08-07（D 项）实施数据录入——排在最前：先填真实数据，再生成报告 */}
        <div className="v2-panel" style={{ border: '1px solid #FDBA74', background: '#FFFBEB' }}>
          <div className="v2-panel-head">
            <h3>📊 课程实施数据（老师手填 · 报告"教学效果"唯一来源）</h3>
            <span className="v2-hint">
              已填 {implFilled}/8 项 · 没实施完就留空——报告会如实标"待补"，绝不编数字
            </span>
          </div>
          <ImplFields
            key={`${selectedNotebookId || 0}:${implStamp}`}
            fields={IMPL_FIELDS}
            initial={implData || {}}
            onCommit={(k, v) => {
              setImplSaved('');
              const next = { ...(implData || {}), [k]: v };
              setImplData(next);
              autoSaveImpl(next);   // F88：失焦即落库，不再依赖老师记得点保存
            }}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
            <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={saveImpl} disabled={!selectedNotebookId}>💾 保存实施数据</button>
            {implSaved ? <span style={{ fontSize: 12, color: implSaved.indexOf('✅') === 0 ? '#047857' : '#B91C1C' }}>{implSaved}</span> : null}
          </div>

          {/* 2026-08-21 证据附件：截图（学习通后台/成绩单/作品照片）或文本文件（成绩表/问卷导出），
              落盘到课程库 08-实施报告/证据；文本自动提取正文、截图尽力 OCR——AI 只许逐字引用，不推算 */}
          <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px dashed #FDBA74' }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#9A3412', marginBottom: 4 }}>📎 实证材料（可上传截图或文本文件，汇总进报告"教学效果"）</div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input type="file" multiple accept=".png,.jpg,.jpeg,.webp,.txt,.md,.csv,.json,.docx,.pdf,.xlsx,.xls"
                onChange={onUploadEvidence} disabled={evidenceBusy || !selectedNotebookId} style={{ fontSize: 12 }} />
              <input type="text" value={evidenceNote} onChange={(e) => setEvidenceNote(e.target.value)} placeholder="备注（选填，如：学习通期末成绩导出）" style={{ flex: 1, minWidth: 220, fontSize: 12 }} />
              {evidenceBusy ? <span className="v2-hint">{evidenceBusy}</span> : null}
            </div>
            {(implData?.attachments || []).length ? (
              <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12 }}>
                {(implData.attachments || []).map((a) => (
                  <li key={a.id} style={{ marginBottom: 3 }}>
                    <span style={{ display: 'inline-block', fontSize: 10, padding: '0 5px', borderRadius: 3, background: a.kind === 'image' ? '#DBEAFE' : '#DCFCE7', marginRight: 6 }}>{a.kind === 'image' ? '截图' : '文本'}</span>
                    {a.name}{a.note ? <span style={{ color: '#64748b' }}>　· {a.note}</span> : null}
                    {a.excerpt ? <span style={{ color: '#64748b' }}>　· 已提取 {String(a.excerpt).length} 字{a.kind === 'image' ? '（OCR）' : ''}</span> : null}
                    <button className="yk-mini-btn" style={{ marginLeft: 8 }} onClick={() => onRemoveEvidence(a)}>移除</button>
                  </li>
                ))}
              </ul>
            ) : <p className="v2-hint" style={{ margin: '6px 0 0', fontSize: 12 }}>还没有实证材料。建议上传：考勤/成绩后台截图、学生作品照片、问卷或成绩表导出文件——HTML 报告会做证据画廊，Word/PDF 附清单与摘录。</p>}
          </div>
        </div>

        {/* 顶部操作面板 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>教学实施报告（最终阶段）</h3>
            <span className="v2-hint">AI 自动汇总上游全部环节 + 老师手填 9 项 + 4 格式导出</span>
          </div>
          <div className="v2-status-box">
            <span>助手状态</span>
            <AssistantStatusAvatar stage="report" status={assistantStatus} />
          </div>
          <div className="v2-inline-actions v2-field-top-gap">
            <button className="v2-btn v2-btn-primary" onClick={handleGenerateReport} disabled={busy}>
              {report ? '重新生成（汇总区）' : '基于上游全部环节生成报告'}
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={onSave} disabled={saving || !report}>
              {saving ? '⏳ 保存中…' : (dirty ? '💾 保存修改' : '✓ 已保存')}
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={handleConfirmReport} disabled={!reportState.artifactId || dirty || saving || offered || dialogue.working || chatBusy}>
              {reportState.confirmed ? '✓ 已归档' : '确认（归档）'}
            </button>
          </div>

          {/* 4 格式导出按钮组 */}
          {report ? (
            <div style={{
              marginTop: 12, padding: 10,
              background: '#f0f9ff', border: '1px solid #93c5fd', borderRadius: 6,
            }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#1e3a8a', marginBottom: 8 }}>
                📤 导出报告 —— 建议顺序：先在「🌐 版式预览·可改」里改定 → 保存并刷新 → 再导 Word / PDF
              </div>
              <div style={{ fontSize: 12, color: '#3730A3', marginBottom: 8 }}>
                ✍️ 「反思与改进」「实施成效」的空格不用下载编辑：在「🌐 版式预览·可改」里<b>直接点格子填写</b>（虚线框都可编辑，回车加一条）→ 保存并刷新 → 再导出，HTML/Word/PDF 里就带上你的填写。
              </div>
              <div className="v2-inline-actions">
                <button
                  className="v2-btn v2-btn-secondary"
                  onClick={() => onExport('html')}
                  disabled={exportingFormat !== null || !reportState.artifactId}
                >{exportingFormat === 'html' ? '⏳ 生成中…' : '🌐 HTML (.html) · 互动版'}</button>
                <button
                  className="v2-btn v2-btn-secondary"
                  onClick={() => onExport('word')}
                  disabled={exportingFormat !== null || !reportState.artifactId}
                >{exportingFormat === 'word' ? '⏳ 生成中…' : '📄 Word (.docx)'}</button>
                <button
                  className="v2-btn v2-btn-secondary"
                  onClick={() => onExport('pdf')}
                  disabled={exportingFormat !== null || !reportState.artifactId}
                >{exportingFormat === 'pdf' ? '⏳ 生成中…' : '📕 PDF (.pdf)'}</button>
                <button
                  className="v2-btn v2-btn-secondary"
                  onClick={() => onExport('markdown')}
                  disabled={exportingFormat !== null || !reportState.artifactId}
                >{exportingFormat === 'markdown' ? '⏳ 生成中…' : '📋 Markdown (.md)'}</button>
              </div>
              <div style={{ marginTop: 6, fontSize: 11, color: '#64748b' }}>
                * 三种格式都从**同一份已保存的报告数据**生成，内容必然一致。导出的 HTML 是干净的只读版（改它不会回到系统）——要改请回「版式预览·可改」。<br />
                * 导出前先"💾 保存修改"；HTML 为互动版（导航/矩阵点击示例/动画），PDF 由同一版式打印。
              </div>
            </div>
          ) : null}

          {/* 2026-08-21 报告 2.0：AI 讨论修改（精修）+ 课程成果档案一览 */}
          {report ? (
            <div style={{ marginTop: 12, padding: 10, background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 6 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: '#0f172a', marginBottom: 6 }}>💬 和 AI 讨论修改报告</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input style={{ flex: 1 }} value={chatInstruction} onChange={(e) => setChatInstruction(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !chatBusy) doChatPatch(); }}
                  placeholder="例如：特色部分突出素材直连与引用锚点 / 第二章再精炼一点 / 框架解读改成面向评委的口吻" disabled={chatBusy} />
                <button className="v2-btn v2-btn-primary" onClick={doChatPatch} disabled={chatBusy || dialogue.working || !chatInstruction.trim()}>{chatBusy ? '正在起草…' : '发送'}</button>
              </div>
              {dialogue.transcript}{dialogue.output}
              {offered && <section aria-label="报告修改对照">
                <h4>本轮修改对照 · 尚未采用</h4>
                {proposal.rows.map(({where,before,after},i)=><div key={i}>
                  <strong>{where}</strong><p>原文　{String(before??'未填写')}</p><p>拟改　{String(after??'删除')}</p>
                </div>)}
                <button disabled={saving||chatBusy} onClick={adoptProposal}>采用到编辑区</button>
                <button onClick={()=>setProposal(null)}>保留原稿</button>
              </section>}
              {chatReceipt ? <p className="v2-hint" style={{ marginTop: 6 }}>{chatReceipt}</p> : null}
              {report.dossier ? (
                <div style={{ marginTop: 10, fontSize: 12, color: '#334155' }}>
                  <b>课程成果档案：</b>{(report.dossier.lessons || []).length} 节 · 产物矩阵 {report.dossier.completeness?.generated}/{report.dossier.completeness?.total} 已生成、{report.dossier.completeness?.confirmed} 已确认、{report.dossier.completeness?.reviewOk} 质检通过 ·
                  课件 {report.dossier.stageStats?.ppt?.pages} 页（配图 {report.dossier.stageStats?.ppt?.imageRate}%）· 讲稿口播 {report.dossier.stageStats?.lecture?.narrationCharsTotal} 字 · 引用锚点 {report.dossier.stageStats?.lecture?.citations} 处 · 测验 {report.dossier.stageStats?.quiz?.questions} 题 · 作业 {report.dossier.stageStats?.homework?.tasks} 项 · 微课 {report.dossier.stageStats?.video?.shots} 分镜
                  <span style={{ color: '#64748b' }}>（这些真实指标会进入"特色与反思"章与 HTML 矩阵/示例；重新生成报告会刷新）</span>
                </div>
              ) : (
                <p className="v2-hint" style={{ marginTop: 8 }}>当前报告是旧版（无课程成果档案）——点「重新生成」即得 2.0 版（框架图/环节展示/特色章/互动 HTML）。</p>
              )}
            </div>
          ) : null}
        </div>

        {/* 概览统计 */}
        <div className="v2-stage-banner stage-report">
          <div className="v2-stage-banner-copy">
            <span>报告概览</span>
            <strong>{report?.courseName || courseName || '本课程'}</strong>
            <p>上游 artifact {upstreamCount}/7 · 老师手填 {fillProgress.filled}/{fillProgress.totalSlots}</p>
          </div>
          <div className="v2-metric-grid">
            <div className="v2-metric-card"><span>已生成</span><strong>{report ? '是' : '否'}</strong></div>
            <div className="v2-metric-card"><span>填写进度</span><strong>{Math.round((fillProgress.ratio || 0) * 100)}%</strong></div>
            <div className="v2-metric-card"><span>已确认</span><strong>{reportState.confirmed ? '是' : '否'}</strong></div>
          </div>
        </div>

        {/* 三视图切换 */}
        {report ? (
          <div className="v2-panel">
            <div className="v2-panel-head">
              <h3>报告内容</h3>
              <div className="v2-inline-actions">
                {/* F87b（2026-08-29 老师「版式预览，直接就放大看，把2个功能合在一起」）：
                    原来要点两次——先「版式预览」再「⛶ 放大看」。版式预览本来就是给老师
                    通读排版用的，小窗看不清，合成一次点击直接进大视图；关掉后仍回到内嵌版式。 */}
                <button
                  className={`v2-btn v2-btn-xs ${viewMode === 'layout' ? 'v2-btn-primary' : 'v2-btn-secondary'}`}
                  onClick={() => { setViewMode('layout'); setPreviewFs(true); }}
                  title="按最终版式全屏显示，虚线处可直接改；改完在大页里点「保存并刷新」，再导 Word/PDF"
                >🌐 版式预览·可改（大页）</button>
                <button
                  className={`v2-btn v2-btn-xs ${viewMode === 'preview' ? 'v2-btn-primary' : 'v2-btn-secondary'}`}
                  onClick={() => setViewMode('preview')}
                >📝 文字预览</button>
                <button
                  className={`v2-btn v2-btn-xs ${viewMode === 'edit' ? 'v2-btn-primary' : 'v2-btn-secondary'}`}
                  onClick={() => setViewMode('edit')}
                >✏️ 编辑（含手填）</button>
                <button
                  className={`v2-btn v2-btn-xs ${viewMode === 'json' ? 'v2-btn-primary' : 'v2-btn-secondary'}`}
                  onClick={() => setViewMode('json')}
                >{ } JSON</button>
                {/* v4.3.3 新版 · 报告最大化预览 */}
                {viewMode === 'preview' && (
                  <PreviewFullscreenToggle isFullscreen={previewFs} onToggle={setPreviewFs} />
                )}
              </div>
            </div>

            {viewMode === 'layout' && (
              <div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
                  <button className="v2-btn v2-btn-primary v2-btn-xs" onClick={async () => { const okSave = await onSave(); if (okSave !== false) await loadLayout(); }} disabled={saving || layoutLoading}>
                    {saving ? '⏳ 保存中…' : (layoutLoading ? '⏳ 刷新中…' : '💾 保存并刷新')}
                  </button>
                  <button className="v2-btn v2-btn-xs" onClick={loadLayout} disabled={layoutLoading}>↻ 只刷新（丢弃未保存改动）</button>
                  <span className="v2-hint" style={{ fontSize: 11 }}>
                    虚线处可直接改（回车加一条、清空即删）；血缘矩阵/KPI/知识图谱/覆盖矩阵/产物清单/证据画廊是系统按真实产物汇编的，锁定不可改。
                  </span>
                </div>
                {layoutErr ? <p style={{ fontSize: 12, color: '#dc2626' }}>版式预览失败：{layoutErr}</p> : null}
                {layoutLoading && !layoutHtml ? <p className="v2-hint">正在渲染版式…</p> : null}
                {layoutHtml ? (
                  <iframe
                    title="报告版式预览"
                    srcDoc={layoutHtml}
                    style={{ width: '100%', height: '72vh', border: '1px solid #E2E8F0', borderRadius: 6, background: '#fff' }}
                  />
                ) : null}
              </div>
            )}
            {viewMode === 'preview' && (
              <div className="v2-preview-enhanced">
                <ReportPreview report={report} />
              </div>
            )}
            {viewMode === 'edit'    && (
              <ReportEditor
                report={report}
                outcomes={outcomes}
                reflection={reflection}
                updatePath={updatePath}
                updateOutcome={updateOutcome}
                updateReflection={updateReflection}
              />
            )}
            {viewMode === 'json' && (
              <textarea
                className="v2-code"
                rows={22}
                value={JSON.stringify(report, null, 2)}
                onChange={(e) => {
                  setDirty(true);
                  try {
                    const parsed = JSON.parse(e.target.value);
                    setReportState((p) => ({ ...p, report: parsed }));
                  } catch {/* 忽略到下次粘贴/纠正 */}
                }}
              />
            )}

            {/* 底部状态条 */}
            <div style={{
              marginTop: 12, padding: 10,
              background: dirty ? '#fef3c7' : '#f0fdf4',
              border: `1px solid ${dirty ? '#f59e0b' : '#86efac'}`,
              borderRadius: 6,
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: dirty ? '#92400e' : '#166534' }}>
                {dirty ? '⚠ 有未保存修改' : '✓ 当前内容已保存'}
              </span>
              <button
                className="v2-btn v2-btn-primary"
                onClick={onSave}
                disabled={!dirty || saving}
              >{saving ? '⏳ 保存中…' : (dirty ? '💾 保存修改' : '✓ 已保存')}</button>
            </div>
          </div>
        ) : (
          <div className="v2-panel">
            <p className="v2-hint">尚未生成。点上方"基于上游全部环节生成报告"开始。</p>
          </div>
        )}
      </div>

      <div className="v2-stage-right">
        <div className="v2-panel">
          <div className="v2-panel-head"><h3>关键指标</h3></div>
          {report ? (
            <div className="v2-summary-box">
              <p><strong>课程：</strong>{report.courseName || '—'}</p>
              <p><strong>学校：</strong>{report.school || '—'}</p>
              <p><strong>学年/学期：</strong>{report.academicYear || '—'} / {report.term || '—'}</p>
              <p><strong>教师：</strong>{report.teacher || '—'}</p>
              <p><strong>上游 artifact：</strong>{upstreamCount}/7</p>
              <p><strong>老师手填：</strong>{fillProgress.filled}/{fillProgress.totalSlots}（{Math.round((fillProgress.ratio || 0) * 100)}%）</p>
              <p><strong>已归档：</strong>{reportState.confirmed ? '是 ⭐' : '否'}</p>
            </div>
          ) : <p className="v2-hint">尚未生成</p>}
        </div>

        <ArtifactPanel
          artifacts={artifacts}
          title="实施报告产物"
          hint="implementation_report / report_export_*"
          onOpenFile={(storagePath) => api.openResource?.(storagePath)}
          dt={dt}
        />
      </div>

      {/* v4.3.3 新版 · 报告最大化预览（撑满窗口 + 大字号 + 1.75 行距） */}
      {previewFs && report ? (
        <PreviewFullscreen
          title={`教学实施报告${viewMode === 'layout' ? '版式预览（可改）' : '预览'} · ${report.courseName || '本课程'}`}
          onClose={() => setPreviewFs(false)}
          /* F87c（2026-08-29 老师「在放大页上不能手动修改，不能保存」）：
             改是能改的（postMessage 监听挂在 window 上，全屏 iframe 一样能回传），
             但大页里没有任何保存入口——老师改完只能退出全屏再找按钮，等同于不能存。
             把「保存并刷新 / 只刷新」搬进全屏头部，改完就地存。 */
          extraHeader={viewMode === 'layout' && layoutHtml ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                className="v2-btn v2-btn-primary v2-btn-xs"
                onClick={async () => { const okSave = await onSave(); if (okSave !== false) await loadLayout(); }}
                disabled={saving || layoutLoading}
              >{saving ? '⏳ 保存中…' : (layoutLoading ? '⏳ 刷新中…' : '💾 保存并刷新')}</button>
              <button className="v2-btn v2-btn-xs" onClick={loadLayout} disabled={layoutLoading}>↻ 只刷新（丢弃未保存改动）</button>
              <span className="v2-hint" style={{ fontSize: 11 }}>虚线处可直接改（回车加一条、清空即删）；矩阵/KPI/图谱等系统汇编项锁定不可改。</span>
            </div>
          ) : null}
        >
          {viewMode === 'layout' && layoutHtml
            ? <iframe title="报告版式预览（全屏）" srcDoc={layoutHtml} style={{ width: '100%', height: '100%', minHeight: '80vh', border: 0, background: '#fff' }} />
            : <ReportPreview report={report} />}
        </PreviewFullscreen>
      ) : null}
    </section>
  );
}

/* ─────────────────────────────────────────────────────────
 * 文字预览（只读，给老师快速浏览整体）
 * ───────────────────────────────────────────────────────── */
// D9 同族清理（2026-07-14）：Section/List 原在 ReportPreview 函数体内定义。
// 预览区只读、暂无输入框，尚未造成打字 bug，但同一反模式（每次渲染生成新组件类型
// → 子树重挂载）——一并提升到模块级，与 SectionTitle/Field 同规矩。
const Section = ({ title, children }) => (
  <div style={{ marginBottom: 18 }}>
    <h4 style={{ fontSize: 14, color: '#374151', borderLeft: '3px solid #3b82f6', paddingLeft: 10, marginBottom: 8 }}>{title}</h4>
    <div style={{ paddingLeft: 13, fontSize: 13, lineHeight: 1.7, color: '#475569' }}>{children}</div>
  </div>
);
const List = ({ items, ordered }) => arr(items).length === 0
  ? <p style={{ color: '#9ca3af', fontStyle: 'italic' }}>（未填）</p>
  : ordered ? <ol style={{ paddingLeft: 18 }}>{arr(items).map((x, i) => <li key={i}>{x}</li>)}</ol>
            : <ul style={{ paddingLeft: 18 }}>{arr(items).map((x, i) => <li key={i}>{x}</li>)}</ul>;

function ReportPreview({ report }) {
  const obj = report.teachingObjectives || {};
  const kd = report.keyPointsAndDifficulties || {};
  const flow = report.preInClassPostFlow || {};
  const info = report.informatization || {};
  const outcomes = report.implementationOutcomes || {};
  const refl = report.reflectionAndImprovement || {};

  return (
    <div style={{ padding: 8 }}>
      <Section title="一、教学目标">
        {arr(obj.knowledge).length ? <><strong>知识目标</strong><List items={obj.knowledge} /></> : null}
        {arr(obj.skill).length     ? <><strong>技能目标</strong><List items={obj.skill} /></>     : null}
        {arr(obj.emotion).length   ? <><strong>素养目标</strong><List items={obj.emotion} /></>   : null}
      </Section>

      <Section title="二、教学重点与难点">
        {arr(kd.keyPoints).length ?    <><strong>教学重点</strong><List items={kd.keyPoints} /></> : null}
        {arr(kd.difficulties).length ? <><strong>教学难点</strong><List items={kd.difficulties} /></> : null}
      </Section>

      <Section title="三、教学方法">
        <ul style={{ paddingLeft: 18 }}>
          {arr(report.teachingMethods).map((m, i) => <li key={i}>{m.name}（{m.applicable || '通用'}）</li>)}
        </ul>
      </Section>

      {report.overallArrangement ? (
        <Section title="四、教学过程总体安排">
          <p>{report.overallArrangement}</p>
        </Section>
      ) : null}

      <Section title="五、课前-课中-课后实施流程">
        {flow.preClass?.tasks?.length ? <><strong>课前任务</strong><List items={flow.preClass.tasks} ordered /></> : null}
        {flow.preClass?.outcome ? <p>预期成果：{flow.preClass.outcome}</p> : null}
        {flow.inClassPhases?.length ? (
          <><strong>{flow.phaseMode === 'flexible' ? '课中（教学环节）' : '课中（5 段法）'}</strong>
          <ul style={{ paddingLeft: 18 }}>
            {flow.inClassPhases.map((ph, i) => <li key={i}><strong>{ph.phase}</strong>：{ph.highlight || '—'}</li>)}
          </ul></>
        ) : null}
        {flow.postClass?.homework?.length ? <><strong>课后任务</strong><List items={flow.postClass.homework} ordered /></> : null}
      </Section>

      <Section title="六、信息化手段">
        {info.platform ? <p>平台：{info.platform}</p> : null}
        {arr(info.tools).length ? <p>工具：{arr(info.tools).join('、')}</p> : null}
        {info.purpose ? <p>目的：{info.purpose}</p> : null}
      </Section>

      {report.microVideoUsage ? (
        <Section title="七、微课视频应用">
          <p>{report.microVideoUsage}</p>
        </Section>
      ) : null}

      <Section title="八、课堂教学实施成效（老师手填）">
        {Object.keys(OUTCOME_LABELS).map((k) => (
          <div key={k} style={{ background: 'white', border: '1px solid #e5e7eb', borderRadius: 6, padding: 10, marginBottom: 8 }}>
            <div style={{ fontWeight: 600, color: '#0ea5e9', marginBottom: 4 }}>{OUTCOME_LABELS[k]}</div>
            <div style={{ background: '#f0f9ff', padding: 6, borderRadius: 4, marginBottom: 4 }}>
              <strong>达成情况：</strong>{outcomes[k]?.achieved || <span style={{ color: '#9ca3af' }}>（未填）</span>}
            </div>
            <div style={{ background: '#fffbeb', padding: 6, borderRadius: 4 }}>
              <strong>支持证据：</strong>{outcomes[k]?.evidence || <span style={{ color: '#9ca3af' }}>（未填）</span>}
            </div>
          </div>
        ))}
      </Section>

      <Section title="九、反思与改进（老师手填）">
        {Object.keys(REFLECTION_LABELS).map((k) => (
          <div key={k} style={{ marginBottom: 8 }}>
            <strong>{REFLECTION_LABELS[k]}</strong>
            <List items={refl[k]} ordered />
          </div>
        ))}
      </Section>
    </div>
  );
}

/* ─────────────────────────────────────────────────────────
 * 编辑视图（含 AI 区编辑 + 老师手填）
 *
 * D9 修复（2026-07-14 老师真测）：SectionTitle / Field 原先定义在 ReportEditor
 * 函数体内——每次按键重渲染都会生成"新组件类型"，React 视为不同元素而把输入框
 * 整棵拆掉重建：焦点丢失、中文输入法组词被打断，表现为"AI 提炼区手改没反应"
 * （下方八·手填区因未包 Field 而幸免，九·反思区同样中招）。
 * 规则：小组件一律定义在模块级，禁止塞进父组件函数体内。
 * ───────────────────────────────────────────────────────── */
const SectionTitle = ({ children }) => (
  <h4 style={{ marginTop: 18, marginBottom: 10, fontSize: 14, color: '#374151', borderLeft: '3px solid #3b82f6', paddingLeft: 10 }}>{children}</h4>
);
const Field = ({ label, children, hint }) => (
  <div style={{ marginBottom: 10 }}>
    <label style={{ display: 'block', fontSize: 12, color: '#475569', fontWeight: 600, marginBottom: 4 }}>{label}{hint ? <span style={{ color: '#9ca3af', fontWeight: 'normal', marginLeft: 6 }}>{hint}</span> : null}</label>
    {children}
  </div>
);

function ReportEditor({ report, outcomes, reflection, updatePath, updateOutcome, updateReflection }) {
  const obj = report.teachingObjectives || {};
  const kd = report.keyPointsAndDifficulties || {};


  return (
    <div style={{ padding: 8 }}>
      <SectionTitle>① 基础信息（AI 提炼，可手改）</SectionTitle>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Field label="课程名称"><input value={report.courseName || ''} onChange={(e) => updatePath('courseName', e.target.value)} /></Field>
        <Field label="学校"><input value={report.school || ''} onChange={(e) => updatePath('school', e.target.value)} /></Field>
        <Field label="学年"><input value={report.academicYear || ''} onChange={(e) => updatePath('academicYear', e.target.value)} /></Field>
        <Field label="学期"><input value={report.term || ''} onChange={(e) => updatePath('term', e.target.value)} /></Field>
        <Field label="教师"><input value={report.teacher || ''} onChange={(e) => updatePath('teacher', e.target.value)} /></Field>
      </div>

      <SectionTitle>② 教学目标（每行一条）</SectionTitle>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
        <Field label="知识目标"><textarea rows={4} value={arrToText(obj.knowledge)} onChange={(e) => updatePath('teachingObjectives.knowledge', textToArr(e.target.value))} /></Field>
        <Field label="技能目标"><textarea rows={4} value={arrToText(obj.skill)}     onChange={(e) => updatePath('teachingObjectives.skill', textToArr(e.target.value))} /></Field>
        <Field label="素养目标"><textarea rows={4} value={arrToText(obj.emotion)}   onChange={(e) => updatePath('teachingObjectives.emotion', textToArr(e.target.value))} /></Field>
      </div>

      <SectionTitle>③ 教学重点与难点（每行一条）</SectionTitle>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <Field label="教学重点"><textarea rows={4} value={arrToText(kd.keyPoints)}    onChange={(e) => updatePath('keyPointsAndDifficulties.keyPoints', textToArr(e.target.value))} /></Field>
        <Field label="教学难点"><textarea rows={4} value={arrToText(kd.difficulties)} onChange={(e) => updatePath('keyPointsAndDifficulties.difficulties', textToArr(e.target.value))} /></Field>
      </div>

      <SectionTitle>④ 总体安排 / 信息化 / 微课视频应用</SectionTitle>
      <Field label="教学过程总体安排">
        <textarea rows={3} value={report.overallArrangement || ''} onChange={(e) => updatePath('overallArrangement', e.target.value)} />
      </Field>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
        <Field label="信息化平台"><input value={report.informatization?.platform || ''} onChange={(e) => updatePath('informatization.platform', e.target.value)} /></Field>
        <Field label="信息化工具（顿号分隔）"><input value={arr(report.informatization?.tools).join('、')} onChange={(e) => updatePath('informatization.tools', e.target.value.split(/[、,，]/).map((s) => s.trim()).filter(Boolean))} /></Field>
        <Field label="信息化目的"><input value={report.informatization?.purpose || ''} onChange={(e) => updatePath('informatization.purpose', e.target.value)} /></Field>
      </div>
      <Field label="微课视频应用说明">
        <textarea rows={2} value={report.microVideoUsage || ''} onChange={(e) => updatePath('microVideoUsage', e.target.value)} />
      </Field>

      {/* 老师手填区（关键） */}
      <div style={{ marginTop: 24, padding: 14, background: '#fff7ed', border: '2px solid #fdba74', borderRadius: 8 }}>
        <h4 style={{ marginTop: 0, fontSize: 14, color: '#9a3412' }}>📝 老师手填区（AI 不会替你写，必须课程结束后亲填）</h4>

        <h5 style={{ fontSize: 13, color: '#7c2d12', marginTop: 16, marginBottom: 8 }}>八、课堂教学实施成效（5 项）</h5>
        {Object.keys(OUTCOME_LABELS).map((key) => {
          const o = outcomes[key] || { achieved: '', evidence: '' };
          return (
            <div key={key} style={{ background: 'white', border: '1px solid #e5e7eb', borderRadius: 6, padding: 10, marginBottom: 8 }}>
              <strong style={{ color: '#0ea5e9', fontSize: 13 }}>{OUTCOME_LABELS[key]}</strong>
              <input
                placeholder="达成情况（例：95% 学生达标）"
                value={o.achieved || ''}
                onChange={(e) => updateOutcome(key, 'achieved', e.target.value)}
                style={{ marginTop: 6 }}
              />
              <textarea
                rows={2}
                placeholder="支持证据（例：出勤率 95%、作品评分均 80+）"
                value={o.evidence || ''}
                onChange={(e) => updateOutcome(key, 'evidence', e.target.value)}
                style={{ marginTop: 6 }}
              />
            </div>
          );
        })}

        <h5 style={{ fontSize: 13, color: '#7c2d12', marginTop: 16, marginBottom: 8 }}>九、反思与改进（4 项，每行一条）</h5>
        {Object.keys(REFLECTION_LABELS).map((key) => (
          <Field key={key} label={REFLECTION_LABELS[key]}>
            <textarea
              rows={3}
              placeholder={`${REFLECTION_LABELS[key]}（每行一条）`}
              value={arrToText(reflection[key])}
              onChange={(e) => updateReflection(key, e.target.value)}
            />
          </Field>
        ))}
      </div>
    </div>
  );
}
