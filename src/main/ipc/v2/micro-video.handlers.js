/**
 * v2 微课视频整套方案 handlers（Phase-9 阶段 C-3）
 *
 * 处理的 channel：
 *   v2:generateMicroVideo     生成完整方案（AI 调用）
 *   v2:saveMicroVideo         保存方案（老师手改后）
 *   v2:confirmMicroVideo      确认（解锁下游 report 阶段）
 *   v2:getMicroVideoData      读取当前 notebookId 的微课方案
 *   v2:exportMicroVideoWord   导出 Word（v4.3.3 测试报告 #4 修复 · 2026-05-20）
 *
 * artifact_type='video_prompt'，stage='video'
 * 注意：与 v3.x 老 video.handlers.js 并存——前端 D 阶段切到新接口后，老 handler 自然废弃
 */

const path = require('path');
const { dialog } = require('electron');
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
        ? ensureNotebookWorkspaceState(db.getNotebookById(notebookId))
        : db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      // 取上游 PPT artifact（已 confirmed）作为参考
      let pptOutline = null;
      const allArtifacts = typeof db.listArtifacts === 'function' ? db.listArtifacts({ notebookId }) : [];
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

      const config = resolveProviderConfig({ payload, db });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) {
        return { success: false, error: '未配置有效的 AI 客户端' };
      }

      const courseContext = {
        softwareTools: notebook.softwareTools || '',
        jobTargets: notebook.jobTargets || '',
        audience: notebook.audience || notebook.className || '',
        industryScenarios: notebook.industryScenarios || '',
      };

      const result = await microVideoSvc.generate({
        aiClient,
        courseName: payload.courseName || notebook.name || '课程',
        videoTopic: payload.videoTopic || '',
        pptOutline,
        courseContext,
      });

      if (!result.success) return result;

      const artifact = db.createArtifact({
        notebookId,
        type: 'video_prompt',
        stage: 'video',
        title: `微课视频方案：${result.data.microVideo.videoTopic || '本节核心要点'}`,
        content: result.data.microVideo,
        confirmed: false,
        status: 'draft',
        metadata: {
          generatedBy: 'micro-video.service',
          phase: 'phase-9',
          // 簇B-3（2026-06-07）：批量按节生成时写入 lessonNumber，
          //   供前端批量面板「done」判定 + 导出 Word 节次标注（-Ln）按节落地。
          ...(_ln ? { lessonNumber: _ln } : {}),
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

  // ── 保存 ───────────────────────────────────────────────────────────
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
        artifact = db.updateArtifact(artifactId, { content: microVideo, status: 'draft', confirmed: false });
      } else {
        artifact = db.createArtifact({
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

      db.updateArtifact(artifactId, {
        confirmed: true,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
      });

      // v4.3.3 Codex #5：上游 video 改 → 下游 report 标 dirty
      if (typeof db.markDownstreamDirty === 'function') {
        try { db.markDownstreamDirty(notebookId, 'video', 'video-confirmed'); } catch (_) {}
      }

      return { success: true, data: { notebookId, artifactId, confirmed: true } };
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

      const allArtifacts = typeof db.listArtifacts === 'function' ? db.listArtifacts({ notebookId: id }) : [];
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
      const notebook = db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      // 2026-06-10 吕老师：导出必须取【当前正在看的这一节】，不能抓"全局最新 confirmed"
      //   （否则当前节是草稿、上一节已确认时，导出会停在上一节内容 → 被迫先确认才正确 → 重复生成）。
      //   优先级：① 前端传的 artifactId（屏幕上这份，草稿也行）→ ② lessonNumber 取本节最新 →
      //          ③ 兜底取全局最新（向后兼容，仅当前端没传定位信息时）。
      const items = typeof db.listArtifacts === 'function' ? db.listArtifacts({ notebookId }) : [];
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
        db.createArtifact({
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
