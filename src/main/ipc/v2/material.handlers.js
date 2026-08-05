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
  /**
   * v2:previewCourseInfoFromFiles — 建课前预读（2026-08-06 老师需求）
   *
   * 老师原话：「这张表的使用性质发生变化，它应该是以上传文件为主，
   *            根据上传文件的内容，自动匹配填写各个栏目的内容，空白处可以手动填写」
   *
   * 与 v2:extractCourseContext 的区别：
   *   那个要 notebookId（课程已建），本接口**建课之前**就能用——
   *   老师刚传完文件、课还没建，就得把表单栏目填上。
   *   因此不落库、不产 artifact，只返回可直接回填表单的字段。
   *
   * H14：读不到的字段一律不返回该键，前端保持空白等老师填，**绝不回填猜测值**。
   */
  ipcMain.handle('v2:previewCourseInfoFromFiles', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const materials = Array.isArray(payload.materials) ? payload.materials.filter((m) => String(m && m.text || '').trim()) : [];
      if (!materials.length) return { success: false, error: '请先上传课程文件' };

      const cfg = resolveProviderConfig({ db, payload, purpose: 'course_context' });
      const aiClient = createAiClientByConfig(cfg);
      const r = await courseCtxSvc.extract({ aiClient, materials, courseMeta: {} });
      if (!r.success) return r;

      const c = r.data.context || {};
      const pc = c.programContext || {};
      const res = c.courseResources || {};
      const join = (a) => (Array.isArray(a) ? a.filter(Boolean).join('、') : '');

      // 只回填**素材里真实读到**的字段；读不到就不放这个键
      const form = {};
      if (c.courseName) form.name = c.courseName;
      if (c.teacher) form.teacher = c.teacher;
      if (c.school) form.school = c.school;
      if (c.totalHours) form.totalHours = String(c.totalHours);
      if (c.hoursPerSession) form.hoursPerSession = String(c.hoursPerSession);
      if (c.minutesPerHour) form.minutesPerHour = String(c.minutesPerHour);
      if (res.textbook) form.textbook = res.textbook;
      if (join(res.softwareTools)) form.softwareTools = join(res.softwareTools);
      if (join(res.industryScenarios)) form.industryScenarios = join(res.industryScenarios);
      if (res.referencedStandard) form.teachingMaterials = res.referencedStandard;
      if (join(pc.supportedJobRoles)) form.jobTargets = join(pc.supportedJobRoles);
      if (pc.learnerProfile) form.learnerProfile = pc.learnerProfile;
      else if (join(pc.prerequisiteCourses)) {
        form.learnerProfile = '已修先修课程：' + join(pc.prerequisiteCourses);
      }
      if (c.courseGoal || pc.courseRole) {
        form.description = [pc.majorName ? ('所属专业：' + pc.majorName) : '', pc.courseRole || '', c.courseGoal || '']
          .filter(Boolean).join('；');
      }

      return {
        success: true,
        data: {
          form,
          filledKeys: Object.keys(form),
          chapters: (c.chapters || []).map((x) => ({ no: x.no, title: x.title, hours: x.hours })),
          unresolved: c.unresolved || [],
          _context: c,          // 建课后可直接存为档案，省一次 AI 调用
        },
      };
    } catch (error) {
      console.error('[v2:previewCourseInfoFromFiles]', error);
      return { success: false, error: error.message };
    }
  });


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
