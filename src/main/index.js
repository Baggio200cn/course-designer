const { app, BrowserWindow, Menu, ipcMain, dialog, shell, protocol, net } = require('electron');

// v4.5.1 白屏防御（2026-07-14）：禁用 GPU 硬件合成。
//   根因：窗口最大化时渲染进程崩溃 → Chromium 着色器/GPU 缓存被写坏 →
//         之后每次启动 DOM 排版正常但合成器不上色，永久白屏，老师无自助恢复途径。
//   职校常见老旧 Intel 核显 + 老驱动最易命中。本工具是文本/文档类，不吃 GPU 加速，
//   关掉合成走软件光栅化 → 没有着色器缓存可损坏，代价可忽略。
//   ⚠️ 必须在 app ready 之前调用，否则无效。禁止挪到 whenReady 里。
app.disableHardwareAcceleration();

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const DatabaseManager = require('./database/db-simple');
const { exportNotebookWord, exportDiscussionWord, exportMergedDiscussionWord, exportLectureWord } = require('./export/word');
const {
  exportFrameworkMarkdown,
  buildFrameworkMarkdown,
  exportDiscussionMarkdown,
  resolveDiscussionMarkdown,
  mergeDiscussionWithInfographics
} = require('./export/markdown');
const { exportQuiz } = require('./export/quiz');
const { exportInteractiveHtml } = require('./export/interactive-html');
const { exportPblPack } = require('./export/pbl-pack');
const { exportCoursePpt } = require('./export/ppt');
// 2026-08-07（Kimi 审计 H-3）：删除 v3 framework 死链。
//   generateFramework 的 handler（framework.handlers.js）早在 P1.3（2026-05-17）就已删除，
//   这两条 import 此后一直是死引用，却让 api/ark.js、api/deepseek.js 和
//   src/prompts/framework-generation.txt 三份同一 prompt 的副本看起来"还有人用"。
//   三份副本 + 两个死文件已一并删除（备份在会话 scratchpad/deleted-2026-08-07/）。
const { resolveProviderConfig, createAiClientByConfig } = require('./api/provider-config');
const { normalizeErrorMessage } = require('./api/request-utils');
const { auditNotebookQuality } = require('./quality/audit');
const { auditLectureStyle } = require('./quality/style-audit');
// 吕老师0609：每节口播字数统计（与 quality.js 同口径，避免两套数数逻辑）
const { teacherNarrationCharCount: qualityTeacherNarrationCharCount } = require('./v2/quality');
// P1.1 删除（2026-05-17）：A/B/C 三稿生成体系下线
// const { generateLectureABCDrafts } = require('./script/abc-generator');   // 已删
const { generateFormalLectureScript } = require('./script/formal-generator');
const { normalizeTeacherStyleRubric } = require('./script/style-rubric');
const { PromptTemplateService } = require('./services/prompt-template.service');
const { ImageVersionService } = require('./services/image-version.service');
const { PromptAdvisorService } = require('./services/prompt-advisor.service');
const { ImageGeneratorService } = require('./services/image-generator.service');
const { InfographicCardService } = require('./services/infographic-card.service');
const { VideoGeneratorService } = require('./services/video-generator.service');
const {
  normalizeFrameworkContent,
  validateFrameworkContent
} = require('./api/framework-schema');
const {
  runGenerationPipeline,
  generateSceneOutlinesFromRequirements,
  generateFullScenes
} = require('./course');
const {
  PPT_TEMPLATE_PRESETS,
  PPT_FIXED_IMAGE_MODEL,
  ensurePptImagePromptForPage,
  buildPptLockedPrompt,
  getPptPageTaskId,
  videoPrompt
} = require('../shared/v2-stage-helpers');
const { createBackendEventBus } = require('./v2/backend-events');
const { createArtifactTracker } = require('./v2/artifact-tracker');
const { createExportRuntime } = require('./v2/export-runtime');
const { computeUnlockedStages, validateStageTransition } = require('./v2/contracts');
const { START_STAGES } = require('./v2/stage-starts');   // F100：起点集合（从契约行为推导，唯一真源）
const {
  buildFrameworkPublicationContract,
  buildLecturePublicationContract,
  buildPptPublicationContract
} = require('./v2/publication-contracts');
const { createV2Runtime } = require('./v2/runtime');
const { attachPptPageImages } = require('./v2/ppt-page-image-resolver');

const DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-img',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
]);
// 2026-05-16 v4.1.4：把旧品牌"广纺织课程助手@liu"统一改成"驭课 Agent"
app.setName('驭课 Agent');
// ══════════════════════════════════════════════════════════════════════════
// 2026-08-06：把 userData 显式钉死，否则开发版和安装版读**两个不同的数据库**。
//   实测（scripts 里跑 app.getPath('userData')）：
//     · 打包版  → %APPDATA%\驭课 Agent          （app.getName 已生效）
//     · 开发版  → %APPDATA%\Electron            （Electron 在启动瞬间就定死了路径，
//                                                上面那行 setName 来得太晚，改不动）
//   后果：老师用 run-latest 快捷方式测"最新代码"时，看到的是一个空的平行世界；
//   我按 %APPDATA%\驭课 Agent 查库诊断，查的又是另一个世界——
//   本次排障里连续几轮结论失真，根源就在这。
//   setPath 必须在任何 getPath('userData') 之前调用（此处位于 app ready 之前）。
try {
  const _os = require('path');
  app.setPath('userData', _os.join(app.getPath('appData'), '驭课 Agent'));
} catch (e) {
  console.warn('[boot] userData 钉定失败，将使用 Electron 默认路径：' + e.message);
}
console.log('[boot] userData =', app.getPath('userData'));

// Detached Windows launches may have broken stdout/stderr pipes.
if (process.stdout && typeof process.stdout.on === 'function') {
  process.stdout.on('error', () => {});
}
if (process.stderr && typeof process.stderr.on === 'function') {
  process.stderr.on('error', () => {});
}

let db;
let promptTemplateService;
let imageVersionService;
let promptAdvisorService;
let imageGeneratorService;
let infographicCardService;
let videoGeneratorService;
let v2Runtime;
let backendEventBus;
let artifactTracker;
let exportRuntime;
const LEGACY_IPC_DISABLED = true;
const ensureDb = () => {
  if (!db) {
    throw new Error('Database not initialized');
  }
};
const logInfo = () => {};
const logError = () => {};
let mainWindow;

// v4.5.1 单实例锁（2026-07-14）：防第二个实例并发写库把好数据盖成空/旧。
//   根因：db 是单个 JSON 文件，多实例各持内存快照，最后退出者刷盘——空库/旧库实例
//   退出时会盖掉好数据（本会话曾两次触发，有备份救回）。第二个实例直接退出并聚焦
//   已开窗口；只有持锁实例才继续初始化（见下方 app.whenReady 守卫）。
//   ⚠️ 必须在 app ready 之前请求锁；whenReady 的初始化体必须用 gotSingleInstanceLock 守卫。
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function inferInfocardStyle(courseName, topic, content) {
  const all = `${courseName} ${topic} ${content}`.toLowerCase();
  const styles = [];
  if (/服装|陈列|展示|搭配|时尚|纺织|面料|品牌/.test(all)) styles.push('新中式美学与时尚设计风格');
  else if (/电路|电子|焊接|元件|led|电气|电工/.test(all)) styles.push('工程技术蓝图风格');
  else if (/光学|光电|镜头|传感器|视觉/.test(all)) styles.push('科技精密仪器风格');
  else if (/机械|模具|数控|加工|制造/.test(all)) styles.push('工业制造蓝图风格');
  else styles.push('职业教育教学信息图');
  if (/案例|品牌|传播|海报|pop/.test(all)) styles.push('强调案例展示与视觉对比');
  if (/实践|操作|组装|动手|实训/.test(all)) styles.push('突出操作步骤与流程指引');
  if (/评价|标准|互评|检查|验收/.test(all)) styles.push('强调标准对照与评价框架');
  return styles.join('，') || '职业教育教学信息图';
}

function sanitizeWorkspaceSegment(value, fallback = '未命名课程') {
  const text = String(value || '').trim();
  const normalized = text
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\.+$/g, '')
    .trim();
  return normalized || fallback;
}

function getTeacherWorkspaceRoot() {
  return path.join(app.getPath('documents'), '驭课Agent工作区');
}

function ensureNotebookWorkspaceDirs(notebook) {
  if (!notebook || !notebook.id) return null;
  const courseDir = sanitizeWorkspaceSegment(notebook.name, `课程-${notebook.id}`);
  const root = getTeacherWorkspaceRoot();
  const notebookRoot = path.join(root, courseDir);
  const subDirs = [
    notebookRoot,
    path.join(notebookRoot, 'framework'),
    path.join(notebookRoot, 'framework', 'infographics'),
    path.join(notebookRoot, 'lecture'),
    path.join(notebookRoot, 'ppt'),
    path.join(notebookRoot, 'ppt', 'images'),
    path.join(notebookRoot, 'video'),
    path.join(notebookRoot, 'assets'),
    path.join(notebookRoot, 'exports')
  ];
  subDirs.forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
  return notebookRoot;
}

