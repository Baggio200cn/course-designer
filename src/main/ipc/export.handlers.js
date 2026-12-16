/**
 * 导出 handlers
 *
 * 处理的 channel：
 *   word:exportNotebook, word:exportDiscussion, word:exportLecture,
 *   ppt:exportCourse, quiz:export, interactive:exportHtml,
 *   pbl:exportPack, framework:exportMerged,
 *   v2:exportKnowledgeCards（知识点卡片 HTML 导出，baoyu-image-cards 思路）
 *
 * 直接 require（稳定依赖）：
 *   path, fs, electron, ../export/* 各模块
 *
 * 运行时依赖（通过 getDeps 惰性获取）：
 *   { db, exportRuntime, createTrackedArtifact, resolveArtifactByRefOrLatest,
 *     buildFrameworkPublicationBundle, buildLecturePublicationBundle,
 *     buildPptPublicationBundle, mainWindow }
 *
 * 本地工具函数（从 index.js 提取，纯函数，不依赖运行时状态）：
 *   IMAGE_MIME_MAP, toPdfImageSrc, markdownToHtml
 */

const path = require('path');
const fs = require('fs');
const { BrowserWindow, dialog } = require('../host/electron');
const { exportNotebookWord, exportDiscussionWord, exportLectureWord } = require('../export/word');
const {
  exportFrameworkMarkdown,
  exportDiscussionMarkdown
} = require('../export/markdown');
const { exportQuiz } = require('../export/quiz');
const { exportInteractiveHtml } = require('../export/interactive-html');
const { exportPblPack } = require('../export/pbl-pack');
const { exportCoursePpt } = require('../export/ppt');
const { exportKnowledgeCards } = require('../export/knowledge-cards');
const { exportInteractiveKnowledgeCards } = require('../export/knowledge-cards-interactive');  // Phase-7.7 A3-C：互动测试卡片
// 簇P0-2（Codex 第2轮 2026-06-07）：导出前 PPT 内容质检（占位/封面/概览/锚点）。
//   在 IPC 层接入（不碰 H1 的 publication-contracts.js）：把 block 项并入 blockingIssues 硬拦导出。
const deliveryGate = require('../../../scripts/verify-delivery-gate');

// ── 本地工具函数（纯函数，可直接 require，无运行时状态依赖） ────────────────

const IMAGE_MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp'
};

