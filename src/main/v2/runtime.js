const referenceTheme = require('../../shared/reference-theme');
const { createTaskRuntime } = require('./task-runtime');
const {
  validateLectureStage,
  validatePptStage,
  validateVideoStage
} = require('./quality');
// Phase-6 M3.2：质量失败时用户强制接受裁决
const { resolveConflict, CONFLICT_TYPE } = require('../agent/conflict-policy');
// 老师反馈（2026-05-31 二轮）：从讲稿正文兜底解析"第N节·主题"，确保每节讲稿有节次+主题
//   （否则单节显示"第1节·未命名"、测验主题兜底失效、无法出题）
const { parseLessonMetaFromScript } = require('../services/lecture-importer.service');
// 吕老师视频0506 根治：内容图（思维导图/流程图/对比/卡片）走结构化数据→代码渲染，不走文生图
//   2026-10-01：出图时走不走代码渲染改为唯一判定入口 diagramRenderDecision（合法 diagram + 版式不是 image-bleed）
const { diagramRenderDecision } = require('../services/diagram-renderer.service');

// 老师反馈(2026-06-01)：app 内生成的讲稿正文无"第N节·主题·课堂讲稿"标题 → parseLessonMetaFromScript 取不到主题
//   → metadata.topic 空 → 下游显示"第N节·未命名"。兜底：从进度表对应节次的教学内容取主题（每节进度表都有 content）。
async function topicFromSchedule(db, notebookId, lessonNumber) {
  try {
    const ln = Number(lessonNumber) || 0;
    if (!ln || !db || typeof db.getLatestArtifact !== 'function') return '';
    const sched = await db.getLatestArtifact(notebookId, 'schedule_table', 'schedule');
    const rows = sched?.content?.schedule || [];
    const row = rows.find((r) => Number(r.session) === ln) || rows[ln - 1];
    if (!row) return '';
    return String(row.content || '').trim()
      .replace(/^实训\s*\d*\s*[:：]\s*/, '')
      .replace(/^第?\s*\d+\s*[节讲课]\s*[·:：]?\s*/, '')
      .trim()
      .slice(0, 30);
  } catch (_) { return ''; }
}