async function ensureNotebookWorkspaceState(notebook) {
  if (!notebook || !notebook.id) return notebook;
  const ensuredPath = ensureNotebookWorkspaceDirs(notebook);
  const patch = {};
  if (ensuredPath && notebook.workspacePath !== ensuredPath) {
    patch.workspacePath = ensuredPath;
  }
  if (!notebook.currentStage) {
    patch.currentStage = 'schedule';  // v4.3.3 Codex #4: framework → schedule
  }
  if (Object.keys(patch).length > 0) {
    return await db.updateNotebook(notebook.id, patch);
  }
  return notebook;
}

function getDefaultWorkflowState(notebookId) {
  // v4.3.3 Sprint A.2（2026-05-18）：framework 已退役，起点改为 schedule
  return {
    notebookId,
    currentStage: 'material',            // F100：新课从备课空间起步（可跳过）
    unlockedStages: START_STAGES.slice(),
    currentArtifactRefs: {},
    updatedAt: new Date().toISOString()
  };
}

function normalizeUnlockedStages(stages) {
  // v4.3.3 Codex #4：base 从 framework 改 schedule（起点 stage）
  // F100：基集改从 contracts.START_STAGES 取——material 也是永远解锁的起点，此前漏掉导致备课空间锁死
  const base = START_STAGES.slice();
  const extra = Array.isArray(stages) ? stages : [];
  // 同时滤掉残留的 'framework'（老数据兼容）
  return Array.from(new Set([...base, ...extra.filter((s) => s && s !== 'framework')]));
}

async function ensureWorkflowStateForNotebook(notebookId) {
  const notebook = await db.getNotebookById(notebookId);
  if (!notebook) return null;
  const existing = await db.getWorkflowState(notebookId) || getDefaultWorkflowState(notebookId);
  // v4.3.3 Codex Round 3 #4：framework 已退役，老 notebook 字段若残留也回归 schedule
  const rawCurrentStage = notebook.currentStage || existing.currentStage || 'schedule';
  const currentStage = rawCurrentStage === 'framework' ? 'schedule' : rawCurrentStage;
  const unlockedStages = normalizeUnlockedStages(existing.unlockedStages || ['schedule']);
  // 2026-09-08 线上 [db-slow]：页面加载十几个读接口各自走到这里，每个都 upsert（FOR UPDATE 行锁）→ 串成 600 ms 一串。
  //   读不该写：已落库且算出来一模一样时直接返回，只有真有差异（老数据补字段 / 阶段漂移）才写。
  const same = existing && existing.notebookId != null
    && existing.currentStage === currentStage
    && Array.isArray(existing.unlockedStages) && existing.unlockedStages.length === unlockedStages.length
    && existing.unlockedStages.every((x, i) => x === unlockedStages[i]);
  const next = same ? existing : await db.upsertWorkflowState(notebookId, {
    ...existing,
    currentStage,
    unlockedStages
  });
  if (notebook.currentStage !== currentStage) {
    await db.updateNotebook(notebookId, { currentStage });
  }
  return next;
}

async function buildFrameworkPreviewMarkdown(notebookId) {
  const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
  if (!notebook) return null;
  const framework = await db.getCurrentFramework(notebookId);
  if (!framework) return null;
  const modules = await db.getModulesByNotebook(notebookId);
  const schedule = await db.getTeachingSchedule(notebookId);
  const markdown = buildFrameworkMarkdown({
    notebook,
    framework,
    modules,
    schedule
  });
  return {
    notebook,
    framework,
    modules,
    schedule,
    markdown
  };
}

async function syncFrameworkArtifacts(notebookId, options = {}) {
  const bundle = await buildFrameworkPreviewMarkdown(notebookId);
  if (!bundle) return null;
  const workflow = await ensureWorkflowStateForNotebook(notebookId) || getDefaultWorkflowState(notebookId);
  const isConfirmed = Boolean(options.confirmed || (workflow.unlockedStages || []).includes('lecture'));
  // Phase-6 M2.2：用户操作触发同步时加锁
  const lockPatch = options.userInitiated === true ? { lockedByUser: true } : {};
  const quality = options.quality || {};
  const evidence = buildArtifactEvidence({
    stage: 'framework',
    quality,
    sourceRefs: [
      { kind: 'notebook', ref: String(notebookId), label: bundle.notebook.name || '课程' }
    ],
    reviewReasons: options.reviewReasons || []
  });
  const draftStatus = evidence.reviewFlags.length ? 'review_needed' : 'generated';
  const frameworkJsonSource = JSON.stringify(bundle.framework.content || {}, null, 2);
  const currentJsonArtifactId = workflow?.currentArtifactRefs?.frameworkJsonId;
  const currentPreviewArtifactId = workflow?.currentArtifactRefs?.frameworkPreviewId;
  let jsonArtifact = null;
  if (currentJsonArtifactId) {
    try {
      jsonArtifact = await updateTrackedArtifact(currentJsonArtifactId, {
        title: `${bundle.notebook.name}-framework-json`,
        content: bundle.framework.content || {},
        previewText: frameworkJsonSource,
        format: 'json',
        status: isConfirmed ? 'confirmed' : draftStatus,
        confirmed: isConfirmed,
        reviewFlags: evidence.reviewFlags,
        validationResults: evidence.validationResults,
        sourceRefs: evidence.sourceRefs,
        blockingIssues: evidence.blockingIssues,
        lifecycle: {
          generatedAt: new Date().toISOString(),
          confirmedAt: isConfirmed ? new Date().toISOString() : null
        },
        ...lockPatch
      });
    } catch {
      jsonArtifact = null;
    }
  }
  if (!jsonArtifact) {
    jsonArtifact = await createTrackedArtifact(notebookId, {
      notebookId,
      type: 'framework_json',
      stage: 'framework',
      title: `${bundle.notebook.name}-framework-json`,
      content: bundle.framework.content || {},
      format: 'json',
      status: isConfirmed ? 'confirmed' : draftStatus,
      confirmed: isConfirmed,
      previewText: frameworkJsonSource,
      reviewFlags: evidence.reviewFlags,
      validationResults: evidence.validationResults,
      sourceRefs: evidence.sourceRefs,
      blockingIssues: evidence.blockingIssues,
      ...lockPatch
    });
  }

  let previewArtifact = null;
  if (currentPreviewArtifactId) {
    try {
      previewArtifact = await updateTrackedArtifact(currentPreviewArtifactId, {
        title: `${bundle.notebook.name}-framework-preview`,
        content: bundle.markdown,
        previewText: bundle.markdown,
        format: 'md',
        status: isConfirmed ? 'confirmed' : draftStatus,
        confirmed: isConfirmed,
        sourceArtifactIds: [jsonArtifact.id],
        reviewFlags: evidence.reviewFlags,
        validationResults: evidence.validationResults,
        sourceRefs: [...evidence.sourceRefs, { kind: 'artifact', ref: String(jsonArtifact.id), label: 'framework-json' }],
        blockingIssues: evidence.blockingIssues,
        lifecycle: {
          generatedAt: new Date().toISOString(),
          confirmedAt: isConfirmed ? new Date().toISOString() : null
        },
        ...lockPatch
      });
    } catch {
      previewArtifact = null;
    }
  }
  if (!previewArtifact) {
    previewArtifact = await createTrackedArtifact(notebookId, {
      notebookId,
      type: 'framework_preview_md',
      stage: 'framework',
      title: `${bundle.notebook.name}-framework-preview`,
      content: bundle.markdown,
      format: 'md',
      status: isConfirmed ? 'confirmed' : draftStatus,
      confirmed: isConfirmed,
      previewText: bundle.markdown,
      sourceArtifactIds: [jsonArtifact.id],
      reviewFlags: evidence.reviewFlags,
      validationResults: evidence.validationResults,
      sourceRefs: [...evidence.sourceRefs, { kind: 'artifact', ref: String(jsonArtifact.id), label: 'framework-json' }],
      blockingIssues: evidence.blockingIssues,
      ...lockPatch
    });
  }

  const unlockedStages = normalizeUnlockedStages(
    options.unlockLecture ? [...(workflow.unlockedStages || []), 'lecture'] : workflow.unlockedStages
  );
  await db.upsertWorkflowState(notebookId, {
    // v4.3.3 Codex Round 4 #2：framework fallback 最后一处也清掉（D14.2 触底）
    currentStage: options.nextStage || workflow.currentStage || 'schedule',
    unlockedStages,
    currentArtifactRefs: {
      frameworkJsonId: jsonArtifact.id,
      frameworkPreviewId: previewArtifact.id
    }
  });
  const nextWorkflow = await syncWorkflowStageAvailability(notebookId, {
    preferredStage: options.nextStage || workflow.currentStage || 'schedule'  // v4.3.3 Codex #4: framework → schedule
  });
  return {
    ...bundle,
    workflowState: nextWorkflow,
    artifacts: {
      frameworkJson: jsonArtifact,
      frameworkPreview: previewArtifact
    }
  };
}

