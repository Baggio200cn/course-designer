import preservation from '../../../shared/teaching-preservation';
import useTeacherUnderstanding from './useTeacherUnderstanding.jsx';
import { ScreenshotAttachment, ScreenshotObservation, useConversationScreenshot } from './ConversationScreenshot';
import SlideGifTool from './SlideGifTool';
import visualReview from '../../../shared/ppt-visual-review';
import imageReference from '../../../shared/image-reference';
import ReferenceSlide from './ReferenceSlide';
import CourseImageGallery from './CourseImageGallery';
import ReferenceReceipt from './ReferenceReceipt';
import referenceTheme from '../../../shared/reference-theme';
import blueprintEvidence from '../../../shared/blueprint-evidence';
import ReferenceThemeEditor from './ReferenceThemeEditor';
import React from 'react';
import { MaterialEntryContext, MaterialGalleryContext } from './flow/material-entry-context';
import { pendingBatch, clearPending } from './workbench/batch-guard';   // 2026-09-20 批量中断续跑提示
import AssistantStatusAvatar from './AssistantStatusAvatar';
import BatchLessonPanel from './BatchLessonPanel';   // 簇B-3：多节批量面板
import BatchReviewPanel from './BatchReviewPanel';   // 2026-08-08：② 批量复核（B 项接入兑现）
// 2026-08-07：与讲稿阶段统一三段式。老师原话「课件模块环节也是一样的（乱）」
import StageSection from './StageSection';
import { buildPptTextFramework, PPT_TEMPLATE_PRESETS } from './stage-helpers';
import { pptBatchStepPayload, pptStyleModeOf } from './workbench/batch-step';   // 2026-09-27 批量运行单：一节的请求体与一节一张单同源
// v4.3.3 新版 · PPT 网格最大化预览（老师反馈：视觉预览不能撑满）
import { PreviewFullscreen, PreviewFullscreenToggle } from './PreviewFullscreen';
import { applyPptViewLesson } from './workbench/active-lesson.mjs';   // 2026-10-02 当前节唯一判定：切节时选中页一起收回本节
import { readFileToText, IMG_EXT } from './file-ingest';   // 2026-09-29：参考文件读取走唯一实现（>20MB 走 /api/upload 货运通道）
import VisualSampleReviewPanel from './workbench/VisualSampleReviewPanel';
import VisualWorldPanel from './workbench/VisualWorldPanel';   // 2026-09-08 本课视觉世界（配图取材锚点库）
import { poolCandidates, usedPoolKeys, usedKey, changeRefPurpose, REF_PURPOSE_LABEL } from './workbench/ref-purpose';   // 2026-09-30 参考改用途 / 已选用按用途 / 未标用途候选