function createV2Runtime(deps = {}) {
  const {
    db,
    imageGeneratorService,
    imageVersionService,
    // 吕老师视频0506：内容图代码渲染（HTML/SVG→PNG）用。2026-10-01 起 index.js 真的注入了（此前头注释这么写、实际从没传，
    //   diagram 页一调就「未注入」回落文生图）；Web / Worker 都经 boot 加载同一份 index.js，BrowserWindow = browser-shim 的无头 Chrome。
    renderHtmlToPngBuffer,
    helpers = {},
    constants = {}
  } = deps;
  if (typeof renderHtmlToPngBuffer !== 'function') {
    console.warn('[v2Runtime] 未注入 renderHtmlToPngBuffer：带 diagram 的课件页（步骤 / 路线图等）出图时会报「未注入」并回落文生图');
  }
  const taskRuntime = createTaskRuntime({ db, emitEvent: helpers.emitBackendEvent });
  const {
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
  } = helpers;
  const {
    PPT_TEMPLATE_PRESETS,
    PPT_FIXED_IMAGE_MODEL,
    ensurePptImagePromptForPage,
    buildPptLockedPrompt,
    getPptPageTaskId
  } = constants;

  function getFrameworkQuality(bundle = {}) {
    const validation = validateFrameworkContent(bundle.frameworkRecord?.content || {}, bundle.notebook || {});
    return {
      stage: 'framework',
      valid: validation.valid,
      errors: validation.errors || [],
      warnings: validation.warnings || [],
      reviewNeeded: Boolean(validation.reviewNeeded),
      reviewReasons: validation.reviewReasons || []
    };
  }

  async function attachRuntimeMeta(bundle, notebookId, stage, quality = null) {
    return {
      ...bundle,
      quality,
      operations: await taskRuntime.listStageOperations({ notebookId, stage, limit: 20 })
    };
  }

  function getErrorMessage(error, fallback = '未知错误') {
    if (!error) return fallback;
    if (typeof error === 'string') return error;
    if (typeof error.message === 'string' && error.message.trim()) return error.message.trim();
    if (typeof error.detail === 'string' && error.detail.trim()) return error.detail.trim();
    if (Array.isArray(error.errors) && error.errors.length) {
      return error.errors.map((item) => getErrorMessage(item, '')).filter(Boolean).join('；') || fallback;
    }
    try {
      const serialized = JSON.stringify(error);
      return serialized && serialized !== '{}' ? serialized : fallback;
    } catch (_) {
      return fallback;
    }
  }

  async function respond(handler) {
    try {
      ensureDb();
      return await handler();
    } catch (error) {
      return { success: false, error: getErrorMessage(error) };
    }
  }

  // 2026-10-01 保存 / 确认课件时以服务器为准补配图字段（唯一实现在 ppt-page-writeback.preserveServerImages）。
  //   normalize 会洗掉 _lessonNumber，节次按原始 payload 同序传；best-effort：保护自身出错不挡保存。
  async function keepServerImagesOnSave(payload, normalized, tag) {
    if (Array.isArray(normalized.pptPages) && normalized.pptPages.length) {
      await require('../services/lesson-visual-review-save').keepStoredPlansOnOutlineSave(db,Number(payload.notebookId),
        normalized.pptPages,payload.pptPages || [],payload.lessonContext?.lessonNumber);
    }
    try {
      if (!Array.isArray(normalized.pptPages) || !normalized.pptPages.length) return 0;
      const raw = Array.isArray(payload.pptPages) ? payload.pptPages : [];
      const kept = await require('../services/ppt-page-writeback.service').preserveServerImages(db, Number(payload.notebookId), normalized.pptPages, {
        lessonNumbers: raw.map((p) => Number(p && p._lessonNumber) || 0),
        lessonNumber: Number(payload.lessonContext && payload.lessonContext.lessonNumber) || 0,
      });
      if (kept) console.log(`[${tag}] ${kept} 页保留了服务器写回的配图（页面内存里还是旧的）`);
      return kept;
    } catch (e) { console.warn(`[${tag}] 服务器配图保存保护失败（放行）：` + e.message); return 0; }
  }

  function unwrapOperationResult(result, operation) {
    const root = result && typeof result === 'object' ? result : {};
    const payload = root.value && typeof root.value === 'object' ? { ...root.value } : { ...root };
    if (!Object.prototype.hasOwnProperty.call(payload, 'success')) {
      payload.success = true;
    }
    if (!Object.prototype.hasOwnProperty.call(payload, 'warnings') && Array.isArray(root.warnings)) {
      payload.warnings = root.warnings;
    }
    if (!Object.prototype.hasOwnProperty.call(payload, 'metadata') && root.metadata && typeof root.metadata === 'object') {
      payload.metadata = root.metadata;
    }
    if (!Object.prototype.hasOwnProperty.call(payload, 'output') && root.output && typeof root.output === 'object') {
      payload.output = root.output;
    }
    if (!Object.prototype.hasOwnProperty.call(payload, 'outputArtifactIds') && Array.isArray(root.outputArtifactIds)) {
      payload.outputArtifactIds = root.outputArtifactIds;
    }
    return {
      ...payload,
      operation
    };
  }

  const api = {
    getFrameworkStageData(notebookId) {
      return respond(async () => {
        const safeNotebookId = Number(notebookId);
        const bundle = await buildFrameworkStageBundle(safeNotebookId);
        return {
          success: true,
          data: await attachRuntimeMeta(bundle, safeNotebookId, 'framework', getFrameworkQuality(bundle))
        };
      });
    },

    saveFrameworkStage(payload = {}) {
      const userInitiated = payload._userInitiated === true;  // Phase-6 M2.2
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'framework',
          action: 'save',
          summary: '保存教学框架阶段',
          input: {
            moduleCount: Array.isArray(payload.modules) ? payload.modules.length : 0,
            scheduleCount: Array.isArray(payload.schedule) ? payload.schedule.length : 0
          }
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          if (!notebook) throw new Error('Notebook not found');
          const normalizedFramework = normalizeFrameworkContent(payload.framework || {}, notebook);
          const validation = validateFrameworkContent(normalizedFramework, notebook);
          if (!validation.valid) {
            throw new Error(validation.errors.join('; '));
          }

          const current = await db.getCurrentFramework(notebookId);
          if (current?.id) await db.updateFramework(current.id, normalizedFramework);
          else await db.createFramework(notebookId, normalizedFramework, 'append');

          if (Array.isArray(payload.modules)) {
            await db.replaceModules(notebookId, payload.modules.map((item) => normalizeModuleInput(item)));
          }
          if (Array.isArray(payload.schedule)) {
            await db.saveTeachingSchedule(notebookId, normalizeScheduleInput(payload.schedule));
          }

          await patchCourseProject(notebookId, {
            framework: normalizedFramework,
            dirty: true,
            dirtyReason: 'v2-framework-saved',
            dirtyAt: new Date().toISOString()
          });
          const quality = {
            stage: 'framework',
            valid: validation.valid,
            errors: validation.errors || [],
            warnings: validation.warnings || [],
            reviewNeeded: Boolean(validation.reviewNeeded),
            reviewReasons: validation.reviewReasons || []
          };
          await syncFrameworkArtifacts(notebookId, {
            quality,
            reviewReasons: quality.reviewReasons,
            userInitiated  // Phase-6 M2.2 透传
          });
          return {
            output: { workflowStage: 'framework', valid: validation.valid },
            warnings: validation.warnings || [],
            metadata: { quality },
            value: {
              success: true,
              data: await attachRuntimeMeta(await buildFrameworkStageBundle(notebookId), notebookId, 'framework', quality),
              warnings: validation.warnings || [],
              quality
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    confirmFrameworkStage(payload = {}) {
      const userInitiated = payload._userInitiated === true;  // Phase-6 M2.2
      const userForceAccept = payload.userForceAccept === true;  // Phase-6 M3.2
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'framework',
          action: 'confirm',
          summary: userForceAccept ? '确认教学框架阶段（用户强制接受）' : '确认教学框架阶段'
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          if (!notebook) throw new Error('Notebook not found');
          let quality = { stage: 'framework', valid: true, errors: [], warnings: [] };
          let frameworkForceAccepted = false;

          if (payload.framework || payload.modules || payload.schedule) {
            const normalizedFramework = normalizeFrameworkContent(
              payload.framework || ((await db.getCurrentFramework(notebookId))?.content || {}),
              notebook
            );
            const validation = validateFrameworkContent(normalizedFramework, notebook);
            quality = {
              stage: 'framework',
              valid: validation.valid,
              errors: validation.errors || [],
              warnings: validation.warnings || [],
              reviewNeeded: Boolean(validation.reviewNeeded),
              reviewReasons: validation.reviewReasons || []
            };
            // Phase-6 M3.2：用 conflict-policy 裁决质量失败 vs 用户强制接受
            const conflictDecision = resolveConflict(CONFLICT_TYPE.QUALITY_VS_USER_ACCEPT, {
              quality, userForceAccept,
            });
            if (conflictDecision.blocksAgent) {
              throw new Error(validation.errors.join('; '));
            }
            frameworkForceAccepted = !validation.valid && userForceAccept;
            const current = await db.getCurrentFramework(notebookId);
            if (current?.id) await db.updateFramework(current.id, normalizedFramework);
            else await db.createFramework(notebookId, normalizedFramework, 'append');
            if (Array.isArray(payload.modules)) {
              await db.replaceModules(notebookId, payload.modules.map((item) => normalizeModuleInput(item)));
            }
            if (Array.isArray(payload.schedule)) {
              await db.saveTeachingSchedule(notebookId, normalizeScheduleInput(payload.schedule));
            }
          }

          const syncResult = await syncFrameworkArtifacts(notebookId, {
            confirmed: true,
            unlockLecture: true,
            nextStage: 'lecture',
            quality,
            reviewReasons: quality.reviewReasons,
            userInitiated  // Phase-6 M2.2 透传
          });
          await patchCourseProject(notebookId, {
            dirty: false,
            dirtyReason: 'framework-confirmed',
            dirtyAt: new Date().toISOString()
          });

          // Phase-7.7 A3（2026-04-30）：手动 confirm framework 时写 memory
          // 把框架的教学目标 + 教学方法摘要保存，下次相似课程的 prompt 自动注入
          try {
            const memory = require('../agent/memory');
            const fwContent = ((await db.getCurrentFramework(notebookId))?.content) || {};
            const objectives = fwContent.objectives || {};
            const objSummary = [
              ...(Array.isArray(objectives.knowledge) ? objectives.knowledge.slice(0, 3) : []),
              ...(Array.isArray(objectives.skills) ? objectives.skills.slice(0, 3) : []),
              ...(Array.isArray(objectives.attitude) ? objectives.attitude.slice(0, 2) : []),
            ].filter(Boolean).join('；');
            const methods = fwContent.teachingMethods || {};
            const methodSummary = [methods.primary || '', ...(Array.isArray(methods.secondary) ? methods.secondary : [])]
              .filter(Boolean).join('、');
            await memory.saveMemory(db, notebookId, {
              frameworkObjectives: objSummary.slice(0, 500),
              frameworkTeachingMethods: methodSummary.slice(0, 200),
              lectureCharCount: 0,  // 此阶段未生成讲稿，confirmLectureStage 时会更新
              styleHints: '',
            });
          } catch (memErr) {
            console.warn('[runtime.confirmFramework] saveMemory 失败（非致命）:', memErr.message);
          }

          // Phase-6 M3.2：强制接受时附加警告 + 审计标记
          const finalWarnings = frameworkForceAccepted
            ? [...(quality.warnings || []), `[force-accepted] 用户在质量未达标的情况下强制接受：${quality.errors.join('；')}`]
            : (quality.warnings || []);

          return {
            output: { unlockedStage: 'lecture', forceAccepted: frameworkForceAccepted },
            warnings: finalWarnings,
            outputArtifactIds: Object.values(syncResult?.artifacts || {}).map((item) => item?.id).filter(Boolean),
            metadata: { quality, forceAccepted: frameworkForceAccepted },
            value: {
              success: true,
              data: await attachRuntimeMeta(await buildFrameworkStageBundle(notebookId), notebookId, 'framework', quality),
              artifacts: syncResult?.artifacts || {},
              quality,
              forceAccepted: frameworkForceAccepted,
              warnings: finalWarnings
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    confirmFrameworkInfographic(payload = {}) {
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'framework',
          action: 'confirm-infographic',
          summary: '确认模块信息图'
        }, async () => {
          const moduleId = Number(payload.moduleId);
          const imageData = payload.imageData || {};
          const updatedModule = await db.setModuleStructureImage(moduleId, imageData);
          const workflow = await ensureWorkflowStateForNotebook(notebookId);
          const sourceArtifactIds = [
            workflow?.currentArtifactRefs?.frameworkJsonId,
            workflow?.currentArtifactRefs?.frameworkPreviewId
          ].filter(Boolean);
          const infographicPatch = {
            type: 'framework_infographic',
            stage: 'framework',
            title: `${payload.topic || updatedModule?.name || '模块'}-信息图`,
            content: {
              moduleId,
              moduleName: updatedModule?.name || '',
              prompt: imageData.prompt || '',
              htmlPath: imageData.htmlPath || imageData.workspaceHtmlPath || '',
              imagePath: imageData.workspaceImagePath || imageData.imagePath || '',
              resourceId: imageData.resourceId || null
            },
            format: 'png',
            status: 'confirmed',
            confirmed: true,
            storagePath: imageData.workspaceImagePath || imageData.imagePath || null,
            previewText: payload.topic || updatedModule?.name || '',
            sourceArtifactIds,
            sourceRefs: [
              { kind: 'artifact', ref: String(sourceArtifactIds[0] || ''), label: 'framework-source' },
              { kind: 'resource', ref: String(imageData.resourceId || ''), label: 'framework-infographic-resource' }
            ].filter((item) => item.ref),
            validationResults: [],
            reviewFlags: [],
            blockingIssues: []
          };
          const artifact = await createTrackedArtifact(notebookId, infographicPatch);
          await applyConfirmedModuleImagesToFramework(notebookId);
          emitBackendEvent?.({
            notebookId,
            scope: 'artifact',
            type: 'framework.infographic.confirmed',
            stage: 'framework',
            artifactId: artifact?.id || null,
            payload: {
              artifactType: 'framework_infographic',
              moduleId
            }
          });
          return {
            output: { moduleId, infographicConfirmed: true },
            outputArtifactIds: artifact?.id ? [artifact.id] : [],
            value: {
              success: true,
              data: await (async () => {
                const bundle = await buildFrameworkStageBundle(notebookId);
                return await attachRuntimeMeta(bundle, notebookId, 'framework', getFrameworkQuality(bundle));
              })()
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    // 2026-08-06：取本节已确认的教学设计，供讲稿字数校验推导预算。
    //   不传的话校验会回落到 2200-3000 字/学时 的旧常数，而生成端已按环节时长推导
    //   （理论课可达 12000+ 字）→ 每份理论课讲稿都会被误判"超标"。两端必须同源。
    async _designForLecture(notebookId, lessonNumber) {
      try {
        const { pickLatestArtifactByLesson } = require('./artifact-lesson');
        const items = await db.getArtifactsByNotebook(Number(notebookId)) || [];
        const a = lessonNumber
          ? pickLatestArtifactByLesson(items, 'design_doc', 'design', Number(lessonNumber))
          : items.filter((x) => x.type === 'design_doc' && x.stage === 'design' && x.status !== 'deleted')
              .sort((x, y) => new Date(y.updatedAt || y.createdAt) - new Date(x.updatedAt || x.createdAt))[0];
        return a && a.content ? a.content : null;
      } catch (_) { return null; }
    },

    getLectureStageData(notebookId) {
      return respond(async () => {
        const safeNotebookId = Number(notebookId);
        const bundle = await buildLectureStageBundle(safeNotebookId);
        // D9.1（2026-05-18）：per-lesson 模式下用 confirmedHours 作为分母
        //   不是 notebook.totalHours（72），而是已确认节课累计学时
        //   这样"4 学时一节" → 期望字数 8800-12000，不再误报 158400 不足
        const lectureData = bundle.lectureData;
        const effectiveHours = lectureData.perLessonMode
          ? Math.max(1, lectureData.perLessonStats?.confirmedHours || lectureData.perLessonStats?.totalLessonHours || 1)
          : Number(bundle.notebook?.totalHours) || 1;
        // 吕老师0609：per-lesson 模式传按节明细 → 字数按"每节自己的学时"校验并点名，
        //   不再聚合报"28学时建议61600-84000字"巨数
        const quality = validateLectureStage(lectureData, {
          requireFinal: false,
          totalHours: effectiveHours,
          // 与生成端同源：字数区间由教学设计的环节时长推导
          designContent: await this._designForLecture(safeNotebookId, lectureData?.activeLessonNumber),
          perLessonBreakdown: lectureData.perLessonMode ? (lectureData.perLessonStats?.lessonNarrationBreakdown || []) : [],
          // 2026-08-18 审计固化：素材池全文进质检（数字锚点反编造检查的对账依据）
          materialsText: (bundle.notebook?.courseMaterials || []).map((f) => String(f?.text || '')).join('\n'),
          minutesPerHour: require('../services/confirmed-timing.service').timing(
            typeof db.listArtifacts === 'function' ? await db.listArtifacts({notebookId:safeNotebookId, type:'schedule_table'}) : [],
            lectureData?.activeLessonNumber, bundle.notebook || {}).minutesPerHour,
        });
        return {
          success: true,
          data: await attachRuntimeMeta(bundle, safeNotebookId, 'lecture', quality)
        };
      });
    },

    saveLectureStage(payload = {}) {
      const userInitiated = payload._userInitiated === true;  // Phase-6 M2.2
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'lecture',
          action: 'save',
          summary: '保存讲稿阶段'
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          if (!notebook) throw new Error('Notebook not found');
          const normalized = normalizeLectureStagePayload(payload);
          const quality = validateLectureStage(normalized, {
            requireFinal: false,
            totalHours: Number(notebook.totalHours) || 1,
            designContent: await this._designForLecture(notebookId, normalized?.activeLessonNumber),
          });
          const draftsPreview = ['a', 'b', 'c']
            .map((key) => `${key}:${String(normalized.drafts[key] || '').slice(0, 16)}`)
            .join(' ');

          const draftsArtifact = await upsertStageArtifact(notebookId, {
            refKey: 'lectureDraftsId',
            type: 'lecture_drafts',
            stage: 'lecture',
            title: `${notebook.name || '课程'}-讲稿A/B/C`,
            content: {
              instruction: normalized.instruction,
              drafts: normalized.drafts,
              selectedDraft: normalized.selectedDraft
            },
            format: 'json',
            status: quality.reviewNeeded ? 'review_needed' : (await db.getLatestArtifact(notebookId, 'lecture_drafts', 'lecture') ? 'edited' : 'generated'),
            confirmed: false,
            previewText: draftsPreview,
            quality,
            reviewReasons: quality.reviewReasons,
            userInitiated  // Phase-6 M2.2
          });
          // 老师反馈（2026-05-31 二轮）：从正文兜底解析"第N节·主题"写进 metadata，
          //   保留已有更高优先级值（如导入文件名/生成时设的节次主题），只补空 → 杜绝"第1节·未命名"。
          const _bodyMeta = parseLessonMetaFromScript(normalized.finalScript);
          const _prevFinalMeta = ((await db.getLatestArtifact(notebookId, 'lecture_final', 'lecture'))?.metadata) || {};
          const _ln = Number(_prevFinalMeta.lessonNumber) > 0 ? Number(_prevFinalMeta.lessonNumber) : (_bodyMeta.lessonNumber || 0);
          const _lectureMeta = {
            ..._prevFinalMeta,
            lessonNumber: _ln,
            // 主题优先级：已有 metadata > 正文解析 > 进度表对应节次内容(兜底，杜绝"未命名")
            topic: String(_prevFinalMeta.topic || '').trim() || _bodyMeta.topic || await topicFromSchedule(db, notebookId, _ln) || '',
          };
          const finalArtifact = await upsertStageArtifact(notebookId, {
            refKey: 'lectureFinalId',
            type: 'lecture_final',
            stage: 'lecture',
            title: `${notebook.name || '课程'}-正式讲稿`,
            content: {
              instruction: normalized.instruction,
              selectedDraft: normalized.selectedDraft,
              finalScript: normalized.finalScript
            },
            format: 'json',
            metadata: _lectureMeta,
            status: quality.reviewNeeded ? 'review_needed' : (await db.getLatestArtifact(notebookId, 'lecture_final', 'lecture') ? 'edited' : 'generated'),
            confirmed: false,
            previewText: String(normalized.finalScript || '').slice(0, 120),
            sourceArtifactIds: draftsArtifact?.id ? [draftsArtifact.id] : [],
            quality,
            reviewReasons: quality.reviewReasons,
            sourceRefs: draftsArtifact?.id ? [{ kind: 'artifact', ref: String(draftsArtifact.id), label: 'lecture-drafts' }] : [],
            userInitiated  // Phase-6 M2.2
          });

          await patchCourseProject(notebookId, {
            dirty: true,
            dirtyReason: 'v2-lecture-saved',
            dirtyAt: new Date().toISOString()
          });

          return {
            output: { hasFinalScript: Boolean(String(normalized.finalScript || '').trim()) },
            warnings: quality.warnings,
            outputArtifactIds: [draftsArtifact?.id, finalArtifact?.id].filter(Boolean),
            metadata: { quality },
            value: {
              success: true,
              data: await attachRuntimeMeta(await buildLectureStageBundle(notebookId), notebookId, 'lecture', quality),
              artifacts: { lectureDrafts: draftsArtifact, lectureFinal: finalArtifact },
              quality
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    confirmLectureStage(payload = {}) {
      const userInitiated = payload._userInitiated === true;  // Phase-6 M2.2
      const userForceAccept = payload.userForceAccept === true;  // Phase-6 M3.2
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'lecture',
          action: 'confirm',
          summary: userForceAccept ? '确认讲稿阶段（用户强制接受）' : '确认讲稿阶段'
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          if (!notebook) throw new Error('Notebook not found');
          const normalized = normalizeLectureStagePayload(payload);
          const quality = validateLectureStage(normalized, { requireFinal: true, totalHours: Number(notebook.totalHours) || 1 });
          // Phase-6 M3.2：质量失败时用 conflict-policy 裁决
          const conflictDecision = resolveConflict(CONFLICT_TYPE.QUALITY_VS_USER_ACCEPT, {
            quality, userForceAccept,
          });
          if (conflictDecision.blocksAgent) {
            // 用户未选择强制接受 → 保持原抛错行为
            throw new Error(quality.errors.join('; '));
          }
          // 标记是否为"强制接受"路径（写入 metadata 用于审计）
          const isForceAccepted = !quality.valid && userForceAccept;
          const draftsPreview = ['a', 'b', 'c']
            .map((key) => `${key}:${String(normalized.drafts[key] || '').slice(0, 16)}`)
            .join(' ');

          const draftsArtifact = await upsertStageArtifact(notebookId, {
            refKey: 'lectureDraftsId',
            type: 'lecture_drafts',
            stage: 'lecture',
            title: `${notebook.name || '课程'}-讲稿A/B/C`,
            content: {
              instruction: normalized.instruction,
              drafts: normalized.drafts,
              selectedDraft: normalized.selectedDraft
            },
            format: 'json',
            status: 'confirmed',
            confirmed: true,
            previewText: draftsPreview,
            quality,
            reviewReasons: quality.reviewReasons,
            userInitiated  // Phase-6 M2.2
          });
          // 老师反馈（2026-05-31 二轮）：confirm 也兜底节次/主题（保留已有高优先级值，只补空）
          const _bodyMeta = parseLessonMetaFromScript(normalized.finalScript);
          const _prevFinalMeta = ((await db.getLatestArtifact(notebookId, 'lecture_final', 'lecture'))?.metadata) || {};
          const _ln = Number(_prevFinalMeta.lessonNumber) > 0 ? Number(_prevFinalMeta.lessonNumber) : (_bodyMeta.lessonNumber || 0);
          const _lectureMeta = {
            ..._prevFinalMeta,
            lessonNumber: _ln,
            // 主题优先级：已有 metadata > 正文解析 > 进度表对应节次内容(兜底，杜绝"未命名")
            topic: String(_prevFinalMeta.topic || '').trim() || _bodyMeta.topic || await topicFromSchedule(db, notebookId, _ln) || '',
          };
          const finalArtifact = await upsertStageArtifact(notebookId, {
            refKey: 'lectureFinalId',
            type: 'lecture_final',
            stage: 'lecture',
            title: `${notebook.name || '课程'}-正式讲稿`,
            content: {
              instruction: normalized.instruction,
              selectedDraft: normalized.selectedDraft,
              finalScript: normalized.finalScript
            },
            format: 'json',
            metadata: _lectureMeta,
            status: 'confirmed',
            confirmed: true,
            previewText: String(normalized.finalScript || '').slice(0, 120),
            sourceArtifactIds: draftsArtifact?.id ? [draftsArtifact.id] : [],
            quality,
            reviewReasons: quality.reviewReasons,
            sourceRefs: draftsArtifact?.id ? [{ kind: 'artifact', ref: String(draftsArtifact.id), label: 'lecture-drafts' }] : [],
            userInitiated  // Phase-6 M2.2
          });
          await db.upsertWorkflowState(notebookId, {
            currentArtifactRefs: {
              lectureDraftsId: draftsArtifact.id,
              lectureFinalId: finalArtifact.id
            }
          });
          // 2026-08-08 确认即归档：成品自动写进备课空间对应阶段文件夹（失败不阻断确认，
          //   老师可稍后手动导出；磁盘文件是单向副本，删了不影响系统内产物）。
          try {
            const { archiveConfirmedArtifact } = require('../services/auto-archive.service');
            archiveConfirmedArtifact({ db, notebookId, stage: 'lecture', artifactId: finalArtifact.id })
              .catch((e) => console.warn('[auto-archive] lecture 异步失败：' + e.message));
          } catch (e) { console.warn('[auto-archive] lecture 触发失败：' + e.message); }
          // v4.3.3 Codex #2：新流程 lecture → quiz（不再 lecture → ppt）
          await syncWorkflowStageAvailability?.(notebookId, { preferredStage: 'lecture' });   // 2026-08-08 单节确认只解锁不跳转
          // v4.3.3 Codex #5：上游 lecture 改 → 下游 quiz/homework/video/report 标 dirty
          if (typeof db.markDownstreamDirty === 'function') {
            try { await db.markDownstreamDirty(notebookId, 'lecture', 'lecture-confirmed', require('../services/lesson-evidence-graph.service').scopeFor(finalArtifact)); } catch (_) {}
          }
          await patchCourseProject(notebookId, {
            dirty: false,
            dirtyReason: 'lecture-confirmed',
            dirtyAt: new Date().toISOString()
          });

          // Phase-7.7 A3（2026-04-30）：手动 confirm 讲稿时自动写 memory
          // 老师感受到"系统越用越懂我的课程"——下次新建相似主题课程时，
          // memory.buildMemoryContext 会把本次成功案例作为 few-shot 注入 prompt。
          // 失败不阻塞 confirm（memory 是辅助能力，缺失也不影响主流程）。
          try {
            const memory = require('../agent/memory');
            const finalScriptText = String(normalized.finalScript || '');
            const narrationCharCount = (finalScriptText.match(/教师讲述[:：][\s\S]*?(?=##|课堂动作|$)/g) || [])
              .reduce((sum, block) => sum + block.replace(/[\s\W]/g, '').length, 0);
            await memory.saveMemory(db, notebookId, {
              frameworkObjectives: '',  // 框架目标在 confirmFrameworkStage 已写
              frameworkTeachingMethods: '',
              lectureCharCount: narrationCharCount || finalScriptText.length,
              styleHints: normalized.instruction || '',
            });
          } catch (memErr) {
            console.warn('[runtime.confirmLecture] saveMemory 失败（非致命）:', memErr.message);
          }

          // Phase-6 M3.2：强制接受时附加警告 + 审计标记
          const finalWarnings = isForceAccepted
            ? [...(quality.warnings || []), `[force-accepted] 用户在质量未达标的情况下强制接受：${quality.errors.join('；')}`]
            : (quality.warnings || []);

          return {
            // v4.3.3 Codex Round 3 #2：lecture 后下游是 quiz（不再是 ppt 老顺序）
            output: { unlockedStage: 'quiz', forceAccepted: isForceAccepted },
            warnings: finalWarnings,
            outputArtifactIds: [draftsArtifact?.id, finalArtifact?.id].filter(Boolean),
            metadata: { quality, forceAccepted: isForceAccepted, conflictDecision: conflictDecision.resolution },
            value: {
              success: true,
              data: await attachRuntimeMeta(await buildLectureStageBundle(notebookId), notebookId, 'lecture', quality),
              artifacts: { lectureDrafts: draftsArtifact, lectureFinal: finalArtifact },
              quality,
              forceAccepted: isForceAccepted,
              warnings: finalWarnings
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    getPptStageData(notebookId) {
      return respond(async () => {
        const safeNotebookId = Number(notebookId);
        const bundle = await buildPptStageBundle(safeNotebookId);
        // D9.2（2026-05-18）：per-lesson 模式下用确认节累计学时作为页数门槛分母
        //   旧 bug：16 页单节 PPT vs 72 学时建议 30-40 页 → 误报"页数偏少"
        const pptData = bundle.pptData;
        const effectiveHours = pptData.perLessonMode
          ? Math.max(1, pptData.perLessonStats?.confirmedHours || pptData.perLessonStats?.totalLessonHours || 1)
          : 0;
        const quality = validatePptStage(pptData, { requirePages: false, totalHours: effectiveHours });
        // 2026-06-07：批量完成痕迹——从"已确认 + 带 lessonNumber 的 ppt_outline"汇出已完成节次清单，
        //   供前端批量面板显示 ✓done（且来自 DB，重启后依然可见，修"批量跑完看不到痕迹"）。
        let confirmedPptLessonNumbers = [];
        try {
          confirmedPptLessonNumbers = [...new Set((typeof db.listArtifacts === 'function'
            ? await db.listArtifacts({ notebookId: safeNotebookId, type: 'ppt_outline', stage: 'ppt' })
            : [])
            .filter((a) => a.confirmed && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) > 0)
            .map((a) => Number(a.metadata.lessonNumber)))].sort((x, y) => x - y);
        } catch { confirmedPptLessonNumbers = []; }
        const data = await attachRuntimeMeta(bundle, safeNotebookId, 'ppt', quality);
        return {
          success: true,
          data: { ...data, confirmedPptLessonNumbers },
        };
      });
    },

    savePptStage(payload = {}) {
      const userInitiated = payload._userInitiated === true;  // Phase-6 M2.2
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'ppt',
          action: 'save',
          summary: '保存 PPT 阶段'
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          if (!notebook) throw new Error('Notebook not found');
          const normalized = normalizePptStagePayload(payload);
          const batchScope=payload.pptBatchScope;
          let previousPptSnapshot=null;
          if(batchScope && (batchScope.notebookId!==notebookId || batchScope.lessonNumber!==Number(payload.lessonContext?.lessonNumber)))
            throw Error('批产候选的课次范围不匹配，未保存');
          // 2026-09-27 服务端托管化第二块：服务器配图运行单在跑时，页面整页保存可能带着"还没有新图"的旧页——
          //   来的页缺图、库里同一页有图 → 用库里的。
          // 2026-10-01 常开（老师导出无图）：运行单在页面打开期间跑完了，页面那份照样没有新图——不再只在运行单在跑时生效；
          //   同节 + 同 id + 同标题 + 同提示词才算同一页（清空重做 / 重新规划 / 改提示词都不会被误补，见 ppt-page-writeback）
          await keepServerImagesOnSave(payload, normalized, 'savePptStage');
          // 2026-08-08 外部参考持久化：单份存 workflowState（不随每节产物重复落盘）。
          //   null = 本次调用没带该字段（如批量确认）→ 跳过不清空。
          if (Array.isArray(normalized.externalReferences)) {
            await require('../services/course-reference-write.service').saveCourseReferences(db, notebookId, { pptExternalReferences: normalized.externalReferences });
          }
          // F61（2026-08-27 老师「其他学校板块反黑回广纺织」）：styleMode/imageStylePreset
          //   入持久化白名单——此前保存即丢，前端默认值打回 gnfz。未带字段时跳过不覆盖。
          try {
            const wfPatch = {};
            // 2026-09-29：模式写入走单一规则（老师显式切换带 explicit 标记；随整页保存的当前值不覆盖老师的显式选择）
            Object.assign(wfPatch, require('../../shared/teaching-mode').pptStyleModePatch(payload, typeof db.getWorkflowState === 'function' ? await db.getWorkflowState(notebookId) : null));
            if (typeof payload.imageStylePreset === 'string' && payload.imageStylePreset) wfPatch.pptImageStylePreset = payload.imageStylePreset;
            if (Object.keys(wfPatch).length) await db.upsertWorkflowState(notebookId, wfPatch);
          } catch (e) { console.warn('[savePptStage] styleMode 持久化失败：' + e.message); }
          delete normalized.externalReferences;
          const quality = validatePptStage(normalized, { requirePages: false });

          // 2026-05-17 v4.2.0 Bug 修复：把 lessonContext 持久化到 metadata
          //   旧 bug：savePptStage 不存 metadata.lessonContext，老师重启后 confirmPptStage 找不到节课学时，回退用 72 学时（整门课）验证 → "页数严重不足"误报
          //   修法：从 payload.lessonContext 提取节课信息 → 写入 artifact.metadata
          const _lcPayload = payload?.lessonContext || {};
          const _theoryH = Number(_lcPayload.theoryHours) || 0;
          const _practiceH = Number(_lcPayload.practiceHours) || 0;
          const _totalH = Number(_lcPayload.totalHours) || (_theoryH + _practiceH);
          const _saveLessonNo = Number(_lcPayload.lessonNumber) || 0;   // 2026-06-07：按节持久化
          // 2026-08-08 反污染（与 confirmPptStage 同规则，这里是**更高频**的污染通道：
          //   单页精修每次"保存"都把聚合全量页写进单节产物）。原始 payload 带
          //   _lessonNumber 标签时只保留本节页，同序索引映射（normalize 洗标签但保序）。
          if (_saveLessonNo > 0 && Array.isArray(payload.pptPages) && payload.pptPages.length) {
            const hasTags = payload.pptPages.some((p) => Number(p && p._lessonNumber) > 0);
            if (hasTags) {
              const ownIdx = [];
              payload.pptPages.forEach((p, i) => {
                if (Number(p && p._lessonNumber) === _saveLessonNo) ownIdx.push(i);
              });
              // 2026-08-20 INV2 现行案：0 命中静默放行 = confirm 已堵、save 漏堵的同款边界洞
              if (!ownIdx.length) {
                throw new Error(`第 ${_saveLessonNo} 节没有属于本节的页面可保存（当前载入的是其他节/聚合数据）——请在②选对目标节后重试`);
              }
              if (ownIdx.length < payload.pptPages.length) {
                console.log(`[v2:savePptStage] 反污染过滤：payload ${payload.pptPages.length} 页 → 第${_saveLessonNo}节 ${ownIdx.length} 页`);
                normalized.pptPages = ownIdx.map((idx, i) => ({ ...normalized.pptPages[idx], pageNumber: i + 1 }));
              }
            } else if (payload.pptPages.length > 40) {
              // 无标签 + 页数超单节上限：无法过滤的疑似聚合，先于 INV2 给可操作的报错
              throw new Error(`第 ${_saveLessonNo} 节保存收到 ${payload.pptPages.length} 页且页面无节次标签——疑似全课聚合误写单节，已拒绝。请刷新应用后重试`);
            }
          }
          // ═══ 2026-08-20 INV2 现行案根治：聚合视图保存按节拆分写回 ═══════════════
          //   场景：批量配图在 9 节聚合视图下保存 → 旧逻辑把 112 页整包写进 refKey
          //   指向的单节产物 → 本体 INV2 当场拦截（宪法立功）。本体铁律：ppt_outline
          //   落库必须按节，聚合只活在内存/bundle 层——所以聚合保存拆成每节写回各自产物。
          const _lnGroups = new Map();
          (Array.isArray(payload.pptPages) ? payload.pptPages : []).forEach((p, i) => {
            const ln = Number(p && p._lessonNumber) || 0;
            if (ln > 0) {
              if (!_lnGroups.has(ln)) _lnGroups.set(ln, []);
              _lnGroups.get(ln).push(i);
            }
          });
          let outlineArtifact;
          // size===1（页面全是同一节）同样按节写回——refKey 指针可能指向别节产物，整包写它就是污染
          if (_saveLessonNo === 0 && _lnGroups.size >= 1) {
            const existingByLn = new Map();
            (await db.listArtifacts({ notebookId, type: 'ppt_outline', stage: 'ppt' }) || [])
              .filter((a) => a.status !== 'deleted' && Number(a.metadata?.lessonNumber) > 0)
              .sort((a, b) => Number(a.id) - Number(b.id))
              .forEach((a) => existingByLn.set(Number(a.metadata.lessonNumber), a));
            const splitArtifacts = [];
            for (const [ln, idxs] of [..._lnGroups.entries()].sort((a, b) => a[0] - b[0])) {
              const ex = existingByLn.get(ln);
              const lessonPages = idxs.map((idx, i) => ({ ...normalized.pptPages[idx], pageNumber: i + 1 }));
              // 2026-08-20 污染回写防线：某节分组页数超单节上限 = 该节存量本身是历史污染
              //   （聚合读侧忠实打了标签），拆分写回不能把污染再写回去——跳过该组并响亮告警，
              //   其余健康节正常写回。老师在①重新生成该节文本即可覆盖清洗。
              if (lessonPages.length > 40) {
                console.error(`[v2:savePptStage] ⛔ 第${ln}节分组 ${lessonPages.length} 页超单节上限——疑似历史污染标签回写，已跳过该节（请在①重新生成第${ln}节文本覆盖清洗）`);
                continue;
              }
              const keepConfirmed = Boolean(ex?.confirmed && !ex?.dirty
                && require('../services/ppt-page-writeback.service').pptPagesContentEqual(lessonPages, ex.content && (ex.content.pptPages || ex.content.pages)));
              splitArtifacts.push(await upsertStageArtifact(notebookId, {
                refKey: '',                       // 不动 currentArtifactRefs（避免指针被最后一节劫持）
                lessonNumber: ln,
                type: 'ppt_outline',
                stage: 'ppt',
                title: `${notebook.name || '课程'}-第${ln}节-PPT页级框架`,
                // lessonContext/metadata 保留各节现状——聚合保存只更新页面（配图路径等），不冲掉节课信息
                content: { ...normalized, pptPages: lessonPages, lessonContext: ex?.content?.lessonContext || null },
                format: 'json',
                status: keepConfirmed ? 'confirmed' : 'edited',
                confirmed: keepConfirmed,
                previewText: normalized.pptOutline.slice(0, 120),
                quality,
                reviewReasons: quality.reviewReasons,
                userInitiated,
                metadata: { ...(ex?.metadata || {}), lessonNumber: ln },
              }));
            }
            if (!splitArtifacts.length) {
              throw new Error('聚合保存的所有节分组都超过单节页数上限（疑似全库污染）——请先在①重新生成各节文本后重试');
            }
            outlineArtifact = splitArtifacts[splitArtifacts.length - 1];
            console.log(`[v2:savePptStage] 聚合视图按节拆分写回：${payload.pptPages.length} 页 → ${splitArtifacts.length} 节各自产物`);
          } else {
            // 2026-10-02 老师拍板 3A：库里本节已确认、这次来的页内容没变（导出前的保存）→ 不降级确认状态
            let _keepConfirmed = false;
            let _existingPptMetadata = {};
            let _existingPptArtifact = null;
            if (_saveLessonNo > 0) {
              try {
                const wb = require('../services/ppt-page-writeback.service');
                const ex = await wb.outlineFor(db, notebookId, _saveLessonNo);
                _existingPptArtifact = ex;
                _existingPptMetadata = ex?.metadata || {};
                _keepConfirmed = !batchScope && Boolean(ex && ex.confirmed && !ex.dirty && wb.pptPagesContentEqual(normalized.pptPages, ex.content && (ex.content.pptPages || ex.content.pages)));
                if (_keepConfirmed) console.log(`[v2:savePptStage] 第${_saveLessonNo}节内容未改 → 保留已确认状态（导出前保存不再取消确认）`);
              } catch (e) { console.warn('[v2:savePptStage] 确认状态比对失败（按编辑过处理）：' + e.message); }
            }
            if(batchScope?.artifactId) previousPptSnapshot=await require('../services/ppt-batch-history.service').preservePptBatchHistory({db,notebook,artifact:_existingPptArtifact,scope:batchScope});
            outlineArtifact = await upsertStageArtifact(notebookId, {
              refKey: 'pptOutlineId',
              ...(batchScope?{pptBatchScope:batchScope,parentArtifactId:batchScope.designId,sourceArtifactIds:[batchScope.designId],
                sourceRefs:[{kind:'artifact',ref:String(batchScope.designId),label:`第${_saveLessonNo}节本次采用的教学设计`}]}:{}),
              lessonNumber: _saveLessonNo,
              type: 'ppt_outline',
              stage: 'ppt',
              title: _saveLessonNo > 0
                ? `${notebook.name || '课程'}-第${_saveLessonNo}节-PPT页级框架`
                : `${notebook.name || '课程'}-PPT页级框架`,
              content: normalized,
              format: 'json',
              status: _keepConfirmed ? 'confirmed' : (quality.reviewNeeded ? 'review_needed' : (await db.getLatestArtifact(notebookId, 'ppt_outline', 'ppt') ? 'edited' : 'generated')),
              confirmed: _keepConfirmed,
              previewText: normalized.pptOutline.slice(0, 120),
              quality,
              reviewReasons: quality.reviewReasons,
              userInitiated,  // Phase-6 M2.2
              // 2026-05-17 v4.2.0：节课信息持久化到 metadata（供 confirmPpt 学时验证 fallback）
              metadata: _lcPayload && (_lcPayload.lessonNumber || _totalH > 0) ? {
                ..._existingPptMetadata,
                ...(previousPptSnapshot?{previousPptSnapshot}:{}),
                lessonNumber: _lcPayload.lessonNumber || 0,
                topic: _lcPayload.topic || '',
                chapter: _lcPayload.chapter || '',
                theoryHours: _theoryH,
                practiceHours: _practiceH,
                totalHours: _totalH,
                designId: batchScope?.designId || _existingPptMetadata.designId || _existingPptMetadata.lessonContext?.designId || _lcPayload.designId || null,
                lessonId: _existingPptMetadata.lessonId || _lcPayload.lessonId || null,
                lessonContext: { ...(_existingPptMetadata.lessonContext || {}), ..._lcPayload,
                  designId: batchScope?.designId || _existingPptMetadata.designId || _existingPptMetadata.lessonContext?.designId || _lcPayload.designId || null },
              } : undefined,
            });
          }
          const pageArtifacts = await upsertPptPageImageArtifacts(notebookId, normalized.pptPages, {
            status: 'edited',
            confirmed: false,
            lessonNumber: _saveLessonNo,
            parentArtifactId: outlineArtifact.id,
            sourceArtifactIds: [outlineArtifact.id]
          });

          await patchCourseProject(notebookId, {
            dirty: true,
            dirtyReason: 'v2-ppt-saved',
            dirtyAt: new Date().toISOString()
          });

          return {
            output: { pageCount: normalized.pptPages.length },
            warnings: quality.warnings,
            outputArtifactIds: [outlineArtifact?.id, ...pageArtifacts.map((item) => item?.id)].filter(Boolean),
            metadata: { quality },
            value: {
              success: true,
              data: await attachRuntimeMeta(await buildPptStageBundle(notebookId), notebookId, 'ppt', quality),
              artifacts: { pptOutline: outlineArtifact, pageImages: pageArtifacts },
              ...(previousPptSnapshot?{historySnapshot:previousPptSnapshot}:{}),
              quality
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    confirmPptStage(payload = {}) {
      const userInitiated = payload._userInitiated === true;  // Phase-6 M2.2
      const userForceAccept = payload.userForceAccept === true;  // Phase-6 M3.2
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'ppt',
          action: 'confirm',
          summary: userForceAccept ? '确认 PPT 阶段（用户强制接受）' : '确认 PPT 阶段'
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          // 2026-08-10（老师实测「确认 PPT 阶段失败：Notebook not found」）：报错必须带上下文
          //   ——裸 not found 没法排障；带上收到的 id 一眼看出是"陈旧 id"还是"库读不到"
          if (!notebook) throw new Error(`Notebook not found（收到 notebookId=${payload.notebookId}，请切换课程后重试；若反复出现请反馈）`);
          let saved;
          if (payload.savedLessonNumber != null) {
            saved = await require('../services/saved-lesson-ppt.service').prepareLessonConfirmation(db, notebookId, payload.savedLessonNumber);
            // The teacher reviewed stored pages. Never write browser snapshots over adopted artwork.
            payload = {notebookId, ...saved.outline.content, lessonContext:saved.lessonContext, pptPages:saved.pages};
            delete payload.externalReferences;
          }
          const normalized = normalizePptStagePayload(payload);
          if (!saved) await keepServerImagesOnSave(payload, normalized, 'confirmPptStage');   // 2026-10-01 与 save 同一保护（页面确认也带着内存里的旧页）
          // 2026-08-08 外部参考持久化（与 save 同规则），产物内容不重复携带
          if (Array.isArray(normalized.externalReferences)) {
            await require('../services/course-reference-write.service').saveCourseReferences(db, notebookId, { pptExternalReferences: normalized.externalReferences });
          }
          // F61：confirm 路径同样持久化 styleMode/imageStylePreset（与 save 同规则）
          try {
            const wfPatch = {};
            // 2026-09-29：模式写入走单一规则（老师显式切换带 explicit 标记；随整页保存的当前值不覆盖老师的显式选择）
            Object.assign(wfPatch, require('../../shared/teaching-mode').pptStyleModePatch(payload, typeof db.getWorkflowState === 'function' ? await db.getWorkflowState(notebookId) : null));
            if (typeof payload.imageStylePreset === 'string' && payload.imageStylePreset) wfPatch.pptImageStylePreset = payload.imageStylePreset;
            if (Object.keys(wfPatch).length) await db.upsertWorkflowState(notebookId, wfPatch);
          } catch (e) { console.warn('[confirmPptStage] styleMode 持久化失败：' + e.message); }
          delete normalized.externalReferences;
          // 2026-05-16 v4.1.4 真 P2 修复：PPT 阶段已经按 per-lesson 模式生成（3-4 学时单节课）
          //   但 confirm 校验仍用 notebook.totalHours = 36 → 误判"页数严重不足"
          //   修法：优先用 payload 里的 lessonContext.totalHours（节课学时）
          //   兜底用 notebook.totalHours（兼容整门课模式的旧数据）
          // 2026-05-17 v4.2.0 加固：payload 没传 lessonContext 时（如老师重启 Electron 后直接点确认），
          //   从 db 最新 ppt_outline / design_doc artifact 的 metadata 反推节课学时
          let lessonHours = Number(payload?.lessonContext?.totalHours) || 0;
          let fallbackSource = '';
          if (lessonHours === 0) {
            // 兜底 1：会话上下文 activeDesignArtifactId
            const session = typeof db.getSessionContext === 'function' ? await db.getSessionContext(notebookId) : null;
            const designId = session?.activeDesignArtifactId;
            const designArt = designId && typeof db.getArtifactById === 'function' ? await db.getArtifactById(designId) : null;
            const dlm = designArt?.metadata || {};
            const dh = (Number(dlm.theoryHours) || 0) + (Number(dlm.practiceHours) || 0);
            if (dh > 0) { lessonHours = dh; fallbackSource = `session.activeDesign #${designId}`; }
          }
          if (lessonHours === 0) {
            // 兜底 2：最新 ppt_outline artifact 的 metadata.lessonContext
            const latest = typeof db.getLatestArtifact === 'function' ? await db.getLatestArtifact(notebookId, 'ppt_outline', 'ppt') : null;
            const meta = latest?.metadata || {};
            const ph = Number(meta.lessonContext?.totalHours) || ((Number(meta.theoryHours) || 0) + (Number(meta.practiceHours) || 0));
            if (ph > 0) { lessonHours = ph; fallbackSource = `latest ppt_outline #${latest?.id}`; }
          }
          // 2026-06-07：解析本节 lessonNumber（批量按节持久化用——避免多节 PPT 互相覆盖）
          let confirmLessonNumber = Number(payload?.lessonContext?.lessonNumber) || 0;
          if (confirmLessonNumber === 0) {
            const session = typeof db.getSessionContext === 'function' ? await db.getSessionContext(notebookId) : null;
            const designId = session?.activeDesignArtifactId;
            const designArt = designId && typeof db.getArtifactById === 'function' ? await db.getArtifactById(designId) : null;
            confirmLessonNumber = Number(designArt?.metadata?.lessonNumber) || 0;
          }
          // ══════════════════════════════════════════════════════════════════
          // 2026-08-08 反污染收口（老师实测事故）：聚合视图下点「确认/导出」时，
          //   payload.pptPages 是**全课程聚合数组**（bundle 逐页带 _lessonNumber 标签），
          //   不过滤就整个写进"当前节"的产物——老师的第 3 节因此变成 89 页，
          //   再聚合导出成 163 页巨型 PPT、配图"看起来全丢"。
          //   规则：确认目标是某一节 && 页面带节次标签 → 只保留本节的页。
          //   （批量路径传的是刚生成的裸页无标签，不受影响；旧整门课模式无标签，同样放行）
          // ══════════════════════════════════════════════════════════════════
          //   注意：normalizePptPage 是白名单重建、会洗掉 _lessonNumber 标签，
          //   所以按**原始 payload** 的标签做同序索引映射（normalize 是 map，保序保长）。
          if (confirmLessonNumber > 0 && Array.isArray(payload.pptPages) && payload.pptPages.length) {
            const hasTags = payload.pptPages.some((p) => Number(p && p._lessonNumber) > 0);
            if (hasTags) {
              const ownIdx = [];
              payload.pptPages.forEach((p, i) => {
                if (Number(p && p._lessonNumber) === confirmLessonNumber) ownIdx.push(i);
              });
              // ══ 2026-08-14 边界洞封堵（老师实测事故：第5/7节 65→130→260 页滚雪球）══
              //   旧条件 `ownIdx.length && …` 在**命中 0 页**时静默放行——老师被自动跳进
              //   未生成课件的空节后点确认，全课聚合整包写进该空节并逐次翻倍。
              //   0 命中 = 这节根本没有可确认的内容，必须拒绝，绝不静默写入。
              if (ownIdx.length === 0) {
                throw new Error(`第 ${confirmLessonNumber} 节没有属于本节的页面可确认（当前载入的是其他节的聚合数据）。`
                  + `若该节还没生成课件，请先到「①备料与批量」生成；`
                  + `若你想确认的是别的节，请在「②选目标节」切回后再点确认。`);
              }
              if (ownIdx.length < payload.pptPages.length) {
                console.log(`[v2:confirmPptStage] 反污染过滤：payload ${payload.pptPages.length} 页 → 第${confirmLessonNumber}节 ${ownIdx.length} 页`);
                // 页号重排回 1..N（聚合序号如 56-66 不该进单节产物）；id/pageKey 保持稳定，配图回贴不受影响
                normalized.pptPages = ownIdx.map((idx, i) => ({ ...normalized.pptPages[idx], pageNumber: i + 1 }));
              }
            }
          }
          // ══════════════════════════════════════════════════════════════════
          // 2026-08-10 Sprint C11（审计 L-1）：统一自愈带——确定性可修复的缺陷在
          //   门禁**之前**修复，且所有确认路径（单节/批量/导出前自动确认）共用这
          //   一个收口点。此前导出链路自愈、批量链路判死的"双标"（第3节连败事故）
          //   从机制上绝育：AI 偶发漏写 imagePrompt → 这里确定性补写，不再靠上游各自兜。
          // ══════════════════════════════════════════════════════════════════
          if (typeof ensurePptImagePromptForPage === 'function' && Array.isArray(normalized.pptPages)) {
            let repaired = 0;
            normalized.pptPages = normalized.pptPages.map((p) => {
              if (!p || !p.needImage || String(p.imagePrompt || '').trim().length >= 15) return p;
              repaired += 1;
              return ensurePptImagePromptForPage(p, {
                courseName: notebook.name || '课程',
                template: referenceTheme.templateFromTheme(normalized.courseTheme || p.courseTheme),
                imageAspect: p.imageAspect || '16:9',
                imageQuality: p.imageQuality || normalized.imageQuality || 'medium',
              });
            });
            if (repaired) console.log(`[v2:confirmPptStage] 自愈带：确定性补写 ${repaired} 页缺失的插图提示词（门禁前修复）`);
          }
          const validationTotalHours = lessonHours > 0
            ? lessonHours
            : (Number(notebook.totalHours) || 1);
          if (lessonHours > 0) {
            console.log(`[v2:confirmPptStage] 按节课模式校验：${lessonHours} 学时${fallbackSource ? ` (兜底自 ${fallbackSource})` : ' (来自 payload.lessonContext)'}（不是整门课的 ${notebook.totalHours}）`);
          } else {
            console.warn(`[v2:confirmPptStage] ⚠ 无 lessonContext 且无 design/ppt artifact 兜底，回退用整门课 ${notebook.totalHours} 学时验证（可能触发"页数严重不足"误报）`);
          }
          const quality = validatePptStage(normalized, {
            requirePages: true,
            totalHours: validationTotalHours,
          });
          // Phase-6 M3.2：用 conflict-policy 裁决
          const conflictDecision = resolveConflict(CONFLICT_TYPE.QUALITY_VS_USER_ACCEPT, {
            quality, userForceAccept,
          });
          if (conflictDecision.blocksAgent) {
            throw new Error(quality.errors.join('; '));
          }
          const pptForceAccepted = !quality.valid && userForceAccept;

          // Confirmation preserves the recorded generation source; it must not
          // silently relabel an old outline as generated from the active design.
          const confirmedPptBefore = confirmLessonNumber > 0
            ? await require('../services/ppt-page-writeback.service').outlineFor(db, notebookId, confirmLessonNumber)
            : null;
          const confirmedPptMetadata = confirmedPptBefore?.metadata || {};
          const reviewedPptScope = payload.reviewedPptScope;
          const confirmedPages = saved ? saved.pages.map((page,index)=>{
            const {_lessonNumber,...stored}=page;
            return {...stored,...normalized.pptPages[index]};
          }) : normalized.pptPages;
          const mediaReadback=require('../export/ppt-media-readback');
          const confirmedMedia=confirmLessonNumber>0 ? await mediaReadback.snapshot(confirmedPages,confirmLessonNumber) : null;
          if(saved)await mediaReadback.checkSnapshot(saved.pages,confirmedMedia);

          const outlineArtifact = await upsertStageArtifact(notebookId, {
            refKey: 'pptOutlineId',
            ...(saved ? {savedOutline:saved.outline} : {}),
            ...(reviewedPptScope ? { pptBatchScope: { ...reviewedPptScope, confirmOnly: true } } : {}),
            // 2026-06-07：按节持久化——传 lessonNumber 后，每节得各自的 ppt_outline，
            //   批量给 N 节生成不再互相覆盖（修"批量 3 个 PPT 零完成痕迹"）。
            lessonNumber: confirmLessonNumber,
            type: 'ppt_outline',
            stage: 'ppt',
            title: confirmLessonNumber > 0
              ? `${notebook.name || '课程'}-第${confirmLessonNumber}节-PPT页级框架`
              : `${notebook.name || '课程'}-PPT页级框架`,
            content: saved ? {...saved.outline.content, ...normalized, pptPages: confirmedPages} : normalized,
            format: 'json',
            status: 'confirmed',
            confirmed: true,
            previewText: normalized.pptOutline.slice(0, 120),
            // 携带本节元信息（学时/节次），供下游按节取源 + 重启后兜底
            metadata: confirmLessonNumber > 0
              ? { ...confirmedPptMetadata, confirmedMedia, lessonNumber: confirmLessonNumber,
                  lessonContext: { ...(confirmedPptMetadata.lessonContext || {}),
                    ...(payload?.lessonContext || { lessonNumber: confirmLessonNumber, totalHours: lessonHours }),
                    designId: confirmedPptMetadata.designId || confirmedPptMetadata.lessonContext?.designId || null } }
              : undefined,
            quality,
            reviewReasons: quality.reviewReasons,
            userInitiated  // Phase-6 M2.2
          });
          const pageArtifacts = await upsertPptPageImageArtifacts(notebookId, normalized.pptPages, {
            status: 'confirmed',
            confirmed: true,
            // 2026-08-08 节次透传：确认路径此前不带节次，会把生成时写好的节次抹掉（跨节串图根因之一）
            lessonNumber: confirmLessonNumber,
            parentArtifactId: outlineArtifact.id,
            sourceArtifactIds: [outlineArtifact.id]
          });
          await db.upsertWorkflowState(notebookId, {
            currentArtifactRefs: {
              pptOutlineId: outlineArtifact.id
            }
          });
          // v4.3.3 Codex #2：新流程 ppt → lecture（不再 ppt → video）
          await syncWorkflowStageAvailability?.(notebookId, { preferredStage: 'ppt' });   // 2026-08-08 单节确认只解锁不跳转
          // 2026-08-08 确认即归档：课件成品自动写进 03-教学课件（失败不阻断确认）
          try {
            const { archiveConfirmedArtifact } = require('../services/auto-archive.service');
            archiveConfirmedArtifact({ db, notebookId, stage: 'ppt', artifactId: outlineArtifact.id })
              .catch((e) => console.warn('[auto-archive] ppt 异步失败：' + e.message));
          } catch (e) { console.warn('[auto-archive] ppt 触发失败：' + e.message); }
          // v4.3.3 Codex #5：上游 ppt 改 → 下游 lecture/quiz/homework/video/report 全标 dirty
          if (typeof db.markDownstreamDirty === 'function') {
            try { await db.markDownstreamDirty(notebookId, 'ppt', 'ppt-confirmed', require('../services/lesson-evidence-graph.service').scopeFor(outlineArtifact)); } catch (_) {}
          }
          await patchCourseProject(notebookId, {
            dirty: false,
            dirtyReason: 'ppt-confirmed',
            dirtyAt: new Date().toISOString()
          });

          // Phase-6 M3.2：强制接受时附加警告 + 审计标记
          const finalWarnings = pptForceAccepted
            ? [...(quality.warnings || []), `[force-accepted] 用户在质量未达标的情况下强制接受：${quality.errors.join('；')}`]
            : (quality.warnings || []);

          return {
            // v4.3.3 Codex Round 3 #2：ppt 后下游是 lecture（不再是 video 老顺序）
            output: { unlockedStage: 'lecture', pageCount: normalized.pptPages.length, forceAccepted: pptForceAccepted },
            warnings: finalWarnings,
            outputArtifactIds: [outlineArtifact?.id, ...pageArtifacts.map((item) => item?.id)].filter(Boolean),
            metadata: { quality, forceAccepted: pptForceAccepted },
            value: {
              success: true,
              data: await attachRuntimeMeta(await buildPptStageBundle(notebookId), notebookId, 'ppt', quality),
              artifacts: { pptOutline: outlineArtifact, pageImages: pageArtifacts },
              quality,
              forceAccepted: pptForceAccepted,
              warnings: finalWarnings
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    generatePptPageCandidates(payload = {}) {
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'ppt',
          action: 'generate-candidates',
          summary: '生成 PPT 页候选图'
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          if (!notebook) throw new Error('Notebook not found');
          const gate=require('../services/lesson-visual-review-save');
          if (!payload[gate.claimedGalleryOrder]) {
            const requested=payload.page || {};
            const ln=Number(payload.lessonNumber || requested._lessonNumber || requested.lessonNumber);
            const [current]=await gate.gateStoredPages(db,notebookId,[{...requested,...(ln ? {_lessonNumber:ln}: {})}],{singleRedraw:true});
            if (!current) throw new Error('本页已选不配图，请先修改并确认本页方案');
            payload={...payload,page:current};
          }
          const requestedLesson = Number(payload.lessonNumber || payload.page?._lessonNumber || payload.page?.lessonNumber);
          const outlineArtifact = requestedLesson
            ? require('../services/course-scene-plan.service').activeOutlines(await db.listArtifacts({notebookId,type:'ppt_outline',stage:'ppt'})).get(requestedLesson)
            : await resolveArtifactByRefOrLatest(notebookId, 'pptOutlineId', 'ppt_outline', 'ppt');
          if (requestedLesson && !outlineArtifact) throw Error(`第${requestedLesson}节缺少可用的课件版本，请重新打开课件。`);
          const imgLessonNumber = requestedLesson || Number(outlineArtifact?.metadata?.lessonNumber) || 0;
          const rawPage = normalizePptPage(payload.page || {}, 0);
          const visualIssue = require('../../shared/ppt-visual-review').generationIssue(rawPage);
          if (visualIssue) throw new Error(visualIssue);
          if (rawPage.visualReview?.worldFingerprint && typeof db.getWorkflowState === 'function') {
            const world = (await db.getWorkflowState(notebookId))?.visualWorld || {anchors:[],mode:'auto'};
            if (require('../services/visual-world.service').worldFingerprint(world) !== rawPage.visualReview.worldFingerprint) throw new Error('视觉世界已更新，请重新打开配图预检核对来源');
          }
          let page = rawPage;
          if (!page.id) throw new Error('page.id is required');
          if (!page.needImage) throw new Error('Current page does not require image');

          const refWorkflow = await db.getWorkflowState(notebookId);
          const savedRefs = refWorkflow?.pptExternalReferences || [];
          const creativeRef = savedRefs.find(r => r?.purpose === 'imageStyle' && r.imageUse !== 'flowchart' && r.confirmed);
          const flowRef = savedRefs.find(r => r?.purpose === 'imageStyle' && r.imageUse === 'flowchart' && r.confirmed);
          const courseTheme = referenceTheme.requireTheme(referenceTheme.resolveReferenceTheme(savedRefs));
          const templateKey = 'reference';
          const template = referenceTheme.templateFromTheme(courseTheme);
          const courseName = String(payload.courseName || notebook.name || '课程');
          if (typeof ensurePptImagePromptForPage === 'function') {
            page = ensurePptImagePromptForPage(rawPage, {
              courseName,
              template,
              imageAspect: rawPage.imageAspect || '16:9',
              imageQuality: rawPage.imageQuality || 'low'
            });
          }
          const galleryCandidate = payload.courseGalleryCandidate === true;
          const taskId = getPptPageTaskId(notebookId, galleryCandidate ? `lesson-${Number(payload.lessonNumber)}:${page.id}` : page.id);

          let referenceImage = null;
          // 2026-08-11 参考回执：本次生成到底用了哪张参考（page/global/none），随返回值给前端
          let referenceUsed = { scope: 'none', name: '' };
          // 2026-08-14 内容泄漏硬开关：老师勾选"本页不用参考图"→ 彻底不带 image 参数
          //   （风格文字指令仍生效）——文字隔离指令是概率性的，机制开关是确定性的
          if (page.disableRefImage) {
            console.log('[image-gen] 本页已禁用参考图（老师勾选，防内容泄漏）——纯文生图+风格文字');
          } else try {
            const fsRef = require('fs');
            const pathRef = require('path');
            // 2026-08-11 方案A（老师拍板）：页级参考图优先——只影响本页；无页级才回落全局
            const pageRefPath = String(page.referenceImagePath || '').trim();
            if (pageRefPath && fsRef.existsSync(pageRefPath)) {
              referenceImage = { filePath: pageRefPath };
              referenceUsed = { scope: 'page', name: String(page.referenceImageName || pathRef.basename(pageRefPath)) };
              console.log('[image-gen] 本页参考图启用（优先于整门课参考）：' + pageRefPath);
            } else {
              if (pageRefPath) console.warn('[image-gen] 本页参考图路径存在但文件缺失，回落全局参考：' + pageRefPath);
              // 2026-09-27 台账 C4（老师拍板「两个都做」之 a）：整门课的「配图风格参考」不再作为图生图输入——
              //   原来每页都把整张参考图递给画图模型、只靠一句"不要搬人物"隔离（概率性），人物设定图里的角色就此画进了课件封底。
              //   现在全课风格只走文字风格指令（解读得到的 directive，确定性）；老师给某一页指定的页级参考图仍按上面的分支带图。
              if (creativeRef) {
                referenceUsed = { scope: 'global-text', name: creativeRef.filename || '' };
                console.log('[image-gen] 配图风格参考已确认：只用文字风格指令，不把参考图交给画图模型（防主体泄漏，2026-09-27）');
              }
            }
          } catch (refErr) { console.warn('[image-gen] 参考图解析失败(不阻断)：' + refErr.message); }

          // 2026-08-11 文图双注入：页级参考启用时，风格文字指令换成**页级参考的解读**——
          //   否则全局参考的文字指令（如"朋克涂鸦"）会和页级参考图（如"白底手绘"）打架。
          //   页级无解读文字时传空：纯图参考，不让全局文字污染。
          const effectiveImageStyle = referenceUsed.scope === 'page'
            ? String(page.referenceImageDirective || '').trim()
            : String(creativeRef?.imageStyleDirective || '').trim();

          const imageTextContext = { school: String(notebook.school || ''), courseNames: [String(notebook.name || ''), courseName], personRule: require('../../shared/teaching-mode').imagePersonRuleOf(notebook) || '' };   // 2026-10-02 人物规则按受众（FDE 成年人不画小学生）
          const promptLocked = buildPptLockedPrompt({
            courseName,
            page,
            template,
            aspect: page.imageAspect || '16:9',
            quality: page.imageQuality || 'low',
            customRequirements: String(page.imagePrompt || '').trim(),
            // 2026-06：配图借鉴 directive 注入（2026-08-11 起页级参考优先替换）
            globalImageStyle: effectiveImageStyle,
            textContext: imageTextContext   // 2026-10-01 出图前消毒：课程名 / 学校名从课程信息取
          });
          // 2026-08-10 图生图（老师批准）：老师确认的「配图风格参考」若已落盘原件，
          //   直接作为 seedream 参考图传入（比文字转述的风格指令保真得多）。
          //   服务端单一卡点：单页/批量/pipeline 所有路径自动生效，无需各自传参。
          // F66（2026-08-27 老师拍板降本）：候选数 3 → 1。实测账单里配图占 99.5% 的 AI
          //   成本，而每张成品图跑 3 个候选＝同一张图的钱花 3 遍（¥0.25×3）。降为 1 后
          //   每套课 ¥31→¥11、每老师每月 15 套 ¥465→¥165，磁盘同步降 2/3。
          //   代价：失去"3 选 1"的乱码/构图兜底——由预检面板（提示词先过目）+ 单页重做
          //   （¥0.25/张）承接。想调回：把下面 slice(0, N) 的 N 改大即可（最多 3）。
          //   环境变量 YUKE_IMAGE_CANDIDATES 可临时覆盖（1-3），便于 A/B 不改代码。
          const _CAND_N = galleryCandidate ? 1 : Math.min(3, Math.max(1, Number(process.env.YUKE_IMAGE_CANDIDATES) || 1));
          const variantHints = [
            '【候选A】构图变体：左侧主体 + 右侧留白。',
            '【候选B】构图变体：中轴平衡 + 前景元素聚焦。',
            '【候选C】构图变体：右侧主体 + 左侧留白。'
          ].slice(0, _CAND_N);
          const successResults = [];
          const failed = [];

          // 吕老师视频0506 根治：内容图（有结构化 diagram 数据）→ 代码渲染清晰中文，跳过文生图（seedream）
          // 2026-08-10 例外（老师反馈「表格页编辑提示词却生成不出新配图」）：单页按钮显式带
          //   respectImagePrompt 且老师框里有提示词 → 尊重老师意图走文生图。批量路径无此标志，防线不动。
          const teacherWantsT2i = payload.respectImagePrompt === true
            && Boolean(String((payload.page || {}).imagePrompt || '').trim());
          // 2026-10-01 接通离屏渲染（老师拍板 A）：走不走代码渲染只问唯一判定入口 diagramRenderDecision
          //   （合法 diagram 且版式不是 image-bleed 全幅实景）；不渲染 / 渲染失败都说清原因再回落文生图，不静默。
          const diagramPlan = diagramRenderDecision(page);
          if (page.visualReview?.route === 'diagram' && (!diagramPlan.render || typeof imageGeneratorService.renderDiagram !== 'function')) {
            throw new Error('本页已确认为代码图，请检查结构数据或渲染服务后再试。');
          }
          const pTag = `P${page.pageNumber || '?'}「${page.title || ''}」`;
          if (teacherWantsT2i && diagramPlan.render) {
            console.log('[image-gen] 本页为内容图（diagram），但老师手写了图片提示词——按老师意图走文生图');
          } else if (!diagramPlan.render && diagramPlan.reason) {
            console.log(`[image-gen] ${pTag} ${diagramPlan.reason} → 文生图`);
          }
          if (!teacherWantsT2i && diagramPlan.render && typeof imageGeneratorService.renderDiagram === 'function') {
            try {
              const rendered = await imageGeneratorService.renderDiagram({
                diagram: page.diagram, courseTheme, renderHtmlToPngBuffer, flowStyle: flowRef?.flowStyle, notebookId, taskId, sceneType: 'ppt'
              });
              if (!rendered || !rendered.imagePath) throw new Error(`渲染出的 PNG 没有落盘${rendered && rendered.downloadError ? '：' + rendered.downloadError : ''}`);
              const version = await imageVersionService.createImageVersion(rendered.taskId, rendered.promptFinal, {
                model: rendered.model, sceneType: rendered.sceneType, imagePath: rendered.imagePath,
                imageUrl: rendered.imageUrl, resourceId: rendered.resourceId, status: 'generated'
              });
              if (rendered.resourceId) {
                try { await db.addResourceTags(rendered.resourceId, [`课程:${courseName}`, `页面:P${page.pageNumber || ''}-${page.title || ''}`, `页型:${page.pageType || ''}`, '阶段:ppt', '用途:内容图(代码渲染)']); } catch {}
              }
              referenceUsed = flowRef && ['flowchart','flow','process','timeline'].includes(String(page.diagram?.diagramType).toLowerCase())
                ? {scope:'flowchart', name:flowRef.filename, directive:require('../../shared/image-reference').describeFlow(flowRef.flowStyle)}
                : {scope:'none', name:''};
              successResults.push({ ...rendered, version });
            } catch (error) {
              const why = getErrorMessage(error);
              console.warn(`[image-gen] ${pTag} 内容图代码渲染失败，回落文生图：${why}`);
              if (page.visualReview?.version === 1 || (flowRef && ['flowchart','flow','process','timeline'].includes(String(page.diagram?.diagramType).toLowerCase()))) throw new Error(`代码图渲染失败，未调用生图模型：${why}`);
              failed.push(`内容图渲染失败（已回落文生图）：${why}`);
            }
          }

          // 2026-08-25 F14：方舟输入预审打回（sensitive information 400）的识别——
          //   预审是文本级确定性判定，同一提示词重试必然同判。实测二分：普通词组合
          //   （如"羊绒工厂＋生产车间"同现）就会被 ML 语义审核误判，删词法不可靠。
          const isSensitiveBlock = (msg) => /sensitive information/i.test(String(msg || ''));
          let promptBlockedFallback = false;
          let usedLockedPrompt = promptLocked;   // 2026-10-02 图内文字检测：重画沿用这张图实际用的提示词
          const runCandidateLoop = async (lockedPrompt, tag) => {
            for (let i = 0; i < variantHints.length; i += 1) {
              try {
                const generated = await imageGeneratorService.generateImage({
                  promptFinal: `${lockedPrompt}\n${variantHints[i]}`,
                  model: PPT_FIXED_IMAGE_MODEL,
                  sceneType: 'generic',
                  notebookId,
                  taskId,
                  size: payload.size || '2560x1440',
                  referenceImage   // 2026-08-10 图生图：无参考时为 null，服务层自动忽略
                });
                const version = await imageVersionService.createImageVersion(generated.taskId, generated.promptFinal, {
                  model: generated.model,
                  sceneType: generated.sceneType,
                  imagePath: generated.imagePath,
                  imageUrl: generated.imageUrl,
                  resourceId: generated.resourceId,
                  status: 'generated'
                });
                // 给生成的图片追加结构化标签
                if (generated.resourceId) {
                  try {
                    await db.addResourceTags(generated.resourceId, [
                      `课程:${courseName}`,
                      `页面:P${page.pageNumber || ''}-${page.title || ''}`,
                      `页型:${page.pageType || ''}`,
                      `阶段:ppt`,
                      `用途:PPT插图`
                    ]);
                  } catch {}
                }
                successResults.push({ ...generated, version });
              } catch (error) {
                const msg = getErrorMessage(error);
                failed.push(`${tag}候选${i + 1}失败：${msg}`);
                // F14 ①：预审打回后剩余变体必然同判——立即止损，不再连打
                if (isSensitiveBlock(msg)) break;
              }
            }
          };

          // 仅当不是内容图（无渲染结果）才走文生图候选（实景插图）
          if (!successResults.length) {
            if (page.visualReview?.version === 1 && require('../../shared/ppt-visual-review').routePage(page)==='diagram') throw new Error('代码图未能渲染，未调用生图模型');
            await runCandidateLoop(promptLocked, '');
            // F14 ②：老师自定义提示词被预审拦截 → 降级为页型默认场景重试一轮（提示词原文不动）
            const hadCustom = Boolean(String(page.imagePrompt || '').trim());
            if (!page.visualReview && !successResults.length && hadCustom && failed.some(isSensitiveBlock)) {
              console.warn(`[image-gen] P${page.pageNumber || '?'} 提示词被平台内容预审拦截，回退页型默认场景重试一次`);
              const fallbackLocked = buildPptLockedPrompt({
                courseName, page, template,
                aspect: page.imageAspect || '16:9',
                quality: page.imageQuality || 'low',
                customRequirements: '',
                globalImageStyle: effectiveImageStyle,
                textContext: imageTextContext
              });
              await runCandidateLoop(fallbackLocked, '兜底');
              if (successResults.length) { promptBlockedFallback = true; usedLockedPrompt = fallbackLocked; }
            }
          }

          if (!successResults.length) {
            // F14 ③：中文可行动报错——英文原文放最后
            if (failed.some(isSensitiveBlock)) {
              throw new Error(`本页配图提示词被 AI 平台内容审核拦截（常见于普通词组合被误判，如"工厂＋车间＋直播"同现）。请改写提示词措辞（换同义词、或删掉一两个场景词）后重试。技术详情：${failed.join('；')}`);
            }
            throw new Error(failed.join('；') || 'No image candidates generated');
          }

          // 簇A-2（Codex审计⑤）：候选选优替代"选最后一张"。
          //   默认：纯选择取构图A(第一张主构图)，零额外开销；
          //   payload.visionSelect===true：Vision 给每候选打分(乱码/水印/相关性)选最优，乱码一票否决。
          //   best-effort：任何失败都回退到原"最后一张"，绝不阻断生成。
          let selected = successResults[successResults.length - 1];
          try {
            const candSelector = require('../services/image-candidate-selector.service');
            let scores;
            if (payload.visionSelect === true) {
              const { ArkCourseClient } = require('../api/ark-course-client');
              scores = await candSelector.garbleScoreCandidates(successResults, { db, ArkClient: ArkCourseClient, fs: require('fs') });
            }
            const pick = candSelector.selectBestCandidate(successResults, scores);
            if (pick && pick.candidate) selected = pick.candidate;
            if (pick && pick.allGarbled) console.warn(`[v2:ppt候选选优] ⚠ P${page.pageNumber || '?'} 全部候选疑似乱码，已选最优但建议人工复核/重试`);
          } catch (e) {
            console.warn('[v2:ppt候选选优] 选优失败，回退默认候选：', e.message);
          }
          // 2026-10-02 老师拍板「要做」：出图后看图——画面里画出了字（WONT / Skill / 技能…）→ 带去字要求重画一次（唯一实现 image-text-check.service；
          //   只查文生图，代码渲染的流程图不查；best-effort，查不成就用原图，绝不阻断出图；YUKE_IMAGE_TEXT_CHECK=0 关闭）
          let textCheck = null;
          try {
            const itc = require('../services/image-text-check.service');
            if (itc.enabled() && !selected.isDiagram) {
              const visionAi = await itc.visionClientFor(db);
              const r = await itc.checkAndRedraw({
                selected,
                check: (img) => itc.checkImageForText(img && img.imagePath, { aiClient: visionAi }),
                redraw: async (hint) => { if (galleryCandidate) return null; const before = successResults.length; await runCandidateLoop(`${usedLockedPrompt}\n${hint}`, '去字重画'); return successResults[before] || null; },
              });
              selected = r.selected; textCheck = r.textCheck;
              if (textCheck.hadText) console.log(`[image-text-check] P${page.pageNumber || '?'} 图里画出了字「${textCheck.texts.join('、')}」→ ${textCheck.retried ? (textCheck.stillText ? `重画后仍有「${textCheck.textsAfter.join('、')}」` : '重画后干净') : '重画失败，用原图'}`);
              if (textCheck.stillText) failed.push(`图里仍有字：${(textCheck.textsAfter.length ? textCheck.textsAfter : textCheck.texts).join('、')}（建议改提示词后单页重画）`);
            }
          } catch (e) { console.warn('[image-text-check] 检测异常（用原图）：' + e.message); }
          // 配图重平衡B（2026-06-08）：抠图对象页 → 生图后去背景，得透明抠图（渲染层摆主题底色面板）。
          //   隔离进程跑(主进程不碰 @imgly)；best-effort：去背失败就用原图，绝不阻断生成。
          let cutoutImagePath = '';
          if (page.cutoutMode && selected.imagePath) {
            try {
              const path = require('path');
              const cutoutSvc = require('../services/cutout.service');
              const outPath = selected.imagePath.replace(/\.(png|jpe?g|webp)$/i, '') + '-cutout.png';
              const r = await cutoutSvc.removeBackgroundToFile(selected.imagePath, outPath, { timeoutMs: 90000 });
              if (r.ok) { cutoutImagePath = outPath; console.log(`[v2:ppt抠图] P${page.pageNumber || '?'} 去背景成功 → ${path.basename(outPath)}`); }
              else { console.warn(`[v2:ppt抠图] P${page.pageNumber || '?'} 去背景失败(用原图)：${r.error}`); }
            } catch (e) { console.warn('[v2:ppt抠图] 异常(用原图)：', e.message); }
          }
          const existing = await findPptPageImageArtifact(notebookId, page.id, imgLessonNumber);
          const imageArtifactPatch = {
            notebookId,
            type: 'ppt_page_image',
            stage: 'ppt',
            title: `PPT页图-第${page.pageNumber || 0}页-${page.title || '未命名页面'}`,
            content: {
              pageId: page.id,
              pageNumber: page.pageNumber,
              // 2026-06-10 修配图断链：存节次（页 id 跨节会撞，读侧靠 节次+页号 回贴）。
              //   2026-08-08：解析已前置为 imgLessonNumber（existing 查找也要用同一节次）
              lessonNumber: imgLessonNumber,
              title: page.title || '',
              summary: page.summary || '',
              imagePrompt: page.imagePrompt || '',
              imagePath: selected.imagePath || '',
              imageUrl: selected.imageUrl || '',
              // 配图重平衡B：抠图对象模式——透明抠图路径（渲染层优先用它摆主题底色面板）
              cutoutMode: Boolean(page.cutoutMode),
              cutoutImagePath: cutoutImagePath || '',
              imageModel: selected.model || PPT_FIXED_IMAGE_MODEL,
              imageProvider: selected.isDiagram ? '' : selected.provider || '',
              imageEndpointId: selected.isDiagram ? '' : selected.endpointId || '',
              imageSource: selected.isDiagram ? 'diagram' : '',
              taskId,
              candidateCount: successResults.length,
              selectedVersionId: selected.version?.id || null
            },
            format: 'json',
            status: 'generated',
            confirmed: false,
            storagePath: selected.imagePath || null,
            previewText: page.title || '',
            parentArtifactId: outlineArtifact?.id || null,
            sourceArtifactIds: outlineArtifact?.id ? [outlineArtifact.id] : []
          };
          // The gallery publishes the result to the exact source revision after generation.
          // An intermediate candidate must never become an image joined onto a newer page.
          const artifact = galleryCandidate ? null : existing?.id
            ? await updateTrackedArtifact(existing.id, imageArtifactPatch)
            : await createTrackedArtifact(notebookId, imageArtifactPatch);

          return {
            output: { pageId: page.id, candidateCount: successResults.length },
            warnings: failed,
            outputArtifactIds: artifact?.id ? [artifact.id] : [],
            metadata: { taskId, failedCount: failed.length },
            value: {
              success: true,
              data: {
                page: {
                  ...page,
                  imagePath: selected.imagePath || '',
                  imageUrl: selected.imageUrl || '',
                  // 配图重平衡B：透明抠图路径回传给前端 → 持久化到 outline page → 渲染层摆主题底色面板
                  cutoutMode: Boolean(page.cutoutMode),
                  cutoutImagePath: cutoutImagePath || '',
                  imageModel: selected.model || PPT_FIXED_IMAGE_MODEL,
                  imageProvider: selected.isDiagram ? '' : selected.provider || '',
                  imageEndpointId: selected.isDiagram ? '' : selected.endpointId || '',
                  // 2026-10-01 老师拍板 E：配图来源——diagram 代码渲染的流程图记 'diagram'（导出 / 合成图单独排版：标题条 + 整块流程图、不叠要点面板）；
                  //   文生图显式写 ''（前端按字段合并，删键盖不掉旧标记）
                  imageSource: selected.isDiagram ? 'diagram' : '',
                  // 2026-10-01 保存白名单现在保留合成图：出了新图 → 旧合成图（烤的是旧图）作废，由调用方重新合成后再写
                  //   （页面单页 / 批量都是先存新图、再合成、再存；合成失败时不能让旧合成图跟着新图落库）
                  compositeImagePath: '',
                },
                versions: await imageVersionService.listImageVersions(taskId),
                failed,
                // F14：老师提示词被预审拦截、本次用页型默认场景出的图（提示词原文未动）
                promptBlockedFallback,
                // 2026-10-02 图内文字检测结果：{ checked, hadText, texts, retried, stillText, textsAfter }（null = 没查）
                textCheck,
                taskId,
                artifact,
                // 2026-08-11 参考回执：'page'=本页参考 / 'global'=整门课参考 / 'none'=无参考纯文生图
                referenceUsed
              }
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    getVideoStageData(notebookId) {
      return respond(async () => {
        const safeNotebookId = Number(notebookId);
        const bundle = await buildVideoStageBundle(safeNotebookId);
        const quality = validateVideoStage(bundle.videoData, { requirePrompt: false });
        return {
          success: true,
          data: await attachRuntimeMeta(bundle, safeNotebookId, 'video', quality)
        };
      });
    },

    saveVideoStage(payload = {}) {
      const userInitiated = payload._userInitiated === true;  // Phase-6 M2.2
      return respond(async () => {
        const notebookId = Number(payload.notebookId);
        const { value, operation } = await taskRuntime.runStageAction({
          notebookId,
          stage: 'video',
          action: 'save',
          summary: '保存视频提示词阶段'
        }, async () => {
          const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId));
          if (!notebook) throw new Error('Notebook not found');
          const normalized = normalizeVideoStagePayload(payload);
          const quality = validateVideoStage(normalized, { requirePrompt: false });
          const promptArtifact = await upsertStageArtifact(notebookId, {
            refKey: 'videoPromptId',
            type: 'video_prompt',
            stage: 'video',
            title: `${notebook.name || '课程'}-视频提示词`,
            content: normalized,
            format: 'json',
            status: quality.reviewNeeded ? 'review_needed' : (await db.getLatestArtifact(notebookId, 'video_prompt', 'video') ? 'edited' : 'generated'),
            confirmed: false,
            previewText: normalized.promptText.slice(0, 120),
            quality,
            reviewReasons: quality.reviewReasons,
            userInitiated  // Phase-6 M2.2
          });
          await patchCourseProject(notebookId, {
            dirty: true,
            dirtyReason: 'v2-video-saved',
            dirtyAt: new Date().toISOString()
          });

          return {
            output: { hasPromptText: Boolean(String(normalized.promptText || '').trim()) },
            warnings: quality.warnings,
            outputArtifactIds: promptArtifact?.id ? [promptArtifact.id] : [],
            metadata: { quality },
            value: {
              success: true,
              data: await attachRuntimeMeta(await buildVideoStageBundle(notebookId), notebookId, 'video', quality),
              artifacts: { videoPrompt: promptArtifact },
              quality
            }
          };
        });
        return unwrapOperationResult(value, operation);
      });
    },

    getStageOperations(payload = {}) {
      return respond(async () => ({
        success: true,
        data: await taskRuntime.listStageOperations({
          notebookId: Number(payload.notebookId),
          stage: String(payload.stage || '').trim(),
          limit: Number(payload.limit) || 50
        })
      }));
    }
  };

  return api;
}

module.exports = {
  createV2Runtime
};