async function applyConfirmedModuleImagesToFramework(notebookId) {
  const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
  const currentFramework = await db.getCurrentFramework(notebookId);
  if (!notebook || !currentFramework) {
    throw new Error('Current framework not found');
  }

  const content = currentFramework.content || {};
  const cloned = JSON.parse(JSON.stringify(content || {}));
  const frameworkModules = Array.isArray(cloned.modules) ? cloned.modules : [];
  const modules = await db.getModulesByNotebook(notebookId);

  cloned.modules = frameworkModules.map((item, index) => {
    const match = modules.find((m) => {
      const numberHit = Number(m.moduleNumber) > 0 && Number(m.moduleNumber) === Number(item.number || index + 1);
      const nameHit = String(m.name || '').trim() && String(m.name || '').trim() === String(item.name || '').trim();
      return numberHit || nameHit;
    });
    if (!match) return item;
    const structurePath = match?.content?.structureImagePath || '';
    const structureUrl = match?.content?.structureImageUrl || '';
    const structureMeta = match?.content?.structureImageMeta || null;
    if (!structurePath && !structureUrl) return item;
    return {
      ...item,
      structureImagePath: structurePath,
      structureImageUrl: structureUrl,
      structureImageMeta: structureMeta
    };
  });

  return await db.createFramework(notebookId, cloned, 'append');
}

async function buildFrameworkStageBundle(notebookId) {
  const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
  if (!notebook) {
    throw new Error('Notebook not found');
  }
  const syncResult = await syncFrameworkArtifacts(notebookId) || {};
  return {
    notebook,
    workflowState: syncResult.workflowState || await ensureWorkflowStateForNotebook(notebookId),
    frameworkRecord: await db.getCurrentFramework(notebookId),
    frameworkVersions: await db.listFrameworks(notebookId),
    modules: await db.getModulesByNotebook(notebookId),
    schedule: await db.getTeachingSchedule(notebookId) || [],
    resources: await db.listResources({ notebookId }),
    workspace: {
      rootPath: notebook.workspacePath || ensureNotebookWorkspaceDirs(notebook)
    },
    artifacts: await db.listArtifacts({ notebookId, stage: 'framework' })
  };
}

async function buildV2BaseBundle(notebookId) {
  const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
  if (!notebook) {
    throw new Error('Notebook not found');
  }
  return {
    notebook,
    workflowState: await ensureWorkflowStateForNotebook(notebookId),
    frameworkRecord: await db.getCurrentFramework(notebookId),
    frameworkVersions: await db.listFrameworks(notebookId),
    modules: await db.getModulesByNotebook(notebookId),
    schedule: await db.getTeachingSchedule(notebookId) || [],
    resources: await db.listResources({ notebookId }),
    workspace: {
      rootPath: notebook.workspacePath || ensureNotebookWorkspaceDirs(notebook)
    }
  };
}

function asPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function uniqueBy(items, keyFn) {
  const seen = new Set();
  return asArray(items).filter((item) => {
    const key = keyFn(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toValidationResults(stage, quality = {}, source = 'runtime') {
  const errors = asArray(quality.errors).map((message, index) => ({
    id: `${stage}-error-${index + 1}`,
    stage,
    source,
    severity: 'error',
    blocking: true,
    message: String(message || '')
  }));
  const warnings = asArray(quality.warnings).map((message, index) => ({
    id: `${stage}-warning-${index + 1}`,
    stage,
    source,
    severity: 'warning',
    blocking: false,
    message: String(message || '')
  }));
  return [...errors, ...warnings];
}

function toBlockingIssues(validationResults = []) {
  return asArray(validationResults)
    .filter((item) => item && item.blocking && String(item.message || '').trim())
    .map((item) => String(item.message || '').trim());
}

function toReviewFlags({ stage, quality = {}, reasons = [] }) {
  const qualityReasons = quality?.reviewNeeded === true
    ? asArray(quality.reviewReasons).map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  return uniqueBy(
    [...qualityReasons, ...asArray(reasons).map((item) => String(item || '').trim()).filter(Boolean)].map((reason, index) => ({
      id: `${stage}-review-${index + 1}`,
      stage,
      reason
    })),
    (item) => `${item.stage}:${item.reason}`
  );
}

function buildArtifactEvidence({ stage, quality = {}, sourceRefs = [], reviewReasons = [] }) {
  const validationResults = toValidationResults(stage, quality, 'runtime');
  return {
    validationResults,
    blockingIssues: toBlockingIssues(validationResults),
    reviewFlags: toReviewFlags({ stage, quality, reasons: reviewReasons }),
    sourceRefs: uniqueBy(
      asArray(sourceRefs)
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          kind: String(item.kind || 'artifact'),
          ref: String(item.ref || ''),
          label: String(item.label || '')
        }))
        .filter((item) => item.ref),
      (item) => `${item.kind}:${item.ref}`
    )
  };
}

function emitBackendEvent(event = {}) {
  const emitted = backendEventBus?.emit({
    scope: event.scope || 'workflow',
    type: event.type || 'unknown',
    stage: event.stage || '',
    notebookId: Number(event.notebookId) || null,
    artifactId: event.artifactId || null,
    payload: event.payload || {}
  });
  // ══════════════════════════════════════════════════════════════════════
  // 2026-08-10 Sprint C2（审计 G-2）：失效事件总线最小版。
  //   本函数是全部重要变更（确认/生成/解锁/归档）的单一咽喉——在此把失效信号
  //   推给渲染层，各面板不再各自揣缓存猜"我旧没旧"。这就是"延迟性"家族
  //   （bug 04/07/10：确认了下游看不见、回切一下才出现）的机制级解药。
  //   广播失败绝不影响事件本身（best-effort）。
  // ══════════════════════════════════════════════════════════════════════
  try {
    const { BrowserWindow } = require('electron');
    BrowserWindow.getAllWindows().forEach((w) => {
      if (!w.isDestroyed()) {
        w.webContents.send('v2:invalidate', {
          notebookId: Number(event.notebookId) || null,
          scope: event.scope || 'workflow',
          type: event.type || 'unknown',
          stage: event.stage || '',
          at: Date.now(),
        });
      }
    });
  } catch (_) { /* 窗口未就绪等场景静默 */ }
  return emitted;
}

async function syncWorkflowStageAvailability(notebookId, options = {}) {
  const workflow = await ensureWorkflowStateForNotebook(notebookId) || getDefaultWorkflowState(notebookId);
  const artifacts = await db.listArtifacts({ notebookId });
  const unlockedStages = normalizeUnlockedStages(computeUnlockedStages(artifacts));
  // v4.3.3 Codex Round 3 #4：framework fallback 全清，统一改 schedule
  const previousUnlocked = normalizeUnlockedStages(workflow.unlockedStages || ['schedule']);
  const preferredStage = String(options.preferredStage || workflow.currentStage || 'schedule').trim();
  const nextStage = unlockedStages.includes(preferredStage)
    ? preferredStage
    : unlockedStages[unlockedStages.length - 1] || 'schedule';
  const nextWorkflow = await db.upsertWorkflowState(notebookId, {
    currentStage: nextStage,
    unlockedStages
  });
  await db.updateNotebook(notebookId, { currentStage: nextStage });

  unlockedStages
    .filter((stage) => !previousUnlocked.includes(stage))
    .forEach((stage) => {
      emitBackendEvent({
        notebookId,
        scope: 'workflow',
        type: 'stage.unlocked',
        stage,
        payload: {
          unlockedStage: stage,
          previousUnlocked,
          unlockedStages
        }
      });
    });

  return nextWorkflow;
}

function collectFrameworkStructureSlots(modules = []) {
  return asArray(modules).flatMap((moduleItem, index) => {
    const imagePath = String(moduleItem?.content?.structureImagePath || moduleItem?.structureImagePath || '').trim();
    const imageUrl = String(moduleItem?.content?.structureImageUrl || moduleItem?.structureImageUrl || '').trim();
    if (!imagePath && !imageUrl) return [];
    return [{
      id: String(moduleItem?.id || `framework-module-${index + 1}`),
      title: String(moduleItem?.name || `模块${index + 1}`),
      imagePath,
      imageUrl,
      insertAfterLineIndex: -1
    }];
  });
}

async function buildFrameworkPublicationBundle(notebookId, options = {}) {
  const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
  if (!notebook) {
    throw new Error('Notebook not found');
  }
  const framework = await db.getCurrentFramework(notebookId);
  if (!framework) {
    throw new Error('Current framework not found');
  }
  const modules = await db.getModulesByNotebook(notebookId);
  const schedule = await db.getTeachingSchedule(notebookId);
  const workflow = await ensureWorkflowStateForNotebook(notebookId);
  const structureSlots = asArray(options.structureSlots).length
    ? asArray(options.structureSlots)
    : collectFrameworkStructureSlots(modules);
  const frameworkArtifactIds = [
    workflow?.currentArtifactRefs?.frameworkJsonId,
    workflow?.currentArtifactRefs?.frameworkPreviewId
  ].filter(Boolean);
  const infographicArtifacts = (await db.listArtifacts({ notebookId, type: 'framework_infographic', stage: 'framework' }))
    .filter((item) => item.confirmed);
  return {
    notebook,
    framework,
    modules,
    schedule,
    workflow,
    ...buildFrameworkPublicationContract({
      notebookId,
      notebook,
      framework,
      modules,
      schedule,
      structureSlots,
      discussionDraft: options.discussionDraft,
      frameworkArtifactIds,
      infographicArtifacts,
      buildFrameworkMarkdown,
      mergeDiscussionWithInfographics,
      resolveDiscussionMarkdown
    })
  };
}

async function buildLecturePublicationBundle(notebookId, options = {}) {
  const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
  if (!notebook) {
    throw new Error('Notebook not found');
  }
  const workflow = await ensureWorkflowStateForNotebook(notebookId);
  const lectureFinalArtifact = await resolveArtifactByRefOrLatest(notebookId, 'lectureFinalId', 'lecture_final', 'lecture');
  const lectureDraftsArtifact = await resolveArtifactByRefOrLatest(notebookId, 'lectureDraftsId', 'lecture_drafts', 'lecture');
  return {
    notebook,
    workflow,
    lectureFinalArtifact,
    lectureDraftsArtifact,
    ...buildLecturePublicationContract({
      notebookId,
      notebook,
      lectureFinalArtifact,
      lectureDraftsArtifact,
      lectureTitle: options.lectureTitle,
      lectureScript: options.lectureScript,
      mergeReport: options.mergeReport
    })
  };
}

async function buildPptPublicationBundle(notebookId, options = {}) {
  const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
  if (!notebook) {
    throw new Error('Notebook not found');
  }
  const workflow = await ensureWorkflowStateForNotebook(notebookId);
  const modules = await db.getModulesByNotebook(notebookId);
  const framework = await db.getCurrentFramework(notebookId);
  // 2026-08-14 按节导出门禁错位修复（老师实测：已确认第10节，导出仍报"页级框架尚未确认"）：
  //   旧逻辑取"session ref 或全局最新"的 outline——按节导出时查的可能是**别的节**（未确认/空壳）。
  //   按节导出必须查该节自己的 outline（metadata.lessonNumber 匹配的最新一份）。
  const exportLn = Number(options.exportLessonNumber) || 0;
  let outlineArtifact = null;
  if (exportLn > 0) {
    outlineArtifact = (await db.listArtifacts({ notebookId, type: 'ppt_outline', stage: 'ppt' }))
      .filter((a) => Number(a?.metadata?.lessonNumber) === exportLn)
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0] || null;
    if (!outlineArtifact) {
      console.warn(`[ppt-publication] 第${exportLn}节没有独立 outline artifact，回退全局最新（门禁按全局判）`);
    }
  }
  if (!outlineArtifact) {
    outlineArtifact = await resolveArtifactByRefOrLatest(notebookId, 'pptOutlineId', 'ppt_outline', 'ppt');
  }
  const outlineContent = asPlainObject(outlineArtifact?.content);
  const pageImageArtifacts = (await db.listArtifacts({ notebookId, type: 'ppt_page_image', stage: 'ppt' }))
    .filter((item) => item.confirmed || item.status === 'generated');
  return {
    notebook,
    workflow,
    modules,
    framework,
    outlineArtifact,
    ...buildPptPublicationContract({
      notebookId,
      outlineArtifact,
      outlineContent,
      pptPages: options.pptPages,
      pptOutline: options.pptOutline,
      templateKey: options.templateKey,
      lectureScript: options.lectureScript,
      templateBackground: options.templateBackground,
      pageImageArtifacts
    })
  };
}