/** 将本地图片路径转换为 PDF 可嵌入的 data URI，远程 URL 直接透传 */
function toPdfImageSrc(srcRaw) {
  const value = String(srcRaw || '').trim();
  if (!value) return '';
  if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('data:')) {
    return value;
  }
  let localPath = value;
  if (value.startsWith('file:///')) {
    localPath = decodeURIComponent(value.replace(/^file:\/\/\//, ''));
  }
  localPath = localPath.replace(/\//g, path.sep);
  if (!fs.existsSync(localPath)) {
    return value.startsWith('file:') ? value : `file:///${value.replace(/\\/g, '/')}`;
  }
  const ext = path.extname(localPath).toLowerCase();
  const mime = IMAGE_MIME_MAP[ext] || 'application/octet-stream';
  const base64 = fs.readFileSync(localPath).toString('base64');
  return `data:${mime};base64,${base64}`;
}

/** 将 Markdown 文本转为简单 HTML，供 BrowserWindow.printToPDF 渲染 */
function markdownToHtml(markdownText) {
  const escaped = String(markdownText || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = escaped
    .split('\n')
    .map((line) => {
      if (line.startsWith('# ')) return `<h1>${line.slice(2)}</h1>`;
      if (line.startsWith('## ')) return `<h2>${line.slice(3)}</h2>`;
      if (line.startsWith('### ')) return `<h3>${line.slice(4)}</h3>`;
      if (line.startsWith('- ')) return `<li>${line.slice(2)}</li>`;
      if (/^!\[.*\]\(.+\)$/.test(line)) {
        const match = line.match(/^!\[(.*)\]\((.+)\)$/);
        const alt = match?.[1] || 'image';
        const srcRaw = match?.[2] || '';
        const src = toPdfImageSrc(srcRaw);
        return `<p><img alt="${alt}" src="${src}" style="max-width:100%;border:1px solid #e5e7eb;border-radius:8px;" /></p>`;
      }
      if (!line.trim()) return '<p></p>';
      return `<p>${line}</p>`;
    })
    .join('\n')
    .replace(/(<li>[\s\S]*?<\/li>)/g, '<ul>$1</ul>')
    .replace(/<\/ul>\s*<ul>/g, '');
  return `<!doctype html><html><head><meta charset="utf-8"/><style>body{font-family:"Microsoft YaHei",sans-serif;padding:24px;color:#111827}h1,h2,h3{color:#111827}p,li{line-height:1.7;font-size:14px}</style></head><body>${html}</body></html>`;
}

// ── 注册入口 ──────────────────────────────────────────────────────────────────

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {Function} getDeps
 */
function register(ipcMain, getDeps) {
  /** 获取聚焦窗口或回退到主窗口，作为 dialog 的父窗口 */
  function getWin() {
    const { mainWindow } = getDeps();
    return BrowserWindow.getFocusedWindow() || mainWindow;
  }

  /**
   * 保证文件路径带正确扩展名。
   * showSaveDialog 的 extensions 过滤器只是提示，当文件名含 "." 时（如 "课程2.1"）
   * Windows 会把最后一段当扩展名，导致保存时缺少正确后缀。
   * @param {string} filePath
   * @param {string} ext  不带点，如 'docx' / 'pptx'
   */
  function ensureExt(filePath, ext) {
    const dotExt = `.${ext.toLowerCase()}`;
    return filePath.toLowerCase().endsWith(dotExt) ? filePath : filePath + dotExt;
  }

  // ── Word 导出 ──────────────────────────────────────────────────────────────

  // 导出笔记本教学设计为 Word（framework 阶段）
  ipcMain.handle('word:exportNotebook', async (event, notebookId) => {
    const { db, exportRuntime, createTrackedArtifact, resolveArtifactByRefOrLatest } = getDeps();
    return exportRuntime.run({
      notebookId: Number(notebookId),
      stage: 'framework',
      format: 'docx',
      variant: 'notebook-word'
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const modules = await db.getModulesByNotebook(notebookId);
      const schedule = await db.getTeachingSchedule(notebookId);
      const framework = await db.getCurrentFramework(notebookId);
      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出教学设计 Word',
        defaultPath: `${notebook.name || '课程教学设计'}.docx`,
        filters: [{ name: 'Word Document', extensions: ['docx'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const filePath = await exportNotebookWord({ notebook, modules, schedule, framework, outputPath: ensureExt(picked.filePath, 'docx') });
      const artifact = await createTrackedArtifact(Number(notebookId), {
        type: 'framework_export_word',
        stage: 'framework',
        title: `${notebook.name || '课程'}-教学设计Word导出`,
        content: { filePath },
        format: 'docx',
        status: 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceArtifactIds: [
          (await resolveArtifactByRefOrLatest(Number(notebookId), 'frameworkJsonId', 'framework_json', 'framework'))?.id,
          (await resolveArtifactByRefOrLatest(Number(notebookId), 'frameworkPreviewId', 'framework_preview_md', 'framework'))?.id
        ].filter(Boolean),
        sourceRefs: [{ kind: 'file', ref: filePath, label: 'notebook-word-export' }]
      });
      return { data: { filePath }, eventArtifactId: artifact?.id || null, eventPayload: { filePath } };
    });
  });

  // 导出讨论稿为 Word
  ipcMain.handle('word:exportDiscussion', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact } = getDeps();
    const notebookId = Number(payload.notebookId);
    return exportRuntime.run({
      notebookId,
      stage: 'framework',
      format: 'docx',
      variant: 'discussion-word'
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出讨论稿 Word',
        defaultPath: `${notebook.name || '讨论稿'}.docx`,
        filters: [{ name: 'Word Document', extensions: ['docx'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const filePath = await exportDiscussionWord({
        notebook,
        discussionDraft: payload.discussionDraft || '',
        comments: Array.isArray(payload.comments) ? payload.comments : [],
        outputPath: ensureExt(picked.filePath, 'docx')
      });
      const artifact = await createTrackedArtifact(notebookId, {
        type: 'discussion_export_word',
        stage: 'framework',
        title: `${notebook.name || '课程'}-讨论稿Word导出`,
        content: { filePath },
        format: 'docx',
        status: 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceRefs: [{ kind: 'file', ref: filePath, label: 'discussion-word-export' }]
      });
      return { data: { filePath }, eventArtifactId: artifact?.id || null, eventPayload: { filePath } };
    });
  });

  // 导出正式讲课稿为 Word（lecture 阶段，含出版校验）
  ipcMain.handle('word:exportLecture', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact, buildLecturePublicationBundle } = getDeps();
    const notebookId = Number(payload.notebookId);
    if (!db) return { success: false, error: 'Database not initialized' };
    const publication = await buildLecturePublicationBundle(notebookId, payload);
    return exportRuntime.run({
      notebookId,
      stage: 'lecture',
      format: 'docx',
      variant: 'lecture-word',
      blockingIssues: publication.blockingIssues
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const { notebook } = publication;
      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出正式讲课稿 Word',
        defaultPath: `${notebook.name || '正式讲课稿'}.docx`,
        filters: [{ name: 'Word Document', extensions: ['docx'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      // F92：同 auto-archive —— 不挂 lessonMeta 会让「本节学时」落成课程总学时
      const filePath = await exportLectureWord({
        notebook: { ...notebook, lessonMeta: { ...(publication.metadata || publication.lessonMeta), durationMinutes: await require('../services/lecture-cover.service').durationMinutes(db, notebookId, (publication.metadata || publication.lessonMeta)?.lessonNumber) } },
        lectureTitle: publication.lectureTitle,
        lectureScript: publication.finalScript,
        mergeReport: publication.mergeReport,
        sourceArtifact: publication.lectureFinalArtifact,
        coverImagePath: await require('../services/lecture-cover.service').resolve(db, notebookId, (publication.metadata || publication.lessonMeta || {}).lessonNumber, publication.lectureFinalArtifact),
        outputPath: ensureExt(picked.filePath, 'docx')
      });
      const artifact = await createTrackedArtifact(notebookId, {
        type: 'lecture_export_word',
        stage: 'lecture',
        title: `${notebook.name || '课程'}-讲稿Word导出`,
        content: {
          filePath,
          lectureTitle: publication.lectureTitle,
          lectureFinalArtifactId: publication.lectureFinalArtifact?.id || null
        },
        format: 'docx',
        status: publication.reviewFlags.length ? 'review_needed' : 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceArtifactIds: publication.sourceArtifactIds,
        validationResults: publication.validationResults,
        reviewFlags: publication.reviewFlags,
        sourceRefs: [...publication.sourceRefs, { kind: 'file', ref: filePath, label: 'lecture-docx-export' }]
      });
      return {
        data: { filePath },
        eventArtifactId: artifact?.id || null,
        eventPayload: { filePath, reviewNeeded: publication.reviewFlags.length > 0 }
      };
    });
  });

  // ── PPT 导出 ───────────────────────────────────────────────────────────────

  // 导出课程 PPT（ppt 阶段，含出版校验）
  ipcMain.handle('ppt:exportCourse', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact, buildPptPublicationBundle } = getDeps();
    const notebookId = Number(payload.notebookId);
    if (!db) return { success: false, error: 'Database not initialized' };
    const lessonReview = require('../services/saved-lesson-ppt.service');
    const mediaReadback=require('../export/ppt-media-readback');
    let reviewedMedia=null;
    if (payload.exportCurrentVersion !== true && payload.savedLessonNumber == null) {
      const pending = await lessonReview.pendingReview(db,notebookId,Number(payload.exportLessonNumber));
      if (pending.length) return lessonReview.reviewRequired(pending);
    }
    if (payload.savedLessonNumber != null) {
      const saved = await lessonReview.savedLessonPpt(db,notebookId,payload.savedLessonNumber);
      reviewedMedia=mediaReadback.confirmed(saved.outline);
      const pending = lessonReview.pendingPages(saved.outline,payload.savedLessonNumber);
      if (pending.length && payload.exportCurrentVersion !== true) return lessonReview.reviewRequired(pending);
      payload = {notebookId, exportLessonNumber:saved.lessonContext.lessonNumber, pptPages:saved.pages,
        pptOutline:saved.outline.content?.pptOutline, templateKey:saved.outline.content?.templateKey};
    }
    const publication = await buildPptPublicationBundle(notebookId, payload);
    // 2026-08-08 按节导出（老师实测：导出成 163 页全课程合集，误以为配图全丢）。
    //   renderer 传 exportLessonNumber（当前按节视图的节次）→ 只导这一节；
    //   页面来源优先 payload.pptPages（带 _lessonNumber 标签的前端现势数据）。
    const exportLessonNumber = Number(payload.exportLessonNumber) || 0;
    let exportTopic = '';
    if (exportLessonNumber > 0) {
      // 2026-08-14 静默回退绝育（老师实测：文件名"第4节"、内容却 61 页全课合集）：
      //   前端现势数据无标签时，先试库侧 bundle（重新聚合打标）；两边都配不上就
      //   明确报错——宁可让老师重试，也不给一个货不对板的文件。
      const trySources = [
        ['前端现势', Array.isArray(payload.pptPages) ? payload.pptPages : []],
        ['库聚合', publication.pptPages || []],
      ];
      let own = [];
      for (const [srcName, src] of trySources) {
        own = src.filter((p) => Number(p && p._lessonNumber) === exportLessonNumber);
        if (own.length) {
          console.log(`[ppt:exportCourse] 按节导出（${srcName}）：第${exportLessonNumber}节 ${own.length} 页`);
          break;
        }
      }
      if (own.length) {
        // 2026-10-01 讲者备注按「本节页号」取讲稿段：重排页码前先记下库里的本节页号
        publication.pptPages = own.map((p, i) => ({ ...p, pageNumber: i + 1 }));
        exportTopic = String(own[0]?.subtitle || '').split('·')[0].trim();
      } else {
        console.warn(`[ppt:exportCourse] ⛔ 第${exportLessonNumber}节在两个数据源都没有带标签的页面，拒绝导出（不再静默回退整课）`);
        return {
          success: false,
          error: `第 ${exportLessonNumber} 节的页面缺少节次标签，无法按节导出。`
            + `请先「💾 保存」本节（或切到该节视图重新进入精修）后再导出；`
            + `如确实想导出整门课合集，请回「PPT 总览」把视图切到「全部节」再点导出。`,
        };
      }
    }
    // 2026-10-01「导出时浏览器旧数据覆盖服务器配图」：前端现势页可能是配图运行单跑完之前的旧页（没有新图）——
    //   按节次 + id + 标题 + 提示词认同一页，用库里服务器写回的配图字段补齐（与保存同一份实现 preserveServerImages）。
    try {
      const filled = await require('../services/ppt-page-writeback.service').preserveServerImages(db, notebookId, publication.pptPages, { lessonNumber: exportLessonNumber });
      if (filled) console.log(`[ppt:exportCourse] ${filled} 页用库里服务器写回的配图补齐（前端那份还是旧的）`);
    } catch (_) { return {success:false,error:'无法核对服务器配图，已停止导出。请刷新本节后重试。'}; }
    const confirmedReceipts=reviewedMedia?[reviewedMedia]:await mediaReadback.receiptsFor(db,notebookId,publication.pptPages,exportLessonNumber);
    // 簇P0-2：导出前内容质检——占位话术/封面缺主题/概览<4环节/版式单调/design-first 页无锚点。
    //   block 项并入 blockingIssues → exportRuntime 拦下导出不写文件，错误串含问题页清单（UI 红字）。
    //   方案=只标记不自动重生成（老师按节点重试）。best-effort：门禁异常绝不阻断导出。
    // 2026-10-03 封面标题是占位词（「课程封面」）→ 门禁前用本节主题补上（导出封面本来就显示本节标题）
    try {
      const _topic = (exportLessonNumber > 0 && ((require('../services/ppt-export-context.service').lessonContextOf(publication.outlineArtifact) || {}).topic || exportTopic)) || '';
      const fc = deliveryGate.fillGenericCoverTitle(publication.pptPages, _topic);
      if (fc.changed) console.log(`[ppt:exportCourse] 封面标题「${fc.from}」是占位词 → 用本节主题「${fc.to}」`);
    } catch (e) { console.warn('[ppt:exportCourse] 封面标题补齐失败（放行）：' + e.message); }
    let gateBlocks = [];
    try {
      const gateIssues = deliveryGate.checkPptPagesForExport(publication.pptPages, 'PPT');
      // 2026-10-01 标题 / 副标题数字与要点条数不一致：导出前只报不改（生成时已自动改过；这里多半是老师后来手改的）
      gateIssues.filter((it) => it.code === 'count-mismatch').forEach((it) => console.warn(`[ppt:exportCourse] 导出前提示 [${it.where}] ${it.detail}`));
      gateBlocks = gateIssues
        .filter((it) => it.level === 'block')
        .map((it) => `[${it.where}] ${it.detail}`);
    } catch (e) {
      console.warn('[ppt:exportCourse] 导出前质检门禁未运行：', e.message);
    }
    const mergedBlockingIssues = [...(publication.blockingIssues || []), ...gateBlocks];
    const ectx = require('../services/ppt-export-context.service');
    let lessonContext = null;
    if (exportLessonNumber > 0) {
      const lc = ectx.lessonContextOf(publication.outlineArtifact);
      lessonContext = lc && (!lc.lessonNumber || lc.lessonNumber === exportLessonNumber) ? { ...lc, lessonNumber: exportLessonNumber, topic: lc.topic || exportTopic } : null;
    }
    const renderReport = {};
    return exportRuntime.run({
      notebookId,
      stage: 'ppt',
      format: 'pptx',
      variant: 'course-ppt',
      blockingIssues: mergedBlockingIssues
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const { notebook } = publication;
      // 2026-08-08 老师反馈：保存框应自动带具体课件名（第N节+主题），不是裸课程名
      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出课程PPT',
        defaultPath: exportLessonNumber > 0
          ? `${notebook.name || '课程'}-第${exportLessonNumber}节-教学课件.pptx`
          : `${notebook.name || '课程课件'}.pptx`,
        filters: [{ name: 'PowerPoint', extensions: ['pptx'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const filePath = await exportCoursePpt({
        confirmedReceipts,confirmedLesson:exportLessonNumber,
        courseTheme: require('../../shared/reference-theme').resolveReferenceTheme((await db.getWorkflowState(notebookId))?.pptExternalReferences),
        notebook: publication.notebook,
        framework: publication.framework,
        modules: publication.modules,
        lessonContext,
        renderReport,
        pptOutline: publication.pptOutline,
        pptPages: publication.pptPages,
        templateBackground: publication.templateBackground,
        templateKey: publication.templateKey,
        // 2026-05-16 v4.1.4 Phase 2：透传整门课主 accentColor 给 AI layout dispatcher
        mainAccentColor: publication.mainAccentColor,
        outputPath: ensureExt(picked.filePath, 'pptx')
      });
      const artifact = await createTrackedArtifact(notebookId, {
        type: 'ppt_export_file',
        stage: 'ppt',
        title: `${notebook.name || '课程'}-PPT导出`,
        content: {
          filePath,
          templateKey: publication.templateKey,
          pptOutlineArtifactId: publication.outlineArtifact?.id || null
        },
        format: 'pptx',
        status: publication.reviewFlags.length ? 'review_needed' : 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceArtifactIds: publication.sourceArtifactIds,
        validationResults: publication.validationResults,
        reviewFlags: publication.reviewFlags,
        sourceRefs: [...publication.sourceRefs, { kind: 'file', ref: filePath, label: 'ppt-export' }]
      });
      // 2026-10-01 成品回读体检（warn，不拦）：导出完成提示里逐条列「第 N 页：…」
      const renderCheck = Array.isArray(renderReport.findings) ? renderReport.findings.slice() : [];
      // 2026-10-02 收尾页下节预告与进度表不一致（只报不改；生成端对非五段课程已自动对齐，这里多半是存量课件或老师手改）
      if (exportLessonNumber > 0) {
        try {
          const _next = await ectx.nextLessonTopicOf(db, notebookId, exportLessonNumber);
          require('../../shared/ppt-closing-consistency').checkNextLessonPreview(publication.pptPages, { nextLessonTopic: _next, currentTopic: exportTopic || '' })
            .forEach((w) => renderCheck.push({ where: `第 ${w.pageNumber} 页`, detail: `下节预告写的是「${String(w.text).slice(0, 30)}」，进度表里下一节是「${_next}」` }));
        } catch (e) { console.warn('[ppt:exportCourse] 下节预告体检未运行（放行）：' + e.message); }
      }
      const renderCheckLines = require('../export/ppt-render-check').describeFindings(renderCheck);
      return {
        data: { filePath, renderCheck, renderCheckLines },
        eventArtifactId: artifact?.id || null,
        eventPayload: { filePath, reviewNeeded: publication.reviewFlags.length > 0, renderCheckCount: renderCheck.length }
      };
    });
  });

  // ── 其他格式导出 ──────────────────────────────────────────────────────────

  // 导出课堂测验（md/json/html 三种格式）
  ipcMain.handle('quiz:export', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact } = getDeps();
    const notebookId = Number(payload.notebookId);
    const format = String(payload.format || 'md').toLowerCase();
    return exportRuntime.run({
      notebookId,
      stage: 'framework',
      format,
      variant: 'quiz-export'
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const coursePipeline = notebook.courseProject?.sceneBundle || notebook.coursePipeline || {};
      const ext = format === 'json' ? 'json' : (format === 'html' ? 'html' : 'md');
      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出课堂测验',
        defaultPath: `${notebook.name || '课程'}-课堂测验.${ext}`,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const filePath = exportQuiz({ notebook, coursePipeline, outputPath: picked.filePath, format });
      const artifact = await createTrackedArtifact(notebookId, {
        type: 'quiz_export_file',
        stage: 'framework',
        title: `${notebook.name || '课程'}-课堂测验导出`,
        content: { filePath, format },
        format: ext,
        status: 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceRefs: [
          { kind: 'workflow', ref: String(notebookId), label: 'quiz-workflow' },
          { kind: 'file', ref: filePath, label: 'quiz-export' }
        ]
      });
      return { data: { filePath }, eventArtifactId: artifact?.id || null, eventPayload: { filePath } };
    });
  });

  // 导出互动 HTML 内容包
  ipcMain.handle('interactive:exportHtml', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact } = getDeps();
    const notebookId = Number(payload.notebookId);
    return exportRuntime.run({
      notebookId,
      stage: 'framework',
      format: 'html',
      variant: 'interactive-html'
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const coursePipeline = notebook.courseProject?.sceneBundle || notebook.coursePipeline || {};
      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出互动 HTML',
        defaultPath: `${notebook.name || '课程'}-互动内容包.html`,
        filters: [{ name: 'HTML', extensions: ['html'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const filePath = exportInteractiveHtml({ notebook, coursePipeline, outputPath: picked.filePath });
      const artifact = await createTrackedArtifact(notebookId, {
        type: 'interactive_export_file',
        stage: 'framework',
        title: `${notebook.name || '课程'}-互动内容包导出`,
        content: { filePath, format: 'html' },
        format: 'html',
        status: 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceRefs: [
          { kind: 'workflow', ref: String(notebookId), label: 'interactive-workflow' },
          { kind: 'file', ref: filePath, label: 'interactive-export' }
        ]
      });
      return { data: { filePath }, eventArtifactId: artifact?.id || null, eventPayload: { filePath } };
    });
  });

  // 导出 PBL 项目任务包（Markdown）
  ipcMain.handle('pbl:exportPack', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact } = getDeps();
    const notebookId = Number(payload.notebookId);
    return exportRuntime.run({
      notebookId,
      stage: 'framework',
      format: 'md',
      variant: 'pbl-pack'
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const coursePipeline = notebook.courseProject?.sceneBundle || notebook.coursePipeline || {};
      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出 PBL 项目任务包',
        defaultPath: `${notebook.name || '课程'}-PBL项目任务包.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const filePath = exportPblPack({ notebook, coursePipeline, outputPath: picked.filePath });
      const artifact = await createTrackedArtifact(notebookId, {
        type: 'pbl_export_file',
        stage: 'framework',
        title: `${notebook.name || '课程'}-PBL任务包导出`,
        content: { filePath, format: 'md' },
        format: 'md',
        status: 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceRefs: [
          { kind: 'workflow', ref: String(notebookId), label: 'pbl-workflow' },
          { kind: 'file', ref: filePath, label: 'pbl-export' }
        ]
      });
      return { data: { filePath }, eventArtifactId: artifact?.id || null, eventPayload: { filePath } };
    });
  });

  // 导出框架合并确认稿（支持 md / docx / pdf 三种格式）
  ipcMain.handle('framework:exportMerged', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact, buildFrameworkPublicationBundle } = getDeps();
    const notebookId = Number(payload.notebookId);
    const format = String(payload.format || 'md').toLowerCase();
    const discussionDraft = String(payload.discussionDraft || '');
    if (!db) return { success: false, error: 'Database not initialized' };
    const publication = await buildFrameworkPublicationBundle(notebookId, {
      discussionDraft,
      structureSlots: payload.structureSlots
    });
    return exportRuntime.run({
      notebookId,
      stage: 'framework',
      format,
      variant: 'framework-merged',
      blockingIssues: publication.blockingIssues
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const {
        notebook,
        structureSlots,
        mergedDraft,
        resolvedMarkdown,
        sourceArtifactIds,
        validationResults,
        reviewFlags,
        sourceRefs
      } = publication;
      const win = getWin();

      if (format === 'docx') {
        const picked = await dialog.showSaveDialog(win, {
          title: '导出课程教学设计 Word',
          defaultPath: `${notebook.name || '课程教学设计'}.docx`,
          filters: [{ name: 'Word Document', extensions: ['docx'] }]
        });
        if (picked.canceled || !picked.filePath) return { cancelled: true };
        const filePath = await exportNotebookWord({
          notebook,
          modules: publication.modules || [],
          schedule: publication.schedule || [],
          framework: publication.framework || {},
          outputPath: ensureExt(picked.filePath, 'docx')
        });
        const artifact = await createTrackedArtifact(notebookId, {
          notebookId,
          type: 'framework_export_file',
          stage: 'framework',
          title: `${notebook.name || '课程'}-框架确认稿导出`,
          content: { filePath, format: 'docx' },
          format: 'docx',
          status: reviewFlags.length ? 'review_needed' : 'exported',
          confirmed: true,
          storagePath: filePath,
          previewText: path.basename(filePath),
          sourceArtifactIds,
          validationResults,
          reviewFlags,
          sourceRefs: [...sourceRefs, { kind: 'file', ref: filePath, label: 'framework-docx-export' }]
        });
        return {
          data: { filePath },
          eventArtifactId: artifact?.id || null,
          eventPayload: { filePath, reviewNeeded: reviewFlags.length > 0 }
        };
      }

      if (format === 'pdf') {
        const picked = await dialog.showSaveDialog(win, {
          title: '导出合并确认稿 PDF',
          defaultPath: `${notebook.name || '教学设计确认稿'}.pdf`,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        });
        if (picked.canceled || !picked.filePath) return { cancelled: true };
        const html = markdownToHtml(resolvedMarkdown);
        const pdfWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
        await pdfWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
        const buffer = await pdfWindow.webContents.printToPDF({
          printBackground: true,
          preferCSSPageSize: true
        });
        fs.writeFileSync(picked.filePath, buffer);
        pdfWindow.destroy();
        const artifact = await createTrackedArtifact(notebookId, {
          notebookId,
          type: 'framework_export_file',
          stage: 'framework',
          title: `${notebook.name || '课程'}-框架确认稿导出`,
          content: { filePath: picked.filePath, format: 'pdf' },
          format: 'pdf',
          status: reviewFlags.length ? 'review_needed' : 'exported',
          confirmed: true,
          storagePath: picked.filePath,
          previewText: path.basename(picked.filePath),
          sourceArtifactIds,
          validationResults,
          reviewFlags,
          sourceRefs: [...sourceRefs, { kind: 'file', ref: picked.filePath, label: 'framework-pdf-export' }]
        });
        return {
          data: { filePath: picked.filePath },
          eventArtifactId: artifact?.id || null,
          eventPayload: { filePath: picked.filePath, reviewNeeded: reviewFlags.length > 0 }
        };
      }

      // 默认：Markdown 格式
      const picked = await dialog.showSaveDialog(win, {
        title: '导出合并确认稿 Markdown',
        defaultPath: `${notebook.name || '教学设计确认稿'}.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const filePath = discussionDraft.trim()
        ? exportDiscussionMarkdown({
          discussionDraft,
          structureSlots,
          outputPath: picked.filePath
        })
        : exportFrameworkMarkdown({
          notebook,
          framework: publication.framework,
          modules: publication.modules,
          schedule: publication.schedule,
          outputPath: picked.filePath
        });
      const artifact = await createTrackedArtifact(notebookId, {
        notebookId,
        type: 'framework_export_file',
        stage: 'framework',
        title: `${notebook.name || '课程'}-框架确认稿导出`,
        content: { filePath, format: 'md' },
        format: 'md',
        status: reviewFlags.length ? 'review_needed' : 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceArtifactIds,
        validationResults,
        reviewFlags,
        sourceRefs: [...sourceRefs, { kind: 'file', ref: filePath, label: 'framework-md-export' }]
      });
      return {
        data: { filePath },
        eventArtifactId: artifact?.id || null,
        eventPayload: { filePath, reviewNeeded: reviewFlags.length > 0 }
      };
    });
  });
  // ── 知识点卡片导出（baoyu-image-cards 思路）──────────────────────────────

  // 将课程所有模块的知识点生成精美 HTML 卡片汇总页，可在浏览器打印/截图
  ipcMain.handle('v2:exportKnowledgeCards', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact } = getDeps();
    const notebookId = Number(payload.notebookId);
    return exportRuntime.run({
      notebookId,
      stage: 'framework',
      format: 'html',
      variant: 'knowledge-cards'
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const modules = await db.getModulesByNotebook(notebookId);
      if (!modules || modules.length === 0) {
        return { success: false, error: '该课程暂无模块数据，请先生成教学框架' };
      }

      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出知识点卡片',
        defaultPath: `${notebook.name || '课程'}-知识点卡片.html`,
        filters: [{ name: 'HTML 网页', extensions: ['html'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };

      const filePath = exportKnowledgeCards({
        notebook,
        modules,
        outputPath: ensureExt(picked.filePath, 'html'),
        style: String(payload.style || 'professional')
      });

      const artifact = await createTrackedArtifact(notebookId, {
        type: 'knowledge_cards_export',
        stage: 'framework',
        title: `${notebook.name || '课程'}-知识点卡片导出`,
        content: { filePath, style: payload.style || 'professional' },
        format: 'html',
        status: 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceRefs: [{ kind: 'file', ref: filePath, label: 'knowledge-cards-export' }]
      });

      return {
        data: { filePath },
        eventArtifactId: artifact?.id || null,
        eventPayload: { filePath }
      };
    });
  });

  // Phase-7.7 A3-C（2026-04-30）：互动测试卡片导出
  // 区别于上方静态版（v2:exportKnowledgeCards）：互动版含翻卡 / 学习标记 / 自检小测 / 进度追踪
  // 老师可在课堂用大屏展示让学生互动，或下发给学生在课后手机/电脑上自学测试
  ipcMain.handle('v2:exportInteractiveCards', async (event, payload = {}) => {
    const { db, exportRuntime, createTrackedArtifact } = getDeps();
    const notebookId = Number(payload.notebookId);
    return exportRuntime.run({
      notebookId,
      stage: 'framework',
      format: 'html',
      variant: 'interactive-cards'
    }, async () => {
      if (!db) throw new Error('Database not initialized');
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const modules = await db.getModulesByNotebook(notebookId);
      if (!modules || modules.length === 0) {
        return { success: false, error: '该课程暂无模块数据，请先生成教学框架' };
      }
      // 检查每个模块至少有一个知识点
      const totalKp = modules.reduce((acc, m) => acc + (Array.isArray(m.knowledgePoints || m.keyPoints) ? (m.knowledgePoints || m.keyPoints).length : 0), 0);
      if (totalKp === 0) {
        return { success: false, error: '所有模块都没有知识点，请先在框架阶段补充知识点' };
      }

      const picked = await dialog.showSaveDialog(getWin(), {
        title: '导出互动测试卡片（学生端）',
        defaultPath: `${notebook.name || '课程'}-互动测试卡片.html`,
        filters: [{ name: 'HTML 网页', extensions: ['html'] }]
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };

      const filePath = exportInteractiveKnowledgeCards({
        notebook,
        modules,
        outputPath: ensureExt(picked.filePath, 'html')
      });

      const artifact = await createTrackedArtifact(notebookId, {
        type: 'interactive_cards_export',
        stage: 'framework',
        title: `${notebook.name || '课程'}-互动测试卡片导出`,
        content: { filePath },
        format: 'html',
        status: 'exported',
        confirmed: true,
        storagePath: filePath,
        previewText: path.basename(filePath),
        sourceRefs: [{ kind: 'file', ref: filePath, label: 'interactive-cards-export' }]
      });

      return {
        data: { filePath },
        eventArtifactId: artifact?.id || null,
        eventPayload: { filePath }
      };
    });
  });
}

module.exports = { register };
