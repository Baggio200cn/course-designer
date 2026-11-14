/**
 * workbench.handlers.js — 教师日志（2026-05-16 v4.2.0 重写）
 *
 * 修复 v4.1.x 工作台失效问题（用 framework_json 老 type，新 6-stage 数据全显示 0）。
 * 重写支持：
 *   - v4.0+ 6 stage 完成度（schedule / design / lecture / ppt / video / report）
 *   - 每个 notebook 历史 artifact 列表（最近 30 条），含 type/title/updatedAt/storagePath
 *   - 点击历史 artifact → 跳回原 stage 自动加载该 artifact（前端用）
 *
 * IPC：
 *   workbench:getStats          —— 工作台概览统计 + 每个 notebook 的历史 artifact
 *   workbench:openHistoryArtifact —— 一键跳回该 artifact 所在 stage 并加载（更新 sessionContext）
 */

'use strict';

// v4.3.3 Codex Round 5 #5 收口（2026-05-18）：STAGE_TYPES / STAGE_PRIMARY_TYPE / TYPE_LABEL
//   全部从 contracts.js 单一来源引用，不再本地定义
const {
  STAGE_PRIMARY_TYPE: CONTRACTS_PRIMARY_TYPE,
  ARTIFACT_TYPES_BY_STAGE: CONTRACTS_TYPES_BY_STAGE,
  ARTIFACT_TYPE_LABEL: CONTRACTS_TYPE_LABEL,
} = require('../v2/contracts');

// fallback 保留，仅在 contracts 加载失败时启用（防御性编程）
const STAGE_TYPES = CONTRACTS_TYPES_BY_STAGE || {
  schedule: ['schedule_table', 'schedule_export_word'],
  design: ['design_doc', 'design_infographic', 'design_export_word'],
  lecture: ['lecture_final', 'lecture_drafts', 'lecture_export_word'],
  ppt: ['ppt_outline', 'ppt_page_image', 'ppt_export_file'],
  quiz: ['quiz_set'],
  homework: ['homework_set'],
  video: ['video_prompt', 'micro_video_plan'],
  report: ['implementation_report'],
};

const STAGE_PRIMARY_TYPE = CONTRACTS_PRIMARY_TYPE || {
  schedule: 'schedule_table',
  design: 'design_doc',
  lecture: 'lecture_final',
  ppt: 'ppt_outline',
  quiz: 'quiz_set',
  homework: 'homework_set',
  video: 'video_prompt',
  report: 'implementation_report',
};

const TYPE_LABEL = CONTRACTS_TYPE_LABEL || {
  schedule_table: '📅 教学进度表',
  schedule_export_word: '📅 进度表 Word',
  design_doc: '🎯 教学设计',
  design_infographic: '🎯 设计信息图',
  design_export_word: '🎯 设计 Word',
  lecture_drafts: '🎤 讲稿草稿',
  lecture_final: '🎤 正式讲稿',
  lecture_export_word: '🎤 讲稿 Word',
  ppt_outline: '📊 PPT 大纲',
  ppt_page_image: '📊 PPT 页图',
  ppt_export_file: '📊 PPT 文件',
  quiz_set: '📝 在线测验',
  homework_set: '📚 课后作业',
  video_prompt: '🎬 微课视频方案',
  micro_video_plan: '🎬 微课视频方案（老）',
  implementation_report: '📝 实施报告',
};

function inferStageFromType(type) {
  for (const [stage, types] of Object.entries(STAGE_TYPES)) {
    if (types.includes(type)) return stage;
  }
  return 'unknown';
}

// ── 教师日志枢纽 · 下载（2026-06-10 P1）──────────────────────────────────────
//   把任意 artifact 按类型路由到对应导出器，导成真实成品文件（弹保存框选位置）。
const { dialog } = require('../host/electron');
const fsx = require('fs');
const { exportCoursePpt } = require('../export/ppt');
const { exportDesignWord } = require('../export/design-word');
const { exportScheduleWord } = require('../export/schedule-word');
const { exportHomeworkWord } = require('../export/homework-word');
const { exportMicroVideoWord } = require('../export/micro-video-word');
const { exportLectureWord } = require('../export/word');
const { exportReportWord } = require('../export/report-export');
const { buildQuizMarkdown } = require('../export/quiz');
const { attachPptPageImages } = require('../v2/ppt-page-image-resolver');