async function resolveArtifactByRefOrLatest(notebookId, refKey, type, stage) {
  const workflow = await ensureWorkflowStateForNotebook(notebookId);
  const refId = workflow?.currentArtifactRefs?.[refKey];
  if (refId) {
    const byRef = (await db.listArtifacts({ notebookId, stage })).find((item) => Number(item.id) === Number(refId));
    if (byRef) return byRef;
  }
  return await db.getLatestArtifact(notebookId, type, stage);
}

async function upsertStageArtifact(notebookId, options = {}) {
  const workflow = await ensureWorkflowStateForNotebook(notebookId);
  const refKey = String(options.refKey || '').trim();
  const evidence = buildArtifactEvidence({
    stage: options.stage || 'framework',
    quality: options.quality || {},
    sourceRefs: options.sourceRefs || [],
    reviewReasons: options.reviewReasons || []
  });
  const patch = {
    notebookId,
    type: options.type || 'unknown',
    stage: options.stage || 'framework',
    title: options.title || options.type || '未命名产物',
    content: options.content ?? null,
    format: options.format || 'json',
    status: options.status || 'generated',
    confirmed: Boolean(options.confirmed),
    storagePath: options.storagePath || null,
    previewText: options.previewText || null,
    parentArtifactId: options.parentArtifactId || null,
    sourceArtifactIds: Array.isArray(options.sourceArtifactIds) ? options.sourceArtifactIds : [],
    diffSummary: options.diffSummary || null,
    reviewFlags: Array.isArray(options.reviewFlags) ? options.reviewFlags : evidence.reviewFlags,
    validationResults: Array.isArray(options.validationResults) ? options.validationResults : evidence.validationResults,
    sourceRefs: Array.isArray(options.sourceRefs) ? options.sourceRefs : evidence.sourceRefs,
    blockingIssues: Array.isArray(options.blockingIssues) ? options.blockingIssues : evidence.blockingIssues,
    lifecycle: options.lifecycle && typeof options.lifecycle === 'object'
      ? options.lifecycle
      : {
          generatedAt: new Date().toISOString(),
          confirmedAt: options.confirmed ? new Date().toISOString() : null
        }
  };
  // 2026-05-17 v4.2.0：metadata 透传（之前漏，导致 ppt_outline 无节课信息，confirm 学时验证误报）
  if (options.metadata && typeof options.metadata === 'object') {
    patch.metadata = options.metadata;
  }
  // Phase-6 M2.2：用户手动 save/confirm 时锁定（Q2 选项 C 的第二种触发场景）
  // 仅当显式 userInitiated=true 时才设 lockedByUser=true；
  // Agent 调用路径默认 userInitiated=false，让 db.updateArtifact 自行处理 confirmed 联动
  if (options.userInitiated === true) {
    patch.lockedByUser = true;
  }

  // 2026-06-07：按节持久化（修批量 PPT 互相覆盖）——传 options.lessonNumber>0 时，
  //   目标定位到"本 notebook 该节同类已有产物"，而不是单一 refKey（pptOutlineId 等每 notebook 一份）。
  //   这样批量给 N 节生成各得各的 artifact，不再最后一节覆盖前面。不传 lessonNumber 的旧调用行为不变。
  const lessonNo = Number(options.lessonNumber) || 0;
  let perLessonTargetId = null;
  if (lessonNo > 0) {
    patch.metadata = { ...(patch.metadata || {}), lessonNumber: lessonNo };
    try {
      const existing = (typeof db.listArtifacts === 'function'
        ? await db.listArtifacts({ notebookId, type: options.type, stage: options.stage })
        : [])
        .filter((a) => a.status !== 'deleted' && Number(a.metadata?.lessonNumber) === lessonNo)
        .sort((a, b) => Number(b.id) - Number(a.id))[0];
      perLessonTargetId = existing?.id || null;
    } catch { perLessonTargetId = null; }
  }

  // 2026-06-08 修：传了 lessonNumber 时，按节解析为准——找到本节产物就更新，
  //   找不到就【新建】（绝不回退到单一 refKey，否则会覆盖别节的产物，正是批量只活一节的根因）。
  //   仅当未传 lessonNumber（旧调用）才用 refKey。
  let artifact = null;
  const refId = lessonNo > 0
    ? perLessonTargetId                                  // 按节：命中则更新，未命中=null→下面 create 新
    : (refKey ? workflow?.currentArtifactRefs?.[refKey] : null);
  if (refId) {
    try {
      artifact = await updateTrackedArtifact(refId, patch);
    } catch {
      artifact = null;
    }
  }
  if (!artifact) {
    artifact = await createTrackedArtifact(notebookId, patch);
  }
  if (refKey) {
    await db.upsertWorkflowState(notebookId, {
      currentArtifactRefs: {
        [refKey]: artifact.id
      }
    });
  }
  return artifact;
}

async function createTrackedArtifact(notebookId, patch = {}) {
  return artifactTracker
    ? artifactTracker.create(notebookId, patch)
    : await db.createArtifact({ notebookId, ...patch });
}

async function updateTrackedArtifact(artifactId, patch = {}) {
  return artifactTracker
    ? artifactTracker.update(artifactId, patch)
    : await db.updateArtifact(artifactId, patch);
}

