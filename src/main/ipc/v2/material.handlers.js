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
const { shell } = require('../../host/electron');
const courseCtxSvc = require('../../services/course-context.service');
const materialWrite = require('../../services/course-material-write.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');

const TYPE = 'course_context';
const STAGE = 'material';

function register(ipcMain, getDeps) {
  require('./material-improvement.handlers').register(ipcMain, getDeps);
  require('./material-intake-audit.handlers').register(ipcMain, getDeps);
  require('./normalized-web-material.handlers').register(ipcMain, getDeps, { onMaterialSaved: notebookId => scheduleIndexBuild(notebookId) });
  ipcMain.handle('v2:getMaterialVisual', async (_event, payload = {}) => {
    try { return { success: true, data: await require('../../services/material-visual-read.service').read(getDeps().db, payload) }; }
    catch (error) { return { success: false, code: error.code || 'MATERIAL_VISUAL_UNAVAILABLE', error: '无法读取对应原图，请核对资料版本及访问权限。' }; }
  });
  const pickNotebook = async (db, ensureState, notebookId) => {
    const nb = ensureState ? ensureState(await db.getNotebookById(notebookId)) : await db.getNotebookById(notebookId);
    return nb;
  };

  const latestArtifact = async (db, notebookId) => {
    const list = await db.getArtifactsByNotebook(notebookId);
    return list
      .filter((a) => a.type === TYPE)
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0] || null;
  };

  // ── 素材池保存（老师在第 0 阶段上传/删除文件）────────────────────────────
  ipcMain.handle('v2:draftMaterialUnderstanding', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      if (!Number.isSafeInteger(notebookId) || notebookId <= 0) return { success: false, code: 'BAD_ARGS', error: '课程编号无效。' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, code: 'NOT_FOUND', error: '课程不存在或无权访问。' };
      const service = require('../../services/material-understanding.service');
      const context = service.prepare(notebook, payload, await db.getArtifactsByNotebook(notebookId));
      if (payload.preflightOnly === true) return { success: true, data: { scheduleFingerprint: context.scheduleFingerprint } };
      const config = await resolveProviderConfig({ db, payload, purpose: 'course_context' });
      let visionClient = null;
      if (context.selected.some(item => item.coverage.unrecognizedImageText)) {
        try {
          const visionConfig = await resolveProviderConfig({ db, payload: {}, purpose: 'vision' });
          if (visionConfig.provider === 'moma') visionClient = createAiClientByConfig(visionConfig);
        } catch (_) { /* The draft records unread images instead of guessing or changing providers. */ }
        await service.augmentVisual(context, visionClient, async progress => { await event?.__job?.setProgress?.(progress); });
      }
      const result = await service.draft(createAiClientByConfig(config), context, async progress => {
        await event?.__job?.setProgress?.(progress);
      });
      return { success: true, data: await service.saveDraft(db, notebookId, result) };
    } catch (error) {
      return { success: false, code: error.code || 'UNDERSTANDING_FAILED', error: error.message };
    }
  });
  ipcMain.handle('v2:adoptMaterialUnderstanding', async (_event, payload = {}) => {
    try {
      return { success: true, data: await require('../../services/material-understanding.service').adopt(getDeps().db, Number(payload.notebookId), payload) };
    } catch (error) {
      return { success: false, code: error.code || 'UNDERSTANDING_ADOPTION_FAILED', error: error.message };
    }
  });

  ipcMain.handle('v2:draftMaterialClassification', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const notebookId = Number(payload.notebookId);
      if (!Number.isSafeInteger(notebookId) || notebookId <= 0) return { success: false, code: 'BAD_ARGS', error: '课程编号无效。' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, code: 'NOT_FOUND', error: '课程不存在或无权访问。' };
      const classification = require('../../services/material-classification.service');
      const context = classification.prepare(notebook, payload, await db.getArtifactsByNotebook(notebookId));
      if (payload.preflightOnly === true) return { success: true, data: { scheduleFingerprint: context.scheduleFingerprint } };
      const config = await resolveProviderConfig({ db, payload, purpose: 'course_context' });
      const result = await classification.draft(createAiClientByConfig(config), context);
      const latest = await db.getNotebookById(notebookId);
      if (!latest || materialWrite.fingerprint(latest.courseMaterials) !== context.expectedFingerprint) {
        return { success: false, code: 'MATERIALS_CHANGED', error: '起草期间素材已更新，请载入最新素材后重新分类。' };
      }
      classification.assertSchedule(await db.getArtifactsByNotebook(notebookId), context.scheduleFingerprint);
      return { success: true, data: result };
    } catch (error) {
      return { success: false, code: error.code || 'CLASSIFICATION_FAILED', error: error.message };
    }
  });

  ipcMain.handle('v2:saveCourseMaterials', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = await pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      if (!Array.isArray(payload.materials)) return { success: false, code: 'BAD_ARGS', error: '素材列表无效，未更改服务器内容。' };
      const materials = payload.materials;
      const beforeCommit = payload.expectedScheduleFingerprint == null ? null : async () => {
        require('../../services/material-classification.service').assertSchedule(await db.getArtifactsByNotebook(notebookId), payload.expectedScheduleFingerprint);
      };
      const saved = await materialWrite.replace(db, notebookId, materials, payload.expectedFingerprint, beforeCommit);
      await scheduleIndexBuild(notebookId, materials);   // 2026-09-08 素材一变就补向量索引（Worker 里跑，不阻断保存）
      // 2026-08-27 老师反馈「完成此阶段，课程资料显示还是空」：素材此前只进 DB，
      //   磁盘 00-课程资料 从无副本 → 课程库按磁盘实况显示永远是空。
      //   现每次保存把素材文本镜像成「素材-xx.md」；只增删本前缀的文件，
      //   老师自己放的文件不动（auto-archive 纪律 2：单向副本，删了不影响系统内产物）。
      try {
        const ws = require('../../services/workspace-dir.service');
        const fs = require('fs');
        const path = require('path');
        const dir = await ws.ensureStageDir({ db, courseName: nb.name, stage: 'material' });
        const keep = new Set();
        for (const m of materials) {
          const text = String((m && m.text) || '').trim();
          if (!text) continue;
          const base = ws.safeName(String(m.fileName || m.name || '素材').replace(/\.[A-Za-z0-9]+$/, ''), '素材');
          const fname = `素材-${base}.md`;
          keep.add(fname);
          fs.writeFileSync(path.join(dir, fname), text, 'utf8');
        }
        for (const f of fs.readdirSync(dir)) {
          if (/^素材-.*\.md$/.test(f) && !keep.has(f)) {
            try { fs.unlinkSync(path.join(dir, f)); } catch (_) {}
          }
        }
      } catch (e) { console.warn('[v2:saveCourseMaterials] 素材镜像落盘失败（不阻断保存）：' + e.message); }
      return { success: true, data: { count: materials.length, materialsFingerprint: saved.fingerprint } };
    } catch (error) {
      console.error('[v2:saveCourseMaterials]', error);
      return { success: false, error: error.message, code: error.code };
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

      const cfg = await resolveProviderConfig({ db, payload, purpose: 'course_context' });
      const aiClient = createAiClientByConfig(cfg);
      const onProgress = async (progress) => {
        try { await event?.__job?.setProgress(progress); }
        catch (error) { console.warn('[course-info] progress write failed:', error.message); }
      };
      await onProgress({ step: 0, total: materials.length, text: `正在读取 ${materials.length} 份素材…` });
      const r = await courseCtxSvc.extract({ aiClient, materials, courseMeta: {}, onProgress });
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
      // 2026-09-26 台账 C1：大纲写「第 1–12 课时」、每模块 2 课时，AI 把每次课学时填成 1 → 排出 12 次课。
      //   素材里没有"每次 / 每节 N 学时"这类明说时不回填（H14：读不到就留空让老师补），并写进 unresolved。
      const allText = materials.map((m) => String(m.text || '')).join('\n');
      const perSessionEvidence = /每(次课?|节课?|讲|周)[^。\n]{0,10}?\d+\s*(学时|课时)|\d+\s*(学时|课时)\s*[\/／]\s*(次|节|周)|连堂|每次\s*\d+\s*(学时|课时)/.test(allText);
      const hpsUnresolved = [];
      if (c.hoursPerSession && perSessionEvidence) form.hoursPerSession = String(c.hoursPerSession);
      else if (c.hoursPerSession) hpsUnresolved.push({ field: 'hoursPerSession', askTeacher: `素材没有明说"每次课几学时"（AI 猜的是 ${c.hoursPerSession}），请按课表填：每次课 1 学时还是 2 学时？` });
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
          unresolved: [].concat(c.unresolved || [], hpsUnresolved),
          _context: c,          // 建课后可直接存为档案，省一次 AI 调用
        },
      };
    } catch (error) {
      console.error('[v2:previewCourseInfoFromFiles]', error);
      return { success: false, error: error.message };
    }
  });


  // ── 2026-09-08 素材段落向量索引（老师拍板「向量检索开工」）────────────────────
  //   素材保存后投一张单（幂等键 = 课 + 素材指纹），Worker 里逐段嵌入落库；检索时缺的段当场补（≤40 段）。
  const scheduleIndexBuild = async (notebookId, materials) => {
    try {
      if (!await getDeps().db.getApiKey('ai_provider')) return null;
      const ja = global.__yukeJobs && global.__yukeJobs.enabled ? global.__yukeJobs : null;
      if (!ja) return null;
      // 2026-09-19：幂等键改为「一门课一张」（原来带素材指纹：老师每传一份文件指纹就变 → 同一门课并行好几张单，
      //   各自把整本教材重嵌一遍，事故当天 4 张同课索引单填满了全部执行槽）。在排队 / 在跑时再保存 → 复用同一张；
      //   单子收尾时自己复查指纹，期间素材变过就在同一张单里补一轮（见 handler）。
      const { job } = await ja.enqueue({ channel: 'v2:buildMaterialIndex', payload: { notebookId }, idempotencyKey: 'mindex:' + notebookId, scope: { notebookId, lessonNumber: null } });
      return job ? job.id : null;
    } catch (e) { console.warn('[material-index] 投建索引单失败（不阻断保存）：' + e.message); return null; }
  };
  // 2026-09-08 来源契约三档（课程级）：textbook / balanced / free，存 workflowState.sourceMode
  ipcMain.handle('v2:setSourceMode', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const { MODES } = require('../../services/source-contract.service');
      const mode = String(payload.mode || '');
      if (!MODES[mode]) return { success: false, error: `档位无效：${mode}（可选 ${Object.keys(MODES).join(' / ')}）` };
      await db.upsertWorkflowState(notebookId, { sourceMode: mode });
      return { success: true, data: { sourceMode: mode, label: MODES[mode].label } };
    } catch (e) { return { success: false, error: e.message }; }
  });
  ipcMain.handle('v2:buildMaterialIndex', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = await pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const { createEmbeddingClient } = require('../../api/ark-embedding-client');
      const embed = await createEmbeddingClient(db);
      if (!embed) return { success: true, data: { skipped: true, reason: '未启用向量检索（无 API Key 或 YUKE_VECTOR_RETRIEVAL=0）' } };
      const mi = require('../../services/material-index.service');
      const tr = require('../../services/textbook-retrieval.service');
      const jb = event && event.__job;
      const onProgress = (done, total) => { if (done % 10 === 0 || done === total) { if (jb && typeof jb.setProgress === 'function') jb.setProgress({ step: done, total, text: `嵌入 ${done}/${total} 段` }).catch(() => {}); } };
      // 一门课同一时间只有一张索引单（幂等键 = 课）；跑的过程中老师又传了素材 → 收尾时指纹变了 → 同一张单里再补一轮（最多 3 轮）
      let cur = nb; let r = null; const sum = { total: 0, existing: 0, embedded: 0, failed: 0, rounds: 0 };
      for (let round = 1; round <= 3; round += 1) {
        const mats = Array.isArray(cur.courseMaterials) ? cur.courseMaterials : [];
        const fp = mi.materialsFingerprint(mats);
        const passages = mi.passagesOf(mats, tr.splitPassages);
        console.log(`[material-index] 课 ${notebookId} 第 ${round} 轮：${passages.length} 段 → ${new Set(passages.map((p) => p.vhash || p.hash)).size} 个嵌入窗口待核对`);
        r = await mi.ensureIndex({ db, embed, passages, onProgress });
        sum.total = r.total; sum.existing = r.existing; sum.embedded += r.embedded; sum.failed = r.failed; sum.rounds = round;
        if (jb && typeof jb.isCancelled === 'function' && jb.isCancelled()) break;
        cur = await pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
        if (!cur || mi.materialsFingerprint(Array.isArray(cur.courseMaterials) ? cur.courseMaterials : []) === fp) break;
      }
      console.log(`[material-index] 课 ${notebookId}：${sum.total} 段，已有 ${sum.existing}，新嵌 ${sum.embedded}，失败 ${sum.failed}（${sum.rounds} 轮）`);
      return { success: sum.failed === 0 || sum.embedded > 0, data: sum, ...(sum.failed ? { error: `${sum.failed} 段嵌入失败` } : {}) };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:extractCourseContext', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = await pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      const materials = Array.isArray(payload.materials) && payload.materials.length
        ? payload.materials
        : (Array.isArray(nb.courseMaterials) ? nb.courseMaterials : []);
      if (!materials.length) {
        return { success: false, error: '还没有上传任何课程文件——请先上传课程标准 / 人才培养方案等' };
      }

      const cfg = await resolveProviderConfig({ db, payload, purpose: 'course_context' });
      const aiClient = createAiClientByConfig(cfg);

      const result = await courseCtxSvc.extract({
        aiClient,
        materials,
        courseMeta: { courseName: nb.name, teacher: nb.teacher, school: nb.school },
      });
      if (!result.success) return result;

      const artifact = await db.createArtifact({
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
      if (payload.preparationHandoff) {
        const artifact = await require('../../services/preparation-handoff.service').createDraft(db, Number(payload.notebookId), payload.preparationHandoff);
        return { success: true, data: { artifact } };
      }
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };
      if (!payload.context || typeof payload.context !== 'object') return { success: false, error: 'context 无效' };

      // 老师改过 → 回到草稿态（与其余阶段一致：保存 = 撤销确认）
      const artifact = await db.updateArtifact(artifactId, {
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

      const draft = await db.getArtifactById(artifactId);
      if (!draft || draft.type !== TYPE || Number(draft.notebookId) !== notebookId) {
        return { success: false, error: '找不到本课的备课档案。' };
      }
      if (draft.content?.preparationHandoff) {
        require('../../services/preparation-handoff.service').validateCurrent(draft, await db.getNotebookById(notebookId));
      }
      const artifact = await db.updateArtifact(artifactId, { confirmed: true, status: 'confirmed' });

      // 上游 material 改 → 下游整链标 dirty（与其余阶段同款，v4.3.3 Codex #5 机制）
      if (typeof db.markDownstreamDirty === 'function') {
        try { await db.markDownstreamDirty(notebookId, STAGE, 'course-context-confirmed'); } catch (_) { /* 非致命 */ }
      }
      if (typeof syncWorkflowStageAvailability === 'function' && Number.isFinite(notebookId)) {
        try { await syncWorkflowStageAvailability(notebookId, {}); } catch (_) { /* 非致命 */ }
      }
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: STAGE, artifactId, channel: 'v2:confirmCourseContext' });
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
      const nb = await pickNotebook(db, ensureNotebookWorkspaceState, notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      const artifact = await latestArtifact(db, notebookId);
      const understandingArtifacts = await db.getArtifactsByNotebook(notebookId);
      const understanding = understandingArtifacts.filter(item => item.type === 'material_understanding_draft' && item.status !== 'deleted')
        .sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt) || Number(right.id) - Number(left.id))[0];
      const understandingCurrent = understanding?.content?.expectedFingerprint === materialWrite.fingerprint(nb.courseMaterials)
        && understanding?.content?.scheduleFingerprint === require('../../services/material-classification.service').scheduleBasis(understandingArtifacts).scheduleFingerprint;
      return {
        success: true,
        data: {
          artifactId: artifact?.id || null,
          context: artifact?.content || null,
          confirmed: Boolean(artifact?.confirmed),
          materialUnderstanding: {
            latestDraft: understanding && !understanding.metadata?.adoption && understandingCurrent ? { ...understanding.content, draftId: understanding.id } : null,
            staleDraft: Boolean(understanding && !understanding.metadata?.adoption && !understandingCurrent),
            lastReview: understanding?.metadata?.adoption ? { ...understanding.metadata.adoption, arrangement: { ...understanding.content, draftId: understanding.id } } : null,
          },
          materialsFingerprint: materialWrite.fingerprint(nb.courseMaterials),
          ...(payload.includeCurrentRevisions === true ? { currentMaterialRevisions: Object.fromEntries(
            (nb.courseMaterials || []).filter(m => m?.id != null).map(m => [m.id, require('../../services/material-version.service').materialRevision(m)])
          ) } : {}),
          materialVersions: (Array.isArray(nb.courseMaterialVersions) ? nb.courseMaterialVersions : []).map(record => ({
            key: record.key, revision: record.revision, recordedAt: record.recordedAt,
            fileName: record.material?.fileName || record.material?.name || '素材',
            ...(payload.includeMaterialVersions === true ? { material: record.material } : {}),
          })),
          materials: (Array.isArray(nb.courseMaterials) ? nb.courseMaterials : []).map((m) => require('../../services/notebook-slim.service').slimMaterial(m, { keepText: true })),   // 2026-09-08 编辑页要正文，不要 segments（1.9 MB）
        },
      };
    } catch (error) {
      console.error('[v2:getCourseContext]', error);
      return { success: false, error: error.message };
    }
  });

  // ══════════════════════════════════════════════════════════════════════════
  // 2026-08-06 老师方案 A：教材支撑度审计 + 缺口检索建议 + 老师确认后入库
  //
  //   老师原提案是「相关性不足 → 机器自动上网搜、自动塞进素材池」。
  //   讨论后拍板走 A：**机器可以找，但不能自己决定用**。理由：
  //     ① 整个系统的可信度建立在"内容可溯源到老师认可的素材"，
  //        网上抓来的内容老师没审过却会以同等权威进入讲稿，会作废这个抓手；
  //     ② 讲稿是老师要在课堂上说出口的话，内容出错是教学事故，责任在老师；
  //     ③ 版权：自动抓取网络内容整段塞进产物与老师上传自己教材节选性质不同；
  //     ④ 相关性 0% 时最有价值的信息恰恰是"你可能传错文件了"，自动补料会掩盖它。
  //   所以：审计（L0）→ 检索建议（L1）→ 老师自己挑（L2）→ 确认后入库（L3）。
  // ══════════════════════════════════════════════════════════════════════════
  ipcMain.handle('v2:auditTextbookCoverage', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber) || 0;
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      const items = await db.getArtifactsByNotebook(notebookId);
      const { pickLatestArtifactByLesson } = require('../../v2/artifact-lesson');
      const designArt = lessonNumber
        ? pickLatestArtifactByLesson(items, 'design_doc', 'design', lessonNumber)
        : items.filter((a) => a.type === 'design_doc' && a.status !== 'deleted')
            .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (!designArt || !designArt.content) {
        return { success: false, error: '还没有本节的教学设计 —— 支撑度审计需要它的重难点和环节时长' };
      }

      const { computeNarrationBudget } = require('../../services/lecture-budget.service');
      const retrieval = require('../../services/textbook-retrieval.service');
      const budget = computeNarrationBudget(designArt.content, { speakingRate: payload.speakingRate });
      const report = retrieval.auditCoverage(
        Array.isArray(nb.courseMaterials) ? nb.courseMaterials : [],
        designArt.content,
        budget
      );
      // L1：每个缺口配好可直接点开的搜索链接（老师自己挑，不自动抓）
      report.gaps = (report.gaps || []).map((g) => ({
        ...g,
        searchUrls: retrieval.buildSearchUrls(g.queries && g.queries[0]),
      }));
      return { success: true, data: { report, budget, lessonNumber, designArtifactId: designArt.id } };
    } catch (e) {
      console.error('[v2:auditTextbookCoverage]', e);
      return { success: false, error: e.message };
    }
  });

  // L2：把搜索页在系统浏览器打开（不在应用内抓，老师自己判断哪个来源可信）
  ipcMain.handle('v2:openSearchForGap', async (event, payload = {}) => {
    try {
      const url = String(payload.url || '');
      if (!/^https:\/\//i.test(url)) return { success: false, error: '只允许 https 链接' };
      await shell.openExternal(url);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  // 2026-08-08 老师反馈（教学课件·内容素材）：「额外加一个可以添加网站链接，然后 AI 解析」。
  //   只抓正文返回给前端（老师在解读框里改完确认才入参考），**不直接入库**——
  //   与 adoptWebMaterial（直接进素材库）职责分开。抓取仍走 web-extractor（H13）。
  ipcMain.handle('v2:extractWebText', async (event, payload = {}) => {
    try {
      const url = String(payload.url || '').trim();
      if (!/^https?:\/\//i.test(url)) return { success: false, error: '请粘贴 http(s) 链接' };
      const extractor = require('../../services/web-extractor.service');
      if (typeof extractor.extractFromUrl !== 'function') return { success: false, error: 'web-extractor 接口不可用' };
      const res = await extractor.extractFromUrl(url, payload.fullText === true ? { fullText: true, publicOnly: true } : {});
      // 2026-09-06 老师实测（课件参考区贴链接必报"没抓到正文"）：抽取器返回 { success, data: { text, title } }，
      //   这里一直读的是 res.text——形状对不上，从写出来那天起没通过过一条链接。抽取器自己的错误也要原样带出来。
      if (res && res.success === false) return { success: false, error: `这个链接没抓到正文：${res.error || '抽取器未说明原因'}——可换一个来源` };
      const body = (res && res.data) || res || {};
      const text = String(body.text || body.content || body.markdown || '').trim();
      if (!text) return { success: false, error: '这个链接没抓到正文（可能需要登录或是纯图片页），请换一个来源' };
      const LIMIT = payload.fullText === true ? text.length : 12000;
      return {
        success: true,
        data: {
          title: String(body.title || '').slice(0, 120),
          text: text.length > LIMIT ? text.slice(0, LIMIT) + `…（已截断 ${LIMIT} 字）` : text,
          chars: text.length,
          extraction: text.length > LIMIT ? { ...(body.extraction || {}), state: 'partial', truncated: true, limitChars: LIMIT } : body.extraction,
          ...(payload.fullText === true ? { markdown: body.markdown || text } : {}),
        },
      };
    } catch (e) {
      console.error('[v2:extractWebText]', e);
      return { success: false, error: e.message };
    }
  });

  // L3：老师把挑好的链接贴回来 → 走 web-extractor 抓正文（H13）→ 存为素材
  //     标记 kind='网络素材·已确认'，与「教材原文」区分，讲稿出处标注也会区分。
  ipcMain.handle('v2:adoptWebMaterial', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const url = String(payload.url || '').trim();
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!/^https?:\/\//i.test(url)) return { success: false, error: '请粘贴 http(s) 链接' };
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };

      // H13：URL 抓取必须走 web-extractor.service.js，不允许内嵌 fetch / BrowserWindow
      const extractor = require('../../services/web-extractor.service');
      const fn = extractor.extractFromUrl;
      if (typeof fn !== 'function') return { success: false, error: 'web-extractor 接口不可用' };
      const res = await fn(url);
      // 2026-09-06 老师实测（课件参考区贴链接必报"没抓到正文"）：抽取器返回 { success, data: { text, title } }，
      //   这里一直读的是 res.text——形状对不上，从写出来那天起没通过过一条链接。抽取器自己的错误也要原样带出来。
      if (res && res.success === false) return { success: false, error: `这个链接没抓到正文：${res.error || '抽取器未说明原因'}——可换一个来源` };
      const body = (res && res.data) || res || {};
      const text = String(body.text || body.content || body.markdown || '').trim();
      if (!text) return { success: false, error: '这个链接没抓到正文（可能需要登录或是纯图片页），请换一个来源' };

      const saved = await materialWrite.append(db, notebookId, {
        kind: '网络素材·已确认',
        fileName: String(body.title || url).slice(0, 120),
        sourceUrl: url,
        adoptedAt: new Date().toISOString(),
        chars: text.length,
        text,
      });
      const list = saved.materials;
      await scheduleIndexBuild(notebookId, list);   // 2026-09-08 网址素材也进向量索引
      return { success: true, data: { count: list.length, chars: text.length, title: body.title || '', materialsFingerprint: saved.fingerprint } };
    } catch (e) {
      console.error('[v2:adoptWebMaterial]', e);
      return { success: false, error: e.message };
    }
  });


  // L2 升级（2026-08-07）：接方舟 Responses API 的 web_search 工具，
  //   直接返回**候选清单**（标题/来源/摘要/链接），老师勾选后再入库。
  //   仍然不自动采纳——这是方案 A 的前提，改了就等于推翻老师的拍板。
  //   接口事实由真实请求探明：引用在 message.content[0].annotations[]。
  ipcMain.handle('v2:searchGapCandidates', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const query = String(payload.query || '').trim();
      if (!query) return { success: false, error: '检索词为空' };
      // 复用现有 ARK key（无需新 key / 新账号 / bot_id）
      const { resolveProviderConfig } = require('../../api/provider-config');
      const cfg = await resolveProviderConfig({ payload, db }) || {};
      if (cfg.provider === 'moma') return { success: false, error: 'MoMA 暂未配置联网搜索接口，请上传素材或粘贴链接；未调用火山搜索。' };
      const apiKey = cfg.apiKey || cfg.api_key || cfg.key;
      if (!apiKey) return { success: false, error: '未配置 API Key（右上角「API 配置」）' };
      const search = require('../../services/search.service');
      const r = await search.searchCandidates({ apiKey, query, limit: Number(payload.limit) || 8 });
      if (!r.ok) return { success: false, error: r.reason || '检索失败' };
      return { success: true, data: r };
    } catch (e) {
      console.error('[v2:searchGapCandidates]', e);
      return { success: false, error: e.message };
    }
  });

  // 2026-08-07 教师备课空间：素材库体检。零 AI 调用。
  //   目的是**开工前**就告诉老师"哪个阶段会缺料"，而不是跑完 36 节才发现。
  //   老师实测踩到的正是这个：三份素材全是"定边界"类，进度表跑得很准，
  //   一到讲稿就 0% —— 因为缺的是"讲内容"类，而系统以前不会提前说。
  ipcMain.handle('v2:auditMaterialLibrary', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const lib = require('../../services/material-library.service');
      const report = lib.auditLibrary(Array.isArray(nb.courseMaterials) ? nb.courseMaterials : []);
      return { success: true, data: { report, tags: lib.PURPOSE_TAGS } };
    } catch (e) {
      console.error('[v2:auditMaterialLibrary]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 学校预设（2026-08-07）──────────────────────────────────────────
  //   刘老师原话：「建议在源头设定单位换算规则，不然 AI 后面自己都乱了。
  //     一个学年有两个学期，一个学期有18周，一周有两次课，一次课有两个学时」
  //   老师原提案是"首页做广纺织入口 + 通用入口"，讨论后改为**建课时选预设**：
  //   预设是数据不是代码，广纺织只是其中一条记录，别的学校可自建。
  //   H14 边界：**没选预设就一个字段都不填**，不是"先填上再让老师改"。
  ipcMain.handle('v2:listSchoolPresets', async () => {
    const { db } = getDeps();
    try {
      const sp = require('../../services/school-preset.service');
      const u = require('../../services/unit-system.service');
      return { success: true, data: { presets: await sp.list(db), contentPresets: u.CONTENT_PRESETS, contentLevels: u.CONTENT_LEVELS } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:saveSchoolPreset', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const sp = require('../../services/school-preset.service');
      const r = payload.id ? await sp.update(db, payload.id, payload) : await sp.create(db, payload);
      if (!r.ok) return { success: false, error: r.errors.join('；') };
      return { success: true, data: { preset: r.preset } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  ipcMain.handle('v2:deleteSchoolPreset', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const sp = require('../../services/school-preset.service');
      const r = await sp.remove(db, payload.id);
      if (!r.ok) return { success: false, error: r.errors.join('；') };
      return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // 老师点"选用"时调用：回传要填进表单的字段 + 与总学时的一致性校验
  ipcMain.handle('v2:applySchoolPreset', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      const sp = require('../../services/school-preset.service');
      const r = await sp.apply(db, payload.id, { totalHours: Number(payload.totalHours) || 0 });
      if (!r.ok) return { success: false, error: r.errors.join('；') };
      return { success: true, data: { fields: r.fields, consistency: r.consistency } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 课程骨架（2026-08-07 · 老师拍板的一等产物）──────────────────────
  //   从备课空间素材**确定性**提取骨架（零 AI），反向生成确认图（复刻老师那份
  //   SVG 总览的版式）。老师看图确认 → 存为 course_skeleton 产物，
  //   进度表生成以它为最高锚。比逐字段核对快十倍——这是老师选它的原因。
  ipcMain.handle('v2:buildCourseSkeleton', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const mats = Array.isArray(nb.courseMaterials) ? nb.courseMaterials : [];
      const refText = mats.map((m) => String(m.text || '')).filter(Boolean).join(String.fromCharCode(10, 10));
      if (!refText.trim()) return { success: false, error: '备课空间还没有素材——请先上传课程结构表/课标' };
      const sk = require('../../services/course-skeleton.service');
      const skeleton = sk.extractSkeleton(refText, { hoursPerSession: Number(nb.hoursPerSession) || 0 });
      if (!skeleton.ok) return { success: false, error: skeleton.gaps[0] || '无法提取骨架' };
      const svg = sk.renderSkeletonSvg(skeleton, { courseName: nb.name || '课程', weeks: Number(nb.weeksPerTerm) || 0 });
      return { success: true, data: { skeleton, svg } };
    } catch (e) {
      console.error('[v2:buildCourseSkeleton]', e);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('v2:confirmCourseSkeleton', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const skeleton = payload.skeleton;
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!skeleton || !Array.isArray(skeleton.phases) || !skeleton.phases.length) {
        return { success: false, error: '骨架为空，无法确认' };
      }
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      // 确认图落到课程工作目录，老师可直接拿去贴报告
      const sk = require('../../services/course-skeleton.service');
      const svg = String(payload.svg || '') || sk.renderSkeletonSvg(skeleton, { courseName: nb.name || '课程' });
      let svgPath = '';
      let pngPath = '';
      try {
        const ws = require('../../services/workspace-dir.service');
        const dir = await ws.ensureStageDir({ db, courseName: nb.name, stage: 'material' });
        svgPath = require('path').join(dir, '课程骨架确认图.svg');
        require('fs').writeFileSync(svgPath, svg, 'utf8');
        // 2026-08-08 老师反馈「骨架图不能预览」：Windows 双击 .svg 打不开。
        //   PNG 为主（双击就能看、可直接贴报告），SVG 留源。渲染失败不阻断确认。
        try {
          const { renderSvgToPngBuffer } = require('../../services/svg-png.service');
          const png = await renderSvgToPngBuffer(svg);
          pngPath = require('path').join(dir, '课程骨架确认图.png');
          require('fs').writeFileSync(pngPath, png);
        } catch (e) { console.warn('[confirmCourseSkeleton] PNG 渲染失败（SVG 已存）：' + e.message); }
      } catch (e) { console.warn('[confirmCourseSkeleton] 确认图落盘失败（不阻断确认）：' + e.message); }
      const artifact = await db.createArtifact({
        notebookId,
        type: 'course_skeleton',
        stage: 'material',
        title: (nb.name || '课程') + ' 课程骨架（' + skeleton.totalLessons + ' 次课）',
        content: skeleton,
        confirmed: true,
        status: 'confirmed',
        storagePath: pngPath || svgPath || undefined,
        metadata: { source: skeleton.source, gaps: skeleton.gaps || [], svgPath },
      });
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'material', artifactId: artifact && artifact.id, channel: 'v2:confirmCourseSkeleton' });
      return { success: true, data: { artifactId: artifact && artifact.id, svgPath, pngPath } };
    } catch (e) {
      console.error('[v2:confirmCourseSkeleton]', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register };
