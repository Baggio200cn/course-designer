/**
 * v2 课程资料 handlers（Phase-10 · 第 0 阶段）
 *
 * 处理的 channel：
 *   v2:extractCourseContext   从已上传素材抽取「课程语境档案」（AI 调用）
 *   v2:saveCourseContext      保存老师校对后的档案
 *   v2:confirmCourseContext   确认（下游 schedule 生成时会读它）
 *   v2:getCourseContext       读取当前 notebook 的档案 artifact
 *   v2:saveCourseMaterials    保存/更新素材池（老师在第 0 阶段补传或删除）
 *
 * 设计对齐 schedule.handlers.js（同构：generate / save / confirm / get），
 * 数据持久化同样直接走 db.createArtifact / updateArtifact（runtime 不动策略）。
 */
const courseCtxSvc = require('../../services/course-context.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');

const TYPE = 'course_context';
const STAGE = 'material';

function register(ipcMain, getDeps) {
  const pickNotebook = (db, ensureState, notebookId) => {
    const nb = ensureState ? ensureState(db.getNotebookById(notebookId)) : db.getNotebookById(notebookId);
    return nb;
  };

  const latestArtifact = (db, notebookId) => {
    const list = (db.getArtifactsByNotebook ? db.getArtifactsByNotebook(notebookId) : []) || [];
    return list
      .filter((a) => a.type === TYPE)
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0] || null;
  };

  // ── 素材池保存（老师在第 0 阶段上传/删除文件）────────────────────────────
  ipcMain.handle('v2:saveCourseMaterials', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      const materials = Array.isArray(payload.materials) ? payload.materials : [];
      db.updateNotebook(notebookId, { courseMaterials: materials });
      return { success: true, data: { count: materials.length } };
    } catch (error) {
      console.error('[v2:saveCourseMaterials]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 抽取 ────────────────────────────────────────────────────────────────
  ipcMain.handle('v2:extractCourseContext', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      const materials = Array.isArray(payload.materials) && payload.materials.length
        ? payload.materials
        : (Array.isArray(nb.courseMaterials) ? nb.courseMaterials : []);
      if (!materials.length) {
        return { success: false, error: '还没有上传任何课程文件——请先上传课程标准 / 人才培养方案等' };
      }

      const cfg = resolveProviderConfig({ db, payload, purpose: 'course_context' });
      const aiClient = createAiClientByConfig(cfg);

      const result = await courseCtxSvc.extract({
        aiClient,
        materials,
        courseMeta: { courseName: nb.name, teacher: nb.teacher, school: nb.school },
      });
      if (!result.success) return result;

      const artifact = db.createArtifact({
        notebookId,
        type: TYPE,
        stage: STAGE,
        title: `课程语境档案 · ${nb.name || '课程'}`,
        content: result.data.context,
        confirmed: false,
        status: 'draft',
        metadata: {
          generatedBy: 'course-context.service',
          phase: 'phase-10',
          materialStat: result.data.materialStat,
          chapterCount: (result.data.context.chapters || []).length,
        },
      });

      return {
        success: true,
        data: {
          notebookId,
          artifactId: artifact?.id,
          context: result.data.context,
          anchorCheck: result.data.anchorCheck,
          materialStat: result.data.materialStat,
        },
      };
    } catch (error) {
      console.error('[v2:extractCourseContext]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 保存（老师校对后）────────────────────────────────────────────────────
  ipcMain.handle('v2:saveCourseContext', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };
      if (!payload.context || typeof payload.context !== 'object') return { success: false, error: 'context 无效' };

      // 老师改过 → 回到草稿态（与其余阶段一致：保存 = 撤销确认）
      const artifact = db.updateArtifact(artifactId, {
        content: payload.context,
        confirmed: false,
        status: 'draft',
      });
      return { success: true, data: { artifact } };
    } catch (error) {
      console.error('[v2:saveCourseContext]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 确认 ────────────────────────────────────────────────────────────────
  ipcMain.handle('v2:confirmCourseContext', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const artifactId = Number(payload.artifactId);
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };

      const artifact = db.updateArtifact(artifactId, { confirmed: true, status: 'confirmed' });

      // 上游 material 改 → 下游整链标 dirty（与其余阶段同款，v4.3.3 Codex #5 机制）
      if (typeof db.markDownstreamDirty === 'function') {
        try { db.markDownstreamDirty(notebookId, STAGE, 'course-context-confirmed'); } catch (_) { /* 非致命 */ }
      }
      if (typeof syncWorkflowStageAvailability === 'function' && Number.isFinite(notebookId)) {
        try { syncWorkflowStageAvailability(notebookId, {}); } catch (_) { /* 非致命 */ }
      }
      return { success: true, data: { artifact } };
    } catch (error) {
      console.error('[v2:confirmCourseContext]', error);
      return { success: false, error: error.message };
    }
  });

  // ── 读取 ────────────────────────────────────────────────────────────────
  ipcMain.handle('v2:getCourseContext', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      const artifact = latestArtifact(db, notebookId);
      return {
        success: true,
        data: {
          artifactId: artifact?.id || null,
          context: artifact?.content || null,
          confirmed: Boolean(artifact?.confirmed),
          materials: Array.isArray(nb.courseMaterials) ? nb.courseMaterials : [],
        },
      };
    } catch (error) {
      console.error('[v2:getCourseContext]', error);
      return { success: false, error: error.message };
    }
  });
}

module.exports = { register };