function summarizeLectureDrafts(drafts) {
  const safe = asPlainObject(drafts);
  return ['a', 'b', 'c']
    .map((key) => {
      const text = String(safe[key] || '').replace(/\s+/g, ' ').trim();
      return `${key.toUpperCase()}:${text.slice(0, 32) || '空'}`;
    })
    .join(' ');
}

function normalizeLectureStagePayload(payload = {}) {
  const drafts = asPlainObject(payload.drafts);
  const selectedDraft = String(payload.selectedDraft || 'a').toLowerCase();
  return {
    instruction: String(payload.instruction || '').trim(),
    drafts: {
      a: String(drafts.a || ''),
      b: String(drafts.b || ''),
      c: String(drafts.c || '')
    },
    selectedDraft: ['a', 'b', 'c'].includes(selectedDraft) ? selectedDraft : 'a',
    finalScript: String(payload.finalScript || '')
  };
}

async function buildLectureStageBundle(notebookId) {
  const base = await buildV2BaseBundle(notebookId);
  // D9.1（2026-05-18）：per-lesson 聚合模式
  //   旧 BUG：只读最新 1 份 lecture_final，把 4 学时一节课的 5210 字当成整门 72 学时校验 → 误报"字数严重偏少"
  //   新逻辑：把所有 per-lesson artifact（metadata.lessonNumber 标记）聚合成 1 个"门级讲稿"喂给校验器
  // 2026-08-18 烟囱测试：软删（status='deleted'）产物不算现役——不进右栏产物面板，也不进按节聚合统计
  const allLectureArtifacts = (await db.listArtifacts({ notebookId, stage: 'lecture' }) || [])
    .filter((a) => a?.status !== 'deleted');
  const perLessonArtifacts = allLectureArtifacts.filter((a) =>
    a.type === 'lecture_final' && Number(a.metadata?.lessonNumber) > 0
  );

  let lectureData;
  if (perLessonArtifacts.length > 0) {
    // ── per-lesson 聚合模式 ──
    const sortedLessons = perLessonArtifacts
      .slice()
      .sort((a, b) => (Number(a.metadata?.lessonNumber) || 0) - (Number(b.metadata?.lessonNumber) || 0));
    const concatScripts = sortedLessons
      .map((a) => String(a.content?.finalScript || a.content?.draftScript || ''))
      .filter(Boolean)
      .join('\n\n=== 节课分隔 ===\n\n');
    const totalLessonHours = sortedLessons.reduce(
      (s, a) => s + (Number(a.metadata?.theoryHours) || 0) + (Number(a.metadata?.practiceHours) || 0),
      0
    );
    // 吕老师0609视频修复：按节口播字数明细——质检按"每节自己的学时"校验并点名，
    //   不再聚合成"28学时建议61600-84000字"这种老师看不懂的巨数。
    const lessonNarrationBreakdown = sortedLessons.map((a) => ({
      lessonNumber: Number(a.metadata?.lessonNumber) || 0,
      hours: (Number(a.metadata?.theoryHours) || 0) + (Number(a.metadata?.practiceHours) || 0),
      narrationChars: qualityTeacherNarrationCharCount(String(a.content?.finalScript || a.content?.draftScript || ''))
    }));
    const confirmedLessons = sortedLessons.filter((a) => a.confirmed === true);
    const confirmedHours = confirmedLessons.reduce(
      (s, a) => s + (Number(a.metadata?.theoryHours) || 0) + (Number(a.metadata?.practiceHours) || 0),
      0
    );
    lectureData = {
      instruction: '',
      drafts: { a: '', b: '', c: '' },     // 新流程不再有 ABC，留空
      selectedDraft: 'a',
      finalScript: concatScripts,           // 聚合所有节稿
      artifacts: allLectureArtifacts,
      // 给 stage 卡片显示用：per-lesson 聚合统计
      perLessonMode: true,
      perLessonStats: {
        totalLessons: sortedLessons.length,
        confirmedLessons: confirmedLessons.length,
        totalLessonHours,
        confirmedHours,
        sumScriptChars: concatScripts.length,
        notebookTotalHours: Number(base.notebook?.totalHours) || 0,
        // 吕老师0609：按节口播字数明细（质检按节校验 + 点名哪节偏少）
        lessonNarrationBreakdown,
      },
    };
  } else {
    // ── 老的 single-lecture 模式（向后兼容）──
    const draftsArtifact = await resolveArtifactByRefOrLatest(notebookId, 'lectureDraftsId', 'lecture_drafts', 'lecture');
    const finalArtifact = await resolveArtifactByRefOrLatest(notebookId, 'lectureFinalId', 'lecture_final', 'lecture');
    const draftsContent = asPlainObject(draftsArtifact?.content);
    const finalContent = asPlainObject(finalArtifact?.content);
    lectureData = {
      instruction: String(finalContent.instruction || draftsContent.instruction || ''),
      drafts: {
        a: String(asPlainObject(draftsContent.drafts).a || ''),
        b: String(asPlainObject(draftsContent.drafts).b || ''),
        c: String(asPlainObject(draftsContent.drafts).c || '')
      },
      selectedDraft: String(finalContent.selectedDraft || draftsContent.selectedDraft || 'a'),
      finalScript: String(finalContent.finalScript || ''),
      artifacts: allLectureArtifacts,
      perLessonMode: false,
    };
  }
  return {
    ...base,
    artifacts: lectureData.artifacts,
    lectureData
  };
}

function normalizePptPage(page = {}, index = 0) {
  return {
    id: String(page.id || `ppt-page-${index + 1}`),
    pageKey: String(page.pageKey || page.id || `ppt-page-${index + 1}`),
    pageNumber: Number(page.pageNumber) || index + 1,
    pageType: String(page.pageType || '内容页'),
    title: String(page.title || `第${index + 1}页`),
    subtitle: String(page.subtitle || ''),
    summary: String(page.summary || ''),
    narrativeGoal: String(page.narrativeGoal || ''),
    keyContent: page.keyContent || '',
    visual: String(page.visual || ''),
    layout: String(page.layout || ''),
    moduleId: String(page.moduleId || ''),
    needImage: typeof page.needImage === 'boolean' ? page.needImage : true,
    imagePrompt: String(page.imagePrompt || ''),
    imagePath: String(page.imagePath || ''),
    imageUrl: String(page.imageUrl || ''),
    // 配图重平衡B：抠图对象模式（透明抠图 + 主题底色面板）
    cutoutMode: Boolean(page.cutoutMode),
    cutoutImagePath: String(page.cutoutImagePath || ''),
    imageModel: String(page.imageModel || PPT_FIXED_IMAGE_MODEL),
    imageAspect: String(page.imageAspect || '16:9'),
    imageQuality: String(page.imageQuality || 'low'),
    referenceImagePath: String(page.referenceImagePath || ''),
    referenceImageUrl: String(page.referenceImageUrl || ''),
    referenceImageName: String(page.referenceImageName || ''),
    // 2026-08-11 文图双注入（老师拍板）：页级参考图的 AI 解读文字（配色/线条/构图的可量化特征）
    referenceImageDirective: String(page.referenceImageDirective || ''),
    // 2026-08-14 内容泄漏硬开关：本页禁用图生图（只保留风格文字指令）——指令压不住泄漏时的确定性兜底
    disableRefImage: Boolean(page.disableRefImage),
    // 2026-05-16 v4.1.4 Phase 2：AI 自主排版三字段
    layoutType: String(page.layoutType || ''),
    accentColor: String(page.accentColor || ''),
    themeMode: String(page.themeMode || ''),
    // 速记本 / 互动 / 数据点 / 案例（V2 pipeline 输出，保留）
    speakerNotes: String(page.speakerNotes || ''),
    dataPoint: String(page.dataPoint || ''),
    caseExample: String(page.caseExample || ''),
    interactionPrompt: String(page.interactionPrompt || ''),
    sourceSection: String(page.sourceSection || ''),
    // 🔥 2026-05-16 v4.1.4 真相揭露 bug 修复：
    //   动态练习页字段必须保留！否则 7 道题被 normalizer 整个剥掉，
    //   顶部"练习题 (0 · 失败)"和卡片"共 7 题"打架。
    exercises: Array.isArray(page.exercises) ? page.exercises : [],
    exerciseHtml: String(page.exerciseHtml || ''),
    // 失败标记（Q4 fix 时 placeholder page 带的字段，也要保留）
    _generationFailed: Boolean(page._generationFailed),
    _failureReason: String(page._failureReason || '')
  };
}

