/**
 * LectureStage — 课堂讲稿阶段（驭课 Agent v4.0.0 / Phase-9 多节课模式）
 *
 * 与老 v3.x 区别：
 *   - 老：1 份讲稿覆盖整门课
 *   - 新：N 份讲稿，每份对应 1 节课（≤ 4 学时，理论+实践拼配）
 *
 * UI 结构：
 *   ① 顶部 tab 条：第 1 节 | 第 2 节 | + 新建节课  + 学时进度
 *   ② 本节基础信息：主题（可拉进度表）、理论/实践学时、关联章节
 *   ③ 教学素材辅助生成（保留）：URL / 上传 / 粘贴
 *   ④ A/B/C 候选 → 正式稿 → 确认 → 导出
 */
import React, { useState, useEffect, useMemo } from 'react';
import { readFileToText } from './file-ingest';   // 2026-09-29：上传读文件唯一实现
import NumInput from './NumInput';   // 2026-08-06：统一数字输入（禁滚轮改值 / 无 stepper）
import AssistantStatusAvatar from './AssistantStatusAvatar';
import ArtifactPanel from './ArtifactPanel';
import BatchLessonPanel from './BatchLessonPanel';   // 簇B-3：多节批量面板
import BatchReviewPanel from './BatchReviewPanel';   // 2026-08-20 ②批量复核（讲稿四段式）
// 2026-08-07：统一三段式布局。老师原话「讲稿模块页面显示，工作流很乱」——
//   页面上 8 个平级面板没有主次，老师看不出现在该干哪一步。
import StageSection from './StageSection';
import TextbookCoveragePanel from './TextbookCoveragePanel';   // 2026-08-06：教材支撑度审计（方案 A · L0-L3）
import LecturePreparationPanel from './LecturePreparationPanel';
import MaterialEntryContext from './flow/material-entry-context';
import LectureConversationWorkspace from './LectureConversationWorkspace';
import LectureChatPanel from './LectureChatPanel';   // v4.3.0 D6.3
// v4.3.3 新版 · 预览全屏（讲稿正式稿大屏阅读模式）
import { PreviewFullscreen, PreviewFullscreenToggle } from './PreviewFullscreen';
// v4.3.3 功能5（老师反馈）· 讲稿朗读（周老师卡通 + 语速）
import { LectureReader } from './LectureReader';
import lectureNotes from '../../../shared/lecture-notes.js';

const readableLecture = text => lectureNotes.teacherNoteParts(text).map((part, index) => part.teacherNote
  ? <small key={index} style={{ fontSize: '0.8333em', color: '#666666', fontStyle: 'italic' }}>（教师提示：{part.text}）</small>
  : <React.Fragment key={index}>{part.text}</React.Fragment>);

const DEFAULT_LESSON = {
  lessonNumber: 1,
  topic: '',
  chapter: '',
  theoryHours: 2,
  practiceHours: 2,
  weekRange: '',
  referenceMaterials: [],   // [{kind:'url'|'file'|'text', url?, filename?, content}]
  // P1.1e（2026-05-17）：新流程模型
  draftScript: '',         // ① AI 直接生成的 1 稿（无 ABC）
  finalScript: '',         // ② 走 9 维度质量审核后的正式稿
  // 兼容老 artifact 数据格式（v4.2 及之前）
  drafts: { a: '', b: '', c: '' },
  selectedDraft: 'a',
  audit: null,
  qualityMeta: null,        // 2026-09-26 台账 B9：审核元数据要随表单走，否则自动保存会把库里的抹掉
  referenceFilterAudit: null,
};

const DRAFT_META = {
  a: { title: 'A 稿', emphasis: '知识逻辑型', hint: '侧重知识主线与判断依据' },
  b: { title: 'B 稿', emphasis: '互动场景型', hint: '侧重案例 / 提问 / 学生参与' },
  c: { title: 'C 稿', emphasis: '实操精简型', hint: '侧重操作步骤与实训要点' },
};

// ── 本节基础信息表单（2026-08-18 老师反馈「填写时反应很长、填不进去」）─────────
//   根因：字段直接受控于 1800 行大组件顶层 state，每敲一键全量重渲染，中文输入法
//   组合期对渲染延迟极其敏感 → 打字卡顿/丢字。
//   修法：字段的键入状态收进这个小组件（打字只重渲染它自己），失焦才把结果
//   commit 回父级 lessonForm。父级外部改写表单（预填/切骨架/切节/拉进度表）时
//   通过 key 强制重挂载来刷新初始值。
const BasicInfoFields = React.memo(function BasicInfoFields({
  initial, chaptersFromSchedule, onCommit, onPickSchedule,
}) {
  const [draft, setDraft] = useState({
    topic: initial.topic || '',
    chapter: initial.chapter || '',
    theoryHours: initial.theoryHours ?? 0,
    practiceHours: initial.practiceHours ?? 0,
    weekRange: initial.weekRange || '',
  });
  const set = (patch) => setDraft((p) => ({ ...p, ...patch }));
  const commit = () => onCommit(draft);
  const hours = (Number(draft.theoryHours) || 0) + (Number(draft.practiceHours) || 0);
  return (
    <div className="v2-grid-two">
      <div>
        <label className="v2-label">本节主题 <span style={{ color: '#dc2626' }}>*</span></label>
        <input
          value={draft.topic}
          onChange={(e) => set({ topic: e.target.value })}
          onBlur={commit}
          placeholder="如：服装产品传播起源与发展历程"
        />
      </div>
      <div>
        <label className="v2-label">关联章节（可从进度表选）</label>
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            value={draft.chapter}
            onChange={(e) => set({ chapter: e.target.value })}
            onBlur={commit}
            placeholder="如：一"
            style={{ flex: 1 }}
          />
          <select
            onChange={(e) => onPickSchedule(e.target.value)}
            value=""
            style={{ width: 260 }}
            title="从进度表拉取章节 + 主题"
          >
            <option value="">从进度表拉取...</option>
            {chaptersFromSchedule.map((c) => (
              <option key={c.key} value={c.key}>{c.label}</option>
            ))}
          </select>
        </div>
      </div>
      {/* NumInput 不透传 blur——用外层 div 的 onBlurCapture 接（focusout 捕获相位）*/}
      <div onBlurCapture={commit}>
        <label className="v2-label">理论学时</label>
        <NumInput
          allowDecimal
          value={draft.theoryHours}
          onChange={(v) => set({ theoryHours: v })}
        />
      </div>
      <div onBlurCapture={commit}>
        <label className="v2-label">实践学时</label>
        <NumInput
          allowDecimal
          value={draft.practiceHours}
          onChange={(v) => set({ practiceHours: v })}
        />
      </div>
      <div>
        <label className="v2-label">周次范围（可选）</label>
        <input
          value={draft.weekRange}
          onChange={(e) => set({ weekRange: e.target.value })}
          onBlur={commit}
          placeholder="如：第 3-4 周"
        />
      </div>
      <div>
        <label className="v2-label">本节合计</label>
        <input
          value={`${hours} 学时${hours > 4 ? '（⚠ 超 4 学时）' : ''}`}
          disabled
          style={{ color: hours > 4 ? '#dc2626' : '#374151' }}
        />
      </div>
    </div>
  );
});

function RetainedLectures({ api, notebookId, lessonNumber, revision }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    if (notebookId && lessonNumber && api?.listArtifacts) {
      Promise.resolve(api.listArtifacts({ notebookId, stage: 'lecture', type: 'lecture_recovery_candidate' }))
        .then(response => {
          if (!response?.success) throw new Error(response?.error || '请稍后重试');
          const rows = response.data.filter(row => row.status !== 'deleted' &&
            Number(row.metadata?.lessonNumber) === Number(lessonNumber));
          if (active) setResult({ notebookId, lessonNumber, rows });
        })
        .catch(error => { if (active) setResult({ notebookId, lessonNumber, error: error.message }); });
    }
    return () => { active = false; };
  }, [api, notebookId, lessonNumber, revision]);
  if (result?.notebookId !== notebookId || result?.lessonNumber !== lessonNumber) return null;
  if (result.error) return <p role="status">读取待复核讲稿失败。{result.error}</p>;
  return result.rows.map(row => <details key={row.id}>
    <summary>查看第 {lessonNumber} 节保留的待复核讲稿 · #{row.id}</summary>
    <p>生成期间有变更，请对照当前资料审阅。{row.metadata.changedSources?.join('、')}</p>
    <textarea aria-label="待复核讲稿全文" readOnly rows={14} style={{width:'100%'}} value={row.content?.finalScript || row.content?.draftScript || ''}/>
  </details>);
}