/* ─────────────────────────────────────────────
   PerPageRegenerate — 2026-05-16 v4.1.4 Phase 2
   自然语言提示词重生 + 参考图上传
───────────────────────────────────────────── */
function PerPageRegenerate({ api, lessonNumber, currentPage, updateCurrentPage, mainAccentColor, notebookId }) {
  const [instruction, setInstruction] = React.useState('');
  const screenshot = useConversationScreenshot(api);
  const [screenshotText, setScreenshotText] = React.useState('');
  const [referenceImage, setReferenceImage] = React.useState(null);  // { name, base64, desc }
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState('');

  // 推荐提示词模板（chip）—— 老师一键填入
  const PROMPT_HINTS = [
    { label: '换成左文右图', text: '把这页改成 two-column 排版：左侧 3 条要点，右侧放数据卡或配图。' },
    { label: '换成流程图', text: '把要点改成 4 步操作流程，layoutType 用 diagram-center。' },
    { label: '强化金句感', text: '把这页改成 quote 金句版：去掉 bullet，留一句最有力的话居中放大。' },
    { label: '加表格', text: '把要点改成 table 表格：维度 / 标准 / 占比 三列。' },
    { label: '配图更具体', text: '配图换成本课软件 / 行业的真实场景特写，避免抽象示意。' },
    { label: '更口语化', text: '把演讲备注改成更口语化的版本，老师上课能直接念。' },
    { label: '加互动提问', text: '加一句课堂提问句，引导学生思考。' },
    { label: '更暗的视觉', text: 'themeMode 改为 dark，整页改沉浸式深色调。' },
  ];

  const onUploadRefImage = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      window.alert('只支持图片文件');
      return;
    }
    // 2026-09-29：逐字节拼串（O(n²)）改为 FileReader 一次转码（同文件下方 fileToBase64，产物逐字节相同）
    const base64 = await fileToBase64(file);
    setReferenceImage({
      name: file.name,
      base64: `data:${file.type};base64,${base64}`,
      desc: `（参考图：${file.name}，老师希望以此图为视觉/构图风格参考）`,
    });
  };

  const dialogue = useTeacherUnderstanding(api, { notebookId, stage: 'ppt', lessonNumber, pageNumber: currentPage.pageNumber },
    [currentPage.title, currentPage.keyContent, referenceImage?.name, screenshot.image?.name], instruction, setInstruction);
  const onRegenerate = async (summary) => {
    if (!instruction.trim() && !referenceImage && !screenshot.image) {
      window.alert('请输入修改指令，或上传参考图');
      return;
    }
    if (typeof api?.regeneratePptPageV2 !== 'function') {
      window.alert('preload 未暴露 regeneratePptPageV2，请重启 Electron');
      return;
    }
    setBusy(true);
    setStatus('AI 重生中…');
    try {
      const observed = screenshot.image ? await screenshot.read(notebookId) : screenshotText;
      if (observed) setScreenshotText(observed);
      if (typeof summary !== 'string') {
        await dialogue.review(instruction.trim() || '请根据参考图修改本页', {
          title: currentPage.title, content: currentPage.keyContent, screenshotText: observed, reference: referenceImage?.desc
        }, onRegenerate);
        return;
      }
      const res = await api.regeneratePptPageV2({
        notebookId,
        page: currentPage,
        instruction: instruction.trim() + '\n已确认的理解：' + summary,
        referenceImageDesc: referenceImage?.desc || '',
        screenshotText: observed || undefined,
        mainAccentColor,
      });
      if (!res?.success) {
        setStatus(`❌ ${res?.error || '重生失败'}`);
        return;
      }
      const newPage = res.data?.page;
      if (!newPage || typeof newPage!=='object' || !Object.values(newPage).some(value=>typeof value==='string' && value.trim())) {
        setStatus('❌ AI 返回内容为空');
        return;
      }
      // 用新页字段覆盖当前页
      preservation.protect(currentPage,newPage,instruction);
      updateCurrentPage(newPage); if (screenshot.image) screenshot.clear();
      setStatus('✅ 已重生，预览已更新');
      setInstruction('');
      setReferenceImage(null);
      setTimeout(() => setStatus(''), 4000);
    } catch (err) {
      setStatus(`❌ ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginTop: 8, padding: 12, background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 8 }}>
      <div style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>
        💡 提示词样例（点击填入，可继续修改）
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {PROMPT_HINTS.map((h) => (
          <button
            key={h.label}
            type="button"
            className="v2-btn v2-btn-xs"
            onClick={() => setInstruction((cur) => cur ? `${cur}\n${h.text}` : h.text)}
            title={h.text}
          >
            {h.label}
          </button>
        ))}
      </div>

      {dialogue.panel}
      <textarea
        rows={4}
        value={instruction}
        {...(!busy && screenshot.dropProps)} onPaste={busy ? undefined : screenshot.paste}
        onChange={(e) => setInstruction(e.target.value)}
        placeholder="自然语言告诉 AI 怎么改这一页。可以包含：文字怎么改、配图怎么改、排版换成什么样、配色调整……"
        style={{ width: '100%', fontFamily: 'inherit', fontSize: 13 }}
      />

      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 8 }}>
        <label
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '6px 12px', background: '#fff', border: '1px solid #cbd5e1',
            borderRadius: 6, fontSize: 12, cursor: 'pointer',
          }}
        >
          📎 上传参考图（仅解读成文字）
          <input type="file" accept="image/*" onChange={onUploadRefImage} style={{ display: 'none' }} />
        </label>
        {referenceImage ? (
          <span style={{ fontSize: 12, color: '#475569' }}>
            已选：{referenceImage.name}
            <button
              type="button"
              className="v2-btn v2-btn-xs"
              onClick={() => setReferenceImage(null)}
              style={{ marginLeft: 6 }}
            >移除</button>
          </span>
        ) : (
          <span style={{ fontSize: 11, color: '#94a3b8' }}>（可选，AI 会按参考图调整 imagePrompt）</span>
        )}
      </div>
      <ScreenshotAttachment screenshot={screenshot} disabled={busy} />
      <ScreenshotObservation text={screenshotText} />
      {/* 2026-08-11 两个"上传参考图"入口混淆根治（老师连续两次误会现场）：
          此处旧通道只把图解读成文字改提示词，图本身不进生成模型 */}
      <div style={{ fontSize: 11, color: '#B45309', marginTop: 4, lineHeight: 1.6 }}>
        ⚠ 此处的参考图<b>不做画风模仿</b>——想让配图真的模仿某张图，请用上方「🖼 本页参考图」上传位（图会直接进生成模型），且只对当前页生效。
      </div>

      <button
        type="button"
        className="v2-btn v2-btn-primary"
        onClick={onRegenerate}
        disabled={busy || (!instruction.trim() && !referenceImage && !screenshot.image)}
        style={{ marginTop: 10, width: '100%' }}
      >
        {busy ? '🤖 AI 重生中…' : '🤖 用提示词重生此页'}
      </button>
      {status ? (
        <div style={{ marginTop: 6, fontSize: 12, color: status.includes('✅') ? '#16a34a' : (status.includes('❌') ? '#dc2626' : '#475569') }}>
          {status}
        </div>
      ) : null}
    </div>
  );
}

/* ─────────────────────────────────────────────
   SlidePreview — 单张 slide 视觉预览（只读）
   支持：封面 / 路线图 / 内容页有图 / 内容页无图
───────────────────────────────────────────── */
function SlidePreview(props) {
  return <ReferenceSlide {...props} />;
}

const REF_IMAGE_MAX_MB = 12;
const REF_IMAGE_MAX_EDGE = 1600;        // 风格参考：读色调 / 构图 / 质感，1600px 足够；模型侧也只看缩略
const REF_IMAGE_SHRINK_OVER = 500 * 1024;   // 小于 500KB 原样传（小图缩了反而糊）
/**
 * 2026-09-08 老师「4.9MB 为什么传那么久」：校园网 / 家庭宽带上行常只有 1–2 Mbps，base64 后 6.5MB 要几十秒。
 * 浏览器端先缩：长边 ≤1600px、JPEG 0.85 → 通常 200–400KB，几秒传完；PNG 带透明的仍存 PNG。
 * @returns {Promise<{ base64: string, format: string, bytes: number, shrunk: boolean }>}
 */
async function shrinkImageForRef(file) {
  const fmtOf = (f) => (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
  if (file.size <= REF_IMAGE_SHRINK_OVER || typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return { base64: await fileToBase64(file), format: fmtOf(file), bytes: file.size, shrunk: false };
  }
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, REF_IMAGE_MAX_EDGE / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)); const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    try { bmp.close(); } catch (_) { /* ignore */ }
    const keepPng = file.type === 'image/png' && file.size < 2 * 1024 * 1024;   // 小 PNG（可能带透明）保留 PNG
    const mime = keepPng ? 'image/png' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(mime, 0.85);
    const base64 = dataUrl.split(',')[1] || '';
    const bytes = Math.round(base64.length * 3 / 4);
    if (!base64 || bytes >= file.size) return { base64: await fileToBase64(file), format: fmtOf(file), bytes: file.size, shrunk: false };
    return { base64, format: keepPng ? 'png' : 'jpg', bytes, shrunk: true };
  } catch (_) {
    return { base64: await fileToBase64(file), format: fmtOf(file), bytes: file.size, shrunk: false };
  }
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || '').split(',')[1] || '');
    fr.onerror = () => reject(new Error('读取文件失败'));
    fr.readAsDataURL(file);
  });
}
export default function PptStage({
  referenceFinish, onReferenceReturn,
  visualReferenceTab = null,
  refsMode = 'all',              // 2026-09-08 老师选①：'all' 旧壳原样 / 'only' 只显示参考借鉴区（课程 → 课件参考）/ 'hide' 节级页签不显示
  pptState,
  setPptState,
  assistantStatus,
  setAssistantStatus,           // D5.2：取消时设置状态
  busy,
  setBusy,                       // D5.2：取消时重置 busy
  selectedNotebookId,           // P6（2026-05-18）：notebookId fallback，避免 pptState.notebookId null
  currentTemplate,
  currentPage,
  handleGeneratePptPlan,
  savePptStage,
  handleConfirmPpt,
  onGoLesson = null,              // 2026-10-02：工作台模式下「去第 N 节 →」走左栏切节（左栏与课件视图一起换）
  handleExportPpt,
  handleGenerateCurrentPageCandidates,
  handleRecomposePages,   // 2026-08-12：按最新版式重画合成 slide（烘焙缓存刷新）
  handleBatchGenerateImages,
  batchImageControl,       // F52a：{ paused, pause(), resume(), stop() } 批量配图控制
  onBatchGenerateLesson,           // 簇B-3：单节生成函数（V2App 提供），有则显示多节批量面板
  onBatchPreflight = null,         // 2026-09-08：批量开跑前一次性校验（V2App 提供）
  imageRunResume = null,           // 2026-09-27：服务器配图被停 / 出错时的续跑信息 { runId, remaining, reason }
  pptAssistantSession, updatePptAssistantSession,
  onBatchPreviewLesson,            // 2026-06-08：批量中单节完成→预览该节
  onBatchPreviewAll,               // 2026-06-08：批量全部完成→预览全部
  onGoNextStage,                   // 2026-08-08：批量确认后直接进入下一环节（课堂讲稿）
  batchProgress,
  dt,
  api,
  toLocalImgSrc,
  templates,
  // 以下 props 保留接口兼容，不再在 UI 中显示
  handleGeneratePptOutline,
  currentVersions,
  handleRollbackPptVersion,
  handleGenerateCoverImage,
  coverImageBusy,
  coverConfirmed,
  styleAnchor,
  handleConfirmCoverStyle,
  artifacts,
  shorten,
}) {
  const materialEntry = React.useContext(MaterialEntryContext);
  const focusedEntry = materialEntry === 'preview' || materialEntry === 'visual';
  const visualEntry = materialEntry === 'visual';
  const pages   = Array.isArray(pptState.pptPages) ? pptState.pptPages : [];
  // 2026-09-29：版式模式只读后端结论（老师显式选过的 / 按学校判定的），不再 `|| 'gnfz'` 把所有学校当广纺织
  const pptMode = pptStyleModeOf(pptState);
  // 参考门槛问服务器（与生成入口同一闸门，按库判定）；问不到返回 null，交给生成入口兜底
  const askRefGate = async () => {
    const nb = Number(pptState.notebookId) || Number(selectedNotebookId);
    if (!nb || typeof api?.pptReferenceGateV2 !== 'function') return null;
    try { const r = await api.pptReferenceGateV2({ notebookId: nb, textDraftOnly: true }); return r?.success ? r.data : null; } catch (_) { return null; }
  };
  // 2026-06-10 按节视图：多节合并时，可只看/只编"当前选中的那一节"。viewLessonNumber=null → 看全部。
  //   用"顺序+每节页数累加偏移"定位（buildPptStageBundle 按节顺序聚合 lessonList），不依赖 _lessonNumber 字段是否存活。
  const lessonList = Array.isArray(pptState.lessonList) ? pptState.lessonList : [];
  const viewLessonNumber = pptState.viewLessonNumber || (visualEntry && pptState.lessonContext?.lessonNumber) || null;
  // 2026-09-08 老师「第 2 节确认完，上面还显示第 1 节」：左栏选的节（viewLessonNumber，由工作台写入）与「选目标节」下拉
  //   （targetDesignId / targetLessonId）是两个状态；批量跑完目标节停在最后一节，左栏却停在第 1 节。现在左栏一变，目标节跟着变。
  React.useEffect(() => {
    const n = Number(viewLessonNumber) || 0;
    if (!n) return;
    const d = (pptState.confirmedDesigns || []).find((x) => Number(x.lessonNumber) === n);
    const l = (pptState.confirmedLessons || []).find((x) => Number(x.lessonNumber) === n);
    const patch = {};
    if (d && Number(d.designId) && Number(pptState.targetDesignId) !== Number(d.designId)) patch.targetDesignId = Number(d.designId);
    if (l && Number(l.lessonId) && Number(pptState.targetLessonId) !== Number(l.lessonId)) patch.targetLessonId = Number(l.lessonId);
    if (Object.keys(patch).length) setPptState((prev) => ({ ...prev, ...patch }));
    // 2026-09-26 台账 B4：挂载时 confirmedDesigns 还没到，原来只依赖 viewLessonNumber → 设计列表到了也不再同步
  }, [viewLessonNumber, pptState.confirmedDesigns, pptState.confirmedLessons]);   // eslint-disable-line react-hooks/exhaustive-deps
  const lessonRange = (ln) => {
    let s = 0;
    for (const l of lessonList) {
      const cnt = Number(l.pageCount) || 0;
      if (Number(l.lessonNumber) === Number(ln)) return [s, s + cnt];
      s += cnt;
    }
    return null;
  };
  // 2026-08-08 修「预览串节」（老师实测：选第6节，画面还是第1节）：
  //   偏移切片依赖 lessonList 与 pptPages 同源同刻——批量后未刷新时 lessonList 只有 1 节，
  //   切片条件不成立就把手头的旧页面原样展示还标着"第6节"。改为**优先按每页的
  //   _lessonNumber 权威标签过滤**（bundle 逐页打的），标签缺失才退回偏移切片；
  //   过滤出 0 页时由下方界面显式提示刷新，绝不静默展示错的节。
  const _tagged = pages.some((p) => Number(p._lessonNumber) > 0);
  const galleryLesson = (p,index) => {
    if (p._lessonNumber) return Number(p._lessonNumber);
    let offset=0;
    for(const l of lessonList){ offset+=Number(l.pageCount)||0; if(index>=0 && index<offset) return Number(l.lessonNumber); }
    return Number(viewLessonNumber || pptState.lessonContext?.lessonNumber) || null;
  };
  const _vr = (viewLessonNumber && !_tagged && lessonList.length > 1) ? lessonRange(viewLessonNumber) : null;
  const visiblePages = viewLessonNumber
    ? (_tagged
      ? pages.filter((p) => Number(p._lessonNumber) === Number(viewLessonNumber))
      : (_vr ? pages.slice(_vr[0], _vr[1]) : pages))
    : pages;
  // 选了某节却切不出页 = 前端数据没刷新到该节（批量刚跑完常见）
  const viewLessonMissing = !!viewLessonNumber && visiblePages.length === 0;
  // 2026-09-22「清空重做」的作用范围（台账 B12）：左栏选了节 → 只算 / 只清这一节，lessonContext 按这一节现配（与 setViewLesson 同规则），
  //   不沿用可能陈旧的 pptState.lessonContext；没选节（全课视图）→ 保持原行为。
  const _clearLn = Number(viewLessonNumber) || 0;
  const _clearOwn = _clearLn ? visiblePages : pages;
  const _clearCtx = (() => {
    if (!_clearLn) return pptState.lessonContext || null;
    const d = (pptState.confirmedDesigns || []).find((x) => Number(x.lessonNumber) === _clearLn);
    return d ? { lessonNumber: _clearLn, topic: d.topic || '', totalHours: Number(d.totalHours) || 0 } : { ...(pptState.lessonContext || {}), lessonNumber: _clearLn };
  })();
  // 2026-08-08：切换按节视图时同步矫正 lessonContext——保存/确认的"归属节"以它为准，
  //   陈旧的 lessonContext 会让精修保存落错节（反污染过滤依赖它指对节）。
  // 切换按节视图同步矫正 lessonContext + 选中页（防精修保存 / 确认 / 导出落错节）——唯一实现 workbench/active-lesson.mjs
  const setViewLesson = (ln) => setPptState((prev) => applyPptViewLesson(prev, ln));
  const template = referenceTheme.templateFromRefs(pptState.externalReferences);
  const accent = template?.accentColor || 'currentColor';

  // editMode: false = 网格总览，true = 单页精修
  const [editMode, setEditMode] = React.useState(false);

  // 2026-05-15 P2-5：监听 PPT 双阶段 pipeline 进度
  const [pipelineProgress, setPipelineProgress] = React.useState(null);
  // 2026-09-08 老师「课件参考历史记录为 0」：参考此前只在保存/确认课件时随包落库，只确认参考不生成课件 → 刷新即丢。
  //   现在参考清单一变（加 / 删 / 解读 / 确认）就单独落库；从库里回读不算变化，不会把空列表写回去。
  // 2026-09-08 「解读中」要显示已用秒数：有条目在解读时每秒重绘一次（没有就不跑）
  const [referencePreviewPage,setReferencePreviewPage] = React.useState(0);
  const [uploadImageUse,setUploadImageUse] = React.useState('creative');
  const [refsTick, setRefsTick] = React.useState(Date.now());
  const anyAnalyzing = (pptState.externalReferences || []).some((r) => r && r.status === 'analyzing');
  React.useEffect(() => { if (!anyAnalyzing) return undefined; const t = setInterval(() => setRefsTick(Date.now()), 1000); return () => clearInterval(t); }, [anyAnalyzing]);
  const refsDirtyRef = React.useRef(0);
  const refsSaveQueue = React.useRef(Promise.resolve());
  const [editorDraftReady,setEditorDraftReady] = React.useState(false);
  React.useEffect(() => {
    if (!onReferenceReturn || !selectedNotebookId) return;
    let active = true;
    setEditorDraftReady(false);
    api.savePptReferencesV2({notebookId:selectedNotebookId,readEditorDraft:true}).then(r => {
      if (!active) return;
      if (!r?.success) throw Error(r?.error || '读取草稿失败');
      const draft = r.data?.draft;
      if (draft) {
        const tabs = {};
        for (const key of ['style','content','imageStyle']) {
          const old = draft.tabs?.[key];
          if (old) tabs[key] = {_pasteRef:String(old._pasteRef || ''),_editingRid:old._editingRid || null,_referenceEditDraft:old._referenceEditDraft || null};
        }
        const tab = visualReferenceTab || draft.tab;
        setPptState(prev => ({...prev,_refTab:tab,_referenceTabDrafts:tabs,_editingRid:null,_pasteRef:'',_referenceEditDraft:null,...tabs[tab]}));
      }
      setEditorDraftReady(true);
    }).catch(err => { if (active) setPptState(prev => ({...prev,_referenceSaveStatus:err.message})); });
    return () => { active=false; };
  },[selectedNotebookId,!!onReferenceReturn]);
  const saveReferenceDraft = async () => {
    if (!editorDraftReady) throw Error('参考草稿尚未读取完，请稍后重试。');
    if (anyAnalyzing || pptState._refUploading || pptState._urlBusy || pptState._linkFetching) throw Error('参考资料正在解析，请稍后保存。');
    const lastSave = await refsSaveQueue.current;
    if (lastSave?.success === false) {
      const externalReferences = (pptState.externalReferences || []).map(({imageBase64,visualPages,...ref}) => ref);
      const retry = await api.savePptReferencesV2({notebookId:selectedNotebookId,externalReferences});
      if (!retry?.success) throw Error(retry?.error || '参考尚未保存');
      refsSaveQueue.current = Promise.resolve(retry);
    }
    const tab = pptState._refTab || 'style';
    const tabs = {...pptState._referenceTabDrafts,[tab]:{_pasteRef:pptState._pasteRef || '',_editingRid:pptState._editingRid || null,_referenceEditDraft:pptState._referenceEditDraft || null}};
    const res = await api.savePptReferencesV2({notebookId:selectedNotebookId,editorDraft:{tab,tabs}});
    if (!res?.success) throw Error(res?.error || '参考编辑保存失败');
  };
  React.useEffect(() => {
    if (!refsDirtyRef.current) return;
    refsDirtyRef.current = 0;
    const nb = Number(pptState.notebookId);
    if (!nb || typeof api?.savePptReferencesV2 !== 'function') return;
    const list = (pptState.externalReferences || []).map(({ imageBase64, visualPages, ...r }) => r);   // base64 不上传：库里本来就不存
    refsSaveQueue.current = refsSaveQueue.current.catch(() => {}).then(() => api.savePptReferencesV2({ notebookId: nb, externalReferences: list }))
      .then((r) => { setPptState(prev => Number(prev.notebookId) === nb ? ({ ...prev, _referenceSaveStatus: r?.success ? '参考及主题已保存到服务器' : '参考保存失败：' + (r?.error || '未知错误') }) : prev); return r; })
      .catch((e) => { setPptState(prev => Number(prev.notebookId) === nb ? ({ ...prev, _referenceSaveStatus: '参考保存失败：' + e.message }) : prev); return {success:false,error:e.message}; });
  }, [pptState.externalReferences]);   // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    if (typeof api?.onPptProgress !== 'function') return;
    const unsub = api.onPptProgress((evt) => {
      if (evt.phase === 'all-done') {
        // 1.5 秒后自动清理（不立即清，让老师看到"完成"）
        setPipelineProgress({ ...evt, _doneTime: Date.now() });
        setTimeout(() => setPipelineProgress(null), 1500);
      } else {
        setPipelineProgress(evt);
      }
    });
    return unsub;
  }, [api]);

  // 2026-08-08 老师拍板「素材优先级：备课空间池内 → 本地上传 → 网上抓取」：
  //   参考借鉴面板顶部列出池内对口素材（学样式→风格参考 / 举例子+讲内容→内容素材），
  //   一键选用进解读确认流，不用重复上传。只读素材池，不改它。
  const [poolMaterials, setPoolMaterials] = React.useState([]);
  React.useEffect(() => {
    let alive = true;
    (async () => {
      if (!selectedNotebookId || typeof api?.getCourseContextV2 !== 'function') return;
      try {
        const r = await api.getCourseContextV2({ notebookId: selectedNotebookId, includeCurrentRevisions: true });
        if (alive && r?.success) setPoolMaterials((r.data.materials || []).map(m => ({ ...m, materialRevision: r.data.currentMaterialRevisions?.[m.id] })));
      } catch (_) { /* 池子读不到不影响手动上传 */ }
    })();
    return () => { alive = false; };
  }, [selectedNotebookId, api]);

  // 2026-05-15 P2-3：动态练习预览/编辑
  const exercisePage = pages.find((p) => p.pageType === '动态练习');
  const [showExerciseModal, setShowExerciseModal] = React.useState(false);
  const [editingExercises, setEditingExercises] = React.useState([]);
  // 2026-05-16 v4.1.4：单独重生动态练习题（不重生整个 PPT）
  const [exerciseRetryBusy, setExerciseRetryBusy] = React.useState(false);
  const [exerciseRetryMsg, setExerciseRetryMsg] = React.useState('');
  const openExerciseModal = () => {
    if (!exercisePage) return;
    setEditingExercises(Array.isArray(exercisePage.exercises) ? JSON.parse(JSON.stringify(exercisePage.exercises)) : []);
    setShowExerciseModal(true);
  };
  // 2026-05-16 v4.1.4：课堂演示 —— 弹独立全屏窗口播放交互题
  const handleOpenExercisePresentation = async () => {
    if (!exercisePage) {
      window.alert('未找到动态练习页');
      return;
    }
    const exerciseHtml = exercisePage.exerciseHtml || '';
    if (!exerciseHtml || exerciseHtml.length < 100) {
      const ok = window.confirm(
        'exerciseHtml 为空或损坏，无法演示。\n\n是否点【🔄 重试 AI 出题】先生成？'
      );
      if (ok) {
        openExerciseModal();
        // 自动触发 retry
        setTimeout(() => handleRetryDynamicExercise(), 300);
      }
      return;
    }
    if (typeof api?.openExercisePresentationV2 !== 'function') {
      window.alert('preload 未暴露 openExercisePresentationV2，请重启 Electron');
      return;
    }
    const res = await api.openExercisePresentationV2({
      exerciseHtml,
      title: exercisePage.title || '课堂动态练习',
    });
    if (!res?.success) {
      window.alert(`打开演示窗口失败：${res?.error || '未知错误'}`);
    }
  };

  const handleRetryDynamicExercise = async () => {
    if (typeof api?.regenerateDynamicExerciseV2 !== 'function') {
      window.alert('preload 未暴露 regenerateDynamicExerciseV2，请重启 Electron');
      return;
    }
    setExerciseRetryBusy(true);
    setExerciseRetryMsg('AI 出题中（最多 3 次重试）…');
    try {
      const res = await api.regenerateDynamicExerciseV2({
        notebookId: selectedNotebookId || pptState.notebookId,
        pages: pages,
        courseName: pptState.lessonContext?.topic || '课程',
        totalHours: pptState.lessonContext?.totalHours || 1,
      });
      if (!res?.success) {
        setExerciseRetryMsg(`❌ ${res?.error || '重试失败'}`);
        return;
      }
      const { exercises, exerciseHtml, title, subtitle, keyContent } = res.data || {};
      if (!Array.isArray(exercises) || exercises.length === 0) {
        setExerciseRetryMsg('❌ AI 仍返回 0 题');
        return;
      }
      // 把新 exercises 写回当前 exercisePage
      const newPages = (pptState.pptPages || []).map((p) =>
        p.pageType === '动态练习'
          ? { ...p, exercises, exerciseHtml: exerciseHtml || p.exerciseHtml,
              title: title || p.title, subtitle: subtitle || p.subtitle,
              keyContent: keyContent || p.keyContent,
              _generationFailed: false, _failureReason: '' }
          : p
      );
      setPptState((prev) => ({ ...prev, pptPages: newPages }));
      // 同步弹窗里的编辑列表
      setEditingExercises(JSON.parse(JSON.stringify(exercises)));
      setExerciseRetryMsg(`✅ 重新生成 ${exercises.length} 道题，请点保存修改持久化`);
      // 自动保存到 DB
      if (typeof savePptStage === 'function') {
        savePptStage({ ...pptState, pptPages: newPages });
      }
    } catch (err) {
      setExerciseRetryMsg(`❌ ${err.message}`);
    } finally {
      setExerciseRetryBusy(false);
      setTimeout(() => setExerciseRetryMsg(''), 6000);
    }
  };
  const saveExerciseChanges = async () => {
    if (!exercisePage) return;
    if (editingExercises.length === 0) {
      window.alert('至少保留 1 道题。');
      return;
    }
    // 调主进程重建 HTML
    let newHtml = exercisePage.exerciseHtml;
    try {
      if (typeof api?.rebuildExerciseHtmlV2 === 'function') {
        const r = await api.rebuildExerciseHtmlV2({
          exercises: editingExercises,
          title: exercisePage.title,
          subtitle: exercisePage.subtitle,
          courseName: pptState.courseName || '',
        });
        if (r?.success) newHtml = r.data.html;
      }
    } catch (e) {
      console.warn('[PptStage] rebuildExerciseHtml 失败，沿用旧 HTML', e);
    }
    const newPages = (pptState.pptPages || []).map((p) =>
      p.pageType === '动态练习'
        ? { ...p, exercises: editingExercises, exerciseHtml: newHtml }
        : p
    );
    setPptState((prev) => ({ ...prev, pptPages: newPages }));
    setShowExerciseModal(false);
    if (typeof savePptStage === 'function') {
      savePptStage({ ...pptState, pptPages: newPages });
    }
  };
  const updateExerciseField = (idx, field, value) => {
    setEditingExercises((prev) => prev.map((ex, i) => i === idx ? { ...ex, [field]: value } : ex));
  };
  const deleteExercise = (idx) => {
    if (!window.confirm(`删除第 ${idx + 1} 题？`)) return;
    setEditingExercises((prev) => prev.filter((_, i) => i !== idx));
  };
  const moveExercise = (idx, dir) => {
    setEditingExercises((prev) => {
      const next = [...prev];
      const swap = idx + dir;
      if (swap < 0 || swap >= next.length) return prev;
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return next;
    });
  };
  const [saveStatus, setSaveStatus] = React.useState('');
  const [genBusy, setGenBusy] = React.useState(false);

  // 统计
  // 2026-08-12 老师工作流优化：按节视图下统计只数当前节——全课聚合数字（如"67页"）
  //   出现在按节操作语境里是双重混淆（老师误以为要对 67 页做操作）
  const statPages    = viewLessonNumber ? visiblePages : pages;
  const totalCount   = statPages.length;
  const imageCounts = statPages.reduce((counts, page) => {
    const status = visualReview.imageStatus(page);
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {});

  // 进入单页编辑
  const enterEdit = (pageId) => {
    setPptState(prev => ({ ...prev, selectedPageId: pageId }));
    setEditMode(true);
    setSaveStatus('');
  };

  // 2026-08-12 老师反馈「生成5节复核只显示4节」：批量结束沿 running 边缘刷新存在
  //   "最终落库还没写完就拉列表"的时序缝——批量结束后延迟 1.5s 再强制刷一次复核
  const [reviewRefresh, setReviewRefresh] = React.useState(0);
  const prevBatchRunningRef = React.useRef(false);
  React.useEffect(() => {
    const was = prevBatchRunningRef.current;
    prevBatchRunningRef.current = Boolean(batchProgress.running);
    if (was && !batchProgress.running) {
      const t = setTimeout(() => setReviewRefresh((n) => n + 1), 1500);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [batchProgress.running]);

  // 2026-08-14 老师反馈「重新生成没有进度和完成提醒」：②板块内就地进度（秒表），
  //   busy（单节规划/重做，60-120s 长调用）与 batchProgress（批量配图）都要有可见反馈
  const [opElapsed, setOpElapsed] = React.useState(0);
  React.useEffect(() => {
    const active = busy || batchProgress.running;
    if (!active) return undefined;
    setOpElapsed(0);
    const t = setInterval(() => setOpElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy, batchProgress.running]);

  // 更新当前编辑页的字段
  const updateCurrentPage = (patch) => {
    setPptState(prev => ({
      ...prev,
      pptPages: prev.pptPages.map(p => p.id === prev.selectedPageId ? { ...p, ...patch } : p)
    }));
  };

  // 2026-08-11 方案A（老师拍板）：页级参考图上传——落盘后只影响本页，优先于整门课参考
  const onUploadPageRefImage = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (!/^image\//.test(file.type)) { window.alert('本页参考图请上传图片文件（.png/.jpg/.webp）'); return; }
      if (typeof api.saveRefImage !== 'function') { window.alert('请完整重启应用后再上传（新功能需要重载）'); return; }
      if (file.size > REF_IMAGE_MAX_MB * 1024 * 1024) { window.alert(`这张图 ${(file.size / 1048576).toFixed(1)} MB，超过 ${REF_IMAGE_MAX_MB} MB——请压缩后再传`); return; }
      const shr = await shrinkImageForRef(file);
      const imageBase64 = shr.base64;
      const fmt = shr.format;
      const sv = await api.saveRefImage({ imageBase64, format: fmt, filename: file.name });
      if (!sv?.success) { window.alert('参考图保存失败：' + (sv?.error || '未知')); return; }
      updateCurrentPage({ referenceImagePath: sv.data.filePath, referenceImageName: file.name });
      // 2026-08-11 文图双注入（老师拍板）：参考图同时跑 AI 解读，把可量化特征（底色/线条/
      //   点缀色/构图）提炼成文字指令——图锚定质感、文字锚定配色构图，跟随度双保险。
      //   异步补写，解读失败不影响图参考本身。
      if (typeof api.analyzeReferenceV2 === 'function') {
        api.analyzeReferenceV2({ notebookId: selectedNotebookId || pptState.notebookId, purpose: 'imageStyle', imageBase64, imageFormat: fmt, courseName: '' })
          .then((ar) => {
            const directive = ar?.success ? String(ar.data?.structured?.directive || '') : '';
            if (directive) updateCurrentPage({ referenceImageDirective: directive });
          }).catch(() => {});
      }
    } finally { e.target.value = ''; }
  };

  // 保存当前页
  const handleSave = () => {
    setSaveStatus('保存中...');
    setPptState(prev => {
      const latestPages = Array.isArray(prev.pptPages) ? prev.pptPages : [];
      const coverPage   = latestPages.find(p => p.pageType === '封面');
      const finalState  = {
        ...prev,
        pptOutline: buildPptTextFramework({ courseName: coverPage?.title || '', template, pages: latestPages })
      };
      Promise.resolve().then(() => {
        savePptStage(finalState).then(ok => {
          setSaveStatus(ok ? '✅ 已保存' : '❌ 保存失败');
          setTimeout(() => setSaveStatus(''), 2500);
        }).catch(() => {
          setSaveStatus('❌ 保存失败');
          setTimeout(() => setSaveStatus(''), 2500);
        });
      });
      return finalState;
    });
  };

  // 单页生成配图（包裹一层以管理本地忙碌态）
  const handleGenSingle = async () => {
    setGenBusy(true);
    try {
      await handleGenerateCurrentPageCandidates();
    } finally {
      setGenBusy(false);
    }
  };

  // ── 顶部操作栏（网格/编辑两种模式通用）──
  // 2026-05-16 v4.1.4 Phase 2：去掉模板下拉，改为"AI 自主决定主题色"徽章
  // 2026-08-12 老师拍板（"顶栏板块没有存在意义"）：顶栏解散为两部分——
  //   renderStatusBar：只装跨流程的状态（编辑态返回 / 生成中取消 / 助手提示 / 完成横幅），
  //     没有动作发生时它就是空的；
  //   renderImageWorkbench：画质/批量配图/统计/选目标/重做 归位到「② 批量配图」编号板块，
  //     版面顺序 = 工作流顺序：①备料批量 → ②批量配图 → ③批量复核 → ④单节精修。
  const renderStatusBar = () => (
    // 2026-08-14 老师反馈「重新生成没有进度和完成提醒」：状态条必须粘性置顶——
    //   老师滚到②③④板块操作时，助手提示/完成提醒不能躲在视口外（#12 同型病根治）
    <div className="ppt-topbar" style={{ position: 'sticky', top: 0, zIndex: 50, background: '#fff', boxShadow: '0 2px 8px rgba(15,23,42,0.06)' }}>
      <div className="ppt-topbar-left">
        {editMode && (
          <button className="v2-btn v2-btn-xs ppt-back-btn" onClick={() => setEditMode(false)}>
            ← 返回总览
          </button>
        )}
      </div>
      <div className="ppt-topbar-right">
        {assistantStatus && <span className="ppt-stat ppt-stat-muted"><AssistantStatusAvatar stage="ppt" status={assistantStatus} /></span>}
      </div>
      {/* 全部节完成横幅（问8）——跨流程状态，留在常驻条 */}
      {(() => {
        const ds = Array.isArray(pptState.confirmedDesigns) ? pptState.confirmedDesigns : [];
        const done = Array.isArray(pptState.confirmedPptLessonNumbers) ? pptState.confirmedPptLessonNumbers.map(Number) : [];
        const allDone = ds.length > 0 && ds.every((d) => done.includes(Number(d.lessonNumber)));
        return allDone && !focusedEntry ? (
          <div style={{
            flexBasis: '100%', marginTop: 6, padding: '8px 14px', borderRadius: 8, fontSize: 13,
            background: '#ECFDF5', border: '1px solid #34D399', color: '#065F46', fontWeight: 600,
          }}>
            🎉 全部 {ds.length} 节课件已确认——成品已自动归档到课程库「03-教学课件」（可在③批量复核点「全部导出」输出到其他目录）。
            下一步：点右下角「下一阶段：课堂讲稿」。
          </div>
        ) : null;
      })()}
    </div>
  );

  const renderImageWorkbench = () => (
    <div className="ppt-topbar" style={{ position: 'static', boxShadow: 'none', padding: 0, background: 'transparent' }}>
      {/* 2026-08-14 就地进度（老师反馈"没有进度和完成提醒"）：长任务运行时板块内亮进度+秒表 */}
      {(busy || batchProgress.running) ? (
        <div style={{
          flexBasis: '100%', padding: '8px 12px', marginBottom: 6, borderRadius: 6, fontSize: 13,
          background: '#EFF6FF', border: '1px solid #93C5FD', color: '#1E40AF', fontWeight: 600,
          display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        }}>
          <span style={{ flex: 1 }}>
            {batchProgress.running
              ? `🖼 配图成功 ${batchProgress.current}/${batchProgress.total} · 本页观察 ${opElapsed} 秒 · ${batchProgress.statusText || '等待服务器进度，实际耗时取决于模型服务'}`
              : `⏳ AI 正在生成/重做课件文字… 已用 ${opElapsed} 秒（通常 60-120 秒；「取消生成」可中止）`}
          </span>
          {/* F52a（2026-08-27 老师）：批量配图暂停/停止——当前这张画完即生效，已生成的都已保存 */}
          {batchProgress.running && batchImageControl ? (
            <span style={{ display: 'flex', gap: 6 }}>
              {!batchImageControl.pause ? null : batchImageControl.paused
                ? <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={batchImageControl.resume}>▶ 继续</button>
                : <button className="v2-btn v2-btn-xs" onClick={batchImageControl.pause} title="当前这张画完后暂停，不浪费已开始的一张">⏸ 暂停</button>}
              <button className="v2-btn v2-btn-xs" style={{ color: '#DC2626', border: '1px solid #FCA5A5' }}
                onClick={batchImageControl.stop} title="停止批量；已生成的图保留，之后可用「补缺配图」续跑">⏹ 停止</button>
            </span>
          ) : null}
        </div>
      ) : null}
      {/* 左区 */}
      <div className="ppt-topbar-left">
        {/* 2026-10-02 老师拍板 2A：确认后不自动跳节，原地提示可输出本节 + 下一节由老师点 */}
        {pptState.pptConfirmedHint && Number(pptState.pptConfirmedHint.lessonNumber) === Number(viewLessonNumber) ? (
          <div data-testid="ppt-confirmed-hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 10px', background: '#DCFCE7', border: '1px solid #16A34A', borderRadius: 6, fontSize: 12, color: '#166534' }}>
            <span>✅ 第 {pptState.pptConfirmedHint.lessonNumber} 节已确认，可以「输出」本节</span>
            {pptState.pptConfirmedHint.next ? (
              <button className="v2-btn" style={{ padding: '2px 8px', fontSize: 12 }}
                onClick={() => { const n = Number(pptState.pptConfirmedHint.next.lessonNumber); setPptState((prev) => ({ ...prev, pptConfirmedHint: null })); if (onGoLesson) onGoLesson(n); else setViewLesson(n); }}>
                去第 {pptState.pptConfirmedHint.next.lessonNumber} 节 →
              </button>
            ) : null}
          </div>
        ) : null}
        {/* P6 增强（2026-05-18）：目标设计选择器
            老师反馈："如果在教学设计阶段做了多个，PPT 阶段是否能下拉选哪节生成"
            答：能。下面下拉显示所有已确认设计，老师挑哪节就生成哪节的 PPT */}
        {Array.isArray(pptState.confirmedDesigns) && pptState.confirmedDesigns.length > 0 ? (
          <div
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '4px 8px', background: '#DBEAFE', border: '1px solid #2563EB',
              borderRadius: 6, fontSize: 12,
            }}
            title={`目前有 ${pptState.confirmedDesigns.length} 个已确认教学设计，可下拉切换选哪节生成 PPT。回教学设计阶段创建并确认更多节课，这里就能切换。`}
          >
            <span style={{ color: '#1E40AF', fontWeight: 600 }}>🎯 选目标节</span>
            {(() => {
              // 2026-08-12 老师反馈「批量只生成5节，下拉却列10个设计」：下拉必须反映真实状态——
              //   有课件的节可选（配图/重做的对象），没课件的节灰显并指路①批量生成。
              //   已生成节从聚合页的 _lessonNumber 提取；提取不到（旧数据无标签）回退全列。
              const genLns = new Set((pages || []).map((p) => Number(p._lessonNumber)).filter(Boolean));
              const canSplit = genLns.size > 0;
              const gen = canSplit ? pptState.confirmedDesigns.filter((d) => genLns.has(Number(d.lessonNumber))) : pptState.confirmedDesigns;
              const notGen = canSplit ? pptState.confirmedDesigns.filter((d) => !genLns.has(Number(d.lessonNumber))) : [];
              const opt = (d) => (
                <option key={d.designId} value={d.designId}>
                  第 {d.lessonNumber} 节·{d.topic || '未命名'}（{d.totalHours} 学时）
                </option>
              );
              return (
                <>
                  <select
                    value={pptState.targetDesignId || ''}
                    onChange={(e) => {
                      const did = Number(e.target.value) || null;
                      setPptState((prev) => ({ ...prev, targetDesignId: did }));
                      // F53a（2026-08-27 老师「批量配图本节和选的目标节不符」）：
                      //   目标节下拉与"本节批量配图/页面视图"此前是两个各说各话的状态——
                      //   选了第1节，"本节"却还停在第4节。现在选目标节即联动切换视图节。
                      const d = (pptState.confirmedDesigns || []).find((x) => Number(x.designId) === did);
                      if (d && Number(d.lessonNumber)) setViewLesson(Number(d.lessonNumber));
                    }}
                    style={{ fontSize: 12, padding: '2px 4px', borderRadius: 4, border: '1px solid #2563EB', background: '#EFF6FF' }}
                  >
                    {canSplit ? (
                      <>
                        <optgroup label={`✅ 已生成课件（${gen.length} 节）`}>{gen.map(opt)}</optgroup>
                        {notGen.length ? (
                          <optgroup label={`⏳ 未生成课件（${notGen.length} 节 · 去①批量生成）`}>
                            {notGen.map((d) => (
                              <option key={d.designId} value={d.designId} disabled>
                                第 {d.lessonNumber} 节·{d.topic || '未命名'}（未生成）
                              </option>
                            ))}
                          </optgroup>
                        ) : null}
                      </>
                    ) : pptState.confirmedDesigns.map(opt)}
                  </select>
                  <span style={{ fontSize: 10, color: '#64748B' }}>
                    {canSplit
                      ? `（已生成 ${gen.length} 节${notGen.length ? ` · 还有 ${notGen.length} 节设计未做课件` : '，全部就绪'}）`
                      : `（共 ${pptState.confirmedDesigns.length} 个可选）`}
                  </span>
                </>
              );
            })()}
            {pptState.confirmedDesigns.length === 1 && typeof pptState.onJumpToDesign === 'function' ? (
              <button
                onClick={() => pptState.onJumpToDesign()}
                style={{
                  marginLeft: 4, padding: '2px 6px', fontSize: 10,
                  background: '#FEF3C7', color: '#92400E', border: '1px solid #F59E0B',
                  borderRadius: 3, cursor: 'pointer',
                }}
              >↩ 去教学设计创建更多节课</button>
            ) : null}
          </div>
        ) : Array.isArray(pptState.confirmedLessons) && pptState.confirmedLessons.length > 0 ? (
          <div
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '4px 8px', background: '#FEF3C7', border: '1px solid #F59E0B',
              borderRadius: 6, fontSize: 12,
            }}
            title="v4.1.x 兼容模式：基于已确认讲稿生成 PPT（推荐升级到 design-first：先在教学设计阶段确认节课）"
          >
            <span style={{ color: '#92400E', fontWeight: 600 }}>🪦 目标讲稿（兼容模式）</span>
            <select
              value={pptState.targetLessonId || ''}
              onChange={(e) => setPptState((prev) => ({ ...prev, targetLessonId: Number(e.target.value) || null }))}
              style={{ fontSize: 12, padding: '2px 4px', borderRadius: 4, border: '1px solid #F59E0B', background: '#FFFBEB' }}
            >
              {pptState.confirmedLessons.map((l) => (
                <option key={l.lessonId} value={l.lessonId}>
                  第 {l.lessonNumber} 节·{l.topic || '未命名'}（{l.totalHours} 学时）
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '4px 8px', background: '#FEE2E2', border: '1px solid #DC2626',
              borderRadius: 6, fontSize: 12, color: '#991B1B',
            }}
            title="还没有任何已确认的教学设计。可能是 UI 缓存，先点「🔄 重新加载」试试"
          >
            ⚠ 未拉到已确认设计
            {/* P6（2026-05-18）：手动 reload，处理 HMR 后 React state 没自动 reset 导致 useEffect 没重跑 */}
            <button
              onClick={async () => {
                if (typeof api.listConfirmedDesignsV2 !== 'function') return;
                // P6 修复（2026-05-18）：pptState.notebookId 可能为 null，fallback 用 selectedNotebookId props
                const nbId = pptState.notebookId || selectedNotebookId;
                if (!nbId) {
                  window.alert('内部错误：notebookId 未取到。请关闭 Electron 重启 npm run dev');
                  return;
                }
                const res = await api.listConfirmedDesignsV2(nbId);
                const designs = res?.success ? (res.data?.designs || []) : [];
                setPptState(prev => ({
                  ...prev,
                  notebookId: nbId,                              // 顺手 sync
                  confirmedDesigns: designs,
                  targetDesignId: prev.targetDesignId || designs[0]?.designId || null,
                }));
                if (designs.length === 0) {
                  window.alert(`后端确实没有已确认的教学设计（notebookId=${nbId}）。\n\n请回「教学设计」阶段：\n1. 选一节课 → 2. AI 生成 → 3. 老师审核 → 4. 点「确认完成」`);
                } else {
                  window.alert(`✅ 已拉到 ${designs.length} 个已确认设计：\n${designs.map(d => `• 第 ${d.lessonNumber} 节·${d.topic||'?'}（${d.totalHours} 学时）`).join('\n')}`);
                }
              }}
              style={{ marginLeft: 6, padding: '2px 6px', fontSize: 10, background: '#fff', color: '#991B1B', border: '1px solid #DC2626', borderRadius: 3, cursor: 'pointer' }}
              title="如果你已在教学设计阶段确认过节课，点这个重新拉取"
            >🔄 重新加载</button>
          </div>
        )}
        {/* D5.1+D5.2（2026-05-18）：生成前 Confirm Modal + 生成中可取消 */}
        {busy ? (
          <button
            className="v2-btn"
            style={{ background: '#FEE2E2', color: '#991B1B', border: '1px solid #DC2626' }}
            onClick={() => {
              if (!window.confirm('AI 已经在后台跑（token 可能已扣）。\n确认取消显示？前端会重置 UI 状态，但后端 token 已花。')) return;
              if (typeof setBusy === 'function') setBusy(false);
              setPptState(prev => ({ ...prev, _generating: false }));
              if (setAssistantStatus) setAssistantStatus('⏸ 已前端取消（后端 token 可能已扣）。可重新选择目标设计 + 再次生成。');
            }}
            title="前端 abort：UI 重置可重选；但后端 AI 调用已 fire，token 可能已消耗"
          >⏸ 取消生成</button>
        ) : null}
        {/* 2026-08-12 工作流重排（老师拍板）：重做级操作（AI规划/清空）收进折叠区，
            与流程级操作（批量配图/确认/导出）分离——老师曾把「AI 规划页面」误当精修流程步骤。
            正确心智模型：批量生成时规划已做过；这里的重规划=整节推倒重来。 */}
        {!busy && !focusedEntry ? (
        <details style={{ display: 'inline-block', position: 'relative' }}>
          <summary className="v2-btn" style={{ background: '#FFF7ED', color: '#9A3412', border: '1px solid #FDBA74', listStyle: 'none', cursor: 'pointer' }}>⚠ 重做本节 ▾</summary>
          <div style={{ position: 'absolute', zIndex: 40, marginTop: 4, padding: 10, background: '#fff', border: '1px solid #FDBA74', borderRadius: 8, boxShadow: '0 8px 20px rgba(0,0,0,.12)', display: 'flex', flexDirection: 'column', gap: 8, minWidth: 300 }}>
          <div style={{ fontSize: 11, color: '#9A3412', lineHeight: 1.6 }}>
            以下操作会覆盖/清空本节已有页面，仅在整节推倒重来时使用。
            日常精修流程：本节批量配图 → 逐页精修 → 确认 PPT。
          </div>
          <button
            className="v2-btn v2-btn-primary"
            onClick={async () => {
              // 「其他学校参考」三类门槛：2026-09-29 起问服务器（与 v2:generatePptPlan 同一闸门、按库判定），不再在这里自写一套
              const gv = await askRefGate();
              if (gv && gv.ok === false) { window.alert(gv.error); return; }
              // D5.1 防误触：弹 confirm
              const td = pptState.confirmedDesigns?.find(d => d.designId === pptState.targetDesignId);
              const tl = pptState.confirmedLessons?.find(l => l.lessonId === pptState.targetLessonId);
              const targetLabel = td
                ? `第 ${td.lessonNumber} 节·${td.topic || '?'}（${td.totalHours} 学时）`
                : tl ? `第 ${tl.lessonNumber} 节·${tl.topic || '?'}（${tl.totalHours} 学时）` : '⚠ 未选目标';
              // 只数已确认的——生成注入的就是这些（未确认的不生效，数进去会误导）
              const styleRefs = (pptState.externalReferences || []).filter(r => r.confirmed && (r.purpose||'content')==='style').length;
              const contentRefs = (pptState.externalReferences || []).filter(r => r.confirmed && (r.purpose||'content')==='content').length;
              // 2026-08-17 老师反馈「只生成第4节为什么说覆盖78页」：覆盖警告必须按**目标节**说话——
              //   78 页是全课聚合，生成第4节只写第4节，其他节库内数据一页不动
              const _targetLn0 = Number(td?.lessonNumber || tl?.lessonNumber) || 0;
              const _ownPages0 = (Array.isArray(pages) ? pages : []).filter((p) => Number(p._lessonNumber) === _targetLn0);
              const hasExisting = _ownPages0.length > 0;
              const confirmMsg = [
                '即将 AI 规划 PPT，请确认参数：',
                '',
                `🎯 目标设计：${targetLabel}`,
                `🎨 课件风格：${pptMode === 'reference'
                  ? `参考主题：${template?.sourceName || '待确认'}`
                  : '参考主题待确认'}`,
                `📚 外部参考：风格 ${styleRefs} 份 / 内容 ${contentRefs} 份`,
                `📷 配图质量：${pptState.imageQuality === 'high' ? '高（慢但精）' : pptState.imageQuality === 'low' ? '低（快但糙）' : '中（推荐）'}`,
                '',
                hasExisting
                  ? `⚠ 第 ${_targetLn0} 节当前已有 ${_ownPages0.length} 页，生成将覆盖**该节**（其他节不受影响）！`
                  : `✦ 第 ${_targetLn0} 节当前没有页面，将全新生成（其他节不受影响）`,
                '⏱ 预计 60-120 秒，约消耗 8000-15000 tokens',
                '',
                '确认开始生成？',
              ].filter(Boolean).join('\n');
              if (!window.confirm(confirmMsg)) return;
              handleGeneratePptPlan();
            }}
            disabled={busy || (!pptState.targetDesignId && !pptState.targetLessonId)}
            title={(!pptState.targetDesignId && !pptState.targetLessonId) ? '请先选目标设计' : '生成前会弹窗确认参数'}
          >
            ✨ AI 规划页面（重新生成本节文字骨架）
          </button>
        {/* D5.3：已有 pages 时显示「清空重做」按钮
            2026-09-22 录屏实测（台账 B12）：它挂在「重做本节」下，文案和确认框却写全课页数（"清空 77 页"），
              清哪一节取的是 pptState.lessonContext（可能与左栏选中的节不一致），清完还把所有节的页面从画面上抹掉。
              服务端本来就按节保存——这里把三处对齐：数的是本节、清的是左栏这一节、画面只去掉这一节。 */}
        {Array.isArray(_clearOwn) && _clearOwn.length > 0 ? (
          <button
            className="v2-btn"
            data-testid="ppt-clear-lesson"
            style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #F59E0B' }}
            onClick={async () => {
              if (!window.confirm(`确定清空${_clearLn ? `第 ${_clearLn} 节的` : '当前'} ${_clearOwn.length} 页 PPT？${_clearLn ? '其他节不受影响。' : ''}\n\n清空后可重新「✨ AI 规划页面」生成新版本。\n（不会影响已确认的教学设计）`)) return;
              try {
                if (typeof api.savePptStageV2 !== 'function') return;
                const res = await api.savePptStageV2({
                  notebookId: selectedNotebookId || pptState.notebookId,
                  pptOutline: { pages: [] },
                  // 2026-08-14 修「清空后节次身份丢失」：老师清空第10节重做后，outline 标题
                  //   丢节次段、lessonContext 变 undefined——变成不知道自己是第几节的孤儿，
                  //   是节次错位事故（讲稿配不上课件）的温床。清页面必须保身份。
                  lessonContext: _clearCtx,
                });
                if (res?.success) {
                  setPptState(prev => (_clearLn
                    ? { ...prev, pptPages: (prev.pptPages || []).filter((pg) => Number(pg._lessonNumber) !== _clearLn) }
                    : { ...prev, pptPages: [], pptOutline: { pages: [] } }));
                  if (setAssistantStatus) setAssistantStatus('🗑 已清空 PPT 页面，可重新点「✨ AI 规划页面」生成');
                } else {
                  window.alert(`清空失败：${res?.error || '未知'}`);
                }
              } catch (e) {
                window.alert(`清空异常：${e.message}`);
              }
            }}
            title="清空已生成的所有 PPT 页面（教学设计不受影响），方便重新规划"
          >🗑 清空{_clearLn ? `第 ${_clearLn} 节的` : ''} {_clearOwn.length} 页重做</button>
        ) : null}
          </div>
        </details>
        ) : null}
        {/* 2026-05-16 v4.1.4 Q2-②：配图质量切换 */}
        <div
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 4,
            padding: '2px 6px', background: '#F1F5F9', border: '1px solid #CBD5E1',
            borderRadius: 6, fontSize: 11, color: '#475569',
          }}
          title="配图质量：低=快但糙 / 中=平衡（推荐）/ 高=慢但精致"
        >
          <span>画质</span>
          <select
            value={pptState.imageQuality || 'medium'}
            onChange={(e) => setPptState(prev => ({ ...prev, imageQuality: e.target.value }))}
            style={{ fontSize: 11, padding: '1px 4px', borderRadius: 3, border: '1px solid #CBD5E1', background: '#fff' }}
          >
            <option value="low">低（快）</option>
            <option value="medium">中（推荐）</option>
            <option value="high">高（精致）</option>
          </select>
        </div>
        <button
          className="v2-btn ppt-btn-green"
          onClick={() => handleBatchGenerateImages(viewLessonNumber ? { lessonNumber: viewLessonNumber } : {})}
          disabled={batchProgress.running || busy || pages.length === 0 || (visualEntry && !viewLessonNumber)}
          title="先调用文字模型规划本节，确认方案和数量后才会生成图片"
        >
          {batchProgress.running
            ? `生成中 ${batchProgress.current}/${batchProgress.total}…`
            : viewLessonNumber ? `🖼 本节补缺配图（第${viewLessonNumber}节）` : `🖼 补齐缺少的配图`}
        </button>
        {/* 2026-08-20 老师反馈「9节课要一节一节点」：全部节一键补缺——只给缺图页生成，
            不管当前选中哪个目标节，也不重烧已配好的页。批量文本后的标准第二步。 */}
        {!visualEntry && (() => {
          return (
            <button
              className="v2-btn ppt-btn-green"
              onClick={() => handleBatchGenerateImages({ skipExisting: true })}
              disabled={batchProgress.running || busy}
              title="先按节调用文字模型准备缺图页，参考第1节已有图片。确认课次及数量后才提交生图。"
            >
              🖼🖼 全部节补缺配图（选择课次）
            </button>
          );
        })()}
        {/* 2026-09-20 录屏实测：批量配图由页面端逐页登记，关页面 / 电脑休眠会让剩下的页停掉——回来时如实提示并一键续跑 */}
        {!visualEntry && (() => {
          if (batchProgress.running) return null;
          // 2026-09-27：服务器配图被停 / 出错 → 按原页清单续跑（任何设备都看得到）
          if (imageRunResume && !batchProgress.running) {
            return (
              <div data-testid="image-run-resume" style={{ fontSize: 13, color: '#9A3412', background: '#FFF7ED', border: '1px solid #FDBA74', borderRadius: 6, padding: '8px 12px', margin: '6px 0', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <span role="alert">⚠ 配图已结束：{imageRunResume.reason}。剩余 {imageRunResume.remaining} 页未完成。请先处理原因；继续时只补原批次未完成页，成功页保留。</span>
                <button className="v2-btn v2-btn-primary v2-btn-xs" disabled={busy} onClick={() => handleBatchGenerateImages({ resumeRunId: imageRunResume.runId })}>{imageRunResume.failedOnly ? `只补失败的 ${imageRunResume.remaining} 页` : `继续配图（只补未完成 ${imageRunResume.remaining} 页）`}</button>
                {imageRunResume.failed?.length ? <details style={{ flexBasis: '100%' }}><summary>查看失败页与原因（最近 {imageRunResume.failed.length} 页）</summary>{imageRunResume.failed.map((f,i) => <div key={i}>第{f.lessonNumber || '?'}节 · P{f.pageNumber || '?'}：{f.error}</div>)}</details> : null}
              </div>
            );
          }
          const _pend = pendingBatch(selectedNotebookId, { kind: 'images' });
          const _left = (Array.isArray(pptState.pptPages) ? pptState.pptPages : []).filter((p) => visualReview.isBatchImageTarget(p) && !String(p.imagePath || p.imageUrl || '').trim()).length;
          if (!_pend) return null;
          if (!_left) { clearPending(selectedNotebookId, { kind: 'images' }); return null; }
          return (
            <div data-testid="ppt-images-interrupted" style={{ flexBasis: '100%', fontSize: 13, color: '#9A3412', background: '#FFF7ED', border: '1px solid #FDBA74', borderRadius: 6, padding: '8px 12px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>⚠ 上次批量配图中途停了（页面被关闭或电脑休眠）：还有 {_left} 页没图。已经出好的图都在，不会重做。</span>
              <button className="v2-btn v2-btn-primary v2-btn-xs" disabled={busy} onClick={() => handleBatchGenerateImages({ skipExisting: true })}>▶ 继续配图（补 {_left} 页）</button>
              <button className="v2-btn v2-btn-xs" onClick={() => { clearPending(selectedNotebookId, { kind: 'images' }); setPptState((prev) => ({ ...prev })); }}>不用了</button>
            </div>
          );
        })()}
        {/* 2026-09-08 老师「锚点库改好了，想批量重新生成配图」：跨全部节重出——左栏选了节时上面那颗只管当前节，
            这颗走同一条路（预检弹窗 → 「AI 重排」按新锚点重写提示词 → 保存并生成），已有图会被替换。 */}
        {!visualEntry && (() => {
          const _all = Array.isArray(pptState.pptPages) ? pptState.pptPages : [];
          const _need = _all.filter((p) => p.needImage && Number(p._lessonNumber)>1).length;
          return (
            <button
              className="v2-btn"
              data-testid="ppt-regen-all-images"
              onClick={() => { if (window.confirm(`将重新规划第2节起的 ${_need} 页配图，包含已有成品。第1节保留。若只需补缺，请取消并选「全部节补缺配图」。继续预检？`)) handleBatchGenerateImages({replaceExisting:true}); }}
              disabled={batchProgress.running || busy || _need === 0}
              title="明确需要重做已有配图时使用；只补缺请选择补缺配图"
            >
              🔁 重配其他课次（{_need} 页，保留第1节）
            </button>
          );
        })()}
      </div>
      {/* 右区 */}
      <div className="ppt-topbar-right">
        {/* 2026-05-16 v4.1.4 真 P2：展示这套 PPT 对应的节课，老师一眼看到"为哪节课生成" */}
        {pptState.lessonContext ? (
          <span className="ppt-stat" style={{ background: '#DCFCE7', color: '#166534', padding: '2px 8px', borderRadius: 4, border: '1px solid #16A34A' }}>
            ✓ 第 {pptState.lessonContext.lessonNumber} 节·{pptState.lessonContext.totalHours}学时
          </span>
        ) : null}
        {totalCount > 0 && (
          <span className="ppt-stat">
            {/* 2026-08-12：数字必须带语境——按节视图数当前节，总览态标明"全部节合计" */}
            {viewLessonNumber ? `第${viewLessonNumber}节 ` : `全部已生成节合计 `}
            {totalCount} 页
            {['已配图', '结构图或表格', '有结构方案，待渲染', '无需配图', '待审配图方案', '待生成'].map(status =>
              (status === '已配图' || imageCounts[status]) ? <span key={status} style={{ marginLeft: 8 }}>{imageCounts[status] || 0} {status}</span> : null
            )}
          </span>
        )}
        {/* 助手状态/完成横幅已上移到 renderStatusBar（常驻条），此处不再重复 */}
      </div>
    </div>
  );

  // 2026-05-15 P2-3：练习编辑 modal
  const renderExerciseModal = () => {
    if (!showExerciseModal) return null;
    return (
      <div className="v2-modal-mask" onClick={() => setShowExerciseModal(false)}>
        <div className="v2-modal v2-modal--lg" onClick={(e) => e.stopPropagation()}>
          <div className="v2-panel-head">
            <h3>📝 课堂动态练习题（{editingExercises.length} 题）</h3>
            <div style={{ display: 'flex', gap: 8 }}>
              {/* 2026-05-16 v4.1.4：课堂演示 —— 全屏播放交互题 */}
              <button
                className="v2-btn"
                onClick={handleOpenExercisePresentation}
                disabled={editingExercises.length === 0}
                title="弹出全屏交互窗口（学生看大屏，老师 / 学生点选答题，即时反馈）"
                style={{ background: '#16A34A', color: '#fff', border: '1px solid #15803D', fontWeight: 700 }}
              >🎯 课堂演示</button>
              {/* 导出 HTML 给老师拷到课堂电脑 */}
              <button
                className="v2-btn v2-btn-secondary"
                onClick={async () => {
                  if (typeof api?.exportExerciseHtmlV2 !== 'function') {
                    window.alert('preload 未暴露 exportExerciseHtmlV2，请重启 Electron');
                    return;
                  }
                  const res = await api.exportExerciseHtmlV2({
                    exerciseHtml: exercisePage?.exerciseHtml || '',
                    title: exercisePage?.title || '课堂动态练习',
                  });
                  if (res?.success) {
                    window.alert(`✅ 已导出到：\n${res.data.filePath}\n\n可在任意浏览器双击打开`);
                  } else if (res?.error && res.error !== '已取消') {
                    window.alert(`导出失败：${res.error}`);
                  }
                }}
                disabled={editingExercises.length === 0}
                title="导出为独立 HTML 文件，可拷到课堂电脑/U盘，不依赖驭课 Agent 也能打开"
              >📥 导出 HTML</button>
              {/* 重试按钮 —— 单独重生练习题，不重生整个 PPT */}
              <button
                className="v2-btn v2-btn-secondary"
                onClick={handleRetryDynamicExercise}
                disabled={exerciseRetryBusy}
                title="只重新调 AI 出题，不影响其它 PPT 页面（自动 3 次重试）"
                style={{ background: '#FEF3C7', borderColor: '#F59E0B', color: '#92400E' }}
              >{exerciseRetryBusy ? '🔄 AI 出题中…' : '🔄 重试 AI 出题'}</button>
              <button className="v2-btn v2-btn-primary" onClick={saveExerciseChanges}>💾 保存修改</button>
              <button className="v2-btn v2-btn-xs" onClick={() => setShowExerciseModal(false)}>关闭</button>
            </div>
          </div>
          {exerciseRetryMsg ? (
            <div style={{
              marginTop: 8, padding: 8, fontSize: 13,
              background: exerciseRetryMsg.includes('✅') ? '#dcfce7' : (exerciseRetryMsg.includes('❌') ? '#fee2e2' : '#dbeafe'),
              border: '1px solid ' + (exerciseRetryMsg.includes('✅') ? '#86efac' : (exerciseRetryMsg.includes('❌') ? '#fca5a5' : '#93c5fd')),
              borderRadius: 4,
              color: exerciseRetryMsg.includes('✅') ? '#166534' : (exerciseRetryMsg.includes('❌') ? '#991B1B' : '#1e40af'),
            }}>
              {exerciseRetryMsg}
            </div>
          ) : null}
          <div style={{ marginTop: 8, padding: 8, background: '#fef3c7', border: '1px solid #fcd34d', borderRadius: 4, fontSize: 12, color: '#78350f' }}>
            💡 可以删题 / 改题 / 调整顺序。保存后导出 PPT 时会以新内容渲染练习页。当前 0 题 → 请先点【🔄 重试 AI 出题】。
          </div>
          <div style={{ marginTop: 12, maxHeight: '60vh', overflowY: 'auto' }}>
            {editingExercises.length === 0 ? (
              <p style={{ textAlign: 'center', color: '#9ca3af', padding: 20 }}>无题目</p>
            ) : editingExercises.map((ex, idx) => (
              <div key={idx} style={{
                marginBottom: 12, padding: 12, background: '#f9fafb',
                border: '1px solid #e5e7eb', borderRadius: 6,
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <strong style={{ color: '#1f2937' }}>第 {idx + 1} 题</strong>
                  <span style={{ fontSize: 11, padding: '2px 8px', background: '#dbeafe', color: '#1e40af', borderRadius: 3 }}>
                    {ex.type === 'single_choice' ? '单选' :
                     ex.type === 'true_false' ? '判断' :
                     ex.type === 'fill_blank' ? '填空' :
                     ex.type === 'short_answer' ? '简答' : ex.type}
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                    <button className="v2-btn v2-btn-xs" onClick={() => moveExercise(idx, -1)} disabled={idx === 0} title="上移">↑</button>
                    <button className="v2-btn v2-btn-xs" onClick={() => moveExercise(idx, 1)} disabled={idx === editingExercises.length - 1} title="下移">↓</button>
                    <button className="v2-btn v2-btn-xs" onClick={() => deleteExercise(idx)} style={{ color: '#dc2626' }} title="删除此题">🗑</button>
                  </div>
                </div>
                <div style={{ marginBottom: 8 }}>
                  <label style={{ fontSize: 12, color: '#6b7280' }}>题目</label>
                  <textarea
                    value={ex.question || ''}
                    onChange={(e) => updateExerciseField(idx, 'question', e.target.value)}
                    rows={2}
                    style={{ width: '100%', fontSize: 13, padding: 6 }}
                  />
                </div>
                {ex.type === 'single_choice' ? (
                  <>
                    <label style={{ fontSize: 12, color: '#6b7280' }}>选项（每行一个，正确答案打 ✓）</label>
                    {(ex.options || []).map((opt, oi) => (
                      <div key={oi} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                        <input
                          type="radio"
                          checked={Number(ex.correctIndex) === oi}
                          onChange={() => updateExerciseField(idx, 'correctIndex', oi)}
                        />
                        <input
                          value={opt}
                          onChange={(e) => {
                            const newOpts = [...(ex.options || [])];
                            newOpts[oi] = e.target.value;
                            updateExerciseField(idx, 'options', newOpts);
                          }}
                          style={{ flex: 1, fontSize: 13, padding: 4 }}
                        />
                      </div>
                    ))}
                  </>
                ) : ex.type === 'true_false' ? (
                  <div>
                    <label style={{ fontSize: 12, color: '#6b7280' }}>正确答案</label>
                    <div style={{ display: 'flex', gap: 12, marginTop: 4 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <input type="radio" checked={ex.answer === true} onChange={() => updateExerciseField(idx, 'answer', true)} /> ✅ 正确
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <input type="radio" checked={ex.answer === false} onChange={() => updateExerciseField(idx, 'answer', false)} /> ❌ 错误
                      </label>
                    </div>
                  </div>
                ) : ex.type === 'fill_blank' ? (
                  <div>
                    <label style={{ fontSize: 12, color: '#6b7280' }}>填空答案（每行一个）</label>
                    <textarea
                      value={(ex.blanks || []).join('\n')}
                      onChange={(e) => updateExerciseField(idx, 'blanks', e.target.value.split('\n').filter(Boolean))}
                      rows={2}
                      style={{ width: '100%', fontSize: 13, padding: 6 }}
                    />
                  </div>
                ) : ex.type === 'short_answer' ? (
                  <div>
                    <label style={{ fontSize: 12, color: '#6b7280' }}>参考答案</label>
                    <textarea
                      value={ex.referenceAnswer || ''}
                      onChange={(e) => updateExerciseField(idx, 'referenceAnswer', e.target.value)}
                      rows={2}
                      style={{ width: '100%', fontSize: 13, padding: 6 }}
                    />
                  </div>
                ) : null}
                <div style={{ marginTop: 8 }}>
                  <label style={{ fontSize: 12, color: '#6b7280' }}>解析</label>
                  <textarea
                    value={ex.explanation || ''}
                    onChange={(e) => updateExerciseField(idx, 'explanation', e.target.value)}
                    rows={2}
                    style={{ width: '100%', fontSize: 13, padding: 6 }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // ── 进度条（批量生成时显示）──
  const renderProgressBar = () => {
    if (!batchProgress.running) return null;
    const pct = batchProgress.total > 0
      ? Math.round((batchProgress.current / batchProgress.total) * 100)
      : 0;
    return (
      <div className="ppt-progress-wrap">
        <div className="ppt-progress-track">
          <div className="ppt-progress-fill" style={{ width: `${pct}%` }} />
        </div>
        <span className="ppt-progress-label">{batchProgress.current}/{batchProgress.total} 页完成</span>
      </div>
    );
  };

  // ── 网格总览（v4.3.0 重设计：3 种视图老师可切换）──
  // P6 重设计（2026-05-18）：老师反馈"小卡片模拟 PPT 视觉，不可接受"
  //   ❌ 旧：16:9 小缩略图模拟真实 PPT 视觉（信息密度太高，看不清）
  //   ✅ 新 3 种视图：
  //     ① 📋 信息卡片：标题大字 + 要点列表 + 标签（默认推荐）
  //     ② 📊 列表表格：紧凑表格一行一页，扫完 N 页快
  //     ③ 🖼 视觉预览：原 16:9 缩略图（看真实 PPT 视觉效果）
  const [gridViewMode, setGridViewMode] = React.useState(() => focusedEntry ? 'preview' : 'cards');   // 'cards' | 'list' | 'preview'
  // v4.3.3 新版：PPT 网格最大化预览（老师反馈撑满窗口）
  const [pptPreviewFs, setPptPreviewFs] = React.useState(false);
  const localGalleryOpener = React.useRef(null);
  const galleryControls = React.useContext(MaterialGalleryContext);
  const galleryOpener = galleryControls?.opener || localGalleryOpener;
  const pptPreviewRef = React.useRef(null);
  const pptAssistantRef = React.useRef(null);
  const [scrollToLesson, setScrollToLesson] = React.useState(null);
  React.useEffect(() => {
    if (!focusedEntry) return;
    setEditMode(false);
    setGridViewMode('preview');
    setPptPreviewFs(false);
  }, [materialEntry, viewLessonNumber, selectedNotebookId]);
  const [samplePageId, setSamplePageId] = React.useState('');
  const samplePage = visiblePages.find(page => String(page.id) === samplePageId) || visiblePages[0];

  React.useEffect(() => {
    if (scrollToLesson && Number(viewLessonNumber) === scrollToLesson && visiblePages.length && pptPreviewRef.current) {
      pptPreviewRef.current.scrollIntoView({ block: 'start' });
      setScrollToLesson(null);
    }
  }, [scrollToLesson, viewLessonNumber, visiblePages.length]);
  const renderGrid = () => {
    if (pages.length === 0) {
      return (
        <div className="ppt-empty">
          <div className="ppt-empty-icon">📋</div>
          <p>还没有页面规划，点击「✨ AI 规划页面」开始生成。</p>
        </div>
      );
    }
    // 视图切换器
    const viewSwitch = (
      <>
      {/* 2026-08-08 防串节：选中的节切不出页面时显式说明并给刷新按钮，
          绝不把手头别的节的页面顶着"第N节"的标签展示（老师实测踩到的坑） */}
      {viewLessonMissing ? (
        <div style={{
          margin: '8px 20px 0', padding: '8px 12px', borderRadius: 6, fontSize: 13,
          background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E',
          display: 'flex', alignItems: 'center', gap: 10,
        }}>
          ⚠ 第{viewLessonNumber}节的页面还没加载进来（批量刚生成完常见）——
          <button className="v2-btn v2-btn-xs" onClick={() => (typeof onBatchPreviewAll === 'function' ? onBatchPreviewAll() : null)}>
            ↻ 刷新加载
          </button>
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 4, padding: '10px 20px 0', alignItems: 'center', borderBottom: '1px solid #E5E7EB' }}>
        <span style={{ fontSize: 12, color: '#64748B', marginRight: 8 }}>视图：</span>
        {[
          { key: 'cards',   label: '📋 信息卡片（推荐）', desc: '每页：标题 + 要点 + 标签，最清晰' },
          { key: 'list',    label: '📊 列表表格',         desc: '一行一页，扫 21 页只需 3 秒' },
          { key: 'preview', label: '🖼 视觉预览',         desc: '16:9 缩略图模拟真实 PPT 视觉' },
        ].map(v => (
          <button
            key={v.key}
            onClick={() => setGridViewMode(v.key)}
            title={v.desc}
            style={{
              padding: '4px 12px', fontSize: 12,
              background: gridViewMode === v.key ? accent : 'transparent',
              color: gridViewMode === v.key ? '#fff' : '#475569',
              border: `1px solid ${gridViewMode === v.key ? accent : '#CBD5E1'}`,
              borderBottom: 'none', borderRadius: '6px 6px 0 0',
              cursor: 'pointer', fontWeight: gridViewMode === v.key ? 700 : 400,
            }}
          >{v.label}</button>
        ))}
        {/* 2026-06-10 按节视图：多节合并时，选"只看哪一节" */}
        {lessonList.length > 1 ? (
          <span data-wb="lesson-picker" style={{ marginLeft: 16, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>📖 当前：</span>
            <select
              value={viewLessonNumber || 'all'}
              onChange={(e) => setViewLesson(e.target.value === 'all' ? null : Number(e.target.value))}
              style={{ fontSize: 12, padding: '3px 6px', borderRadius: 4, border: `1px solid ${accent}`, color: accent, fontWeight: 600, background: '#fff' }}
            >
              <option value="all">全部 {lessonList.length} 节</option>
              {lessonList.map((l) => (
                <option key={l.lessonNumber} value={l.lessonNumber}>第{l.lessonNumber}节{l.topic ? `·${String(l.topic).slice(0, 10)}` : ''}（{l.pageCount}页）</option>
              ))}
            </select>
          </span>
        ) : null}
        <span style={{ marginLeft: 'auto', fontSize: 11, color: '#94A3B8' }}>
          {viewLessonNumber ? `第${viewLessonNumber}节 ` : ''}共 {visiblePages.length} 页 · {gridViewMode === 'preview' ? '点击缩略图放大配图' : '点击任一页进入精修'}
        </span>
        {/* v4.3.3 新版 · 最大化预览（视觉预览 / 信息卡片视图下都可触发） */}
        <span style={{ marginLeft: 8 }}>
          <PreviewFullscreenToggle isFullscreen={pptPreviewFs} onToggle={setPptPreviewFs} />
        </span>
      </div>
      </>
    );

    // ───── 视图 ① 信息卡片（默认）─────
    if (gridViewMode === 'cards') {
      return (
        <>
          {viewSwitch}
          <div style={{ flex: 1, minHeight: 'min(70vh, 560px)', overflowY: 'auto', padding: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12, alignContent: 'start' }}>
            {visiblePages.map(page => {
              const imageStatus = visualReview.imageStatus(page);
              const keyPoints = Array.isArray(page.keyContent)
                ? page.keyContent.filter(Boolean).slice(0, 5)
                : String(page.keyContent || '').split('\n').filter(Boolean).slice(0, 5);
              return (
                <button
                  key={page.id}
                  onClick={() => enterEdit(page.id)}
                  style={{
                    display: 'flex', flexDirection: 'column', gap: 8,
                    background: '#fff', border: '1.5px solid #E5E7EB',
                    borderRadius: 10, padding: 14, cursor: 'pointer',
                    textAlign: 'left', minHeight: 200,
                    borderLeft: `4px solid ${page.accentColor || accent}`,
                    transition: 'all 0.15s',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.borderColor = accent; e.currentTarget.style.boxShadow = `0 4px 12px ${accent}33`; }}
                  onMouseLeave={(e) => { e.currentTarget.style.borderColor = '#E5E7EB'; e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.borderLeft = `4px solid ${page.accentColor || accent}`; }}
                >
                  {/* 顶部：页码 + 类型标签 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                    <span style={{ background: accent, color: '#fff', padding: '2px 8px', borderRadius: 4, fontWeight: 700 }}>P{page.pageNumber}</span>
                    <span style={{ color: '#64748B' }}>{page.pageType || '内容页'}</span>
                    {page.layoutType ? <span style={{ background: '#F1F5F9', color: '#475569', padding: '2px 6px', borderRadius: 3, fontSize: 10 }}>{page.layoutType}</span> : null}
                    <span style={{ marginLeft: 'auto' }}>
                      <span>{imageStatus}</span>
                    </span>
                  </div>
                  {/* 标题 */}
                  <div style={{ fontSize: 15, fontWeight: 700, color: '#0F172A', lineHeight: 1.3 }}>{page.title || '（未命名）'}</div>
                  {page.subtitle ? <div style={{ fontSize: 12, color: '#64748B', marginTop: -4 }}>{page.subtitle}</div> : null}
                  {/* 要点列表 */}
                  {keyPoints.length > 0 ? (
                    <ul style={{ margin: 0, padding: '4px 0 0 18px', fontSize: 12, color: '#374151', lineHeight: 1.5 }}>
                      {keyPoints.map((pt, i) => (
                        <li key={i} style={{ marginBottom: 2 }}>{String(pt).replace(/^[-\d.]+\s*/, '').slice(0, 60)}{String(pt).length > 60 ? '…' : ''}</li>
                      ))}
                    </ul>
                  ) : <p style={{ margin: 0, fontSize: 11, color: '#94A3B8', fontStyle: 'italic' }}>（无要点内容）</p>}
                </button>
              );
            })}
          </div>
        </>
      );
    }

    // ───── 视图 ② 列表表格 ─────
    if (gridViewMode === 'list') {
      return (
        <>
          {viewSwitch}
          <div style={{ flex: 1, minHeight: 'min(70vh, 560px)', overflowY: 'auto', padding: 20 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: '#F8FAFC', color: '#475569', fontSize: 11, fontWeight: 700 }}>
                  <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '2px solid #CBD5E1' }}>P#</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '2px solid #CBD5E1' }}>类型</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '2px solid #CBD5E1' }}>标题</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '2px solid #CBD5E1' }}>要点数</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '2px solid #CBD5E1' }}>排版</th>
                  <th style={{ padding: '8px 10px', textAlign: 'left', borderBottom: '2px solid #CBD5E1' }}>配图</th>
                </tr>
              </thead>
              <tbody>
                {visiblePages.map(page => {
                  const imageStatus = visualReview.imageStatus(page);
                  const ptCount = Array.isArray(page.keyContent) ? page.keyContent.filter(Boolean).length : (page.keyContent || '').split('\n').filter(Boolean).length;
                  return (
                    <tr
                      key={page.id}
                      onClick={() => enterEdit(page.id)}
                      style={{ cursor: 'pointer', borderBottom: '1px solid #F1F5F9' }}
                      onMouseEnter={(e) => e.currentTarget.style.background = '#F9FAFB'}
                      onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                    >
                      <td style={{ padding: '8px 10px', fontWeight: 700, color: accent }}>P{page.pageNumber}</td>
                      <td style={{ padding: '8px 10px', color: '#64748B', fontSize: 12 }}>{page.pageType || '-'}</td>
                      <td style={{ padding: '8px 10px', color: '#0F172A' }}>
                        <strong>{page.title || '（未命名）'}</strong>
                        {page.subtitle ? <span style={{ color: '#64748B', fontSize: 11, marginLeft: 6 }}>{page.subtitle}</span> : null}
                      </td>
                      <td style={{ padding: '8px 10px', color: '#475569', fontSize: 12 }}>{ptCount} 条</td>
                      <td style={{ padding: '8px 10px' }}>{page.layoutType ? <span style={{ background: '#F1F5F9', color: '#475569', padding: '2px 6px', borderRadius: 3, fontSize: 10 }}>{page.layoutType}</span> : <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                      <td style={{ padding: '8px 10px', fontSize: 12 }}>
                        {imageStatus}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      );
    }

    // ───── 视图 ③ 视觉预览（原 16:9 缩略图）─────
    // 2026-08-08 串节真凶：三个视图里唯独这里渲染全量 pages——表头按 visiblePages
    //   报"第6节共11页"，网格却从第1节排到第2节。必须与其他两个视图同源。
    return (
      <>
        {viewSwitch}
        <div className="ppt-grid">
          {visiblePages.map(page => {
            const imageStatus = visualReview.imageStatus(page);
            return (
              <button
                key={page.id}
                className="ppt-thumb-card"
                aria-label={`放大 P${page.pageNumber} ${page.title || ''}`}
                onClick={() => galleryOpener.current?.open({...page,id:page._sourcePageId || page.id,_lessonNumber:galleryLesson(page,pages.indexOf(page))})}
                style={{ '--accent': accent }}
              >
                <div className="ppt-thumb-preview" style={{ position: 'relative', overflow: 'hidden' }}>
                  <SlidePreview compact page={page} template={template} toLocalImgSrc={toLocalImgSrc} mainAccentColor={pptState.mainAccentColor} />
                </div>
                <div className="ppt-thumb-label">
                  <span className="ppt-thumb-title">P{page.pageNumber} · {page.title || '未命名'}</span>
                  <span className="ppt-thumb-meta">
                    {page.pageType || '内容页'}
                    <span className="ppt-badge">{imageStatus}</span>
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </>
    );
  };

  // ── 单页精修 ──
  const renderEditor = () => {
    if (!currentPage) {
      setEditMode(false);
      return null;
    }
    // 翻页锁进当前节：若处于按节视图，上一页/下一页只在本节内移动
    const navPages = (viewLessonNumber ? visiblePages : pages);
    const pageIdx = navPages.findIndex(p => p.id === currentPage.id);
    const prevPage = pageIdx > 0 ? navPages[pageIdx - 1] : null;
    const nextPage = pageIdx >= 0 && pageIdx < navPages.length - 1 ? navPages[pageIdx + 1] : null;

    return (
      <div className="ppt-editor">
        {/* 面包屑 */}
        <div className="ppt-breadcrumb">
          <span>PPT 总览</span>
          <span className="ppt-breadcrumb-sep">›</span>
          <strong>P{currentPage.pageNumber} · {currentPage.title || '未命名'}</strong>
          <span className="ppt-breadcrumb-type">{currentPage.pageType}</span>
        </div>

        <div className="ppt-editor-body">
          {/* 左侧：大预览 + 翻页 */}
          <div className="ppt-editor-preview">
            <SlidePreview page={currentPage} template={template} toLocalImgSrc={toLocalImgSrc} />
            <ReferenceReceipt page={currentPage} theme={template?.courseTheme} />
            <div className="ppt-editor-nav">
              <button
                className="v2-btn v2-btn-xs"
                disabled={!prevPage}
                onClick={() => enterEdit(prevPage.id)}
              >← 上一页</button>
              <span className="ppt-editor-nav-label">{viewLessonNumber ? `第${viewLessonNumber}节 ` : ''}P{pageIdx >= 0 ? pageIdx + 1 : currentPage.pageNumber} / {navPages.length}</span>
              <button
                className="v2-btn v2-btn-xs"
                disabled={!nextPage}
                onClick={() => enterEdit(nextPage.id)}
              >下一页 →</button>
            </div>
            {/* 2026-05-16 v4.1.4：配图已合到上方 SlidePreview，这里只放"打开原图"按钮，不再显示重复图 */}
            {(currentPage.imagePath || currentPage.imageUrl) && (
              <div style={{ marginTop: 10, display: 'flex', gap: 6, alignItems: 'center' }}>
                <button
                  className="v2-btn v2-btn-xs"
                  onClick={() => api.openResource(currentPage.imagePath || currentPage.imageUrl)}
                  title="在系统图片查看器打开原始 AI 生成图"
                >🖼 查看原图</button>
                <span style={{ fontSize: 11, color: '#64748B' }}>（配图已合到上方预览）</span>
              </div>
            )}
          </div>

          {/* 右侧：编辑表单 */}
          <div className="ppt-editor-form">
            {/* C4 修复（2026-05-17）：右栏顶部加操作说明，让老师知道完整流程 */}
            <div style={{
              background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 6,
              padding: '10px 12px', marginBottom: 12, fontSize: 12, color: '#9A3412', lineHeight: 1.7,
            }}>
              <strong>📌 本页编辑流程：</strong><br/>
              ① 改下面任一字段（标题 / 要点 / 备注 / 配色 / 提示词） →
              ② 左侧预览实时刷新（文字类）或点「🖼 生成此页配图」（图片类） →
              ③ 满意后点「💾 保存」写入草稿 →
              ④ 全部 PPT 页都满意后回总览点「✅ 确认 PPT（解锁讲稿）」<br/>
              <span style={{ color: '#7C2D12' }}>※ 不点保存的修改在切到其他页时会丢失。</span>
            </div>
            <div className="v2-grid-two">
              <div>
                <label className="v2-label">页面标题</label>
                <input value={currentPage.title || ''} onChange={e => updateCurrentPage({ title: e.target.value })} />
              </div>
              <div>
                <label className="v2-label">副标题</label>
                <input value={currentPage.subtitle || ''} onChange={e => updateCurrentPage({ subtitle: e.target.value })} />
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              <label className="v2-label">要点内容（每行一条，最多 5 条）</label>
              <textarea
                rows={10}
                className="v2-code"
                value={currentPage.keyContent || ''}
                onChange={e => updateCurrentPage({ keyContent: e.target.value })}
                placeholder="每行一个要点，修改后左侧预览实时更新。"
                style={{ minHeight: 220, lineHeight: 1.7, fontSize: 14 }}
              />
            </div>

            <div style={{ marginTop: 12 }}>
              <label className="v2-label">演讲备注</label>
              <textarea
                rows={6}
                value={currentPage.speakerNotes || ''}
                onChange={e => updateCurrentPage({ speakerNotes: e.target.value })}
                placeholder="导出 PPTX 时写入演讲者备注。"
                style={{ minHeight: 130, lineHeight: 1.7, fontSize: 14 }}
              />
            </div>

            <div style={{ marginTop: 12 }}>
              <label className="v2-label">图片提示词（留空则自动生成）</label>
              <textarea
                rows={8}
                className="v2-code"
                value={currentPage.imagePrompt || ''}
                onChange={e => updateCurrentPage({ imagePrompt: e.target.value })}
                placeholder="改提示词 → 点下方「🖼 生成此页配图」→ 左侧预览出图 → 满意点「💾 保存」"
                style={{ minHeight: 180, lineHeight: 1.7, fontSize: 14 }}
              />
            </div>

            <label className="v2-checkbox-row" style={{ marginTop: 10 }}>
              <input
                type="checkbox"
                checked={Boolean(currentPage.needImage)}
                onChange={e => updateCurrentPage({ needImage: e.target.checked })}
              />
              <span>此页需要配图</span>
            </label>

            {/* 2026-08-11 方案A：本页参考图（页级 > 整门课全局） */}
            <div style={{ marginTop: 10, padding: '8px 10px', background: '#F8FAFC', border: '1px dashed #CBD5E1', borderRadius: 6 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                🖼 本页参考图（只影响本页 · 优先于整门课配图参考）
              </div>
              {currentPage.referenceImagePath ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                  <span style={{ color: '#047857', fontWeight: 600 }}>✓ {currentPage.referenceImageName || '已设置参考图'}</span>
                  <button
                    type="button" className="v2-btn v2-btn-xs"
                    onClick={() => updateCurrentPage({ referenceImagePath: '', referenceImageName: '' })}
                  >✕ 移除（回退整门课参考）</button>
                </div>
              ) : (
                <label className="v2-btn v2-btn-xs v2-btn-secondary" style={{ cursor: 'pointer' }}>
                  📎 上传本页参考图
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={onUploadPageRefImage} />
                </label>
              )}
              <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 6, lineHeight: 1.6 }}>
                ⚠ 在提示词文字里写「参考我上传的图片」无效——AI 看不到那张图，必须在这里上传。
                上传后点「生成此页配图」生效；常规页建议不设，保持整门课风格统一。
              </div>
              {/* 2026-08-14 内容泄漏硬开关（老师实测：参考图里的装置/文字被搬进画面，
                  文字隔离指令压不住时的确定性兜底）*/}
              <label className="v2-checkbox-row" style={{ marginTop: 8, fontSize: 12 }}>
                <input
                  type="checkbox"
                  checked={Boolean(currentPage.disableRefImage)}
                  onChange={(e) => updateCurrentPage({ disableRefImage: e.target.checked })}
                />
                <span style={{ color: '#B45309' }}>
                  本页不用参考图（配图里混进了参考图的物体/文字时勾选——只保留风格文字，重新生成即净）
                </span>
              </label>
            </div>

            <div className="v2-section-divider" style={{ marginTop: 18 }}><span>课程视觉主题</span></div>
            <p>本页沿用「课件参考」里老师确认的颜色、字体与排版。需要调整时请修改课程主题后重新确认。</p>
            <p>背景：{template?.courseTheme?.background || '待确认'} · 文字：{template?.courseTheme?.textColor || '待确认'} · 强调色：{template?.courseTheme?.accentColor || '待确认'}</p>

            {/* 2026-05-16 v4.1.4 Phase 2：自然语言提示词重生 */}
            <div className="v2-section-divider" style={{ marginTop: 18 }}>
              <span>✏️ 用提示词重生此页（自然语言指令）</span>
            </div>
            <PerPageRegenerate key={[pptState.notebookId, viewLessonNumber, currentPage.pageNumber].join(":")}
              api={api}
              lessonNumber={currentPage._lessonNumber || viewLessonNumber || undefined}
              currentPage={currentPage}
              updateCurrentPage={updateCurrentPage}
              mainAccentColor={template?.courseTheme?.accentColor || ''}
              notebookId={pptState.notebookId}
            />

            <SlideGifTool api={api} notebookId={pptState.notebookId || selectedNotebookId} lessonNumber={currentPage._lessonNumber || viewLessonNumber || pptState.lessonContext?.lessonNumber} page={currentPage} updateCurrentPage={updateCurrentPage} toLocalImgSrc={toLocalImgSrc} />

            {/* 操作按钮组 */}
            <div className="ppt-editor-actions">
              <button
                className="v2-btn v2-btn-primary ppt-editor-gen-btn"
                onClick={handleGenSingle}
                disabled={genBusy || busy || !currentPage.needImage}
              >
                {genBusy ? '生成中…' : '🖼 生成此页配图'}
              </button>
              {/* 2026-08-12 重新合成入口（老师反馈"新版式没生效"）：合成 slide 是烘焙缓存，
                  版式画法更新后要用最新画法重画——不重新生成配图，只重画面板+文字+图 */}
              {typeof handleRecomposePages === 'function' && (currentPage.imagePath || currentPage.imageUrl) ? (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="v2-btn v2-btn-secondary" onClick={() => handleRecomposePages('current')} disabled={busy} style={{ flex: 1 }}>
                    🔄 本页重新合成（应用最新版式）
                  </button>
                  <button className="v2-btn v2-btn-secondary" onClick={() => handleRecomposePages('all')} disabled={busy} style={{ flex: 1 }}
                    title="用最新版式画法重画本节所有已配图页（不重新生成配图，不产生 AI 费用）">
                    🔄 全部页重新合成
                  </button>
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="v2-btn v2-btn-secondary" onClick={handleSave} style={{ flex: 1 }}>
                  💾 保存
                </button>
                <button className="v2-btn v2-btn-secondary" onClick={() => setEditMode(false)} style={{ flex: 1 }}>
                  返回总览
                </button>
              </div>
              {/* 2026-08-12 老师拍板：确认/导出从顶栏迁到精修尾部——精修完一节顺手收尾，
                  确认后自动跳下一未确认节，节节推进到全部完成横幅 */}
              <div style={{ display: 'flex', gap: 8, marginTop: 4, paddingTop: 8, borderTop: '1px dashed #CBD5E1' }}>
                <button className="v2-btn v2-btn-secondary" onClick={handleConfirmPpt} disabled={busy} style={{ flex: 1 }}
                  title="确认本节课件：成品归档到课程库，并自动切到下一个未确认节">
                  ✅ 确认本节 PPT
                </button>
                <button className="v2-btn v2-btn-primary" onClick={handleExportPpt} disabled={busy} style={{ flex: 1 }}
                  title="导出当前节为 PPTX 文件">
                  📥 导出本节 PPT
                </button>
              </div>
              {saveStatus && (
                <div style={{ fontSize: 12, textAlign: 'center', color: saveStatus.includes('✅') ? '#16a34a' : '#dc2626' }}>
                  {saveStatus}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  // 2026-05-15 P2-5：双阶段 pipeline 进度条
  const renderPipelineProgress = () => {
    if (!pipelineProgress) return null;
    const phaseLabels = {
      'outline-start': { text: `📋 正在规划 ${pipelineProgress.totalHours} 学时课程的 PPT 大纲…`, pct: 5 },
      'outline-done': { text: `📋 大纲完成：${pipelineProgress.totalPages} 页`, pct: 15 },
      'detail-start': { text: `📝 开始生成每页详情（并发 ${pipelineProgress.concurrency} 路）…`, pct: 20 },
      'detail-page-done': { text: `📝 详情进度：${pipelineProgress.current}/${pipelineProgress.total} 页${pipelineProgress.pageTitle ? `（${pipelineProgress.pageTitle}）` : ''}`, pct: 20 + Math.round((pipelineProgress.current / pipelineProgress.total) * 60) },
      'detail-all-done': { text: `✅ 所有 ${pipelineProgress.totalPages} 页详情完成${pipelineProgress.failedCount > 0 ? `（${pipelineProgress.failedCount} 页走兜底）` : ''}`, pct: 80 },
      'exercise-start': { text: '📝 正在生成课堂动态练习题…', pct: 85 },
      'exercise-done': { text: `✅ 动态练习页已生成（${pipelineProgress.exerciseCount} 题）`, pct: 95 },
      'exercise-failed': { text: `⚠ 动态练习页生成失败（不阻断主流程）`, pct: 95 },
      'all-done': { text: `🎉 全部完成：${pipelineProgress.totalPages} 页${pipelineProgress.exerciseInserted ? '（含动态练习）' : ''}`, pct: 100 },
    };
    const cur = phaseLabels[pipelineProgress.phase] || { text: pipelineProgress.phase, pct: 50 };
    const isDone = pipelineProgress.phase === 'all-done';
    return (
      <div style={{
        margin: '8px 0', padding: '10px 14px',
        background: isDone ? '#dcfce7' : '#eff6ff',
        border: `1px solid ${isDone ? '#86efac' : '#93c5fd'}`,
        borderRadius: 6,
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: isDone ? '#166534' : '#1e40af' }}>
          <strong>{cur.text}</strong>
          <span>{cur.pct}%</span>
        </div>
        <div style={{ marginTop: 6, height: 6, background: '#e0e7ff', borderRadius: 3 }}>
          <div style={{
            height: '100%', width: `${cur.pct}%`,
            background: isDone ? '#16a34a' : 'linear-gradient(90deg, #3b82f6, #6366f1)',
            borderRadius: 3,
            transition: 'width 0.3s ease',
          }} />
        </div>
      </div>
    );
  };

  // ── 渲染 ──
  // 2026-06 立项为「三步向导」；2026-08-08 收敛为：上传/选用 → 解读自动进编辑框 →
  //   确认为正式参考（终点）。生成入口在备料区与多节批量，本面板不再带生成按钮。
  //   核心新增（吕老师反馈）：上传参考后，助手先解读出可编辑 digest，老师确认后才注入生成。
  //   - style      → 文本解读版式/详略/配色
  //   - content    → 文本抽取可引用数据/案例
  //   - imageStyle → 视觉解读配图画面风格（图片上传），确认后整门课配图统一借鉴
  const renderExternalReferences = () => {
    if (editMode) return null;   // 编辑单页时不显示
    const refs = pptState.externalReferences || [];
    const courseNameForRef = pptState.lessonContext?.topic || pptState.courseName || '';

    // 按条件更新 ref：支持按下标（旧入口）或按 _rid（批量添加时下标会串号，必须用稳定 id）
    const updateRefWhere = (pred, patch) => {
      refsDirtyRef.current += 1;   // 解读结果 / 编辑 / 退回待确认 都经这里
      setPptState((prev) => ({
        ...prev,
        externalReferences: (prev.externalReferences || []).map((r, i) => (pred(r, i) ? { ...r, ...patch } : r)),
      }));
    };
    const updateRefAt = (globalIdx, patch) => updateRefWhere((r, i) => i === globalIdx, patch);
    /**
     * 2026-08-08 老师反馈：三个 tab 统一工作流——加进来就**自动解读**，
     * 解读文本直接出现在可编辑框里（可追加老师自己的要求），改完点「确认采纳」。
     * 不再需要手动点「让助手解读」（保留「重新解读」做重试）。
     */
    const addAndAutoAnalyze = (entry) => {
      refsDirtyRef.current += 1;
      // 稳定 id：批量抓链接会连续加多条，闭包里的"当前长度"全是同一个值，
      // 按下标写回会互相覆盖——解读结果一律按 _rid 定位。
      const rid = 'r' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      // _scanText：链接扫描用**未截断全文**（content 为控制 prompt 预算会截到 8000 字，
      //   资源库排后面的链接会被截掉——老师实测 54 条只剩 46 条）。只用于扫描，不入状态。
      const scanText = entry._scanText || entry.content;
      const e = { ...entry, _rid: rid, status: 'analyzing', _t0: Date.now() };
      delete e._scanText;
      setPptState((prev) => ({
        ...prev,
        externalReferences: [...(prev.externalReferences || []), e],
        _pasteRef: prev._editingRid ? prev._pasteRef : '',
      }));
      analyzeEntry(rid, e);
      // 2026-08-08 老师拍板「链接识别清单」：内容素材里检测到网址 → 列清单让老师勾选，
      //   勾中的才抓正文（不全抓：付费墙/微信墙/PDF 注定有失败；prompt 预算也有限）。
      if (entry.purpose === 'content' && entry.kind !== 'url') {
        const links = extractLinksWithLabels(scanText);
        if (links.length) {
          setPptState((prev) => ({
            ...prev,
            _linkScan: { source: entry.filename || '粘贴文本', links: links.map((l) => ({ ...l, checked: false, status: 'idle', error: '' })) },
          }));
        }
      }
    };
    const onPasteAdd = (purposeArg) => {
      const text = (pptState._pasteRef || '').trim();
      if (!text) { window.alert('请先粘贴参考内容'); return; }
      addAndAutoAnalyze({ kind: 'text', content: text, purpose: purposeArg || 'content' });
    };
    /**
     * 从文本里提取链接并给每条配可读标签（2026-08-08 老师拍板的「链接识别清单」）。
     * 标签优先取同一行里的《书名号标题》——老师用 Kimi 整理的资源库正是这种
     * markdown 表格形态（每行：《标题》｜来源｜链接｜说明）。
     */
    const extractLinksWithLabels = (text) => {
      const seen = new Set();
      const out = [];
      String(text || '').split(/\r?\n/).forEach((line) => {
        const urlRe = /https?:\/\/[^\s|)\]}"'<>，。；、]+/g;
        let m;
        while ((m = urlRe.exec(line)) !== null) {
          const url = m[0].replace(/[.,;)]+$/, '');
          if (seen.has(url) || url.length < 12) continue;
          seen.add(url);
          const t = line.match(/《([^》]{2,60})》/);
          const label = t ? t[1] : line.slice(0, 48).replace(/[|#*\-\s]+/g, ' ').trim();
          out.push({ url, label: label || url });
        }
      });
      return out.slice(0, 60);   // 防呆：极端大文件也不至于渲染上千行
    };
    const setLinkStatus = (url, patch) => {
      setPptState((prev) => (!prev._linkScan ? prev : {
        ...prev,
        _linkScan: { ...prev._linkScan, links: prev._linkScan.links.map((l) => (l.url === url ? { ...l, ...patch } : l)) },
      }));
    };
    /** 抓取勾选的链接：逐条串行（同时打十个请求容易被目标站拒），每条抓到即进解读流 */
    const fetchSelectedLinks = async (onlyUrl) => {
      const scan = pptState._linkScan;
      if (!scan) return;
      const picked = onlyUrl ? scan.links.filter(l => l.url === onlyUrl && l.status === 'fail') : scan.links.filter((l) => l.checked && l.status !== 'ok');
      if (!picked.length) { window.alert('先勾选要抓取的链接（建议只勾本节课要用的几条）'); return; }
      if (typeof api.extractWebTextV2 !== 'function') { window.alert('请重启 Electron 让网址解析功能生效'); return; }
      setPptState((prev) => ({ ...prev, _linkFetching: true }));
      try {
        for (const link of picked) {
          setLinkStatus(link.url, { status: 'fetching', error: '' });
          try {
            const r = await api.extractWebTextV2({ url: link.url, fullText: true });
            if (r?.success) {
              setLinkStatus(link.url, { status: 'ok' });
              addAndAutoAnalyze({
                kind: 'url', filename: link.label || r.data.title || link.url,
                sourceUrl: link.url, content: r.data.text, purpose: 'content',
              });
            } else {
              setLinkStatus(link.url, { status: 'fail', error: r?.error || '未知' });
            }
          } catch (e) {
            setLinkStatus(link.url, { status: 'fail', error: e.message });
          }
        }
      } finally { setPptState((prev) => ({ ...prev, _linkFetching: false })); }
    };
    // 内容素材 tab：网址 → 主进程 web-extractor 抓正文（H13）→ 同一条自动解读流
    const onAddUrl = async () => {
      const url = (pptState._urlRef || '').trim();
      if (!/^https?:\/\//i.test(url)) { window.alert('请粘贴完整的 http(s) 链接'); return; }
      if (typeof api.extractWebTextV2 !== 'function') { window.alert('请重启 Electron 让网址解析功能生效'); return; }
      setPptState((prev) => ({ ...prev, _urlBusy: true }));
      try {
        const r = await api.extractWebTextV2({ url, fullText: true });
        if (!r?.success) { window.alert('网址解析失败：' + (r?.error || '未知')); return; }
        setPptState((prev) => ({ ...prev, _urlRef: '' }));
        addAndAutoAnalyze({
          kind: 'url', filename: r.data.title || url, sourceUrl: url,
          content: r.data.text, purpose: 'content',
        });
      } finally { setPptState((prev) => ({ ...prev, _urlBusy: false })); }
    };
    // 2026-09-29 老师「大 PPT 参考上传一直不成功」：原来整文件 reduce(String.fromCharCode) 逐字节拼串再 btoa 塞进 JSON 走 /api/ipc——
    //   几十 MB 的课件在浏览器里 O(n²) 拼串卡死，base64 膨胀 1.33 倍还撞 /api/ipc 的 50MB 请求上限。
    //   现在走备课资料同一条读文件实现（file-ingest.readFileToText）：≤20MB 一次转码，>20MB 流式传 /api/upload（上限 200MB）、
    //   服务器按路径解析。语义不变：链接扫描用未截断全文（_scanText），入参考清单的正文仍截 8000 字。
    const onUploadRef = async (e, purposeArg) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const lowerName = file.name.toLowerCase();
      const ext = lowerName.substring(lowerName.lastIndexOf('.') + 1);
      e.target.value = '';
      if (IMG_EXT.includes(ext)) { window.alert('图片请到「配图风格」页签上传；这里接收文档：.pptx / .docx / .pdf / .txt / .md / .csv / .json'); return; }
      const mb = (file.size / 1048576).toFixed(1);
      const big = file.size > 20 * 1024 * 1024;
      setPptState((prev) => ({ ...prev, _refUploading: big ? `正在上传「${file.name}」（${mb} MB，大文件走服务器通道，可能要几十秒到几分钟，别关页面）…` : `正在读取「${file.name}」（${mb} MB）…` }));
      try {
        const r = await readFileToText(file, api, { maxChars: 200000, includeVisualPages: purposeArg === 'style', contentMode: purposeArg === 'style' ? 'style' : 'full' });
        if (!r.ok) { window.alert(`参考文件没有加上：${r.error}`); return; }
        let content = String(r.text || '');
        if (!content.trim() && !r.visualPages?.pages?.length) { window.alert(`「${file.name}」里没读到文字（扫描件 / 纯图片课件请改传文字版，或截图到「配图风格」）`); return; }
        const fullText = content;
        if (purposeArg !== 'style' && /…（已截断[^）]*）\s*$/.test(content)) throw new Error('解析结果只包含部分原文。请将文件按章节拆分后上传，以保存完整出处。');
        if (purposeArg === 'style') content = content.slice(0, 8000);
        // 2026-08-08：上传即自动解读（老师反馈的统一工作流）；链接扫描用未截断全文
        addAndAutoAnalyze({ kind: 'file', filename: file.name, content, _scanText: fullText, visualPages: r.visualPages, purpose: purposeArg || 'content' });
      } catch (err) {
        window.alert(`「${file.name}」读取失败：${err.message}——可重试一次；仍失败请检查网络`);
      } finally {
        setPptState((prev) => ({ ...prev, _refUploading: '' }));
      }
    };
    // 配图风格参考：上传图片 → base64
    const onUploadImageRef = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        if (!/^image\//.test(file.type)) { window.alert('配图风格参考请上传图片（.png/.jpg/.webp）'); e.target.value = ''; return; }
        if (file.size > REF_IMAGE_MAX_MB * 1024 * 1024) { window.alert(`这张图 ${(file.size / 1048576).toFixed(1)} MB，超过 ${REF_IMAGE_MAX_MB} MB——请压缩后再传（参考图不需要原图分辨率）`); e.target.value = ''; return; }
        // 选完图立刻给反馈：老师此前看到的是"点了没反应"，其实在转码 + 上传
        setPptState((prev) => ({ ...prev, _refUploading: `正在压缩「${file.name}」（${(file.size / 1048576).toFixed(1)} MB）…` }));
        const shr = await shrinkImageForRef(file);
        setPptState((prev) => ({ ...prev, _refUploading: `正在上传「${file.name}」（${shr.shrunk ? `${(file.size / 1048576).toFixed(1)} MB → ${(shr.bytes / 1024).toFixed(0)} KB` : `${(shr.bytes / 1024).toFixed(0)} KB`}）…` }));
        const imageBase64 = shr.base64;
        const imageFormat = shr.format;
        // 2026-08-10 图生图（老师批准）：参考图原件落盘（base64 不持久化，重启即丢；
        //   落盘路径小、可持久化，生成侧用它做 seedream 参考图模仿）
        let imageFilePath = '';
        try {
          const sv = typeof api.saveRefImage === 'function'
            ? await api.saveRefImage({ imageBase64, format: imageFormat, filename: file.name })
            : null;
          if (sv?.success) imageFilePath = sv.data?.filePath || '';
          else if (sv) console.warn('[ref-image] 参考图落盘失败（图生图不可用，仅文字风格生效）：', sv?.error);
        } catch (err2) { console.warn('[ref-image] 参考图落盘异常：', err2.message); }
        // 2026-08-08：配图风格与其他两个 tab 同一工作流——上传即自动解读
        addAndAutoAnalyze({ kind: 'image', filename: file.name, imageBase64, imageFormat, imageFilePath, imageUse:uploadImageUse, purpose: 'imageStyle' });
      } catch (err) {
        window.alert(`图片读取失败：${err.message}`);
      } finally {
        setPptState((prev) => ({ ...prev, _refUploading: '' }));
      }
      e.target.value = '';
    };
    const removeRef = (idx) => {
      refsDirtyRef.current += 1;
      setPptState((prev) => ({
        ...prev,
        externalReferences: (prev.externalReferences || []).filter((_, i) => i !== idx),
      }));
    };
    // 2026-09-30 参考改用途（风格参考 ⇄ 内容素材）：只改 purpose，确认状态不变；规则在 workbench/ref-purpose，落库走参考清单同一条保存路径
    const changePurpose = (idx, to) => {
      setPptState((prev) => {
        const res = changeRefPurpose(prev.externalReferences || [], (_, i) => i === idx, to);
        if (res.ok) refsDirtyRef.current += 1;   // 只有真改了才落库（没改时不留脏标记，免得把库里回读的清单写回去）
        return res.ok ? { ...prev, externalReferences: res.refs, _refPurposeNote: '✓ ' + res.note } : { ...prev, _refPurposeNote: '⚠ ' + res.note };
      });
    };
    // 解读实现：refObj 由调用方直接给（新加条目 setState 尚未落地时也能立刻解读，
    // 不吃 stale closure）。target 为 number（下标，旧入口）或 string（_rid，批量安全）。
    const analyzeEntry = async (target, refObj) => {
      if (!refObj) return;
      if (typeof api.analyzeReferenceV2 !== 'function') {
        window.alert('请重启 Electron 让「助手解读」功能生效'); return;
      }
      const apply = (patch) => updateRefWhere(
        (r, i) => (typeof target === 'string' ? r._rid === target : i === target), patch
      );
      apply({ status: 'analyzing', _err: '' });
      try {
        const res = await api.analyzeReferenceV2({
          notebookId: selectedNotebookId || pptState.notebookId,   // 2026-09-08 老师「解读时长很长」：带课程号 → 这张单进任务台，看得到用时
          purpose: refObj.purpose, imageUse: refObj.imageUse,
          content: String(refObj.content || '').slice(0, 8000),
          visualPages: refObj.visualPages,
          imageBase64: refObj.imageBase64 || (refObj.imageFilePath ? (await api.readFileAsBase64V2(refObj.imageFilePath))?.data?.replace(/^data:[^,]+,/, '') : undefined),
          imageFormat: refObj.imageFormat || 'png',
          courseName: courseNameForRef,
        });
        if (!res?.success) {
          apply({ status: 'pending', _err: res?.error || '解读失败' });
          return;
        }
        const data = res.data || {};
        apply({
          status: 'analyzed',
          digest: data.digest || '',
          flowStyle: data.structured?.flowStyle,
          imageStyleDirective: data.structured?.directive || '',
          // 「跟随参考」模式用：解析出的最接近模板 + 主色（确认时套用到渲染层）
          courseTheme: referenceTheme.normalizeTheme(data.structured?.courseTheme),
          visualEvidence: data.visualEvidence || null,
          confirmed: false,
          _err: '',
        });
        // 2026-08-08 老师拍板的正流程：解读完成 → **自动填进上方编辑框**（不再让老师
        //   复制粘贴——那会造出第二条"解读的解读"）。编辑框正被别的条目占用时不抢，
        //   卡片上留「载入编辑框」按钮排队。
        if (typeof target === 'string') {
          setPptState((prev) => (
            (prev._refTab || 'style') !== (refObj.purpose || 'content') || (prev._editingRid && prev._editingRid !== target) || (!prev._editingRid && prev._pasteRef?.trim())
              ? prev
              : { ...prev, _pasteRef: data.digest || '', _editingRid: target }
          ));
        }
      } catch (err) {
        apply({ status: 'pending', _err: err.message });
      }
    };
    // 🔄 重新解读。老条目（本机制之前建的）没有 _rid——现补一个再解读，
    //   否则解读完成后"自动进编辑框"不会触发（老师实测踩到：确认流断在旧条目上）。
    const analyzeRef = (globalIdx) => {
      const r = (pptState.externalReferences || [])[globalIdx];
      if (!r) return;
      let rid = r._rid;
      if (!rid) {
        rid = 'r' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        updateRefAt(globalIdx, { _rid: rid });
      }
      analyzeEntry(rid, { ...r, _rid: rid });
    };

    // ── 编辑框三件套（2026-08-08 老师拍板的正流程）──────────────────────
    /** 把某条解读装进上方编辑框（旧条目没有 _rid 就现补一个） */
    const loadToEditor = (r, globalIdx) => {
      let rid = r._rid;
      if (!rid) {
        rid = 'r' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        updateRefAt(globalIdx, { _rid: rid });
      }
      if (pptState._editingRid && pptState._editingRid !== rid && (pptState._pasteRef || '').trim()
        && !window.confirm('编辑框里有未确认的内容，切换后会丢弃，继续？')) return;
      setPptState((prev) => ({
        ...prev,
        _pasteRef: String(r.digest || ''),
        _editingRid: rid,
        _referenceEditDraft: null,
      }));
    };
    /** 编辑框确认 → 成为正式参考；风格参考只留一份（确认新的自动替换旧的）。
     *  「跟随参考」模式下确认风格参考时，顺带把解析出的模板+主色套用到渲染层——
     *  这就是老师说的"同意就吸纳"。 */
    const sourceText = r => r?.content || poolMaterials.find(m => r?.materialId && String(m.id) === String(r.materialId) && m.materialRevision === r.materialRevision)?.text || r?.sourceEvidence?.excerpt || '';
    const sourceKind = r => blueprintEvidence.evidenceKind({excerpt: sourceText(r), sourceUrl: r?.sourceUrl});
    const confirmReference = (targetRef, index, useEditor) => {
      if (!targetRef || index < 0) return;
      const rid = targetRef._rid;
      const text = String((useEditor ? pptState._pasteRef : targetRef.digest) || '').trim();
      if (!text) { window.alert('解读内容为空——先在编辑框里写好再确认'); return; }
      if ((targetRef.purpose || 'content') === 'content' && sourceKind(targetRef) !== 'excerpt') {
        window.alert('这份参考缺少教学正文。请先添加可核对的文字来源。'); return;
      }
      // 2026-08-10 图生图补落盘：老参考（落盘功能上线前上传的）确认时若内存里还有
      //   base64 但没有 filePath，就补存一次——老师重新点一遍确认即可启用图生图
      if (targetRef?.kind === 'image' && targetRef.imageBase64 && !targetRef.imageFilePath
        && typeof api.saveRefImage === 'function') {
        api.saveRefImage({
          imageBase64: targetRef.imageBase64,
          format: targetRef.imageFormat || 'png',
          filename: targetRef.filename || 'ref',
        }).then((sv) => {
          if (sv?.success && sv.data?.filePath) {
            updateRefWhere((r) => r._rid === rid, { imageFilePath: sv.data.filePath });
          }
        }).catch(() => {});
      }
      const purpose = targetRef?.purpose;
      if (purpose === 'style' && referenceTheme.themeErrors(targetRef?.courseTheme).length) { window.alert(referenceTheme.themeErrors(targetRef?.courseTheme).join('；')); return; }
      const ts = targetRef?.courseTheme;
      const applyTemplate = purpose === 'style';
      const creative = purpose === 'imageStyle' && targetRef.imageUse !== 'flowchart';
      const strength = targetRef.styleStrength || 'standard';
      const directive = text !== targetRef.digest ? text : targetRef.imageStyleDirective || text;
      refsDirtyRef.current += 1;
      setPptState((prev) => ({
        ...prev,
        externalReferences: (prev.externalReferences || []).map((r, i) => {
          if (rid ? r._rid === rid : i === index) return { ...r, digest: text, ...(creative ? {styleStrength:strength, imageStyleDirective:imageReference.weightedStyle(directive,strength)} : {}), courseTheme: targetRef.courseTheme, sourceEvidence: targetRef.sourceEvidence, confirmed: true, status: 'confirmed' };
          // 老师拍板：风格参考只收录 1 份——确认新的，旧的自动退回"待确认"
          // 2026-08-11 方案A配套：配图风格参考同规则（此前多份并存只有第一份生效，换参考无声失败）
          if ((purpose === 'style' || purpose === 'imageStyle') && r.purpose === purpose && r.confirmed && (purpose !== 'imageStyle' || (r.imageUse || 'creative') === (targetRef.imageUse || 'creative'))) {
            return { ...r, confirmed: false, status: 'analyzed' };
          }
          return r;
        }),
        ...(applyTemplate ? { templateKey: 'reference', mainAccentColor: ts.accentColor, _styleAppliedNote: '已采用老师确认的课程视觉主题' } : {}),
        ...(useEditor ? { _pasteRef: '', _editingRid: null, _referenceEditDraft: null } : {}),
      }));
    };
    const cancelEditing = () => setPptState((prev) => ({ ...prev, _pasteRef: '', _editingRid: null, _referenceEditDraft: null }));
    const savedEditingRef = refs.find((r) => pptState._editingRid && r._rid === pptState._editingRid);
    const editingRef = savedEditingRef && {
      ...savedEditingRef,
      ...(pptState._referenceEditDraft?.rid === savedEditingRef._rid ? pptState._referenceEditDraft.fields : {}),
    };
    const updateReferenceDraft = (fields) => setPptState((prev) => ({
      ...prev,
      _referenceEditDraft: {
        rid: editingRef._rid,
        fields: {
          ...(prev._referenceEditDraft?.rid === editingRef._rid ? prev._referenceEditDraft.fields : {}),
          ...fields,
        },
      },
    }));

    const styleRefs = refs.filter(r => (r.purpose || 'content') === 'style');
    const contentRefs = refs.filter(r => (r.purpose || 'content') === 'content');
    const imageRefs = refs.filter(r => r.purpose === 'imageStyle');
    const refTab = pptState._refTab || 'style';
    const currentPurpose = refTab;
    const tabRefs = refTab === 'style' ? styleRefs : refTab === 'content' ? contentRefs : imageRefs;
    const confirmedCount = refs.filter(r => r.confirmed && (!visualReferenceTab || ['style','imageStyle'].includes(r.purpose))).length;

    const tabMeta = {
      style:      { color: '#1E40AF', bg: '#DBEAFE', line: '#2563EB', label: '🎨 风格参考', tip: '传一份你喜欢的示例 PPT / 设计案例，AI 学版面布局、文字详略、配色，但绝不抄文字内容' },
      content:    { color: '#166534', bg: '#DCFCE7', line: '#15803D', label: '📊 内容素材', tip: '优先选用备课空间已有正文。请核对出处和用途，再在课程蓝图中指定它支持的知识点。' },
      imageStyle: { color: '#9A3412', bg: '#FFEDD5', line: '#EA580C', label: '🖼 配图风格', tip: '为每张参考图片选择用途，核对解读后确认采用。创意示意图借鉴画风，流程图借鉴节点和箭头。' },
    };

    return (
      <div className="v2-panel" style={{ marginTop: 12 }}>
        {/* 2026-08-08 指示词与新流程对齐（老师核对）：③按钮已删，
            流程终点 = 确认为正式参考；批量生成在下方多节批量面板。 */}
        <div className="v2-panel-head">
          <h3>课程参考</h3>
          <span className="v2-hint">选用材料后，可编辑助手的解读，再点「确认为正式参考」。</span>
        </div>

        {/* 2026-08-10 老师四问审计：参考图传了但没确认→生成时被静默忽略，老师以为"模仿权重低"。
            未确认的参考必须显性亮出来，不许静默。 */}
        {(() => {
          const pending = (pptState.externalReferences || []).filter((r) => !r.confirmed && (!visualReferenceTab || ['style','imageStyle'].includes(r.purpose)));
          return pending.length ? (
            <div data-testid="ppt-refs-pending" style={{
              margin: '0 0 10px', padding: '8px 12px', borderRadius: 6, fontSize: 13,
              background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E',
            }}>
              ⚠ 有 <b>{pending.length}</b> 份参考还没点「确认为正式参考」——<b>未确认的参考生成时完全不会生效</b>（不是权重低，是没参与）。
              {/* 2026-09-30 老师截图「待确认：未命名、未命名…」：参考条目的名字字段是 filename（池内选用 / 上传都是），此前读 fileName 永远取不到 */}
              待确认：{pending.map((r) => r.filename || r.sourceUrl || r.fileName || r.name || (r.kind === 'text' ? '粘贴文本' : '未命名')).join('、')}
            </div>
          ) : null;
        })()}

        {/* tab 切换 */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 10, borderBottom: '1px solid #E2E8F0' }}>
          {(visualReferenceTab ? ['style','imageStyle'] : ['style', 'content', 'imageStyle']).map((t) => (
            <button
              key={t}
              data-testid={`ppt-reftab-${t}`}
              onClick={() => setPptState(prev => {
                const active = prev._refTab || 'style';
                if (active === t) return prev;
                const drafts = { ...prev._referenceTabDrafts, [active]: {
                  _editingRid: prev._editingRid, _pasteRef: prev._pasteRef, _referenceEditDraft: prev._referenceEditDraft,
                } };
                return { ...prev, _refTab: t, _referenceTabDrafts: drafts, _editingRid: null, _pasteRef: '', _referenceEditDraft: null, ...drafts[t] };
              })}
              style={{
                padding: '6px 14px',
                background: refTab === t ? tabMeta[t].bg : 'transparent',
                border: 'none', borderBottom: refTab === t ? `2px solid ${tabMeta[t].line}` : '2px solid transparent',
                color: refTab === t ? tabMeta[t].color : '#64748B',
                fontSize: 13, cursor: 'pointer', fontWeight: refTab === t ? 600 : 400,
              }}
            >{/* F48/F50（2026-08-27）：括号数字必须是**真的已确认数**——F48 只改了文字没改
                过滤条件（数的仍是含未确认的总数），老师看着"已确认1"批量却被门槛拦（谎报）。
                现在：已确认 X（有未确认时补"另 N 份待确认"）。 */}
              {(() => {
                const list = t === 'style' ? styleRefs : t === 'content' ? contentRefs : imageRefs;
                const c = list.filter((r) => r.confirmed).length;
                const pend = list.length - c;
                return `${visualReferenceTab ? (t === "style" ? "参考 PPT" : "参考图片") : tabMeta[t].label}（已确认 ${c}${pend > 0 ? ` · ${pend} 份待确认` : ''}）`;
              })()}</button>
          ))}
        </div>

        {refTab==='style' && <details><summary>逐页预览参考 PPT 版式</summary>
          <p>{template?.courseTheme ? '当前采用：'+(styleRefs.find(r=>r.confirmed)?.filename || '已确认的参考 PPT') : '请先上传参考 PPT、核对版式解读并确认采用。'}</p>
          {visiblePages.length ? <><label>预览课件页 <select value={Math.min(referencePreviewPage,visiblePages.length-1)} onChange={e=>setReferencePreviewPage(Number(e.target.value))}>{visiblePages.map((p,i)=><option key={p.id || i} value={i}>{p._lessonNumber ? '第'+p._lessonNumber+'节 · ' : ''}P{p.pageNumber || i+1} · {p.title}</option>)}</select></label>
          <SlidePreview page={visiblePages[Math.min(referencePreviewPage,visiblePages.length-1)]} template={template} toLocalImgSrc={toLocalImgSrc}/></> : <p>生成本节课件文字稿后，可在这里逐页预览。</p>}
        </details>}
        <div style={{ padding: '6px 10px', marginBottom: 8, fontSize: 11, background: tabMeta[refTab].bg, color: tabMeta[refTab].color, borderRadius: 4 }}>
          💡 {tabMeta[refTab].tip}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
          {refTab === 'imageStyle' && <label>新图片用途 <select value={uploadImageUse} onChange={event=>setUploadImageUse(event.target.value)}><option value="creative">创意示意图</option><option value="flowchart">流程图</option></select></label>}
          {refTab === 'imageStyle' ? (
            <label className="v2-btn v2-btn-secondary" style={{ cursor: 'pointer' }}>
              上传参考图并解析
              <input type="file" accept="image/png,image/jpeg,image/webp" data-testid="ppt-imageref-input" style={{ display: 'none' }} onChange={onUploadImageRef} />
            </label>
          ) : (
            <label className="v2-btn v2-btn-secondary" style={{ cursor: 'pointer' }}>
              {refTab === 'style' ? '上传 PPT 或风格文件并解析' : '上传文本或文档并解析'}
              <input type="file" accept=".ppt,.pptx,.docx,.pdf,.txt,.md,.csv,.json" data-testid="ppt-ref-file-input" style={{ display: 'none' }} onChange={e => onUploadRef(e, currentPurpose)} />
            </label>
          )}
          {pptState._refUploading && <span role="status" data-testid={refTab === 'imageStyle' ? 'ppt-imageref-uploading' : 'ppt-ref-uploading'}>{pptState._refUploading}</span>}
        </div>

        {/* 2026-08-08 版式模式开关（老师拍板）：
            🏫 广纺织标准 = 锁定统一模板与主色，风格参考不参与生成（上传入口关闭）；
            🎨 跟随参考   = 上传→解析说明→确认即吸纳（模板+主色套用到渲染层）。 */}
        <p role="status">课程视觉主题由参考解读并经老师确认，不再提供默认模板。{pptState._referenceSaveStatus || ''}</p>
        {/* 2026-08-08 老师拍板的素材优先级：①备课空间池内 → ②本地上传 → ③网上抓取。
            池内对口素材按用途标签匹配：学样式→风格参考，举例子/讲内容→内容素材。 */}
        {(() => {
          if (refTab === 'imageStyle') return null;   // 素材池目前只存文本，配图风格仍走图片上传
          // All schools use references.   // 标准模式：风格上传入口整体关闭
          // 2026-09-30 老师线上反馈（9 份课程 md 被当成风格参考）：候选规则收口到 workbench/ref-purpose——
          //   风格页签只列「学样式」；内容页签先列「举例子 / 讲内容」，再列未标用途的（排后面、标「未标用途」）
          const tagWord = refTab === 'style' ? '学样式' : '举例子 / 讲内容';
          const tagHint = (
            <>改法：回「⓪ 备课空间」→「🧺 素材池」文件列表 → 每份素材<b>文件名下方
              有一排「用途：」小圆钮</b> → 点亮「{tagWord}」即可（点了即保存），
              回到这里就能一键选用，不用重复上传。</>
          );
          const pool = poolCandidates(poolMaterials, refTab);
          if (!pool.length) {
            // 2026-08-10 Sprint C6（老师反馈 bug06）：空态不许静默消失——
            //   池里有素材但没打对口标签时，说清缺什么、去哪补（静默反模式第4变体的解药）
            if (!poolMaterials.length) return null;   // 池子本来就空，不打扰
            return (
              <div style={{ margin: '0 0 10px', border: '1px dashed #CBD5E1', background: '#F8FAFC', borderRadius: 8, padding: '8px 12px', fontSize: 12.5, color: '#64748B' }}>
                📦 备课空间有 {poolMaterials.length} 份素材，但没有标
                「{tagWord}」标签的。
                {/* F46（2026-08-27 老师「回到备课空间看不到修改的地方」）：指路要指到按钮 */}
                <br />{tagHint}
              </div>
            );
          }
          const used = usedPoolKeys(refs);
          const isPoolUsed = (m, purpose) => used.has(usedKey(m.fileName, purpose, m.id, m.materialRevision))
            || (poolMaterials.filter(x => x.fileName === m.fileName).length === 1 && used.has(usedKey(m.fileName, purpose)));   // 已选用按 (用途, 文件名) 判：同一份素材可作风格参考、内容素材各选一次
          const otherTab = refTab === 'style' ? 'content' : 'style';
          const nTagged = pool.filter((x) => !x.untagged).length;
          const nUntagged = pool.length - nTagged;
          return (
            <div data-testid="ppt-pool-candidates" style={{ margin: '0 0 10px', border: '1px dashed #86EFAC', background: '#F0FDF4', borderRadius: 8, padding: '8px 12px' }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#166534', marginBottom: 4 }}>
                📦 备课空间已有 {nTagged} 份对口素材（标了「{tagWord}」）{nUntagged ? `，另有 ${nUntagged} 份未标用途（排在后面）` : ''}
                ——<b>优先选用</b>，不用重复上传；不合适再走下方上传/网址。
                这些是候选，还没进参考：点「选用」→ AI 解读 → 「确认为正式参考」后，上方计数才会 +1
              </div>
              {pool.map(({ m, untagged, tagLabels }) => (
                <div key={m.id || m.fileName} data-testid="ppt-pool-row" data-untagged={untagged ? 'true' : 'false'} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0', fontSize: 12.5 }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={m.fileName}>
                    📄 {m.fileName}
                  </span>
                  <span style={{ fontSize: 11, flexShrink: 0, padding: '0 6px', borderRadius: 8, background: untagged ? '#FEF3C7' : '#E0F2FE', color: untagged ? '#92400E' : '#075985' }}>
                    {untagged ? '未标用途' : `用途：${tagLabels.join(' / ')}`}
                  </span>
                  <span className="v2-hint" style={{ fontSize: 11, flexShrink: 0 }}>{m.chars} 字</span>
                  {isPoolUsed(m, otherTab) ? <span style={{ fontSize: 11, color: '#64748B', flexShrink: 0 }}>（已作{REF_PURPOSE_LABEL[otherTab]}）</span> : null}
                  {isPoolUsed(m, refTab) ? (
                    <span style={{ fontSize: 11, color: '#16A34A', flexShrink: 0 }}>✓ 已选用</span>
                  ) : (
                    <button className="v2-btn v2-btn-xs" style={{ flexShrink: 0 }} data-testid="ppt-pool-use"
                      onClick={() => addAndAutoAnalyze({
                        kind: 'pool', filename: m.fileName, ...(m.materialRevision ? { materialId: m.id, materialRevision: m.materialRevision } : {}),
                        content: String(m.text || '').slice(0, 8000),
                        _scanText: String(m.text || ''),   // 链接扫描用全文（截断会漏掉排后面的链接）
                        purpose: refTab,
                      })}>
                      选用（自动解读）
                    </button>
                  )}
                </div>
              ))}
              <div hidden={Boolean(visualReferenceTab)} style={{ marginTop: 4, fontSize: 11.5, color: '#64748B' }}>用途标错了？{tagHint}已选成{REF_PURPOSE_LABEL[refTab]}的，也可以在下方列表里点「改为：{REF_PURPOSE_LABEL[otherTab]}」。</div>
            </div>
          );
        })()}

        {/* 编辑中横幅：解读完成后自动装进下方编辑框（老师拍板的正流程——不再复制粘贴）。
            标准版式模式下风格 tab 不展示编辑/上传（入口整体关闭）。 */}
        {editingRef ? (
          <div style={{
            margin: '0 0 8px', padding: '8px 12px', borderRadius: 6, fontSize: 12.5,
            background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', fontWeight: 600,
          }}>
            ✎ 正在编辑「{editingRef.filename || '粘贴文本'}」的解读——可直接修改、追加你的要求，
            改完点「确认为正式参考」{editingRef.purpose === 'style' ? '（风格参考只保留一份，确认新的会替换旧的）' : ''}
          </div>
        ) : null}

        {/* 上传区：图片 tab 走图片上传；编辑中时所有 tab 都显示编辑框；
            标准版式模式下风格 tab 关闭上传 */}
        {(refTab !== 'imageStyle' || editingRef) && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 320px', minWidth: 280 }}>
              <textarea
                rows={editingRef ? 6 : 3}
                value={pptState._pasteRef || ''}
                onChange={(e) => setPptState((prev) => ({ ...prev, _pasteRef: e.target.value }))}
                readOnly={editingRef?.imageUse === 'flowchart'}
                placeholder={editingRef
                  ? '解读内容——可修改、在末尾追加你的要求'
                  : refTab === 'style' ? '粘贴你欣赏的示例 PPT 大纲 / 教材排版样例…' : '粘贴行业数据 / 真实品牌案例 / 学情报告…'}
                style={{ width: '100%', fontSize: 13, background: editingRef ? '#FFFBEB' : undefined }}
              />
              {editingRef?.purpose === 'style' ? <ReferenceThemeEditor reference={editingRef} onChange={courseTheme => updateReferenceDraft({ courseTheme })} /> : null}
              {editingRef && <details>
                <summary>记录原文依据</summary>
                <label>原文件及页码或段落
                  <input maxLength={500} value={editingRef.sourceEvidence?.locator || ''}
                    onChange={e => updateReferenceDraft({
                      sourceEvidence: { ...editingRef.sourceEvidence, locator: e.target.value },
                    })} />
                </label>
                <label>原文摘录或图像特征
                  <textarea maxLength={2000} value={editingRef.sourceEvidence?.excerpt || ''}
                    onChange={e => updateReferenceDraft({
                      sourceEvidence: { ...editingRef.sourceEvidence, excerpt: e.target.value },
                    })} />
                </label>
              </details>}
              {editingRef ? (
                <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <button className="v2-btn v2-btn-primary v2-btn-xs" onClick={() => confirmReference(editingRef, refs.findIndex(r => r._rid === editingRef._rid), true)}>
                    ✓ 确认为正式参考
                  </button>
                  <button className="v2-btn v2-btn-xs" onClick={cancelEditing}>✕ 放弃编辑</button>
                </div>
              ) : (
                <button className="v2-btn v2-btn-secondary v2-btn-xs" style={{ marginTop: 6 }} onClick={() => onPasteAdd(currentPurpose)}>
                  + 添加到{tabMeta[refTab].label}（自动解读）
                </button>
              )}
            </div>
          </div>
        )}

        {/* 2026-08-08 老师需求：内容素材可贴网址，AI 抓正文解析（走 web-extractor，H13） */}
        {refTab === 'content' ? (
          <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="text"
              value={pptState._urlRef || ''}
              onChange={(e) => setPptState((prev) => ({ ...prev, _urlRef: e.target.value }))}
              placeholder="🔗 粘贴网页链接（行业报告 / 案例文章…），AI 抓取正文供你确认"
              style={{ flex: '1 1 320px', minWidth: 260, fontSize: 13 }}
              onKeyDown={(e) => { if (e.key === 'Enter') onAddUrl(); }}
            />
            <button className="v2-btn v2-btn-secondary v2-btn-xs" onClick={onAddUrl} disabled={!!pptState._urlBusy}>
              {pptState._urlBusy ? '⏳ 抓取中…' : '🔗 解析网址'}
            </button>
          </div>
        ) : null}

        {/* 链接识别清单（2026-08-08 老师拍板）：上传的资源库/文档里检测到网址时自动列出，
            勾选要用的几条 → 批量抓正文 → 每条进"解读→可编辑→确认"流程。
            不做全抓：付费墙/微信墙/PDF 注定部分失败，且全部注入会冲散 prompt。 */}
        {refTab === 'content' && pptState._linkScan?.links?.length ? (
          <div style={{ marginTop: 10, border: '1px solid #BAE6FD', borderRadius: 8, background: '#F0F9FF' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid #E0F2FE' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#0369A1', flex: 1 }}>
                🔎 从「{pptState._linkScan.source}」识别出 {pptState._linkScan.links.length} 条链接
                —— 勾选本节课要用的几条抓正文（建议 2-3 条）
              </span>
              <button className="v2-btn v2-btn-primary v2-btn-xs" onClick={() => fetchSelectedLinks()} disabled={!!pptState._linkFetching}>
                {pptState._linkFetching ? '⏳ 抓取中…' : `抓取选中（${pptState._linkScan.links.filter((l) => l.checked && l.status !== 'ok').length}）`}
              </button>
              <button className="v2-btn v2-btn-xs" onClick={() => setPptState((prev) => ({ ...prev, _linkScan: null }))}>收起清单</button>
            </div>
            <div style={{ maxHeight: 260, overflowY: 'auto', padding: '4px 12px 8px' }}>
              {pptState._linkScan.links.map((l) => (
                <label key={l.url} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 12.5, cursor: 'pointer' }}>
                  {/* 复选框必须行内限定尺寸：全局 .v2-panel input 的撑满+大内边距会把它
                      变成巨型盒子、把标题挤成 0 宽（同类病第三次，见 DECISIONS 挤压规则） */}
                  <input
                    type="checkbox"
                    checked={!!l.checked}
                    disabled={l.status === 'ok' || !!pptState._linkFetching}
                    onChange={(e) => setLinkStatus(l.url, { checked: e.target.checked })}
                    style={{ width: 16, height: 16, flexShrink: 0, padding: 0, margin: 0 }}
                  />
                  <span style={{
                    flexShrink: 0, fontSize: 10, padding: '1px 6px', borderRadius: 8,
                    background: l.status === 'ok' ? '#ECFDF5' : l.status === 'fail' ? '#FEF2F2' : l.status === 'fetching' ? '#FEF3C7' : '#F1F5F9',
                    color: l.status === 'ok' ? '#047857' : l.status === 'fail' ? '#B91C1C' : l.status === 'fetching' ? '#92400E' : '#64748B',
                  }}>
                    {l.status === 'ok' ? '✓已抓取' : l.status === 'fail' ? '✗失败' : l.status === 'fetching' ? '抓取中' : '待选'}
                  </span>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.url}>
                    {l.label}
                  </span>
                  {l.status === 'fail' ? (
                    <span style={{ fontSize: 11, color: '#B91C1C', maxWidth: 300, overflowWrap: 'anywhere' }} title={l.error}>
                      {l.error}
                      <button type="button" className="v2-btn v2-btn-xs" disabled={!!pptState._linkFetching} onClick={() => fetchSelectedLinks(l.url)}>重试此链接</button>
                    </span>
                  ) : null}
                </label>
              ))}
            </div>
          </div>
        ) : null}

        {/* 已加入列表 + 每条的解读/确认 */}
        {tabRefs.length > 0 ? (
          <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* F51（2026-08-27 老师「2个素材为什么只确认1个」）：待确认的卡片排最上面——
                此前按加入顺序混排，"待你确认"的那份容易滚过看不见，老师以为丢了。
                注意保留原始索引 i（analyzeRef/removeRef 按 refs 原数组索引操作）。 */}
            {refs.map((r, i) => ({ r, i }))
              .filter(({ r }) => (r.purpose || 'content') === refTab)
              .sort((a, b) => Number(!!a.r.confirmed) - Number(!!b.r.confirmed))
              .map(({ r, i }) => {
              const isContent = (r.purpose || 'content') === 'content';
              const activeDraft = !!r._rid && editingRef?._rid === r._rid;
              const kind = isContent ? sourceKind(r) : null;
              const statusBadge = r.confirmed
                ? { t: '✓ 已确认采纳', c: '#166534', b: '#DCFCE7' }
                : r.status === 'analyzing' ? { t: `🤖 解读中…${r._t0 ? ' ' + Math.max(0, Math.round((refsTick - r._t0) / 1000)) + 's' : ''}`, c: '#92400E', b: '#FEF3C7' }
                : r.status === 'analyzed' ? { t: '待你确认', c: '#9A3412', b: '#FFEDD5' }
                : { t: '待解读', c: '#64748B', b: '#F1F5F9' };
              return (
                <div key={i} data-testid="ppt-ref-card" data-purpose={r.purpose || 'content'} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: '10px 12px', background: '#FAFAFA' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12, color: '#374151', fontWeight: 600 }}>
                      {r.kind === 'image' ? `🖼 ${r.filename || '参考图'}`
                        : r.kind === 'url' ? `🔗 ${r.filename || r.sourceUrl || '网页'}`
                          : r.kind === 'pool' ? `📦 备课空间：${r.filename || '素材'}`
                            : r.kind === 'file' ? `📎 ${r.filename || '文件'}` : '📝 粘贴文本'}
                    </span>
                    {r.purpose === 'imageStyle' && <label>参考用途 <select disabled={r.status === 'analyzing'} value={r.imageUse || 'creative'} onChange={event => {
                      const imageUse = event.target.value;
                      if (r._rid && pptState._editingRid === r._rid) cancelEditing();
                      updateRefAt(i, {imageUse, confirmed:false, status:'pending', digest:'', imageStyleDirective:'', flowStyle:null});
                    }}><option value="creative">创意示意图</option><option value="flowchart">流程图</option></select></label>}
                    {r.purpose === 'imageStyle' && r.imageUse !== 'flowchart' && <label>画风借鉴程度 <select disabled={r.status==='analyzing'} value={r.styleStrength || 'standard'} onChange={event=>updateRefAt(i,{styleStrength:event.target.value,confirmed:false,status:r.digest?'analyzed':'pending'})}>{Object.entries(imageReference.strengthLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>}
                    {r.imageUse === 'flowchart' && r.flowStyle && Object.entries({direction:[['horizontal','横向排列'],['vertical','纵向排列']],nodeShape:[['rounded','圆角节点'],['square','直角节点']],arrow:[['solid','实线箭头'],['dashed','虚线箭头']]}).map(([key, choices]) => <select key={key} aria-label={choices.map(c=>c[1]).join('或')} value={r.flowStyle[key]} disabled={r.status === 'analyzing'} onChange={event=>{
                      const flowStyle = {...r.flowStyle,[key]:event.target.value};
                      const digest = [flowStyle.direction === 'horizontal' ? '横向排列':'纵向排列',flowStyle.nodeShape === 'rounded' ? '圆角节点':'直角节点',flowStyle.arrow === 'solid' ? '实线箭头':'虚线箭头'].join('、');
                      if (r._rid && pptState._editingRid === r._rid) cancelEditing();
                      updateRefAt(i,{flowStyle,digest,imageStyleDirective:digest,confirmed:false,status:'analyzed'});
                    }}>{choices.map(([val,label])=><option key={val} value={val}>{label}</option>)}</select>)}
                    {r.kind !== 'image' ? <span style={{ fontSize: 11, color: '#94A3B8' }}>（{(r.content || '').length} 字）</span> : null}
                    <span style={{ fontSize: 11, padding: '1px 8px', borderRadius: 10, color: statusBadge.c, background: statusBadge.b }}>{statusBadge.t}</span>
                    <span style={{ flex: 1 }} />
                    {!r.confirmed && r.status !== 'analyzing' ? (
                      <button className="v2-btn v2-btn-xs" style={{ background: '#EFF6FF', color: '#1E40AF', border: '1px solid #93C5FD' }}
                        onClick={() => analyzeRef(i)}>
                        {r.status === 'analyzed' ? '🔄 重新解读' : '🔍 让助手解读'}
                      </button>
                    ) : null}
                    {/* 2026-09-30 改用途（草稿 / 已确认都可）：风格参考 ⇄ 内容素材；配图风格是图片，不参与文本互转 */}
                    {!visualReferenceTab && r.kind !== 'image' && ['style', 'content'].includes(r.purpose || 'content') ? (() => {
                      const to = (r.purpose || 'content') === 'style' ? 'content' : 'style';
                      return (
                        <button className="v2-btn v2-btn-xs" data-testid={`ppt-ref-purpose-to-${to}`} disabled={r.status === 'analyzing'}
                          title={r.status === 'analyzing' ? '解读完再改用途' : `只改用途分类，内容${r.confirmed ? '与「已确认」状态' : ''}不变`}
                          onClick={() => changePurpose(i, to)}>
                          改为：{REF_PURPOSE_LABEL[to]}
                        </button>
                      );
                    })() : null}
                    <button onClick={() => removeRef(i)} style={{ background: 'transparent', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: 11 }}>× 删除</button>
                  </div>

                  {r.kind === 'image' ? (
                    <img src={r.imageBase64 ? `data:image/${r.imageFormat || 'png'};base64,${r.imageBase64}` : toLocalImgSrc(r.imageFilePath)} alt="参考图"
                      style={{ maxHeight: 120, marginTop: 8, borderRadius: 6, border: '1px solid #E2E8F0' }} />
                  ) : null}

                  {r._err ? <div style={{ marginTop: 6, fontSize: 11, color: '#dc2626' }}>⚠ {r._err}</div> : null}

                  {/* 解读摘要（只读预览）——编辑一律在上方编辑框做（老师拍板：
                      解读自动进编辑框 → 改/补要求 → 确认为正式参考，不再卡片内二次编辑） */}
                  {(r.status === 'analyzed' || r.confirmed) && typeof r.digest === 'string' ? (
                    <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <span style={{ fontSize: 20 }}>🧑‍🏫</span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 11, color: r.confirmed ? '#166534' : '#9A3412', marginBottom: 3 }}>
                          {r.confirmed ? '已确认的解读（生成时注入）：' : isContent ? '助手解读' : '解读完成——在上方编辑框修改并确认：'}
                        </div>
                        <div style={{
                          fontSize: 12.5, lineHeight: 1.6, color: '#374151', padding: 8, borderRadius: 6,
                          background: r.confirmed ? '#F0FDF4' : '#FFFBEB',
                          border: '1px solid ' + (r.confirmed ? '#BBF7D0' : '#FDE68A'),
                          maxHeight: 66, overflow: 'hidden',
                        }} title={r.digest}>
                          {r.digest.slice(0, 150)}{r.digest.length > 150 ? '…' : ''}
                        </div>
                        {r.purpose === 'imageStyle' && r.imageStyleDirective ? (
                          <div style={{ fontSize: 11, color: '#9A3412', marginTop: 4 }}>出图风格指令：<code style={{ background: '#FFF7ED', padding: '1px 5px', borderRadius: 4 }}>{r.imageStyleDirective}</code></div>
                        ) : null}
                        {isContent && <details>
                          <summary>查看原文与出处</summary>
                          <p>{r.sourceUrl || r.filename || '粘贴的文本'}</p>
                          <div style={{whiteSpace:'pre-wrap', maxHeight:240, overflow:'auto'}}>{sourceText(r) || '原文暂不可用'}</div>
                        </details>}
                        {isContent && !r.confirmed && kind !== 'excerpt' && <p>{blueprintEvidence.evidenceLabels[kind]}。请补充可核对的正文。</p>}
                        {isContent && activeDraft && <textarea aria-label="在卡片中修改解读" rows={4} value={pptState._pasteRef || ''}
                          onChange={e => setPptState(prev => ({ ...prev, _pasteRef:e.target.value }))} />}
                        <div style={{ marginTop: 6, display: 'flex', gap: 8, flexWrap:'wrap' }}>
                          {isContent && (!r.confirmed || activeDraft) && <button type="button" className="v2-btn v2-btn-primary v2-btn-xs" disabled={kind !== 'excerpt'}
                            onClick={() => confirmReference(activeDraft ? editingRef : r, i, activeDraft)}>确认加入内容素材</button>}
                          {pptState._editingRid && r._rid === pptState._editingRid ? (
                            <span style={{ fontSize: 12, color: '#92400E' }}>{isContent ? '编辑中' : '✎ 编辑中——见上方编辑框'}</span>
                          ) : (
                            <button className="v2-btn v2-btn-xs" style={{ background: '#FEF3C7', color: '#92400E', border: '1px solid #F59E0B' }}
                              onClick={() => loadToEditor(r, i)}>
                              {r.confirmed ? '✎ 重新编辑' : isContent ? '修改解读' : '✎ 载入编辑框'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {/* ── 步骤③（收尾状态行）── 2026-08-08 老师拍板：原「AI 规划页面」按钮**删除**（F51 排序改动的闭合在上方 map 链里）
            ——上方备料区已有同名完整入口（带参数确认弹窗），此处是纯重复；
            「一键生成全部配图」也已删（配图入口在页面区）。参考步骤到
            「✓已确认采纳」即完成，批量生产自动注入全部已确认参考。 */}
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px dashed #CBD5E1', fontSize: 12.5 }}>
          {confirmedCount > 0
            ? <span style={{ color: '#16A34A', fontWeight: 600 }}>已确认 {confirmedCount} 份参考。可返回课程制作文字稿，配图时再核对画面与风格。</span>
            : <span style={{ color: '#94A3B8' }}>学校版式参考可选。可直接返回课程，按已确认的教学设计制作文字稿。</span>}
          {pptState._refPurposeNote ? <div data-testid="ppt-ref-purpose-note" style={{ marginTop: 6, color: /^⚠/.test(pptState._refPurposeNote) ? '#B45309' : '#1E40AF' }}>{pptState._refPurposeNote}</div> : null}
        </div>
      </div>
    );
  };

  // 簇B-3：多节批量面板 —— 有 ≥2 个已确认教学设计且 V2App 提供了单节生成函数时显示
  const _batchLessons = (Array.isArray(pptState.confirmedDesigns) ? pptState.confirmedDesigns : [])
    .map((d) => ({
      lessonNumber: Number(d.lessonNumber) || 0,
      topic: d.topic || '',
      done: Array.isArray(pptState.confirmedPptLessonNumbers) && pptState.confirmedPptLessonNumbers.includes(Number(d.lessonNumber)),
    }))
    .filter((l) => l.lessonNumber > 0)
    .sort((a, b) => a.lessonNumber - b.lessonNumber);

  // 2026-09-08 老师选①：参考借鉴是课程级（存 workflowState，注入每一节）——按节工作台把它搬到「课程 → 课件参考」，这里只渲染它
  if (refsMode === 'only') return <div data-testid="ppt-refs-only">{renderExternalReferences()}<VisualWorldPanel api={api} notebookId={selectedNotebookId || pptState?.notebookId} saveDraftRef={referenceFinish} saveReferences={saveReferenceDraft} onReturn={onReferenceReturn} /></div>;

  return (
    <div className="ppt-stage-root" data-material-entry={focusedEntry ? materialEntry : undefined}>
      {focusedEntry && <header style={{ padding: '16px 20px' }}>
        <h2 style={{ margin: '0 0 6px' }}>{visualEntry ? '视觉审核与配图' : '课件页面预览'}</h2>
        <p style={{ margin: 0 }}>{visualEntry
          ? '先选择一页制作样页，查看完整画面后确认样页，再为本节配图。'
          : '查看当前课次的页面，点击缩略图放大；需要修改文字时可切换信息卡片。'}</p>
      </header>}
      {renderStatusBar()}
      {!focusedEntry && renderPipelineProgress()}
      {visualEntry && !editMode && <section aria-label="制作配图样页" style={{ padding: '12px 20px' }}>
        <label>选择本节样页 <select aria-label="选择本节样页" value={samplePage?.id ?? ''}
          onChange={event => setSamplePageId(event.target.value)} disabled={!visiblePages.length}>
          {visiblePages.map(page => <option key={page.id} value={page.id}>P{page.pageNumber} · {page.title || '未命名'}</option>)}
        </select></label>{' '}
        <button className="v2-btn" disabled={!samplePage || busy || batchProgress.running}
          onClick={() => enterEdit(samplePage.id)}>制作或修改样页</button>
        {!visiblePages.length && <p role="status">当前课次还没有可用页面，请先完成本节课件内容。</p>}
      </section>}
      {(!focusedEntry || visualEntry) && !editMode && <VisualSampleReviewPanel lessonNumber={visualEntry ? viewLessonNumber : null} template={template} toLocalImgSrc={toLocalImgSrc} api={api}
        revision={pages.map(page => `${page.id}:${page.imagePath || page.imageUrl || ''}`).join('|')}
        notebookId={selectedNotebookId || pptState?.notebookId} />}
      {renderProgressBar()}
      {/* ══ ① 备料与批量 ══ 参考素材 + 一次做完多节 ══
          编辑态不分段：那时老师在改某一页，分段标题反而挡路 */}
      {!focusedEntry && !editMode ? (
        <StageSection
          step={1}
          stageKey="ppt"
          title="备料与批量"
          subtitle="先给参考素材，再一次把多节课件做完"
        >
          {/* 2026-08-08 老师建议：先参考借鉴、后批量生成——版面顺序 = 工作流顺序
              （上传参考 → 解读确认 → 批量生成时自动注入全部已确认参考） */}
          {refsMode === 'hide' ? null : <>{renderExternalReferences()}<VisualWorldPanel api={api} notebookId={selectedNotebookId || pptState?.notebookId} /></>}
          {typeof onBatchGenerateLesson === 'function' && _batchLessons.length >= 2 ? (
            <>
              <div style={{
                margin: '12px 0 6px', padding: '8px 12px', borderRadius: 6, fontSize: 13,
                background: '#EFF6FF', border: '1px solid #93C5FD', color: '#1E40AF',
              }}>
                🚀 批量生成（下一步）：逐节规划页面时会**自动注入{refsMode === 'hide' ? '「课程 → 课件参考」里' : '上方'}已确认的
                {' '}{(pptState.externalReferences || []).filter((r) => r.confirmed).length} 份参考**
                （风格/内容进页面规划，配图风格进出图）；未确认的不会生效。
              </div>
              <BatchLessonPanel preflight={onBatchPreflight} concurrency={2} notebookId={selectedNotebookId} postFix={{ label: '补漏/对齐', run: (ln) => api.pptCoverageFixV2({ notebookId: selectedNotebookId, lessonNumber: ln }) }} stageLabel="教学课件" lessons={_batchLessons} generateOne={onBatchGenerateLesson} busy={busy || batchProgress.running} onPreviewLesson={onBatchPreviewLesson} onPreviewAll={onBatchPreviewAll} api={api}
                serverRun={{ stage: 'ppt', item: (l) => pptBatchStepPayload({ notebookId: selectedNotebookId, lessonNumber: l.lessonNumber, courseName: pptState.courseName || '', pptState }) }} />
            </>
          ) : (
            // F49（2026-08-27 老师「明明是4节课为什么不能批量」）：批量名单=已确认的教学设计。
            //   旧文案断言"本课只有1节"——课有4节、只确认1节设计时是误导。按真实原因说话+指路。
            <div style={{ padding: '8px 12px', borderRadius: 6, fontSize: 13, background: '#FFFBEB', border: '1px solid #FDBA74', color: '#9A3412' }}>
              ⚠ 当前只有 <b>{_batchLessons.length}</b> 节的<b>教学设计已确认</b>——批量生成按"已确认的教学设计"开名单，需要 ≥2 节。
              <br />如果课程不止这{_batchLessons.length ? ` ${_batchLessons.length} ` : ' '}节：回「③ 教学设计」把其余节逐节确认（标记最终版信息图 → 确认本节设计），回来就能批量；
              课程本来只有 1 节的话，直接用下方「单节精修」做这一节即可。
            </div>
          )}
        </StageSection>
      ) : null}

      {/* ══ ② 批量复核 ══ 2026-08-08 接入；F53b（2026-08-27 老师）：复核挪到配图**前**——
          配图确认弹窗一直写着"建议内容复核定稿后再配图（之后改稿会浪费已生成的图）"，
          版面顺序却把配图排在复核前，自相矛盾。现在：备料批量 → 文字复核定稿 → 配图 → 精修。 */}
      {!focusedEntry && !editMode && typeof api?.reviewStageBatchV2 === 'function' && _batchLessons.length >= 1 ? (
        <StageSection step={2} stageKey="ppt" title="整课课件复核" subtitle="选课次、告诉助手怎么改，再核对和保存">
          <div ref={pptAssistantRef}><BatchReviewPanel
            pptAssistantSession={pptAssistantSession}
            updatePptAssistantSession={updatePptAssistantSession}
            notebookId={selectedNotebookId}
            stage="ppt"
            stageLabel="教学课件"
            api={api}
            refreshToken={`${batchProgress.running}-${reviewRefresh}`}
            onPreviewLesson={async (item) => {
              const lessonNumber = Number(item.lessonNumber);
              await onBatchPreviewLesson?.(item);
              setViewLesson(lessonNumber);
              setGridViewMode('cards');
              setScrollToLesson(lessonNumber);
            }}
            onGoNextStage={onGoNextStage}
          /></div>
        </StageSection>
      ) : null}

      {/* ══ ③ 批量配图 ══ 2026-08-12 老师拍板：顶栏工作台解散归位；F53b 移到复核后 */}
      {!editMode && <CourseImageGallery template={template} key={selectedNotebookId} openAtRef={galleryOpener} onClose={galleryControls?.onClose} notebookId={Number(selectedNotebookId || pptState.notebookId)}
            api={api} toLocalImgSrc={toLocalImgSrc} onPageChanged={page=>setPptState(prev=>({...prev,
              pptPages:(prev.pptPages || []).map((p,i)=>galleryLesson(p,i)===Number(page._lessonNumber) && String(p._sourcePageId || p.id || p.pageId)===String(page.id ?? page.pageId)
                ? {...p,...page,id:p.id} : p)}))}/>}
      {visualEntry && !editMode && <section aria-label="批量配图" style={{ padding: '16px 20px' }}>
        <h3>样页确认后的批量配图</h3>{renderImageWorkbench()}
      </section>}
      {!focusedEntry && !editMode ? (
        <StageSection
          step={3}
          stageKey="ppt"
          title="批量配图"
          subtitle="文字复核定稿后按节出图；选目标/重做本节也在这里"
        >
          {renderImageWorkbench()}
        </StageSection>
      ) : null}

      {/* ══ ④ 单节精修 ══ 逐页改这一节的课件 ══ */}
      {editMode ? renderEditor() : focusedEntry ? (
        <section aria-label="当前课次页面" ref={pptPreviewRef}>{renderGrid()}</section>
      ) : (
        <StageSection
          step={4}
          stageKey="ppt"
          reveal={Boolean(scrollToLesson)}
          title="单节精修"
          subtitle="逐页查看与修改，改完在页内确认本节"
        >
          <div ref={pptPreviewRef}>
            {scrollToLesson === null && pptAssistantSession?.active && <button type="button" className="v2-btn v2-btn-xs"
              onClick={() => pptAssistantRef.current?.scrollIntoView({ block: 'start' })}>返回整课助手结果</button>}
            {renderGrid()}
          </div>
        </StageSection>
      )}
      {/* P6 删除（2026-05-18）：renderExerciseModal 整段下线，动态练习移到 Step 5 独立 stage */}

      {/* v4.3.3 新版 · PPT 大纲最大化预览（撑满窗口 · 信息卡片视图下大字号阅读） */}
      {pptPreviewFs ? (
        <PreviewFullscreen
          title={`PPT 大纲预览 · ${viewLessonNumber ? `第${viewLessonNumber}节 ` : ''}共 ${visiblePages.length} 页`}
          onClose={() => setPptPreviewFs(false)}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>
            {visiblePages.map((page) => {
              const keyPoints = Array.isArray(page.keyContent)
                ? page.keyContent.filter(Boolean)
                : String(page.keyContent || '').split('\n').filter(Boolean);
              return (
                <div key={page.id} style={{
                  background: template?.background || 'transparent', color: template?.textColor || 'inherit', fontFamily: template?.bodyFont, border: '1px solid #aaa', borderLeft: `4px solid ${template?.accentColor || 'currentColor'}`,
                  borderRadius: 8, padding: 16, minHeight: 220,
                }}>
                  <div style={{ fontSize: 12, color: 'inherit', marginBottom: 6 }}>
                    P{page.pageNumber} · {page.pageType || '—'}
                  </div>
                  <h4 style={{ margin: '4px 0 10px', fontSize: 17, fontWeight: 700, color: template?.accentColor || 'inherit', lineHeight: 1.4 }}>
                    {page.title || '（未命名）'}
                  </h4>
                  {page.subtitle ? (
                    <div style={{ fontSize: 13, color: 'inherit', marginBottom: 8 }}>{page.subtitle}</div>
                  ) : null}
                  {keyPoints.length > 0 ? (
                    <ul style={{ margin: '6px 0 0', paddingLeft: 20, fontSize: 14, lineHeight: 1.7, color: 'inherit' }}>
                      {keyPoints.map((kp, i) => <li key={i}>{kp}</li>)}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </div>
        </PreviewFullscreen>
      ) : null}
    </div>
  );
}
