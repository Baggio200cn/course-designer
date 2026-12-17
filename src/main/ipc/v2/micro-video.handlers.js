/**
 * v2 微课视频整套方案 handlers（Phase-9 阶段 C-3）
 *
 * 处理的 channel：
 *   v2:generateMicroVideo     生成完整方案（AI 调用）
 *   v2:microVideoChatPatch    AI 讨论修改（老师指令 → 局部 patch 方案，2026-08-18）
 *   v2:saveMicroVideo         保存方案（老师手改后）
 *   v2:confirmMicroVideo      确认（解锁下游 report 阶段）
 *   v2:getMicroVideoData      读取当前 notebookId 的微课方案
 *   v2:exportMicroVideoWord   导出 Word（v4.3.3 测试报告 #4 修复 · 2026-05-20）
 *
 * artifact_type='video_prompt'，stage='video'
 * 注意：与 v3.x 老 video.handlers.js 并存——前端 D 阶段切到新接口后，老 handler 自然废弃
 */

const path = require('path');
const { dialog } = require('../../host/electron');
const microVideoSvc = require('../../services/micro-video.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
const { exportMicroVideoWord } = require('../../export/micro-video-word');

function register(ipcMain, getDeps) {
  // ── 生成 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:generateMicroVideo', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }

      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      // 取上游 PPT artifact（已 confirmed）作为参考
      let pptOutline = null;
      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      // 簇B-1：传了 lessonNumber → 按本节取 PPT（批量多节不错位）；没传 → 保持取最新（向后兼容）
      const _ln = Number(payload.lessonNumber) || Number(payload.lessonMeta && payload.lessonMeta.lessonNumber) || null;
      let confirmedPpt;
      if (_ln) {
        const { pickLatestArtifactByLesson } = require('../../v2/artifact-lesson');
        confirmedPpt = pickLatestArtifactByLesson(allArtifacts.filter((a) => a && a.confirmed), 'ppt_outline', 'ppt', _ln);
      } else {
        confirmedPpt = allArtifacts
          .filter((a) => a.type === 'ppt_outline' && a.stage === 'ppt' && a.confirmed)
          .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      }
      if (confirmedPpt?.content) pptOutline = confirmedPpt.content;
      const lessonNumber = _ln || require('../../v2/artifact-lesson').getArtifactLessonNumber(confirmedPpt);
      const blueprintService = require('../../services/teaching-plan-contract.service');
      const blueprint = blueprintService.readLessonBlueprint(allArtifacts, notebook.courseMaterials || [], lessonNumber);

      const config = await resolveProviderConfig({ payload, db, purpose: 'micro_planner' });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) {
        return { success: false, error: '未配置有效的 AI 客户端' };
      }

      const courseContext = {
        softwareTools: notebook.softwareTools || '',
        jobTargets: notebook.jobTargets || '',
        audience: notebook.audience || notebook.className || '',
        industryScenarios: notebook.industryScenarios || '',
        // 2026-08-21 本体 v2 一期（INV8）：课程级事实单点注入
        courseFactsText: [
          require('../../services/knowledge-graph.service').contextInjectionText(notebook, lessonNumber || 0, { stage: 'video' }),
          blueprint ? '【老师确认的本节蓝图】\n' + JSON.stringify(blueprint.lesson) : '',
        ].filter(Boolean).join('\n\n'),
      };

      const result = await microVideoSvc.generate({
        // 2026-08-07（B 项）：素材库透传（本 handler 的 notebook 在上文真实存在）
        courseMaterials: Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [],
        aiClient,
        courseName: payload.courseName || notebook.name || '课程',
        videoTopic: payload.videoTopic || '',
        style: payload.style || '',   // F19：风格接线（service 内三选一 sanitize）
        pptOutline,
        courseContext,
      });

      if (!result.success) return result;
      await blueprintService.assertBlueprintUnchanged(db, notebookId, lessonNumber, blueprint);

      const artifact = await db.createArtifact({
        notebookId,
        type: 'video_prompt',
        stage: 'video',
        title: `${_ln ? `第${_ln}节·` : ''}微课视频方案：${result.data.microVideo.videoTopic || '本节核心要点'}`,
        content: result.data.microVideo,
        confirmed: false,
        status: 'draft',
        metadata: {
          generatedBy: 'micro-video.service',
          phase: 'phase-9',
          // 簇B-3（2026-06-07）：批量按节生成时写入 lessonNumber，
          //   供前端批量面板「done」判定 + 导出 Word 节次标注（-Ln）按节落地。
          ...(lessonNumber ? { lessonNumber } : {}),
          ...(blueprint ? { blueprintBinding: { artifactId: blueprint.artifact.id, version: blueprint.version } } : {}),
          shotCount: result.data.microVideo._stats?.shotCount,
          totalDuration: result.data.microVideo._stats?.totalDurationFromShots,
          durationInRange: result.data.microVideo._stats?.durationInRange,
        },
      });

      return {
        success: true,
        data: {
          notebookId,
          artifactId: artifact?.id,
          microVideo: result.data.microVideo,
        },
      };
    } catch (error) {
      console.error('[v2:generateMicroVideo] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 💬 AI 讨论修改（2026-08-18 老师反馈「应该有AI助手进行讨论修改」）────────
  //   老师看可读文档视图 → 用一句话指令让 AI patch 方案 → 前端预览 → 保存 → 确认 → 导出
  //   payload: { notebookId, instruction, currentPlan }
  //   返回 patched microVideo（过 normalizeMicroVideo 保 schema：分镜=提示词、时长 60-90s）
  ipcMain.handle('v2:microVideoChatPatch', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      require('../../services/discussion-safety.service').draftOnly(payload);
      const instruction = String(payload.instruction || '').trim();
      if (!instruction) return { success: false, error: '请输入修改指令（例如：第3镜时长改成8秒，口播再口语化一点）' };
      const currentPlan = payload.currentPlan;
      if (currentPlan?._introPackage) throw new Error('此方案由微课策划助手创建，请在 JOJO 微课策划窗口讨论并比较新候选；不套用旧版90–150秒自动修订。');
      if (!currentPlan || !Array.isArray(currentPlan.storyboard) || currentPlan.storyboard.length === 0) {
        return { success: false, error: '当前没有可修改的方案——请先点「生成完整方案」' };
      }

      const config = await resolveProviderConfig({ payload, db, purpose: 'micro_planner' });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) return { success: false, error: '未配置有效的 AI 客户端' };

      // H5：系统提示词来自 prompts/micro-video-chat-patch.md（复用 service 的 loadPrompt）
      const systemPrompt = microVideoSvc._internal.loadPrompt('micro-video-chat-patch');
      if(JSON.stringify(currentPlan).length>16000)throw Error('当前正文超出整稿修订容量，请按章节核对。未截断原稿。');
      const userPrompt = [
        `## 老师指令\n${instruction}`,
        '',
        '## 当前方案 JSON（按上面指令做局部修改，返回完整 JSON）',
        JSON.stringify(currentPlan),
      ].join('\n');

      let parsed;
      try {
        const raw = await aiClient.chatJson({ systemPrompt, userPrompt, temperature: 0.3, maxTokens: 8000 });
        // chatJson 可能返回对象（json 模式）或文本——parseMicroVideoJson 只吃字符串且抛错型
        parsed = (raw && typeof raw === 'object')
          ? raw
          : microVideoSvc._internal.parseMicroVideoJson(String(raw || ''));
      } catch (e) {
        return { success: false, error: `AI 修改失败：${e.message}（请换个说法再试）` };
      }
      // normalize 保 schema（分镜=提示词一一对应、时长边界），videoTopic/style 缺失时从原方案继承
      const patched = microVideoSvc._internal.normalizeMicroVideo({
        videoTopic: currentPlan.videoTopic,
        style: currentPlan.style,
        ...parsed,
      }, { videoTopic: currentPlan.videoTopic });
      // 节次标签随原方案继承（按节铁律：patch 不丢节次）
      if (currentPlan.lessonNumber) patched.lessonNumber = currentPlan.lessonNumber;
      require('../../services/video-edit-scope.service').legacy(instruction,currentPlan,patched);
      if(require('node:util').isDeepStrictEqual(patched,currentPlan))throw Error('没有检测到视频改动，原稿已保留。');

      return {
        success: true,
        data: {
          microVideo: patched,
          beforeShots: currentPlan.storyboard.length,
          afterShots: patched.storyboard.length,
          afterDuration: patched._stats?.totalDurationFromShots || 0,
          patchedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      console.error('[v2:microVideoChatPatch] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 保存 ───────────────────────────────────────────────────────────
  // ── 🔧 AI 自动修复（2026-08-21 第3批复制「AI先修老师批」）────────────────
  //   payload: { notebookId, lessonNumber }；诊断→指令→AI patch→normalize保schema→校验→落库置未确认→重检→报告
  ipcMain.handle('v2:videoAutoFix', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber);
      if (!notebookId || !lessonNumber) return { success: false, error: '缺 notebookId / lessonNumber' };
      const autofix = require('../../services/lecture-autofix.service');
      const reviewSvc = require('../../services/batch-review.service');
      const artifact = (await db.getArtifactsByNotebook(notebookId) || [])
        .filter((a) => a.type === 'video_prompt' && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) === lessonNumber)
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (!artifact) return { success: false, error: `第 ${lessonNumber} 节没有微课方案` };
      if (artifact.content?._introPackage) return { success: false, error: '请在 JOJO 微课策划窗口修订本节制作包，再由老师核对采用。' };
      const before = reviewSvc.reviewVideoLesson(artifact);
      const { instruction, fixableCount, skipped } = autofix.buildVideoCombinedInstruction(before.findings);
      if (!fixableCount) return { success: true, data: { nothingToFix: true, before: before.findings, skipped, lessonNumber } };
      const aiClient = createAiClientByConfig(await resolveProviderConfig({ payload, db, purpose: 'micro_planner' }));
      if (!aiClient) return { success: false, error: '未配置有效的 AI 客户端' };
      const current = artifact.content || {};
      let parsed;
      try {
        const raw = await aiClient.chatJson({ systemPrompt: instruction, userPrompt: JSON.stringify(current).slice(0, 16000), temperature: 0.3, maxTokens: 8000 });
        parsed = (raw && typeof raw === 'object') ? raw : microVideoSvc._internal.parseMicroVideoJson(String(raw || ''));
      } catch (e) {
        return { success: false, error: `AI 修复失败：${e.message}` };
      }
      const patched = microVideoSvc._internal.normalizeMicroVideo({ videoTopic: current.videoTopic, style: current.style, ...parsed }, { videoTopic: current.videoTopic, style: (current.jimengPrompts && current.jimengPrompts[0] && current.jimengPrompts[0].style) || current.style });   // F22：兜底风格跟随本方案原风格
      const check = autofix.validatePatchedVideo(current.storyboard, patched);
      if (!check.ok) return { success: false, error: `修复稿被拒收：${check.reason}——原稿未动` };
      const updated = await db.updateArtifact(artifact.id, { content: { ...current, ...patched }, status: 'edited', confirmed: false });
      const after = reviewSvc.reviewVideoLesson(updated);
      console.log(`[v2:videoAutoFix] 第${lessonNumber}节：修 ${fixableCount} 项，问题 ${before.findings.length}→${after.findings.length}`);
      return { success: true, data: { lessonNumber, fixedTargets: fixableCount, before: before.findings, after: after.findings, afterStatus: after.status, skipped, beforeChars: JSON.stringify(current).length, afterChars: JSON.stringify(patched).length, instruction } };
    } catch (error) {
      console.error('[v2:videoAutoFix] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('v2:saveMicroVideo', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const artifactId = payload.artifactId ? Number(payload.artifactId) : null;
      const microVideo = payload.microVideo;

      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!microVideo || typeof microVideo !== 'object') return { success: false, error: 'microVideo 内容无效' };

      let artifact;
      if (artifactId && db.updateArtifact) {
        // v4.3.3 修复（老师测试 2026-05-30）：编辑保存后必须同步把 confirmed 置回 false。
        //   原来只改 status='draft' 不动 confirmed，会留下"confirmed=true 但 status=draft"的
        //   不一致态——isArtifactConfirmed 判 false（报告会悄悄重新锁住），UI 却仍显示已确认。
        artifact = await db.updateArtifact(artifactId, { content: microVideo, status: 'draft', confirmed: false });
      } else {
        artifact = await db.createArtifact({
          notebookId,
          type: 'video_prompt',
          stage: 'video',
          title: `微课视频方案：${microVideo.videoTopic || '手动保存'}`,
          content: microVideo,
          confirmed: false,
          status: 'draft',
          metadata: { source: 'manual-save', phase: 'phase-9' },
        });
      }

      return { success: true, data: { notebookId, artifactId: artifact?.id, microVideo } };
    } catch (error) {
      console.error('[v2:saveMicroVideo] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 确认 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:confirmMicroVideo', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };
      if (!db.updateArtifact) return { success: false, error: 'db.updateArtifact 不存在' };

      const current = await db.getArtifactById(artifactId);
      if (!current || Number(current.notebookId) !== notebookId || current.type !== 'video_prompt' || current.status === 'deleted') throw new Error('本课程的微课方案不存在');
      let reviewedContent;
      if (current.content?._introPackage) {
        const planner = require('../../services/micro-planner.service');
        const ln=require('../../v2/artifact-lesson').getArtifactLessonNumber(current);
        if (payload.lessonNumber!=null && Number(payload.lessonNumber)!==Number(ln)) throw Error('片头方案所属课次不一致，请刷新本节');
        const s = await planner.read(db, {notebookId,lessonNumber:ln});
        if (s.target?.id!==current.id || s.targetVersion!==require('../../services/artifact-revision.service').version(current))
          throw Error('本节片头已有更新版本，请刷新并确认当前稿');
        const batchProposal=s.session?.content?.proposal?.batchRequestId;
        const stale = s.sourceVersion !== current.content._introPackage.sourceVersion || current.dirty;
        const review = payload.reviewedSources;
        if (review && (review.targetVersion !== s.targetVersion || review.sourceVersion !== s.sourceVersion || s.sources.some(source => !source.usable)))
          throw new Error('片头或来源已更新，请刷新后重新核对');
        if ((batchProposal && s.sources.some(source=>!source.usable)) || (stale && !review))
          throw new Error('本节教学设计、课件或讲稿待复核或已变化，请在 JOJO 策划窗口核对本节资料');
        const newer=s.session?.content?.proposal;
        if (newer && !newer.appliedArtifactId && newer.targetVersion===s.targetVersion && newer.sourceVersion===s.sourceVersion)
          throw Error('本节已有新的片头候选，请先核对并采用当前稿');
        planner.validatePlan(current.content._introPackage, s, current.content._introPackage.durationSec);
        if (stale && review) reviewedContent = { ...current.content, _introPackage: { ...current.content._introPackage,
          sourceVersion: s.sourceVersion, sources: s.sources.map(({ content, ...source }) => source),
          sourceReview: { priorSourceVersion: current.content._introPackage.sourceVersion, reviewedAt: new Date().toISOString() } } };
      }
      await db.updateArtifact(artifactId, {
        ...(reviewedContent ? { content: reviewedContent } : {}),
        confirmed: true,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
      }, { expectedRevision: require('../../services/artifact-revision.service').version(current) });

      // v4.3.3 Codex #5：上游 video 改 → 下游 report 标 dirty
      if (typeof db.markDownstreamDirty === 'function') {
        try { await db.markDownstreamDirty(notebookId, 'video', 'video-confirmed', require('../../services/lesson-evidence-graph.service').scopeFor(current)); } catch (_) {}
      }

      // 2026-08-08 确认即归档：成品自动写进备课空间对应阶段文件夹（失败不阻断确认，
      //   老师可稍后手动导出；磁盘文件是单向副本，删了不影响系统内产物）。
      let archived=false;
      try {
        const { archiveConfirmedArtifact } = require('../../services/auto-archive.service');
        const result=await archiveConfirmedArtifact({ db, notebookId, stage:'video', artifactId });
        archived=result?.ok===true;
        if(!archived)console.warn('[course-check] archive_failure video');
      } catch(e) { console.warn('[auto-archive] video 归档未完成：'+e.message); }
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'video', artifactId, channel: 'v2:confirmMicroVideo' });
      return { success: true, data: { notebookId, artifactId, confirmed: true, archived,
        ...(!archived ? { warning:'已确认微课，归档未完成，请稍后重新导出。' } : {}) } };
    } catch (error) {
      console.error('[v2:confirmMicroVideo] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 读取 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:getMicroVideoData', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };

      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      const videoArtifacts = allArtifacts
        .filter((a) => a.type === 'video_prompt' && a.stage === 'video')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

      const latest = videoArtifacts[0] || null;
      return {
        success: true,
        data: {
          notebookId: id,
          artifactId: latest?.id || null,
          microVideo: latest?.content || null,
          confirmed: latest?.confirmed || false,
          status: latest?.status || null,
          history: videoArtifacts.map((a) => ({
            id: a.id, confirmed: a.confirmed, status: a.status, createdAt: a.createdAt, updatedAt: a.updatedAt,
          })),
        },
      };
    } catch (error) {
      console.error('[v2:getMicroVideoData] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 导出 Word（v4.3.3 测试报告 #4 修复 · 2026-05-20）─────────────────
  //   老师在 MicroVideoStage 点"导出 Word" → 这条 IPC → 弹保存对话框 → 写 docx
  //   按 video_prompt 真实 schema（narrationScript / storyboard / jimengPrompts）渲染
  ipcMain.handle('v2:exportMicroVideoWord', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      // 2026-06-10 吕老师：导出必须取【当前正在看的这一节】，不能抓"全局最新 confirmed"
      //   （否则当前节是草稿、上一节已确认时，导出会停在上一节内容 → 被迫先确认才正确 → 重复生成）。
      //   优先级：① 前端传的 artifactId（屏幕上这份，草稿也行）→ ② lessonNumber 取本节最新 →
      //          ③ 兜底取全局最新（向后兼容，仅当前端没传定位信息时）。
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      const videos = items
        .filter((a) => a.type === 'video_prompt' && a.stage === 'video' && a.status !== 'deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
      const wantId = payload.artifactId ? Number(payload.artifactId) : null;
      const wantLn = Number(payload.lessonNumber) || Number(payload.lessonMeta && payload.lessonMeta.lessonNumber) || null;
      let target = null;
      if (wantId) target = videos.find((a) => Number(a.id) === wantId) || null;
      if (!target && wantLn) target = videos.find((a) => Number(a.metadata?.lessonNumber || a.content?.lessonNumber) === wantLn) || null;
      if (!target) target = videos.find((a) => a.confirmed) || videos[0];   // 兜底（前端未定位时）
      // 吕老师0609：前端可直接传屏幕上的方案（payload.microVideo）→ 导出即所见，
      //   老师改了还没点"保存"也照样导出正确内容；DB artifact 仅作兜底与血缘登记。
      const screenMv = payload.microVideo && typeof payload.microVideo === 'object' && !Array.isArray(payload.microVideo)
        && Object.keys(payload.microVideo).length > 0 ? payload.microVideo : null;
      if (!screenMv && (!target || !target.content)) {
        return { success: false, error: '尚未生成微课视频方案（video_prompt artifact 不存在）' };
      }

      const microVideo = screenMv || target.content;
      const videoTopic = microVideo.videoTopic || microVideo.courseTitle || '';
      const lessonNumber = target?.metadata?.lessonNumber || microVideo.lessonNumber || null;

      const defaultName = `${notebook.name || '课程'}-微课视频方案${lessonNumber ? `-L${lessonNumber}` : ''}.docx`;
      const picked = await dialog.showSaveDialog(mainWindow || null, {
        title: '导出微课视频方案 Word',
        defaultPath: defaultName,
        filters: [{ name: 'Word 文档', extensions: ['docx'] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const outputPath = picked.filePath.endsWith('.docx') ? picked.filePath : `${picked.filePath}.docx`;

      try {
        await exportMicroVideoWord({
          microVideo,
          outputPath,
          courseName: notebook.name || '课程',
          lessonNumber,
          videoTopic,
        });
      } catch (e) {
        // Schema 守卫报错（修复 C）— 把信息给老师，不静默生成空文档
        console.error('[v2:exportMicroVideoWord] 渲染失败：', e);
        return { success: false, error: `导出失败：${e.message}` };
      }

      // 登记产物 artifact（便于"我的产物"面板看到导出历史）
      if (typeof db.createArtifact === 'function') {
        await db.createArtifact({
          notebookId,
          type: 'video_export_docx',
          stage: 'video',
          title: `${notebook.name || '课程'}·微课视频方案 Word 导出`,
          content: { filePath: outputPath },
          format: 'docx',
          status: 'exported',
          confirmed: true,
          storagePath: outputPath,
          previewText: path.basename(outputPath),
          sourceArtifactIds: target?.id ? [target.id] : [],
        });
      }
      return { success: true, data: { filePath: outputPath } };
    } catch (error) {
      console.error('[v2:exportMicroVideoWord] 异常：', error);
      return { success: false, error: error.message };
    }
  });
}

module.exports = { register };
