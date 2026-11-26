/**
 * ScheduleStage — 教学进度表阶段（驭课 Agent v4.0.0 / Phase-9 C-1）
 *
 * 核心职责：
 *   - 起点阶段（无上游依赖）
 *   - AI 生成 6 列表格（周次/课时/章节/内容/方式/作业次数）
 *     （注：旧版列名"课次"已于 2026-05-15 按老师反馈改为"课时"，
 *      数据字段 schedule[].session 字段名保持不变以兼容下游）
 *   - 老师可视化预览 + 编辑 + 保存 + 确认（解锁 design）+ 导出 Word
 */
import React, { useState } from 'react';
import { scheduleFieldLabel } from './stage-helpers';   // 2026-09-26 B1
import NumInput from './NumInput';   // 2026-08-06：统一数字输入（禁滚轮改值 / 无 stepper）
import AssistantStatusAvatar from './AssistantStatusAvatar';
import ArtifactPanel from './ArtifactPanel';
import BlueprintAssistantPanel from './BlueprintAssistantPanel';
import BlueprintKnowledgePanel from './BlueprintKnowledgePanel';
import BlueprintDraftPanel from './BlueprintDraftPanel';
import WorkflowRole from './assistant/WorkflowRole';
// 老师反馈（2026-05-31）：进度表预览要像教学设计那样"完整文档式预览 + 可最大化"
import { PreviewFullscreen, PreviewFullscreenToggle } from './PreviewFullscreen';

