/**
 * preload/index.js — IPC API 暴露（v4.3.0 瘦身版）
 *
 * P1.1 大清理（2026-05-17）：
 *   - 删除 A/B/C 三稿生成体系（lessonGenerateABC / generateLectureABC / generateFormalLecture / auditLectureStyle）
 *   - 删除 Agent 自动模式（agentRun / agentGetStatus / agentGetPauseState / agentResume / agentClearPauseState）
 *   - 删除 v3 framework legacy（generateFramework / framework:* / listFrameworks / createFramework / updateFramework / setCurrentFramework / syncStructureImagesToFramework / exportMergedFramework）
 *   - 删除 v2 framework stage（getFrameworkStageDataV2 / saveFrameworkStageV2 / confirmFrameworkStageV2 / confirmFrameworkInfographicV2 / generateFrameworkInfographicV2）
 *   - 删除质量审计旧 IPC（auditNotebookQuality）
 *   - 删除 discussion / project patch 等已废 IPC
 *
 * v4.3.0 工作流：① schedule → ② design → ③ ppt → ④ lecture（1稿+改+正式稿）→ ⑤ quiz+homework → ⑥ video（提示词+seedance）→ ⑦ report
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // ═══ 基础：Notebook + Settings + Resources + Workflow ═══
  createNotebook: (data) => ipcRenderer.invoke('notebook:create', data),
  getAllNotebooks: () => ipcRenderer.invoke('notebook:getAll'),
  getNotebookById: (id) => ipcRenderer.invoke('notebook:getById', id),
  deleteNotebook: (id) => ipcRenderer.invoke('notebook:delete', id),
  updateNotebook: (id, data) => ipcRenderer.invoke('notebook:update', { id, data }),
  generateNotebookResearch: (payload) => ipcRenderer.invoke('notebook:generateResearch', payload),

  saveApiKey: (provider, apiKey) => ipcRenderer.invoke('settings:saveApiKey', { provider, apiKey }),
  getMomaPolicy: (args) => ipcRenderer.invoke('settings:momaPolicy', args),
  getArkProfile: () => ipcRenderer.invoke('settings:arkProfile'),
  applyArkProfile: (args) => ipcRenderer.invoke('settings:applyArkProfile', args),
  verifyModelConnection: (args) => ipcRenderer.invoke('system:verifyModelConnection', args),
  applyMomaPolicy: (args) => ipcRenderer.invoke('settings:applyMomaPolicy', args),
  getMomaUsage: (args) => ipcRenderer.invoke('settings:momaUsage', args),
  getApiKey: (provider) => ipcRenderer.invoke('settings:getApiKey', provider),
  // v4.3.3 功能5+：声音复刻合成（周老师真声朗读选段）
  synthesizeLectureVoiceV2: (payload) => ipcRenderer.invoke('v2:synthesizeLectureVoice', payload),

  listResources: (filters) => ipcRenderer.invoke('resource:list', filters),
  importResources: (payload) => ipcRenderer.invoke('resource:import', payload),
  reindexResources: () => ipcRenderer.invoke('resource:reindexLibrary'),
  openResource: (storagePath) => ipcRenderer.invoke('resource:open', storagePath),
  openExternalUrl: (url) => ipcRenderer.invoke('util:openExternalUrl', url),
  getNotebookWorkspaceRoot: (notebookId) => ipcRenderer.invoke('workspace:getNotebookRoot', notebookId),
  openNotebookWorkspaceRoot: (notebookId) => ipcRenderer.invoke('workspace:openNotebookRoot', notebookId),
  deleteResource: (resourceId) => ipcRenderer.invoke('resource:delete', resourceId),

  getWorkflowState: (notebookId) => ipcRenderer.invoke('workflow:getState', notebookId),
  setWorkflowStage: (payload) => ipcRenderer.invoke('workflow:setStage', payload),
  listArtifacts: (filters) => ipcRenderer.invoke('artifact:list', filters),
  listBackendEvents: (filters) => ipcRenderer.invoke('backend:listEvents', filters),

  // ═══ Module（旧版，可能 P3 时随 framework 一起清） ═══
  listModules: (notebookId) => ipcRenderer.invoke('module:list', notebookId),
  createModule: (payload) => ipcRenderer.invoke('module:create', payload),
  updateModule: (payload) => ipcRenderer.invoke('module:update', payload),
  updateModuleContent: (payload) => ipcRenderer.invoke('module:updateContent', payload),
  deleteModule: (payload) => ipcRenderer.invoke('module:delete', payload),
  replaceModules: (payload) => ipcRenderer.invoke('module:replace', payload),
  setModuleStructureImage: (payload) => ipcRenderer.invoke('module:setStructureImage', payload),

  // ═══ 通用导出 ═══
  exportNotebookWord: (notebookId) => ipcRenderer.invoke('word:exportNotebook', notebookId),
  exportDiscussionWord: (payload) => ipcRenderer.invoke('word:exportDiscussion', payload),
  exportLectureWord: (payload) => ipcRenderer.invoke('word:exportLecture', payload),
  exportQuiz: (payload) => ipcRenderer.invoke('quiz:export', payload),
  exportInteractiveHtml: (payload) => ipcRenderer.invoke('interactive:exportHtml', payload),
  exportPblPack: (payload) => ipcRenderer.invoke('pbl:exportPack', payload),

  // ═══ Prompt template / Infocard ═══
  getPromptTemplate: (payload) => ipcRenderer.invoke('prompt:getTemplate', payload),
  savePromptTemplate: (payload) => ipcRenderer.invoke('prompt:saveTemplate', payload),
  renderPromptTemplate: (payload) => ipcRenderer.invoke('prompt:render', payload),
  getPromptAdvice: (payload) => ipcRenderer.invoke('prompt:getAdvice', payload),
  applyPromptAdvice: (payload) => ipcRenderer.invoke('prompt:applyAdvice', payload),
  getInfocardTemplate: () => ipcRenderer.invoke('infocard:getTemplate'),
  saveInfocardTemplate: (payload) => ipcRenderer.invoke('infocard:saveTemplate', payload),
  generateInfocard: (payload) => ipcRenderer.invoke('infocard:generate', payload),

  // ═══ Image / Video 共用工具 ═══
  generateStructuredImage: (payload) => ipcRenderer.invoke('images:generateStructured', payload),
  generateGenericImage: (payload) => ipcRenderer.invoke('images:generateGeneric', payload),
  saveRefImage: (payload) => ipcRenderer.invoke('images:saveRefImage', payload),
  savePptReferencesV2: (payload) => ipcRenderer.invoke('v2:savePptReferences', payload),   // 2026-09-08 参考清单单独落库
  pptReferenceGateV2: (payload) => ipcRenderer.invoke('v2:pptReferenceGate', payload),   // 2026-09-29 课件参考闸门结论（只读，与服务器生成入口同一规则）
  buildMaterialIndexV2: (payload) => ipcRenderer.invoke('v2:buildMaterialIndex', payload),   // 2026-09-08 素材段落向量索引（Worker 单）
  setSourceModeV2: (payload) => ipcRenderer.invoke('v2:setSourceMode', payload),   // 2026-09-08 来源契约三档（课程级）
  saveVisualWorldV2: (payload) => ipcRenderer.invoke('v2:saveVisualWorld', payload),   // 2026-09-08 本课视觉世界（配图取材锚点库）
  archivePptLessonsV2: (payload) => ipcRenderer.invoke('v2:archivePptLessons', payload),   // 2026-09-09 配图后按节重新归档课件成品
  buildVisualWorldV2: (payload) => ipcRenderer.invoke('v2:buildVisualWorld', payload),
  // 2026-09-08 按节批量一节一张单：生成 + 落库 + 确认在服务器端，刷新 / 关页不丢
  pptLessonBatchStepV2: (payload) => ipcRenderer.invoke('v2:pptLessonBatchStep', payload),
  lectureLessonBatchStepV2: (payload) => ipcRenderer.invoke('v2:lectureLessonBatchStep', payload),
  quizLessonBatchStepV2: (payload) => ipcRenderer.invoke('v2:quizLessonBatchStep', payload),
  homeworkLessonBatchStepV2: (payload) => ipcRenderer.invoke('v2:homeworkLessonBatchStep', payload),   // 2026-08-10 图生图：参考图落盘
  listImageVersions: (taskId) => ipcRenderer.invoke('images:listVersions', taskId),
  regenerateImageVersion: (payload) => ipcRenderer.invoke('images:regenerate', payload),
  rollbackImageVersion: (payload) => ipcRenderer.invoke('images:rollbackVersion', payload),
  generateVideoT2V: (payload) => ipcRenderer.invoke('videos:generateT2V', payload),

  // ═══ ① 教学进度表 ═══
  // ── 2026-08-05 工作目录 + 批量导出 ─────────────────────────────────
  getWorkspaceRootV2:  () => ipcRenderer.invoke('v2:getWorkspaceRoot'),
  setWorkspaceRootV2:  (payload) => ipcRenderer.invoke('v2:setWorkspaceRoot', payload),
  pickWorkspaceRootV2: () => ipcRenderer.invoke('v2:pickWorkspaceRoot'),
  openCourseFolderV2:  (payload) => ipcRenderer.invoke('v2:openCourseFolder', payload),
  batchExportStageV2:  (payload) => ipcRenderer.invoke('v2:batchExportStage', payload),
  // ── 2026-08-08 课程库"档案柜"（画布式备课空间右栏，方案A）──────────────
  listCourseLibraryV2:     (payload) => ipcRenderer.invoke('v2:listCourseLibrary', payload),
  courseStageStatsV2:      (payload) => ipcRenderer.invoke('v2:courseStageStats', payload),   // F38 各环节耗时+tokens
  pptStoryboardPromptsV2:  (payload) => ipcRenderer.invoke('v2:pptStoryboardPrompts', payload),   // F59 存量课件仅重排意象
  pptPageImageStatusV2:    (payload) => ipcRenderer.invoke('v2:pptPageImageStatus', payload),     // F62a 生图落库核对（超时误报回收）
  openLibraryFileV2:       (payload) => ipcRenderer.invoke('v2:openLibraryFile', payload),
  revealLibraryFileV2:     (payload) => ipcRenderer.invoke('v2:revealLibraryFile', payload),
  deleteLibraryFileV2:     (payload) => ipcRenderer.invoke('v2:deleteLibraryFile', payload),
  rearchiveArtifactV2:     (payload) => ipcRenderer.invoke('v2:rearchiveArtifact', payload),
  readLibraryFileBase64V2: (payload) => ipcRenderer.invoke('v2:readLibraryFileBase64', payload),
  readEpubContent: (payload) => ipcRenderer.invoke('system:readEpubContent', payload),

  // ── 2026-08-05 批量复核 + 否决台账 ──────────────────────────────────
  reviewStageBatchV2: (payload) => ipcRenderer.invoke('v2:reviewStageBatch', payload),
  revisionReadV2: (payload) => ipcRenderer.invoke('v2:revisionRead', payload),
  stageUnitReadV2: (payload) => ipcRenderer.invoke('v2:stageUnitRead', payload),
  stageUnitReviewV2: (payload) => ipcRenderer.invoke('v2:stageUnitReview', payload),
  stageUnitSaveV2: (payload) => ipcRenderer.invoke('v2:stageUnitSave', payload),
  stageUnitConfirmV2: (payload) => ipcRenderer.invoke('v2:stageUnitConfirm', payload),
  revisionSuggestV2: (payload) => ipcRenderer.invoke('v2:revisionSuggest', payload),
  revisionApplyV2: (payload) => ipcRenderer.invoke('v2:revisionApply', payload),
  confirmStageBatchV2: (payload) => ipcRenderer.invoke('v2:confirmStageBatch', payload),
  // ── 2026-08-10 Sprint C2：失效事件订阅（主进程每次重要变更都会广播）──────
  onInvalidate: (cb) => {
    const handler = (_e, payload) => { try { cb(payload); } catch (_) { /* ignore */ } };
    ipcRenderer.on('v2:invalidate', handler);
    return () => ipcRenderer.removeListener('v2:invalidate', handler);
  },
  // 批 4（2026-09-07）：任务台的单状态变化（Web 版由 SSE job:update 推来；桌面版无此事件）
  onJobUpdate: (cb) => {
    const handler = (_e, payload) => { try { cb(payload); } catch (_) { /* ignore */ } };
    ipcRenderer.on('job:update', handler);
    return () => ipcRenderer.removeListener('job:update', handler);
  },
  extractWebTextV2: (payload) => ipcRenderer.invoke('v2:extractWebText', payload),
  rejectArtifactV2:   (payload) => ipcRenderer.invoke('v2:rejectArtifact', payload),
  // 2026-08-21「AI先修老师批」
  lectureAutoFixV2:      (payload) => ipcRenderer.invoke('v2:lectureAutoFix', payload),
  quizAutoFixV2:         (payload) => ipcRenderer.invoke('v2:quizAutoFix', payload),
  homeworkAutoFixV2:     (payload) => ipcRenderer.invoke('v2:homeworkAutoFix', payload),
  reviewIgnoreFindingV2: (payload) => ipcRenderer.invoke('v2:reviewIgnoreFinding', payload),
  getRejectLedgerV2:  () => ipcRenderer.invoke('v2:getRejectLedger'),

  // ── Phase-10 · ⓪ 课程资料（第 0 阶段）────────────────────────────────
  saveCourseMaterialsV2:  (payload) => ipcRenderer.invoke('v2:saveCourseMaterials', payload),
  draftMaterialClassificationV2: (payload) => ipcRenderer.invoke('v2:draftMaterialClassification', payload),
  draftMaterialUnderstandingV2: (payload) => ipcRenderer.invoke('v2:draftMaterialUnderstanding', payload),
  planMaterialImprovementV2: (payload) => ipcRenderer.invoke('v2:planMaterialImprovement', payload),
  runMaterialImprovementLessonV2: (payload) => ipcRenderer.invoke('v2:runMaterialImprovementLesson', payload),
  getMaterialImprovementV2: (payload) => ipcRenderer.invoke('v2:getMaterialImprovement', payload),
  adoptMaterialImprovementV2: (payload) => ipcRenderer.invoke('v2:adoptMaterialImprovement', payload),
  normalizeWebMaterialV2: (payload) => ipcRenderer.invoke('v2:normalizeWebMaterial', payload),
  getNormalizedWebMaterialV2: (payload) => ipcRenderer.invoke('v2:getNormalizedWebMaterial', payload),
  adoptNormalizedWebMaterialV2: (payload) => ipcRenderer.invoke('v2:adoptNormalizedWebMaterial', payload),
  getMaterialIntakeAuditV2: (payload) => ipcRenderer.invoke('v2:getMaterialIntakeAudit', payload),
  understandTeacherRequestV2: (payload) => ipcRenderer.invoke('v2:understandTeacherRequest', payload),
  getTeacherConversationV2: (payload) => ipcRenderer.invoke('v2:getTeacherConversation', payload),
  getPreparationSourcesV2: (payload) => ipcRenderer.invoke('v2:getPreparationSources', payload),
  startPreparationSourcesV2: (payload) => ipcRenderer.invoke('v2:startPreparationSources', payload),
  retryPreparationSourceV2: (payload) => ipcRenderer.invoke('v2:retryPreparationSource', payload),
  sendTeacherConversationV2: (payload) => ipcRenderer.invoke('v2:sendTeacherConversation', payload),
  confirmTeacherConversationV2: (payload) => ipcRenderer.invoke('v2:confirmTeacherConversation', payload),
  setMaterialIntakeGoalV2: (payload) => ipcRenderer.invoke('v2:setMaterialIntakeGoal', payload),
  recordMaterialIntakeFailuresV2: (payload) => ipcRenderer.invoke('v2:recordMaterialIntakeFailures', payload),
  runMaterialIntakeAuditV2: (payload) => ipcRenderer.invoke('v2:runMaterialIntakeAudit', payload),
  decideMaterialIntakeAuditV2: (payload) => ipcRenderer.invoke('v2:decideMaterialIntakeAudit', payload),
  getMaterialVisualV2: (payload) => ipcRenderer.invoke('v2:getMaterialVisual', payload),
  adoptMaterialUnderstandingV2: (payload) => ipcRenderer.invoke('v2:adoptMaterialUnderstanding', payload),
  // 2026-08-07 学校预设：建课时选一次，带出全套单位换算规则
  listSchoolPresetsV2:   () => ipcRenderer.invoke('v2:listSchoolPresets'),
  saveSchoolPresetV2:    (payload) => ipcRenderer.invoke('v2:saveSchoolPreset', payload),
  deleteSchoolPresetV2:  (payload) => ipcRenderer.invoke('v2:deleteSchoolPreset', payload),
  applySchoolPresetV2:   (payload) => ipcRenderer.invoke('v2:applySchoolPreset', payload),
  // 2026-08-07 教师备课空间：素材库体检（哪个阶段会缺料）
  auditMaterialLibraryV2: (payload) => ipcRenderer.invoke('v2:auditMaterialLibrary', payload),
  // 2026-08-07 课程骨架：确定性提取 + 反向生成确认图 + 老师确认落库
  buildCourseSkeletonV2:   (payload) => ipcRenderer.invoke('v2:buildCourseSkeleton', payload),
  confirmCourseSkeletonV2: (payload) => ipcRenderer.invoke('v2:confirmCourseSkeleton', payload),
  // 2026-08-07 实施数据（报告"教学效果"唯一合法来源，老师手填）
  saveImplementationDataV2: (payload) => ipcRenderer.invoke('v2:saveImplementationData', payload),
  reportChatPatchV2:        (payload) => ipcRenderer.invoke('v2:reportChatPatch', payload),   // 2026-08-21 报告2.0 AI讨论精修
  // 2026-08-21 本体 v2 一期：知识层（素材标注 / 术语表 / 课程级事实）
  knowledgeAnnotateV2:      (payload) => ipcRenderer.invoke('v2:knowledgeAnnotate', payload),
  knowledgeGetV2:           (notebookId) => ipcRenderer.invoke('v2:knowledgeGet', notebookId),
  glossarySaveV2:           (payload) => ipcRenderer.invoke('v2:glossarySave', payload),
  courseFactsDraftV2:       (payload) => ipcRenderer.invoke('v2:courseFactsDraft', payload),
  courseFactsSaveV2:        (payload) => ipcRenderer.invoke('v2:courseFactsSave', payload),
  knowledgeGraphBuildV2:    (payload) => ipcRenderer.invoke('v2:knowledgeGraphBuild', payload),   // 二期：知识图谱提议
  knowledgeGraphSaveV2:     (payload) => ipcRenderer.invoke('v2:knowledgeGraphSave', payload),
  knowledgeCoverageV2:      (payload) => ipcRenderer.invoke('v2:knowledgeCoverage', payload),
  pptCoverageFixV2:         (payload) => ipcRenderer.invoke('v2:pptCoverageFix', payload),
  reportPreviewHtmlV2:      (payload) => ipcRenderer.invoke('v2:reportPreviewHtml', payload),   // 2026-08-22 报告版式预览·就地编辑   // 2026-08-22 课件知识点补漏（INV9 修复端）
  reportAttachEvidenceV2:   (payload) => ipcRenderer.invoke('v2:reportAttachEvidence', payload),   // 2026-08-21 实证附件（截图/文本）
  reportRemoveEvidenceV2:   (payload) => ipcRenderer.invoke('v2:reportRemoveEvidence', payload),
  // 2026-08-06 方案 A：教材支撑度审计 → 缺口检索建议 → 老师确认后入库
  auditTextbookCoverageV2: (payload) => ipcRenderer.invoke('v2:auditTextbookCoverage', payload),
  openSearchForGapV2:      (payload) => ipcRenderer.invoke('v2:openSearchForGap', payload),
  searchGapCandidatesV2:   (payload) => ipcRenderer.invoke('v2:searchGapCandidates', payload),
  adoptWebMaterialV2:      (payload) => ipcRenderer.invoke('v2:adoptWebMaterial', payload),
  extractCourseContextV2: (payload) => ipcRenderer.invoke('v2:extractCourseContext', payload),
  // 2026-08-06：建课前预读文件回填表单（不落库，只返回可填字段）
  previewCourseInfoV2: (payload) => ipcRenderer.invoke('v2:previewCourseInfoFromFiles', payload),
  saveCourseContextV2:    (payload) => ipcRenderer.invoke('v2:saveCourseContext', payload),
  confirmCourseContextV2: (payload) => ipcRenderer.invoke('v2:confirmCourseContext', payload),
  getCourseContextV2:     (payload) => ipcRenderer.invoke('v2:getCourseContext', payload),

  generateScheduleV2: (payload) => ipcRenderer.invoke('v2:generateSchedule', payload),
  saveScheduleV2: (payload) => ipcRenderer.invoke('v2:saveSchedule', payload),
  validateScheduleJsonV2: (payload) => ipcRenderer.invoke('v2:validateScheduleJson', payload),
  confirmScheduleV2: (payload) => ipcRenderer.invoke('v2:confirmSchedule', payload),
  // 2026-08-06 硬门槛：按老师原始素材重排课次标题/篇名（确定性，不调 AI）
  repairScheduleAnchoringV2: (payload) => ipcRenderer.invoke('v2:repairScheduleAnchoring', payload),
  getScheduleDataV2: (notebookId) => ipcRenderer.invoke('v2:getScheduleData', notebookId),
  // 2026-08-07 产出清单：点批量前先算清楚会产出什么（数量以老师结构表为准）
  buildDeliverableManifestV2: (payload) => ipcRenderer.invoke('v2:buildDeliverableManifest', payload),
  exportScheduleWordV2: (payload) => ipcRenderer.invoke('v2:exportScheduleWord', payload),

  // ═══ 外部参考素材 AI 解读（人在环确认，2026-06）═══
  analyzeReferenceV2: (payload) => ipcRenderer.invoke('v2:analyzeReference', payload),

  // ═══ ② 教学设计（按节）═══
  generateDesignV2: (payload) => ipcRenderer.invoke('v2:generateDesign', payload),
  // 2026-06-07：导入老师已有教学设计（docx/粘贴正文 → 忠实结构化，不生成）
  importDesignV2: (payload) => ipcRenderer.invoke('v2:importDesign', payload),
  saveDesignV2: (payload) => ipcRenderer.invoke('v2:saveDesign', payload),
  confirmDesignV2: (payload) => ipcRenderer.invoke('v2:confirmDesign', payload),
  getDesignDataV2: (notebookIdOrPayload) => ipcRenderer.invoke('v2:getDesignData', notebookIdOrPayload),
  listDesignLessonsV2: (notebookId) => ipcRenderer.invoke('v2:listDesignLessons', notebookId),
  exportDesignWordV2: (payload) => ipcRenderer.invoke('v2:exportDesignWord', payload),
  deleteDesignLessonV2: (payload) => ipcRenderer.invoke('v2:deleteDesignLesson', payload),
  listDeletedDesignLessonsV2: (notebookId) => ipcRenderer.invoke('v2:listDeletedDesignLessons', notebookId),
  restoreDesignLessonV2: (payload) => ipcRenderer.invoke('v2:restoreDesignLesson', payload),
  // 设计阶段信息图（AI 自决 layout，不再走 6 种固定模板）
  generateStageInfographicV2: (payload) => ipcRenderer.invoke('v2:generateStageInfographic', payload),
  confirmStageInfographicV2: (payload) => ipcRenderer.invoke('v2:confirmStageInfographic', payload),
  generateDiagramV2: (payload) => ipcRenderer.invoke('v2:generateDiagram', payload),
  getInfographicOptionsV2: (payload) => ipcRenderer.invoke('v2:getInfographicOptions', payload || {}),

  // ═══ ③ PPT 课件 ═══
  pendingPptPageReviews: (payload) => ipcRenderer.invoke('v2:pendingPptPageReviews', payload),
  getPptStageDataV2: (notebookId) => ipcRenderer.invoke('v2:getPptStageData', notebookId),
  savePptStageV2: (payload) => ipcRenderer.invoke('v2:savePptStage', payload),
  confirmPptStageV2: (payload) => ipcRenderer.invoke('v2:confirmPptStage', payload),
  generatePptPlanV2: (payload) => ipcRenderer.invoke('v2:generatePptPlan', payload),
  slideGifSources: (payload) => ipcRenderer.invoke('v2:slideGifSources', payload),
  generateSlideGif: (payload) => ipcRenderer.invoke('v2:generateSlideGif', payload),
  applySlideGif: (payload) => ipcRenderer.invoke('v2:applySlideGif', payload),
  slideGifStatus: (payload) => ipcRenderer.invoke('v2:slideGifStatus', payload),
  cancelSlideGif: (payload) => ipcRenderer.invoke('v2:cancelSlideGif', payload),
  lecturePrepareV2: (payload) => ipcRenderer.invoke('v2:lecturePrepare', payload),
  lectureAddSourceV2: (payload) => ipcRenderer.invoke('v2:lectureAddSource', payload),
  cancelGenerationV2: () => ipcRenderer.invoke('v2:cancelGeneration'),   // 秒停：砍掉在飞生成
  // 簇P0-3（Codex 第2轮）：批量按节质量评估（占位/泛化/无锚点 → 标记需重试）
  assessPptPagesQualityV2: (payload) => ipcRenderer.invoke('v2:assessPptPagesQuality', payload),
  // v4.3.0 D1+D2（2026-05-18）：PPT 视觉 token AI 推荐
  suggestPptDesignTokensV2: (payload) => ipcRenderer.invoke('v2:suggestPptDesignTokens', payload),
  generatePptPageCandidatesV2: (payload) => ipcRenderer.invoke('v2:generatePptPageCandidates', payload),
  regeneratePptPageV2: (payload) => ipcRenderer.invoke('v2:regeneratePptPage', payload),
  saveCompositeSlideV2: (payload) => ipcRenderer.invoke('v2:saveCompositeSlide', payload),
  exportCoursePpt: (payload) => ipcRenderer.invoke('ppt:exportCourse', payload),
  onPptProgress: (callback) => {
    const wrapped = (_event, data) => callback(data);
    ipcRenderer.on('v2:pptProgress', wrapped);
    return () => ipcRenderer.removeListener('v2:pptProgress', wrapped);
  },
  listConfirmedDesignsV2: (notebookId) => ipcRenderer.invoke('v2:listConfirmedDesigns', notebookId),

  // ═══ ④ 讲稿（新流程：1 稿 + 老师改 + 正式稿）═══
  // P1.1（2026-05-17）：lessonGenerateDraft 替代废弃的 lessonGenerateABC
  lessonGenerateDraftV2: (payload) => ipcRenderer.invoke('v2:lessonGenerateDraft', payload),
  lessonGenerateFormalV2: (payload) => ipcRenderer.invoke('v2:lessonGenerateFormal', payload),
  // v4.3.0 D6.5（2026-05-18）：辅助对话 patch 讲稿
  lessonChatPatchV2: (payload) => ipcRenderer.invoke('v2:lessonChatPatch', payload),
  // v4.3.0 D7（2026-05-18）：lecture 阶段启动数据（PPT 列表 + 默认 lessonMeta 预填）
  getLectureBootstrapV2: (payload) => ipcRenderer.invoke('v2:getLectureBootstrap', payload),
  // v4.3.0 D9.3（2026-05-18）：手动强制解锁下游 stage（绕过质量门槛）
  forceUnlockNextStageV2: (payload) => ipcRenderer.invoke('v2:forceUnlockNextStage', payload),

  // ═══ ⑤ 在线测验（v4.3.3 新增） ═══
  quizConversationV2: (payload) => ipcRenderer.invoke('v2:quizConversation', payload),
  quizGenerateV2: (payload) => ipcRenderer.invoke('v2:quizGenerate', payload),
  quizSaveV2: (payload) => ipcRenderer.invoke('v2:quizSave', payload),
  quizConfirmV2: (payload) => ipcRenderer.invoke('v2:quizConfirm', payload),
  quizListV2: (notebookId) => ipcRenderer.invoke('v2:quizList', notebookId),
  quizGetV2: (payload) => ipcRenderer.invoke('v2:quizGet', payload),
  // v4.3.3 老师反馈（2026-05-31）：导出课堂互动 HTML（讲台展示 + 学生自测）
  quizExportClassroomHtmlV2: (payload) => ipcRenderer.invoke('v2:quizExportClassroomHtml', payload),

  // ═══ ⑥ 课后作业（v4.3.3 新增） ═══
  homeworkGenerateV2: (payload) => ipcRenderer.invoke('v2:homeworkGenerate', payload),
  homeworkSaveV2: (payload) => ipcRenderer.invoke('v2:homeworkSave', payload),
  homeworkConfirmV2: (payload) => ipcRenderer.invoke('v2:homeworkConfirm', payload),
  homeworkListV2: (notebookId) => ipcRenderer.invoke('v2:homeworkList', notebookId),
  homeworkConversationV2: (payload) => ipcRenderer.invoke('v2:homeworkConversation', payload),
  homeworkGetV2: (payload) => ipcRenderer.invoke('v2:homeworkGet', payload),
  // v4.3.3 老师反馈（2026-05-31）：导出作业 Word（version: student 学生版 / teacher 教师版）
  homeworkExportWordV2: (payload) => ipcRenderer.invoke('v2:homeworkExportWord', payload),
  lessonListV2: (notebookId) => ipcRenderer.invoke('v2:lessonList', notebookId),
  lessonGetV2: (payload) => ipcRenderer.invoke('v2:lessonGet', payload),
  lessonSaveV2: (payload) => ipcRenderer.invoke('v2:lessonSave', payload),
  lessonConfirmV2: (payload) => ipcRenderer.invoke('v2:lessonConfirm', payload),
  lessonRepairMetaFromTitleV2: (payload) => ipcRenderer.invoke('v2:lessonRepairMetaFromTitle', payload),
  lessonExportWordV2: (payload) => ipcRenderer.invoke('v2:lessonExportWord', payload),
  // 老师反馈（2026-05-31 二轮）：删除一节讲稿（软删除）
  lessonDeleteV2: (payload) => ipcRenderer.invoke('v2:lessonDelete', payload),
  // Lecture stage 通用（read/save/confirm/import）
  getLectureStageDataV2: (notebookId) => ipcRenderer.invoke('v2:getLectureStageData', notebookId),
  saveLectureStageV2: (payload) => ipcRenderer.invoke('v2:saveLectureStage', payload),
  confirmLectureStageV2: (payload) => ipcRenderer.invoke('v2:confirmLectureStage', payload),
  importLectureArtifactV2: (payload) => ipcRenderer.invoke('v2:importLectureArtifact', payload),
  listConfirmedLessonsV2: (notebookId) => ipcRenderer.invoke('v2:listConfirmedLessons', notebookId),

  // ═══ ⑤ 课堂互动测验 + 作业（基于讲稿生成）═══
  // 2026-05-17：单独重生动态练习题
  regenerateDynamicExerciseV2: (payload) => ipcRenderer.invoke('v2:regenerateDynamicExercise', payload),
  openExercisePresentationV2: (payload) => ipcRenderer.invoke('v2:openExercisePresentation', payload),
  exportExerciseHtmlV2: (payload) => ipcRenderer.invoke('v2:exportExerciseHtml', payload),
  rebuildExerciseHtmlV2: (payload) => ipcRenderer.invoke('v2:rebuildExerciseHtml', payload),
  exportInteractiveCardsV2: (payload) => ipcRenderer.invoke('v2:exportInteractiveCards', payload),
  exportKnowledgeCardsV2: (payload) => ipcRenderer.invoke('v2:exportKnowledgeCards', payload),

  // ═══ ⑥ 视频生成（提示词 + seedance 实调出 mp4）═══
  generateMicroVideoV2: (payload) => ipcRenderer.invoke('v2:generateMicroVideo', payload),
  microVideoChatPatchV2: (payload) => ipcRenderer.invoke('v2:microVideoChatPatch', payload),   // 2026-08-18 AI 讨论修改
  microPlannerReadV2: (payload) => ipcRenderer.invoke('v2:microPlannerRead', payload),
  microPlannerStatusV2: (payload) => ipcRenderer.invoke('v2:microPlannerStatus', payload),
  microPlannerCancelV2: (payload) => ipcRenderer.invoke('v2:microPlannerCancel', payload),
  microPlannerCourseV2: (payload) => ipcRenderer.invoke('v2:microPlannerCourse', payload),
  microPlannerChatV2: (payload) => ipcRenderer.invoke('v2:microPlannerChat', payload),
  microPlannerApplyV2: (payload) => ipcRenderer.invoke('v2:microPlannerApply', payload),
  videoAutoFixV2:        (payload) => ipcRenderer.invoke('v2:videoAutoFix', payload),          // 2026-08-21 AI先修老师批
  saveMicroVideoV2: (payload) => ipcRenderer.invoke('v2:saveMicroVideo', payload),
  confirmMicroVideoV2: (payload) => ipcRenderer.invoke('v2:confirmMicroVideo', payload),
  getMicroVideoDataV2: (notebookId) => ipcRenderer.invoke('v2:getMicroVideoData', notebookId),
  // v4.3.3 测试报告 #4 修复：微课方案 Word 导出
  exportMicroVideoWordV2: (payload) => ipcRenderer.invoke('v2:exportMicroVideoWord', payload),
  getVideoStageDataV2: (notebookId) => ipcRenderer.invoke('v2:getVideoStageData', notebookId),
  saveVideoStageV2: (payload) => ipcRenderer.invoke('v2:saveVideoStage', payload),

  // ═══ ⑦ 教学实施报告 ═══
  generateReportV2: (payload) => ipcRenderer.invoke('v2:generateReport', payload),
  saveReportV2: (payload) => ipcRenderer.invoke('v2:saveReport', payload),
  confirmReportV2: (payload) => ipcRenderer.invoke('v2:confirmReport', payload),
  getReportDataV2: (notebookId) => ipcRenderer.invoke('v2:getReportData', notebookId),
  reportExportWordV2: (payload) => ipcRenderer.invoke('v2:reportExportWord', payload),
  reportExportMarkdownV2: (payload) => ipcRenderer.invoke('v2:reportExportMarkdown', payload),
  reportExportHtmlV2: (payload) => ipcRenderer.invoke('v2:reportExportHtml', payload),
  reportExportPdfV2: (payload) => ipcRenderer.invoke('v2:reportExportPdf', payload),

  // ═══ Session 上下文 + 操作日志 + 工作台 ═══
  // v4.3.3 Codex Round 4 #1：单一来源契约
  getStageContractsV2: () => ipcRenderer.invoke('v2:getStageContracts'),
  // v4.8 第②批：目标直达 · AI 自动铺路
  autoPathPlanV2: (payload) => ipcRenderer.invoke('v2:autoPathPlan', payload),
  autoPathStartV2: (payload) => ipcRenderer.invoke('v2:autoPathStart', payload),
  autoPathStatusV2: (payload) => ipcRenderer.invoke('v2:autoPathStatus', payload),
  autoPathCancelV2: (payload) => ipcRenderer.invoke('v2:autoPathCancel', payload),
  autoPathMarkReviewedV2: (payload) => ipcRenderer.invoke('v2:autoPathMarkReviewed', payload),
  // 2026-09-27 服务端托管化第一块：批量整批登记到服务端
  batchRunStartV2: (payload) => ipcRenderer.invoke('v2:batchRunStart', payload),
  batchRunStatusV2: (payload) => ipcRenderer.invoke('v2:batchRunStatus', payload),
  batchRunCancelV2: (payload) => ipcRenderer.invoke('v2:batchRunCancel', payload),
  imageBatchRunStartV2: (payload) => ipcRenderer.invoke('v2:imageBatchRunStart', payload),   // 2026-09-27 配图批量交给服务器
  imageBatchRunStatusV2: (payload) => ipcRenderer.invoke('v2:imageBatchRunStatus', payload),
  imageBatchRunCancelV2: (payload) => ipcRenderer.invoke('v2:imageBatchRunCancel', payload),
  // 2026-10-04 课程库历史文件清理（老师选方案 A：清单 → 老师确认 → 回收站 7 天可恢复 → 到期清空）
  libraryCleanupScanV2: (payload) => ipcRenderer.invoke('v2:libraryCleanupScan', payload),
  libraryCleanupApplyV2: (payload) => ipcRenderer.invoke('v2:libraryCleanupApply', payload),
  libraryRecycleListV2: (payload) => ipcRenderer.invoke('v2:libraryRecycleList', payload),
  libraryRecycleRestoreV2: (payload) => ipcRenderer.invoke('v2:libraryRecycleRestore', payload),   // 2026-09-26 B13②：「我看过了」
  // 2026-09-29 课程会话（一门课 = 一个托管会话）B1：账本 + 状态机；v2:courseFlowStep 只给 Worker，不暴露
  courseFlowOutcomeV2: (payload) => ipcRenderer.invoke('v2:courseFlowOutcome', payload),
  courseFlowGetV2: (payload) => ipcRenderer.invoke('v2:courseFlowGet', payload),
  courseFlowOpenV2: (payload) => ipcRenderer.invoke('v2:courseFlowOpen', payload),
  courseFlowIntakeCheckV2: (payload) => ipcRenderer.invoke('v2:courseFlowIntakeCheck', payload),
  courseFlowActV2: (payload) => ipcRenderer.invoke('v2:courseFlowAct', payload),
  courseFlowTimelineV2: (payload) => ipcRenderer.invoke('v2:courseFlowTimeline', payload),
  // 2026-09-30 C3 学校规范包：列出可选包 / 老师显式选包（写引用 + 快照）/ 已绑课程升级到最新版
  normPackListV2: (payload) => ipcRenderer.invoke('v2:normPackList', payload),   // D 前拍板②：带 { notebookId } 才按本课程可见性列
  courseRetentionAcknowledgeV2: (payload) => ipcRenderer.invoke('v2:courseRetentionAcknowledge', payload),
  courseBasisStatusV2: (payload) => ipcRenderer.invoke('v2:courseBasisStatus', payload),
  courseBasisRecordV2: (payload) => ipcRenderer.invoke('v2:courseBasisRecord', payload),
  courseBasisCompareV2: (payload) => ipcRenderer.invoke('v2:courseBasisCompare', payload),
  courseBasisImpactV2: (payload) => ipcRenderer.invoke('v2:courseBasisImpact', payload),
  courseReviewOverviewV2: (payload) => ipcRenderer.invoke('v2:courseReviewOverview', payload),
  courseDeliveryHistoryV2: (payload) => ipcRenderer.invoke('v2:courseDeliveryHistory', payload),
  courseDeliveryHandoffV2: (payload) => ipcRenderer.invoke('v2:courseDeliveryHandoff', payload),
  schoolAssetOrganizationsV2: () => ipcRenderer.invoke('v2:schoolAssetOrganizations'),
  schoolAssetSourceOptionsV2: (payload) => ipcRenderer.invoke('v2:schoolAssetSourceOptions', payload),
  schoolAssetSubmitV2: (payload) => ipcRenderer.invoke('v2:schoolAssetSubmit', payload),
  schoolAssetListV2: (payload) => ipcRenderer.invoke('v2:schoolAssetList', payload),
  schoolAssetReviewV2: (payload) => ipcRenderer.invoke('v2:schoolAssetReview', payload),
  schoolAssetAdoptV2: (payload) => ipcRenderer.invoke('v2:schoolAssetAdopt', payload),
  schoolRuleCandidateListV2: (payload) => ipcRenderer.invoke('v2:schoolRuleCandidateList', payload),
  schoolRuleCandidateSubmitV2: (payload) => ipcRenderer.invoke('v2:schoolRuleCandidateSubmit', payload),
  schoolRuleReviewListV2: (payload) => ipcRenderer.invoke('v2:schoolRuleReviewList', payload),
  schoolRulePublishV2: (payload) => ipcRenderer.invoke('v2:schoolRulePublish', payload),
  schoolRuleWithdrawV2: (payload) => ipcRenderer.invoke('v2:schoolRuleWithdraw', payload),
  normPackApplyV2: (payload) => ipcRenderer.invoke('v2:normPackApply', payload),
  normPackPreviewV2: (payload) => ipcRenderer.invoke('v2:normPackPreview', payload),
  normPackAdoptReviewedV2: (payload) => ipcRenderer.invoke('v2:normPackAdoptReviewed', payload),
  normPackHistoryV2: (payload) => ipcRenderer.invoke('v2:normPackHistory', payload),
  normPackUpgradeV2: (payload) => ipcRenderer.invoke('v2:normPackUpgrade', payload),
  // 2026-09-30 D1 老师偏好记忆：列表（带上限与注入预览）/ 增改停删（op = add | update | status | delete）
  teacherPrefsListV2: (payload) => ipcRenderer.invoke('v2:teacherPrefsList', payload),
  teacherPrefsSaveV2: (payload) => ipcRenderer.invoke('v2:teacherPrefsSave', payload),
  // v4.8 第④批：导入替代生成（老师的 .pptx → 课件页骨架，走同一确认入口）
  importPptOutlineV2: (payload) => ipcRenderer.invoke('v2:importPptOutline', payload),
  getSessionContextV2: (notebookId) => ipcRenderer.invoke('v2:getSessionContext', notebookId),
  updateSessionContextV2: (payload) => ipcRenderer.invoke('v2:updateSessionContext', payload),
  switchActiveLessonV2: (payload) => ipcRenderer.invoke('v2:switchActiveLesson', payload),
  setActiveArtifactV2: (payload) => ipcRenderer.invoke('v2:setActiveArtifact', payload),
  getStageOperationsV2: (payload) => ipcRenderer.invoke('v2:getStageOperations', payload),
  workbenchGetStats: () => ipcRenderer.invoke('workbench:getStats'),
  workbenchOpenHistoryArtifact: (payload) => ipcRenderer.invoke('workbench:openHistoryArtifact', payload),
  // v4.3.3 P0-1：跨版本数据找回
  workbenchListRecoverable: () => ipcRenderer.invoke('workbench:listRecoverable'),
  workbenchRestoreArtifact: (payload) => ipcRenderer.invoke('workbench:restoreArtifact', payload),
  // 日志枢纽 P1（2026-06-10）：按类型下载产物到桌面（弹保存框）
  workbenchDownloadArtifact: (payload) => ipcRenderer.invoke('workbench:downloadArtifact', payload),
  workbenchDownloadLessonPpt: (payload) => ipcRenderer.invoke('workbench:downloadLessonPpt', payload),

  // ═══ 参考素材：URL 抓取 + 多格式解析 ═══
  fetchUrlContent: (url) => ipcRenderer.invoke('system:fetchUrlContent', url),
  readDocxContent: (payload) => ipcRenderer.invoke('system:readDocxContent', payload),
  // v4.3.0 D3（2026-05-18）：.pptx 参考素材解析
  readPptxContent: (payload) => ipcRenderer.invoke('system:readPptxContent', payload),
  // 2026-08-06 老师实测发现缺失：课程结构明细表就是 xlsx，是最结构化的课程骨架
  readXlsxContent: (payload) => ipcRenderer.invoke('system:readXlsxContent', payload),
  // 2026-08-06：老师手上常有课表照片/截图，用视觉模型读成文字。
  //   复用 v4.3.0 就有的 v2:readImageOcr（doubao 多模态 endpoint），不新造 handler。
  readImageContent: (payload) => ipcRenderer.invoke('v2:readImageOcr', payload),
  // v4.3.0 D6.4（2026-05-18）：PDF 数字版抽取 + 图片 OCR（复用多模态文本端点 ep-m-...）
  readPdfContent: (payload) => ipcRenderer.invoke('system:readPdfContent', payload),
  readImageOcr: (payload) => ipcRenderer.invoke('v2:readImageOcr', payload),
  readFileAsBase64V2: (filePath) => ipcRenderer.invoke('v2:readFileAsBase64', filePath),
});

console.log('[preload] v4.3.0 API 已注入（已删 ABC / Agent / Framework / 模板锚定）');
