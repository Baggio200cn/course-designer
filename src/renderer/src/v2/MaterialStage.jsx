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
import NumInput from './NumInput';   // 2026-08-06：统一数字输入（禁滚轮改值 / 无 stepper）
import AssistantStatusAvatar from './AssistantStatusAvatar';
// 2026-08-07：文件读取/自动打标的**唯一实现**。此前 ⓪ 阶段是独立副本，
//   建课弹窗补了 xlsx/html 支持它却没跟上 → 老师在备课空间传 .xlsx/.html 直接失败。
import { ingestFiles, expandDataTransfer, IMG_EXT } from './file-ingest';
// 2026-08-08：建课弹窗瘦身后，课程基本信息（学校预设/字段/AI 回填）落到这里
import BasicInfoPanel from './BasicInfoPanel';
// 2026-08-08 画布式备课空间（方案A）：右栏课程库"档案柜"，只陈列成品，不收上传
import CourseLibraryShelf from './CourseLibraryShelf';
import CourseBasisPanel from './CourseBasisPanel';
import KnowledgePanel from './KnowledgePanel';   // 2026-08-21 本体 v2 一期：知识层
import { mergeMaterialDraft } from './material-draft-merge.mjs';
import MaterialUnderstandingPanel from './MaterialUnderstandingPanel';
import MaterialImprovementPanel from './MaterialImprovementPanel';
import WebMaterialIntake from './WebMaterialIntake';
import PreparationHandoffPanel from './PreparationHandoffPanel';
import MaterialIntakeAuditConversation from './MaterialIntakeAuditConversation';
import TeacherConversationWorkspace from './TeacherConversationWorkspace';
import MaterialOriginalDialog from './MaterialOriginalDialog';

const MATERIAL_KINDS = ['课程标准', '人才培养方案', '专业教学进程表', '国家专业教学标准', '教材原文', '教材目录', '其他'];

/**
 * 2026-08-07 教师备课空间：素材按**用途**打标签，可多选。
 *
 * 老师原话：「把课程资料准备环节改成"教师备课空间"，老师可以把自己电脑桌面的相关素材
 *   文件全部放进来，不限于教学进度环节的需求……其实就在真实工作流开始前，素材库已经建立起来」
 *
 * 为什么是标签不是分类：一份教材原文，讲稿用它讲深、课件用它找案例、报告用它写依据。
 * 标签决定"哪个阶段优先检索它"，但不禁止其他阶段用——这才是"每个环节都能自动调用素材库"。
 * 与后端 material-library.service.js 的 PURPOSE_TAGS 一一对应，改一处必须同步另一处。
 */
const PURPOSE_TAGS = [
  { key: 'boundary', label: '定边界', hint: '课标/人培方案/进程表/课程结构表 —— 决定讲什么、几节、多少学时' },
  { key: 'content', label: '讲内容', hint: '教材原文/参考书/实训指导书 —— 讲稿"讲深"的依据' },
  { key: 'example', label: '举例子', hint: '行业案例/数据报告/优秀作品 —— 课件和讲稿里的真实案例' },
  { key: 'style', label: '学样式', hint: '优秀课件/往期教案 —— 只取形式不取内容' },
  { key: 'outcome', label: '报成效', hint: '实施数据/学生作品/评价记录 —— 教学实施报告的成效依据' },
];
const STAGE_CN = {
  material: '⓪备课空间', schedule: '①进度表', design: '②教学设计', ppt: '③教学课件',
  lecture: '④课堂讲稿', quiz: '⑤在线测验', homework: '⑥课后作业', video: '⑦微课', report: '⑧教学报告',
};

const KIND_HINT = {
  '课程标准': '章节结构 / 篇名 / 章节学时的第一权威',
  '国家专业教学标准': '课程定位、总学时、职业面向',
  '人才培养方案': '本课在专业中的位置、先修/后续课程',
  '专业教学进程表': '开课学期、周学时、与其他课的时序',
  '教材目录': '补充参考',
  '其他': '补充参考',
};

// 2026-08-21 老师「学时改变不了 / 可以编辑但有延时」：章节骨架表每格直接受控于 700+ 行大组件顶层状态，
//   每敲一键全量重渲染（与讲稿基础信息、报告实施数据同一病根）。行级小组件：键入本地化，失焦提交；
//   外部整体刷新（重新提取骨架）时按 committedRef 比对自动重置本地草稿。
const ChapterRow = React.memo(function ChapterRow({ index, chapter, suspect, low, onPatch }) {
  const [draft, setDraft] = useState({ no: chapter.no || '', title: chapter.title || '', hours: chapter.hours ?? '' });
  const committedRef = React.useRef({ no: chapter.no || '', title: chapter.title || '', hours: chapter.hours ?? '' });
  useEffect(() => {
    const incoming = { no: chapter.no || '', title: chapter.title || '', hours: chapter.hours ?? '' };
    const c = committedRef.current;
    if (incoming.no !== c.no || incoming.title !== c.title || String(incoming.hours) !== String(c.hours)) {
      committedRef.current = incoming; setDraft(incoming);   // 外部改写（AI 重提取/载入）→ 跟随
    }
  }, [chapter.no, chapter.title, chapter.hours]);
  const commit = (field) => {
    const v = draft[field];
    committedRef.current = { ...committedRef.current, [field]: v };
    if (field === 'hours') onPatch(index, 'hours', v === '' ? null : Number(v));
    else onPatch(index, field, v);
  };
  return (
    <tr style={suspect ? { background: '#fffbeb' } : undefined}>
      <td><input value={draft.no} style={{ width: 50 }} onChange={(e) => setDraft((d) => ({ ...d, no: e.target.value }))} onBlur={() => commit('no')} /></td>
      <td>
        <input
          value={draft.title}
          style={{ width: '100%', border: suspect ? '1px solid #f59e0b' : undefined }}
          placeholder="素材里没读到篇名——请按课标补填"
          onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
          onBlur={() => commit('title')}
        />
        {suspect ? <span style={{ fontSize: 11, color: '#b45309' }}>⚠ 原文中未找到，疑似 AI 自拟</span> : null}
      </td>
      <td onBlurCapture={() => commit('hours')}>
        <NumInput value={draft.hours} style={{ width: 64 }} allowDecimal onChange={(v) => setDraft((d) => ({ ...d, hours: v }))} />
      </td>
      <td style={{ fontSize: 11, color: '#64748b' }}>
        {chapter._evidence?.quote
          ? <span title={chapter._evidence.quote}>「{String(chapter._evidence.quote).slice(0, 28)}…」<br />—— {chapter._evidence.sourceKind}{low ? ' · 低置信' : ''}</span>
          : <span style={{ color: '#b45309' }}>无出处（老师手填或 AI 未给）</span>}
      </td>
    </tr>
  );
});

