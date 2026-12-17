# IPC Handler 文件地图（自动生成，勿手改）

> 生成：2026-12-17 · 由 `scripts/gen-knowledge-maps.js` 扫描 `src/main/ipc/` 产出。
> 共 **43 个 handler 文件 · 330 个 channel**。改了 handler 后重跑生成脚本；`npm run verify:docs` 会比对漂移。

## 规则（不变）

- `src/main/index.js` 只做启动 + 注册（H2）；新 handler 按业务领域进对应文件，通过 `_registry.js` 注册。
- Web 版 `src/server/electron-shim.js` 会收集这里全部 handler，浏览器经 `POST /api/ipc/<channel>` 调用——**Web 服务直接复用这里的 handler**（桌面版已于 2026-09-29 删除，src/main 业务代码经 shim 在 Node 服务里运行）。
- 新加 handler 五步：选对文件 → 文件末尾 `ipcMain.handle` → `_registry.js` 注册 → `src/preload/index.js` 暴露 → 真实点测。

## v1 handlers（9 文件 · 81 channel）

| 文件 | channel 数 | 用途 |
|---|---|---|
| `course.handlers.js` | 6 | 课程流水线 handlers |
| `export.handlers.js` | 10 | 导出 handlers |
| `media.handlers.js` | 12 | 媒体生成 handlers |
| `module.handlers.js` | 7 | 模块 CRUD handlers |
| `notebook.handlers.js` | 6 | 笔记本 CRUD handlers |
| `prompt.handlers.js` | 8 | Prompt 模板 + Infocard handlers |
| `resource.handlers.js` | 11 | 素材资源 handlers |
| `system.handlers.js` | 15 | 系统级 handlers |
| `workbench.handlers.js` | 6 | workbench.handlers.js — 教师日志（2026-05-16 v4.2.0 重写） |

## v2 handlers（34 文件 · 249 channel）

| 文件 | channel 数 | 用途 |
|---|---|---|
| `v2/autopath.handlers.js` | 5 | autopath.handlers.js — 目标直达 · AI 自动铺路（v4.8 第②批 · 2026-09-06 老师拍板 A 方案） |
| `v2/batch-run.handlers.js` | 3 | batch-run.handlers.js — 批量运行单（2026-09-27 服务端托管化第一块，老师拍板方案 a） |
| `v2/batch-step.handlers.js` | 4 | batch-step.handlers.js — 按节批量的「一节一张单」（2026-09-08 老师拍板） |
| `v2/course-basis.handlers.js` | 8 |  |
| `v2/course-flow.handlers.js` | 7 | course-flow.handlers.js — 课程会话（一门课 = 一个托管会话）· 2026-09-29 课程会话重构 B1：会话账本 + 状态机；B2：编排段 + 副作用落地 |
| `v2/design.handlers.js` | 10 | v2 教学设计 handlers（Phase-9 阶段 C-2） |
| `v2/homework.handlers.js` | 8 | v2 课后作业 stage handlers — v4.3.3 |
| `v2/image-batch-run.handlers.js` | 4 | image-batch-run.handlers.js — 配图批量运行单（2026-09-27 服务端托管化第二块） |
| `v2/import-replace.handlers.js` | 1 | import-replace.handlers.js — 导入替代生成（v4.8 第④批 · 老师拍板 C 方案 · 2026-09-06） |
| `v2/knowledge.handlers.js` | 8 | v2 知识层 handlers（本体 v2 一期 · 2026-08-21 老师六设定点拍板） |
| `v2/lecture-preparation.handlers.js` | 2 |  |
| `v2/lecture.handlers.js` | 4 | v2 讲稿阶段 handlers |
| `v2/lesson.handlers.js` | 13 | v2 课堂讲稿（多节课）handlers — v4.3.0 重构版 |
| `v2/library-cleanup.handlers.js` | 4 | library-cleanup.handlers.js — 课程库历史文件清理（2026-10-04 老师选方案 A 第一步；规则唯一实现在 services/library-cleanup.service） |
| `v2/material-improvement.handlers.js` | 4 |  |
| `v2/material-intake-audit.handlers.js` | 13 |  |
| `v2/material.handlers.js` | 24 | v2 课程资料 handlers（Phase-10 · 第 0 阶段） |
| `v2/micro-planner.handlers.js` | 7 |  |
| `v2/micro-video.handlers.js` | 7 | v2 微课视频整套方案 handlers（Phase-9 阶段 C-3） |
| `v2/norm-pack.handlers.js` | 3 | norm-pack.handlers.js — 学校规范包：开课选包 / 升级（2026-09-30 课程会话重构 C3 · 方案 §2.4） |
| `v2/normalized-web-material.handlers.js` | 3 |  |
| `v2/ppt.handlers.js` | 26 | v2 PPT 阶段 handlers |
| `v2/quiz.handlers.js` | 8 | v2 在线测验 stage handlers — v4.3.3 |
| `v2/reference.handlers.js` | 1 | reference.handlers.js — 「外部参考素材」AI 解读 IPC（2026-06 老师反馈：加人在环确认环节） |
| `v2/report.handlers.js` | 14 | v2 教学实施报告 handlers（Phase-9 阶段 C-4 · v4.3.3 Codex Round 14 P1.1 升级 8 阶段对齐） |
| `v2/review.handlers.js` | 9 | v2 批量复核 handlers（Phase-10 配套 · 2026-08-05 老师需求） |
| `v2/revision.handlers.js` | 7 |  |
| `v2/schedule.handlers.js` | 8 | v2 教学进度表 handlers（Phase-9 阶段 C-1） |
| `v2/school-assets.handlers.js` | 3 |  |
| `v2/session.handlers.js` | 5 | session.handlers.js — 2026-05-16 v4.2.0 Phase A |
| `v2/slide-gif.handlers.js` | 5 |  |
| `v2/teacher-prefs.handlers.js` | 2 | teacher-prefs.handlers.js — 老师偏好记忆：列表 / 增改停删（2026-09-30 课程会话重构 D1 · 方案 §2.5） |
| `v2/video.handlers.js` | 7 | v2 视频阶段 + 工作流状态 handlers |
| `v2/workspace.handlers.js` | 12 | v2 工作目录 handlers（2026-08-05） |