function normalizePptStagePayload(payload = {}) {
  const pptPages = Array.isArray(payload.pptPages)
    ? payload.pptPages.map((item, index) => normalizePptPage(item, index))
    : [];
  const selectedPageId = String(payload.selectedPageId || pptPages[0]?.id || '');
  // 2026-05-16 v4.1.4 Phase 2：保留整门课主色（AI 推断或老师指定）
  const mainAccentColor = String(payload.mainAccentColor || '').trim();
  // 2026-05-16 v4.1.4 Q2-②：保留 imageQuality 设置（low / medium / high）
  const imageQuality = ['low', 'medium', 'high'].includes(payload.imageQuality)
    ? payload.imageQuality
    : 'medium';
  // 2026-05-16 v4.1.4 真 P2：PPT 节课上下文（生成 PPT 时绑定的节课信息）
  //   用于 confirm 阶段按节课学时校验页数门槛，而不是用整门课 36 学时
  const lessonContext = payload.lessonContext && typeof payload.lessonContext === 'object'
    ? {
        lessonId: Number(payload.lessonContext.lessonId) || null,
        lessonNumber: Number(payload.lessonContext.lessonNumber) || 0,
        topic: String(payload.lessonContext.topic || ''),
        chapter: String(payload.lessonContext.chapter || ''),
        theoryHours: Number(payload.lessonContext.theoryHours) || 0,
        practiceHours: Number(payload.lessonContext.practiceHours) || 0,
        totalHours: Number(payload.lessonContext.totalHours) || 0,
      }
    : null;
  // 2026-08-08 外部参考持久化（老师实测事故：确认好的参考重启即清零，配图风格
  //   生成时已是空指令——"没被采用"的真相是"已丢失"）。白名单收窄清洗；
  //   imageBase64 不持久化（多 MB 大字段），重启后配图参考保留生效所需的 directive。
  const externalReferences = Array.isArray(payload.externalReferences)
    ? payload.externalReferences.slice(0, 20).map((r) => (r && typeof r === 'object' ? {
        _rid: String(r._rid || ''),
        kind: String(r.kind || 'text'),
        purpose: String(r.purpose || 'content'),
        filename: String(r.filename || ''),
        sourceUrl: String(r.sourceUrl || ''),
        digest: String(r.digest || '').slice(0, 4000),
        content: String(r.content || '').slice(0, 8000),
        imageStyleDirective: String(r.imageStyleDirective || ''),
        // 2026-08-10 图生图：参考图原件落盘路径（小字符串，可持久化；imageBase64 仍不入库）
        imageFilePath: String(r.imageFilePath || ''),
        templateSuggestion: r.templateSuggestion && typeof r.templateSuggestion === 'object' ? {
          templateKey: String(r.templateSuggestion.templateKey || ''),
          accentColor: String(r.templateSuggestion.accentColor || ''),
          reason: String(r.templateSuggestion.reason || '').slice(0, 200),
        } : null,
        confirmed: r.confirmed === true,
        status: String(r.status || ''),
      } : null)).filter(Boolean)
    : null;   // null = 本次调用没带该字段（批量确认等），持久化时跳过不清空
  return {
    templateKey: PPT_TEMPLATE_PRESETS[payload.templateKey] ? String(payload.templateKey) : 'pro_minimalist',
    mainAccentColor,
    imageQuality,
    lessonContext,
    externalReferences,
    pptOutline: String(payload.pptOutline || ''),
    pptPages,
    selectedPageId
  };
}

// 2026-08-08 节次感知（老师实测事故：页 id 每节都叫 ppt-page-N，纯 pageId 查找会
//   让第2节的配图**覆盖**第1节的图片产物）。传 lessonNumber 时：先找节次一致的，
//   其次认领无节次的旧图（顺带升级归属）；**绝不认领别节的图**。
async function findPptPageImageArtifact(notebookId, pageId, lessonNumber = 0) {
  const hits = (await db.listArtifacts({ notebookId, type: 'ppt_page_image', stage: 'ppt' })).filter((item) => {
    const content = asPlainObject(item.content);
    return String(content.pageId || '') === String(pageId || '');
  });
  if (!hits.length) return null;
  const ln = Number(lessonNumber) || 0;
  if (!ln) return hits[0];
  return hits.find((a) => Number(asPlainObject(a.content).lessonNumber) === ln)
    || hits.find((a) => !Number(asPlainObject(a.content).lessonNumber))
    || null;
}

async function upsertPptPageImageArtifacts(notebookId, pptPages, options = {}) {
  const sourceArtifactIds = Array.isArray(options.sourceArtifactIds) ? options.sourceArtifactIds : [];
  const optLessonNumber = Number(options.lessonNumber) || 0;
  const results = [];
  const pagesWithImage = (Array.isArray(pptPages) ? pptPages : [])
    .filter((page) => String(page.imagePath || page.imageUrl || '').trim());
  for (const page of pagesWithImage) {
      const existing = await findPptPageImageArtifact(notebookId, page.id, optLessonNumber);
      const patch = {
        notebookId,
        type: 'ppt_page_image',
        stage: 'ppt',
        title: `PPT页图-第${page.pageNumber || 0}页-${page.title || '未命名页面'}`,
        content: {
          pageId: page.id,
          pageNumber: page.pageNumber,
          // 2026-08-08 节次必须随写保留：此前确认路径的 content 缺这个字段，
          //   把生成路径写好的节次**抹掉** → 回贴退化成 pageId 匹配 → 跨节串图
          lessonNumber: optLessonNumber
            || Number(page._lessonNumber)
            || Number(asPlainObject(existing?.content).lessonNumber)
            || 0,
          title: page.title || '',
          summary: page.summary || '',
          imagePrompt: page.imagePrompt || '',
          imagePath: page.imagePath || '',
          imageUrl: page.imageUrl || '',
          imageModel: page.imageModel || PPT_FIXED_IMAGE_MODEL,
          taskId: getPptPageTaskId(notebookId, page.id)
        },
        format: 'json',
        status: options.status || 'generated',
        confirmed: Boolean(options.confirmed),
        storagePath: page.imagePath || null,
        previewText: page.title || '',
        parentArtifactId: options.parentArtifactId || null,
        sourceArtifactIds
      };
      if (existing?.id) {
        results.push(await updateTrackedArtifact(existing.id, patch));
        continue;
      }
      results.push(await createTrackedArtifact(notebookId, patch));
  }
  return results;
}

async function buildPptStageBundle(notebookId) {
  const base = await buildV2BaseBundle(notebookId);
  // D9.2（2026-05-18）：per-lesson 聚合模式
  //   旧 BUG：只读 1 份 PPT artifact，把单节 16 页当成整门 72 学时（建议 30-40 页）→ 误报"页数偏少"
  //   新逻辑：聚合所有 per-lesson PPT 的 pages 算总数
  const allPptArtifacts = await db.listArtifacts({ notebookId, stage: 'ppt' }) || [];
  const perLessonPpts = allPptArtifacts.filter((a) =>
    a.type === 'ppt_outline' && Number(a.metadata?.lessonNumber) > 0
  );

  let pptData;
  if (perLessonPpts.length > 0) {
    // ── per-lesson 聚合模式 ──
    const sortedPpts = perLessonPpts
      .slice()
      .sort((a, b) => (Number(a.metadata?.lessonNumber) || 0) - (Number(b.metadata?.lessonNumber) || 0));
    const aggregatedPages = [];
    const lessonList = [];   // 供前端"按节视图"选择器：[{lessonNumber, topic, pageCount}]
    for (const a of sortedPpts) {
      const ln = Number(a.metadata?.lessonNumber) || 0;
      const topic = a.metadata?.topic || a.metadata?.lessonTopic || '';
      const rawPages = Array.isArray(a.content?.pages) ? a.content.pages : (Array.isArray(a.content?.pptPages) ? a.content.pptPages : []);
      // 2026-06-10 修配图断链：必须先 normalize（补全 id/pageNumber，旧数据常为空），
      //   再按 节次+页号/pageId 回贴独立 ppt_page_image —— 否则拿 undefined 主键匹配不到任何图。
      const normalized = rawPages.map((p, i) => normalizePptPage(p, aggregatedPages.length + i));
      const pages = await attachPptPageImages(db, notebookId, normalized, ln);
      // 每页打节次标签（_lessonNumber），前端按节过滤"只看/只编这一节"
      pages.forEach((p) => aggregatedPages.push({ ...p, _lessonNumber: ln }));
      lessonList.push({ lessonNumber: ln, topic, pageCount: pages.length });
    }
    const totalLessonHours = sortedPpts.reduce(
      (s, a) => s + (Number(a.metadata?.theoryHours) || 0) + (Number(a.metadata?.practiceHours) || 0),
      0
    );
    const confirmedPpts = sortedPpts.filter((a) => a.confirmed === true);
    const confirmedHours = confirmedPpts.reduce(
      (s, a) => s + (Number(a.metadata?.theoryHours) || 0) + (Number(a.metadata?.practiceHours) || 0),
      0
    );
    pptData = {
      templateKey: String(sortedPpts[0]?.content?.templateKey || 'pro_minimalist'),
      pptOutline: '',
      pptPages: aggregatedPages,
      selectedPageId: aggregatedPages[0]?.id || '',
      artifacts: allPptArtifacts,
      perLessonMode: true,
      lessonList,   // 2026-06-10：按节视图选择器数据源
      perLessonStats: {
        totalLessons: sortedPpts.length,
        confirmedLessons: confirmedPpts.length,
        totalLessonHours,
        confirmedHours,
        totalPages: aggregatedPages.length,
        notebookTotalHours: Number(base.notebook?.totalHours) || 0,
      },
    };
  } else {
    // ── 老的 single-ppt 模式（向后兼容）──
    const outlineArtifact = await resolveArtifactByRefOrLatest(notebookId, 'pptOutlineId', 'ppt_outline', 'ppt');
    const outlineContent = asPlainObject(outlineArtifact?.content);
    const pptPages = Array.isArray(outlineContent.pptPages)
      ? await attachPptPageImages(
          db,
          notebookId,
          outlineContent.pptPages.map((item, index) => normalizePptPage(item, index)),
          0
        )
      : [];
    pptData = {
      templateKey: String(outlineContent.templateKey || 'pro_minimalist'),
      pptOutline: String(outlineContent.pptOutline || ''),
      pptPages,
      selectedPageId: String(outlineContent.selectedPageId || pptPages[0]?.id || ''),
      artifacts: allPptArtifacts,
      perLessonMode: false,
    };
  }
  // 2026-08-08 外部参考持久化回读：单份存于 workflowState（savePptStage 写入），
  //   重启/重载后随 bundle 回到前端——此前参考只活在渲染层内存，重启即清零。
  // 2026-09-29：默认版式模式按学校判定（shared/teaching-mode 单一判定；广纺织 gnfz，其它学校 reference），
  //   前端所有 `|| 'gnfz'` 兜底改读这里带回的 styleMode / styleModeDefault。
  const _tmPpt = require('../shared/teaching-mode');
  pptData.styleModeDefault = _tmPpt.defaultPptStyleMode(base.notebook || {});
  pptData.styleMode = pptData.styleModeDefault;
  try {
    const wf = await ensureWorkflowStateForNotebook(notebookId);
    pptData.externalReferences = Array.isArray(wf?.pptExternalReferences) ? wf.pptExternalReferences : [];
    // F61（2026-08-27 老师「其他学校板块为什么反黑回广纺织」）：styleMode 此前不在持久化
    //   白名单——保存/刷新即丢，前端默认值打回 gnfz。与 2026-08-08 参考清零同族事故。
    // 2026-09-29：老师显式选过优先，否则按判定（存量无 explicit 标记的 'gnfz' 视为默认写入）
    pptData.styleMode = _tmPpt.resolvePptStyleMode(wf, base.notebook || {});
    pptData.styleModeExplicit = wf?.pptStyleModeExplicit === true;
    if (wf?.pptImageStylePreset) pptData.imageStylePreset = String(wf.pptImageStylePreset);
  } catch (_) { pptData.externalReferences = []; }
  return {
    ...base,
    artifacts: pptData.artifacts,
    pptData
  };
}

