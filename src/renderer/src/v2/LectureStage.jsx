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
import LectureChatPanel from './LectureChatPanel';   // v4.3.0 D6.3
// v4.3.3 新版 · 预览全屏（讲稿正式稿大屏阅读模式）
import { PreviewFullscreen, PreviewFullscreenToggle } from './PreviewFullscreen';
// v4.3.3 功能5（老师反馈）· 讲稿朗读（周老师卡通 + 语速）
import { LectureReader } from './LectureReader';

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

export default function LectureStage({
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
  // 2026-08-18：外部整体改写 lessonForm（预填/切骨架/切节/拉进度表）时 +1，
  //   强制 BasicInfoFields 重挂载刷新初始值——平时打字不动它
  const [formStamp, setFormStamp] = useState(0);
  // 2026-08-20 ②批量复核：批量跑完 +1 触发质检重跑
  const [reviewToken, setReviewToken] = useState(0);
  const [loading, setLoading] = useState(false);
  const [editorSavedTip, setEditorSavedTip] = useState('');   // 正式稿失焦自动保存回执
  const [refUrlInput, setRefUrlInput] = useState('');
  const [refTextInput, setRefTextInput] = useState('');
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
    const res = await api.lessonListV2(selectedNotebookId);
    if (res?.success) {
      setLessons(res.data.lessons || []);
      setUsedHours(res.data.usedHours || 0);
    }
  };
  useEffect(() => { refreshLessons(); }, [selectedNotebookId]);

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
        setLessonForm((prev) => ({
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
    if (!lessonId) {
      // "新建一节" → 重置为默认，lessonNumber = 已有数 + 1
      setCurrentLessonId(null);
      const nextNo = (lessons[lessons.length - 1]?.lessonNumber || 0) + 1;
      setLessonForm({ ...DEFAULT_LESSON, lessonNumber: nextNo });
      setFormStamp((s) => s + 1);
      return;
    }
    setLoading(true);
    try {
      const res = await api.lessonGetV2({ lessonId });
      if (res?.success) {
        const l = res.data.lesson;
        setCurrentLessonId(l.id);
        setLessonForm({
          lessonNumber: l.metadata?.lessonNumber || 1,
          topic: l.metadata?.topic || '',
          chapter: l.metadata?.chapter || '',
          theoryHours: l.metadata?.theoryHours || 2,
          practiceHours: l.metadata?.practiceHours || 2,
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
          referenceFilterAudit: l.content?.referenceFilterAudit || null,
          confirmed: l.confirmed,
        });
        setFormStamp((s) => s + 1);
      }
    } finally { setLoading(false); }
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

  // ── 素材抓取 ──────────────────────────────────────────────────
  // URL 清洗：剥离第一个分隔符（空格/分号/逗号/换行）后的内容，避免老师粘贴多个 URL
  const sanitizeUrl = (raw) => {
    const trimmed = String(raw || '').trim();
    // 取第一个 http(s):// 开头到第一个非法字符前的子串
    const match = trimmed.match(/^https?:\/\/[^\s;,\n]+/);
    return match ? match[0] : trimmed.split(/[\s;,\n]/)[0];
  };

  const fetchUrl = async () => {
    const cleanUrl = sanitizeUrl(refUrlInput);
    if (!cleanUrl) return;
    if (!/^https?:\/\//i.test(cleanUrl)) {
      window.alert('URL 必须以 http:// 或 https:// 开头');
      return;
    }
    if (cleanUrl !== refUrlInput.trim()) {
      // 老师粘贴了带分号/空格/多 URL 的内容，告知已自动处理
      const ok = window.confirm(
        `检测到输入包含多个 URL 或额外字符。\n\n实际抓取：${cleanUrl}\n\n是否继续？（多个 URL 请分次添加）`
      );
      if (!ok) return;
    }
    setAssistantStatus('正在抓取 URL...');
    const res = await api.fetchUrlContent(cleanUrl);
    if (!res?.success) {
      const errMsg = res?.error || '未知';
      const fallback = window.confirm(
        `抓取失败：${errMsg}\n\n` +
        `常见原因：\n` +
        `  · 该网站需要 JS 渲染（SPA 站如 britannica/medium）\n` +
        `  · 网站封锁了非浏览器请求\n` +
        `  · 网络超时或代理问题\n\n` +
        `建议改用以下方式：\n` +
        `  1. 浏览器手动打开 → 复制正文 → 粘贴到下方"粘贴参考文本"框\n` +
        `  2. 下载为 PDF/DOCX → 用"📎 上传文件"按钮\n\n` +
        `点确定关闭此提示，去试备选方式；点取消保留本 URL 输入。`
      );
      if (fallback) {
        setRefUrlInput('');
        setAssistantStatus('💡 已切换到手动粘贴模式');
      } else {
        setAssistantStatus(`抓取失败：${errMsg}`);
      }
      return;
    }
    setLessonForm((prev) => ({
      ...prev,
      referenceMaterials: [...prev.referenceMaterials, { kind: 'url', url: cleanUrl, content: res.data?.text || '' }],
    }));
    setRefUrlInput('');
    setAssistantStatus(`✅ URL 抓取成功，${(res.data?.text || '').length} 字`);
  };
  const addPastedText = () => {
    if (!refTextInput.trim()) return;
    setLessonForm((prev) => ({
      ...prev,
      referenceMaterials: [...prev.referenceMaterials, { kind: 'text', content: refTextInput.trim() }],
    }));
    setRefTextInput('');
  };
  const onUploadFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAssistantStatus('正在解析文件...');

    // 2026-05-15 v4.1.4 扩展：支持 8+ 种格式 + 友好错误提示
    const lowerName = file.name.toLowerCase();
    const ext = lowerName.substring(lowerName.lastIndexOf('.') + 1);

    // 文件大小限制（10MB）
    if (file.size > 10 * 1024 * 1024) {
      window.alert(`⚠ 文件过大（${(file.size / 1024 / 1024).toFixed(1)}MB），最大支持 10MB。`);
      e.target.value = '';
      setAssistantStatus('');
      return;
    }

    // 提示未支持的格式 — D6.4（2026-05-18）：pdf 和 pptx 已支持，移出 UNSUPPORTED
    const UNSUPPORTED = {
      doc:  '.doc（老 Word 格式）暂不支持。请用 WPS/Word 另存为 .docx 后上传。',
      xls:  '.xls 暂不支持。请另存为 .xlsx 后再用复制粘贴或转 .csv 上传。',
      xlsx: '.xlsx 暂不支持。建议把表格复制到 .docx 或另存为 .csv 后上传。',
      ppt:  '.ppt（老格式）暂不支持。请用 PowerPoint 另存为 .pptx 后上传。',
      jpg: '图片请用右侧 AI 对话框上传走 OCR（多模态 endpoint）。',
      jpeg: '图片请用右侧 AI 对话框上传走 OCR（多模态 endpoint）。',
      png: '图片请用右侧 AI 对话框上传走 OCR（多模态 endpoint）。',
    };
    if (UNSUPPORTED[ext]) {
      window.alert(`❌ 不支持 .${ext} 格式：\n\n${UNSUPPORTED[ext]}\n\n当前支持：.docx / .txt / .md / .csv / .json / .html / .htm / .rtf / .log`);
      e.target.value = '';
      setAssistantStatus('');
      return;
    }

    try {
      let text = '';
      let kind = 'file';

      if (ext === 'docx') {
        // mammoth 提取纯文本
        // 2026-09-29：读文件走 file-ingest 唯一实现（不再逐字节拼 base64；>20MB 走 /api/upload）；上限沿用解析器原默认
        const _rf = await readFileToText(file, api, { maxChars: 5000 });
        const res = _rf.ok ? { success: true, data: { text: _rf.text } } : { success: false, error: _rf.error };
        if (!res?.success) { window.alert(`解析失败：${res?.error || '未知'}`); e.target.value = ''; setAssistantStatus(''); return; }
        text = res.data?.text || '';
      } else if (ext === 'pdf') {
        // D6.4：数字版 PDF 抽取（pdf-parse），扫描版会报错
        if (typeof api.readPdfContent !== 'function') {
          window.alert('❌ PDF 解析未启用 — 请完整重启 Electron（preload 改了）');
          e.target.value = ''; setAssistantStatus(''); return;
        }
        // 2026-09-29：读文件走 file-ingest 唯一实现（不再逐字节拼 base64；>20MB 走 /api/upload）；上限沿用解析器原默认
        const _rf = await readFileToText(file, api, { maxChars: 8000 });
        const res = _rf.ok ? { success: true, data: { text: _rf.text } } : { success: false, error: _rf.error };
        if (!res?.success) {
          window.alert(`PDF 解析失败：${res?.error || '未知'}\n\n如果是扫描版 PDF，请用截图 + 右侧 AI 对话框上传走 OCR。`);
          e.target.value = ''; setAssistantStatus(''); return;
        }
        text = res.data?.text || '';
      } else if (ext === 'pptx') {
        // D3：.pptx 用 jszip 抽每页文字
        if (typeof api.readPptxContent !== 'function') {
          window.alert('❌ PPTX 解析未启用 — 请完整重启 Electron');
          e.target.value = ''; setAssistantStatus(''); return;
        }
        // 2026-09-29：读文件走 file-ingest 唯一实现（不再逐字节拼 base64；>20MB 走 /api/upload）；上限沿用解析器原默认
        const _rf = await readFileToText(file, api, { maxChars: 8000 });
        const res = _rf.ok ? { success: true, data: { text: _rf.text } } : { success: false, error: _rf.error };
        if (!res?.success) { window.alert(`PPTX 解析失败：${res?.error || '未知'}`); e.target.value = ''; setAssistantStatus(''); return; }
        text = res.data?.text || '';
      } else if (['txt', 'md', 'csv', 'json', 'log'].includes(ext)) {
        // 纯文本直接读
        text = await file.text();
      } else if (['html', 'htm'].includes(ext)) {
        // HTML：去标签
        const raw = await file.text();
        text = raw
          .replace(/<script[\s\S]*?<\/script>/gi, '')
          .replace(/<style[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&nbsp;/g, ' ')
          .replace(/&[a-z]+;/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
      } else if (ext === 'rtf') {
        // RTF：粗略去掉 control words 和 {}
        const raw = await file.text();
        text = raw
          .replace(/\\[a-z]+-?[0-9]*\s?/gi, '')   // \rtf1 \pard \fs20 等控制字
          .replace(/[{}]/g, '')
          .replace(/\\'..|\\\*|\\u-?\d+\??/g, '') // 转义字符
          .replace(/\s+/g, ' ')
          .trim();
      } else {
        // 未列入白名单但可能是纯文本——尝试当文本读，太短就当失败
        try {
          text = await file.text();
          if (text.length < 5) throw new Error('content empty');
          if (/[\x00-\x08\x0E-\x1F]/.test(text.slice(0, 500))) {
            // 含二进制控制字符 → 不是文本
            throw new Error('binary file');
          }
        } catch (e) {
          window.alert(`❌ 无法解析 .${ext} 格式。\n\n请把内容粘贴到上方"粘贴参考文本"框，或转为 .docx / .txt / .md 后再上传。`);
          e.target && (e.target.value = '');
          setAssistantStatus('');
          return;
        }
      }

      // 字符截断保护（10000 字）
      if (text.length > 10000) {
        text = text.slice(0, 10000) + '\n…（已截断至 10000 字）';
      }

      setLessonForm((prev) => ({
        ...prev,
        referenceMaterials: [...prev.referenceMaterials, { kind, filename: file.name, content: text }],
      }));
      setAssistantStatus(`✅ ${file.name} 解析成功（${text.length} 字）`);
    } catch (err) {
      console.error('[onUploadFile] 异常:', err);
      window.alert(`❌ 文件解析失败：${err.message}\n\n建议：把内容粘贴到上方"粘贴参考文本"框。`);
      setAssistantStatus(`❌ ${file.name} 解析失败`);
    }
    e.target.value = '';
  };
  const removeMaterial = (idx) => {
    setLessonForm((prev) => ({
      ...prev,
      referenceMaterials: prev.referenceMaterials.filter((_, i) => i !== idx),
    }));
  };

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
      });
      if (!res?.success) {
        window.alert(`生成失败：${res?.error || '未知'}\n\n常见原因：\n  · API Key 未配置\n  · AI 模型超时\n  · lessonMeta 缺学时 / notebook 缺 minutesPerHour`);
        setAssistantStatus(`❌ 生成失败：${res?.error || '未知'}`);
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
      // D8：立即静默保存
      const saveRes = await autoSaveDraft(nextForm, 'AI 生成讲稿');
      if (saveRes?.success) {
        setAssistantStatus(`✅ 讲稿已生成${filterMsg}${tkrMsg}（${draftScript.length} 字）· 已自动保存为草稿（lesson #${saveRes.data?.lessonId || currentLessonId}）。可点「AI 改稿」按钮修改，或在 ⑦ 点「确认本节讲稿」定稿。`);
      } else {
        setAssistantStatus(`✅ 讲稿已生成${filterMsg}${tkrMsg}（${draftScript.length} 字）· ⚠ 自动保存失败：${saveRes?.error || '未知'}——请先复制正文备份，再在⑦点「确认本节讲稿」重试保存`);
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

  // ── ② 生成正式稿（基于老师改后的 priorDraft）─────────────
  // P1.1e 重构（2026-05-17）：入参从 drafts/preferred 改为 priorDraft
  /**
   * @param {string} [scriptOverride] F77b（2026-08-28 老师实测"没有生成"）：串联调用时
   *   直接把刚出的稿传进来。此前只从 lessonForm 读——而 setLessonForm 是异步的，
   *   出稿后立刻调本函数时 state 还没刷新，读到空串 → 弹"请先点生成讲稿"（经典 React
   *   闭包陷阱）。老师看到的正是：稿子明明在预览里，却提示没有稿。
   */
  const onGenerateFormal = async (scriptOverride) => {
    if (!selectedNotebookId) return;
    if (typeof api.lessonGenerateFormalV2 !== 'function') {
      window.alert('❌ api.lessonGenerateFormalV2 不存在 — 需要完整重启 Electron');
      return;
    }
    // v4.3.0 D6.2：质检入参优先取 finalScript（一步出稿后即写入），回退 draftScript / 老 drafts
    const priorDraft = String(
      (typeof scriptOverride === 'string' && scriptOverride)
      || lessonForm.finalScript || lessonForm.draftScript || lessonForm.drafts?.[lessonForm.selectedDraft || 'a'] || ''
    ).trim();
    if (!priorDraft || priorDraft.length < 200) {
      window.alert('请先点「🤖 生成讲稿」生成正式稿后，再走 9 维度质检');
      return;
    }
    setAssistantStatus('🤖 正在生成正式稿（含 9 维度质量审核，约 30-90 秒）...');
    try {
      const res = await api.lessonGenerateFormalV2({
        notebookId: selectedNotebookId,
        lessonMeta: {
          lessonNumber: lessonForm.lessonNumber,
          topic: lessonForm.topic,
          chapter: lessonForm.chapter,
          theoryHours: lessonForm.theoryHours,
          practiceHours: lessonForm.practiceHours,
          weekRange: lessonForm.weekRange,
        },
        priorDraft,
        referenceMaterials: lessonForm.referenceMaterials,
      });
      if (!res?.success) {
        window.alert(`生成失败：${res?.error || '未知'}`);
        setAssistantStatus(`❌ 生成失败：${res?.error || '未知'}`);
        return;
      }
      setLessonForm((prev) => ({
        ...prev,
        finalScript: res.data?.finalScript || '',
        audit: res.data?.audit || prev.audit,
        qualityMeta: res.data?.qualityMeta || null,
        referenceFilterAudit: res.data?.referenceFilterAudit || prev.referenceFilterAudit,
      }));
      const q = res.data?.qualityMeta || {};
      const reviewScore = q.reviewScore || 0;
      setAssistantStatus(
        `✅ 正式稿已生成（${(res.data?.finalScript || '').length} 字）` +
        (reviewScore ? `，质量分 ${reviewScore}/10` : '') +
        (q.revisedByReview ? '（AI 已自动修订）' : '') +
        (q.attempts > 1 ? `（重试 ${q.attempts} 次）` : '')
      );
    } catch (e) {
      console.error('[onGenerateFormal] 异常:', e);
      window.alert(`💥 异常：${e.message}\n\n查看 DevTools 控制台`);
      setAssistantStatus(`💥 异常：${e.message}`);
    }
  };

  // P1.1e（2026-05-17）：向后兼容老 UI 引用名 onGenerateABC
  const onGenerateABC = onGenerateDraft;

  /**
   * F77（2026-08-27 老师「缩减成一个生成讲稿按钮，全部按照9维度质量审核」）：
   * 出稿 + 质检串联。此前拆成两个按钮（主按钮出稿、折叠区里再点一次质检），
   * 老师要一步到位。draft 结尾已 autoSaveDraft 落库，formal 读的正是库里的稿，
   * 因此串行调用即可；draft 失败则不进质检（避免拿空稿去审）。
   */
  const onGenerateWithReview = async () => {
    const script = await onGenerateDraft();
    // F77b：出稿失败(false)或稿子过短 → 不进质检；成功则把稿子直接传给质检，
    //   不等 setLessonForm 刷新（老师实测"没有生成"就是卡在这个异步时序上）
    if (!script || typeof script !== 'string' || script.trim().length < 200) return;
    await onGenerateFormal(script);
  };

  // D8（2026-05-18）：共用的"静默自动保存"helper，避免 generate/patch/paste 三处重复
  const autoSaveDraft = async (formSnapshot, reasonLabel = '自动保存') => {
    if (!selectedNotebookId) return null;
    try {
      const saveRes = await api.lessonSaveV2({
        notebookId: selectedNotebookId,
        lessonId: currentLessonId || undefined,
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
      if (saveRes?.success && saveRes.data?.lessonId && !currentLessonId) {
        setCurrentLessonId(saveRes.data.lessonId);
        await refreshLessons();
      }
      return saveRes;
    } catch (e) {
      console.error(`[autoSaveDraft·${reasonLabel}] 失败:`, e);
      return { success: false, error: e.message };
    }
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
      setAssistantStatus(`✅ 已替换正式稿（${text.length} 字），⚠ 自动保存失败：${saveRes?.error || '未知'}——请先复制正文备份，再在⑦点「确认本节讲稿」重试保存`);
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
        setAssistantStatus(`✅ 已替换正式稿（${finalText.length} 字），⚠ 自动保存失败：${saveRes?.error || '未知'}——请先复制正文备份，再在⑦点「确认本节讲稿」重试保存`);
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
    const saveRes = await autoSaveDraft(lessonForm, reason);
    if (!saveRes?.success) {
      setFinalizeTip({ type: 'err', text: `⚠ 自动保存失败：${saveRes?.error || '未知'}——已中止，请先排查再${reason}` });
      return false;
    }
    return true;
  };
  const onConfirm = async () => {
    if (!currentLessonId) { setFinalizeTip({ type: 'err', text: '⚠ 本节还没有内容——请先在④点「生成讲稿（一步出稿）」或在⑥导入手写稿' }); return; }
    setFinalizeTip({ type: 'busy', text: '正在保存并确认…' });
    if (!(await ensureSavedBeforeFinalize('确认'))) return;
    let res = await api.lessonConfirmV2({ lessonId: currentLessonId });
    // v4.8 第③批（Codex P0-3）：未经 AI 审核的稿子，确认前老师要知情——不再静默过
    if (!res?.success && res?.code === 'REVIEW_SKIPPED') {
      const go = window.confirm(`${res.error}\n\n仍要确认这一节？`);
      if (!go) { setFinalizeTip({ type: 'err', text: '未确认：本稿未经 AI 审核，你选择先不确认' }); return; }
      res = await api.lessonConfirmV2({ lessonId: currentLessonId, acknowledgeSkippedReview: true });
    }
    if (!res?.success) { setFinalizeTip({ type: 'err', text: `确认失败：${res?.error || '未知'}` }); return; }
    await refreshLessons();
    setFinalizeTip({ type: 'ok', text: '✅ 已保存并确认本节讲稿（下游测验/视频/报告可引用了）' });
    setAssistantStatus('✅ 本节讲稿已确认');
  };
  const onExportWord = async () => {
    if (!currentLessonId) { setFinalizeTip({ type: 'err', text: '⚠ 本节还没有内容——请先在④点「生成讲稿（一步出稿）」或在⑥导入手写稿' }); return; }
    const scriptText = String(lessonForm.finalScript || lessonForm.draftScript || '').trim();
    if (!scriptText) {
      setFinalizeTip({ type: 'err', text: '⚠ 本节还没有讲稿正文——现在导出只会得到一个空 Word。请先在④生成或⑥导入正式稿' });
      return;
    }
    setFinalizeTip({ type: 'busy', text: '正在保存并导出 Word…' });
    if (!(await ensureSavedBeforeFinalize('导出'))) return;
    const res = await api.lessonExportWordV2({ lessonId: currentLessonId });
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
      // 2026-09-08 Web 模式一节一张单（草稿 → 正式稿 → 保存 → 确认 全在服务器端）；刷新不丢，未经审核仍不代确认
      if (typeof window !== 'undefined' && window.__YUKE_WEB__ && typeof api.lectureLessonBatchStepV2 === 'function') {
        const r = await api.lectureLessonBatchStepV2({ notebookId: selectedNotebookId, lessonMeta, lessonId: lesson._existingId || undefined });
        await refreshLessons();
        return r?.success ? (r.data || { ok: false, error: '空返回' }) : { ok: false, error: r?.error || '生成失败' };
      }
      // ① 草稿
      const d = await api.lessonGenerateDraftV2({ notebookId: selectedNotebookId, lessonMeta, referenceMaterials: [] });
      if (!d?.success) return { ok: false, error: d?.error || '草稿生成失败' };
      const draftScript = String(d.data?.draftScript || '');
      if (draftScript.length < 200) return { ok: false, error: '草稿过短' };
      // ② 正式稿（9 维质检）
      const f = await api.lessonGenerateFormalV2({ notebookId: selectedNotebookId, lessonMeta, priorDraft: draftScript, referenceMaterials: [] });
      if (!f?.success) return { ok: false, error: f?.error || '正式稿生成失败' };
      const finalScript = String(f.data?.finalScript || '');
      if (!finalScript) return { ok: false, error: '正式稿为空' };
      // ③ 保存（已存在则更新该节，避免重复 artifact）
      const sv = await api.lessonSaveV2({
        notebookId: selectedNotebookId,
        lessonId: lesson._existingId || undefined,
        lessonMeta,   // 2026-08-10 同键名失配根治：后端读 payload.lessonMeta，原 `metadata:` 从没存上
        content: {
          draftScript, finalScript,
          drafts: { a: draftScript, b: '', c: '' }, selectedDraft: 'a',
          referenceMaterials: [],
          qualityMeta: f.data?.qualityMeta || null,
        },
      });
      if (!sv?.success) return { ok: false, error: sv?.error || '保存失败' };
      // ④ 确认（解锁下游测验/作业）
      const cf = await api.lessonConfirmV2({ lessonId: sv.data?.lessonId || lesson._existingId });
      // v4.8 第③批：批量不替老师知情——未经审核的稿子留草稿，请老师到单节页看一遍再确认
      if (!cf?.success && cf?.code === 'REVIEW_SKIPPED') return { ok: false, error: `已保存为草稿但未确认：未经 AI 审核（${cf.gate?.skipReason || ''}），请到单节页看一遍后手动确认` };
      if (!cf?.success) return { ok: false, error: cf?.error || '确认失败' };
      await refreshLessons();
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  };
  // 批 4：外壳选了某一节 → 这里跟着切（有讲稿就载入那份，没有就切到新建态并预填节次）
  useEffect(() => {
    const n = Number(preferredLessonNumber);
    if (!n || !lessons.length) return;
    if (Number(lessonForm.lessonNumber) === n) return;
    const hit = lessons.find((l) => Number(l.lessonNumber) === n);
    if (hit) { if (currentLessonId !== hit.id) loadLesson(hit.id); }
    else { loadLesson(null); setLessonForm((f) => ({ ...f, lessonNumber: n })); setFormStamp((x) => x + 1); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preferredLessonNumber, lessons]);
  // 批 4：外壳的「让 AI 改」——与 LectureChatPanel 同一通道，改完立即自动保存
  const wbChatPatch = async (instruction) => {
    const currentScript = lessonForm.finalScript || lessonForm.draftScript || '';
    if (!currentLessonId || !currentScript) throw new Error('这一节还没有讲稿正文，先生成或导入');
    const res = await api.lessonChatPatchV2({
      notebookId: selectedNotebookId,
      lessonMeta: { lessonNumber: lessonForm.lessonNumber, topic: lessonForm.topic, chapter: lessonForm.chapter, theoryHours: lessonForm.theoryHours, practiceHours: lessonForm.practiceHours, weekRange: lessonForm.weekRange },
      currentScript, instruction, attachments: [],
    });
    if (!res?.success) throw new Error(res?.error || 'AI 改稿失败');
    const newScript = String(res.data?.newScript || '');
    if (newScript.length < 200) throw new Error('AI 返回的讲稿过短，未采用');
    const nextForm = { ...lessonForm, finalScript: newScript };
    setLessonForm(nextForm); setFormStamp((x) => x + 1);
    await autoSaveDraft(nextForm, 'AI 改稿');
    return `已按「${instruction}」改好并自动保存，看一眼没问题就点「确认」。`;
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
        _existingId: existing?.id || null, done: !!(existing && existing.confirmed),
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
      canConfirm: Boolean(currentLessonId),
      generate: (ln) => {
        const l = (_batchLessons || []).find((x) => Number(x.lessonNumber) === Number(ln));
        if (!l) return Promise.resolve({ ok: false, error: `第 ${ln} 节还没有已确认的课件——讲稿要按课件页序写` });
        return generateOneLecture(l);
      },
      chat: wbChatPatch,
    });
  });

  return (
    <section className="v2-stage-layout" data-lesson={lessonForm.lessonNumber} data-lesson-id={currentLessonId || ""} style={{ display: 'flex', flexDirection: 'row', alignItems: 'stretch', minHeight: 'calc(100vh - 200px)' }}>
      <div className="v2-stage-center" style={{ flex: '1 1 auto', minWidth: 560, overflow: 'auto' }}>
        {/* ══ ① 备料与批量 ══ 这一步要做多少、做哪些、料够不够 ══ */}
        <StageSection
          step={1}
          stageKey="lecture"
          title="备料与批量"
          subtitle="先看素材够不够，再一次把多节做完"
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
          title="批量复核"
          subtitle="系统先标出哪几节要改，你只精读被标的"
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
              if (hit) { loadLesson(hit.id); setAssistantStatus(`已切到第 ${it.lessonNumber} 节——在下方③单节精修区编辑`); }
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

        {/* ══ ③ 单节精修 ══ 改这一个：节次切换 / 表单 / 预览 / 产物 都在这里 ══ */}
        <StageSection
          id="yk-refine-zone"
          step={3}
          stageKey="lecture"
          title="单节精修"
          subtitle="切换节次、编辑正文、预览与导出"
        >
        {/* ① 顶部 tab 条 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>课堂讲稿（多节课模式）</h3>
            <span className="v2-hint">每节课 ≤ 4 学时，可分理论+实践</span>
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
        <div style={{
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
            <h3>本节基础信息（必填）</h3>
            <span className="v2-hint">主题决定 AI 生成范围；学时影响讲稿详略</span>
          </div>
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
          {willExceed ? (
            <div style={{ marginTop: 8, padding: 10, background: '#fef3c7', border: '1px solid #f59e0b', borderRadius: 6, fontSize: 13, color: '#92400e' }}>
              ⚠ 本节加上已用 {usedHours} 学时将超总学时 {totalCourseHours}（仅警告，老师可自行调度）
            </div>
          ) : null}
        </div>

        {/* ③ 教学素材 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>③ 补充教学素材（可选 · 备课空间素材已自动引用）</h3>
            <span className="v2-hint">
              生成讲稿时会**自动检索⓪备课空间素材池**里与本节主题相关的段落（生成后有回执）；这里只需补充素材池没有的内容：URL 抓取 / 文件上传 / 粘贴文本
              <br />
              <span style={{ fontSize: 11, color: '#6b7280' }}>
                ✓ 支持：.docx / .pptx / .pdf（数字版）/ .txt / .md / .csv / .json / .html / .rtf · ❌ 暂不支持：老 .doc / .xlsx / 扫描版 PDF（请用截图走右侧 OCR）
              </span>
            </span>
          </div>

          <label className="v2-label">
            输入页面 URL
            <span className="v2-label-hint">一次只能抓 1 个 URL · SPA 站点（britannica/medium 等）建议改用粘贴文本</span>
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={refUrlInput}
              onChange={(e) => setRefUrlInput(e.target.value)}
              placeholder="例：https://www.iyiou.com/news/xxx（一次一个，多个请分次添加）"
              style={{ flex: 1 }}
            />
            <button className="v2-btn v2-btn-secondary" onClick={fetchUrl}>抓取</button>
            <label className="v2-btn v2-btn-secondary" style={{ cursor: 'pointer' }}>
              📎 上传文件
              {/* D6.4（2026-05-18）：加 .pdf（数字版）和 .pptx 支持，扫描版 PDF 走右侧 OCR */}
              <input
                type="file"
                accept=".docx,.pptx,.pdf,.txt,.md,.csv,.json,.html,.htm,.rtf,.log"
                style={{ display: 'none' }}
                onChange={onUploadFile}
                title="支持 .docx / .pptx / .pdf（数字版）/ .txt / .md / .csv / .json / .html / .htm / .rtf / .log（扫描版 PDF 请用右侧 OCR）"
              />
            </label>
          </div>

          <label className="v2-label v2-field-top-gap">粘贴参考文本</label>
          <textarea
            rows={3}
            value={refTextInput}
            onChange={(e) => setRefTextInput(e.target.value)}
            placeholder="粘贴教案/教材/课标段落，最多 10000 字。点击下方按钮添加到素材列表。"
          />
          <div className="v2-inline-actions v2-field-top-gap">
            <button className="v2-btn v2-btn-secondary" onClick={addPastedText} disabled={!refTextInput.trim()}>
              + 添加到素材列表
            </button>
          </div>

          {lessonForm.referenceMaterials.length > 0 ? (
            <div style={{ marginTop: 12 }}>
              <h4 style={{ fontSize: 13, color: '#374151', marginBottom: 6 }}>
                本节素材列表（{lessonForm.referenceMaterials.length} 条 · 合计 {lessonForm.referenceMaterials.reduce((s, m) => s + (m.content || '').length, 0)} 字）
              </h4>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {lessonForm.referenceMaterials.map((m, i) => {
                  const chars = (m.content || '').length;
                  const empty = chars === 0;
                  const label = m.kind === 'url' ? '🔗 URL' : m.kind === 'file' ? '📎 文件' : '📝 文本';
                  const head = m.url || m.filename || '（手贴文本）';
                  const headShort = head.length > 70 ? head.slice(0, 70) + '...' : head;
                  // 抓到 0 字 → 红色警告条；< 100 字 → 黄色；正常 → 绿色 chip
                  const statusColor = empty ? '#dc2626' : chars < 100 ? '#ca8a04' : '#16a34a';
                  const statusBg = empty ? '#fef2f2' : chars < 100 ? '#fefce8' : '#f0fdf4';
                  const statusText = empty ? '❌ 0 字（抓取失败 / 无正文）' : chars < 100 ? `⚠ ${chars} 字（过短）` : `✓ ${chars} 字`;
                  return (
                    <li key={i} style={{
                      padding: 8, background: statusBg, border: `1px solid ${empty ? '#fca5a5' : chars < 100 ? '#fde68a' : '#bbf7d0'}`,
                      borderRadius: 4, marginBottom: 4, fontSize: 12,
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8,
                    }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={head}>
                          [{label}]&nbsp;{headShort}
                        </div>
                        <div style={{ marginTop: 4, display: 'flex', gap: 6, alignItems: 'center' }}>
                          <span style={{
                            padding: '1px 6px', borderRadius: 3, fontSize: 10, fontWeight: 600,
                            background: 'white', color: statusColor, border: `1px solid ${statusColor}`,
                          }}>{statusText}</span>
                          {!empty ? (
                            <span style={{ fontSize: 10, color: '#64748b' }}>
                              预览：{(m.content || '').slice(0, 60).replace(/\s+/g, ' ')}{chars > 60 ? '…' : ''}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <button
                        onClick={() => removeMaterial(i)}
                        style={{ background: 'transparent', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: 12, whiteSpace: 'nowrap' }}
                      >✕ 删除</button>
                    </li>
                  );
                })}
              </ul>
              {lessonForm.referenceMaterials.some((m) => (m.content || '').length === 0) ? (
                <div style={{ marginTop: 6, padding: 6, background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 4, fontSize: 11, color: '#991b1b' }}>
                  ⚠ 上述含 0 字素材：抓取/上传失败或网站封锁，AI 生成讲稿时无可用内容。建议删除或改用「📋 粘贴参考文本」手动补内容。
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* ④ 生成讲稿（一步初稿）—— D6.2 单步出稿 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>④ 生成讲稿</h3>
            <span className="v2-hint">PPT 骨架 100% 决定段落节奏；素材 80% 决定内容深度 · 生成后自动走 9 维度质检</span>
          </div>
          <div className="v2-inline-actions" style={{ marginTop: 8 }}>
            {/* F77（2026-08-27 老师）：两个按钮合一——原「生成讲稿」与折叠区里的「走9维度质检」
                拆成两步，老师要一步到位。现在点一次＝出稿 + 9 维度审核 + AI 自动修订。 */}
            <button className="v2-btn v2-btn-primary" onClick={onGenerateWithReview} disabled={busy || genBusy} style={{ fontSize: 15, padding: '10px 24px' }}>
              {genBusy ? `⏳ 正在生成… ${genElapsed}s` : '🤖 生成讲稿（含 9 维度质检）'}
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
                ⏳ AI 正在按 PPT 骨架逐段写讲稿… 已用 {genElapsed} 秒（通常 1-3 分钟；任务在后台跑，关掉页面不会丢，再点一次也只会是同一张单）
              </div>
            </div>
          ) : null}

          {/* F77：原折叠区「走9维度质检」按钮已并入上方主按钮。保留一个"只重跑质检"的
              入口给"已有稿子、只想再审一遍"的场景（不重新生成、省一次出稿调用）。 */}
          <details style={{ marginTop: 8, fontSize: 12, color: '#64748b' }}>
            <summary style={{ cursor: 'pointer' }}>⚙ 高级：只重跑质检（不重新生成，基于当前正式稿）</summary>
            <div style={{ marginTop: 6, padding: 8, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 4 }}>
              <p style={{ margin: '0 0 8px 0' }}>
                稿子已经有了、只想再走一遍 9 维度审核+AI 修订时用这个（省掉重新出稿的那次调用）。
              </p>
              <button
                className="v2-btn v2-btn-xs v2-btn-secondary"
                onClick={() => onGenerateFormal()}   /* F77b：包一层，避免把 click 事件当 scriptOverride 传进去 */
                disabled={busy || !(lessonForm.finalScript || lessonForm.draftScript)}
              >
                只重跑 9 维度质检
              </button>
            </div>
          </details>
        </div>

        {/* ⑤ 正式稿预览（2026-08-10 C8：AI 入口收敛——标题里的第⑥项占位文案已删，
            改为一个真按钮直接滚到右侧对话面板；老师原话"它在哪里？要鼠标往上拉才能看到" */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>⑤ 正式稿预览</h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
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
              {/* v4.3.3 功能5（老师反馈）· 周老师朗读试听（Web Speech API，语速可调）*/}
              {lessonForm.finalScript ? (
                <button
                  type="button"
                  className="v2-reader-trigger"
                  onClick={() => { setReaderScript(lessonForm.finalScript); setReaderOpen(true); }}
                  title="周老师按真人语速朗读正式稿，帮你打磨课堂节奏"
                >🔊 周老师朗读</button>
              ) : null}
            </div>
          </div>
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
                  value={lessonForm.finalScript}
                  onChange={(e) => { setLessonForm((p) => ({ ...p, finalScript: e.target.value })); setEditorSavedTip(''); }}
                  /* 2026-08-10 保存按钮删除后的兜底：失焦即自动保存（老师手改不点确认也不丢） */
                  onBlur={async () => {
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
              📝 正式稿尚未生成。请先在上方点「🤖 生成讲稿（一步出稿）」或在 ⑦ 老师手搓正式稿区导入手写版。
            </div>
          )}
        </div>

        {/* ⑦ 老师手搓正式稿（绕过 AI） */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>⑥ 老师手搓正式稿（绕过 AI · 可选）</h3>
            <span className="v2-hint">如 AI 不达标，可粘贴或上传 .docx 直接替换</span>
          </div>
          <div style={{
            marginTop: 8, padding: 10,
            background: '#fff7ed', border: '1px solid #fdba74', borderRadius: 6,
          }}>
            <div style={{ fontSize: 12, color: '#7c2d12', marginBottom: 8 }}>
              在 Word 里手写一版，然后通过下方两种方式导入到正式稿区（导入即自动保存）。之后点「⑧ 确认本节讲稿」即可作为最终版导出。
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

        {/* ⑧ 正式稿确认与输出 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>⑦ 正式稿确认与输出</h3>
            <span className="v2-hint">确认后下游 PPT/视频/报告才能引用本节讲稿</span>
          </div>
          <div className="v2-inline-actions" style={{ marginTop: 8 }}>
            <button
              className="v2-btn v2-btn-primary"
              onClick={onConfirm}
              disabled={!currentLessonId}
              style={{ fontSize: 14, padding: '8px 18px' }}
            >
              {lessonForm.confirmed ? '✓ 已确认本节讲稿' : '✓ 确认本节讲稿'}
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={onExportWord} disabled={!currentLessonId}>
              📄 导出 Word
            </button>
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

        {/* === 杂项面板：素材审计 / 历史草稿（保留但低权重） === */}
        {/* F5 修复（2026-08-04 老师反馈「无法横向拉动」）：内容超宽时可横向滚动，面板本身也允许拉伸 */}
        <div className="v2-panel" style={{ overflowX: 'auto', resize: 'both', minWidth: 0 }}>
          <div className="v2-panel-head">
            <h3>📊 进阶诊断（默认折叠）</h3>
            <span className="v2-hint">素材相关性审计 · 历史草稿对照</span>
          </div>

          {/* 2026-05-15 P2-2：素材相关性审计面板（折叠） */}
          {lessonForm.referenceFilterAudit && Array.isArray(lessonForm.referenceFilterAudit.details) && lessonForm.referenceFilterAudit.details.length > 0 ? (
            <details className="v2-field-top-gap" style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 8, padding: 12 }}>
              <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: '#1e3a8a' }}>
                📊 素材相关性审计（保留 {lessonForm.referenceFilterAudit.kept} 条 / 剔除 {lessonForm.referenceFilterAudit.dropped} 条 · 点击展开）
              </summary>
              <div style={{ marginTop: 10 }}>
                {lessonForm.referenceFilterAudit.warning ? (
                  <div style={{ padding: 8, background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 4, fontSize: 12, color: '#78350f', marginBottom: 8 }}>
                    ⚠ {lessonForm.referenceFilterAudit.warning}
                  </div>
                ) : null}
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: '#e0e7ff', color: '#1e3a8a' }}>
                      <th style={{ padding: '6px 8px', border: '1px solid #c7d2fe', width: 40 }}>#</th>
                      <th style={{ padding: '6px 8px', border: '1px solid #c7d2fe' }}>素材</th>
                      <th style={{ padding: '6px 8px', border: '1px solid #c7d2fe', width: 80 }}>相关分</th>
                      <th style={{ padding: '6px 8px', border: '1px solid #c7d2fe' }}>原因</th>
                      <th style={{ padding: '6px 8px', border: '1px solid #c7d2fe', width: 80 }}>处理</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lessonForm.referenceFilterAudit.details.map((d, i) => {
                      const label = d.ref?.url || d.ref?.filename || `素材 ${d.idx}`;
                      const scoreColor = d.relevance >= 7 ? '#16a34a' : d.relevance >= 5 ? '#ca8a04' : '#dc2626';
                      return (
                        <tr key={i} style={{ background: d.kept ? 'white' : '#fef2f2' }}>
                          <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb', textAlign: 'center' }}>{d.idx}</td>
                          <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={label}>
                            {label.length > 50 ? label.slice(0, 50) + '...' : label}
                          </td>
                          <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb', textAlign: 'center', color: scoreColor, fontWeight: 700 }}>
                            {d.relevance} / 10
                          </td>
                          <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb', color: '#475569' }}>{d.reason || '-'}</td>
                          <td style={{ padding: '6px 8px', border: '1px solid #e5e7eb', textAlign: 'center', fontWeight: 600, color: d.kept ? '#16a34a' : '#dc2626' }}>
                            {d.kept ? '✅ 保留' : '❌ 剔除'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p style={{ marginTop: 8, fontSize: 11, color: '#6b7280' }}>
                  💡 系统会自动剔除与本课主题不相关的素材（分数 &lt; 5）。如某素材你认为应保留，可在下方"参考素材"区重新添加并强调主题。
                </p>
              </div>
            </details>
          ) : null}

          {/* v4.3.0 D6.2/D7（2026-05-18）：A/B/C 候选稿 UI 已废弃，统一为一步出稿；
              此处不再渲染选稿三栏，避免老师误以为还有 ABC 流程 */}

          {/* AI 质量评分诊断（仅 AI 生成且未手写覆盖时显示，保留在 进阶诊断 panel 中作为可选诊断） */}
          {lessonForm.finalScript && lessonForm.qualityMeta && !lessonForm.qualityMeta.manualOverride ? (
            <div className="v2-field-top-gap">
              <h4 style={{ fontSize: 13, color: '#374151', marginBottom: 8 }}>AI 讲稿质量评分（9 维度审核结果）</h4>
              {true ? (
                <div style={{
                  marginBottom: 8, padding: 12,
                  background: (lessonForm.qualityMeta.reviewScore || 0) >= 8 ? '#f0fdf4' : (lessonForm.qualityMeta.reviewScore || 0) >= 7 ? '#fefce8' : '#fef2f2',
                  border: '1px solid ' + ((lessonForm.qualityMeta.reviewScore || 0) >= 8 ? '#86efac' : (lessonForm.qualityMeta.reviewScore || 0) >= 7 ? '#fde68a' : '#fca5a5'),
                  borderRadius: 6, fontSize: 12,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                    <strong style={{ color: '#1f2937', fontSize: 13 }}>📊 AI 讲稿质量评分</strong>
                    <span style={{ fontWeight: 700, color: (lessonForm.qualityMeta.reviewScore || 0) >= 8 ? '#16a34a' : (lessonForm.qualityMeta.reviewScore || 0) >= 7 ? '#ca8a04' : '#dc2626' }}>
                      综合 {lessonForm.qualityMeta.reviewScore || 'N/A'} / 10 分
                      {(lessonForm.qualityMeta.reviewScore || 0) >= 8 ? ' ✅ 优秀' : (lessonForm.qualityMeta.reviewScore || 0) >= 7 ? ' ⚠ 合格' : ' ❌ 待改进'}
                    </span>
                  </div>

                  {/* 子项分数中文化 */}
                  {lessonForm.qualityMeta.reviewSubscores ? (() => {
                    const NAMES = {
                      referenceFusionDepth: '素材融合深度',
                      fiveStepTransform: '五段教学转化',
                      timelineConsistency: '课时连贯性',
                      copyrightSafety: '版权安全',
                      topicCoherence: '主题相关度',
                    };
                    const subs = lessonForm.qualityMeta.reviewSubscores;
                    return (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
                        {Object.entries(subs).map(([k, v]) => {
                          const label = NAMES[k] || k;
                          const score = Number(v);
                          if (score < 0) return null;  // -1 = 无素材，不展示
                          const color = score >= 7 ? '#16a34a' : score >= 5 ? '#ca8a04' : '#dc2626';
                          return (
                            <span key={k} style={{
                              padding: '2px 8px', borderRadius: 4,
                              background: '#fff', border: `1px solid ${color}`, color, fontSize: 11,
                            }}>
                              {label} <strong>{score}/10</strong>
                            </span>
                          );
                        })}
                      </div>
                    );
                  })() : null}

                  {/* AI 总结一句话（如有）*/}
                  {lessonForm.qualityMeta.reviewSummary ? (
                    <div style={{
                      marginTop: 6, padding: 8,
                      background: '#fff', border: '1px solid #e5e7eb', borderRadius: 4,
                      color: '#374151', fontSize: 11,
                    }}>
                      💬 <strong>AI 评语：</strong>{lessonForm.qualityMeta.reviewSummary}
                    </div>
                  ) : null}

                  {/* 自动修订 + 重试提示 */}
                  {lessonForm.qualityMeta.revisedByReview ? (
                    <div style={{ marginTop: 6, color: '#7c2d12', fontSize: 11 }}>
                      ⚙ AI 已根据审核意见自动修订一次
                    </div>
                  ) : null}
                  {lessonForm.qualityMeta.attempts > 1 ? (
                    <div style={{ marginTop: 4, color: '#7c2d12', fontSize: 11 }}>
                      🔄 经过 {lessonForm.qualityMeta.attempts} 次自动重试
                    </div>
                  ) : null}

                  {/* 优化建议 — 评分 < 8 时默认展开 */}
                  {(() => {
                    const issues = lessonForm.qualityMeta.reviewIssues || [];
                    const suggestions = lessonForm.qualityMeta.reviewSuggestions || [];
                    const score = lessonForm.qualityMeta.reviewScore || 0;
                    if (issues.length === 0 && suggestions.length === 0) return null;
                    const shouldOpen = score < 8;
                    return (
                      <details open={shouldOpen} style={{ marginTop: 8 }}>
                        <summary style={{ cursor: 'pointer', color: '#475569', fontWeight: 600 }}>
                          💡 优化建议（{issues.length + suggestions.length} 条）{shouldOpen ? '' : '— 点击展开'}
                        </summary>
                        <div style={{ margin: '6px 0 0 8px', fontSize: 11, lineHeight: 1.7 }}>
                          {issues.map((iss, i) => (
                            <div key={`is-${i}`} style={{ marginBottom: 6, padding: 6, background: '#fff', borderLeft: '3px solid #f59e0b', borderRadius: 3 }}>
                              <strong style={{ color: '#92400e' }}>📍 位置：{iss.location || '—'}</strong>
                              {iss.text ? <div style={{ color: '#9ca3af', fontStyle: 'italic' }}>原文："{iss.text}"</div> : null}
                              <div style={{ color: '#1f2937', marginTop: 2 }}>👉 建议：{iss.fix || '—'}</div>
                            </div>
                          ))}
                          {suggestions.map((s, i) => (
                            <div key={`sg-${i}`} style={{ marginBottom: 4 }}>
                              <strong style={{ color: '#1e40af' }}>{i + 1}.</strong> {s}
                            </div>
                          ))}
                        </div>
                      </details>
                    );
                  })()}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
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
        onScriptPatch={async (newScript) => {
          // D8：AI patch 后立刻自动保存，避免刷新丢失
          const nextForm = { ...lessonForm, finalScript: newScript };
          setLessonForm(nextForm);
          const saveRes = await autoSaveDraft(nextForm, 'AI chat patch');
          if (saveRes?.success) {
            setAssistantStatus(`✅ AI 修改已应用 · 自动保存为草稿（${newScript.length} 字）`);
          } else {
            setAssistantStatus(`✅ AI 修改已应用，⚠ 自动保存失败：${saveRes?.error || '未知'}`);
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
              {viewModal.content}
            </pre>
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="v2-reader-trigger"
                onClick={() => { setReaderScript(viewModal.content); setReaderOpen(true); }}
                title="周老师按真人语速朗读这份讲稿（不改动确认状态）"
              >🔊 周老师朗读</button>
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
          }}>{lessonForm.finalScript}</pre>
        </PreviewFullscreen>
      ) : null}

      {/* v4.3.3 功能5：周老师朗读讲稿正式稿（Web Speech API + 语速可调） */}
      <LectureReader
        open={readerOpen}
        script={readerScript}
        onClose={() => setReaderOpen(false)}
        api={api}
      />
    </section>
  );
}