## 全部 channel 清单（按文件）

- **course.handlers.js**：`course:generateOutlines` · `course:generateScenes` · `course:runPipeline` · `course:rebuildSingleFlow` · `course:saveDiscussionDraft` · `course:saveProjectPatch`
- **export.handlers.js**：`word:exportNotebook` · `word:exportDiscussion` · `word:exportLecture` · `ppt:exportCourse` · `quiz:export` · `interactive:exportHtml` · `pbl:exportPack` · `framework:exportMerged` · `v2:exportKnowledgeCards` · `v2:exportInteractiveCards`
- **media.handlers.js**：`v2:generateFrameworkInfographic` · `v2:generateStageInfographic` · `v2:confirmStageInfographic` · `v2:generateDiagram` · `v2:getInfographicOptions` · `images:saveRefImage` · `images:listVersions` · `images:regenerate` · `images:generateStructured` · `images:generateGeneric` · `images:rollbackVersion` · `videos:generateT2V`
- **module.handlers.js**：`module:list` · `module:create` · `module:update` · `module:updateContent` · `module:delete` · `module:replace` · `module:setStructureImage`
- **notebook.handlers.js**：`notebook:create` · `notebook:getAll` · `notebook:getById` · `notebook:delete` · `notebook:update` · `notebook:generateResearch`
- **prompt.handlers.js**：`prompt:getTemplate` · `prompt:saveTemplate` · `prompt:render` · `prompt:getAdvice` · `prompt:applyAdvice` · `infocard:getTemplate` · `infocard:saveTemplate` · `infocard:generate`
- **resource.handlers.js**：`resource:list` · `resource:delete` · `resource:getById` · `resource:update` · `resource:addTags` · `resource:listByTags` · `resource:listByModule` · `resource:listTags` · `resource:open` · `resource:import` · `resource:reindexLibrary`
- **system.handlers.js**：`schedule:get` · `schedule:save` · `settings:saveApiKey` · `settings:getApiKey` · `v2:synthesizeLectureVoice` · `util:openExternalUrl` · `workspace:getNotebookRoot` · `system:fetchUrlContent` · `system:readXlsxContent` · `system:readEpubContent` · `system:readPptxContent` · `system:readDocxContent` · `system:readPdfContent` · `v2:readImageOcr` · `workspace:openNotebookRoot`
- **v2/autopath.handlers.js**：`v2:autoPathPlan` · `v2:autoPathStart` · `v2:autoPathMarkReviewed` · `v2:autoPathStatus` · `v2:autoPathCancel`
- **v2/batch-run.handlers.js**：`v2:batchRunStart` · `v2:batchRunStatus` · `v2:batchRunCancel`
- **v2/batch-step.handlers.js**：`v2:pptLessonBatchStep` · `v2:lectureLessonBatchStep` · `v2:quizLessonBatchStep` · `v2:homeworkLessonBatchStep`
- **v2/course-basis.handlers.js**：`v2:courseRetentionAcknowledge` · `v2:courseBasisStatus` · `v2:courseBasisRecord` · `v2:courseBasisCompare` · `v2:courseBasisImpact` · `v2:courseReviewOverview` · `v2:courseDeliveryHistory` · `v2:courseDeliveryHandoff`
- **v2/course-flow.handlers.js**：`v2:courseFlowOutcome` · `v2:courseFlowGet` · `v2:courseFlowOpen` · `v2:courseFlowIntakeCheck` · `v2:courseFlowAct` · `v2:courseFlowStep` · `v2:courseFlowTimeline`
- **v2/design.handlers.js**：`v2:generateDesign` · `v2:importDesign` · `v2:listDesignLessons` · `v2:saveDesign` · `v2:confirmDesign` · `v2:getDesignData` · `v2:exportDesignWord` · `v2:deleteDesignLesson` · `v2:listDeletedDesignLessons` · `v2:restoreDesignLesson`
- **v2/homework.handlers.js**：`v2:homeworkGenerate` · `v2:homeworkAutoFix` · `v2:homeworkSave` · `v2:homeworkConversation` · `v2:homeworkConfirm` · `v2:homeworkList` · `v2:homeworkGet` · `v2:homeworkExportWord`
- **v2/image-batch-run.handlers.js**：`v2:imageBatchRunStart` · `v2:imageBatchRunStatus` · `v2:imageBatchRunCancel` · `v2:imageTextCheckLesson`
- **v2/import-replace.handlers.js**：`v2:importPptOutline`
- **v2/knowledge.handlers.js**：`v2:knowledgeAnnotate` · `v2:knowledgeGet` · `v2:glossarySave` · `v2:courseFactsDraft` · `v2:courseFactsSave` · `v2:knowledgeGraphBuild` · `v2:knowledgeGraphSave` · `v2:knowledgeCoverage`
- **v2/lecture-preparation.handlers.js**：`v2:lecturePrepare` · `v2:lectureAddSource`
- **v2/lecture.handlers.js**：`v2:getLectureStageData` · `v2:saveLectureStage` · `v2:confirmLectureStage` · `v2:importLectureArtifact`
- **v2/lesson.handlers.js**：`v2:lessonRepairMetaFromTitle` · `v2:lessonList` · `v2:lessonDelete` · `v2:getLectureBootstrap` · `v2:lessonGet` · `v2:lessonChatPatch` · `v2:lessonGenerateDraft` · `v2:lessonGenerateFormal` · `v2:lessonSave` · `v2:lessonConfirm` · `v2:lectureAutoFix` · `v2:forceUnlockNextStage` · `v2:lessonExportWord`
- **v2/library-cleanup.handlers.js**：`v2:libraryCleanupScan` · `v2:libraryCleanupApply` · `v2:libraryRecycleList` · `v2:libraryRecycleRestore`
- **v2/material-improvement.handlers.js**：`v2:planMaterialImprovement` · `v2:runMaterialImprovementLesson` · `v2:getMaterialImprovement` · `v2:adoptMaterialImprovement`
- **v2/material-intake-audit.handlers.js**：`v2:getMaterialIntakeAudit` · `v2:setMaterialIntakeGoal` · `v2:recordMaterialIntakeFailures` · `v2:runMaterialIntakeAudit` · `v2:decideMaterialIntakeAudit` · `v2:understandTeacherRequest` · `v2:getTeacherConversation` · `v2:getPreparationSources` · `v2:startPreparationSources` · `v2:retryPreparationSource` · `v2:readPreparationSource` · `v2:sendTeacherConversation` · `v2:confirmTeacherConversation`
- **v2/material.handlers.js**：`v2:getMaterialVisual` · `v2:draftMaterialUnderstanding` · `v2:adoptMaterialUnderstanding` · `v2:draftMaterialClassification` · `v2:saveCourseMaterials` · `v2:previewCourseInfoFromFiles` · `v2:setSourceMode` · `v2:buildMaterialIndex` · `v2:extractCourseContext` · `v2:saveCourseContext` · `v2:confirmCourseContext` · `v2:getCourseContext` · `v2:auditTextbookCoverage` · `v2:openSearchForGap` · `v2:extractWebText` · `v2:adoptWebMaterial` · `v2:searchGapCandidates` · `v2:auditMaterialLibrary` · `v2:listSchoolPresets` · `v2:saveSchoolPreset` · `v2:deleteSchoolPreset` · `v2:applySchoolPreset` · `v2:buildCourseSkeleton` · `v2:confirmCourseSkeleton`
- **v2/micro-planner.handlers.js**：`v2:microPlannerRead` · `v2:microPlannerStatus` · `v2:microPlannerCancel` · `v2:microPlannerCourse` · `v2:microPlannerBatchItem` · `v2:microPlannerChat` · `v2:microPlannerApply`
- **v2/micro-video.handlers.js**：`v2:generateMicroVideo` · `v2:microVideoChatPatch` · `v2:videoAutoFix` · `v2:saveMicroVideo` · `v2:confirmMicroVideo` · `v2:getMicroVideoData` · `v2:exportMicroVideoWord`
- **v2/norm-pack.handlers.js**：`v2:normPackList` · `v2:normPackApply` · `v2:normPackUpgrade`
- **v2/normalized-web-material.handlers.js**：`v2:normalizeWebMaterial` · `v2:getNormalizedWebMaterial` · `v2:adoptNormalizedWebMaterial`
- **v2/ppt.handlers.js**：`v2:cancelGeneration` · `v2:getPptStageData` · `v2:pendingPptPageReviews` · `v2:savePptStage` · `v2:confirmPptStage` · `v2:assessPptPagesQuality` · `v2:generatePptPageCandidates` · `v2:suggestPptDesignTokens` · `v2:listConfirmedDesigns` · `v2:listConfirmedLessons` · `v2:pptPageImageStatus` · `v2:savePptReferences` · `v2:pptReferenceGate` · `v2:archivePptLessons` · `v2:saveVisualWorld` · `v2:buildVisualWorld` · `v2:pptStoryboardPrompts` · `v2:generatePptPlan` · `v2:pptCoverageFix` · `v2:regeneratePptPage` · `v2:regenerateDynamicExercise` · `v2:exportExerciseHtml` · `v2:openExercisePresentation` · `v2:readFileAsBase64` · `v2:saveCompositeSlide` · `v2:rebuildExerciseHtml`
- **v2/quiz.handlers.js**：`v2:quizGenerate` · `v2:quizAutoFix` · `v2:quizSave` · `v2:quizConversation` · `v2:quizConfirm` · `v2:quizList` · `v2:quizGet` · `v2:quizExportClassroomHtml`
- **v2/reference.handlers.js**：`v2:analyzeReference`
- **v2/report.handlers.js**：`v2:generateReport` · `v2:reportChatPatch` · `v2:saveReport` · `v2:confirmReport` · `v2:getReportData` · `v2:reportApplyEdits` · `v2:reportPreviewHtml` · `v2:reportExportWord` · `v2:reportExportMarkdown` · `v2:reportExportHtml` · `v2:reportExportPdf` · `v2:saveImplementationData` · `v2:reportAttachEvidence` · `v2:reportRemoveEvidence`
- **v2/review.handlers.js**：`v2:reviewStageBatch` · `v2:confirmStageBatch` · `v2:rejectArtifact` · `v2:reviewIgnoreFinding` · `v2:getRejectLedger` · `v2:dedupeArtifacts` · `v2:normalizeAssessment` · `v2:normalizeCourseIdentity` · `v2:cleanupUnusedImages`
- **v2/revision.handlers.js**：`v2:stageUnitRead` · `v2:stageUnitSave` · `v2:stageUnitConfirm` · `v2:stageUnitReview` · `v2:revisionRead` · `v2:revisionSuggest` · `v2:revisionApply`
- **v2/schedule.handlers.js**：`v2:generateSchedule` · `v2:repairScheduleAnchoring` · `v2:saveSchedule` · `v2:validateScheduleJson` · `v2:confirmSchedule` · `v2:getScheduleData` · `v2:exportScheduleWord` · `v2:buildDeliverableManifest`
- **v2/school-assets.handlers.js**：`v2:${channel}` · `v2:${channel}` · `v2:${channel}`
- **v2/session.handlers.js**：`v2:getSessionContext` · `v2:updateSessionContext` · `v2:switchActiveLesson` · `v2:setActiveArtifact` · `v2:getStageContracts`
- **v2/slide-gif.handlers.js**：`v2:slideGifSources` · `v2:slideGifStatus` · `v2:cancelSlideGif` · `v2:generateSlideGif` · `v2:applySlideGif`
- **v2/teacher-prefs.handlers.js**：`v2:teacherPrefsList` · `v2:teacherPrefsSave`
- **v2/video.handlers.js**：`v2:getVideoStageData` · `v2:saveVideoStage` · `v2:getStageOperations` · `workflow:getState` · `workflow:setStage` · `backend:listEvents` · `artifact:list`
- **v2/workspace.handlers.js**：`v2:getWorkspaceRoot` · `v2:setWorkspaceRoot` · `v2:pickWorkspaceRoot` · `v2:openCourseFolder` · `v2:listCourseLibrary` · `v2:courseStageStats` · `v2:openLibraryFile` · `v2:revealLibraryFile` · `v2:deleteLibraryFile` · `v2:rearchiveArtifact` · `v2:readLibraryFileBase64` · `v2:batchExportStage`
- **workbench.handlers.js**：`workbench:getStats` · `workbench:listRecoverable` · `workbench:restoreArtifact` · `workbench:openHistoryArtifact` · `workbench:downloadArtifact` · `workbench:downloadLessonPpt`