function normalizeVideoStagePayload(payload = {}) {
  return {
    promptText: String(payload.promptText || ''),
    style: String(payload.style || '专业稳重'),
    engine: String(payload.engine || 'jimeng') === 'pexo' ? 'pexo' : 'jimeng'
  };
}

async function buildVideoStageBundle(notebookId) {
  const base = await buildV2BaseBundle(notebookId);
  const promptArtifact = await resolveArtifactByRefOrLatest(notebookId, 'videoPromptId', 'video_prompt', 'video');
  const promptContent = asPlainObject(promptArtifact?.content);
  const videoData = {
    promptText: String(promptContent.promptText || ''),
    style: String(promptContent.style || '专业稳重'),
    engine: String(promptContent.engine || 'jimeng'),
    artifacts: await db.listArtifacts({ notebookId, stage: 'video' })
  };
  return {
    ...base,
    artifacts: videoData.artifacts,
    videoData
  };
}

async function createCourseAiClient(payload = {}) {
  const config = await resolveProviderConfig({ payload, db });
  return createAiClientByConfig(config);
}

async function patchCourseProject(notebookId, patch = {}) {
  if (!Number.isFinite(Number(notebookId)) || Number(notebookId) <= 0) return null;
  const notebook = await db.getNotebookById(Number(notebookId));
  if (!notebook) return null;
  const current = notebook.courseProject && typeof notebook.courseProject === 'object'
    ? notebook.courseProject
    : {};
  const next = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  await db.updateNotebook(Number(notebookId), { courseProject: next });
  return next;
}

async function markCourseProjectDirty(notebookId, reason = '') {
  return await patchCourseProject(notebookId, {
    dirty: true,
    dirtyReason: reason || 'changed',
    dirtyAt: new Date().toISOString()
  });
}

const RESOURCE_EXT_TYPE = {
  '.md': 'text',
  '.txt': 'text',
  '.doc': 'doc',
  '.docx': 'doc',
  '.pdf': 'pdf',
  '.ppt': 'ppt',
  '.pptx': 'ppt',
  '.xls': 'sheet',
  '.xlsx': 'sheet',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image'
};

const IMAGE_MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp'
};

const inferResourceType = (filename) => {
  const ext = path.extname(filename || '').toLowerCase();
  return RESOURCE_EXT_TYPE[ext] || 'other';
};

const toPdfImageSrc = (srcRaw) => {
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
};

const markdownToHtml = (markdownText) => {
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
};

const withTimeout = (promise, ms, label) => {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};

const renderHtmlToPngBuffer = async (html, width = 1000, height = 1400) => {
  // Phase-9 C-2 修正（2026-05-09）：
  // 旧实现 capturePage() 不显式传 rect，Windows 上会被 BrowserWindow chrome 高度
  // (~38px) 和 DPI 缩放截断 → 即使 HTML 真实 scrollHeight=1790，PNG 也只输出 1069。
  // 修复策略：
  //   1. 等 fonts.ready + 1000ms（原 300ms 不够）
  //   2. 拿真实 contentSize 后**显式 setContentSize** 到内容尺寸
  //   3. capturePage(rect) 显式传 {x,y,width,height} 截全 content
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,                  // 关键：width/height 指内容区，不含 chrome
    backgroundColor: '#ffffff',
    webPreferences: { sandbox: false, offscreen: false }
  });

  try {
    await win.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(html)}`);
    const contentSize = await withTimeout(win.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const waitFonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
        waitFonts.then(() => {
          // 拉长等待至 1000ms，给图片/svg/外部资源充足渲染时间
          setTimeout(() => resolve({
            width: Math.ceil(document.documentElement.scrollWidth || document.body.scrollWidth || ${width}),
            height: Math.ceil(document.documentElement.scrollHeight || document.body.scrollHeight || ${height})
          }), 1000);
        });
      });
    `), 20000, 'Infocard content size evaluation');

    const realW = Math.max(width, Number(contentSize?.width) || width);
    const realH = Math.max(height, Number(contentSize?.height) || height);

    // 强制把 BrowserWindow 内容区设到真实尺寸（即使初始就够，也重设以触发 viewport reflow）
    win.setContentSize(realW, realH);
    await new Promise((resolve) => setTimeout(resolve, 500));

    // 显式 rect，避免 capturePage 默认截窗口可见区导致下半截丢失
    const image = await withTimeout(
      win.webContents.capturePage({ x: 0, y: 0, width: realW, height: realH }),
      30000,
      'Infocard capture'
    );
    console.log(`[renderHtmlToPngBuffer] requested=${width}x${height} content=${contentSize?.width}x${contentSize?.height} captured=${realW}x${realH}`);
    return image.toPNG();
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
};

const normalizeModuleInput = (moduleData) => {
  const payload = {
    moduleNumber: Number(moduleData?.moduleNumber) || 1,
    name: String(moduleData?.name || '').trim(),
    hours: Number(moduleData?.hours) || 0,
    description: String(moduleData?.description || '').trim(),
    knowledgePoints: Array.isArray(moduleData?.knowledgePoints)
      ? moduleData.knowledgePoints.map((item) => String(item || '').trim()).filter(Boolean)
      : [],
    teachingMethods: String(moduleData?.teachingMethods || '').trim(),
    isCore: Boolean(moduleData?.isCore)
  };
  if (!payload.name) {
    throw new Error('妯″潡鍚嶇О涓嶈兘涓虹┖');
  }
  if (payload.moduleNumber <= 0) {
    throw new Error('妯″潡搴忓彿蹇呴』澶т簬 0');
  }
  if (payload.hours < 0) {
    throw new Error('Module hours cannot be negative');
  }
  return payload;
};