export default function ScheduleStage({
  conversationActive = false,
  notebookId,
  scheduleState,
  setScheduleState,
  assistantStatus,
  busy,
  handleGenerateSchedule,
  handleSaveSchedule,
  handleConfirmSchedule,
  onStartFirstLesson,
  handleRepairScheduleAnchoring,   // 2026-08-06 硬门槛：按原始素材重排课次标题/篇名
  handleExportScheduleWord,
  artifacts,
  dt,
  api,
  courseName,
}) {
  const schedule = scheduleState.schedule || null;
  const rows = (schedule?.schedule || []);
  const header = schedule?.header || {};
  const evaluation = schedule?.evaluation || {};

  // 2026-05-15 v4.1.4：章节速览不能只列"一/二/三"，要带真实内容
  //   按 chapter 字段分组；忽略"（续）"行
  // F6 修复（2026-08-04 老师反馈）：**优先用 chapterTitle（老师课标里的篇名）**，
  //   仅当素材没有篇名时才回退"该章首行 content"（旧行为）并提示老师补填。
  //   事故原文：老师给了六个篇名（使命篇/问道篇/…），旧逻辑全丢弃、改用每章第一节课标题顶替。
  //   产出 [{key:'一', title:'使命篇：立规矩·负责任·建档案', firstContent:'…', count:3, hours:12}]
  const chapterGroups = (() => {
    const map = new Map();   // key=chapter raw（'一'）
    for (const r of rows) {
      const ch = String(r.chapter || '').trim();
      if (!ch) continue;
      // 把"（续）"统一归到上一非续章节
      if (/^[（(]续[）)]$/.test(ch)) {
        // 找最近一个非续 chapter
        const keys = Array.from(map.keys());
        const lastKey = keys[keys.length - 1];
        if (lastKey) {
          const g = map.get(lastKey);
          g.count += 1;
          g.hours += Number(r.hours) || 0;
        }
        continue;
      }
      if (!map.has(ch)) {
        map.set(ch, {
          key: ch,
          title: String(r.chapterTitle || '').trim(),     // F6：篇名（素材没有则为空）
          firstContent: String(r.content || '').trim(),
          count: 1,
          hours: Number(r.hours) || 0,
        });
      } else {
        const g = map.get(ch);
        g.count += 1;
        g.hours += Number(r.hours) || 0;
        if (!g.firstContent) g.firstContent = String(r.content || '').trim();
        if (!g.title) g.title = String(r.chapterTitle || '').trim();   // F6：同章任一行有篇名即采用
      }
    }
    return Array.from(map.values()).map((g) => ({
      ...g,
      // F6：篇名优先，回退首行内容（下游预览/导出共用此 label）
      label: g.title ? `${g.key} · ${g.title}` : (g.firstContent ? `${g.key} · ${g.firstContent}` : g.key),
    }));
  })();

  // F6：章节名就地补填——整章所有行的 chapterTitle 一起改（老师在速览里直接改，不用去翻表格）
  const [editingChapterKey, setEditingChapterKey] = useState(null);
  const [chapterTitleDraft, setChapterTitleDraft] = useState('');
  const applyChapterTitle = (chapterKey, nextTitle) => {
    const t = String(nextTitle || '').trim();
    setScheduleState((prev) => {
      if (!prev.schedule) return prev;
      const newRows = prev.schedule.schedule.map((r) => (
        String(r.chapter || '').trim() === chapterKey ? { ...r, chapterTitle: t } : r
      ));
      const newSchedule = { ...prev.schedule, schedule: newRows };
      return { ...prev, schedule: newSchedule, jsonText: JSON.stringify(newSchedule, null, 2), dirty: true };
    });
    setEditingChapterKey(null);
  };
  // 保留旧 chapters 给页头计数（兼容老逻辑）
  const chapters = chapterGroups.map((g) => g.key);
  const expCount = (schedule?.experimentTopics || []).length;

  // 显示模式：预览(只读) / 编辑 / JSON（老师反馈 2026-05-31 二轮：默认要干净的"只读预览"，不是一进来全是输入框）
  //   preview = 完整文档式只读预览（颜值担当）；edit = 整行可编辑；json = 直接改 JSON
  const [viewMode, setViewMode] = useState('preview');
  // 老师反馈（2026-05-31 三轮）：预览可最大化（撑满窗口），像教学设计
  const [previewFs, setPreviewFs] = useState(false);
  const [illustrationBusy, setIllustrationBusy] = useState(false);
  const [illustrationError, setIllustrationError] = useState('');
  const generateIllustration = async () => {
    if (!scheduleState.artifactId || illustrationBusy) return;
    setIllustrationBusy(true); setIllustrationError('');
    try {
      const response = await api.generateScheduleV2({ notebookId,
        artifactId: scheduleState.artifactId, illustrationOnly: true });
      if (!response?.success) throw new Error(response?.error || '配图生成失败');
      setScheduleState(prev => ({ ...prev, illustration: response.data.illustration }));
    } catch (error) { setIllustrationError(error.message); }
    finally { setIllustrationBusy(false); }
  };

  // 2026-08-06 硬门槛：课次标题/篇名与素材对不上时，禁掉「保存并确认」，不许解锁下游。
  //   之所以拦在"确认"而不是拦在"生成"：老师仍然要能看到 AI 生成了什么、能手改；
  //   拦住的是"把错误定稿并传给下游"这一步。
  const anchorBlocked = !!(
    (scheduleState?.contentCheck?.checked && scheduleState.contentCheck.rewritten?.length > 0)
    || (scheduleState?.anchorCheck?.checked && scheduleState.anchorCheck.unverified?.length > 0)
  );

  // 2026-05-15 v4.1.2：JSON 编辑模式的"就地反馈"——保存成功/失败右下角显示，避免老师看不到顶部状态条
  const [inlineFeedback, setInlineFeedback] = useState(null);  // {type: 'success'|'error'|'info', text: string}
  const [saveBusy, setSaveBusy] = useState(false);

  // 2026-05-15 v4.1.2：input 双向同步——改了 school/totalHours/textbook 后，
  //   同步到 schedule.header + jsonText，让右侧表头 / 表格预览 / JSON 编辑都跟着变
  const syncInputToHeader = (field, value) => {
    setScheduleState((prev) => {
      const newScheduleState = { ...prev, [field]: value };
      // 如果当前有 schedule，同步更新它的 header 和 jsonText
      if (prev.schedule) {
        const newSchedule = {
          ...prev.schedule,
          header: { ...(prev.schedule.header || {}), [field]: value },
        };
        newScheduleState.schedule = newSchedule;
        newScheduleState.jsonText = JSON.stringify(newSchedule, null, 2);
      }
      return newScheduleState;
    });
  };

  const showInline = (type, text, autoMs = 4000) => {
    setInlineFeedback({ type, text });
    if (autoMs > 0) setTimeout(() => setInlineFeedback(null), autoMs);
  };

  // 包一层 handleSaveSchedule，加 busy 态 + 就地反馈（顶部"保存"和 JSON"保存修改"共用）
  //   老师反馈（2026-05-31）：编辑后点顶部"保存"看着没反应——因为成功反馈只在顶部"助手状态"里、
  //   编辑时滚出视野。这里统一加：保存中态 + 按钮旁就地成功/失败反馈。
  const doSaveJson = async (useJson = viewMode === 'json') => {
    if (saveBusy) return { ok: false };
    setSaveBusy(true);
    setInlineFeedback({ type: 'info', text: '⏳ 正在校验并写回数据库…' });
    try {
      // F37：handleSaveSchedule 返回保存后的最新标题复检结果（服务端按新内容重算）
      const fresh = await handleSaveSchedule(useJson ? scheduleState : { ...scheduleState, jsonText: '' });
      setTimeout(() => {
        showInline('success', '✅ 进度表已保存（已通过学时守恒校验和字段规范化）');
        setSaveBusy(false);
      }, 100);
      return { ok: true, ...(fresh || {}) };
    } catch (e) {
      console.error('[doSaveJson] 异常：', e);
      showInline('error', `❌ 保存异常：${e.message}`, 8000);
      setSaveBusy(false);
      // F37 连带修复：此前异常被吞、合并按钮照样往下走"确认解锁"（假成功）。
      // 现在返回 ok:false，调用方据此不确认。
      return { ok: false };
    }
  };

  // F39b（2026-08-27 老师「编辑表格这里没看到保存按钮」）：保存并确认抽成共享函数——
  //   顶部按钮 + 编辑表格面板头部按钮共用同一实现（唯一实现，不搞第二套语义）
  const saveAndConfirm = async () => {
    const saved = await doSaveJson();
    if (!saved.ok) return;   // 保存失败：doSaveJson 已就地红条提示，不解锁
    // 用保存后的最新复检结果判定（不是旧状态）——手改好则红条已消、直接确认
    const cc = saved.contentCheck; const ac = saved.anchorCheck;
    const stillBlocked = (cc === undefined && ac === undefined)
      ? anchorBlocked
      : !!((cc?.checked && cc.rewritten?.length > 0) || (ac?.checked && ac.unverified?.length > 0));
    if (stillBlocked) {
      showInline('error', '已保存，但课次标题/篇名仍与素材对不上，暂未确认解锁——请继续改，或点红条里的【按原标题重排】', 8000);
      return;
    }
    await handleConfirmSchedule(saved.artifactId, saved.teachingPlan);
  };

  const applyBlueprintRevision = suggestion => {
    const row = rows.find(item => Number(item.session) === suggestion.session);
    if (!row || scheduleState.dirty || ['content', 'method', 'hours'].some(key => row[key] !== suggestion.before[key])) return false;
    const next = { ...schedule, schedule: rows.map(item => item === row ? { ...item, ...suggestion.after } : item) };
    setScheduleState(prev => ({ ...prev, schedule: next, jsonText: JSON.stringify(next, null, 2), dirty: true }));
    return true;
  };

  return (
    <section className="v2-stage-layout v2-blueprint-layout">
      <div className="v2-stage-center">
        {!conversationActive && rows.length > 0 && api?.generateScheduleV2 && <a className="v2-blueprint-jump" href="#schedule-blueprint-assistant">跳到课程蓝图助手</a>}
        {!conversationActive && !rows.length && api?.generateScheduleV2 && <BlueprintDraftPanel key={'draft:' + notebookId} api={api} notebookId={notebookId}
          dirty={scheduleState.dirty || busy} onApply={next => setScheduleState(prev => ({
            ...prev, schedule: next, jsonText: JSON.stringify(next, null, 2), dirty: true,
          }))} />}
        {onStartFirstLesson && schedule?.teachingPlan && scheduleState.confirmed && !scheduleState.dirty && <button
          type="button" className="v2-btn v2-btn-primary" disabled={busy} onClick={async () => {
            try {
              const response = await onStartFirstLesson();
              if (!response?.success) throw Error(response?.error || '首课制作暂未打开。');
            } catch (error) { showInline('error', error.message, 8000); }
          }}>进入第一节制作</button>}
        {api?.getScheduleDataV2 && <BlueprintKnowledgePanel key={notebookId} api={api}
          notebookId={notebookId} artifactId={scheduleState.artifactId} rows={rows}
          plan={schedule?.teachingPlan} dirty={scheduleState.dirty || busy}
          onApply={teachingPlan => setScheduleState(prev => {
            const next = { ...prev.schedule, teachingPlan };
            return { ...prev, schedule: next, jsonText: JSON.stringify(next, null, 2), dirty: true };
          })} />}

        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>教学进度表</h3>
            <span className="v2-hint">AI 按你填的【总学时 ÷ 每次课学时】算出实际次课数（含章节/方法/重难点/实训），是 8 阶段工作流的起点。</span>
          </div>
          <div className="v2-status-box">
            <span>助手状态</span>
            <AssistantStatusAvatar stage="schedule" status={assistantStatus} />
          </div>

          {/* P6 修复（2026-05-18）：审计条只在「真正手工导入外部 JSON」时显示
              - importAudit.source === 'external-json'  → 黄色警告条（旧逻辑）
              - 其他场景（AI 自生成 / 老师手编辑保存）→ 完全隐藏（兜底默认值不算"警告"，是正常补全）
              老师反馈："出现黄色警告是什么意思？我表格里 method 明明有值'讲授'啊"
              根因：alias resolver 把 AI 没显式返回的字段（兜底为'讲授'）也当成"缺失警告"，对老师造成困惑 */}
          {scheduleState.importAudit?.source === 'external-json' && (scheduleState.importAudit.aliasesUsed?.length > 0 || scheduleState.importAudit.warnings?.length > 0) ? (
            <div style={{
              marginTop: 8, padding: '12px 14px',
              background: '#dbeafe', border: '1px solid #93c5fd', borderRadius: 6,
              fontSize: 13, color: '#1e40af',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <strong>📥 外部 JSON 导入兼容报告（仅当从 DeepSeek/ChatGPT/文心 等外部 AI 导入时显示）</strong>
                <button
                  onClick={() => setScheduleState((prev) => ({ ...prev, importAudit: null }))}
                  style={{ background: 'transparent', border: 'none', color: '#1e40af', cursor: 'pointer', fontSize: 16 }}
                  title="关闭此提示"
                >×</button>
              </div>
              {scheduleState.importAudit.aliasesUsed?.length > 0 ? (
                <details style={{ marginTop: 4 }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 12 }}>
                    ✅ 已自动兼容外部 AI 字段命名（{scheduleState.importAudit.aliasesUsed.length} 项）
                  </summary>
                  <ul style={{ margin: '4px 0 0 18px', fontSize: 12, color: '#1e3a8a' }}>
                    {scheduleState.importAudit.aliasesUsed.slice(0, 12).map((a, i) => (
                      <li key={i}><code style={{ background: '#bfdbfe', padding: '1px 4px', borderRadius: 2 }}>{a}</code></li>
                    ))}
                    {scheduleState.importAudit.aliasesUsed.length > 12 ? (
                      <li>… 还有 {scheduleState.importAudit.aliasesUsed.length - 12} 项</li>
                    ) : null}
                  </ul>
                </details>
              ) : null}
              {scheduleState.importAudit.warnings?.length > 0 ? (
                <div style={{ marginTop: 6 }}>
                  <strong style={{ fontSize: 12 }}>ℹ️ 外部导入时缺的字段（已用默认值兜底，可在 JSON 编辑模式手动改）：</strong>
                  <ul style={{ margin: '4px 0 0 18px', fontSize: 12, color: '#1e3a8a' }}>
                    {scheduleState.importAudit.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2026-05-15 P2-6：反编造审计绿条 —— AI 编造时系统已强制修正 */}
          {scheduleState.fabricationAudit?.corrections?.length > 0 ? (
            <div style={{
              marginTop: 8, padding: '10px 14px',
              background: '#dcfce7', border: '1px solid #86efac', borderRadius: 6,
              fontSize: 13, color: '#166534',
            }}>
              <strong>⚙ 反编造保护已生效</strong>——系统检测到 AI 编造了以下字段，已强制使用你的输入：
              <ul style={{ margin: '6px 0 0 16px', padding: 0 }}>
                {scheduleState.fabricationAudit.corrections.map((c, i) => (
                  <li key={i} style={{ marginTop: 2 }}>
                    <strong>{scheduleFieldLabel(c.field)}</strong>
                    {' '}：AI 想填 <span style={{ textDecoration: 'line-through', color: '#991b1b' }}>「{c.aiValue}」</span>
                    {' → '}已改为 <strong style={{ color: '#166534' }}>「{c.correctedTo}」</strong>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="v2-grid-two">
            <div>
              <label className="v2-label">课程名称</label>
              <input value={courseName || ''} disabled placeholder="（来自笔记本）" />
            </div>
            <div>
              <label className="v2-label">学校简称 <span style={{ fontSize: 11, color: '#16a34a' }}>（与表头双向同步）</span></label>
              <input
                type="text"
                value={scheduleState.school ?? ''}
                onChange={(e) => syncInputToHeader('school', e.target.value)}
                placeholder="如：广州纺校（留空走默认）"
              />
            </div>
            <div>
              <label className="v2-label">总学时 <span style={{ fontSize: 11, color: '#16a34a' }}>（与表头双向同步）</span></label>
              <NumInput
                value={
                  scheduleState.totalHours === '' || scheduleState.totalHours === undefined || scheduleState.totalHours === null
                    ? ''
                    : scheduleState.totalHours
                }
                onChange={(v) => {
                  const raw = v;
                  syncInputToHeader('totalHours', raw === '' ? '' : Number(raw));
                }}
                placeholder="如：72"
              />
            </div>
            <div>
              <label className="v2-label">教材（可选） <span style={{ fontSize: 11, color: '#16a34a' }}>（与表头双向同步）</span></label>
              <input
                type="text"
                value={scheduleState.textbook ?? ''}
                onChange={(e) => syncInputToHeader('textbook', e.target.value)}
                placeholder="例如：《时尚传播学》"
              />
            </div>
          </div>
          <div className="v2-inline-actions v2-field-top-gap">
            {/* 对话工作区统一处理起草和修改。 */}
            {!conversationActive && <button
              className="v2-btn v2-btn-primary"
              onClick={() => {
                if (schedule && !window.confirm(
                  '⚠ 重新生成进度表会覆盖当前内容（包括你手动编辑的部分）。\n\n' +
                  '如已手改，建议先点【保存】留底，再点确认。\n\n' +
                  '确认重新生成吗？'
                )) return;
                handleGenerateSchedule();
              }}
              disabled={busy}
            >
              <WorkflowRole role="schedule" size={20} /> {schedule ? '重新生成进度表' : '生成进度表'}
            </button>}
            {/* 2026-08-06 老师反馈：「保存确认合成一个按钮」。
                合并语义 = 先写库（doSaveJson），成功后再确认解锁下游（handleConfirmSchedule）。
                2026-08-27 F37（老师实测死锁）：被标题门槛拦住时按钮此前整颗禁用——
                老师手改了标题也存不进去、复检永不重跑。现在改为：**保存永远可点**
                （保存即服务端复检），只有"确认解锁"这半步被门槛拦。
                注：JSON 编辑模式下方仍保留独立的【💾 保存修改】，供只想留底不想解锁的场景。 */}
            <button
              className="v2-btn v2-btn-secondary"
              onClick={saveAndConfirm}
              disabled={!schedule || saveBusy}
              title={anchorBlocked
                ? '先保存——系统会按你改后的内容重新复检标题；复检通过才确认解锁'
                : '写入数据库并确认，确认后教学设计阶段解锁'}
            >
              {saveBusy ? '⏳ 保存中…'
                : anchorBlocked ? '💾 保存并复检标题'
                : (scheduleState.confirmed ? '✓ 已保存并确认（可再次点击更新）' : '💾 保存并确认（解锁教学设计）')}
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={handleExportScheduleWord} disabled={!scheduleState.artifactId}>
              📄 导出 Word
            </button>
          </div>
          {/* 就地保存反馈（成功/失败/保存中）——紧贴按钮，编辑时也能看到，不再"没反应" */}
          {inlineFeedback ? (
            <div style={{
              marginTop: 8, padding: '8px 14px', borderRadius: 6, fontSize: 13, fontWeight: 600,
              background: inlineFeedback.type === 'success' ? '#dcfce7' : inlineFeedback.type === 'error' ? '#fee2e2' : '#dbeafe',
              border: `1px solid ${inlineFeedback.type === 'success' ? '#86efac' : inlineFeedback.type === 'error' ? '#fca5a5' : '#93c5fd'}`,
              color: inlineFeedback.type === 'success' ? '#166534' : inlineFeedback.type === 'error' ? '#991b1b' : '#1e40af',
            }}>
              {inlineFeedback.text}
            </div>
          ) : null}
        </div>

        {/* ── 表格预览 / JSON 编辑切换 ── */}
        {schedule ? (
          <>
            <div className="v2-panel">
              <div className="v2-panel-head">
                <h3>{viewMode === 'preview' ? '进度表预览（只读·整洁视图，点"编辑"可改）'
                  : viewMode === 'edit' ? '进度表编辑（可直接在表格内编辑各列，改完点上方【💾 保存并确认】按钮）'
                  : '进度表 JSON（编辑后点保存）'}</h3>
                <div className="v2-inline-actions">
                  <button
                    className={`v2-btn v2-btn-xs ${viewMode === 'preview' ? 'v2-btn-primary' : 'v2-btn-secondary'}`}
                    onClick={() => setViewMode('preview')}
                  >👁 预览</button>
                  <button
                    className={`v2-btn v2-btn-xs ${viewMode === 'edit' ? 'v2-btn-primary' : 'v2-btn-secondary'}`}
                    onClick={() => setViewMode('edit')}
                  >✏ 编辑</button>
                  {/* F39c（2026-08-27 老师）：「JSON 编辑」入口删除——老师们不懂 JSON。
                      json 模式代码保留（外部 AI 导入等场景日后可从别处进），只去掉此按钮。 */}
                  {/* F39b：编辑模式在表格旁就给保存——老师不用滚回顶部找按钮（同一实现） */}
                  {viewMode === 'edit' ? (
                    <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={saveAndConfirm} disabled={!schedule || saveBusy}>
                      {saveBusy ? '⏳ 保存中…' : '💾 保存并确认'}
                    </button>
                  ) : null}
                  {/* 老师反馈（2026-05-31 三轮）：预览可最大化（像教学设计） */}
                  {viewMode === 'preview' ? (
                    <PreviewFullscreenToggle isFullscreen={previewFs} onToggle={setPreviewFs} />
                  ) : null}
                </div>
              </div>

              {/* 老师反馈：进度表预览要像教学设计那样【完整文档式】——横幅 + 课程信息 + 教学目的 + 重点难点 + 教学方法 + 进度表 + 考核评价 */}
              {viewMode === 'preview' ? (
                <SchedulePreviewDocument schedule={schedule} chapterGroups={chapterGroups} courseName={courseName} rows={rows}
                  illustration={scheduleState.illustration} onGenerateIllustration={generateIllustration}
                  illustrationBusy={illustrationBusy || busy} illustrationError={illustrationError} dirty={scheduleState.dirty} />
              ) : null}

              {viewMode === 'edit' ? (
                <SchedulePreviewTable
                  schedule={schedule}
                  methodPool={schedule?.methods || []}
                  /* edit 模式：整行可编辑（preview 由 SchedulePreviewDocument 渲染只读文档） */
                  onRowEdit={(rowIndex, field, value) => {
                    // v4.3.3 Codex 审计R1（问题7）：数字列输入边界校验，
                    //   避免中间态/非法值变 NaN → JSON 序列化成 null 污染学时守恒。
                    let safeValue = value;
                    const NUMERIC_FIELDS = ['week', 'session', 'hours', 'homework'];
                    if (NUMERIC_FIELDS.includes(field)) {
                      if (value === null || value === '' || value === undefined) {
                        safeValue = null;            // 清空 = null（不是 NaN）
                      } else {
                        const n = Number(value);
                        // 非法 / 负数 → 丢弃本次输入（保持原值，不写 NaN）
                        if (!Number.isFinite(n) || n < 0) return;
                        safeValue = n;
                      }
                    }
                    setScheduleState((prev) => {
                      if (!prev.schedule) return prev;
                      const newRows = [...prev.schedule.schedule];
                      newRows[rowIndex] = { ...newRows[rowIndex], [field]: safeValue };
                      const newSchedule = { ...prev.schedule, schedule: newRows };
                      return {
                        ...prev,
                        schedule: newSchedule,
                        jsonText: JSON.stringify(newSchedule, null, 2),
                        dirty: true,   // 让"保存修改"按钮亮起
                      };
                    });
                  }}
                  /* 2026-08-06 老师要求：考核评价框架搭好、可手填。整份 items 覆盖式写回，
                     同时维护旧结构 components[] + weights{}（导出 Word / 契约都还在读它俩）。 */
                  onEvalEdit={(items) => {
                    setScheduleState((prev) => {
                      if (!prev.schedule) return prev;
                      const components = items.map((it) => it.name);
                      const weights = {};
                      items.forEach((it) => {
                        if (it.name) weights[it.name] = it.weight === '' || it.weight === null ? '' : Number(it.weight);
                      });
                      const newSchedule = {
                        ...prev.schedule,
                        evaluation: { ...(prev.schedule.evaluation || {}), components, weights },
                      };
                      return {
                        ...prev,
                        schedule: newSchedule,
                        jsonText: JSON.stringify(newSchedule, null, 2),
                        dirty: true,
                      };
                    });
                  }}
                />
              ) : null}
              {/* F39b：编辑模式表格底部再给一颗保存（表格+考核评价很长，改到底部不用滚回顶）*/}
              {viewMode === 'edit' ? (
                <div className="v2-inline-actions" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
                  <button className="v2-btn v2-btn-primary" onClick={saveAndConfirm} disabled={!schedule || saveBusy}>
                    {saveBusy ? '⏳ 保存中…' : '💾 保存并确认'}
                  </button>
                </div>
              ) : null}
              {viewMode === 'json' ? (
                <>
                  {/* 2026-05-15：JSON 编辑模式原位操作栏 + 提示 */}
                  <div style={{
                    marginBottom: 8, padding: '8px 12px',
                    background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 6,
                    fontSize: 12, color: '#9a3412',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8,
                  }}>
                    <span>
                      ✏ 你正在直接改 JSON。改完点 <strong>💾 保存修改</strong> 写回数据库；点 <strong>↺ 放弃修改</strong> 恢复上次保存内容。
                    </span>
                    <span style={{ color: '#6b7280' }}>
                      字符数：{(scheduleState.jsonText || '').length}
                    </span>
                  </div>
                  <textarea
                    className="v2-code"
                    rows={22}
                    value={scheduleState.jsonText || ''}
                    onChange={(e) => setScheduleState((prev) => ({ ...prev, jsonText: e.target.value }))}
                    placeholder="生成后这里会显示进度表 JSON。"
                  />
                  {/* 2026-05-15 v4.1.2：就地反馈条（保存成功/失败/正在保存） */}
                  {inlineFeedback ? (
                    <div style={{
                      marginTop: 8, padding: '10px 14px',
                      background: inlineFeedback.type === 'success' ? '#dcfce7'
                                : inlineFeedback.type === 'error' ? '#fee2e2'
                                : '#dbeafe',
                      border: `1px solid ${
                        inlineFeedback.type === 'success' ? '#86efac'
                        : inlineFeedback.type === 'error' ? '#fca5a5'
                        : '#93c5fd'
                      }`,
                      color: inlineFeedback.type === 'success' ? '#166534'
                          : inlineFeedback.type === 'error' ? '#991b1b'
                          : '#1e40af',
                      borderRadius: 6,
                      fontSize: 13,
                      fontWeight: 600,
                      transition: 'all 0.2s ease',
                    }}>
                      {inlineFeedback.text}
                    </div>
                  ) : null}
                  {/* 原位操作按钮（粘到 textarea 底下）*/}
                  <div className="v2-inline-actions" style={{ marginTop: 8, padding: 8, background: '#f9fafb', borderRadius: 6 }}>
                    <button
                      className="v2-btn v2-btn-primary"
                      onClick={() => doSaveJson(true)}
                      disabled={saveBusy}
                      title="把当前 JSON 内容写回数据库（自动 normalize + 学时守恒校验）"
                    >{saveBusy ? '⏳ 保存中…' : '💾 保存修改'}</button>
                    <button
                      className="v2-btn v2-btn-secondary"
                      onClick={() => {
                        if (!window.confirm('放弃当前 JSON 编辑修改？将恢复为上次保存的版本。')) return;
                        setScheduleState((prev) => ({
                          ...prev,
                          jsonText: prev.schedule ? JSON.stringify(prev.schedule, null, 2) : '',
                        }));
                        showInline('info', '↺ 已恢复为上次保存的内容', 3000);
                      }}
                      disabled={saveBusy}
                      title="放弃 JSON 编辑区的未保存修改，恢复为上次保存的版本"
                    >↺ 放弃修改</button>
                    <button
                      className="v2-btn v2-btn-secondary"
                      onClick={() => setViewMode('preview')}
                      disabled={saveBusy}
                      title="切回只读预览（不影响 JSON 编辑内容）"
                    >👁 返回预览</button>
                  </div>
                </>
              ) : null}
            </div>
          </>
        ) : (
          <div className="v2-panel">
            <p className="v2-hint">尚未生成。点上方"生成进度表"开始（需先在右上角「设置」里填好 Ark API Key）。</p>
            {/* D5 修复（2026-07-13 v4.5.0 版本测试）：老师手里已有现成进度表 JSON 时，
                不必先花 token 生成一份再覆盖——空态直接提供粘贴导入（走既有宽容解析+学时守恒校验保存链） */}
            <details style={{ marginTop: 10 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#1e40af' }}>
                📥 已有进度表 JSON？点此直接粘贴导入（不消耗 AI 额度）
              </summary>
              <textarea
                value={scheduleState.jsonText || ''}
                onChange={(e) => setScheduleState((prev) => ({ ...prev, jsonText: e.target.value }))}
                rows={12}
                placeholder='把完整进度表 JSON 粘到这里（{"header":{...},"schedule":[...]...}），点下方"导入并保存"'
                style={{ width: '100%', marginTop: 8, padding: 10, fontSize: 12, fontFamily: 'Consolas, monospace', border: '1px solid #cbd5e1', borderRadius: 6, boxSizing: 'border-box' }}
              />
              <div className="v2-inline-actions" style={{ marginTop: 6 }}>
                <button
                  className="v2-btn v2-btn-primary"
                  disabled={saveBusy || !(scheduleState.jsonText || '').trim()}
                  onClick={() => doSaveJson(true)}
                  title="宽容解析（兼容外部 AI 字段名）→ 学时守恒校验 → 保存为进度表草稿"
                >{saveBusy ? '⏳ 导入中…' : '📥 导入并保存'}</button>
              </div>
              {inlineFeedback ? (
                <div style={{
                  marginTop: 6, padding: '8px 12px', borderRadius: 6, fontSize: 13, fontWeight: 600,
                  background: inlineFeedback.type === 'success' ? '#dcfce7' : inlineFeedback.type === 'error' ? '#fee2e2' : '#dbeafe',
                  color: inlineFeedback.type === 'success' ? '#166534' : inlineFeedback.type === 'error' ? '#991b1b' : '#1e40af',
                }}>{inlineFeedback.text}</div>
              ) : null}
            </details>
          </div>
        )}
      </div>

      <div className="v2-stage-right">
        {!conversationActive && rows.length > 0 && api?.generateScheduleV2 && <BlueprintAssistantPanel key={notebookId} api={api} notebookId={notebookId}
          artifactId={scheduleState.artifactId} rows={rows} dirty={scheduleState.dirty} onApply={applyBlueprintRevision} />}

        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>表头信息</h3>
            <span className="v2-hint">来自上方表单，AI 也可能补充</span>
          </div>
          {schedule ? (
            <div className="v2-summary-box">
              {/* 2026-05-15 v4.1.4：多源 fallback：scheduleState input → schedule.header → notebook → "—"
                  notebook 字段通过 api 暴露给 ScheduleStage props 较麻烦，改用 hasGap 标记，引导老师点编辑上文补全 */}
              {(() => {
                const fields = [
                  { label: '课程', value: header.courseName || courseName },
                  { label: '学校', value: scheduleState.school || header.school },
                  { label: '教学部', value: header.department },
                  { label: '教师', value: header.teacher },
                  { label: '班级', value: header.className },
                  { label: '学期', value: header.semester },
                  { label: '教材', value: scheduleState.textbook || header.textbook },
                ];
                const gapCount = fields.filter((f) => !String(f.value || '').trim()).length;
                return (
                  <>
                    {fields.map((f, i) => (
                      <p key={i} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <strong>{f.label}：</strong>
                        {String(f.value || '').trim() ? (
                          <span>{f.value}</span>
                        ) : (
                          <span style={{ color: '#dc2626', fontStyle: 'italic' }}>—（未填）</span>
                        )}
                      </p>
                    ))}
                    <p>
                      <strong>学时：</strong>
                      {/* 老师反馈(2026-06-01)：旧渲染 `考核 {examHours||4}` 把真实的"考核0"显示成"考核4"，
                          导致"理论2+实训2+考核4=8≠4"。H14 禁止硬编码兜底(|| 4 / || 32 / || 36 / || 72)。
                          修法：用真实值(|| 0)，且只显示 >0 的拆分项，拆分之和恒等总学时。 */}
                      {(() => {
                        const total = Number(scheduleState.totalHours || header.totalHours) || 0;
                        const t = Number(header.theoryHours) || 0;
                        const pr = Number(header.practiceHours) || 0;
                        const ex = Number(header.examHours) || 0;
                        const parts = [];
                        if (t > 0) parts.push(`理论 ${t}`);
                        if (pr > 0) parts.push(`实训 ${pr}`);
                        if (ex > 0) parts.push(`考核 ${ex}`);
                        return `${total}${parts.length ? `（${parts.join(' + ')}）` : ''}`;
                      })()}
                    </p>
                    {/* 2026-05-15 v4.1.4：每次课学时 + 实际行数对账 */}
                    {header.hoursPerSession ? (
                      <p style={{ color: '#1e40af' }}>
                        <strong>每次课学时：</strong>{header.hoursPerSession}
                        {' '}
                        （共 <strong>{rows.length}</strong> 次课）
                      </p>
                    ) : (
                      <p style={{ color: '#dc2626', fontSize: 12 }}>
                        <strong>⚠ 每次课学时未设置</strong>——点上方"📝 编辑上文"补全
                      </p>
                    )}
                    {/* 2026-05-15 v4.1.4：有空字段时显眼引导老师点"编辑上文"补全 */}
                    {gapCount > 0 ? (
                      <div style={{
                        marginTop: 10, padding: '8px 10px',
                        background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 4,
                        fontSize: 12, color: '#78350f',
                      }}>
                        ⚠ 有 <strong>{gapCount}</strong> 项表头字段未填。<br/>
                        点上方"<strong>📝 编辑上文</strong>"按钮可一次补全（教师/班级/教学部/学期）。
                      </div>
                    ) : null}
                  </>
                );
              })()}
            </div>
          ) : <p className="v2-hint">尚未生成。</p>}
        </div>

        {/* ═══════════════════════════════════════════════════════════════
            2026-08-06 硬门槛（老师实测事故后升级）。
            事故：36 个课次标题被 AI 全部改写（对上 0/36），「第4次课 服装历史传播」
                  变成「职业档案素材收集指导」，篇名"使命/问道/匠心…"全丢成"一二三四五六"。
                  校验其实**检测到了**，但只 console.warn 一句就放行——老师完全看不见，
                  错误带着"来自素材"的血统一路进了下游。等于报警器对着空房间响。
            升级：① 红条列出「你的原文 → AI 改成了什么」；
                  ② 未处理时**禁用「保存并确认」**，进不了教学设计；
                  ③ 给【按原标题重排】，用正则从老师原始文件取回原文直接覆盖，不调 AI。
            ═══════════════════════════════════════════════════════════════ */}
        {scheduleState?.contentCheck?.checked && scheduleState.contentCheck.rewritten?.length > 0 ? (
          <div className="v2-panel" style={{ background: '#fef2f2', border: '2px solid #dc2626' }}>
            <div className="v2-panel-head">
              <h3 style={{ color: '#b91c1c' }}>
                ⛔ 课次标题与你的素材对不上（{scheduleState.contentCheck.rewritten.length}/{scheduleState.contentCheck.total} 条）
              </h3>
              <span className="v2-hint">
                以下标题在你上传的素材原文里<strong>一个字都找不到</strong>，是 AI 自己拟的。
                不处理无法进入教学设计——下游讲稿、PPT 都会挂在错标题上。
              </span>
            </div>
            <ul className="v2-bullet-list" style={{ maxHeight: 190, overflowY: 'auto' }}>
              {scheduleState.contentCheck.rewritten.slice(0, 40).map((x, i) => (
                <li key={i}>第 {x.session} 次课 · 「{x.content}」</li>
              ))}
              {scheduleState.contentCheck.rewritten.length > 40
                ? <li>…… 其余 {scheduleState.contentCheck.rewritten.length - 40} 条略</li> : null}
            </ul>
            <div className="v2-inline-actions">
              <button
                className="v2-btn v2-btn-primary"
                onClick={handleRepairScheduleAnchoring}
                disabled={!scheduleState.artifactId || !handleRepairScheduleAnchoring}
                title="从你上传的原始文件里正则取回「第N次课 …」原标题，直接覆盖。不调 AI、不花 token。"
              >
                🩹 按原标题重排（不调 AI）
              </button>
              <span className="v2-hint" style={{ alignSelf: 'center' }}>
                或切到「编辑」模式逐条手改，改完点【保存并复检标题】。
              </span>
            </div>
          </div>
        ) : null}

        {/* F37（2026-08-27）：素材里没有「第N次课」课次结构时，AI 必须自拟标题——
            这不是"篡改素材"，只提示不拦。老师审阅/手改后点【保存并确认】即拍板采用。 */}
        {scheduleState?.contentCheck?.checked && !scheduleState.contentCheck.sourceHasLessonTitles
          && scheduleState.contentCheck.aiDrafted?.length > 0 ? (
          <div className="v2-panel" style={{ background: '#fffbeb', border: '2px solid #f59e0b' }}>
            <div className="v2-panel-head">
              <h3 style={{ color: '#92400e' }}>
                ℹ 课次标题为 AI 起草（{scheduleState.contentCheck.aiDrafted.length}/{scheduleState.contentCheck.total} 条）
              </h3>
              <span className="v2-hint">
                你上传的素材里<strong>没有「第N次课 ×××」格式的课次安排</strong>，以下标题由 AI 依据素材内容起草。
                请逐条审阅（可切「编辑」模式直接改），点【保存并确认】即代表你认可这些标题。
              </span>
            </div>
            <ul className="v2-bullet-list" style={{ maxHeight: 150, overflowY: 'auto' }}>
              {scheduleState.contentCheck.aiDrafted.slice(0, 20).map((x, i) => (
                <li key={i}>第 {x.session} 次课 · 「{x.content}」</li>
              ))}
              {scheduleState.contentCheck.aiDrafted.length > 20
                ? <li>…… 其余 {scheduleState.contentCheck.aiDrafted.length - 20} 条略</li> : null}
            </ul>
          </div>
        ) : null}

        {/* 2026-08-06：零素材必须大声说。老师连续两轮以为"AI 读了我上传的文件"，
            实际 courseMaterials 在建课时就被丢了，全篇是 AI 推测——静默是最伤的一环。 */}
        {scheduleState?.noMaterials ? (
          <div className="v2-panel" style={{ background: '#fff7ed', border: '2px solid #ea580c' }}>
            <div className="v2-panel-head">
              <h3 style={{ color: '#c2410c' }}>⚠ 这份进度表没有任何素材依据，全部由 AI 推测</h3>
              <span className="v2-hint">
                本门课的素材池是空的。课次标题、授课章节、授课方式、作业次数<strong>都不是从你的文件来的</strong>。
                请进入「⓪ 课程资料」上传课程标准 / 课程结构明细表后重新生成——
                上传后系统会按你的表逐行填入，不再让 AI 代笔。
              </span>
            </div>
          </div>
        ) : null}

        {/* ── F85（2026-08-29 老师问"作业次数只安排第3/4节，溯源在哪"）──────────────
            此前只有两种提示：素材池全空弹橙警告，找到结构表弹绿战报。
            "有素材但素材里没有结构表"这一格两头不占，界面全静默——老师看到
            homework 0/0/1/1 会以为是从自己文件读出来的，实际是 AI 按
            prompts/schedule.md「实训周作业1次、纯讲授周0次」自己判的。
            静默中间态与零素材同样伤人，必须同样大声。 */}
        {(!scheduleState?.noMaterials && scheduleState?.materialTableApplied && !scheduleState.materialTableApplied.used) ? (
          <div className="v2-panel" style={{ background: '#FEFCE8', border: '2px solid #CA8A04' }}>
            <div className="v2-panel-head">
              <h3 style={{ color: '#A16207' }}>⚠ 你的素材里没有《课程结构明细表》，这几列是 AI 判的</h3>
              <span className="v2-hint">
                系统读了你上传的素材，但没有在里面找到带「作业次数」「授课方式」列的结构表，
                因此 <strong>授课方式</strong> 与 <strong>作业次数</strong> 两列没有逐行依据——
                是 AI 按职教规范（实训周作业 1 次、纯讲授周 0 次）推断的，不是你的文件里写的。
                下方表格这两列都可以直接改；若你手上有结构表，上传到「⓪ 课程资料」后重新生成，
                系统会按你的表逐行填入并给出绿色对账战报。
              </span>
            </div>
          </div>
        ) : null}

        {/* 2026-08-06：确定性覆盖战报——让老师看见"哪几列是照你的表填的，不是 AI 编的" */}
        {scheduleState?.materialTableApplied?.used ? (
          <div className="v2-panel" style={{ background: '#ecfdf5', border: '1px solid #10b981' }}>
            <div className="v2-panel-head">
              <h3 style={{ color: '#047857' }}>✅ 已按你的《课程结构明细表》逐行填入</h3>
              <span className="v2-hint">
                共对齐 {scheduleState.materialTableApplied.matched} 次课。以下字段直接取自你的表格，
                <strong>不是 AI 生成的</strong>：
              </span>
            </div>
            <ul className="v2-bullet-list">
              {Object.entries(scheduleState.materialTableApplied.fields || {}).map(([f, n]) => {
                const CN = { week: '周次', chapter: '章序', chapterTitle: '篇名', content: '课次标题', hours: '学时', method: '授课方式', homework: '作业次数' };
                return <li key={f}>{CN[f] || f}：按你的表修正 {n} 处</li>;
              })}
              {scheduleState.materialTableApplied.missingSessions?.length ? (
                <li style={{ color: '#b45309' }}>
                  第 {scheduleState.materialTableApplied.missingSessions.join('/')} 次课在你的表里没找到，保留 AI 结果，请核对
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {/* 表头反编造清洗结果（教材≠标准 / 学时分解无出处即删）*/}
        {Array.isArray(scheduleState?.headerWarnings) && scheduleState.headerWarnings.length > 0 ? (
          <div className="v2-panel" style={{ background: '#fffbeb', border: '1px solid #f59e0b' }}>
            <div className="v2-panel-head"><h3>⚠ 系统已删除素材里查无出处的内容</h3></div>
            <ul className="v2-bullet-list">
              {scheduleState.headerWarnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          </div>
        ) : null}

        {/* 2026-08-05：篇名溯源告警——Phase-10 风险②「错误被授予权威」的可见化 */}
        {scheduleState?.anchorCheck?.checked && scheduleState.anchorCheck.unverified?.length > 0 ? (
          <div className="v2-panel" style={{ background: '#fef3c7', border: '1px solid #f59e0b' }}>
            <div className="v2-panel-head">
              <h3>⚠ 篇名溯源提醒</h3>
              <span className="v2-hint">
                以下 {scheduleState.anchorCheck.unverified.length} 个章节名**在你上传的素材原文里找不到**，
                可能是 AI 自己拟的，请核对后用「改名」修正：
              </span>
            </div>
            <ul className="v2-bullet-list">
              {scheduleState.anchorCheck.unverified.map((u, i) => (
                <li key={i}><strong>第 {u.chapter} 章</strong> · 「{u.chapterTitle}」</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>章节速览</h3>
            <span className="v2-hint">章节数 {chapters.length} · 实训类目 {expCount} · 周数 {rows.length}</span>
          </div>
          {chapterGroups.length === 0 ? (
            <p className="v2-hint">尚未生成或无章节信息。</p>
          ) : (
            <ul className="v2-bullet-list">
              {chapterGroups.map((g, i) => (
                <li key={i} title={g.title || g.firstContent || g.key}>
                  <strong>{g.key}</strong>
                  {editingChapterKey === g.key ? (
                    /* F6：就地补填篇名 */
                    <span style={{ marginLeft: 6 }}>
                      <input
                        type="text"
                        autoFocus
                        value={chapterTitleDraft}
                        placeholder="按课标填写本章篇名，如：使命篇：立规矩·负责任·建档案"
                        onChange={(e) => setChapterTitleDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') applyChapterTitle(g.key, chapterTitleDraft);
                          if (e.key === 'Escape') setEditingChapterKey(null);
                        }}
                        style={{ width: 380, maxWidth: '60%', padding: '2px 6px' }}
                      />
                      <button className="yk-mini-btn" style={{ marginLeft: 6 }}
                        onClick={() => applyChapterTitle(g.key, chapterTitleDraft)}>保存</button>
                      <button className="yk-mini-btn" style={{ marginLeft: 4 }}
                        onClick={() => setEditingChapterKey(null)}>取消</button>
                    </span>
                  ) : (
                    <>
                      {g.title ? (
                        <span> · {g.title}</span>
                      ) : (
                        <span>
                          {g.firstContent ? <span> · {g.firstContent}</span> : null}
                          {/* F6：素材没读到篇名时如实说明，绝不假装首行内容就是章节名 */}
                          <span className="v2-hint" style={{ marginLeft: 6, fontSize: 12, color: '#b45309' }}>
                            （上方为本章首节内容，非章节名——如课标有篇名请补填）
                          </span>
                        </span>
                      )}
                      <button
                        className="yk-mini-btn"
                        style={{ marginLeft: 8 }}
                        title={g.title ? '修改本章篇名' : '补填本章篇名（整章生效）'}
                        onClick={() => { setChapterTitleDraft(g.title || ''); setEditingChapterKey(g.key); }}
                      >{g.title ? '改名' : '补填篇名'}</button>
                    </>
                  )}
                  <span className="v2-hint" style={{ marginLeft: 8, fontSize: 12 }}>
                    （{g.count} 次课 · {g.hours} 学时）
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {schedule?.objective ? (
          <div className="v2-panel">
            <div className="v2-panel-head">
              <h3>教学目的</h3>
            </div>
            <p>{schedule.objective}</p>
          </div>
        ) : null}

        <ArtifactPanel
          artifacts={artifacts}
          title="进度表产物"
          hint="artifact_type='schedule_table' / 'schedule_export_word'"
          onOpenFile={(storagePath) => api.openResource(storagePath)}
          dt={dt}
        />
      </div>

      {/* 老师反馈（2026-05-31 三轮）：进度表预览最大化覆盖层（像教学设计，撑满窗口 + 大字号） */}
      {previewFs && schedule ? (
        <PreviewFullscreen
          title={`教学进度表预览 · ${courseName || header.courseName || '课程'}`}
          onClose={() => setPreviewFs(false)}
        >
          <SchedulePreviewDocument schedule={schedule} chapterGroups={chapterGroups} courseName={courseName} rows={rows}
                  illustration={scheduleState.illustration} onGenerateIllustration={generateIllustration}
                  illustrationBusy={illustrationBusy || busy} illustrationError={illustrationError} dirty={scheduleState.dirty} />
        </PreviewFullscreen>
      ) : null}
    </section>
  );
}

/**
 * SchedulePreviewTable — 6 列教学进度表预览（v4.2.0 Step 1.5：method 列可编辑 + AI 候选）
 *
 * 新增 props：
 *   - onRowEdit(rowIndex, field, value)  → 编辑某行某字段（目前只用 method）
 *   - methodPool  → 教学方法池（来自 schedule.methods），用于下拉候选
 *
 * UI 改动：
 *   - method 列改为 <input> + 旁边 💡 按钮
 *   - 点 💡 弹出 popup 显示：① reasoning（AI 选这套的理由）② 3 个其它候选组合（点击即填入）
 *   - 编辑 input 后即时同步到上层 schedule.schedule[i].method（jsonText 也同步）
 */
/**
 * EvaluationTable — 考核评价表（2026-08-06 老师要求新增可编辑框架）
 *
 * 老师原话：「考核评价这个板块，虽然没有原始素材，但是需要把框架搭好，老师们可以手动填写完成」。
 *
 * 三条设计约束，都是被真实事故逼出来的：
 *   ① **无条件渲染**。旧代码写的是 `evaluation?.components && evaluation?.weights ? … : null`，
 *      素材里没有考核信息时整块消失，老师连"该填这里"都不知道（就是老师截图里的空表现象）。
 *   ② **一个数字都不预填**（H14）。2026-08-05 事故：prompt 示例里的 10/30/40/20 被 AI
 *      原样抄进产物，老师问"这数据哪来的"——来自我们自己的示例。提示只写在 placeholder 里，
 *      不进数据。
 *   ③ **合计只提示不阻断**。合计 ≠ 100% 时给黄字提醒，但不禁用保存——
 *      有的学校确实按 120 分制或分段计分，替老师决定"必须等于100"是越界。
 */
function EvaluationTable({ evaluation, onEvalEdit, tableStyle, thStyle, tdStyle, tdCenterStyle, trEvenStyle, trOddStyle }) {
  const comps = Array.isArray(evaluation?.components) ? evaluation.components : [];
  const weights = evaluation?.weights || {};
  const items = comps.map((name) => ({ name: String(name || ''), weight: weights[name] ?? '' }));
  const editable = typeof onEvalEdit === 'function';
  // 至少给 4 行空白，老师一眼看到"这里要填"；只读态没数据就只给一行提示
  const shown = editable
    ? [...items, ...Array.from({ length: Math.max(0, 4 - items.length) }, () => ({ name: '', weight: '' }))]
    : items;

  const commit = (next) => onEvalEdit(next.filter((it) => String(it.name).trim() || String(it.weight).trim()));
  const setAt = (i, patch) => {
    const next = shown.map((it, k) => (k === i ? { ...it, ...patch } : it));
    commit(next);
  };

  const sum = items.reduce((a, it) => a + (Number(it.weight) || 0), 0);

  if (!editable && !items.length) {
    return (
      <p style={{ color: '#9ca3af', fontSize: 13, margin: '4px 0 0' }}>
        素材里没有考核评价信息，AI 未填（按规则不许编造）。切到「编辑」模式即可手动填写。
      </p>
    );
  }

  return (
    <>
      <table style={{ ...tableStyle, maxWidth: 560 }}>
        <thead>
          <tr>
            <th style={thStyle}>考核项</th>
            <th style={thStyle}>权重(%)</th>
            {editable ? <th style={{ ...thStyle, width: 56 }}>操作</th> : null}
          </tr>
        </thead>
        <tbody>
          {shown.map((it, i) => (
            <tr key={i} style={i % 2 === 0 ? trEvenStyle : trOddStyle}>
              <td style={tdStyle}>
                {editable
                  ? <input type="text" value={it.name} placeholder="如：平时考勤 / 实训作品 / 期末考核"
                      onChange={(e) => setAt(i, { name: e.target.value })}
                      style={{ width: '100%', border: '1px solid #cfd8e3', borderRadius: 6, padding: '4px 6px', fontSize: 13 }} />
                  : it.name}
              </td>
              <td style={tdCenterStyle}>
                {editable
                  ? <NumInput value={it.weight} placeholder="留空=老师待定"
                      onChange={(v) => setAt(i, { weight: v })}
                      style={{ width: '100%', border: '1px solid #cfd8e3', borderRadius: 6, padding: '4px 6px', fontSize: 13, textAlign: 'center' }} />
                  : (it.weight === '' || it.weight === null || it.weight === undefined ? '—' : `${it.weight}%`)}
              </td>
              {editable ? (
                <td style={tdCenterStyle}>
                  <button className="v2-btn v2-btn-xs v2-btn-secondary" title="删除这一行"
                    onClick={() => commit(shown.filter((_, k) => k !== i))}>✕</button>
                </td>
              ) : null}
            </tr>
          ))}
          {items.length ? (
            <tr style={{ background: '#eff6ff', fontWeight: 600 }}>
              <td style={tdCenterStyle}>合计</td>
              <td style={{ ...tdCenterStyle, color: sum === 100 ? '#1e40af' : '#b45309' }}>{sum}%</td>
              {editable ? <td style={tdCenterStyle}>—</td> : null}
            </tr>
          ) : null}
        </tbody>
      </table>
      {editable ? (
        <div className="v2-inline-actions" style={{ marginTop: 6 }}>
          <button className="v2-btn v2-btn-xs v2-btn-secondary"
            onClick={() => commit([...shown, { name: '', weight: '' }])}>＋ 添加考核项</button>
          {items.length && sum !== 100 ? (
            <span style={{ alignSelf: 'center', fontSize: 12, color: '#b45309' }}>
              合计 {sum}%，不等于 100%（若你们学校不按百分制可忽略）
            </span>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

function SchedulePreviewTable({ schedule, onRowEdit, onEvalEdit, methodPool = [], readonly = false }) {
  const [pickerOpenRow, setPickerOpenRow] = useState(-1);
  const rows = schedule?.schedule || [];
  // B-LV-14：只读预览给每个章节配一种淡色"色带"，肉眼一眼分清章节分组（颜值 + 可读性）
  const distinctChapters = [...new Set(rows.map((r) => String(r.chapter || '').trim()).filter(Boolean))];
  const chapterTint = (ch) => {
    const i = distinctChapters.indexOf(String(ch || '').trim());
    return i >= 0 ? CHAPTER_TINTS[i % CHAPTER_TINTS.length] : 'transparent';
  };
  if (rows.length === 0) {
    // 2026-05-15 v4.1.2：进度表为空时给出明确原因 + 恢复指引
    const hasHeader = schedule?.header?.courseName || schedule?.header?.totalHours;
    return (
      <div style={{
        padding: '20px 24px', marginTop: 8, textAlign: 'center',
        background: '#fef3c7', border: '1px dashed #fcd34d', borderRadius: 8,
      }}>
        <p style={{ fontSize: 14, fontWeight: 600, color: '#78350f', margin: '0 0 8px' }}>
          ⚠ 进度表行数为 0（schedule[] 数组为空）
        </p>
        <p style={{ fontSize: 12, color: '#92400e', margin: '4px 0' }}>
          可能原因：① 你在 JSON 编辑模式删除了所有行 / 行 content 字段全为空<br/>
          ② 上次 AI 生成失败 / ③ 数据规范化时所有行 content 为空被过滤
        </p>
        <p style={{ fontSize: 12, color: '#92400e', margin: '8px 0 0' }}>
          建议：{hasHeader ? '点上方【🔄 重新生成进度表】重新让 AI 生成；或' : ''}切到 <strong>JSON 编辑</strong>模式补回 schedule[] 内容后点【💾 保存修改】
        </p>
      </div>
    );
  }
  // 2026-05-15：学时合计 + 守恒检查（解决 36 学时 → 18 行的语义混淆）
  const totalHoursFromRows = rows.reduce((s, r) => s + (Number(r.hours) || 0), 0);
  const headerTotalHours = Number(schedule?.header?.totalHours) || 0;
  const hoursOk = headerTotalHours === 0 || Math.abs(totalHoursFromRows - headerTotalHours) < 0.5;

  return (
    <div style={{ overflowX: 'auto', marginTop: 8 }}>
      {/* 学时守恒提示条 */}
      <div style={{
        marginBottom: 8, padding: '6px 12px', fontSize: 12,
        background: hoursOk ? '#dcfce7' : '#fee2e2',
        border: `1px solid ${hoursOk ? '#86efac' : '#fca5a5'}`,
        borderRadius: 4, color: hoursOk ? '#166534' : '#991b1b',
      }}>
        {hoursOk
          ? `✓ 学时守恒：${rows.length} 条课次 · 合计 ${totalHoursFromRows} 学时${headerTotalHours ? ` / 目标 ${headerTotalHours}` : ''}`
          : `⚠ 学时不守恒！${rows.length} 条课次合计 ${totalHoursFromRows} 学时，但表头总学时为 ${headerTotalHours} —— 可直接在表格"学时"列修改每行后点保存`}
      </div>
      <table style={tableStyle}>
        {/* v4.3.3 老师反馈（2026-05-31）：7 列按比例定宽，table-layout:fixed 保证
            周次→作业次数 全部一屏显示，永不触发横向滚动（之前固定 minWidth 撑溢出）。 */}
        <colgroup>
          <col style={{ width: '7%' }} />{/* 周次 */}
          <col style={{ width: '7%' }} />{/* 课次 */}
          <col style={{ width: '9%' }} />{/* 授课章节 */}
          <col style={{ width: '35%' }} />{/* 教学内容 */}
          <col style={{ width: '7%' }} />{/* 学时 */}
          <col style={{ width: '26%' }} />{/* 授课方式 */}
          <col style={{ width: '9%' }} />{/* 作业次数 */}
        </colgroup>
        <thead>
          <tr>
            <th style={thStyle}>周次</th>
            <th style={thStyle}>课次</th>
            <th style={thStyle}>授课章节</th>
            <th style={thStyle}>教学内容</th>
            <th style={thStyle}>学时</th>
            <th style={thStyle}>授课方式</th>
            <th style={thStyle}>作业次数</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={i % 2 === 0 ? trEvenStyle : trOddStyle}>
              {/* v4.3.3 功能3（老师反馈 2026-05-29）：周次/课次/章节/内容/学时 全部可直接表格内编辑（不再只能 JSON） */}
              <td style={tdCenterStyle}>{onRowEdit
                ? <NumInput className="yk-cell-num" value={r.week ?? ''} onChange={(v) => onRowEdit(i, 'week', v === '' ? null : Number(v))} style={cellNumInputStyle} />
                : (r.week ?? '—')}</td>
              <td style={tdCenterStyle}>{onRowEdit
                ? <NumInput className="yk-cell-num" value={r.session ?? ''} onChange={(v) => onRowEdit(i, 'session', v === '' ? null : Number(v))} style={cellNumInputStyle} />
                : (r.session ?? '—')}</td>
              {/* 老师反馈(2026-06-01)：章节列像"五、结业篇"这种长文字会穿出单元格盖住内容列。
                  改为允许换行 + 裁切溢出(whiteSpace:normal + wordBreak + overflow:hidden)，字不再穿出。 */}
              <td style={readonly
                ? { ...tdCenterStyle, background: chapterTint(r.chapter), fontWeight: 700, color: '#1e3a5f', whiteSpace: 'normal', wordBreak: 'break-all', overflow: 'hidden' }
                : { ...tdCenterStyle, whiteSpace: 'normal', wordBreak: 'break-all', overflow: 'hidden' }}>{onRowEdit
                ? <input type="text" value={r.chapter || ''} onChange={(e) => onRowEdit(i, 'chapter', e.target.value)} style={{ ...cellNumInputStyle, maxWidth: '100%' }} placeholder="章节" />
                : (r.chapter || '—')}</td>
              <td style={tdStyle}>{onRowEdit
                ? <textarea value={r.content || ''} onChange={(e) => onRowEdit(i, 'content', e.target.value)} rows={2} style={cellTextAreaStyle} placeholder="教学内容" />
                : <div style={previewClampStyle} title={r.content || ''}>{r.content || '—'}</div>}
                {onRowEdit ? <NumInput aria-label={`第 ${r.session} 节实际分钟数`}
                  placeholder="实际分钟" value={r.durationMinutes ?? ''} style={{ ...cellNumInputStyle, width: '100%', minWidth: 0, boxSizing: 'border-box' }}
                  onChange={value => onRowEdit(i, 'durationMinutes', value === '' ? null : Number(value))} />
                  : r.durationMinutes ? <div>{r.durationMinutes} 分钟</div> : null}</td>
              <td style={{ ...tdCenterStyle, fontWeight: 600, color: '#2563eb' }}>{onRowEdit
                ? <NumInput className="yk-cell-num" value={r.hours ?? ''} onChange={(v) => onRowEdit(i, 'hours', v === '' ? null : Number(v))} style={{ ...cellNumInputStyle, color: '#2563eb', fontWeight: 600 }} />
                : (r.hours ?? '—')}
</td>
              {/* 2026-05-17 v4.2.0 Step 1.5：method 列可编辑 + AI 候选 popover */}
              {/* v4.3.3 老师反馈（2026-05-31）：授课方式列收窄至约 8 个字符，消除横向滚动条 */}
              <td style={{ ...tdCenterStyle, position: 'relative', whiteSpace: 'normal' }}>
                {onRowEdit ? (
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', justifyContent: 'center' }}>
                    <input
                      type="text"
                      value={r.method || ''}
                      onChange={(e) => onRowEdit(i, 'method', e.target.value)}
                      style={{
                        flex: '1 1 auto', minWidth: 0, width: '100%', padding: '3px 6px', fontSize: 13,
                        border: '1px solid #cbd5e1', borderRadius: 3, background: '#fff', boxSizing: 'border-box',
                      }}
                      placeholder="授课方式"
                    />
                    {/* 老师反馈（2026-05-31 三轮）：💡 始终可点——选取 / 增加 / 删除授课方式 */}
                    <button
                      type="button"
                      title="选取 / 增加 / 删除授课方式"
                      onClick={() => setPickerOpenRow(pickerOpenRow === i ? -1 : i)}
                      style={{
                        padding: '2px 6px', fontSize: 14, cursor: 'pointer',
                        background: pickerOpenRow === i ? '#3b82f6' : '#dbeafe',
                        color: pickerOpenRow === i ? '#fff' : '#1e40af',
                        border: '1px solid #93c5fd', borderRadius: 3,
                      }}
                    >💡</button>
                    {pickerOpenRow === i ? (
                      <div style={{
                        position: 'absolute', right: 0, top: '110%', zIndex: 50,
                        minWidth: 320, maxWidth: 380, padding: 12,
                        background: '#fff', border: '1px solid #2563eb', borderRadius: 6,
                        boxShadow: '0 4px 12px rgba(0,0,0,0.15)', textAlign: 'left', fontSize: 12,
                      }}>
                        {/* 老师反馈（2026-05-31 三轮）：当前已选授课方式——可逐个删除 */}
                        <div style={{ marginBottom: 10 }}>
                          <strong style={{ color: '#475569', fontSize: 11 }}>当前授课方式（点 ✕ 删除）</strong>
                          <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {String(r.method || '').split(/[+、,，\s]+/).filter(Boolean).map((m, k) => (
                              <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: '#dbeafe', color: '#1e40af', borderRadius: 12, padding: '2px 6px 2px 10px', fontSize: 11 }}>
                                {m}
                                <button
                                  type="button"
                                  title="删除此方式"
                                  onClick={() => {
                                    const parts = String(r.method || '').split(/[+、,，\s]+/).filter(Boolean).filter((x) => x !== m);
                                    onRowEdit(i, 'method', parts.join('+'));
                                  }}
                                  style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#1e40af', fontWeight: 700, padding: '0 2px', lineHeight: 1 }}
                                >✕</button>
                              </span>
                            ))}
                            {!String(r.method || '').trim() ? <span style={{ color: '#9ca3af', fontSize: 11 }}>（暂无，下方"方法池"点击添加）</span> : null}
                          </div>
                        </div>
                        {r._methodReasoning ? (
                          <div style={{ marginBottom: 10, padding: 8, background: '#eff6ff', borderRadius: 4 }}>
                            <strong style={{ color: '#1e40af' }}>🤖 AI 选择理由</strong>
                            <p style={{ margin: '4px 0 0', color: '#1e3a8a', lineHeight: 1.5 }}>{r._methodReasoning}</p>
                          </div>
                        ) : null}
                        {Array.isArray(r.methodAlternatives) && r.methodAlternatives.length > 0 ? (
                          <div>
                            <strong style={{ color: '#1e40af' }}>💡 其它候选组合</strong>
                            <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                              {r.methodAlternatives.map((alt, j) => (
                                <button
                                  key={j}
                                  onClick={() => { onRowEdit(i, 'method', alt); setPickerOpenRow(-1); }}
                                  style={{
                                    padding: '6px 10px', textAlign: 'left', cursor: 'pointer',
                                    background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: 4,
                                    fontSize: 12, color: '#334155',
                                  }}
                                  title="点击采用此组合"
                                >{alt}</button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                        {methodPool.length > 0 ? (
                          <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed #cbd5e1' }}>
                            <strong style={{ color: '#475569', fontSize: 11 }}>📋 方法池（点击添加）</strong>
                            <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              {methodPool.map((m, j) => (
                                <button
                                  key={j}
                                  onClick={() => {
                                    const curr = String(r.method || '').trim();
                                    const parts = curr ? curr.split(/[+、,，\s]+/).filter(Boolean) : [];
                                    if (!parts.includes(m)) {
                                      onRowEdit(i, 'method', [...parts, m].join('+'));
                                    }
                                  }}
                                  style={{
                                    padding: '2px 8px', cursor: 'pointer', fontSize: 11,
                                    background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 12, color: '#92400e',
                                  }}
                                >+ {m}</button>
                              ))}
                            </div>
                          </div>
                        ) : null}
                        <button
                          onClick={() => setPickerOpenRow(-1)}
                          style={{
                            marginTop: 10, padding: '4px 10px', cursor: 'pointer', fontSize: 11,
                            background: '#fff', border: '1px solid #cbd5e1', borderRadius: 4, color: '#475569',
                          }}
                        >关闭</button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  r.method || '—'
                )}
              </td>
              {/* v4.3.3 功能3：作业次数可编辑 */}
              <td style={tdCenterStyle}>{onRowEdit
                ? <NumInput value={r.homework ?? ''} onChange={(v) => onRowEdit(i, 'homework', v === '' ? null : Number(v))} style={cellNumInputStyle} placeholder="0" />
                : (r.homework === 0 || r.homework == null ? '/' : r.homework)}</td>
            </tr>
          ))}
          {/* 学时合计行 */}
          <tr style={{ background: '#eff6ff', fontWeight: 600 }}>
            <td style={tdCenterStyle} colSpan={4}>合计</td>
            <td style={{ ...tdCenterStyle, fontWeight: 700, color: '#1e40af' }}>{totalHoursFromRows}</td>
            <td style={tdCenterStyle} colSpan={2}>—</td>
          </tr>
        </tbody>
      </table>

      {/* 2026-08-06 老师要求：「考核评价这个板块，虽然没有原始素材，但是需要把框架搭好，
          老师们可以手动填写完成」。所以这里**无条件渲染**——素材里没有考核权重时，
          表格照样出来，只是全空 + 提示老师填。
          H14 注意：不预填任何考核项名称与权重数字（2026-08-05 事故就是 prompt 示例里的
          10/30/40/20 被 AI 原样抄进产物）。占位符只写"如：…"的形式提示，不写进数据。 */}
      <h4 style={{ marginTop: 20, marginBottom: 8, color: '#374151' }}>
        考核评价
        {onEvalEdit ? <span style={{ fontSize: 12, fontWeight: 400, color: '#6b7280', marginLeft: 8 }}>（可直接编辑，改完点上方【保存并确认】）</span> : null}
      </h4>
      {schedule?.evaluation?.approach
        ? <p style={{ color: '#6b7280', fontSize: 13, marginBottom: 8 }}>{schedule.evaluation.approach}</p> : null}
      <EvaluationTable
        evaluation={schedule?.evaluation}
        onEvalEdit={onEvalEdit}
        tableStyle={tableStyle} thStyle={thStyle} tdStyle={tdStyle} tdCenterStyle={tdCenterStyle}
        trEvenStyle={trEvenStyle} trOddStyle={trOddStyle}
      />
    </div>
  );
}

/**
 * SchedulePreviewBanner — B-LV-14（老师反馈：进度表是"颜值担当、第一眼体验"）
 *   只读预览顶部的装饰横幅：国风水墨青渐变 + 柔光气泡 + 关键指标药丸（总学时/章节/次课/每次课学时）。
 *   纯 CSS，无图片依赖。
 */
function SchedulePreviewBanner({ schedule, chapterGroups = [], courseName = '', rows = [] }) {
  const header = schedule?.header || {};
  const totalHours = header.totalHours || 0;
  const weekCount = rows.length;
  const hps = header.hoursPerSession || (weekCount > 0 && totalHours ? Math.round((totalHours / weekCount) * 10) / 10 : '');
  const stats = [
    { label: '总学时', value: totalHours || '—' },
    { label: '章节', value: chapterGroups.length || '—' },
    { label: '次课', value: weekCount || '—' },
    { label: '每次课学时', value: hps || '—' },
  ];
  return (
    <div style={bannerStyle}>
      <span style={{ ...bubbleStyle, width: 130, height: 130, top: -46, right: 36, background: 'rgba(255,255,255,0.18)' }} />
      <span style={{ ...bubbleStyle, width: 72, height: 72, bottom: -26, right: 170, background: 'rgba(255,255,255,0.12)' }} />
      <span style={{ ...bubbleStyle, width: 52, height: 52, top: 18, left: 22, background: 'rgba(255,255,255,0.10)' }} />
      <div style={{ position: 'relative', zIndex: 1 }}>
        <div style={{ fontSize: 12, opacity: 0.85, letterSpacing: 3 }}>教学进度表 · 课程骨架</div>
        <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }}>{courseName || header.courseName || '课程'}</div>
      </div>
      <div style={{ position: 'relative', zIndex: 1, display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
        {stats.map((s, i) => (
          <div key={i} style={statPillStyle}>
            <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1 }}>{s.value}</div>
            <div style={{ fontSize: 11, opacity: 0.85, marginTop: 3 }}>{s.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* 进度表"完整文档式"只读预览（老师反馈：要像教学设计一样的完整预览）：横幅 + 各结构化段落 + 进度表 + 考核评价 */
function SchedSection({ title, children }) {
  return (
    <div style={{ marginBottom: 22 }}>
      <h4 style={{ marginTop: 0, marginBottom: 10, color: '#374151', fontSize: 15, borderLeft: '3px solid #3b82f6', paddingLeft: 10 }}>{title}</h4>
      {children}
    </div>
  );
}

function SchedBulletList({ items }) {
  const list = (Array.isArray(items) ? items : []).filter(Boolean);
  if (!list.length) return <p style={{ color: '#9ca3af', margin: 0 }}>—</p>;
  return (
    <ul style={{ margin: '4px 0 0 18px', padding: 0, lineHeight: 1.8 }}>
      {list.map((t, i) => <li key={i}>{t}</li>)}
    </ul>
  );
}

function ScheduleTextView({ schedule, chapterGroups = [], courseName = '' }) {
  const header = schedule?.header || {};
  const evalApproach = schedule?.evaluation?.approach || '';
  const infoFields = [
    { label: '课程', value: header.courseName || courseName },
    { label: '学校', value: header.school },
    { label: '教学部', value: header.department },
    { label: '教师', value: header.teacher },
    { label: '班级', value: header.className },
    { label: '学期', value: header.semester },
    { label: '教材', value: header.textbook },
  ];
  const totalH = header.totalHours || 0;
  return (
    <div style={{ padding: 8, fontSize: 13, lineHeight: 1.7, color: '#374151' }}>
      <SchedSection title="① 课程信息">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '6px 18px' }}>
          {infoFields.map((f, i) => (
            <div key={i}><strong>{f.label}：</strong>{String(f.value || '').trim() || <span style={{ color: '#dc2626' }}>—（未填）</span>}</div>
          ))}
          {/* 老师反馈(2026-06-01)：只显示 >0 的拆分项，避免"考核 0"零项 + 防止显示之和≠总学时 */}
          <div><strong>学时：</strong>{(() => {
            const t = Number(header.theoryHours) || 0;
            const pr = Number(header.practiceHours) || 0;
            const ex = Number(header.examHours) || 0;
            const parts = [];
            if (t > 0) parts.push(`理论 ${t}`);
            if (pr > 0) parts.push(`实训 ${pr}`);
            if (ex > 0) parts.push(`考核 ${ex}`);
            return `${totalH || '—'}${parts.length ? `（${parts.join(' + ')}）` : ''}`;
          })()}</div>
          {header.hoursPerSession ? <div><strong>每次课学时：</strong>{header.hoursPerSession}</div> : null}
        </div>
      </SchedSection>

      {schedule?.objective ? (
        <SchedSection title="② 教学目的"><p style={{ margin: 0 }}>{schedule.objective}</p></SchedSection>
      ) : null}

      <SchedSection title="③ 教学重点与难点">
        <p style={{ margin: '0 0 2px' }}><strong>教学重点：</strong></p>
        <SchedBulletList items={schedule?.keyPoints} />
        <p style={{ margin: '10px 0 2px' }}><strong>教学难点：</strong></p>
        <SchedBulletList items={schedule?.difficulties} />
      </SchedSection>

      {(Array.isArray(schedule?.methods) && schedule.methods.length) || (Array.isArray(schedule?.experimentTopics) && schedule.experimentTopics.length) ? (
        <SchedSection title="④ 教学方法与实训类目">
          {Array.isArray(schedule?.methods) && schedule.methods.length ? (
            <div style={{ marginBottom: 8 }}>
              <strong>教学方法：</strong>
              <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6, marginLeft: 6 }}>
                {schedule.methods.map((m, i) => (
                  <span key={i} style={{ background: '#eef2ff', color: '#3730a3', borderRadius: 999, padding: '2px 12px', fontSize: 12 }}>{m}</span>
                ))}
              </span>
            </div>
          ) : null}
          {Array.isArray(schedule?.experimentTopics) && schedule.experimentTopics.length ? (
            <div><strong>实训类目：</strong>{schedule.experimentTopics.join(' · ')}</div>
          ) : null}
        </SchedSection>
      ) : null}

      <SchedSection title="⑤ 教学进度安排">
        <SchedulePreviewTable schedule={schedule} methodPool={schedule?.methods || []} readonly />
      </SchedSection>

      {evalApproach && !(schedule?.evaluation?.components && schedule?.evaluation?.weights) ? (
        <SchedSection title="⑥ 考核评价"><p style={{ margin: 0 }}>{evalApproach}</p></SchedSection>
      ) : null}
    </div>
  );
}

function SchedulePreviewDocument({ schedule, chapterGroups = [], courseName = '', rows = [], illustration, onGenerateIllustration, illustrationBusy, illustrationError, dirty }) {
  return (
    <div className="v2-preview-enhanced">
      <SchedulePreviewBanner schedule={schedule} chapterGroups={chapterGroups} courseName={courseName} rows={rows} />
      <figure style={{ margin: '20px 0', padding: 16, background: '#f5f8fc', borderRadius: 12 }}>
        {illustration?.status === 'ready' && illustration.imagePath ? <img
          src={`${window.__YUKE_WEB__?.base || '/yuke'}/files?p=${encodeURIComponent(illustration.imagePath)}`}
          alt="教学进度表课程主题配图" style={{ display: 'block', width: '100%', height: 'auto', borderRadius: 8 }} /> : null}
        <figcaption style={{ marginTop: 8 }}>Seedream 课程主题配图 · AI生成，需老师审阅</figcaption>
        <p role="status">{illustrationBusy ? '正在处理，请查看下方过程记录…' : illustration?.status === 'ready' ? '配图已保存，导出 Word 时一并带入。' : illustration?.error || '尚未生成配图，可单独生成，无需重新生成正文。'}</p>
        {illustrationError && <p role="alert">{illustrationError}</p>}
        {dirty && <p>正文有未保存的修改，请先保存，再更新配图。</p>}
        {illustration?.status !== 'ready' && <button className="v2-btn" disabled={illustrationBusy || dirty} onClick={onGenerateIllustration}>
          {illustrationBusy ? '配图处理中…' : illustration?.status === 'stale' ? '更新 Seedream 配图' : '生成 / 补生成 Seedream 配图'}
        </button>}
      </figure>
      <ScheduleTextView schedule={schedule} chapterGroups={chapterGroups} courseName={courseName} />
    </div>
  );
}

// B-LV-14：装饰横幅 + 章节色带样式（国风水墨青系，柔和不刺眼）
const bannerStyle = { position: 'relative', overflow: 'hidden', margin: '8px 0 14px', padding: '18px 22px', borderRadius: 14, color: '#fff', background: 'linear-gradient(120deg, #2b5876 0%, #4e7ba6 45%, #3a8891 100%)', boxShadow: '0 6px 20px rgba(43,88,118,0.25)' };
const bubbleStyle = { position: 'absolute', borderRadius: '50%', filter: 'blur(1px)', pointerEvents: 'none' };
const statPillStyle = { background: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.28)', borderRadius: 10, padding: '8px 16px', minWidth: 62, textAlign: 'center' };
// 章节色带：7 种淡色循环（淡蓝/淡绿/淡橙/淡紫/淡青/淡黄/淡靛），只读预览给章节列上底色分组
const CHAPTER_TINTS = ['#eaf3fb', '#eef7ee', '#fdf3ea', '#f5eef9', '#eaf8f8', '#fcf6e6', '#eef0fb'];

const tableStyle = {
  width: '100%',
  tableLayout: 'fixed',   // v4.3.3：定宽布局，配合 <colgroup> 让 7 列严格按比例分配，不被内容撑溢出
  borderCollapse: 'collapse',
  fontSize: 13,
  fontFamily: 'Microsoft YaHei, sans-serif',
};
const thStyle = {
  background: '#D5E8F0',
  padding: '8px 6px',
  border: '1px solid #BBBBBB',
  fontWeight: 600,
  textAlign: 'center',
  // v4.3.3：定宽布局下表头允许换行（不再 nowrap），窄列也不会撑溢出或裁切
  whiteSpace: 'normal',
  wordBreak: 'break-word',
};
const tdStyle = {
  padding: '6px 10px',
  border: '1px solid #BBBBBB',
  verticalAlign: 'middle',
};
const tdCenterStyle = { ...tdStyle, textAlign: 'center', whiteSpace: 'nowrap' };
const trEvenStyle = { background: '#FFFFFF' };
const trOddStyle = { background: '#FAFBFC' };
// v4.3.3 功能3：进度表单元格可编辑输入框样式
// v4.3.3 老师反馈（2026-05-31）：定宽布局下数字框宽度随列自适应（100% + border-box），不再用固定 px 撑溢出
// D2 修复（2026-07-13 v4.5.0 版本测试）：周次/课次/学时列仅 7% 宽，number 输入框的 spinner
//   把文字空间挤到 0，值"看着是空的"（数据其实在）。去 spinner（配 v2.css .yk-cell-num）+ 收紧内边距。
const cellNumInputStyle = { width: '100%', maxWidth: 60, minWidth: 26, padding: '3px 2px', fontSize: 13, textAlign: 'center', border: '1px solid #cbd5e1', borderRadius: 3, background: '#fff', boxSizing: 'border-box', MozAppearance: 'textfield' };
// v4.3.3 老师反馈（2026-05-31）：教学内容框随列宽 100% 自适应、默认 2 行高度（不撑高行），整表紧凑且永不横向滚动
const cellTextAreaStyle = { width: '100%', minWidth: 0, height: 44, padding: '4px 6px', fontSize: 13, lineHeight: 1.5, border: '1px solid #cbd5e1', borderRadius: 3, background: '#fff', resize: 'vertical', fontFamily: 'inherit', boxSizing: 'border-box' };
// v4.3.3 老师反馈（2026-05-31 二轮）：只读预览的"教学内容"最多显示 2 行，超出省略号（悬浮 title 看全文），整表整洁
const previewClampStyle = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', lineHeight: 1.5, wordBreak: 'break-word' };