// 各类型 → 成品扩展名 + 中文名（决定 save dialog 默认名 / 过滤器）
const DL_META = {
  ppt_outline:           { ext: 'pptx', label: 'PPT课件' },
  design_doc:            { ext: 'docx', label: '教学设计' },
  schedule_table:        { ext: 'docx', label: '教学进度表' },
  lecture_final:         { ext: 'docx', label: '课堂讲稿' },
  quiz_set:              { ext: 'md',   label: '在线测验' },
  homework_set:          { ext: 'docx', label: '课后作业' },
  video_prompt:          { ext: 'docx', label: '微课视频方案' },
  implementation_report: { ext: 'docx', label: '教学实施报告' },
};

function dlDefaultName(artifact, notebook) {
  const m = DL_META[artifact.type] || { ext: 'txt', label: artifact.type };
  const ln = Number(artifact.metadata?.lessonNumber) || 0;
  const course = String(notebook?.name || '课程').replace(/[\\/:*?"<>|]/g, '');
  return `${course}${ln ? `-第${ln}节` : ''}-${m.label}.${m.ext}`;
}

// 把 artifact 导成成品文件（写到 outputPath）。各类型路由到现有导出器，复用不重写。
async function exportArtifactToFile(artifact, notebook, outputPath, db = null) {
  const c = artifact.content || {};
  const meta = artifact.metadata || {};
  const courseName = notebook?.name || '课程';
  switch (artifact.type) {
    case 'ppt_outline': {
      let pages = Array.isArray(c.pages) ? c.pages : (Array.isArray(c.pptPages) ? c.pptPages : []);
      if (!pages.length) throw new Error('该 PPT 无页面数据');
      // 2026-06-10 修「下载无配图」：与预览一致——先补全 id/pageNumber（旧数据常为空），
      //   再按 节次+页号/pageId 回贴独立 ppt_page_image，否则拿空主键匹配不到图。
      if (db) {
        pages = pages.map((p, i) => ({
          ...p,
          id: String(p.id || `ppt-page-${i + 1}`),
          pageNumber: Number(p.pageNumber) || i + 1,
        }));
        pages = await attachPptPageImages(db, Number(artifact.notebookId), pages, Number(meta.lessonNumber) || 0);
      }
      // 2026-10-01 成品保真 C：封面用本节上下文、讲者备注用本节讲稿（与页面导出同一份 ppt-export-context）
      const ectx = require('../services/ppt-export-context.service');
      let lectureScript = '';
      try { if (db) lectureScript = await ectx.lessonLectureScript(db, Number(artifact.notebookId), Number(meta.lessonNumber) || ectx.lessonOfArtifact(artifact)); } catch (_) { /* 备注回落页上 / 模板 */ }
      await exportCoursePpt({ courseTheme: require('../../shared/reference-theme').resolveReferenceTheme((await db.getWorkflowState(notebook.id))?.pptExternalReferences), notebook, framework: null, modules: [], pptPages: pages, outputPath, lessonContext: ectx.lessonContextOf(artifact), lectureScript });
      return;
    }
    case 'design_doc':
      await exportDesignWord({ courseName, design: c, outputPath }); return;
    case 'schedule_table':
      await exportScheduleWord({ schedule: c, outputPath }); return;
    case 'homework_set':
      await exportHomeworkWord({ homeworkSet: c, meta, version: 'student', outputPath }); return;
    case 'video_prompt':
      await exportMicroVideoWord({ microVideo: c, outputPath, courseName, lessonNumber: meta.lessonNumber, videoTopic: c.videoTopic }); return;
    case 'lecture_final':
      const cover = require('../services/lecture-cover.service');
      const notebookId = artifact.notebookId || notebook.id;
      const durationMinutes = await cover.durationMinutes(db, notebookId, meta.lessonNumber);
      await exportLectureWord({ notebook: { ...notebook, lessonMeta: { ...meta, durationMinutes } }, sourceArtifact: artifact, lectureTitle: artifact.title || courseName, lectureScript: String(c.finalScript || c.draftScript || c.script || ''), mergeReport: null, coverImagePath: await cover.resolve(db, notebookId, meta.lessonNumber), outputPath }); return;
    case 'implementation_report':
      await exportReportWord({ report: c, outputPath }); return;
    case 'quiz_set': {
      // 2026-08-22：与归档同一个导出器（互动 HTML）。旧的 md 分支读 v1 scenes 结构，v2 题集永远导不出题。
      const { exportQuizClassroomHtml } = require('../export/quiz-classroom-html');
      exportQuizClassroomHtml({
        quizSet: c,
        meta: { courseName, lessonNumber: Number(meta.lessonNumber) || '', topic: meta.topic || '' },
        outputPath: outputPath.replace(/\.md$/i, '.html'),
      });
      return;
    }
    default:
      throw new Error(`暂不支持下载该类型：${artifact.type}`);
  }
}

function register(ipcMain, getDeps) {
  ipcMain.handle('workbench:getStats', async () => {
    try {
      const { db } = getDeps();
      if (!db) return { success: false, error: 'Database not initialized' };

      // 批 1（2026-09-07）：不再直翻 _readData，全部走方法（两个后端同形）
      const notebooks = (await db.getAllNotebooks()) || [];
      const artifacts = (await db.listArtifacts({})) || [];
      const memories = (await db.getAgentMemories()) || [];

      const courseRows = notebooks.map((nb) => {
        const myArts = artifacts.filter(
          (a) => Number(a.notebookId) === Number(nb.id) && a.status !== 'deleted'
        );
        const stageStatus = {};
        Object.entries(STAGE_PRIMARY_TYPE).forEach(([stage, type]) => {
          const arts = myArts.filter((a) => a.type === type);
          const confirmedArt = arts.find((a) => a.confirmed);
          const latest = arts.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))[0];
          stageStatus[stage] = {
            generated: arts.length > 0,
            confirmed: !!confirmedArt,
            count: arts.length,
            latestArtifactId: latest?.id || null,
            latestUpdatedAt: latest?.updatedAt || '',
          };
        });
        const confirmedCount = Object.values(stageStatus).filter((s) => s.confirmed).length;
        const generatedCount = Object.values(stageStatus).filter((s) => s.generated).length;

        // 历史 artifact 列表（含所有按节产物，供"文件视图"逐个预览/下载；上限 200 防超大课程爆量）
        const recentArtifacts = myArts
          .filter((a) => Boolean(TYPE_LABEL[a.type]))
          .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
          .slice(0, 200)
          .map((a) => ({
            id: a.id,
            type: a.type,
            typeLabel: TYPE_LABEL[a.type] || a.type,
            stage: a.stage || inferStageFromType(a.type),
            title: a.title || '未命名',
            confirmed: !!a.confirmed,
            status: a.status,
            storagePath: a.storagePath || '',
            updatedAt: a.updatedAt,
            createdAt: a.createdAt,
            lessonNumber: Number(a.metadata?.lessonNumber) || 0,
            lessonTopic: a.metadata?.topic || a.metadata?.lessonTopic || '',
          }));

        return {
          notebookId: nb.id,
          name: nb.name || '未命名课程',
          totalHours: Number(nb.totalHours) || 0,
          stageStatus,
          confirmedCount,
          generatedCount,
          completionPct: Math.round((confirmedCount / 8) * 100),  // v4.3.3 八阶段
          createdAt: nb.createdAt,
          updatedAt: nb.updatedAt,
          recentArtifacts,
          sessionContext: nb.sessionContext || null,
          memorySaved: memories.some((m) => m.notebookId === nb.id),
        };
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

      // 整体统计
      const stageCompletion = {};
      Object.keys(STAGE_PRIMARY_TYPE).forEach((stage) => {
        stageCompletion[stage] = courseRows.filter((c) => c.stageStatus[stage].confirmed).length;
      });
      const totalNotebooks = courseRows.length;
      const overallPct = totalNotebooks > 0
        ? Math.round(courseRows.reduce((s, c) => s + c.completionPct, 0) / totalNotebooks)
        : 0;

      return {
        success: true,
        data: {
          // v4.0+ 6 stage 维度
          totalNotebooks,
          totalArtifacts: artifacts.length,
          stageCompletion,
          overallCompletionRate: overallPct,
          courses: courseRows,
          memories: memories.slice(-10).reverse(),
          totalMemories: memories.length,
          generatedAt: new Date().toISOString(),

          // 向后兼容旧 UI 字段（v4.1.x MyWorkbench 里用过）
          confirmedFrameworks: stageCompletion.schedule || 0,
          confirmedLectures: stageCompletion.lecture || 0,
          confirmedPpts: stageCompletion.ppt || 0,
          recentActivities: courseRows.map((c) => ({
            notebookId: c.notebookId,
            name: c.name,
            totalHours: c.totalHours,
            updatedAt: c.updatedAt,
            stages: {
              schedule: c.stageStatus.schedule.confirmed,
              design: c.stageStatus.design.confirmed,
              ppt: c.stageStatus.ppt.confirmed,
              lecture: c.stageStatus.lecture.confirmed,
              quiz: c.stageStatus.quiz?.confirmed || false,        // v4.3.3
              homework: c.stageStatus.homework?.confirmed || false, // v4.3.3
              video: c.stageStatus.video.confirmed,
              report: c.stageStatus.report.confirmed,
            },
            memorySaved: c.memorySaved,
          })),
          avgRegenerations: '—',
        },
      };
    } catch (e) {
      console.error('[workbench:getStats]', e);
      return { success: false, error: e.message };
    }
  });

  /**
   * v4.3.3 · P0-1 数据恢复 IPC
   *   返回 migration 001 扫描出的可恢复 artifact 列表
   */
  ipcMain.handle('workbench:listRecoverable', async () => {
    try {
      const { db } = getDeps();
      if (!db) return { success: false, error: 'Database not initialized' };
      const list = (await db.getGlobalState('_recoverable')) || [];
      return {
        success: true,
        data: {
          recoverable: list,
          updatedAt: (await db.getGlobalState('_recoverableUpdatedAt')) || null,
        },
      };
    } catch (e) {
      console.error('[workbench:listRecoverable]', e);
      return { success: false, error: e.message };
    }
  });

  /**
   * v4.3.3 · 把某个 recoverable artifact 状态从 'deleted' 改回 'draft'
   *   不删任何东西，仅"取消标记"
   */
  ipcMain.handle('workbench:restoreArtifact', async (event, payload = {}) => {
    try {
      const { db } = getDeps();
      if (!db) return { success: false, error: 'Database not initialized' };
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };
      if (typeof db.updateArtifact !== 'function') return { success: false, error: 'db.updateArtifact 不可用' };
      const updated = await db.updateArtifact(artifactId, {
        status: 'draft',
        restoredAt: new Date().toISOString(),
        restoredFrom: payload.reason || 'P0-1 数据找回',
      });
      // 同步移出 _recoverable 列表
      const rec = await db.getGlobalState('_recoverable');
      if (Array.isArray(rec)) {
        await db.setGlobalState('_recoverable', rec.filter((r) => Number(r.id) !== artifactId));
      }
      return { success: true, data: { artifactId, status: 'draft', updated } };
    } catch (e) {
      console.error('[workbench:restoreArtifact]', e);
      return { success: false, error: e.message };
    }
  });

  /**
   * 一键打开历史 artifact：
   *   - 更新该 notebook 的 sessionContext（设 active 字段指向该 artifact）
   *   - 返回该 artifact 所属 stage，让前端跳过去
   */
  ipcMain.handle('workbench:openHistoryArtifact', async (event, payload = {}) => {
    try {
      const { db } = getDeps();
      if (!db) return { success: false, error: 'Database not initialized' };

      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(notebookId) || !Number.isFinite(artifactId)) {
        return { success: false, error: 'notebookId / artifactId 无效' };
      }

      const artifact = await db.getArtifactById(artifactId);
      if (!artifact) return { success: false, error: '未找到该 artifact' };

      const stage = artifact.stage || inferStageFromType(artifact.type);
      // v4.3.3 Codex Round 3 #3：补 quiz_set / homework_set / video_prompt（新主类型）
      //   micro_video_plan 作为 legacy alias 仍保留兼容老 artifact
      const fieldMap = {
        design_doc: 'activeDesignArtifactId',
        lecture_final: 'activeLectureArtifactId',
        ppt_outline: 'activePptOutlineId',
        quiz_set: 'activeQuizId',
        homework_set: 'activeHomeworkId',
        video_prompt: 'activeMicroVideoId',
        micro_video_plan: 'activeMicroVideoId',  // legacy
        implementation_report: 'activeReportId',
      };
      const sessionField = fieldMap[artifact.type];
      const lessonNumber = Number(artifact.metadata?.lessonNumber) || null;

      const patch = {};
      if (sessionField) patch[sessionField] = artifactId;
      if (lessonNumber) patch.activeLessonNumber = lessonNumber;

      let newSession = null;
      if (typeof db.updateSessionContext === 'function' && Object.keys(patch).length > 0) {
        newSession = await db.updateSessionContext(notebookId, patch);
      }

      return {
        success: true,
        data: {
          stage,
          artifactId,
          artifactType: artifact.type,
          notebookId,
          sessionContext: newSession,
          // 如果是文件型 artifact，前端可直接开打文件
          storagePath: artifact.storagePath || '',
        }
      };
    } catch (e) {
      console.error('[workbench:openHistoryArtifact]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 教师日志枢纽 P1：下载单个产物（按类型导成成品 + 弹保存框选位置）──
  ipcMain.handle('workbench:downloadArtifact', async (event, payload = {}) => {
    try {
      const { db, mainWindow } = getDeps();
      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      const artifact = items.find((a) => Number(a.id) === artifactId);
      if (!artifact) return { success: false, error: '找不到该产物' };
      const m = DL_META[artifact.type];
      if (!m) return { success: false, error: `暂不支持下载该类型：${artifact.type}` };
      const notebook = await db.getNotebookById(notebookId);
      const picked = await dialog.showSaveDialog(mainWindow || null, {
        title: `下载${m.label}`,
        defaultPath: dlDefaultName(artifact, notebook),
        filters: [{ name: m.label, extensions: [m.ext] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      let outPath = picked.filePath;
      if (!outPath.toLowerCase().endsWith('.' + m.ext)) outPath += '.' + m.ext;
      await exportArtifactToFile(artifact, notebook, outPath, db);
      return { success: true, data: { filePath: outPath } };
    } catch (e) {
      console.error('[workbench:downloadArtifact]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 教师日志枢纽 P1：按节下载 PPT（补"逐节单独导出"缺口）──
  ipcMain.handle('workbench:downloadLessonPpt', async (event, payload = {}) => {
    try {
      const { db, mainWindow } = getDeps();
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber);
      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId, type: 'ppt_outline', stage: 'ppt' }) : [];
      const artifact = items
        .filter((a) => a.status !== 'deleted' && Number(a.metadata?.lessonNumber) === lessonNumber)
        .sort((a, b) => Number(b.id) - Number(a.id))[0];
      if (!artifact) return { success: false, error: `第${lessonNumber}节暂无 PPT，无法下载` };
      const notebook = await db.getNotebookById(notebookId);
      const picked = await dialog.showSaveDialog(mainWindow || null, {
        title: `下载第${lessonNumber}节 PPT`,
        defaultPath: dlDefaultName(artifact, notebook),
        filters: [{ name: 'PowerPoint', extensions: ['pptx'] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      let outPath = picked.filePath;
      if (!outPath.toLowerCase().endsWith('.pptx')) outPath += '.pptx';
      await exportArtifactToFile(artifact, notebook, outPath, db);
      return { success: true, data: { filePath: outPath } };
    } catch (e) {
      console.error('[workbench:downloadLessonPpt]', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register };