const normalizeScheduleInput = (schedule) => {
  const list = Array.isArray(schedule) ? schedule : [];
  return list.map((item, index) => {
    const week = Number(item?.week) || index + 1;
    const topic = String(item?.topic || '').trim();
    const hours = Number(item?.hours) || 0;
    const methods = String(item?.methods || '').trim();
    const assignment = String(item?.assignment || '').trim();
    if (!topic) {
      throw new Error(`Schedule item ${index + 1} is missing topic`);
    }
    if (hours <= 0) {
      throw new Error(`绗?${index + 1} 鏉¤繘搴﹀鏃跺繀椤诲ぇ浜?0`);
    }
    return { week, topic, hours, methods, assignment };
  });
};
function createWindow() {
  // v4.5.1：隐藏原生英文菜单栏（File/Edit/View/Window/Help）——运营版改用 app 内中文「❓ 帮助」中心。
  //   仍保留 F12 / Ctrl+Shift+I 开发者工具、Ctrl+R 刷新（供老师自查控制台报错）。
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    title: `驭课 Agent v${app.getVersion()}`,   // 版本随 package.json（运营版 UI：开场屏 + 缰绳环 + 帮助中心）
    width: 1400,
    height: 900,
    minWidth: 1200,
    minHeight: 800,
    autoHideMenuBar: true,       // 双保险：即便有菜单也默认隐藏
    icon: path.join(__dirname, '../../resources/icons/icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../preload/index.js')
    }
  });
  const isDev = !app.isPackaged || process.env.NODE_ENV === 'development';
  if (isDev) {
    mainWindow.loadURL(DEV_SERVER_URL).catch(() => {
      const localRenderer = path.join(__dirname, '../../dist/renderer/index.html');
      mainWindow.loadFile(localRenderer).catch(() => {});
    });
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/renderer/index.html'));
  }

  // v4.5.1：菜单隐藏后，手动补回开发者工具 / 刷新快捷键（老师自查控制台报错用）。
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();
    if (key === 'f12' || (input.control && input.shift && key === 'i')) {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    } else if (input.control && key === 'r') {
      mainWindow.webContents.reload();
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}
// v4.5.1：只有持单实例锁的实例才初始化（建窗 / 建 db / 跑迁移）——
//   没抢到锁的第二个实例上面已 app.quit()，绝不能再跑 db 初始化，否则就是要防的并发写库。
if (gotSingleInstanceLock) app.whenReady().then(() => {
  // v4.3.3 Codex Round 10 P0 修复（2026-05-19）：
  //   migration 必须在 db 实例化之后跑（原先这里 db 是 undefined → 全部跳过）
  //   实际执行点已挪到 db = new DatabaseManager() 之后（见下文 line ~1384）
  protocol.handle('local-img', async (request) => {
    try {
      const urlObj = new URL(String(request.url || ''));
      let rawPath = '';

      if (/^[A-Za-z]$/.test(urlObj.hostname || '')) {
        // Format: local-img://c/Users/...  ->  C:/Users/...
        rawPath = `${urlObj.hostname.toUpperCase()}:${decodeURIComponent(urlObj.pathname || '')}`;
      } else {
        rawPath = decodeURIComponent(
          String(request.url || '').replace(/^local-img:\/\/\/?/i, '')
        );
      }

      if (/^[A-Za-z]\//.test(rawPath)) {
        // Fallback for c/Users/... (missing colon)
        rawPath = `${rawPath.slice(0, 1).toUpperCase()}:${rawPath.slice(1)}`;
      }
      if (/^\/[A-Za-z]:\//.test(rawPath)) rawPath = rawPath.slice(1);

      const filePath = rawPath.replace(/\//g, path.sep);
      if (!filePath || !fs.existsSync(filePath)) {
        return new Response('Not Found', { status: 404 });
      }
      return net.fetch(pathToFileURL(filePath).toString());
    } catch (error) {
      return new Response(String(error?.message || 'Bad Request'), { status: 400 });
    }
  });
  db = new DatabaseManager();
  try { require('./services/textbook-retrieval.service').configure({ getDb: () => db }); } catch (e) { console.warn('[textbook-retrieval] configure 失败：' + e.message); }   // 2026-09-08 向量检索要用账本

  // v4.3.3 Codex Round 10 P0：migration 必须在 db 实例化后跑（曾经写在前面 → "db 不可用" 全跳过）
  try {
    const { runMigrations } = require('./migrations/runner');
    const migrationDir = path.join(__dirname, 'migrations');
    const result = runMigrations(db, { migrationDir, log: console });
    console.log('[migrations] runner result:', JSON.stringify({
      success: result.success, total: result.total,
      executed: result.executed, skipped: result.skipped, failed: result.failed,
    }));
  } catch (e) {
    console.error('[migrations] runner 加载失败（不阻塞 app）:', e.message);
  }

  backendEventBus = createBackendEventBus({ db });
  artifactTracker = createArtifactTracker({
    db,
    emitEvent: emitBackendEvent
  });
  exportRuntime = createExportRuntime({
    emitEvent: emitBackendEvent
  });
  promptTemplateService = new PromptTemplateService(db);
  imageVersionService = new ImageVersionService(db);
  promptAdvisorService = new PromptAdvisorService();
  imageGeneratorService = new ImageGeneratorService(db, app);
  infographicCardService = new InfographicCardService(db, app);
  videoGeneratorService = new VideoGeneratorService(db, app);
  v2Runtime = createV2Runtime({
    db,
    imageGeneratorService,
    imageVersionService,
    helpers: {
      ensureDb,
      ensureNotebookWorkspaceState,
      normalizeFrameworkContent,
      validateFrameworkContent,
      normalizeModuleInput,
      normalizeScheduleInput,
      patchCourseProject,
      syncFrameworkArtifacts,
      buildFrameworkStageBundle,
      buildLectureStageBundle,
      buildPptStageBundle,
      buildVideoStageBundle,
      normalizeLectureStagePayload,
      upsertStageArtifact,
      normalizePptStagePayload,
      upsertPptPageImageArtifacts,
      resolveArtifactByRefOrLatest,
      normalizePptPage,
      findPptPageImageArtifact,
      applyConfirmedModuleImagesToFramework,
      normalizeUnlockedStages,
      ensureWorkflowStateForNotebook,
      normalizeVideoStagePayload,
      syncWorkflowStageAvailability,
      emitBackendEvent,
      createTrackedArtifact,
      updateTrackedArtifact
    },
    constants: {
      PPT_TEMPLATE_PRESETS,
      PPT_FIXED_IMAGE_MODEL,
      ensurePptImagePromptForPage,
      buildPptLockedPrompt,
      getPptPageTaskId
    }
  });
  logInfo('Database initialized');
  logInfo('Electron main process started');
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
// ─── IPC Handler 注册（Phase-5A 逐步迁移）────────────────────────────────────
// getDeps：惰性求值，在 handler 调用时读取（此时 app.whenReady 已初始化 db）
const getDeps = () => ({
  db,
  normalizePptStagePayload,   // 2026-09-08 v2:savePptReferences 与 savePptStage 共用同一套参考清洗
  ensureNotebookWorkspaceState,
  ensureNotebookWorkspaceDirs,
  ensureWorkflowStateForNotebook,
  normalizeUnlockedStages,
  syncWorkflowStageAvailability,
  emitBackendEvent,
  createTrackedArtifact,
  updateTrackedArtifact,
  resolveArtifactByRefOrLatest,
  normalizeModuleInput,
  patchCourseProject,
  v2Runtime,
  backendEventBus,
  // export group
  exportRuntime,
  buildFrameworkPublicationBundle,
  buildLecturePublicationBundle,
  buildPptPublicationBundle,
  mainWindow,
  // resource group
  markCourseProjectDirty,
  // media group
  infographicCardService,
  imageVersionService,
  imageGeneratorService,
  videoGeneratorService,
  // P1.1f（2026-05-17）：renderHtmlToPngBuffer / inferInfocardStyle 原为 agent.handlers 注入，agent 已下线，保留依赖供 stage infographic 用
  renderHtmlToPngBuffer,
  inferInfocardStyle,
  // prompt group
  promptTemplateService,
  promptAdvisorService
});
const { registerAll } = require('./ipc/_registry');
registerAll(ipcMain, getDeps);
// ─────────────────────────────────────────────────────────────────────────────
// ai:generateFramework → 已迁移至 src/main/ipc/framework.handlers.js

// course:generateOutlines / generateScenes → 已迁移至 src/main/ipc/course.handlers.js

// course:runPipeline / rebuildSingleFlow → 已迁移至 src/main/ipc/course.handlers.js

// script:generateABC / generateFormal / quality:auditStyle
// → 已迁移至 src/main/ipc/lecture.handlers.js

// course:saveDiscussionDraft / saveProjectPatch → 已迁移至 src/main/ipc/course.handlers.js

// framework:list / getCurrent / create / update / setCurrent
// → 已迁移至 src/main/ipc/framework.handlers.js

// schedule:get/save → 已迁移至 src/main/ipc/system.handlers.js
// settings:saveApiKey/getApiKey → 已迁移至 src/main/ipc/system.handlers.js
// util:openExternalUrl / workspace:getNotebookRoot / openNotebookRoot → src/main/ipc/system.handlers.js
// prompt:* / infocard:* → 已迁移至 src/main/ipc/prompt.handlers.js

// v2:generateFrameworkInfographic / images:* / videos:generateT2V → 已迁移至 src/main/ipc/media.handlers.js