export default function MaterialStage({
  selectedNotebookId,
  api,
  assistantStatus,
  busy,
  courseName = '',
  onContextConfirmed,
  onOpenAffected,
  onOpenBlueprint,
  conversation = false,
}) {
  const [materials, setMaterials] = useState([]);
  const [preparationStep, setPreparationStep] = useState('add');

  const [preparationGoal, setPreparationGoal] = useState(null);
  const [webIntakeOpen, setWebIntakeOpen] = useState(false);
  const [previewMaterialId, setPreviewMaterialId] = useState(null);
  const [sourceFocus, setSourceFocus] = useState(null);
  const [savedUnderstanding, setSavedUnderstanding] = useState(null);
  const [materialVersions, setMaterialVersions] = useState([]);
  const [versionMessage, setVersionMessage] = useState('');
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [classificationRequest, setClassificationRequest] = useState('请按资料实际内容区分讲内容、举例、定边界和学样式；只在有明确依据时关联课次。');
  const [classificationDraft, setClassificationDraft] = useState(null);
  const [classificationBusy, setClassificationBusy] = useState(false);
  const [classificationMessage, setClassificationMessage] = useState('');
  const [classificationIds, setClassificationIds] = useState(null);
  const selectedClassificationIds = (classificationIds || materials.map(m => m.id)).filter(id => materials.some(m => m.id === id));
  const understandingSupported = typeof api?.draftMaterialUnderstandingV2 === 'function'
    && typeof api?.adoptMaterialUnderstandingV2 === 'function';
  const versionRequest = React.useRef(0);
  useEffect(() => {
    ++versionRequest.current;
    setPreparationStep('add'); setPreparationGoal(null); setWebIntakeOpen(false); setPreviewMaterialId(null); setMaterialVersions([]); setVersionMessage(''); setLoadingVersions(false);
    setClassificationDraft(null); setClassificationMessage(''); setClassificationBusy(false); setClassificationIds(null);
    setSourceFocus(null); setSavedUnderstanding(null);
    return () => { ++versionRequest.current; };
  }, [selectedNotebookId]);
  useEffect(() => {
    if (preparationGoal == null && materials.length) setPreparationGoal(materials.some(item => item.materialUnderstanding?.outputKind === 'lecture'
      || /讲稿|讲课稿|讲演稿|课堂讲述/.test(item.fileName || '') || /讲稿正文/.test(String(item.text || '').slice(0, 1600))) ? 'improve' : 'organize');
  }, [materials, preparationGoal]);
  const materialSession = React.useRef(null);
  const materialDraft = React.useRef([]);
  const [saveFailed, setSaveFailed] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [basisRefreshKey, setBasisRefreshKey] = useState(0);
  // 2026-08-07：素材库体检——开工前就告诉老师哪个阶段会缺料
  const [libAudit, setLibAudit] = useState(null);
  // 2026-08-07 课程骨架（老师拍板的一等产物）：确定性提取 → 看图确认 → 落库为最高锚
  const [skeleton, setSkeleton] = useState(null);
  const [skeletonSvg, setSkeletonSvg] = useState('');
  const [skeletonBusy, setSkeletonBusy] = useState(false);
  const [skeletonConfirmed, setSkeletonConfirmed] = useState('');   // 确认后的落盘路径提示

  const buildSkeleton = async () => {
    if (!selectedNotebookId || typeof api?.buildCourseSkeletonV2 !== 'function') return;
    setSkeletonBusy(true); setSkeletonConfirmed('');
    try {
      const r = await api.buildCourseSkeletonV2({ notebookId: selectedNotebookId });
      if (!r?.success) { window.alert('提取失败：' + (r?.error || '未知')); return; }
      setSkeleton(r.data.skeleton);
      setSkeletonSvg(r.data.svg || '');
    } finally { setSkeletonBusy(false); }
  };

  const confirmSkeleton = async () => {
    if (!skeleton) return;
    const r = await api.confirmCourseSkeletonV2({ notebookId: selectedNotebookId, skeleton, svg: skeletonSvg });
    if (!r?.success) { window.alert('确认失败：' + (r?.error || '未知')); return; }
    // PNG 优先展示（老师双击就能看；SVG 是留给系统的源文件）
    setSkeletonConfirmed(r.data.pngPath || r.data.svgPath || '已确认');
  };
  // 2026-08-08 老师反馈「骨架图不能预览」之应用内部分：36 次课的长图挤在
  //   520px 高的小窗里只能一点点滚。加全屏放大查看。
  const [skeletonZoom, setSkeletonZoom] = useState(false);
  const refreshLibAudit = React.useCallback(async () => {
    if (!selectedNotebookId || typeof api?.auditMaterialLibraryV2 !== 'function') return;
    const r = await api.auditMaterialLibraryV2({ notebookId: selectedNotebookId });
    if (r?.success) setLibAudit(r.data.report);
  }, [selectedNotebookId, api]);
  useEffect(() => { refreshLibAudit(); }, [refreshLibAudit, materials.length]);
  const [context, setContext] = useState(null);
  const [artifactId, setArtifactId] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [anchorCheck, setAnchorCheck] = useState(null);
  const [extracting, setExtracting] = useState(false);
  // 2026-08-25 F3 进度真实化：提取中的已用秒数（每秒 +1；开始/结束时清零）
  const [extractSec, setExtractSec] = useState(0);
  useEffect(() => {
    if (!extracting) { setExtractSec(0); return undefined; }
    const t = setInterval(() => setExtractSec((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [extracting]);
  // 预计时长：按素材总字数动态估算。标定点=真实 trace（2026-08-24：31,591 字 → 64.1s）。
  // 输出档案体量基本固定（≈25s 底座），读料时间随字数线性；夹在 [20,150s] 防极端值唬人。
  const extractEta = Math.min(150, Math.max(20, Math.round(25 + (materials.reduce((sum, m) => sum + (Number(m.chars) || 0), 0) / 1000) * 1.2)));
  const [uploading, setUploading] = useState(false);
  const [dirty, setDirty] = useState(false);

  // ── 载入已有状态 ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!selectedNotebookId || typeof api?.getCourseContextV2 !== 'function') return;
    const session = { active: true, fingerprint: null, base: [], queue: Promise.resolve(), pending: 0, failed: false };
    materialSession.current = session;
    setSaveFailed(false); setIngestTip('');
    const load = async () => {
      try {
        const r = await api.getCourseContextV2({ notebookId: selectedNotebookId });
        if (session.active && !session.pending && !session.failed && r?.success) {
          session.fingerprint = r.data.materialsFingerprint;
          session.base = Array.isArray(r.data.materials) ? r.data.materials : [];
          materialDraft.current = session.base;
          setMaterials(session.base);
          setBasisRefreshKey(v => v + 1);
          setContext(r.data.context || null);
          setArtifactId(r.data.artifactId || null);
          setConfirmed(Boolean(r.data.confirmed));
          setSavedUnderstanding(r.data.materialUnderstanding || null);
        }
      } catch (_) { /* 静默：第 0 阶段可跳过，读不到不该打断老师 */ }
    };
    load();
    const onChange = event => {
      if (Number(event.detail?.notebookId) !== Number(selectedNotebookId)) return;
      if (session.pending || session.failed) {
        setIngestTip('⚠ 素材池有新引用。本页修改尚未完成保存，请保留修改后重新载入核对，避免覆盖。');
      } else { session.fingerprint = null; load(); }
    };
    window.addEventListener('yuke:course-materials-changed', onChange);
    return () => { session.active = false; window.removeEventListener('yuke:course-materials-changed', onChange); };
  }, [selectedNotebookId, api]);

  const persistMaterials = async (next, constraints = {}) => {
    materialDraft.current = next;
    setMaterials(next);
    const session = materialSession.current;
    if (!session?.active || !session.fingerprint || session.failed) {
      setIngestTip('⚠ 素材尚未载入或上次保存失败。本页修改仍保留，请先保留修改并重新载入最新素材后合并。');
      if (session?.active) { session.failed = true; setSaveFailed(true); }
      return false;
    }
    if (typeof api?.saveCourseMaterialsV2 === 'function') {
      // 2026-08-08：保存失败必须大声说（此前静默吞掉——素材丢了下游全是 AI 瞎编，
      //   而老师毫不知情。courseMaterials 白名单事故就是这么漏到生产的）。
      session.pending++;
      const save = async () => {
      try {
        if (!session.active || session.failed) return false;
        const r = await api.saveCourseMaterialsV2({ notebookId: selectedNotebookId, materials: next, expectedFingerprint: session.fingerprint, ...constraints });
        if (!r?.success) {
          session.failed = true;
          if (!session.active) return false;
          setSaveFailed(true);
          setIngestTip(`⚠ 素材尚未保存：${r?.error || '未知'}。本页草稿仍保留，请使用下方恢复操作，暂勿关闭页面。`);
          return false;
        } else {
          session.fingerprint = r.data.materialsFingerprint;
          session.base = next;
          if (session.active) setBasisRefreshKey(v => v + 1);
          return true;
        }
      } catch (e) {
        session.failed = true;
        if (session.active) { setSaveFailed(true); setIngestTip(`⚠ 素材没保存成功：${e?.message || e}——请保留本页修改，使用下方恢复操作。`); }
        return false;
      } finally { session.pending--; }
      };
      session.queue = session.queue.then(save);
      return await session.queue;
    }
    setSaveFailed(true);
    setIngestTip('⚠ 当前页面没有可用的素材保存接口，请先下载本页副本。');
    return false;
  };

  const recoverMaterials = async (reloadOnly = false) => {
    const session = materialSession.current;
    if (!session?.active || recovering) return;
    if (reloadOnly && !window.confirm('请先下载并检查本页未保存的素材副本。重新载入会用服务器内容替换本页草稿，是否继续？')) return;
    setRecovering(true);
    try {
      await session.queue;
      const r = await api.getCourseContextV2({ notebookId: selectedNotebookId });
      if (!session.active) return;
      if (!r?.success || !r.data.materialsFingerprint) throw new Error(r?.error || '未能读取最新素材');
      const remote = r.data.materials || [];
      const merged = reloadOnly ? { materials: remote, conflicts: [] } : mergeMaterialDraft(session.base, materialDraft.current, remote);
      if (merged.conflicts.length) {
        setIngestTip(`⚠ 以下素材在两处都有修改，未覆盖任何一方：${merged.conflicts.join('、')}。请下载本页副本，再重新载入服务器素材逐项核对。`);
        return;
      }
      session.fingerprint = r.data.materialsFingerprint;
      session.base = remote; session.failed = false; setSaveFailed(false);
      if (reloadOnly) {
        materialDraft.current = remote; setMaterials(remote); setBasisRefreshKey(v => v + 1);
        setIngestTip('已载入服务器最新素材。下载的副本可用于找回尚未保存的修改。');
      } else if (await persistMaterials(merged.materials)) setIngestTip('✅ 本页修改与服务器新增素材已合并保存。');
    } catch (error) {
      if (session.active) { session.failed = true; setSaveFailed(true); setIngestTip(`⚠ 恢复未完成：${error.message}。本页草稿仍保留。`); }
    } finally { if (session.active) setRecovering(false); }
  };

  const downloadMaterialDraft = () => {
    const content = ['# 未保存的备课素材副本', '此文件保留本页素材正文及用途，供恢复时逐项核对；不代表已保存到服务器。',
      ...materialDraft.current.map(m => `## ${m.fileName || '未命名素材'}\n\n编号：${m.id || '缺失'}\n\n类型：${m.kind || ''}\n\n用途：${(m.purposes || m.tags || []).join('、')}\n\n来源：${m.sourcePath || ''}\n\n${m.text || ''}`)].join('\n\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `备课素材未保存副本-${selectedNotebookId}.md`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // ── 上传 ────────────────────────────────────────────────────────────────
  const [ingestTip, setIngestTip] = useState('');
  // 方案A 拖放：dragDepth 计数防止子元素 dragleave 造成高亮闪烁
  const [dragging, setDragging] = useState(false);
  const dragDepth = React.useRef(0);

  /**
   * runIngest — 上传的唯一收口（文件选择框、文件夹选择框、整页拖放三个入口共用）。
   * 去重：同名且字数相同的素材不重复入池（老师"随时回来补料"会反复拖同一个文件夹）。
   */
  const runIngest = async (files, { skippedImages = [] } = {}) => {
    if (!files.length && !skippedImages.length) return;
    setUploading(true);
    setIngestTip('');
    const session = materialSession.current;
    try {
      const { added, failed } = await ingestFiles(files, api, {
        onProgress: ({ index, total, name }) => { if (session?.active) setIngestTip(`正在读取 ${index + 1}/${total}：${name}`); },
      });
      if (!session?.active) return;
      const materials = materialDraft.current;
      // 2026-08-27 B7：去重升级 hash 语义——同名同 hash 跳过；同名异 hash=老师更新了
      //   材料 → 用新版替换池中旧版，并明示"此前基于旧版生成的产物不会自动更新"
      const hashKey = (m) => `${m.fileName}|${m.contentHash || m.chars}`;
      const seen = new Set(materials.map(hashKey));
      const byName = new Map(materials.map((m) => [m.fileName, m]));
      const fresh = []; const updated = [];
      for (const x of added) {
        if (seen.has(hashKey(x))) continue;                       // 完全相同 → 跳过
        if (byName.has(x.fileName)) updated.push(x); else fresh.push(x);   // 同名内容变了 → 更新
      }
      const dupN = added.length - fresh.length - updated.length;
      if (fresh.length || updated.length) {
        const updNames = new Set(updated.map((x) => x.fileName));
        const next = materials.filter((m) => !updNames.has(m.fileName)).concat(fresh, updated);
        if (!(await persistMaterials(next))) return;
      }
      const autoN = fresh.filter((x) => x.autoTagged).length;
      const lines = [];
      if (fresh.length) lines.push(`✅ 已放入素材池 ${fresh.length} 份（其中 ${autoN} 份已有用途建议，可与助手核对）`);
      if (updated.length) lines.push(`🔄 ${updated.length} 份同名素材内容有变化，已替换为新版：${updated.map((x) => x.fileName).slice(0, 3).join('、')}${updated.length > 3 ? ' …' : ''}`);
      if (updated.length) lines.push('   ⚠ 此前基于旧版素材生成的产物不会自动更新——需要的话到对应环节重新生成');
      if (dupN) lines.push(`○ ${dupN} 份和池里已有的内容相同，跳过`);
      if (skippedImages.length) {
        // 拍板过的方案A（图片）：文件夹批量不做 OCR，列出名单，需要哪张单独拖那张
        lines.push(`🖼 文件夹里的 ${skippedImages.length} 张图片未读取（批量不识图）：${skippedImages.slice(0, 4).join('、')}${skippedImages.length > 4 ? ' …' : ''}`);
        lines.push('   需要哪张图，把那一张单独拖进来即可（单张会做文字识别）');
      }
      if (failed.length) {
        if (typeof api?.recordMaterialIntakeFailuresV2 === 'function') {
          try {
            const recorded = await api.recordMaterialIntakeFailuresV2({ notebookId: selectedNotebookId, failures: failed });
            if (!recorded?.success) lines.push('解析问题尚未保存到助手记录，请保留本页提示。');
          } catch {
            lines.push('解析问题尚未保存到助手记录，请保留本页提示。');
          }
        }
        // 整批不中断：失败的逐条列出来，老师一眼知道哪几份没进来、为什么
        lines.push(`⚠ ${failed.length} 份没能读入：`);
        failed.slice(0, 6).forEach((f) => lines.push(`   · ${f.error}`));
        if (failed.length > 6) lines.push(`   · …其余 ${failed.length - 6} 份`);
      }
      setIngestTip(lines.join(String.fromCharCode(10)));
    } finally { setUploading(false); }
  };

  // 2026-08-27 B3（老师反馈 F2）：上传链接——H13 走 web-extractor 单一咽喉抓正文，
  //   组装成与文件上传同构的素材对象，进 persistMaterials 同一收口（去重规则一致）。
  const ingestUrl = async () => {
    if (typeof api?.normalizeWebMaterialV2 === 'function') { setWebIntakeOpen(true); return; }
    const url = window.prompt('粘贴网页链接（课程标准、教学资源页、行业文章等）：', 'https://');
    if (!url || !/^https?:\/\//i.test(url.trim())) { if (url) window.alert('链接要以 http:// 或 https:// 开头'); return; }
    setUploading(true);
    setIngestTip('正在抓取网页正文…（复杂页面可能要 10-30 秒）');
    const session = materialSession.current;
    try {
      const r = await api.fetchUrlContent(url.trim());
      if (!session?.active) return;
      const materials = materialDraft.current;
      // 2026-08-27 F35：通道返回包在 data 里（{success, data:{text,title,...}}）——
      //   B3 首版读顶层 r.text 永远 undefined，后端抓到了前端却报"没有正文"（老师实测）。
      const d = (r && r.data) || r || {};
      if (!r?.success || !String(d.text || '').trim()) {
        setIngestTip(`⚠ 链接抓取失败：${r?.error || '页面没有可提取的正文'}——需要登录的页面抓不到，可把内容复制存成 Word 再上传`);
        return;
      }
      const text = String(d.text).slice(0, 60000);
      const name = String(d.title || '').trim() || url.replace(/^https?:\/\//, '').slice(0, 60);
      const seen = new Set(materials.map((m) => `${m.fileName}|${m.chars}`));
      if (seen.has(`${name}|${text.length}`)) { setIngestTip('○ 这个链接的内容和池里已有素材相同，跳过'); return; }
      const item = {
        id: `m_${Date.now()}_url`,
        fileName: name,
        relPath: '',
        sourcePath: url.trim(),   // 血缘：来源就是 URL
        parserVersion: 'web-extractor',
        kind: 'reference',
        tags: ['网页链接'],
        autoTagged: true,
        text,
        chars: text.length,
        uploadedAt: new Date().toISOString(),
      };
      if (!(await persistMaterials([...materials, item]))) return;
      setIngestTip(`✅ 已抓取入池：「${name}」（${text.length.toLocaleString()} 字）——请与助手核对用途`);
    } catch (e) {
      setIngestTip(`⚠ 链接抓取异常：${e?.message || e}`);
    } finally { setUploading(false); }
  };

  const onPick = async (e) => {
    let files = Array.from(e.target.files || []);
    e.target.value = '';
    // 文件夹选择框（webkitdirectory）与拖文件夹同规则：批量跳过图片
    const skippedImages = files
      .filter((f) => f.webkitRelativePath && IMG_EXT.includes((f.name.split('.').pop() || '').toLowerCase()))
      .map((f) => f.name);
    if (skippedImages.length) files = files.filter((f) => !skippedImages.includes(f.name));
    await runIngest(files, { skippedImages });
  };

  // ── 方案A：整页都是投放区，丢到哪都进素材池 ─────────────────────────────
  const onDragEnter = (e) => { e.preventDefault(); dragDepth.current += 1; setDragging(true); };
  const onDragOver = (e) => { e.preventDefault(); };
  const onDragLeave = (e) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = async (e) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const { files, skippedImages } = await expandDataTransfer(e.dataTransfer);
    await runIngest(files, { skippedImages });
  };

  // ── 抽取 ────────────────────────────────────────────────────────────────
  const onExtract = async () => {
    if (saveFailed || uploading || materialSession.current?.pending) { window.alert('请先等资料保存完成，再整理课程依据。'); return; }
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

  /** 通用补填：支持 'theoryHours' / 'assessment.passLine' / 'courseResources.textbook' 这类路径 */
  const patchField = (pathStr, value) => {
    setContext((prev) => {
      if (!prev) return prev;
      const next = { ...prev };
      const keys = String(pathStr).split('.');
      let cur = next;
      for (let i = 0; i < keys.length - 1; i++) {
        cur[keys[i]] = { ...(cur[keys[i]] || {}) };
        cur = cur[keys[i]];
      }
      cur[keys[keys.length - 1]] = value;
      return next;
    });
    setDirty(true);
  };

  /** 考核权重：老师按「项目=百分比」逐行填，解析成 weights 对象 */
  const patchWeights = (text) => {
    const w = {};
    String(text || '').split(/[\r\n,，、]/).forEach((line) => {
      const m = line.match(/^\s*(.+?)\s*[=:：]\s*(\d+)\s*%?\s*$/);
      if (m) w[m[1].trim()] = Number(m[2]);
    });
    patchField('assessment.weights', w);
  };

  const onSave = async () => {
    if (!artifactId || !context) return;
    const r = await api.saveCourseContextV2({ artifactId, context });
    if (r?.success) { setDirty(false); setConfirmed(false); }
    else window.alert(`保存失败：${r?.error || '未知'}`);
  };

  const onConfirm = async () => {
    if (saveFailed || materialSession.current?.pending) { window.alert('资料尚未保存完成，请先处理资料保存。'); return; }
    if (!artifactId) return;
    if (dirty) { window.alert('有未保存的修改，请先点「保存校对结果」'); return; }
    const r = await api.confirmCourseContextV2({ artifactId, notebookId: selectedNotebookId });
    if (r?.success) {
      setConfirmed(true);
      // 2026-08-25 F4：确认后**不再自动跳转**——知识层三步就在本页下方，跳走等于劝老师跳过它。
      // 跳转改由下方引导条的按钮显式触发（onContextConfirmed 语义不变，只是换了触发者）。
    } else window.alert(`确认失败：${r?.error || '未知'}`);
  };

  const draftClassification = async () => {
    const session = materialSession.current;
    if (!session?.active || session.pending || session.failed || !session.fingerprint) {
      setClassificationMessage('请先等待资料保存完成，再请助手归类。'); return;
    }
    if (typeof api?.draftMaterialClassificationV2 !== 'function') {
      setClassificationMessage('当前服务尚未提供对话归类，请更新服务后使用；也可以直接点选下方用途。'); return;
    }
    if (!selectedClassificationIds.length) { setClassificationMessage('请至少选择一份资料。'); return; }
    setClassificationBusy(true); setClassificationMessage(''); setClassificationDraft(null);
    const fingerprint = session.fingerprint;
    try {
      const suggestions = [];
      let scheduleFingerprint;
      const totalBatches = Math.ceil(selectedClassificationIds.length / 20);
      for (let offset = 0; offset < selectedClassificationIds.length; offset += 20) {
        if (!session.active) return;
        if (session.fingerprint !== fingerprint || session.pending || session.failed) throw new Error('资料已发生变化，请重新起草归类建议。');
        setClassificationMessage(`正在归类第 ${Math.floor(offset / 20) + 1}/${totalBatches} 批资料，全部完成后再核对采用。`);
        const ids = selectedClassificationIds.slice(offset, offset + 20);
        const r = await api.draftMaterialClassificationV2({ notebookId: selectedNotebookId,
          materialIds: ids, request: classificationRequest, expectedFingerprint: fingerprint });
        if (!session.active) return;
        if (!r?.success) throw new Error(r?.error || '归类草稿未生成；本轮未采用任何建议');
        if (session.fingerprint !== fingerprint || session.pending || session.failed || r.data.expectedFingerprint !== fingerprint) throw new Error('资料已发生变化，请重新起草归类建议。');
        if (typeof r.data.scheduleFingerprint !== 'string' || (scheduleFingerprint && r.data.scheduleFingerprint !== scheduleFingerprint)) throw new Error('课表已发生变化，请重新起草归类建议。');
        scheduleFingerprint = r.data.scheduleFingerprint;
        if (!Array.isArray(r.data.suggestions) || r.data.suggestions.length !== ids.length || new Set(r.data.suggestions.map(s => String(s.materialId))).size !== ids.length || r.data.suggestions.some(s => !ids.some(id => String(id) === String(s.materialId)))) throw new Error('归类结果与选中的资料不一致，请重试；本轮未采用任何建议。');
        suggestions.push(...r.data.suggestions);
      }
      setClassificationDraft({ expectedFingerprint: fingerprint, scheduleFingerprint, suggestions });
      setClassificationMessage('助手已起草。请查看每份资料的理由，采用后才保存用途，资料正文不变。');
    } catch (error) { if (session.active) setClassificationMessage(error.message); }
    finally { if (session.active) setClassificationBusy(false); }
  };
  const adoptClassification = async () => {
    const session = materialSession.current;
    if (!classificationDraft || !session?.active) return;
    if (session.pending || session.failed || session.fingerprint !== classificationDraft.expectedFingerprint) {
      setClassificationDraft(null); setClassificationMessage('资料已发生变化，请重新起草；未保存旧建议。'); return;
    }
    const suggestions = new Map(classificationDraft.suggestions.map(s => [String(s.materialId), s]));
    const next = materialDraft.current.map(m => {
      const suggestion = suggestions.get(String(m.id));
      return suggestion ? { ...m, tags: suggestion.purposes, lessonScope: suggestion.lessonScope, autoTagged: false } : m;
    });
    setClassificationBusy(true);
    try {
      if (await persistMaterials(next, { expectedScheduleFingerprint: classificationDraft.scheduleFingerprint })) {
        if (session.active) { setClassificationDraft(null); setClassificationMessage('已保存归类用途。请继续确认课程依据。'); }
      }
    } finally { if (session.active) setClassificationBusy(false); }
  };

  const loadMaterialVersions = async () => {
    const ticket = ++versionRequest.current;
    setLoadingVersions(true); setVersionMessage('');
    try {
      const r = await api.getCourseContextV2({ notebookId: selectedNotebookId, includeMaterialVersions: true });
      if (ticket !== versionRequest.current) return;
      if (!r?.success) throw new Error(r?.error || '读取失败');
      setMaterialVersions(Array.isArray(r.data.materialVersions) ? r.data.materialVersions : []);
      if (!r.data.materialVersions?.length) setVersionMessage('尚无已保存的历史版本；后续资料保存时将保留版本。');
    } catch (error) { if (ticket === versionRequest.current) setVersionMessage(`历史版本未读取：${error.message}`); }
    finally { if (ticket === versionRequest.current) setLoadingVersions(false); }
  };
  const restoreMaterialVersion = async (record) => {
    const session = materialSession.current;
    if (!record.material || !session?.active || session.pending || session.failed) {
      setVersionMessage('请等待资料保存完成，或先恢复未保存的资料，再恢复历史版本。'); return;
    }
    if (!window.confirm(`将「${record.material.fileName || '这份资料'}」恢复为当前资料？历史版本仍会保留。`)) return;
    const next = materialDraft.current.filter(m => (m.id != null ? `id:${m.id}` : `legacy-name:${m.fileName || m.name || ''}`) !== record.key);
    if (await persistMaterials([...next, record.material])) {
      if (session.active) { setVersionMessage('资料已恢复并保存，请检查依据变化。'); await loadMaterialVersions(); }
    }
  };

  const unverifiedTitles = new Set((anchorCheck?.unverified || []).map((u) => u.title));
  const totalChars = materials.reduce((a, b) => a + (b.chars || 0), 0);
  const refreshAfterUnderstanding = async () => {
    const session = materialSession.current;
    const result = await api.getCourseContextV2({ notebookId: selectedNotebookId });
    if (!session?.active) return;
    if (!result?.success || !result.data?.materialsFingerprint) throw new Error('安排已提交，但最新资料尚未读回，请保留页面并刷新核对。');
    session.fingerprint = result.data.materialsFingerprint;
    session.base = result.data.materials || [];
    materialDraft.current = session.base;
    setMaterials(session.base);
    setSavedUnderstanding(result.data.materialUnderstanding || null);
    setBasisRefreshKey(value => value + 1);
  };

  const renderTools=()=>(<div className="v48-below">
      <div
        className="v2-stage-center"
        style={{
          flex: 1, minWidth: 0,
          ...(dragging ? { outline: '2px dashed #2563EB', outlineOffset: 4, borderRadius: 8 } : {}),
        }}
      >
        {dragging ? (
          <div style={{
            padding: '10px 14px', marginBottom: 10, borderRadius: 8, fontSize: 13,
            background: '#DBEAFE', border: '1px solid #93C5FD', color: '#1E40AF', fontWeight: 600,
          }}>
            🧺 松手即放入素材池（支持整个文件夹，自动分类打标）
          </div>
        ) : null}

        <div className="v2-panel">
{!conversation && <>
          <div className="v2-panel-head"><h3>备课资料</h3>{(!understandingSupported || !['classify', 'adopt'].includes(preparationStep)) && <AssistantStatusAvatar stage="material" status={assistantStatus} />}</div>
          <p>{understandingSupported ? '把资料交给备课助手。助手负责读懂、归类和课次配对，你只需核对证据、决定少数不明确的地方，再采用。' : '把资料放进来，核对它的用途，再确认课程依据。资料更新后，查看哪些成果需要复核。'}</p>
          <nav className="yk-material-steps" aria-label="备课资料步骤" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {[['add', '1 放入资料'], ['classify', understandingSupported ? '2 助手理解' : '2 核对用途'], ['adopt', understandingSupported ? '3 你的决定与采用' : '3 确认课程依据'], ['impact', '4 查看变化']].map(([key, label]) => (
              <button key={key} type="button" className={`v2-btn ${preparationStep === key ? 'v2-btn-primary' : ''}`} aria-current={preparationStep === key ? 'step' : undefined}
                style={preparationStep === key ? { background: '#24221F', color: '#FFFFFF', borderColor: '#24221F', fontWeight: 700 } : { color: '#302A22' }}
                onClick={() => setPreparationStep(key)}>{label}</button>
            ))}
          </nav>
          <p role="status" className="v2-hint">{materials.length} 份资料 · {understandingSupported ? '原文保留，由助手整理后再采用' : confirmed ? '课程依据已确认' : '课程依据待确认'}{saveFailed ? ' · 有资料尚未保存' : ''}</p>
</>}
          {(!conversation || preparationStep==='add') && typeof api?.getMaterialIntakeAuditV2 === 'function' && <MaterialIntakeAuditConversation notebookId={selectedNotebookId} api={api}
            fingerprint={materialSession.current?.fingerprint} settled={!uploading && !saveFailed && !materialSession.current?.pending}
            onChanged={refreshAfterUnderstanding} onOpenMaterial={citation => setSourceFocus(citation)}>
            {!conversation && materials.length > 0 && typeof api?.saveCourseContextV2 === 'function' &&
              <PreparationHandoffPanel key={selectedNotebookId + ":" + (artifactId || "")} api={api} notebookId={selectedNotebookId} initial={confirmed ? context?.preparationHandoff : null}
                fingerprint={materialSession.current?.fingerprint} onChanged={refreshAfterUnderstanding} onOpenBlueprint={onOpenBlueprint}
                disabled={uploading || saveFailed || Boolean(materialSession.current?.pending)} />}
          </MaterialIntakeAuditConversation>}

        </div>

        {understandingSupported && (!conversation || preparationStep==='improve') && <div hidden={conversation ? preparationStep !== 'improve' : !['classify', 'adopt'].includes(preparationStep)}>
          {typeof api?.planMaterialImprovementV2 === 'function' && <>
            <div hidden={conversation} role="group" aria-label="这次备课想做什么" style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
              <button className={`v2-btn ${preparationGoal === 'improve' ? 'v2-btn-primary' : ''}`} onClick={() => setPreparationGoal('improve')}>把讲稿讲明白</button>
{!conversation && <>              <button className={`v2-btn ${preparationGoal !== 'improve' ? 'v2-btn-primary' : ''}`} onClick={() => setPreparationGoal('organize')}>整理资料与用途</button></>}
            </div>
            <div hidden={preparationGoal !== 'improve'}><MaterialImprovementPanel notebookId={selectedNotebookId} api={api} materials={materials}
              fingerprint={materialSession.current?.fingerprint} onOpenMaterial={citation => setSourceFocus(citation)} disabled={saveFailed || uploading || Boolean(materialSession.current?.pending)} /></div>
          </>}
{!conversation && <>
          <div hidden={typeof api?.planMaterialImprovementV2 === 'function' && preparationGoal === 'improve'}>
          <MaterialUnderstandingPanel notebookId={selectedNotebookId} api={api} materials={materials}
            materialFingerprint={materialSession.current?.fingerprint} preparationStep={preparationStep}
            savedUnderstanding={savedUnderstanding} onOpenMaterial={citation => setSourceFocus(citation)}
            disabled={saveFailed || uploading || Boolean(materialSession.current?.pending)}
            onReview={() => setPreparationStep('adopt')} onAdopted={refreshAfterUnderstanding}
            onViewImpact={() => setPreparationStep('impact')} />
          </div>
</>}
        </div>}

{!conversation && <>
        <div hidden={preparationStep !== 'adopt'}>
        <details className="v2-panel"><summary>高级：核对课程骨架</summary>
        {/* 上传 */}
        {/* 2026-08-07 课程骨架：从素材确定性提取（零 AI），反向生成确认图。
            老师原话拍板"课程骨架做成正式产物（含反向生成确认图）"——
            看一张图核对篇章/次课/标题，比逐字段打勾快十倍；确认图还能直接贴进建设报告。 */}
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>🦴 课程骨架</h3>
            <span className="v2-hint">篇章 → 次课 → 标题，一图确认；确认后是进度表的最高锚</span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="v2-btn v2-btn-primary v2-btn-xs" onClick={buildSkeleton} disabled={skeletonBusy || !materials.length}>
              {skeletonBusy ? '⏳ 提取中…' : '🔍 从素材提取骨架（零 AI 调用）'}
            </button>
            {skeleton ? (
              <span className="v2-hint" style={{ fontSize: 12 }}>
                来源：{skeleton.source} · {skeleton.phases.length} 篇 · {skeleton.totalLessons} 次课
                {skeleton.totalHours ? ` · ${skeleton.totalHours} 学时` : ''}
              </span>
            ) : null}
          </div>
          {skeleton && skeleton.gaps?.length ? (
            <div style={{ marginTop: 8, padding: '6px 10px', background: '#FFF7ED', border: '1px solid #FDBA74', borderRadius: 6, fontSize: 12, color: '#9A3412' }}>
              {skeleton.gaps.map((g, i) => <div key={i}>⚠ {g}</div>)}
            </div>
          ) : null}
          {skeletonSvg ? (
            <>
              {/* SVG 由本地服务确定性拼接（esc 转义过），不含任何外部输入的可执行内容 */}
              <div style={{ marginTop: 10, border: '1px solid #E2E8F0', borderRadius: 8, overflow: 'auto', maxHeight: 520, background: '#fff' }}
                dangerouslySetInnerHTML={{ __html: skeletonSvg }} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="v2-btn v2-btn-xs" onClick={() => setSkeletonZoom(true)}>⛶ 放大查看</button>
                <button className="v2-btn v2-btn-primary" onClick={confirmSkeleton} disabled={!!skeletonConfirmed}>
                  {skeletonConfirmed ? '✓ 已确认' : '✅ 图没问题，确认骨架（存为 PNG 图片 + 落库）'}
                </button>
                <span className="v2-hint" style={{ fontSize: 12 }}>
                  {skeletonConfirmed
                    ? `确认图已存（双击即可查看）：${skeletonConfirmed}`
                    : '有错就去改素材（结构表/总览），改完重新提取——骨架永远以素材为准，不在这里手改'}
                </span>
              </div>
              {skeletonZoom ? (
                <div
                  onClick={() => setSkeletonZoom(false)}
                  style={{
                    position: 'fixed', inset: 0, zIndex: 99000, background: 'rgba(15,23,42,.85)',
                    overflow: 'auto', padding: 24, cursor: 'zoom-out',
                  }}
                >
                  <div style={{ position: 'sticky', top: 0, textAlign: 'right', marginBottom: 8 }}>
                    <button className="v2-btn" onClick={() => setSkeletonZoom(false)}>✕ 关闭（或点击任意处）</button>
                  </div>
                  {/* 2026-08-10 老师反馈#11「不能放大看」：SVG 自带固定宽度，光加全屏遮罩
                      图不会变大——强制 svg 撑满容器宽（92vw），真正放大 */}
                  <style>{'#skeleton-zoom-box svg{width:100% !important;height:auto !important;}'}</style>
                  <div id="skeleton-zoom-box"
                    style={{ background: '#fff', borderRadius: 8, padding: 12, width: 'min(1500px, 92vw)', margin: '0 auto' }}
                    dangerouslySetInnerHTML={{ __html: skeletonSvg }} />
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        </details>
        </div>
        <div hidden={preparationStep !== 'classify'}>
        {/* 2026-08-07 素材库体检：开工前就说清"哪个阶段会缺料"。
            老师实测踩到的正是这个——三份素材全是"定边界"类，进度表跑得准，
            一到讲稿就 0%，因为缺的是"讲内容"类，而系统以前不会提前说。 */}
        {libAudit && !understandingSupported ? (
          <div className="v2-panel" style={{ background: '#F8FAFC' }}>
            <div className="v2-panel-head">
              <h3>📦 备课空间体检</h3>
              <span className="v2-hint">{libAudit.total} 份 · {libAudit.totalChars} 字 · 零 AI 调用</span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '6px 0' }}>
              {(libAudit.coverage || []).map((c) => (
                <span key={c.key} title={c.hint} style={{
                  fontSize: 12, padding: '3px 10px', borderRadius: 12,
                  background: c.ok ? '#ECFDF5' : '#FEF2F2',
                  border: '1px solid ' + (c.ok ? '#6EE7B7' : '#FCA5A5'),
                  color: c.ok ? '#047857' : '#B91C1C',
                }}>{c.ok ? '✅' : '❌'} {c.label} {c.count} 份</span>
              ))}
            </div>
            <div style={{ fontSize: 12, color: '#475569', lineHeight: 1.9 }}>
              {(libAudit.stages || []).filter((x) => !x.ready).length === 0
                ? '✅ 所有环节的素材都齐了。'
                : (
                  <>
                    <div style={{ color: '#B45309', fontWeight: 600 }}>以下环节现在缺料，跑到那一步会"没依据可写"：</div>
                    {(libAudit.stages || []).filter((x) => !x.ready).map((x) => (
                      <div key={x.stage}>
                        · {STAGE_CN[x.stage] || x.stage} —— 缺
                        {x.missing.map((k) => (PURPOSE_TAGS.find((t) => t.key === k) || {}).label || k).join(' / ')}
                      </div>
                    ))}
                  </>
                )}
              {(libAudit.untagged || []).length ? (
                <div style={{ marginTop: 4, color: '#B45309' }}>
                  ⚠ {libAudit.untagged.length} 份未标注用途（系统只能按文件名猜）：{libAudit.untagged.slice(0, 3).join('、')}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        </div>
</>}
        <div hidden={!['add', 'classify'].includes(preparationStep)}>
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>{conversation ? "文件管理" : preparationStep === 'add' ? '放入课程资料' : understandingSupported ? '原始资料清单' : '核对每份资料的用途'}</h3>
            <span className="v2-hint">{materials.length ? `已有 ${materials.length} 份 · 共 ${totalChars} 字` : '把文件或整个文件夹拖到页面任意位置即可'}</span>
          </div>
          {/* 2026-08-07：不设 accept。老师原话「既然上传文件可以兼容所有，为什么上传时
              还有选一下'全文件'？」——带 accept 会把不在白名单的文件灰掉，老师得手动切
              "所有文件"才看得见自己的资料。不认识的格式在读取时给明确错误，而不是在
              选择时就把文件藏起来。 */}
          <div hidden={preparationStep !== 'add'} style={preparationStep === 'add' ? { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } : { display: 'none' }}>
            <label className="v2-btn v2-btn-primary" style={{ cursor: uploading ? 'wait' : 'pointer', margin: 0 }}>
              {uploading ? '正在解析…' : '📎 选择文件（可多选）'}
              <input type="file" multiple style={{ display: 'none' }} onChange={onPick} disabled={uploading} />
            </label>
            <label className="v2-btn" style={{ cursor: uploading ? 'wait' : 'pointer', margin: 0 }}>
              {uploading ? '正在解析…' : '📁 选择整个文件夹'}
              {/* webkitdirectory：选一个目录即递归拿到里面全部文件 */}
              <input type="file" multiple webkitdirectory="" directory=""
                style={{ display: 'none' }} onChange={onPick} disabled={uploading} />
            </label>
            <button className="v2-btn" style={{ margin: 0 }} disabled={uploading} onClick={ingestUrl}
              title="粘贴网页链接，抓取正文进素材池（需要登录的页面抓不到）">
              {uploading ? '正在解析…' : '🔗 上传链接'}
            </button>
            <span className="v2-hint" style={{ fontSize: 12 }}>
              把桌面上跟这门课有关的资料整个文件夹拖进来即可，系统会自动分类打标
            </span>
          </div>
          {webIntakeOpen && <WebMaterialIntake notebookId={selectedNotebookId} api={api} onSaved={refreshAfterUnderstanding} onClose={() => setWebIntakeOpen(false)} />}
          {ingestTip ? (
            <div style={{
              marginTop: 8, padding: '8px 10px', borderRadius: 6, fontSize: 12, lineHeight: 1.8,
              whiteSpace: 'pre-wrap',
              background: /没能读入|⚠/.test(ingestTip) ? '#FFFBEB' : '#F0FDF4',
              border: '1px solid ' + (/没能读入|⚠/.test(ingestTip) ? '#FDBA74' : '#6EE7B7'),
              color: /没能读入|⚠/.test(ingestTip) ? '#9A3412' : '#065F46',
            }}>{ingestTip}</div>
          ) : null}

          {saveFailed && <div role="group" aria-label="恢复未保存的素材" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <button className="v2-btn" disabled={recovering || uploading} onClick={() => recoverMaterials(false)}>合并最新素材并重试保存</button>
            <button className="v2-btn" onClick={downloadMaterialDraft}>下载本页素材副本</button>
            <button className="v2-btn" disabled={recovering || uploading} onClick={() => recoverMaterials(true)}>重新载入服务器素材</button>
          </div>}

          {!conversation && preparationStep === 'add' && <p>已放入 {materials.length} 份资料。{understandingSupported ? '下一步请助手阅读和配对；你不需要先逐份填写用途。' : '系统读取和保存后，请继续核对用途；上传不等于已采用为教学依据。'}</p>}
          <div hidden={preparationStep !== 'classify'}>
          <details open={!understandingSupported}>
          <summary>{conversation?"文件详情与来源":understandingSupported ? "按需查看原文，或手动调整资料用途" : "核对每份资料的用途"}</summary>
{!conversation && <>
          <div hidden={understandingSupported}>
          <p>先用课标定教学范围，再用教材讲知识，用案例帮助理解；样式参考只影响表现形式。用途可多选，资料正文保持原样。</p>
          <section aria-label="备课资料助手" style={{ padding: 16, border: '1px solid #D1D5DB', borderRadius: 12, marginBottom: 16 }}>
            <h4>🧺 和备课助手核对用途</h4>
            <p>已选 {selectedClassificationIds.length} 份资料。助手自动分批处理，全部完成后统一核对；可在下方取消不需要整理的资料。</p>
            <label htmlFor="material-classification-request">告诉助手怎么整理这些资料</label>
            <textarea id="material-classification-request" maxLength={4000} value={classificationRequest} onChange={e => setClassificationRequest(e.target.value)} style={{ width: '100%', minHeight: 80 }} />
            <button className="v2-btn v2-btn-primary" disabled={classificationBusy || saveFailed || !materials.length || !classificationRequest.trim()} onClick={draftClassification}>{classificationBusy ? '正在处理…' : '请助手起草归类建议'}</button>
            {classificationMessage && <p role="status">{classificationMessage}</p>}
            {classificationDraft && <div>
              {classificationDraft.suggestions.map(suggestion => <div key={suggestion.materialId} style={{ padding: '8px 0', borderTop: '1px solid #E2E8F0' }}>
                <strong>{materials.find(m => String(m.id) === String(suggestion.materialId))?.fileName || '资料'}</strong>
                <p>{suggestion.purposes.map(key => PURPOSE_TAGS.find(t => t.key === key)?.label || key).join('、')} · {suggestion.lessonScope?.length ? `第 ${suggestion.lessonScope.join('、')} 节` : '未限定课次'}</p>
                <p>{suggestion.reason}</p>
              </div>)}
              <button className="v2-btn v2-btn-primary" disabled={classificationBusy || saveFailed} onClick={adoptClassification}>核对无误，采用分类建议</button>
              <button className="v2-btn" disabled={classificationBusy} onClick={() => setClassificationDraft(null)}>暂不采用</button>
            </div>}
          </section>
          </div>
</>}
          {materials.length > 0 && (
            <ul style={{ margin: '10px 0 0', padding: 0, listStyle: 'none' }}>
              {materials.map((m) => (
                <li key={m.id} style={{ padding: '6px 0', fontSize: 13, borderTop: '1px dashed #E2E8F0' }}>
                  {/* 2026-08-08 老师反馈「想随时浏览加载了哪些素材」——此前文件名一直看不见：
                      全局 .v2-panel select { width:100% } 把类型下拉撑满整行，文件名被 flex
                      压到 0 宽（与"整列压塌"同类病）。文件名提为行首主体，下拉限定宽。 */}
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
{!conversation && <>
                    <input type="checkbox" style={{ width: 18, flex: '0 0 18px', margin: 0 }} aria-label={`选择${m.fileName}归类`} checked={selectedClassificationIds.includes(m.id)} onChange={e => {
                      const next = e.target.checked ? [...selectedClassificationIds, m.id] : selectedClassificationIds.filter(id => id !== m.id);
                      setClassificationIds(next); setClassificationDraft(null);
                    }} />
</>}
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600, color: '#1E293B' }} title={m.fileName}>
                      📄 {m.fileName}
                    </span>
                    <button className="v2-btn v2-btn-xs" onClick={() => setPreviewMaterialId(previewMaterialId === m.id ? null : m.id)}>查看原文</button>
                    <select value={m.kind} style={{ fontSize: 12, width: 150, flexShrink: 0 }}
                      onChange={(e) => persistMaterials(materials.map((x) => (x.id === m.id ? { ...x, kind: e.target.value } : x)))}>
                      {MATERIAL_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                    <span className="v2-hint" style={{ fontSize: 11, flexShrink: 0 }}>{m.chars} 字</span>
                    <button className="yk-mini-btn" style={{ flexShrink: 0 }}
                      onClick={() => {
                        if (!window.confirm(`把「${m.fileName}」移出素材池？\n（只影响后续生成，已生成的产物不变）`)) return;
                        persistMaterials(materials.filter((x) => x.id !== m.id));
                      }}>🗑 移除</button>
                  </div>
                  {previewMaterialId === m.id && <pre aria-label={`${m.fileName}原文`} style={{ maxHeight: 260, overflow: 'auto', whiteSpace: 'pre-wrap', background: '#F8FAFC', padding: 12 }}>{m.text || '这份资料未取得可读正文，请补充可读取的文件。'}</pre>}
                  {m.materialIntakeReview?.excluded && <p role="status" style={{ color: '#7C4A16' }}>已按你的决定暂时排除，不用于后续生成；原件仍保留，可在上方备课助手中恢复。</p>}
                  {m.webProvenance && <p style={{ color: '#475569' }}>网页来源：{m.webProvenance.sourceNature === 'primary' ? '原始发布' : '转载／译文'} · 课程：{m.webProvenance.course?.name || courseName} · {m.lessonScope?.length ? `第${m.lessonScope.join('、')}节` : '整课背景'} · 主题：{m.courseTags?.join('、') || '未指定'} · {m.webProvenance.sourceAcquisition === 'teacher-provided-snapshot' ? '老师提供快照，网页未读取，完整性未知 · ' : ''}统计未核验 · 版本{m.webProvenance.version}<br /><a href={m.webProvenance.sourceUrl} target="_blank" rel="noreferrer">查看来源页面</a>{m.webProvenance.officialOriginalUrl && <> · <a href={m.webProvenance.officialOriginalUrl} target="_blank" rel="noreferrer">官方原文链接</a></>}</p>}
{!conversation && <>
                  {/* 用途标签：决定后面哪几个环节会检索这份素材。可多选。
                      没勾的会按 kind / 文件名自动推导；推不出就留空并列进"待补标"——
                      宁可让老师补，也不乱标（乱标会把无关素材注进讲稿，违反可溯源） */}
                  {/* F46（2026-08-27 老师「看不到修改的地方」）：11px 灰字太隐蔽——加大加粗，
                      前缀明示"点选可改" */}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 5, paddingLeft: 2, alignItems: 'center' }}>
                    <span style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>🏷 用途（点选可改）：</span>
                    {PURPOSE_TAGS.map((t) => {
                      const on = Array.isArray(m.tags) && m.tags.includes(t.key);
                      return (
                        <button key={t.key} type="button" title={t.hint}
                          onClick={() => {
                            const cur = Array.isArray(m.tags) ? m.tags : [];
                            const next = on ? cur.filter((x) => x !== t.key) : cur.concat(t.key);
                            persistMaterials(materials.map((x) => (x.id === m.id ? { ...x, tags: next } : x)));
                          }}
                          style={{
                            fontSize: 12, padding: '3px 10px', borderRadius: 10, cursor: 'pointer',
                            border: on ? '1px solid #2563EB' : '1px solid #CBD5E1',
                            background: on ? '#DBEAFE' : 'transparent',
                            color: on ? '#1E40AF' : '#64748B',
                          }}>
                          {on ? '✓ ' : ''}{t.label}
                        </button>
                      );
                    })}
                    {m.autoTagged && Array.isArray(m.tags) && m.tags.length ? (
                      <span style={{ fontSize: 11, color: '#2563EB' }}>· 系统自动标注，请核对</span>
                    ) : null}
                    {!(Array.isArray(m.tags) && m.tags.length) ? (
                      <span style={{ fontSize: 11, color: '#B45309' }}>未标注 · 系统会按文件名/类型自动推导</span>
                    ) : null}
                  </div>
</>}
                </li>
              ))}
            </ul>
          )}
          </details>
          </div>
        </div>

{!conversation && <>
        <div className="v2-panel" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {preparationStep === 'add' && <button className="v2-btn v2-btn-primary" onClick={() => setPreparationStep('classify')}>{understandingSupported ? '下一步：请助手理解资料' : '下一步：核对用途'}</button>}
          {preparationStep === 'classify' && !understandingSupported && <button className="v2-btn v2-btn-primary" onClick={() => setPreparationStep('adopt')}>下一步：确认课程依据</button>}
        </div>
</>}
        </div>
{!conversation && <>
        <div hidden={preparationStep !== 'adopt'}>
        <details open={!understandingSupported}>
        <summary>{understandingSupported ? '课程基本信息、术语与教学框架（按需补充）' : '课程基本信息与依据'}</summary>
        {/* 抽取 */}
        {/* 2026-08-08：原建课弹窗的基本信息整体迁入（老师拍板删除建课模块）。
            顺序=①上传 → ②基本信息（AI 从上传的素材回填）→ ③提取语境档案 */}
        <BasicInfoPanel api={api} selectedNotebookId={selectedNotebookId} materials={materials} />

        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>助手整理课程依据</h3>
            <span className="v2-hint">AI 只做忠实提取，读不到的会留空让你补，不编造</span>
          </div>
          <button className="v2-btn v2-btn-primary" onClick={onExtract} disabled={busy || extracting || !materials.length}>
            {extracting
              ? (extractSec <= extractEta
                ? `正在提取… ${extractSec}s / 预计约 ${extractEta}s`
                : `正在提取… 已 ${extractSec}s（比预计久：看底部任务台，「排队中」= 还没轮到执行，不是卡住）`)
              : '整理资料，生成待确认依据'}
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
                <h3>4. 校对章节骨架</h3>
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
                    {(context.chapters || []).map((c, i) => (
                      <ChapterRow key={i} index={i} chapter={c}
                        suspect={unverifiedTitles.has(c.title)} low={c._evidence?.confidence === 'low'}
                        onPatch={patchChapter} />
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* 专业定位 */}
            <div className="v2-panel">
              <div className="v2-panel-head"><h3>5. 专业定位</h3><span className="v2-hint">来自人才培养方案 / 专业教学进程表</span></div>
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
            {/* 📝 需要你补充 —— 2026-08-05 起改为**可直接填写**。
                此前只列清单不给输入框，老师看到"缺什么"却没地方补；
                更糟的是下游 AI 会自己把空档填上（考核权重 10/30/40/20 事故）。
                现在：这里填一次，进度表/教学设计/测验/作业/报告全链路都用这份值。 */}
            {(context.unresolved || []).length > 0 && (
              <div className="v2-panel" style={{ background: '#fffbeb', border: '1px solid #fcd34d' }}>
                <div className="v2-panel-head">
                  <h3>📝 需要你补充（{context.unresolved.length} 项）</h3>
                  <span className="v2-hint">素材里没写的 AI 一律留空——这是正确行为。你填的值会用于后续全部阶段；不填就一直空着，AI 不会替你猜。</span>
                </div>
                <ul className="v2-bullet-list" style={{ marginBottom: 10 }}>
                  {context.unresolved.map((u, i) => (
                    <li key={i} style={{ fontSize: 13 }}>{u.askTeacher || u.field}</li>
                  ))}
                </ul>

                <div className="v2-grid-two">
                  <div>
                    <label className="v2-label">理论学时<span className="v2-label-hint">素材未写，可留空</span></label>
                    <NumInput value={context.theoryHours ?? ''}
                      onChange={(v) => patchField('theoryHours', v === '' ? null : Number(v))}
                      placeholder="留空＝由老师后续手填" />
                  </div>
                  <div>
                    <label className="v2-label">实践学时<span className="v2-label-hint">素材未写，可留空</span></label>
                    <NumInput value={context.practiceHours ?? ''}
                      onChange={(v) => patchField('practiceHours', v === '' ? null : Number(v))}
                      placeholder="留空＝由老师后续手填" />
                  </div>
                  <div>
                    <label className="v2-label">及格线<span className="v2-label-hint">如 60</span></label>
                    <NumInput value={context.assessment?.passLine ?? ''}
                      onChange={(v) => patchField('assessment.passLine', v === '' ? null : Number(v))}
                      placeholder="留空" />
                  </div>
                  <div>
                    <label className="v2-label">优秀线<span className="v2-label-hint">如 85</span></label>
                    <NumInput value={context.assessment?.excellentLine ?? ''}
                      onChange={(v) => patchField('assessment.excellentLine', v === '' ? null : Number(v))}
                      placeholder="留空" />
                  </div>
                </div>

                <label className="v2-label" style={{ marginTop: 8 }}>教材正式名称<span className="v2-label-hint">素材未写，可留空</span></label>
                <input value={context.courseResources?.textbook || ''}
                  onChange={(e) => patchField('courseResources.textbook', e.target.value)}
                  placeholder="如：《服装产品传播》校本教材（留空＝不填）" style={{ width: '100%' }} />

                <label className="v2-label" style={{ marginTop: 8 }}>
                  考核权重
                  <span className="v2-label-hint">一行一项，格式「项目=百分比」；留空则后续阶段不会出现任何考核方案</span>
                </label>
                <textarea
                  rows={5} style={{ width: '100%', resize: 'vertical' }}
                  defaultValue={Object.entries(context.assessment?.weights || {}).map(([k, v]) => `${k}=${v}`).join('\n')}
                  onBlur={(e) => patchWeights(e.target.value)}
                  placeholder={'参与度=60\n测验=20\n考试=10\n作业=5\n讨论=5'}
                />
                <div className="v2-hint" style={{ fontSize: 12, marginTop: 4, color: '#b45309' }}>
                  ⚠ 这里留空是安全的——2026-08-05 曾发生 AI 自行编出「考勤10/平时作业30/考核作业40/课堂表现20」
                  并写进进度表的事故，现已禁止。你不填，产物里就是空白，等你手填。
                </div>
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
              {confirmed ? (
                <div style={{ marginTop: 10, padding: '10px 14px', background: '#ECFDF5', border: '1px solid #6EE7B7', borderRadius: 8, fontSize: 13, color: '#065F46' }}>
                  课程依据已确认。需要统一术语、平台和考核口径时，可展开下方「术语与课程事实」核对；也可以进入教学进度表。
                  {/* 2026-08-25 老师反馈：入口统一放知识层底部（做完才出现），顶部不再放按钮——两个入口打架且诱导跳过 */}
                </div>
              ) : null}
            </div>
          </>
        ) : null}

      {/* 2026-08-21 本体 v2 一期：知识层（标注素材 / 术语表确认 / 课程级事实）——一次性准备，全环节共用 */}
      <details style={{ marginTop: 12 }} className="v2-panel"><summary>术语与课程事实（按需核对）</summary>
        <KnowledgePanel api={api} selectedNotebookId={selectedNotebookId} busy={busy} />
      </details>
      {confirmed && <button className="v2-btn v2-btn-primary" onClick={onContextConfirmed}>进入教学进度表</button>}
      </details>
      </div>
</>}
      {(!conversation || preparationStep==='impact') && <div hidden={preparationStep !== 'impact'}>
        <CourseBasisPanel key={selectedNotebookId} notebookId={selectedNotebookId} api={api} refreshKey={basisRefreshKey} onOpenAffected={onOpenAffected} />
        <div className="v2-panel">
          <h3>找回资料历史版本</h3>
          <p>恢复会另存为当前资料，历史版本仍保留。已有成果不会自动重写，请再检查依据变化。</p>
          <button className="v2-btn" disabled={loadingVersions || saveFailed} onClick={loadMaterialVersions}>{loadingVersions ? '正在读取…' : '查看已保存版本'}</button>
          {versionMessage && <p role="status">{versionMessage}</p>}
          {materialVersions.map(record => <details key={`${record.key}:${record.revision}`}>
            <summary>{record.fileName || record.material?.fileName || '资料'} · {record.recordedAt ? new Date(record.recordedAt).toLocaleString('zh-CN') : '未记录时间'}</summary>
            <pre style={{ maxHeight: 180, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{record.material?.text || '该版本没有可读正文'}</pre>
            <button className="v2-btn" disabled={loadingVersions || saveFailed} onClick={() => restoreMaterialVersion(record)}>恢复此版本为当前资料</button>
          </details>)}
        </div>
      </div>}
      </div>
      {/* 右栏：课程库"档案柜"——各阶段确认的成品自动落进来，按磁盘实况陈列 */}
      {(!conversation || preparationStep==='impact') && <div className="v48-below-side" hidden={preparationStep !== 'impact'}>
        <CourseLibraryShelf
          api={api}
          selectedNotebookId={selectedNotebookId}
          dragging={dragging}
          onImportToPool={(m) => persistMaterials([...materials, m])}
        />
      </div>}
      </div>);
  const teacherConversation = conversation ? <div className="yk-conversation-shell">
    <TeacherConversationWorkspace key={selectedNotebookId + ':prep'} api={api} notebookId={selectedNotebookId} phase="prep" materials={materials}
      taskPanel={renderTools} onTask={step=>{setPreparationStep(step);setPreparationGoal(step==='improve'?'improve':null);}}
      canImprove={understandingSupported && typeof api?.planMaterialImprovementV2==='function'} onConfirmed={refreshAfterUnderstanding}
      attachmentRevision={materialSession.current?.fingerprint} onNext={onOpenBlueprint}
      attachment={<div className="yk-conversation-attachment">
        <label className="v2-btn">添加资料<input type="file" multiple onChange={onPick} disabled={uploading} /></label>
        {ingestTip && <small role="status">{ingestTip}</small>}
      </div>} />
  </div> : null;

  return (
    // 方案A（老师拍板）：整个备课空间页面都是投放区——文件/文件夹丢到**任何位置**都进素材池，
    // 课程库上会盖灰罩提示"成品区不收上传"。误投从机制上不可能发生。
    <section
      className="v2-stage-layout" style={{ display: 'block' }}
      onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
    >
      <style>{'.v2-stage-layout [hidden]{display:none!important}'}</style>
      {sourceFocus && <MaterialOriginalDialog material={materials.find(material => String(material.id) === String(sourceFocus.materialId))}
          citation={sourceFocus} api={api} notebookId={selectedNotebookId} onClose={() => setSourceFocus(null)} />}
      {teacherConversation}
      {!conversation && renderTools()}
    </section>
  );
}