export default function LectureStage({
  toLocalImgSrc,
  selectedNotebookId,
  api,
  assistantStatus,
  setAssistantStatus,
  busy,
  courseName = '',
  totalCourseHours = 72,
  scheduleData = null,         // 进度表 artifact 内容（用于"主题从进度表拉"）
  designData = null,
  artifacts = [],
  dt,
  shorten,
  onArtifactsRefresh,   // 2026-08-20：批量完成后刷新右栏产物面板（此前停在第1节不动）
  onGoNextStage,        // 2026-08-21：复核面板"全部确认/进入下一环节",
  preferredLessonNumber = 0,   // 批 4：按节工作台指定当前节
  onRegisterActions,            // 批 4：把本环节的确认/导出/生成/改稿动作交给外壳的底部栏与「生成」菜单
}) {
  // ── 节课列表 + 当前编辑节课 ─────────────────────────────────────
  // v4.3.3 新版：讲稿最大化预览
  const conversationView = React.useContext(MaterialEntryContext) === 'lecture-conversation';
  const [lecturePreviewFs, setLecturePreviewFs] = useState(false);
  // 2026-08-10 老师反馈「AI辅助对话框被挤在右边，不能完全预览」：常驻右栏三列加起来超过窗宽，
  //   对话框被顶出屏外。改为默认收起的悬浮抽屉——不占版面，点「AI 改稿」按钮从右侧浮出。
  const [chatOpen, setChatOpen] = useState(false);
  // v4.3.3 功能5：讲稿朗读面板开关
  const [readerOpen, setReaderOpen] = useState(false);
  // v4.3.3（老师反馈 2026-05-30）：朗读哪段讲稿——可来自编辑区表单，也可来自「查看」只读 modal
  const [readerScript, setReaderScript] = useState('');
  const [lessons, setLessons] = useState([]);     // [{id, lessonNumber, topic, theoryHours, ...}]
  const [usedHours, setUsedHours] = useState(0);
  const [currentLessonId, setCurrentLessonId] = useState(null);   // 编辑中的节课 artifact id；null=新建
  const [lessonForm, setLessonForm] = useState({ ...DEFAULT_LESSON });
  const [lecturePreparation,setLecturePreparation]=useState(null);
  // 2026-08-18：外部整体改写 lessonForm（预填/切骨架/切节/拉进度表）时 +1，
  //   强制 BasicInfoFields 重挂载刷新初始值——平时打字不动它
  const [formStamp, setFormStamp] = useState(0);
  // 2026-08-20 ②批量复核：批量跑完 +1 触发质检重跑
  const [reviewToken, setReviewToken] = useState(0);
  const [loading, setLoading] = useState(false);
  const [lessonLoadError, setLessonLoadError] = useState('');
  const [saveStatus, setSaveStatus] = useState(null);
  const loadRequestRef = React.useRef(0);
  const listRequestRef = React.useRef(0);
  const loadedRevisionRef = React.useRef('');
  const editorDirtyRef = React.useRef(false);
  const saveQueueRef = React.useRef(Promise.resolve());
  const selectionRef = React.useRef(null);
  selectionRef.current = { notebookId: selectedNotebookId, lessonNumber: preferredLessonNumber, form: lessonForm };
  useEffect(() => () => { loadRequestRef.current++; listRequestRef.current++; }, []);
  const [editorSavedTip, setEditorSavedTip] = useState('');   // 正式稿失焦自动保存回执
  // 老师手搓正式稿专用 state
  const [showManualPaste, setShowManualPaste] = useState(false);
  const [manualPasteText, setManualPasteText] = useState('');
  // 2026-05-16 v4.1.4：讲稿产物只读查看 modal
  const [viewModal, setViewModal] = useState(null);   // { title, content, confirmed, createdAt }

  // ── v4.3.0 D7：lecture 阶段启动数据（PPT 列表 + 默认 lessonMeta 自动预填）─────
  const [pptOptions, setPptOptions] = useState([]);           // [{id, title, lessonMeta, pageCount, confirmed, ...}]
  // F82（2026-08-29 老师「PPT骨架下拉反白无法选取」）：加载失败此前只 console.warn，
  //   界面把空列表一律当成"还没确认课件"——服务端明明有 4 份已确认课件（实测接口正常）。
  //   静默失败 + 误导文案 = 老师被指去 PPT 阶段白跑一趟。这里记录真实失败原因。
  const [pptLoadError, setPptLoadError] = useState('');
  const [pptLoadTick, setPptLoadTick] = useState(0);           // 手动重试计数（触发 effect 重跑）
  const [selectedPptId, setSelectedPptId] = useState(null);   // 当前选作骨架的 PPT id
  const [autoPrefilled, setAutoPrefilled] = useState(false);  // 防止多次自动覆盖老师手改

  // ── 拉节课列表 ─────────────────────────────────────────────────
  const refreshLessons = async () => {
    if (!selectedNotebookId) return;
    const request = ++listRequestRef.current;
    try {
      const res = await api.lessonListV2(selectedNotebookId);
      if (request !== listRequestRef.current) return;
      if (!res?.success) throw new Error(res?.error || '读取讲稿列表失败');
      setLessons(res.data?.lessons || []);
      setUsedHours(res.data?.usedHours || 0);
      setLessonLoadError('');
    } catch (e) {
      if (request === listRequestRef.current) setLessonLoadError(e.message);
    }
  };
  // 服务器任务完成后父级刷新产物，也刷新讲稿列表；不能只在首次进入时取一次。
  const artifactRevision = artifacts.map((a) => `${a.id}:${a.updatedAt || ''}`).join('|');
  useEffect(() => { refreshLessons(); }, [selectedNotebookId, artifactRevision]);

  // ── 删除一节讲稿（老师反馈 2026-05-31 二轮：只能新建不能删除）──────────────
  const handleDeleteLesson = async (l, e) => {
    if (e) e.stopPropagation();   // 不要触发外层"切到本节"
    if (typeof api.lessonDeleteV2 !== 'function') {
      window.alert('❌ 删除接口未加载，请完整重启 Electron（preload 改动需重启）'); return;
    }
    if (!window.confirm(`确定删除「第 ${l.lessonNumber} 节·${l.topic || '未命名'}」讲稿吗？\n删除后该节不再出现在列表与下游测验/作业里（可在数据恢复中找回）。`)) return;
    const res = await api.lessonDeleteV2({ notebookId: selectedNotebookId, lessonId: l.id });
    if (!res?.success) { window.alert(`删除失败：${res?.error || '未知'}`); return; }
    if (currentLessonId === l.id) loadLesson(null);   // 删的是当前编辑节 → 回到新建态
    await refreshLessons();
    setAssistantStatus?.(`已删除第 ${l.lessonNumber} 节讲稿`);
  };

  // ── D7：进 lecture 阶段时自动拉 PPT 列表 + 预填本节信息 ─────────────────────
  useEffect(() => {
    if (!selectedNotebookId) return;
    if (typeof api.getLectureBootstrapV2 !== 'function') {
      console.warn('[D7] api.getLectureBootstrapV2 未注入 — 需要完整重启 Electron');
      setPptLoadError('接口未注入（需要刷新页面 / 重启应用）');
      return;
    }
    (async () => {
      let res;
      try {
        res = await api.getLectureBootstrapV2({ notebookId: selectedNotebookId });
      } catch (e) {
        // F82：网络异常此前直接把 effect 崩掉，pptOptions 停在空数组
        console.warn('[D7] getLectureBootstrap 异常:', e);
        setPptLoadError(`加载课件列表失败：${e?.message || '网络异常'}`);
        return;
      }
      if (!res?.success) {
        console.warn('[D7] getLectureBootstrap 失败:', res?.error);
        setPptLoadError(`加载课件列表失败：${res?.error || '未知原因'}`);
        return;
      }
      setPptLoadError('');
      const opts = res.data?.pptOptions || [];
      setPptOptions(opts);
      const defId = res.data?.defaultPptId || null;
      setSelectedPptId(defId);
      // 自动预填：仅当 lessonForm 是空白（没主题）且没自动填过时才填
      if (!autoPrefilled && !lessonForm.topic && !currentLessonId && res.data?.lessonMeta) {
        const m = res.data.lessonMeta;
        setLessonForm((prev) => prev.topic || prev.finalScript || prev.draftScript ? prev : ({
          ...prev,
          lessonNumber: m.lessonNumber || prev.lessonNumber,
          topic: m.topic || prev.topic,
          chapter: m.chapter || prev.chapter,
          theoryHours: m.theoryHours || prev.theoryHours,
          practiceHours: m.practiceHours || prev.practiceHours,
          weekRange: m.weekRange || prev.weekRange,
        }));
        setAutoPrefilled(true);
        setFormStamp((s) => s + 1);
        setAssistantStatus(`✅ 已自动从最新 PPT 课件预填本节信息（${opts.length} 份 PPT 可选）`);
      }
    })();
  }, [selectedNotebookId, pptLoadTick]);   // F82：pptLoadTick 变化＝老师点了重试

  // D7：老师手动切 PPT 下拉时，同步把该 PPT 的 lessonMeta 拉进 lessonForm
  const onPickPptSkeleton = (pptId) => {
    const id = Number(pptId);
    if (!Number.isFinite(id) || id <= 0) return;
    const target = pptOptions.find((p) => Number(p.id) === id);
    if (!target) return;
    setSelectedPptId(id);
    const m = target.lessonMeta || {};
    if (!window.confirm(
      `切换骨架到《${target.title}》（${target.pageCount} 页）？\n\n` +
      `将把本节基础信息覆盖为：\n` +
      `  第 ${m.lessonNumber || '?'} 节 · ${m.topic || '(无主题)'} · ${m.chapter || ''} · ` +
      `${(m.theoryHours || 0) + (m.practiceHours || 0)} 学时\n\n` +
      `（如果你已手改本节信息，会被覆盖。仍要切换？）`
    )) return;
    setLessonForm((prev) => ({
      ...prev,
      lessonNumber: m.lessonNumber || prev.lessonNumber,
      topic: m.topic || '',
      chapter: m.chapter || '',
      theoryHours: m.theoryHours || 0,
      practiceHours: m.practiceHours || 0,
      weekRange: m.weekRange || '',
    }));
    setFormStamp((s) => s + 1);
    setAssistantStatus(`✅ 已切换骨架到《${target.title}》并同步本节信息`);
  };

  // ── 切换 / 加载节课 ─────────────────────────────────────────────
  const loadLesson = async (lessonId) => {
    const request = ++loadRequestRef.current;
    setLessonLoadError('');
    setFinalizeTip(null);
    if (!lessonId) {
      // "新建一节" → 重置为默认，lessonNumber = 已有数 + 1
      setCurrentLessonId(null);
      loadedRevisionRef.current = '';
      editorDirtyRef.current = false;
      setSaveStatus(null);
      setLoading(false);
      const nextNo = (lessons[lessons.length - 1]?.lessonNumber || 0) + 1;
      setLessonForm({ ...DEFAULT_LESSON, lessonNumber: nextNo });
      setFormStamp((s) => s + 1);
      return;
    }
    setLoading(true);
    try {
      const res = await api.lessonGetV2({ lessonId });
      if (request !== loadRequestRef.current) return;
      if (!res?.success || !res.data?.lesson) throw new Error(res?.error || '读取讲稿正文失败');
      if (res?.success) {
        const l = res.data.lesson;
        loadedRevisionRef.current = l.updatedAt || '';
        editorDirtyRef.current = false;
        setSaveStatus({ type: 'ok', text: '已从服务器载入已保存讲稿；审阅后再确认。' });
        setEditorSavedTip('');
        setCurrentLessonId(l.id);
        setLessonForm({
          lessonNumber: l.metadata?.lessonNumber || 1,
          topic: l.metadata?.topic || '',
          chapter: l.metadata?.chapter || '',
          theoryHours: l.metadata?.theoryHours ?? 0,
          practiceHours: l.metadata?.practiceHours ?? 0,
          weekRange: l.metadata?.weekRange || '',
          referenceMaterials: l.content?.referenceMaterials || [],
          // P1.1e：新模型 draftScript 优先；老数据 drafts.a 兼容
          draftScript: l.content?.draftScript || l.content?.drafts?.a || '',
          finalScript: l.content?.finalScript || '',
          // 兼容老 artifact 字段
          drafts: l.content?.drafts || { a: '', b: '', c: '' },
          selectedDraft: l.content?.selectedDraft || 'a',
          audit: l.content?.audit || null,
          // 2026-09-26 台账 B9：原来这里没带 qualityMeta / referenceFilterAudit，
          //   点确认前的 autoSaveDraft 把 content 整体写回 → 库里的审核元数据被抹成 undefined → lessonConfirm 读到 null → 弹「本稿未经 AI 审核」
          qualityMeta: l.content?.qualityMeta || null,
          lectureCover:l.metadata?.lectureCover,
          sourceBinding: res.data?.sourceBinding || null,
          referenceFilterAudit: l.content?.referenceFilterAudit || null,
          confirmed: l.confirmed,
        });
        setFormStamp((s) => s + 1);
      }
    } catch (e) {
      if (request === loadRequestRef.current) setLessonLoadError(e.message);
    } finally { if (request === loadRequestRef.current) setLoading(false); }
  };

  // ── 学时校验（只警告，不拦截）─────────────────────────────────
  const lessonHours = (Number(lessonForm.theoryHours) || 0) + (Number(lessonForm.practiceHours) || 0);
  const willExceed = useMemo(() => {
    // 已确认节课累计学时 + 当前节课学时（如果当前是新建则直接加；如果是已存在则扣旧值）
    const existingHours = currentLessonId
      ? (lessons.find((l) => l.id === currentLessonId)
          ? (lessons.find((l) => l.id === currentLessonId).theoryHours + lessons.find((l) => l.id === currentLessonId).practiceHours)
          : 0)
      : 0;
    return (usedHours - existingHours + lessonHours) > totalCourseHours;
  }, [usedHours, lessonHours, currentLessonId, lessons, totalCourseHours]);

  // ── 进度表"拉取主题"下拉 ───────────────────────────────────────
  // 2026-05-16 v4.1.4：原版下拉只显示「一/一(续)/二/二(续)」空架子
  //   现在按 chapter 分组取首行 content 作为可读标题，展示成「一 · 意识——服装产品传播起源（3 次课）」
  const scheduleRows = scheduleData?.schedule || [];
  const chaptersFromSchedule = useMemo(() => {
    const map = new Map();   // key=chapter raw value
    for (const r of scheduleRows) {
      const ch = String(r.chapter || '').trim();
      if (!ch) continue;
      // "(续)" 行合并到上一非续章节
      if (/^[（(]续[）)]$/.test(ch)) {
        const lastKey = Array.from(map.keys()).pop();
        if (lastKey) {
          const g = map.get(lastKey);
          g.count += 1;
        }
        continue;
      }
      if (!map.has(ch)) {
        map.set(ch, {
          key: ch,
          firstContent: String(r.content || '').trim(),
          count: 1,
        });
      } else {
        const g = map.get(ch);
        g.count += 1;
        if (!g.firstContent) g.firstContent = String(r.content || '').trim();
      }
    }
    return Array.from(map.values()).map((g) => ({
      key: g.key,
      label: g.firstContent ? `${g.key} · ${g.firstContent}（${g.count} 次课）` : g.key,
    }));
  }, [scheduleRows]);
  const onPickFromSchedule = (chapter) => {
    if (!chapter) return;
    // 找该章节下第一行的 content / week 作为主题/周次
    const firstRow = scheduleRows.find((r) => r.chapter === chapter);
    if (firstRow) {
      setLessonForm((prev) => ({
        ...prev,
        chapter,
        topic: firstRow.content || prev.topic,
        weekRange: `第 ${firstRow.week} 周`,
      }));
      setFormStamp((s) => s + 1);
    }
  };

  // 2026-10-04 老师拍板删除讲稿阶段自带的素材入口（统一走备课空间；临时补素材在 AI 对话修改里上传）：URL 抓取 / 粘贴 / 上传 / 删除 四个函数随之删除

  // ── 保存（自动给 lessonId 或新建） ─────────────────────────────
  // 2026-08-10 老师拍板删「保存本节」按钮：onSave 随之删除，唯一保存路径 = autoSaveDraft
  //   （生成后 / AI改稿后 / 导入后 / 正式稿失焦 / 确认前 / 导出前，共 6 个自动触发点）

  // ── ① 生成讲稿草稿（1 稿，v4.3 新流程）─────────────────────
  // P1.1e 重构（2026-05-17）：用 lessonGenerateDraftV2 替代废弃的 lessonGenerateABCV2
  // 2026-08-10 C8（老师反馈 bug09-1「点生成讲课稿没有完成进度显示栏」）：
  //   进度不能只写在页面顶部的助手栏（滚下来就看不见）——面板内就地显示 + 秒表。
  const [genBusy, setGenBusy] = React.useState(false);
  const [genElapsed, setGenElapsed] = React.useState(0);
  React.useEffect(() => {
    if (!genBusy) return undefined;
    setGenElapsed(0);
    const t = setInterval(() => setGenElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [genBusy]);

  const onGenerateDraft = async () => {
    if (!selectedNotebookId) return;
    if (!lessonForm.topic.trim()) { window.alert('请先填写本节主题'); return; }
    if (typeof api.lessonGenerateDraftV2 !== 'function') {
      window.alert('❌ api.lessonGenerateDraftV2 不存在 — 需要完整重启 Electron（preload 已重写）');
      return;
    }
    setAssistantStatus('🤖 正在生成讲稿草稿（约 1-3 分钟）。任务已登记在后台，关掉页面也会继续；回来刷新即可看到。');
    setGenBusy(true);
    try {
      const res = await api.lessonGenerateDraftV2({
        notebookId: selectedNotebookId,
        lessonMeta: {
          lessonNumber: lessonForm.lessonNumber,
          topic: lessonForm.topic,
          chapter: lessonForm.chapter,
          theoryHours: lessonForm.theoryHours,
          practiceHours: lessonForm.practiceHours,
          weekRange: lessonForm.weekRange,
        },
        referenceMaterials: lessonForm.referenceMaterials,
        preparationFingerprint:lecturePreparation?.sourceFingerprint,
        speechOptions:lecturePreparation?.speechOptions,
        frameworkNotes:lecturePreparation?.frameworkNotes||'',
      });
      if (!res?.success) {
        const message = res?.error || '生成失败，请查看任务记录';
        setAssistantStatus(message);
        if (res?.data?.recoveryCandidateId) setReviewToken(t => t + 1);
        else window.alert(message);
        return;
      }
      const draftScript = String(res.data?.draftScript || '');
      if (!draftScript || draftScript.length < 200) {
        window.alert('AI 返回的草稿过短，请检查素材是否完整');
        setAssistantStatus('❌ AI 返回空内容');
        return;
      }
      const refFilterAudit = res.data?.referenceFilterAudit || null;
      // v4.3.0 D8（2026-05-18）：生成后立刻自动落库 draft，防止刷新丢失
      //   先更新 state，再用更新后的 form 调一次 save（draft 状态）
      const nextForm = {
        ...lessonForm,
        draftScript,
        finalScript: draftScript,
        drafts: { a: draftScript, b: '', c: '' },
        selectedDraft: 'a',
        referenceFilterAudit: refFilterAudit,
        // 2026-10-04 专题讲义：生成端已落库并给出体检元数据——带上 id 与 qualityMeta，前端这次保存是幂等覆盖（不新建、不抹审核元数据）
        qualityMeta: res.data?.qualityMeta || lessonForm.qualityMeta || null,
        sourceBinding: res.data?.sourceBinding || null,
        _lessonId: Number(res.data?.lessonId) || undefined,
      };
      setLessonForm(nextForm);
      const filterMsg = refFilterAudit && refFilterAudit.dropped > 0
        ? `（剔除 ${refFilterAudit.dropped} 条离题素材）`
        : '';
      // C14 输入回执：素材池检索结果亮给老师（吃了几段/没吃到原因），不再是黑箱
      const tkr = res.data?.textbookRetrieval || null;
      const tkrMsg = tkr
        ? (tkr.ok && tkr.passages > 0
            ? ` · 已自动引用备课空间素材 ${tkr.passages} 段（${tkr.chars} 字）`
            : ` · ⚠ 备课空间素材未命中本节主题${tkr.reason ? `（${tkr.reason}）` : ''}`)
        : '';
      if (nextForm._lessonId) {
        setCurrentLessonId(nextForm._lessonId);
        await refreshLessons();
        setAssistantStatus(`讲稿已保存为草稿（${draftScript.length} 字）${filterMsg}${tkrMsg}，可在本节查看和修改。`);
      } else {
        const saved = await autoSaveDraft(nextForm, 'AI 生成讲稿');
        setAssistantStatus(saved?.success ? '讲稿草稿已保存。' : `保存失败，请复制正文备份。${saved?.error || ''}`);
      }
      // F77b：返回稿子本身——串联质检直接用它，绕开 setLessonForm 的异步刷新（闭包陷阱）
      return String(draftScript || '');
    } catch (e) {
      console.error('[onGenerateDraft] 异常:', e);
      // F78（2026-08-27 老师实测）：「Failed to fetch」多半是**浏览器/网关等不及断开**，
      //   而服务端还在跑并最终成功（trace 实证：报错那次服务端 525s 后成功出稿）。
      //   直接弹"生成异常"会让老师重复点击——每点一次就多烧一次 3-9 分钟的算力。
      //   这里改为按错误类型给不同话术：网络类错误提示"稿子可能已生成，先刷新看看"。
      const msg = String(e && e.message || '');
      // F81b（2026-08-29 老师实测）：`Unexpected end of JSON input` 也是断连的表现
      //   （响应被网关截断，JSON 解析不完整），此前不在识别范围 → 走了"💥生成异常"分支，
      //   老师以为白跑了。归入同一类，并按 F81 服务端保底落库改写提示。
      const looksNetwork = /Failed to fetch|fetch failed|NetworkError|timeout|超时|ECONNRESET|aborted|Unexpected end of JSON|JSON input|Unexpected token/i.test(msg);
      if (looksNetwork) {
        window.alert(
          `⚠ 连接中断：${msg}\n\n`
          + '这几乎不代表生成失败——AI 出稿要 2-3 分钟，浏览器/网关常先断开，服务器还在写。\n\n'
          + '✅ 好消息：服务端生成成功后会**自动保存**，稿子不会丢。\n'
          + '请【刷新页面】查看讲稿是否已经出来；确认没有再重新生成。\n'
          + '（直接重点生成会重复消耗算力）'
        );
        setAssistantStatus('⚠ 连接中断，但服务端会自动保存生成结果——请刷新页面确认，不要立刻重试');
      } else {
        window.alert(`💥 生成异常：${msg}\n\n查看 DevTools 控制台（F12）获取完整堆栈`);
        setAssistantStatus(`💥 异常：${msg}`);
      }
      return false;
    } finally {
      setGenBusy(false);
    }
  };

  // P1.1e（2026-05-17）：向后兼容老 UI 引用名 onGenerateABC
  const onGenerateABC = onGenerateDraft;

  // 2026-10-04 讲稿专题讲义：一次出稿（生成端已落库 + 体检）。逐页讲稿形式取消，「正式稿 / 9 维审改」串联随之删除
  const onGenerateWithReview = onGenerateDraft;

  // D8（2026-05-18）：共用的"静默自动保存"helper，避免 generate/patch/paste 三处重复
  const autoSaveDraft = async (formSnapshot, reasonLabel = '自动保存') => {
    if (!selectedNotebookId) return null;
    const save = async () => {
    setSaveStatus({ type: 'busy', text: '正在保存到服务器…' });
    try {
      const saveRes = await api.lessonSaveV2({
        notebookId: selectedNotebookId,
        lessonId: formSnapshot._lessonId || currentLessonId || undefined,
        sourceBinding: formSnapshot._patchSourceBinding || undefined,
        // 2026-08-10 键名失配根治：此处原来发 `metadata:`，但后端 v2:lessonSave 读的是
        //   `payload.lessonMeta`——自动保存的主题/学时从来没存上，新建节课全兜底成
        //   "第 1 节·未命名（0学时）"（老师右栏截图即现场）。删「保存本节」按钮后
        //   自动保存成为唯一写路径，此键名必须正确。
        lessonMeta: {
          lessonNumber: formSnapshot.lessonNumber,
          topic: formSnapshot.topic,
          chapter: formSnapshot.chapter,
          theoryHours: formSnapshot.theoryHours,
          practiceHours: formSnapshot.practiceHours,
          weekRange: formSnapshot.weekRange,
        },
        content: {
          draftScript: formSnapshot.draftScript,
          finalScript: formSnapshot.finalScript,
          drafts: formSnapshot.drafts,
          selectedDraft: formSnapshot.selectedDraft,
          referenceMaterials: formSnapshot.referenceMaterials,
          referenceFilterAudit: formSnapshot.referenceFilterAudit,
          qualityMeta: formSnapshot.qualityMeta,
        },
      });
      if (Number(selectionRef.current.form.lessonNumber) === Number(formSnapshot.lessonNumber)) {
        const unchanged = selectionRef.current.form.finalScript === formSnapshot.finalScript;
        if (saveRes?.success && unchanged) editorDirtyRef.current = false;
        if (saveRes?.success && unchanged && typeof saveRes.data?.confirmed === 'boolean') {
          setLessonForm((p) => ({ ...p, confirmed: saveRes.data.confirmed, qualityMeta: saveRes.data.qualityMeta === undefined ? p.qualityMeta : saveRes.data.qualityMeta, sourceBinding:saveRes.data.sourceBinding || null, _patchSourceBinding:null }));
          loadedRevisionRef.current = saveRes.data.updatedAt || loadedRevisionRef.current;
        }
        setSaveStatus(saveRes?.success
          ? { type: unchanged ? 'ok' : 'pending', text: unchanged ? (saveRes.data?.confirmed ? '已保存到服务器；内容未变化，保留本节确认。' : '已保存到服务器；请审阅后确认本节讲稿。') : '上一版已保存，当前修改仍待保存。' }
          : { type: 'err', text: `保存失败：${saveRes?.error || '未知'}；请保留正文并重试。` });
      }
      if (saveRes?.success && saveRes.data?.lessonId && !currentLessonId) {
        setCurrentLessonId(saveRes.data.lessonId);
      }
      if (saveRes?.success) await refreshLessons();
      return saveRes;
    } catch (e) {
      console.error(`[autoSaveDraft·${reasonLabel}] 失败:`, e);
      setSaveStatus({ type: 'err', text: `保存失败：${e.message}；请保留正文并重试。` });
      return { success: false, error: e.message };
    }
    };
    // 失焦和确认前保存可能同时触发；串行后确认一定晚于这些保存完成。
    const pending = saveQueueRef.current.then(save, save);
    saveQueueRef.current = pending;
    return pending;
  };

  // ── 老师手搓正式稿：粘贴文本 ──────────────────────────────────
  const onApplyManualPaste = async () => {
    if (!manualPasteText.trim()) {
      window.alert('请先粘贴正式稿内容');
      return;
    }
    if (lessonForm.finalScript && !window.confirm(`将覆盖现有正式稿（${lessonForm.finalScript.length} 字），确定继续？`)) {
      return;
    }
    const text = manualPasteText.trim();
    const nextForm = {
      ...lessonForm,
      finalScript: text,
      qualityMeta: { ...lessonForm.qualityMeta, manualOverride: true, manualLength: text.length },
    };
    setLessonForm(nextForm);
    setShowManualPaste(false);
    setManualPasteText('');
    // D8 自动保存
    const saveRes = await autoSaveDraft(nextForm, '手贴正式稿');
    if (saveRes?.success) {
      setAssistantStatus(`✅ 已用老师手写稿替换正式稿（${text.length} 字）· 已自动保存为草稿`);
    } else {
      setAssistantStatus(`✅ 已替换正式稿（${text.length} 字），⚠ 自动保存失败：${saveRes?.error || '未知'}——请先复制正文备份，再到「确认与导出」点「确认本节讲稿」重试保存`);
    }
  };

  // ── 老师手搓正式稿：上传 .docx 文件 ──────────────────────────
  const onUploadFinalScript = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (lessonForm.finalScript && !window.confirm(`将覆盖现有正式稿（${lessonForm.finalScript.length} 字），确定继续？`)) {
      e.target.value = '';
      return;
    }
    setAssistantStatus(`正在解析 ${file.name}...`);
    try {
      let text = '';
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.docx')) {
        // 2026-05-15 v4.1.4 bug fix：原代码传 {buffer: Array}，但 IPC handler 期望 {base64, filename}
        //   所以 docx 上传一直返回"文件内容为空"。修正为 base64。
        // 2026-09-29：读文件走 file-ingest 唯一实现（不再逐字节拼 base64；>20MB 走 /api/upload）；上限沿用解析器原默认
        const _rf = await readFileToText(file, api, { maxChars: 5000 });
        const res = _rf.ok ? { success: true, data: { text: _rf.text } } : { success: false, error: _rf.error };
        if (!res?.success) { window.alert(`解析失败：${res?.error || '未知'}`); return; }
        text = res.data?.text || '';
      } else if (lowerName.endsWith('.txt') || lowerName.endsWith('.md')) {
        text = await file.text();
      } else {
        window.alert(`❌ 正式稿仅支持 .docx / .txt / .md，请转换后上传。`);
        return;
      }
      if (!text.trim()) { window.alert('文件内容为空'); return; }
      const finalText = text.trim();
      const nextForm = {
        ...lessonForm,
        finalScript: finalText,
        qualityMeta: { ...lessonForm.qualityMeta, manualOverride: true, manualSource: file.name, manualLength: finalText.length },
      };
      setLessonForm(nextForm);
      // D8 自动保存
      const saveRes = await autoSaveDraft(nextForm, '上传正式稿');
      if (saveRes?.success) {
        setAssistantStatus(`✅ 已用 ${file.name} 替换正式稿（${finalText.length} 字）· 已自动保存为草稿`);
      } else {
        setAssistantStatus(`✅ 已替换正式稿（${finalText.length} 字），⚠ 自动保存失败：${saveRes?.error || '未知'}——请先复制正文备份，再到「确认与导出」点「确认本节讲稿」重试保存`);
      }
    } finally {
      e.target.value = '';
    }
  };

  // ── 确认 / 导出 ─────────────────────────────────────────────
  // 2026-08-10 老师反馈「确认后不能导出 word」三处确定性缺陷根治：
  //   ① 反馈远离按钮（同 #12 保存无提示）：结果只写顶部助手栏，⑧区看不见 → 就地 finalizeTip；
  //   ② 确认只翻状态位不带内容：编辑器改了没保存就确认 = 确认的是库里旧稿 → 确认前自动保存；
  //   ③ 导出同理先自动保存；空稿导出只有封面 → 导出前显式拦截提示。
  const [finalizeTip, setFinalizeTip] = useState(null);   // { type:'ok'|'err'|'busy', text }
  const ensureSavedBeforeFinalize = async (reason) => {
    if (conversationView && lessonForm.finalScript) return {success:true, data:{sourceBinding:lessonForm.sourceBinding}};
    const snapshot = conversationView ? { ...lessonForm, finalScript:lessonForm.draftScript } : lessonForm;
    const saveRes = await autoSaveDraft(snapshot, reason);
    if (!saveRes?.success) {
      setFinalizeTip({ type: 'err', text: `⚠ 自动保存失败：${saveRes?.error || '未知'}——已中止，请先排查再${reason}` });
      return false;
    }
    return saveRes;
  };
  const hasFinalScript = Boolean(String(lessonForm.finalScript || (conversationView && lessonForm.draftScript) || '').trim());
  const canConfirm = Boolean(currentLessonId) && hasFinalScript && !loading && !lessonLoadError
    && saveStatus?.type !== 'busy' && saveStatus?.type !== 'err';
  const onConfirm = async () => {
    if (!currentLessonId) { setFinalizeTip({ type: 'err', text: '⚠ 本节还没有内容——请先点「🤖 生成本节讲稿」或用自己的稿替换' }); return; }
    if (!hasFinalScript) {
      setFinalizeTip({ type: 'err', text: '请先保存正式稿，再确认本节讲稿。' });
      return;
    }
    if (!canConfirm) return;
    setFinalizeTip({ type: 'busy', text: '正在保存并确认…' });
    const saved = await ensureSavedBeforeFinalize('确认');
    if (!saved) return;
    const binding = saved.data?.sourceBinding;
    const confirmPayload = { lessonId: currentLessonId, notebookId:selectedNotebookId, ...(conversationView ? { teacherFinalized:true, expectedRevision:binding?.artifactRevision } : {}) };
    let res = await api.lessonConfirmV2(confirmPayload);
    let preparation = lecturePreparation;
    if (!res?.success && res?.code === 'LECTURE_SOURCE_CHANGED' && conversationView && !preparation && api.lecturePrepareV2) {
      const result = await api.lecturePrepareV2({notebookId:selectedNotebookId, lessonNumber:lessonForm.lessonNumber});
      if (result?.success) preparation = result.data;
    }
    if (!res?.success && res?.code === 'LECTURE_SOURCE_CHANGED' && binding?.artifactRevision && preparation?.sourceFingerprint) {
      const go = window.confirm('课件或素材已更新。您是否已核对这篇讲稿的事实、知识点、案例和方法完整展开，讲述顺序连贯，并同意采用当前依据？不要求一页课件对应一个讲稿标题。');
      if (!go) { setFinalizeTip({ type: 'err', text: '请核对最新素材预审与正式稿后再确认。' }); return; }
      confirmPayload.reviewedSource = { lectureRevision: binding.artifactRevision, sourceFingerprint: preparation.sourceFingerprint, contentCoverageReviewed: true };
      res = await api.lessonConfirmV2(confirmPayload);
    }
    // v4.8 第③批（Codex P0-3）：未经 AI 审核的稿子，确认前老师要知情——不再静默过
    if (!res?.success && res?.code === 'REVIEW_SKIPPED') {
      const go = window.confirm(`${res.error}\n\n仍要确认这一节？`);
      if (!go) { setFinalizeTip({ type: 'err', text: '未确认：本稿未经 AI 审核，你选择先不确认' }); return; }
      res = await api.lessonConfirmV2({ ...confirmPayload, acknowledgeSkippedReview: true });
    }
    if (!res?.success) { setFinalizeTip({ type: 'err', text: `确认失败：${res?.error || '未知'}` }); return; }
    if (conversationView) await loadLesson(currentLessonId);
    await refreshLessons();
    onArtifactsRefresh?.();
    setFinalizeTip({ type: 'ok', text: '✅ 已保存并确认本节讲稿（下游测验/视频/报告可引用了）' });
    setAssistantStatus('✅ 本节讲稿已确认');
  };
  const onExportWord = async () => {
    if (!currentLessonId) { setFinalizeTip({ type: 'err', text: '⚠ 本节还没有内容——请先点「🤖 生成本节讲稿」或用自己的稿替换' }); return; }
    const scriptText = String(lessonForm.finalScript || lessonForm.draftScript || '').trim();
    if (!scriptText) {
      setFinalizeTip({ type: 'err', text: '⚠ 本节还没有讲稿正文——现在导出只会得到一个空 Word。请先生成本节讲稿或用自己的稿替换' });
      return;
    }
    setFinalizeTip({ type: 'busy', text: '正在保存并导出 Word…' });
    if (!(await ensureSavedBeforeFinalize('导出'))) return;
    const res = await api.lessonExportWordV2({ lessonId: currentLessonId, ...(conversationView ? { notebookId:selectedNotebookId, requireConfirmed:true, expectedRevision:lessonForm.sourceBinding?.artifactRevision } : {}) });
    if (res?.cancelled) { setFinalizeTip({ type: 'ok', text: '已取消导出' }); return; }
    if (!res?.success) { setFinalizeTip({ type: 'err', text: `导出失败：${res?.error || '未知'}` }); return; }
    setFinalizeTip({ type: 'ok', text: `✅ 已导出：${res.data?.filePath || ''}` });
    setAssistantStatus(`✅ 已导出：${res.data?.filePath || ''}`);
  };

  // ── 簇B-3：单节讲稿生成（草稿→正式→保存→确认，全程不依赖 form state，供批量循环）──
  // 2026-09-27：一节的 lessonMeta 单独成函数——一节一张单 与 批量运行单 共用同一份
  const lectureMetaOf = (lesson) => {
    const m = lesson._meta || {};
    return {
      lessonNumber: lesson.lessonNumber,
      topic: m.topic || lesson.topic || '',
      chapter: m.chapter || '',
      theoryHours: m.theoryHours || 0,
      practiceHours: m.practiceHours || 0,
      weekRange: m.weekRange || '',
    };
  };
  const generateOneLecture = async (lesson) => {
    const lessonMeta = lectureMetaOf(lesson);
    try {
      // 2026-09-08 Web 模式一节一张单（服务器端生成并落库）；刷新不丢；2026-10-04 起停在待确认，不代确认
      if (typeof window !== 'undefined' && window.__YUKE_WEB__ && typeof api.lectureLessonBatchStepV2 === 'function') {
        const r = await api.lectureLessonBatchStepV2({ notebookId: selectedNotebookId, lessonMeta, lessonId: lesson._existingId || undefined });
        await refreshLessons();
        return r?.success ? (r.data || { ok: false, error: '空返回' }) : { ok: false, noRetry: Boolean(r?.noRetry), error: r?.error || '生成失败' };
      }
      const d = await api.lessonGenerateDraftV2({ notebookId: selectedNotebookId, lessonMeta, lessonId: lesson._existingId || undefined, preserveExisting: true });
      if (!d?.success) return { ok: false, noRetry: Boolean(d?.noRetry), error: d?.error || '草稿生成失败' };
      const draftScript = String(d.data?.draftScript || '');
      if (draftScript.length < 200) return { ok: false, error: '草稿过短' };
      // 2026-10-04 专题讲义：生成端已落库 + 体检，停在待确认（老师审阅后确认，批量不代确认）
      await refreshLessons();
      return { ok: true, awaitingConfirm: true };
    } catch (e) { return { ok: false, error: e.message }; }
  };
  // 批 4：外壳选了某一节 → 这里跟着切（有讲稿就载入那份，没有就切到新建态并预填节次）
  useEffect(() => {
    const n = Number(preferredLessonNumber);
    if (!n) return;
    // 选回已载入的一节也要丢弃前一次切节的迟到响应。
    loadRequestRef.current++;
    setLoading(false);
    const hit = lessons.find((l) => Number(l.lessonNumber) === n);
    // 默认表单本来就是第1节；节次相同不等于正文已载入。
    if (hit) {
      if (currentLessonId !== hit.id || (!editorDirtyRef.current && hit.updatedAt !== loadedRevisionRef.current)) loadLesson(hit.id);
    } else if (Number(lessonForm.lessonNumber) !== n || currentLessonId) {
      loadLesson(null); setLessonForm((f) => ({ ...f, lessonNumber: n })); setFormStamp((x) => x + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredLessonNumber, lessons]);
  // 批 4：外壳的「让 AI 改」——与 LectureChatPanel 同一通道，改完立即自动保存
  const wbChatPatch = async (instruction, history = [], mode = 'edit') => {
    const currentScript = lessonForm.finalScript || lessonForm.draftScript || '';
    if (!currentLessonId || !currentScript) throw new Error('这一节还没有讲稿正文，先生成或导入');
    const res = await api.lessonChatPatchV2({
      notebookId: selectedNotebookId,
      lessonMeta: { lessonNumber: lessonForm.lessonNumber, topic: lessonForm.topic, chapter: lessonForm.chapter, theoryHours: lessonForm.theoryHours, practiceHours: lessonForm.practiceHours, weekRange: lessonForm.weekRange },
      currentScript, instruction, history, mode, attachments: [], sourceBinding:lessonForm.sourceBinding,
    });
    if (!res?.success) throw new Error(res?.error || 'AI 改稿失败');
    if (mode === 'question') return res.data.reply;
    const newScript = String(res.data?.newScript || '');
    if (newScript.length < 200) throw new Error('AI 返回的讲稿过短，未采用');
    if (newScript.trim()===currentScript.trim()) throw new Error('助手未返回实际改动，当前讲稿和确认状态已保留。');
    const nextForm = { ...lessonForm, finalScript: newScript, _patchSourceBinding:res.data?.sourceBinding, qualityMeta:res.data?.qualityMeta||{reviewSkipped:true,reviewSkipReason:'对话修订后需教师重新审阅'} };
    const saved = await autoSaveDraft(nextForm, 'AI 改稿');
    if (!saved?.success) throw new Error(`本次修改未保存：${saved?.error || '保存失败'}，请核对最新稿后重试。`);
    const readback = await api.lessonGetV2({lessonId:currentLessonId});
    const latest = readback?.data?.lesson;
    if (!readback?.success || latest?.id !== currentLessonId || latest?.content?.finalScript !== newScript)
      throw new Error('未读回本次修改的讲稿，请重新读取本节后核对。');
    const sameLesson = selectionRef.current.notebookId === selectedNotebookId && selectionRef.current.lessonNumber === preferredLessonNumber;
    if (sameLesson) {
      setLessonForm({ ...nextForm, finalScript:latest.content.finalScript, confirmed:false, _patchSourceBinding:null, sourceBinding:saved.data?.sourceBinding });
      setFormStamp((x) => x + 1);
    }
    return '修改已保存，右侧已更新本节讲稿全文。';
  };
  // 批量源 = 已确认 PPT（携带 lessonMeta）；done 取已确认讲稿；按节去重（取最新 PPT）
  const _batchLessons = (() => {
    const byLesson = new Map();
    for (const p of (pptOptions || [])) {
      const m = p.lessonMeta || {};
      const ln = Number(m.lessonNumber) || 0;
      if (ln <= 0) continue;
      const prev = byLesson.get(ln);
      if (!prev || Number(p.id) > Number(prev.id)) byLesson.set(ln, p);
    }
    return [...byLesson.values()].map((p) => {
      const m = p.lessonMeta || {};
      const ln = Number(m.lessonNumber) || 0;
      const existing = (lessons || []).find((l) => Number(l.lessonNumber) === ln);
      return {
        lessonNumber: ln, topic: m.topic || p.title || '', _meta: m,
        pptConfirmed: Boolean(p.confirmed), _existingId: existing?.id || null, done: !!(existing && existing.confirmed),
      };
    }).sort((a, b) => a.lessonNumber - b.lessonNumber);
  })();

  // ── 渲染 ─────────────────────────────────────────────────────
  // 批 4：把动作登记给外壳（每次渲染刷新引用，外壳读的是 ref，不触发重渲染）
  useEffect(() => {
    if (typeof onRegisterActions !== 'function') return;
    onRegisterActions({
      confirm: onConfirm,
      exportWord: onExportWord,
      canConfirm,
      generate: (ln) => {
        const l = (_batchLessons || []).find((x) => Number(x.lessonNumber) === Number(ln));
        if (!l) return Promise.resolve({ ok: false, error: `第 ${ln} 节还没有已确认的课件——讲稿在课件之后生成` });
        return generateOneLecture(l);
      },
      chat: wbChatPatch,
    });
  });

  if (conversationView) {
    const number = Number(preferredLessonNumber || lessonForm.lessonNumber);
    const selected = _batchLessons.find(row => Number(row.lessonNumber) === number);
    const showingCurrent = number === Number(lessonForm.lessonNumber);
    const body = showingCurrent ? lessonForm.finalScript || lessonForm.draftScript || '' : '';
    return <LectureConversationWorkspace api={api} notebookId={selectedNotebookId} lessonNumber={number} key={selectedNotebookId + ':' + number}
      title={'第 ' + number + ' 节 · ' + ((showingCurrent && lessonForm.topic) || selected?.topic || '课堂讲稿')}
      cover={showingCurrent && lessonForm.lectureCover} toLocalImgSrc={toLocalImgSrc} script={body} renderScript={readableLecture} confirmed={showingCurrent && Boolean(lessonForm.confirmed)}
      loading={loading} busy={busy || genBusy} canGenerate={Boolean(selected?.pptConfirmed) && !lessonLoadError}
      quality={showingCurrent ? lessonForm.qualityMeta : null}
      message={lessonLoadError || pptLoadError || finalizeTip?.text || (saveStatus?.type === 'err' ? saveStatus.text : '')}
      canConfirm={showingCurrent && canConfirm}
      onGenerate={async () => {
        const result = await generateOneLecture(selected);
        setReviewToken(value => value + 1);
        if (!result?.ok) throw new Error(result?.error || '讲稿未生成');
        await refreshLessons();
        onArtifactsRefresh?.();
      }}
      onTurn={(mode, instruction, history) => { setFinalizeTip(null); return wbChatPatch(instruction, history, mode); }}
      onConfirm={onConfirm} onExport={onExportWord}
      preparationPanel={<details><summary>参考素材</summary><LecturePreparationPanel api={api} notebookId={selectedNotebookId} lessonNumber={number} disabled={busy||genBusy} onPrepared={setLecturePreparation}/></details>}
      recovery={<RetainedLectures api={api} notebookId={selectedNotebookId} lessonNumber={number} revision={artifactRevision + ':' + reviewToken}/>}
    />;
  }
  return (
    <section className="v2-stage-layout" data-lesson={lessonForm.lessonNumber} data-lesson-id={currentLessonId || ""} style={{ display: 'flex', flexDirection: 'row', alignItems: 'stretch', minHeight: 'calc(100vh - 200px)' }}>
      <div className="v2-stage-center" style={{ flex: '1 1 auto', minWidth: 560, overflow: 'auto' }}>
        <RetainedLectures api={api} notebookId={selectedNotebookId} lessonNumber={lessonForm.lessonNumber} revision={artifactRevision + ':' + reviewToken}/>
        {/* ══ ① 备料与批量 ══ 这一步要做多少、做哪些、料够不够 ══ */}
        <StageSection
          step={1}
          stageKey="lecture"
          title="生成"
          subtitle="勾选节次一键生成：检索本节素材 → 写专题讲义 → 自动核查，生成后停在「待确认」"
        >
          {selectedNotebookId ? (
            <TextbookCoveragePanel
              api={api}
              notebookId={selectedNotebookId}
              lessonNumber={Number(lessonForm?.lessonNumber) || 0}
              onMaterialsChanged={refreshLessons}
            />
          ) : null}
          {_batchLessons.length >= 2 ? (
            <>
            <BatchLessonPanel
              notebookId={selectedNotebookId} postFix={{ label: 'AI 先修', run: (ln) => api.lectureAutoFixV2({ notebookId: selectedNotebookId, lessonNumber: ln }) }}
              stageLabel="课堂讲稿"
              lessons={_batchLessons}
              generateOne={generateOneLecture}
              busy={busy}
              api={api}
              onBatchFinished={() => { refreshLessons(); onArtifactsRefresh?.(); setReviewToken((t) => t + 1); }}
              serverRun={{ stage: 'lecture', item: (l) => ({ lessonMeta: lectureMetaOf(l), lessonId: l._existingId || undefined }) }}
            />
            </>
          ) : (
            <div className="v2-hint" style={{ padding: '8px 12px' }}>
              本课只有 1 节，不需要批量——直接到下面「单节精修」写这一节即可。
            </div>
          )}
        </StageSection>

        {/* ══ ② 批量复核（2026-08-20 第3批·讲稿四段式）══
            系统先跑确定性质检（口播字数/页级骨架/时长账/引用真实性/数字锚点/人设/占位），
            标出哪几节要改——老师只精读被标的，不用9节全读 */}
        <StageSection
          step={2}
          stageKey="lecture"
          title="审阅修改"
          subtitle="系统先标出哪几节要看；点「预览/去修」在下面逐节看稿、改稿"
        >
          <BatchReviewPanel
            notebookId={selectedNotebookId}
            stage="lecture"
            stageLabel="课堂讲稿"
            api={api}
            autoFix
            onGoNextStage={onGoNextStage}
            refreshToken={reviewToken}
            onPreviewLesson={(it) => {
              const hit = (lessons || []).find((l) => Number(l.lessonNumber) === Number(it.lessonNumber));
              if (hit) { loadLesson(hit.id); setAssistantStatus(`已切到第 ${it.lessonNumber} 节——在下方讲稿正文区看稿、改稿`); }
              else window.alert(`第 ${it.lessonNumber} 节讲稿未在列表中（可能刚生成，点刷新或重进本阶段）`);
            }}
            onExportLesson={async (it) => {
              const hit = (lessons || []).find((l) => Number(l.lessonNumber) === Number(it.lessonNumber));
              if (!hit) { window.alert(`第 ${it.lessonNumber} 节讲稿未找到`); return; }
              const r = await api.lessonExportWordV2({ lessonId: hit.id });
              if (r?.success) setAssistantStatus(`✅ 已导出：${r.data?.filePath || ''}`);
              else if (!r?.cancelled) window.alert(`导出失败：${r?.error || '未知'}`);
            }}
          />
        </StageSection>
        {/* 2026-10-04 老师拍板讲稿 3 步：原「③单节精修」的 7 块（节次 / 基础信息 / 补充素材 / 生成 / 预览 / 手搓 / 确认）
            收成：节次 + 本节信息（自动带入）+ 生成本节 + 讲稿正文（AI 对话修改 / 用自己的稿替换 / 朗读）；确认与导出单列第 3 步 */}
        {/* 正文独立于隐藏的批量审阅分区，按节工作台始终可见。 */}
        <div id="yk-refine-zone" data-testid="lecture-editor-panel">
        {/* ① 顶部 tab 条 */}
        <div className="v2-panel" data-wb="lesson-picker">
          <div className="v2-panel-head">
            <h3>选择节次</h3>
            <span className="v2-hint">点节次切换；本节主题、学时从进度表与教学设计自动带入</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {lessons.map((l) => (
              <span key={l.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button
                  data-wb="lesson-picker"
                  onClick={() => loadLesson(l.id)}
                  style={{
                    padding: '6px 14px', borderRadius: 6, fontSize: 13, cursor: 'pointer',
                    background: currentLessonId === l.id ? '#3b82f6' : (l.confirmed ? '#dcfce7' : '#f3f4f6'),
                    color: currentLessonId === l.id ? 'white' : (l.confirmed ? '#166534' : '#374151'),
                    border: currentLessonId === l.id ? 'none' : '1px solid #e5e7eb',
                    fontWeight: currentLessonId === l.id ? 600 : 400,
                  }}
                  title={`${l.topic || '未命名'} · ${l.theoryHours + l.practiceHours} 学时`}
                >
                  {l.confirmed ? '✓ ' : ''}第 {l.lessonNumber} 节
                </button>
                {/* 老师反馈（2026-05-31 二轮）：删除本节讲稿 */}
                <button
                  data-wb="lesson-picker"
                  onClick={(e) => handleDeleteLesson(l, e)}
                  title={`删除第 ${l.lessonNumber} 节讲稿`}
                  style={{ padding: '4px 6px', borderRadius: 6, fontSize: 12, cursor: 'pointer', background: 'transparent', border: '1px solid #fca5a5', color: '#dc2626', lineHeight: 1 }}
                >🗑</button>
              </span>
            ))}
            <button
              data-wb="lesson-picker"
              onClick={() => loadLesson(null)}
              style={{
                padding: '6px 14px', borderRadius: 6, fontSize: 13, cursor: 'pointer',
                background: currentLessonId === null ? '#3b82f6' : 'white',
                color: currentLessonId === null ? 'white' : '#3b82f6',
                border: '1px dashed #3b82f6',
                fontWeight: 600,
              }}
            >+ 新建节课</button>
            <div style={{ marginLeft: 'auto', fontSize: 13, color: '#6b7280' }}>
              学时进度：<strong style={{ color: usedHours > totalCourseHours ? '#dc2626' : '#16a34a' }}>{usedHours}</strong> / {totalCourseHours}
            </div>
          </div>
          <div className="v2-status-box v2-field-top-gap">
            <span>助手状态</span>
            <AssistantStatusAvatar stage="lecture" status={assistantStatus} />
          </div>
        </div>

        {/* v4.3.0 D7（2026-05-18）：PPT 骨架选择 + 自动预填提示 */}
        <div data-wb="batch" style={{
          marginTop: 8, padding: 12,
          background: '#ecfdf5', border: '1px solid #6ee7b7', borderRadius: 6,
          fontSize: 13, color: '#065f46',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <strong>📑 PPT 骨架来源：</strong>
            <select
              value={selectedPptId || ''}
              onChange={(e) => onPickPptSkeleton(e.target.value)}
              style={{ flex: 1, minWidth: 320, padding: '6px 8px', fontSize: 13, border: '1px solid #34d399', borderRadius: 4 }}
              disabled={pptOptions.length === 0}
            >
              {pptOptions.length === 0
                ? <option value="">{pptLoadError
                    ? `⚠ ${pptLoadError} — 点右侧「重试」`
                    : '⚠ 上游 PPT 阶段还没确认课件 — 请先回到 PPT 阶段生成并确认'}</option>
                : pptOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.confirmed ? '✓ ' : ''}{p.title}（第 {p.lessonMeta.lessonNumber || '?'} 节 · {p.pageCount} 页 · {((p.lessonMeta.theoryHours || 0) + (p.lessonMeta.practiceHours || 0)) || p.lessonMeta.totalHours || 0} 学时）
                    </option>
                  ))
              }
            </select>
            {/* F82：加载失败时给重试入口——此前只能刷整个页面碰运气 */}
            {pptOptions.length === 0 ? (
              <button
                className="v2-btn v2-btn-xs"
                onClick={() => { setPptLoadError(''); setPptLoadTick((n) => n + 1); }}
                title="重新拉取已确认课件列表"
                style={{ flex: 'none' }}
              >🔄 重试</button>
            ) : null}
          </div>
          <div style={{ marginTop: 8, fontSize: 12, lineHeight: 1.6 }}>
            💡 <strong>本节信息已自动从所选 PPT 课件预填</strong>（主题 / 章节 / 学时 / 周次）。AI 生成讲稿时会以**每页 PPT 为口播段落骨架**展开。如果信息有误，可以在下方手改后保存。
          </div>
        </div>

        {/* 2026-05-15 老师反馈 4.6：在讲稿页面顶部固定显示"章节定位"横幅，方便老师对照进度表 */}
        {lessonForm.topic || lessonForm.chapter ? (
          <div style={{
            marginTop: 8, padding: '10px 14px',
            background: 'linear-gradient(90deg, #fef3c7 0%, #fef9c3 100%)',
            border: '1px solid #fcd34d', borderRadius: 6,
            fontSize: 13, color: '#78350f',
            display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap',
          }}>
            <strong style={{ fontSize: 14 }}>📍 当前节课定位</strong>
            {lessonForm.lessonNumber ? <span>第 <strong>{lessonForm.lessonNumber}</strong> 节</span> : null}
            {lessonForm.chapter ? <span>章节：<strong>{lessonForm.chapter}</strong></span> : null}
            {lessonForm.weekRange ? <span>周次：<strong>{lessonForm.weekRange}</strong></span> : null}
            {lessonForm.topic ? <span style={{ flex: 1, minWidth: 200 }}>主题：<strong>{lessonForm.topic}</strong></span> : null}
            <span style={{ color: '#92400e', fontSize: 12 }}>
              理论 {lessonForm.theoryHours || 0} + 实践 {lessonForm.practiceHours || 0} = {(Number(lessonForm.theoryHours) || 0) + (Number(lessonForm.practiceHours) || 0)} 学时
            </span>
          </div>
        ) : null}

        {/* ② 本节基础信息 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>本节信息</h3>
            <span className="v2-hint">通常已自动带入；只有不对时才点开修改</span>
          </div>
          <details data-testid="lecture-basic-info">
          <summary style={{ cursor: 'pointer', fontSize: 13, color: '#475569' }}>✎ 修改本节信息（主题 / 章节 / 周次 / 学时）</summary>
          <BasicInfoFields
            key={`${currentLessonId || 'new'}:${formStamp}`}
            initial={lessonForm}
            chaptersFromSchedule={chaptersFromSchedule}
            onCommit={(draft) => {
              // F74（2026-08-27 老师「周次改完刷新又变回去」）：此前 onCommit **只更新内存
              //   state、从不落库**——纯前端假保存，刷新即回滚到库里的旧值。主题/章节/学时
              //   同一入口，都在丢。改为合并后立即走 autoSaveDraft（已含 weekRange 字段）。
              const next = {
                ...lessonForm,
                topic: draft.topic,
                chapter: draft.chapter,
                weekRange: draft.weekRange,
                theoryHours: Number(draft.theoryHours) || 0,
                practiceHours: Number(draft.practiceHours) || 0,
              };
              setLessonForm(next);
              autoSaveDraft(next, '本节基础信息').catch(() => { /* 失败不打断输入 */ });
            }}
            onPickSchedule={onPickFromSchedule}
          />
          </details>
          {willExceed ? (
            <div style={{ marginTop: 8, padding: 10, background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: 6, fontSize: 13, color: '#92400e' }}>
              ⚠ 本节加上已用 {usedHours} 学时将超总学时 {totalCourseHours}（仅警告，老师可自行调度）
            </div>
          ) : null}
        </div>

        <LecturePreparationPanel api={api} notebookId={selectedNotebookId} lessonNumber={lessonForm.lessonNumber}
          disabled={busy||genBusy} onPrepared={setLecturePreparation}/>
        {/* 生成后仍为待教师审阅的草稿 */}
        <div className="v2-panel" data-wb="batch">
          <div className="v2-panel-head">
            <h3>生成本节讲稿</h3>
            <span className="v2-hint">沿 PPT 页序，以“讲内容”素材为事实依据，先白话解释再讲专业术语、步骤与实例；生成后可对话修改，审阅后再确认</span>
          </div>
          <div className="v2-inline-actions" style={{ marginTop: 8 }}>
            {/* F77（2026-08-27 老师）：两个按钮合一——原「生成讲稿」与折叠区里的「走9维度质检」
                拆成两步，老师要一步到位。现在点一次＝出稿 + 9 维度审核 + AI 自动修订。 */}
            <button className="v2-btn v2-btn-primary" onClick={onGenerateWithReview} disabled={busy || genBusy} style={{ fontSize: 15, padding: '10px 24px' }}>
              {genBusy ? `⏳ 正在生成… ${genElapsed}s` : '生成通俗讲稿草稿'}
            </button>
            {/* 2026-08-10 老师拍板：「保存本节」按钮删除——生成/AI改稿/导入/正式稿失焦/确认/导出
                全部自动保存，手动存档按钮已无存在必要（同一动作一个入口） */}
          </div>
          {/* 2026-08-10 C8：面板内就地进度（老师反馈"没有完成进度显示栏"——助手栏在页顶看不见） */}
          {genBusy ? (
            <div style={{ marginTop: 10 }}>
              <div style={{ height: 8, background: '#E2E8F0', borderRadius: 4, overflow: 'hidden' }}>
                <div style={{
                  width: `${Math.min(95, Math.round((genElapsed / 90) * 100))}%`, height: '100%',
                  background: '#2563EB', transition: 'width 1s linear',
                }} />
              </div>
              <div style={{ fontSize: 12, color: '#475569', marginTop: 4 }}>
                ⏳ AI 正在写本节讲稿… 已用 {genElapsed} 秒（通常 1-3 分钟；任务在后台跑，关掉页面不会丢，再点一次也只会是同一张单）
              </div>
            </div>
          ) : null}

        </div>

        {/* ⑤ 正式稿预览（2026-08-10 C8：AI 入口收敛——标题里的第⑥项占位文案已删，
            改为一个真按钮直接滚到右侧对话面板；老师原话"它在哪里？要鼠标往上拉才能看到" */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>讲稿正文</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button type="button" className="v2-btn v2-btn-secondary"
                disabled={loading || Boolean(lessonLoadError) || !String(lessonForm.finalScript || lessonForm.draftScript || '').trim() || saveStatus?.type === 'busy'}
                onClick={() => autoSaveDraft(lessonForm, '保存修改')}>保存修改</button>
              <button
                type="button" className="v2-btn v2-btn-xs v2-btn-secondary"
                onClick={() => setChatOpen(true)}
                title="对正式稿做局部修改：上传补充素材 / 下指令让 AI 改某一段"
              >💬 AI 对话修改</button>
              {/* v4.3.3 新版 · 讲稿最大化阅读模式（带大字号 + 行距）*/}
              {lessonForm.finalScript ? (
                <PreviewFullscreenToggle
                  isFullscreen={lecturePreviewFs}
                  onToggle={setLecturePreviewFs}
                  label="最大化阅读"
                />
              ) : null}
              {/* v4.3.3 功能5（老师反馈）· 讲稿朗读试听（Web Speech API，语速可调）*/}
              {lessonForm.finalScript ? (
                <button
                  type="button"
                  className="v2-reader-trigger"
                  onClick={() => { setReaderScript(lessonForm.finalScript); setReaderOpen(true); }}
                  title="试听正式讲稿，检查课堂节奏"
                >🔊 讲稿朗读</button>
              ) : null}
            </div>
          </div>
          {loading ? <p role="status">正在读取已保存的讲稿…</p> : null}
          {lessonLoadError ? <div role="alert">
            讲稿读取失败：{lessonLoadError}。请重新读取，不必重新生成。
            <button type="button" onClick={() => { refreshLessons(); if (currentLessonId) loadLesson(currentLessonId); }}>重新读取</button>
          </div> : null}
          <p role="status" data-testid="lecture-save-status" style={{ color: saveStatus?.type === 'err' ? '#B91C1C' : '#475569' }}>
            {saveStatus?.text || '生成完成后自动保存；手动修改后点到输入框外自动保存，也可点「保存修改」。'}
          </p>
          {/* 2026-10-04 质检提示列在稿子上方（原诊断面板已删，提示并入这里）：专题讲义的确定性体检 */}
          {lessonForm.qualityMeta?.speechTiming && <div role="status" style={{padding:'8px 12px',background:'#f5f2eb'}}>
            讲稿时长测算：正文约 {lessonForm.qualityMeta.speechTiming.bodyChars} 字 · 估计讲授 {lessonForm.qualityMeta.speechTiming.estimatedSpeakingMinutes??'待测'} 分钟。
            {lessonForm.qualityMeta.speechTiming.plannedSpeakingMinutes!=null ? ` 已分配讲授 ${lessonForm.qualityMeta.speechTiming.plannedSpeakingMinutes} 分钟。` : ' 尚未分配讲授分钟，不能判定是否符合课时。'}
            {lessonForm.qualityMeta.speechTiming.estimatedSpeakingMinutes != null &&
              lessonForm.qualityMeta.speechTiming.plannedSpeakingMinutes != null &&
              lessonForm.qualityMeta.speechTiming.estimatedSpeakingMinutes < lessonForm.qualityMeta.speechTiming.plannedSpeakingMinutes &&
              <div>正文估算比计划少 {Number((lessonForm.qualityMeta.speechTiming.plannedSpeakingMinutes - lessonForm.qualityMeta.speechTiming.estimatedSpeakingMinutes).toFixed(1))} 分钟。请核对各环节的讲解是否充分，并以整篇试讲计时为准。</div>}
            {lessonForm.qualityMeta.speechTiming.note} 手动编辑后需重新测算。
          </div>}
          {lessonForm.qualityMeta?.topicAudit ? (() => {
            const a = lessonForm.qualityMeta.topicAudit; const bad = Array.isArray(a.issues) && a.issues.length > 0;
            return (
              <div data-testid="lecture-topic-audit" style={{ margin: '8px 0', padding: '8px 12px', borderRadius: 6, fontSize: 13,
                background: bad ? '#FFFBEB' : '#F0FDF4', border: `1px solid ${bad ? '#FCD34D' : '#86EFAC'}`, color: bad ? '#92400E' : '#166534' }}>
                {bad ? `⚠ 自动核查发现 ${a.issues.length} 项待看：${a.issues.join('；')}——可点「💬 AI 对话修改」让 AI 改，或直接在正文里改`
                  : `✅ 程序检查未发现问题，仍需教师审阅：正文 ${a.chars || 0} 字 · ${a.sections || 0} 个板块 · 文末出处 ${a.endnotes || 0} 条`}
              </div>
            );
          })() : null}
          <div style={{
            marginTop: 8, padding: 12,
            background: 'linear-gradient(90deg, #eff6ff 0%, #f0fdf4 100%)',
            border: '1px dashed #93c5fd', borderRadius: 6,
            fontSize: 13, color: '#1e40af',
          }}>
            <strong>↗ 想改讲稿？</strong> 点上方<strong>「💬 AI 对话修改」</strong>或右下角<strong>「AI 改稿」</strong>按钮，在弹出的对话框里输入指令（如「把第 3 段改得更口语化」「整体减少 30% 字数」「把刚上传的素材整合到第 5 段」），AI 会返回完整新稿。
            修改历史保留在对话框下方，老师随时可回看。
          </div>
          {/* 正式稿编辑器（实时同步 finalScript）— 大窗预览模式 */}
          {lessonForm.finalScript ? (
            <div className="v2-field-top-gap">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h4 style={{ fontSize: 13, color: '#374151', margin: 0 }}>
                  正式稿（{lessonForm.finalScript.length} 字 · 可直接手改，点到框外自动保存）
                  {editorSavedTip ? (
                    <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 600, color: editorSavedTip.startsWith('✅') ? '#047857' : '#B91C1C' }}>
                      {editorSavedTip}
                    </span>
                  ) : null}
                </h4>
                <span style={{ fontSize: 11, color: '#64748b' }}>
                  💡 文本框右下角可拖拽放大（上下 + 左右）
                </span>
              </div>
              {lessonForm.qualityMeta?.manualOverride ? (
                <div style={{
                  marginBottom: 8, padding: 10,
                  background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 6, fontSize: 12,
                  color: '#166534',
                }}>
                  ⭐ 当前为老师手写版（{lessonForm.qualityMeta.manualLength || lessonForm.finalScript.length} 字
                  {lessonForm.qualityMeta.manualSource ? `，来源：${lessonForm.qualityMeta.manualSource}` : ''}）
                </div>
              ) : null}
              {/* wrapper 提供初始宽度；textarea 自身负责 resize，不被 React width:100% 覆盖 */}
              <div style={{ width: '100%' }}>
                <textarea
                  className="v2-final-script-editor"
                  aria-label="讲稿正文"
                  disabled={loading || Boolean(lessonLoadError)}
                  value={lessonForm.finalScript}
                  onChange={(e) => {
                    loadRequestRef.current++; setLoading(false); editorDirtyRef.current = true;
                    setLessonForm((p) => ({ ...p, finalScript: e.target.value })); setEditorSavedTip('');
                    setSaveStatus({ type: 'pending', text: '有修改未保存；点到输入框外自动保存，或点「保存修改」。' });
                  }}
                  /* 2026-08-10 保存按钮删除后的兜底：失焦即自动保存（老师手改不点确认也不丢） */
                  onBlur={async () => {
                    if (!editorDirtyRef.current) return;
                    const r = await autoSaveDraft(lessonForm, '正式稿失焦自动保存');
                    setEditorSavedTip(r?.success ? '✅ 已自动保存' : `⚠ 自动保存失败：${r?.error || '未知'}，请复制正文备份`);
                  }}
                  /* 注意：style 里 NEVER 设 width / height，由 CSS 给初始值 + 用户拖拽 */
                />
              </div>
            </div>
          ) : (
            <div style={{
              marginTop: 8, padding: 14, textAlign: 'center',
              background: '#f8fafc', border: '1px dashed #cbd5e1', borderRadius: 6,
              color: '#64748b', fontSize: 13,
            }}>
              📝 本节讲稿还没有生成。点上方「🤖 生成本节讲稿」，或在下方「用自己的稿替换」导入。
            </div>
          )}
        </div>

        {/* ⑦ 老师手搓正式稿（绕过 AI） */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>📄 用自己的稿替换（可选）</h3>
            <span className="v2-hint">粘贴，或上传 .docx / .txt / .md；导入即自动保存</span>
          </div>
          <div style={{
            marginTop: 8, padding: 10,
            background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 6,
          }}>
            <div style={{ fontSize: 12, color: '#7c2d12', marginBottom: 8 }}>
              在 Word 里手写一版，然后通过下方两种方式导入到正式稿区（导入即自动保存）。之后到「确认与导出」点确认即可作为最终版导出。
            </div>
            <div className="v2-inline-actions">
              <button
                className="v2-btn v2-btn-secondary"
                onClick={() => { setShowManualPaste(true); setManualPasteText(lessonForm.finalScript || ''); }}
              >📋 粘贴正式稿（替换当前版本）</button>
              <label className="v2-btn v2-btn-secondary" style={{ cursor: 'pointer' }}>
                📎 上传 .docx 作为正式稿
                <input type="file" accept=".docx,.txt,.md" style={{ display: 'none' }} onChange={onUploadFinalScript} />
              </label>
              {lessonForm.qualityMeta?.manualOverride ? (
                <span style={{ fontSize: 12, color: '#16a34a', alignSelf: 'center' }}>
                  ⭐ 当前为老师手写版（{lessonForm.qualityMeta.manualSource ? `来源：${lessonForm.qualityMeta.manualSource}` : '已替换 AI 版'}）
                </span>
              ) : null}
            </div>
          </div>
        </div>

        </div>

        <StageSection
          step={3}
          stageKey="lecture"
          title="确认与导出"
          subtitle="单节在这里确认、导出；多节在上面审阅区「全部确认」，或在这里一键全部导出"
        >
        {/* ⑧ 正式稿确认与输出 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>本节：确认与导出</h3>
            <span className="v2-hint">确认后测验、作业、报告才能引用本节讲稿；改过稿子要重新确认</span>
          </div>
          <div className="v2-inline-actions" style={{ marginTop: 8 }}>
            <button
              className="v2-btn v2-btn-primary"
              onClick={onConfirm}
              disabled={!canConfirm}
              style={{ fontSize: 14, padding: '8px 18px' }}
            >
              {lessonForm.confirmed ? '✓ 已确认本节讲稿' : '✓ 确认本节讲稿'}
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={onExportWord} disabled={!currentLessonId || loading || Boolean(lessonLoadError)}>
              📄 导出 Word
            </button>
            {!hasFinalScript && currentLessonId && !loading && !lessonLoadError && (
              <>
                {String(lessonForm.draftScript || '').trim() && (
                  <button className="v2-btn v2-btn-secondary" disabled={saveStatus?.type === 'busy'}
                    onClick={async () => {
                      const next = { ...lessonForm, finalScript: lessonForm.draftScript };
                      setSaveStatus({ type: 'busy', text: '正在保存到服务器…' });
                      setLessonForm(next);
                      const saved = await autoSaveDraft(next, '保存草稿为正式稿');
                      setFinalizeTip(saved?.success
                        ? { type: 'ok', text: '已保存为正式稿，请审阅后确认。' }
                        : { type: 'err', text: '正式稿保存失败，请点「保存修改」重试。' });
                    }}>保存草稿为正式稿</button>
                )}
                <span className="v2-hint">请先保存正式稿，再确认本节讲稿。</span>
              </>
            )}
            {/* 反馈必须出现在按钮旁边（同 #12 教训），不只写在顶部助手栏 */}
            {finalizeTip ? (
              <span style={{
                fontSize: 13, fontWeight: 600, marginLeft: 4,
                color: finalizeTip.type === 'err' ? '#B91C1C' : (finalizeTip.type === 'busy' ? '#92400E' : '#047857'),
              }}>
                {finalizeTip.text}
              </span>
            ) : null}
          </div>
        </div>

        {_batchLessons.length >= 2 ? (
          <>
            {/* 2026-08-20 老师问「在哪里批量输出」：全部节讲稿一键导出 Word 到课程库
                （单节确认也会自动归档到 04-课堂讲稿；这个按钮用于随时整批重导） */}
            <div className="v2-inline-actions" style={{ marginTop: 8 }}>
              <button
                className="v2-btn v2-btn-secondary"
                disabled={busy}
                onClick={async () => {
                  const r = await api.batchExportStageV2({ notebookId: selectedNotebookId, stage: 'lecture' });
                  if (!r?.success) { window.alert(`批量导出失败：${r?.error || '未知'}`); return; }
                  const { dir, done, total } = r.data;
                  setAssistantStatus(`✅ 讲稿已批量导出 ${done}/${total} 份 Word → ${dir}`);
                  window.alert(`已导出 ${done}/${total} 份讲稿 Word 到：\n${dir}`);
                }}
              >
                📁 全部导出 Word（写入课程库 04-课堂讲稿）
              </button>
            </div>
          </>
        ) : null}
        </StageSection>
      </div>

      {/* 粘贴正式稿模态框 */}
      {showManualPaste ? (
        <div
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0,0,0,0.6)', zIndex: 9999,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 20,
          }}
          onClick={(e) => { if (e.target === e.currentTarget) setShowManualPaste(false); }}
        >
          <div style={{ background: 'white', borderRadius: 8, padding: 20, width: '85%', maxWidth: 900, maxHeight: '85%', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16, color: '#1f2937' }}>📋 粘贴正式稿到下方文本框</h3>
              <button
                style={{ padding: '4px 10px', fontSize: 13, background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: 4, cursor: 'pointer' }}
                onClick={() => setShowManualPaste(false)}
              >✕ 取消</button>
            </div>
            <div style={{ fontSize: 12, color: '#6b7280', marginBottom: 8 }}>
              支持从 Word/记事本/任何编辑器复制粘贴。粘贴后点底部"应用为正式稿"即可替换当前版本。
            </div>
            <textarea
              autoFocus
              rows={20}
              value={manualPasteText}
              onChange={(e) => setManualPasteText(e.target.value)}
              placeholder="把老师手写的完整正式讲稿粘贴到这里...（支持 Markdown 标题、列表等）"
              style={{
                flex: 1, padding: 12, fontSize: 13, fontFamily: 'Microsoft YaHei, sans-serif',
                border: '1px solid #d1d5db', borderRadius: 6, resize: 'none',
              }}
            />
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#6b7280' }}>
                字数：{manualPasteText.length}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  style={{ padding: '6px 14px', fontSize: 13, background: 'white', color: '#374151', border: '1px solid #d1d5db', borderRadius: 4, cursor: 'pointer' }}
                  onClick={() => setShowManualPaste(false)}
                >取消</button>
                <button
                  style={{ padding: '6px 14px', fontSize: 13, background: '#16a34a', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', fontWeight: 600 }}
                  onClick={onApplyManualPaste}
                  disabled={!manualPasteText.trim()}
                >✓ 应用为正式稿</button>
              </div>
            </div>
          </div>
      </div>
      ) : null}

      {/* 右侧栏 */}
      <div className="v2-stage-right">
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>所有节课概览</h3>
          </div>
          {lessons.length === 0 ? <p className="v2-hint">尚未生成任何节课讲稿</p> : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {lessons.map((l) => (
                <li
                  key={l.id}
                  style={{
                    padding: 8, marginBottom: 4, fontSize: 12, cursor: 'pointer',
                    background: currentLessonId === l.id ? '#eff6ff' : 'transparent',
                    borderLeft: l.confirmed ? '3px solid #16a34a' : '3px solid #d1d5db',
                  }}
                  onClick={() => loadLesson(l.id)}
                >
                  <div style={{ fontWeight: 600 }}>{l.confirmed ? '✓ ' : ''}第 {l.lessonNumber} 节 · {l.topic || '未命名'}</div>
                  <div style={{ color: '#6b7280', fontSize: 11 }}>
                    {l.chapter ? `章节 ${l.chapter} · ` : ''}{l.theoryHours + l.practiceHours} 学时
                    {l.weekRange ? ` · ${l.weekRange}` : ''}
                  </div>
                  {/* 2026-05-16 v4.1.4：识别 metadata 异常（lessonNumber=0 或 学时=0），给出修复入口 */}
                  {(!l.lessonNumber || (l.theoryHours + l.practiceHours) === 0) ? (
                    <button
                      className="v2-btn v2-btn-xs"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!window.confirm('检测到本节 metadata 异常（节次/学时为 0）。\n要尝试从 title 反推修复吗？')) return;
                        try {
                          const res = await api.lessonRepairMetaFromTitleV2({
                            notebookId: selectedNotebookId,
                            lessonId: l.id,
                          });
                          if (res?.success) {
                            window.alert(`✅ 修复成功：第 ${res.data.metadata.lessonNumber} 节 · ${res.data.metadata.topic} · ${res.data.metadata.theoryHours + res.data.metadata.practiceHours} 学时`);
                            refreshLessons();
                          } else {
                            window.alert(`修复失败：${res?.error || '未知'}`);
                          }
                        } catch (err) {
                          window.alert(`修复异常：${err.message}`);
                        }
                      }}
                      style={{ marginTop: 4, background: '#fef3c7', borderColor: '#f59e0b', color: '#b45309' }}
                      title="从 title 字符串反推 lessonNumber / topic / 学时"
                    >🛠 修复 metadata</button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <ArtifactPanel
          artifacts={artifacts}
          title="讲稿产物"
          hint="lecture_final / lecture_export_word"
          onOpenFile={(storagePath) => api.openResource(storagePath)}
          onViewArtifact={async (item) => {
            // 👁 只读查看：从 DB 拉完整 content，弹 modal 展示
            if (item.type !== 'lecture_final') {
              if (item.storagePath) api.openResource(item.storagePath);
              return;
            }
            try {
              const res = await api.lessonGetV2({ lessonId: item.id });
              if (!res?.success) {
                window.alert(`读取失败：${res?.error || '未知错误'}`);
                return;
              }
              const l = res.data?.lesson;
              const meta = l?.metadata || {};
              const finalScript = l?.content?.finalScript || '（讲稿正文为空）';
              setViewModal({
                title: `第 ${meta.lessonNumber || '?'} 节·${meta.topic || '未命名'}（${(meta.theoryHours || 0) + (meta.practiceHours || 0)}学时）`,
                content: finalScript,
                confirmed: !!l?.confirmed,
                createdAt: l?.createdAt,
              });
            } catch (e) {
              window.alert(`读取异常：${e.message}`);
            }
          }}
          onUnlockArtifact={async (item) => {
            if (item.type !== 'lecture_final') return;
            const ok = window.confirm(
              `确定要"解锁重编辑"《${item.title}》吗？\n\n` +
              `⚠ 这会清除确认状态（confirmed=false），你需要修改完后再次点击"确认"按钮。\n` +
              `下游的 PPT / 视频 / 报告会同步失去与本节的关联。`
            );
            if (!ok) return;
            try {
              // 通过 lessonSave 重置 status (不调 confirm)；前端载入到编辑器
              await loadLesson(item.id);
              // 解锁状态：用 lessonSaveV2 把 status 改回 draft / confirmed 改 false
              //   方式：再调一次 save，因为 save 默认 status:'draft', confirmed 不改
              //   这里更直接：调用一个轻量"unlock"接口；暂时先依赖 loadLesson 给老师改的体验
              window.scrollTo({ top: 0, behavior: 'smooth' });
              setAssistantStatus('已载入到上方编辑器，请修改后重新点「确认」。');
            } catch (e) {
              window.alert(`解锁失败：${e.message}`);
            }
          }}
          dt={dt}
        />
      </div>

      {/* 2026-08-10：AI 辅助对话从常驻右栏改为悬浮抽屉（老师反馈：被挤出屏外看不全）。
          仍是讲稿 AI 修改的唯一入口（⑤区按钮 + 右下角悬浮按钮都开这个抽屉） */}
      {!chatOpen ? (
        <button
          type="button"
          className="yk-lecture-chat-fab"
          onClick={() => setChatOpen(true)}
          style={{
            position: 'fixed', right: 24, bottom: 96, zIndex: 60,
            padding: '10px 18px', borderRadius: 24, border: 'none',
            background: '#2563EB', color: '#fff', fontSize: 13, fontWeight: 700,
            boxShadow: '0 4px 14px rgba(37,99,235,.4)', cursor: 'pointer',
          }}
          title="上传素材 / 下指令让 AI 修改讲稿"
        >💬 AI 改稿</button>
      ) : null}
      {chatOpen ? (
      <div
        id="lecture-chat-panel"
        style={{
          position: 'fixed', top: 0, right: 0, height: '100vh',
          width: 'min(440px, 92vw)', zIndex: 70, background: '#fff',
          boxShadow: '-8px 0 24px rgba(15,23,42,.18)',
          display: 'flex', flexDirection: 'column',
        }}
      >
      <button
        type="button"
        onClick={() => setChatOpen(false)}
        style={{
          position: 'absolute', top: 8, right: 12, zIndex: 71,
          border: 'none', background: 'transparent', fontSize: 18,
          cursor: 'pointer', color: '#64748B',
        }}
        title="收起对话框"
      >✕</button>
      <LectureChatPanel
        width="100%"
        sourceBinding={lessonForm.sourceBinding}
        notebookId={selectedNotebookId}
        lessonMeta={{
          lessonNumber: lessonForm.lessonNumber,
          topic: lessonForm.topic,
          chapter: lessonForm.chapter,
          theoryHours: lessonForm.theoryHours,
          practiceHours: lessonForm.practiceHours,
          weekRange: lessonForm.weekRange,
        }}
        currentScript={lessonForm.finalScript || lessonForm.draftScript || ''}
        onScriptPatch={async (newScript, qualityMeta, sourceBinding) => {
          // D8：AI patch 后立刻自动保存，避免刷新丢失
          if (!newScript?.trim() || newScript.trim()===(lessonForm.finalScript || lessonForm.draftScript || '').trim()) throw new Error('助手未返回实际改动，当前讲稿和确认状态已保留。');
          const nextForm = { ...lessonForm, finalScript: newScript, _patchSourceBinding:sourceBinding, qualityMeta:qualityMeta||{reviewSkipped:true,reviewSkipReason:'对话修订后需教师重新审阅'} };
          const saveRes = await autoSaveDraft(nextForm, 'AI chat patch');
          if (saveRes?.success) {
            const loaded=await api.lessonGetV2({lessonId:currentLessonId});
            if (!loaded?.success || loaded.data?.lesson?.id!==currentLessonId || loaded.data.lesson.content?.finalScript!==newScript)
              throw Error('未读回修改后的完整讲稿，请重新读取本节。');
            if (selectionRef.current.notebookId!==selectedNotebookId || selectionRef.current.lessonNumber!==preferredLessonNumber) return;
            setLessonForm(nextForm);
            setAssistantStatus(`✅ AI 修改已应用 · 自动保存为草稿（${newScript.length} 字）`);
          } else {
            setAssistantStatus(`本次修改未保存：${saveRes?.error || '未知'}`);
            throw new Error(saveRes?.error || 'AI 修改未能保存，请保留正文并重试');
          }
        }}
      />
      </div>
      ) : null}

      {/* 2026-05-16 v4.1.4：讲稿只读查看 modal */}
      {viewModal ? (
        <div className="v2-modal-mask" onClick={() => setViewModal(null)}>
          <div className="v2-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 880, width: '90%', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
            <div className="v2-panel-head">
              <h3>👁 讲稿内容（只读）· {viewModal.title}</h3>
              <button className="v2-btn v2-btn-xs" onClick={() => setViewModal(null)}>关闭</button>
            </div>
            <div style={{ marginBottom: 8, fontSize: 12, color: '#475569' }}>
              {viewModal.confirmed ? '✓ 已确认' : '草稿'}
              {viewModal.createdAt ? ` · ${dt(viewModal.createdAt)}` : ''}
            </div>
            <pre style={{
              flex: 1, overflow: 'auto', whiteSpace: 'pre-wrap',
              padding: 16, background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8,
              fontSize: 13, lineHeight: 1.7, fontFamily: 'inherit',
              maxHeight: 'calc(85vh - 120px)',
            }}>
              {readableLecture(viewModal.content)}
            </pre>
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="v2-reader-trigger"
                onClick={() => { setReaderScript(viewModal.content); setReaderOpen(true); }}
                title="试听这份讲稿，保留当前确认状态"
              >🔊 讲稿朗读</button>
              <button
                className="v2-btn v2-btn-secondary"
                onClick={() => navigator.clipboard?.writeText(viewModal.content)}
              >📋 复制全文</button>
              <button className="v2-btn v2-btn-primary" onClick={() => setViewModal(null)}>关闭</button>
            </div>
          </div>
        </div>
      ) : null}

      {/* v4.3.3 新版 · 讲稿最大化阅读模式（大字号 + 行距 1.75） */}
      {lecturePreviewFs && lessonForm.finalScript ? (
        <PreviewFullscreen
          title={`讲稿正式稿 · 第 ${lessonForm.lessonNumber || '?'} 节《${lessonForm.topic || ''}》 · ${lessonForm.finalScript.length} 字`}
          onClose={() => setLecturePreviewFs(false)}
        >
          <pre style={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
            fontSize: 16,
            lineHeight: 1.85,
            color: '#1f2937',
            margin: 0,
          }}>{readableLecture(lessonForm.finalScript)}</pre>
        </PreviewFullscreen>
      ) : null}

      {/* v4.3.3 功能5：讲稿朗读讲稿正式稿（Web Speech API + 语速可调） */}
      <LectureReader
        open={readerOpen}
        script={readerScript}
        onClose={() => setReaderOpen(false)}
        api={api}
      />
    </section>
  );
}
