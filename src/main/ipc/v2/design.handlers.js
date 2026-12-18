/**
 * v2 教学设计 handlers（Phase-9 阶段 C-2）
 *
 * 处理的 channel：
 *   v2:generateDesign      生成教学设计（AI 调用）
 *   v2:saveDesign          保存教学设计（老师手改后）
 *   v2:confirmDesign       确认（解锁下游 lecture 阶段）
 *   v2:getDesignData       读取当前 notebookId 的教学设计 artifact
 *
 * artifact_type='design_doc'，stage='design'
 */

const path = require('path');
const { dialog } = require('../../host/electron');
const designSvc = require('../../services/design.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
const { exportDesignWord } = require('../../export/design-word');
// 老师反馈(2026-06-01)：设计第一节默认 topic 空 → 列表"（未命名）"，老师只能从第2节开始。
//   复用讲稿侧同一套"从进度表对应节次取主题"的兜底，让设计节课列表也能显示真主题。
const { _internal: lessonTopicUtil } = require('./lesson.handlers');

// ── 2026-06-07：教学设计去重不变式（修老师测试发现的"重复第1节"）──────────────
//   症状：导入/生成的设计都标 L1；regenerate / 生成后再生成 → 同一节多份草稿堆叠。
//   不变式：一个 notebook 下，每个 lessonNumber 最多 1 份"活跃且未确认"的 design_doc。
//   - 导入：分配"最小未占用"节次（顺序导入 → 1/2/3，互不冲突）
//   - 生成/保存：若该节已有未确认草稿 → 原地更新（不另建），已确认的不动（保护老师成果）
async function _activeDesigns(db, notebookId) {
  const all = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
  return all.filter((a) => a.type === 'design_doc' && a.stage === 'design' && a.status !== 'deleted');
}
function _lessonNoOf(a) {
  return Number(a?.metadata?.lessonNumber ?? a?.content?.lessonMeta?.lessonNumber) || 0;
}
async function _smallestUnusedLesson(db, notebookId) {
  const used = new Set((await _activeDesigns(db, notebookId)).map(_lessonNoOf).filter((n) => n > 0));
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}
// 找该节"可被覆盖"的未确认草稿（用于 upsert，避免重复）。已确认的返回 null（不覆盖）。
async function _findDraftDesignByLesson(db, notebookId, lessonNumber) {
  const n = Number(lessonNumber) || 0;
  if (n <= 0) return null;
  return (await _activeDesigns(db, notebookId)).find((a) => _lessonNoOf(a) === n && !a.confirmed) || null;
}

function register(ipcMain, getDeps) {
  // ── 生成 ───────────────────────────────────────────────────────────────
  ipcMain.handle('v2:generateDesign', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    const acceptanceCandidate = event?.__internal === true && event.cwcAcceptanceCandidate === true;
    let candidateStage = 'prepare';
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }

      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      if (!notebook) {
        return { success: false, error: 'Notebook not found' };
      }

      // 取上游 schedule artifact 作为参考（已 confirmed）
      let scheduleData = null;
      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      const blueprintService = require('../../services/teaching-plan-contract.service');
      const blueprint = blueprintService.readLessonBlueprint(allArtifacts, notebook.courseMaterials || [],
        payload.lessonMeta?.lessonNumber || payload.lessonNumber);
      const confirmedSchedule = blueprint?.artifact || allArtifacts
        .filter((a) => a.type === 'schedule_table' && a.stage === 'schedule' && a.confirmed && a.status !== 'deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (confirmedSchedule?.content) {
        scheduleData = confirmedSchedule.content;
      }

      // AI 客户端
      const config = await resolveProviderConfig({ payload, db, purpose: 'teaching_text' });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) {
        return { success: false, error: '未配置有效的 AI 客户端' };
      }

      const frozenNotebook = acceptanceCandidate
        ? { ...notebook, knowledgeGraph: null, courseFacts: notebook.courseFacts?.confirmed === true
          ? { ...notebook.courseFacts, lessons: [] } : null }
        : notebook;
      const courseContext = {
        // 2026-08-21 本体 v2 一期（INV8）：课程级事实单点注入——考核框架/平台/身份只许引用
        courseFactsText: (() => { try { return require('../../services/knowledge-graph.service').contextInjectionText(frozenNotebook, Number(payload.lessonMeta?.lessonNumber || payload.lessonNumber) || 0, { stage: 'design' }); } catch (_) { return ''; } })(),
        // T7 修复（2026-05-17）：删硬编码兜底
        school: payload.school || notebook.school || '',
        totalHours: Number(payload.totalHours || notebook.totalHours) || 0,
        // T8 修复（2026-05-17）：1 学时分钟数透传到 design service
        minutesPerHour: Number(payload.minutesPerHour || notebook.minutesPerHour) || 0,
        // 2026-08-07：学校预设带来的完整换算规则 → 渲染统一口径块（unit-system.service）
        units: {
          termsPerYear: Number(notebook.termsPerYear) || 0,
          weeksPerTerm: Number(notebook.weeksPerTerm) || 0,
          sessionsPerWeek: Number(notebook.sessionsPerWeek) || 0,
          hoursPerSession: Number(payload.hoursPerSession || notebook.hoursPerSession) || 0,
          minutesPerHour: Number(payload.minutesPerHour || notebook.minutesPerHour) || 0,
        },
        contentLevels: (() => {
          try {
            const u = require('../../services/unit-system.service');
            const preset = u.CONTENT_PRESETS.find((x) => x.key === notebook.contentLevelKey);
            return preset ? { levels: preset.levels } : null;
          } catch (_) { return null; }
        })(),
        hoursPerSession: Number(payload.hoursPerSession || notebook.hoursPerSession) || 0,
        textbook: payload.textbook || notebook.textbook || notebook.teachingMaterials || '',
        softwareTools: notebook.softwareTools || '',
        jobTargets: notebook.jobTargets || '',
        industryScenarios: notebook.industryScenarios || '',
        learnerProfile: notebook.learnerProfile || '',
        courseGoal: notebook.description || '',
        normPack: notebook.normPack || null,   // C2（2026-09-30）：课程规范包快照 → 五段 / 自拟环节判定可达（不进 prompt）
      };

      // ── Phase-10 打通（2026-08-05）：教学设计读「课程语境档案」──────────────
      //   此前 courseContext 全部来自 notebook 表单字段，**完全没读 course_context 产物**。
      //   后果（23 节压测实证）：老师即使上传了课标、第 0 阶段也抽取确认了，
      //   到教学设计这一步依然用不上——除非老师再手工把软件/岗位/场景填一遍表单。
      //   这违背了老师「一开始把框架建细，后面就不用反复改」的整个诉求。
      //   规则：**档案优先于表单**（档案是老师逐项校对确认过的，表单可能是建课时随手填的）；
      //        档案没有的字段才回退表单，两者都没有则留空（H14：不猜）。
      let contextArtifact = null;
      try {
        contextArtifact = allArtifacts
          .filter(a => a.type === 'course_context' && a.confirmed === true && a.status !== 'deleted')
          .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
        if (contextArtifact?.content) {
          const { prerequisiteCourses, totalHours, ...fields } = designSvc.projectCourseContext(contextArtifact.content);
          for (const [key, value] of Object.entries(fields)) {
            if (value) courseContext[key] = value;
          }
          if (totalHours !== null) courseContext.totalHours = totalHours;
          if (prerequisiteCourses) {
            courseContext.learnerProfile = [courseContext.learnerProfile, `已修先修课程：${prerequisiteCourses}`].filter(Boolean).join('；');
          }
          console.log('[v2:generateDesign] 已注入课程语境档案：'
            + `软件=${courseContext.softwareTools || '(无)'} · 岗位=${(courseContext.jobTargets || '').slice(0, 30)}`);
        }
      } catch (e) {
        console.warn('[v2:generateDesign] 读课程语境档案失败（回退表单字段）：', e.message);
      }

      const timing = require('../../services/confirmed-timing.service').timing(allArtifacts,
        payload.lessonMeta?.lessonNumber || payload.lessonNumber, notebook, { ...payload, totalHours: courseContext.totalHours });
      Object.assign(courseContext, timing, { totalHours: timing.totalHours || courseContext.totalHours });
      Object.assign(courseContext.units, { hoursPerSession: timing.hoursPerSession, minutesPerHour: timing.minutesPerHour });
      if (blueprint?.lesson.audience) courseContext.learnerProfile = blueprint.lesson.audience;

      // Phase-9.5：lessonMeta 必填（前端传来的本节信息）
      const lessonMeta = payload.lessonMeta || {};
      if (!lessonMeta.topic) {
        return { success: false, error: '本节主题（lessonMeta.topic）不能为空——请在前端选/填本节主题' };
      }

      const courseMaterials = acceptanceCandidate
        ? require('../../services/source-contract.service').mergeCourseMaterials(notebook.courseMaterials, await db.getWorkflowState(notebookId))
        : Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : [];
      candidateStage = 'normalize';
      const result = await designSvc.generate({
        teacherInstruction: String(payload.teacherInstruction || '').trim(),   // 2026-08-05 老师意见=硬约束
        aiClient,
        courseName: payload.courseName || notebook.name || '课程',
        lessonMeta,
        scheduleData,
        courseContext,
        ...(acceptanceCandidate ? { candidateAuthority: {
          confirmedAssessment: frozenNotebook.courseFacts?.assessment || null,
          historicalLessons: [...(notebook.courseFacts?.lessons || []), ...(notebook.knowledgeGraph?.lessons || []),
            ...allArtifacts.filter(a => a.type === 'design_doc').map(a => ({
              lessonNumber: _lessonNoOf(a), title: a.content?.lessonMeta?.topic || a.metadata?.topic,
            }))],
        } } : {}),
        // 2026-08-07（B 项）：教学设计接素材库。此前它**从没读过原始素材**——
        //   只吃语境档案 + 进度表行，导致"具体教学内容说明"之外的展开全靠 AI 自由发挥。
        //   老师原话：「每个环节除了调用上一个环节确认的内容外，还可以去自动调用
        //   老师们准备的素材库资料」。
        courseMaterials,
      });

      if (!result.success) {
        return acceptanceCandidate ? { success: false, diagnostic: result.diagnostic || designSvc.designFailure('prepare', result) } : result;
      }

      const lm = result.data.design.lessonMeta || lessonMeta;
      if (acceptanceCandidate && Number(lm.lessonNumber) !== Number(lessonMeta.lessonNumber)) {
        return { success: false, diagnostic: designSvc.designFailure('normalize', 'CWC_DESIGN_WRONG_LESSON') };
      }
      const lineage = require('../../services/product-lineage.service');
      await blueprintService.assertBlueprintUnchanged(db, notebookId, lm.lessonNumber, blueprint);
      const schedulePart = { kind: 'design-schedule', lessonNumber: Number(lessonMeta.lessonNumber) || 0 };
      const generationLineage = lineage.capture({
        db, notebookId, lessonNumber: lm.lessonNumber, stage: 'design', unit: result.data.design,
        references: [
          scheduleData && lineage.artifactRef(confirmedSchedule, designSvc.buildScheduleHint(scheduleData, schedulePart.lessonNumber), schedulePart),
          blueprint && lineage.artifactRef(blueprint.artifact, blueprint.lesson, {
            kind: 'blueprint-lesson', lessonNumber: Number(lm.lessonNumber), version: blueprint.version,
          }),
          contextArtifact?.content && lineage.artifactRef(contextArtifact,
            designSvc.projectCourseContext(contextArtifact.content), { kind: 'design-context' }),
        ],
        materials: result.data.supplied, incomplete: true,
        rule: { ref: notebook.normPackRef || null, snapshot: courseContext.normPack || null },
      });
      if (generationLineage) result.data.design.generationLineage = generationLineage;
      // 去重不变式：该节已有未确认草稿 → 原地更新（不另建重复"第N节"）
      const _draft = acceptanceCandidate ? null : await _findDraftDesignByLesson(db, notebookId, lm.lessonNumber);
      const _artifactData = {
        notebookId,
        type: 'design_doc',
        stage: 'design',
        title: `教学设计 · 第${lm.lessonNumber}节「${lm.topic}」（${lm.totalHours}学时）`,
        content: result.data.design,
        confirmed: false,
        status: 'draft',
        metadata: {
          generatedBy: 'design.service',
          phase: 'phase-9.5',
          // Phase-9.5：节课元信息进 metadata 方便后续 list/筛选
          lessonNumber: lm.lessonNumber,
          lessonTopic: lm.topic,
          lessonChapter: lm.chapter,
          lessonTotalHours: lm.totalHours,
          theoryHours: lm.theoryHours,
          practiceHours: lm.practiceHours,
          // P6 治本（2026-05-18）：补充 metadata 标准字段（与 lessonMeta 同名）
          //   防止 ppt.handlers / lecture.handlers 读 metadata.topic / chapter 时拿不到
          //   而误用整门课兜底导致灾难（如 72 学时 PPT 误生成）
          topic: lm.topic,
          chapter: lm.chapter,
          weekRange: lm.weekRange,
          objectivesCount: result.data.design._stats?.objectivesCount,
          methodsCount: result.data.design._stats?.methodsCount,
        },
      };
      candidateStage = 'save';
      const artifact = (_draft && typeof db.updateArtifact === 'function')
        ? await db.updateArtifact(_draft.id, _artifactData)
        : await db.createArtifact(_artifactData);

      return {
        success: true,
        data: {
          notebookId,
          artifactId: artifact?.id,
          design: result.data.design,
          lessonMeta: lm,
        },
      };
    } catch (error) {
      console.error('[v2:generateDesign] 异常：', error);
      return acceptanceCandidate ? { success: false, diagnostic: designSvc.designFailure(candidateStage, error) }
        : { success: false, error: error.message };
    }
  });

  // ── 导入已有教学设计（忠实结构化，不生成）2026-06-07 ──────────────────────
  //   老师手里已有做好的设计 docx/文本 → 忠实转结构化产物，缺字段留空老师补。
  //   产物 type/stage/metadata 与 generateDesign 完全一致，下游无差异。
  ipcMain.handle('v2:importDesign', async (event, payload = {}) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const notebook = ensureNotebookWorkspaceState
        ? await ensureNotebookWorkspaceState(await db.getNotebookById(notebookId))
        : await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      const rawText = String(payload.rawText || '').trim();
      if (rawText.length < 50) return { success: false, error: '教学设计正文过短（<50 字），请确认上传/粘贴内容完整' };

      const config = await resolveProviderConfig({ payload, db, purpose: 'teaching_text' });
      const aiClient = createAiClientByConfig(config);
      if (!aiClient) return { success: false, error: '未配置有效的 AI 客户端' };

      const courseContext = {
        school: payload.school || notebook.school || '',
        totalHours: Number(payload.totalHours || notebook.totalHours) || 0,
        minutesPerHour: Number(payload.minutesPerHour || notebook.minutesPerHour) || 0,
        hoursPerSession: Number(payload.hoursPerSession || notebook.hoursPerSession) || 0,
        textbook: payload.textbook || notebook.textbook || notebook.teachingMaterials || '',
        softwareTools: notebook.softwareTools || '',
        jobTargets: notebook.jobTargets || '',
        industryScenarios: notebook.industryScenarios || '',
        learnerProfile: notebook.learnerProfile || '',
        courseGoal: notebook.description || '',
        normPack: notebook.normPack || null,   // C2（2026-09-30）：同上（导入按课程分流）
      };

      // ── F7 修复（2026-08-04 老师反馈「按导入并结构化就另外生成一节新课」）────────────
      //   2026-06-07 为修"重复第1节"，把导入定义成"永远新增一节"。副作用：老师站在第1节、
      //   把自己的设计粘进来点导入 → 结果凭空多出第2节，第1节还是空的，与直觉完全相反。
      //   新规则（优先级从高到低）：
      //     ① 前端传了 targetArtifactId（老师正停在某节）且该节是未确认草稿 → **填充这一节**；
      //     ② 表单指定了未被占用的节次 → 用它；
      //     ③ 都没有 → 回落"最小未占用"（保持顺序导入 1/2/3 不撞车的老行为）。
      //   已确认的节永不被覆盖（保护老师成果，与去重不变式一致）。
      const _formNo = Number(payload.lessonMeta?.lessonNumber) || 0;
      const _usedNos = new Set((await _activeDesigns(db, notebookId)).map(_lessonNoOf).filter((n) => n > 0));
      const _targetId = Number(payload.targetArtifactId) || 0;
      let _overwriteArtifact = null;
      if (_targetId > 0) {
        const _hit = (await _activeDesigns(db, notebookId)).find((a) => Number(a.id) === _targetId && !a.confirmed);
        if (_hit) _overwriteArtifact = _hit;
      }
      const assignedLessonNumber = _overwriteArtifact
        ? (_lessonNoOf(_overwriteArtifact) || await _smallestUnusedLesson(db, notebookId))
        : ((_formNo > 0 && !_usedNos.has(_formNo)) ? _formNo : await _smallestUnusedLesson(db, notebookId));

      if (db.listArtifacts) Object.assign(courseContext, require('../../services/confirmed-timing.service')
        .timing(await db.listArtifacts({ notebookId }), assignedLessonNumber, notebook, payload));
      const result = await designSvc.structureFromText({
        aiClient,
        courseName: payload.courseName || notebook.name || '课程',
        rawText,
        // 节次用系统分配的（避免撞车）；topic/学时等让 AI 从本文档忠实提取（不被表单旧值污染）
        lessonMeta: { lessonNumber: assignedLessonNumber },
        courseContext,
      });
      if (!result.success) return result;

      const lm = result.data.design.lessonMeta || payload.lessonMeta || {};
      lm.lessonNumber = assignedLessonNumber;   // 以系统分配为准
      // F7：命中"当前停留的未确认节" → 原地填充，不再凭空多出一节
      if (_overwriteArtifact && typeof db.updateArtifact === 'function') {
        const _updated = await db.updateArtifact(_overwriteArtifact.id, {
          title: `教学设计 · 第${lm.lessonNumber || 1}节「${lm.topic || '导入'}」（${lm.totalHours || '?'}学时）`,
          content: result.data.design,
          status: 'draft',
        });
        console.log(`[v2:importDesign] F7 原地填充第 ${lm.lessonNumber} 节（artifact ${_overwriteArtifact.id}），未新建`);
        return { success: true, data: { notebookId, artifactId: _updated?.id || _overwriteArtifact.id, design: result.data.design } };
      }
      const artifact = await db.createArtifact({
        notebookId,
        type: 'design_doc',
        stage: 'design',
        title: `教学设计 · 第${lm.lessonNumber || 1}节「${lm.topic || '导入'}」（${lm.totalHours || '?'}学时）`,
        content: result.data.design,
        confirmed: false,
        status: 'draft',
        metadata: {
          generatedBy: 'design.service.structureFromText',
          phase: 'phase-9.5',
          importedFromText: true,
          lessonNumber: lm.lessonNumber,
          lessonTopic: lm.topic,
          lessonChapter: lm.chapter,
          lessonTotalHours: lm.totalHours,
          theoryHours: lm.theoryHours,
          practiceHours: lm.practiceHours,
          topic: lm.topic,
          chapter: lm.chapter,
          weekRange: lm.weekRange,
        },
      });

      return {
        success: true,
        data: {
          notebookId,
          artifactId: artifact?.id,
          design: result.data.design,
          lessonMeta: lm,
          missingFields: result.data.missingFields || [],
        },
      };
    } catch (error) {
      console.error('[v2:importDesign] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // Phase-9.5：list 所有节课设计（前端 tab 导航用）
  ipcMain.handle('v2:listDesignLessons', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };

      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      // 老师反馈(2026-06-01)：topic 空时从进度表对应节次取主题（第一节也能有名字，不用从第2节开始）
      const _schedContent = lessonTopicUtil.pickLatestSchedule(items);
      // 2026-05-15 P2-4：过滤掉软删除的节课（status='deleted'）
      const lessons = items
        .filter((a) => a.type === 'design_doc' && a.stage === 'design' && a.status !== 'deleted')
        .map((a) => ({
          artifactId: a.id,
          lessonNumber: a.metadata?.lessonNumber || a.content?.lessonMeta?.lessonNumber || 1,
          // 2026-05-15 v4.1.4 T1：子序号（同 lessonNumber 拆分时的二级排序）
          subNumber: Number(a.metadata?.subNumber ?? a.content?.lessonMeta?.subNumber ?? 0) || 0,
          topic: a.metadata?.lessonTopic || a.content?.lessonMeta?.topic
            || lessonTopicUtil.resolveTopicFromSchedule(_schedContent, a.metadata?.lessonNumber || a.content?.lessonMeta?.lessonNumber || 1)
            || '（未命名）',
          chapter: a.metadata?.lessonChapter || a.content?.lessonMeta?.chapter || '',
          theoryHours: a.metadata?.theoryHours ?? a.content?.lessonMeta?.theoryHours ?? 0,
          practiceHours: a.metadata?.practiceHours ?? a.content?.lessonMeta?.practiceHours ?? 0,
          totalHours: a.metadata?.lessonTotalHours ?? a.content?.lessonMeta?.totalHours ?? 0,
          confirmed: !!a.confirmed,
          status: a.status,
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        }))
        // 2026-05-15 v4.1.4 T1：多键排序，修复"一节课拆分为多个课时后排序混乱"
        //   1) lessonNumber（数值升序）
        //   2) subNumber（拆分子序号，0 表示未拆分）
        //   3) chapter（locale 中文比较）
        //   4) createdAt（先创建的在前，保证稳定顺序）
        .sort((a, b) => {
          const lnDiff = (Number(a.lessonNumber) || 0) - (Number(b.lessonNumber) || 0);
          if (lnDiff !== 0) return lnDiff;
          const snDiff = (Number(a.subNumber) || 0) - (Number(b.subNumber) || 0);
          if (snDiff !== 0) return snDiff;
          const chDiff = String(a.chapter || '').localeCompare(String(b.chapter || ''), 'zh');
          if (chDiff !== 0) return chDiff;
          const ta = new Date(a.createdAt || 0).getTime() || 0;
          const tb = new Date(b.createdAt || 0).getTime() || 0;
          return ta - tb;
        });

      // 2026-05-15 v4.1.4：老师反馈"新建后累计不变"——分两个数字：
      //   totalAccumulatedHours：累计已确认学时（旧逻辑保留供下游兼容）
      //   totalDesignedHours   ：所有已设计（含未确认）节课学时
      const totalAccumulatedHours = lessons
        .filter((l) => l.confirmed)
        .reduce((s, l) => s + (Number(l.totalHours) || 0), 0);
      const totalDesignedHours = lessons
        .reduce((s, l) => s + (Number(l.totalHours) || 0), 0);

      return {
        success: true,
        data: {
          notebookId: id,
          lessons,
          totalAccumulatedHours,   // 已确认
          totalDesignedHours,       // 已设计（含未确认）
          courseTotalHours: Number((await db.getNotebookById(id))?.totalHours) || 0,   // T7
        },
      };
    } catch (error) {
      console.error('[v2:listDesignLessons] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 保存 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:saveDesign', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      const artifactId = payload.artifactId ? Number(payload.artifactId) : null;
      const design = payload.design;

      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      if (!design || typeof design !== 'object') {
        return { success: false, error: 'design 内容为空或非对象' };
      }

      let artifact;
      if (artifactId && db.updateArtifact) {
        const existing = await db.getArtifactById(artifactId);
        if (!existing || Number(existing.notebookId) !== notebookId || existing.type !== 'design_doc' || existing.status === 'deleted') throw Error('请选择本课程的教学设计。');
        artifact = await db.updateArtifact(artifactId, {content:design,status:'draft',confirmed:false},
          {expectedRevision:payload.expectedVersion || require('../../services/artifact-revision.service').version(existing)});
      } else {
        // 去重不变式：未带 artifactId 的保存（如"生成信息图"前的自动落库），
        //   若该节已有未确认草稿 → 原地更新，避免再造一份重复"第N节"（老师测试发现的 bug）。
        const lnum = Number(design?.lessonMeta?.lessonNumber) || 0;
        const draft = await _findDraftDesignByLesson(db, notebookId, lnum);
        if (draft && db.updateArtifact) {
          artifact = await db.updateArtifact(draft.id, { content: design, status: 'draft' });
        } else {
          artifact = await db.createArtifact({
            notebookId,
            type: 'design_doc',
            stage: 'design',
            title: lnum ? `教学设计 · 第${lnum}节` : '教学设计（整门课）',
            content: design,
            confirmed: false,
            status: 'draft',
            metadata: {
              source: 'manual-save', phase: 'phase-9',
              lessonNumber: lnum || undefined,
              lessonTopic: design?.lessonMeta?.topic, topic: design?.lessonMeta?.topic,
            },
          });
        }
      }

      return {
        success: true,
        data: { notebookId, artifactId: artifact?.id, design },
      };
    } catch (error) {
      console.error('[v2:saveDesign] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 确认 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:confirmDesign', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);

      if (!Number.isFinite(notebookId) || notebookId <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }
      if (!Number.isFinite(artifactId) || artifactId <= 0) {
        return { success: false, error: 'artifactId 无效（请先保存教学设计再确认）' };
      }

      if (!db.updateArtifact) {
        return { success: false, error: 'db.updateArtifact 不存在' };
      }

      const existing = await db.getArtifactById(artifactId);
      if (!existing || Number(existing.notebookId) !== notebookId || existing.type !== 'design_doc' || existing.status === 'deleted') throw Error('请选择本课程的教学设计。');
      await db.updateArtifact(artifactId, {
        confirmed: true,
        status: 'confirmed',
        confirmedAt: new Date().toISOString(),
      },payload.stageUnitScope?{expectedRevision:payload.stageUnitScope.version,stageUnitScope:payload.stageUnitScope,invalidateStageUnits:true}:{expectedRevision:payload.expectedVersion || require('../../services/artifact-revision.service').version(existing)});
      // 2026-08-22 老师「第二轮测试后课件面板出现两组 10 节」：确认即顶旧——同节更早的设计进回收站（可恢复）
      let superseded = [];
      if(!payload.stageUnitScope)try { superseded = require('../../services/design-dedupe.service').dedupeNotebookDesigns(db, notebookId, { keepId: artifactId }); } catch (e) { console.warn('[v2:confirmDesign] 顶旧失败（不阻断确认）：' + e.message); }

      // v4.3.3 Codex #5：上游 design 改 → 下游 ppt 起整链标 dirty
      if (!payload.stageUnitScope && typeof db.markDownstreamDirty === 'function') {
        try { await db.markDownstreamDirty(notebookId, 'design', 'design-confirmed', require('../../services/lesson-evidence-graph.service').scopeFor(existing)); } catch (_) {}
      }

      // 2026-08-06：与 v2:confirmSchedule 同一个漏洞——确认后从不重算持久化的
      //   workflowState.unlockedStages，导致"教学设计已完成、教学课件仍锁着"。详见 schedule.handlers 注释。
      // 2026-08-08 确认即归档：成品自动写进备课空间对应阶段文件夹（失败不阻断确认，
      //   老师可稍后手动导出；磁盘文件是单向副本，删了不影响系统内产物）。
      const archive = await require('../../services/confirmation-archive.service').afterConfirmation({ db, notebookId, stage: 'design', artifactId: artifactId });
      let nextWorkflow = null;
      if (typeof syncWorkflowStageAvailability === 'function') {
        try {
          nextWorkflow = await syncWorkflowStageAvailability(notebookId, { preferredStage: 'design' });   // 2026-08-08 老师拍板：单节确认只解锁不跳转
        } catch (e) {
          console.warn('[v2:confirmDesign] 解锁状态重算失败：' + e.message);
        }
      }
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'design', artifactId, channel: 'v2:confirmDesign' });
      return {
        success: true,
        data: {
          notebookId, artifactId, confirmed: true, ...archive, superseded,
          workflowState: nextWorkflow,
          unlockedStages: nextWorkflow?.unlockedStages || null,
        },
      };
    } catch (error) {
      console.error('[v2:confirmDesign] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 读取 ───────────────────────────────────────────────────────────
  ipcMain.handle('v2:getDesignData', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');

      // Phase-9.5：支持两种调用形式
      //   getDesignDataV2(notebookId)              → 返回最新一份
      //   getDesignDataV2({ notebookId, artifactId }) → 返回指定 artifactId 的设计
      let id, wantedArtifactId = null;
      if (typeof notebookId === 'object' && notebookId !== null) {
        id = Number(notebookId.notebookId);
        wantedArtifactId = notebookId.artifactId ? Number(notebookId.artifactId) : null;
      } else {
        id = Number(notebookId);
      }
      if (!Number.isFinite(id) || id <= 0) {
        return { success: false, error: 'notebookId 无效' };
      }

      const allArtifacts = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      // 2026-05-15 v4.1.4 bug fix：必须过滤掉软删除（status='deleted'）的 artifact
      //   否则 loadNotebookContext 会把刚删的旧节课重新加载，覆盖刚生成的新节课
      const designArtifacts = allArtifacts
        .filter((a) => a.type === 'design_doc' && a.stage === 'design' && a.status !== 'deleted')
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));

      // 选取目标 artifact：优先 wantedArtifactId，否则取最新
      let target = null;
      if (wantedArtifactId) {
        target = designArtifacts.find((a) => Number(a.id) === wantedArtifactId) || null;
      }
      if (!target) target = designArtifacts[0] || null;

      return {
        success: true,
        data: {
          notebookId: id,
          artifactId: target?.id || null,
          design: target?.content || null,
          confirmed: target?.confirmed || false,
          status: target?.status || null,
          history: designArtifacts.map((a) => ({
            id: a.id,
            confirmed: a.confirmed,
            status: a.status,
            createdAt: a.createdAt,
            updatedAt: a.updatedAt,
          })),
        },
      };
    } catch (error) {
      console.error('[v2:getDesignData] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 导出 Word ──────────────────────────────────────────────────────────
  ipcMain.handle('v2:exportDesignWord', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(payload.notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };
      const notebook = await db.getNotebookById(id);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      const items = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: id }) : [];
      // 吕老师0609：导出=屏幕上这份。优先级：① 前端传的当前编辑内容（payload.design，
      //   改了没点保存也照导）→ ② payload.artifactId 精确定位 → ③ 兜底取最新（向后兼容）。
      const screenDesign = payload.design && typeof payload.design === 'object' && !Array.isArray(payload.design)
        && Object.keys(payload.design).length > 0 ? payload.design : null;
      const wantId = payload.artifactId ? Number(payload.artifactId) : null;
      const designDocs = items.filter((a) => a.type === 'design_doc' && a.stage === 'design');
      const latest = (wantId && designDocs.find((a) => Number(a.id) === wantId)) || designDocs[0] || null;
      const strict = payload.requireConfirmed === true;
      const lessonOf = a => Number(a?.metadata?.lessonNumber || a?.content?.lessonMeta?.lessonNumber);
      const versionOf = require('../../services/artifact-revision.service').version;
      const validateSource = a => {
        if (!a || !wantId || Number(a.id)!==wantId || lessonOf(a)!==Number(payload.lessonNumber)
          || !a.confirmed || !['confirmed','exported'].includes(a.status) || a.dirty || screenDesign
          || String(payload.expectedUpdatedAt)!==String(a.updatedAt)
          || !require('node:util').isDeepStrictEqual(a.content,payload.expectedContent)) {
          throw Error('本节确认稿已变化，请刷新后重新核对');
        }
      };
      if (strict) validateSource(latest);
      const sourceVersion = strict ? versionOf(latest) : null;
      if (!screenDesign && (!latest || !latest.content)) {
        return { success: false, error: '尚未生成教学设计，无法导出' };
      }
      // 嵌入信息图：优先用老师标记的"最终版"（confirmed=true），否则用最新一张
      const allInfographics = items
        .filter((a) => a.type === 'design_infographic' && a.stage === 'design' && (!strict || (a.confirmed && lessonOf(a)===Number(payload.lessonNumber) && a.sourceArtifactIds?.includes(wantId))))
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
      const chosenInfographic = allInfographics.find((a) => a.confirmed) || allInfographics[0] || null;
      const infographicPath = chosenInfographic?.storagePath || null;

      if(strict && chosenInfographic && (!infographicPath || !require('fs').existsSync(infographicPath))) throw Error('已确认的配图缺失，请核对后再下载');
      const win = mainWindow || null;
      const picked = await dialog.showSaveDialog(win, {
        title: '导出教学设计 Word',
        defaultPath: `${notebook.name || '课程'}-教学设计.docx`,
        filters: [{ name: 'Word Document', extensions: ['docx'] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };

      const outputPath = picked.filePath.endsWith('.docx') ? picked.filePath : `${picked.filePath}.docx`;
      await exportDesignWord({
        courseName: notebook.name || '课程',
        design: screenDesign || latest.content,
        outputPath,
        infographicPath,
      });

      let receipt = {};
      if(strict){
        const current = (await db.listArtifacts({notebookId:id})).find(a=>Number(a.id)===wantId);
        validateSource(current);
        if(versionOf(current)!==sourceVersion) throw Error('下载期间确认稿已变化，请刷新');
        receipt = {sourceVersion,lessonNumber:lessonOf(current),sha256:require('crypto').createHash('sha256').update(await require('fs').promises.readFile(outputPath)).digest('hex')};
      }
      if (typeof db.createArtifact === 'function') {
        await db.createArtifact({
          notebookId: id,
          type: 'design_export_word',
          stage: 'design',
          title: `${notebook.name || '课程'}-教学设计 Word 导出`,
          content: { filePath: outputPath, ...receipt },
          format: 'docx',
          status: 'exported',
          confirmed: true,
          storagePath: outputPath,
          previewText: path.basename(outputPath),
          sourceArtifactIds: latest?.id ? [latest.id] : [],
        });
      }

      return { success: true, data: { filePath: outputPath, ...receipt } };
    } catch (error) {
      console.error('[v2:exportDesignWord] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 删除某节教学设计（2026-05-15 P2-4：软删除 + 回收站）──────────────
  // payload: { notebookId, artifactId }
  // 行为：把 artifact 标记为 status='deleted' + 记录 deletedAt（不真删，30 天后可清理）
  ipcMain.handle('v2:deleteDesignLesson', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };

      const all = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [];
      const target = all.find((a) => a.id === artifactId);
      if (!target) {
        return { success: false, error: '未找到对应节课设计（可能已被删除）' };
      }
      if (target.stage !== 'design') {
        return { success: false, error: `artifactId ${artifactId} 不是教学设计（实际 stage=${target.stage}）` };
      }

      // 软删除：status='deleted' + metadata.deletedAt
      if (typeof db.updateArtifact === 'function') {
        const newMeta = { ...(target.metadata || {}), deletedAt: new Date().toISOString() };
        await db.updateArtifact(artifactId, { status: 'deleted', metadata: newMeta });
        console.log(`[v2:deleteDesignLesson] 软删除 artifactId=${artifactId}（可恢复）`);

        // ── F8 修复（2026-08-04 老师反馈「删除第1节后依然显示第2节，课次重复/排序乱」）──────
        //   删除留下编号空洞（删掉1，剩下的还叫"第2节"；再新建又拿到最小未占用的1 → 顺序错乱）。
        //   修法：删除后把剩余节课重排为连续 1..N，同步 metadata.lessonNumber / content.lessonMeta / title。
        //   ⚠ 安全闸：只有当本笔记本**尚无下游产物**（ppt/lecture/quiz/homework/video/report）时才重排——
        //     否则下游产物标题里的"第N节"会与设计对不上，宁可留空洞也不制造跨阶段错位。
        let renumbered = 0;
        try {
          const _after = (typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId }) : [])
            .filter((a) => a.status !== 'deleted');
          const _hasDownstream = _after.some((a) => a.stage && a.stage !== 'design' && a.stage !== 'schedule');
          if (!_hasDownstream) {
            const _designs = _after
              .filter((a) => a.type === 'design_doc' && a.stage === 'design')
              .sort((a, b) => (_lessonNoOf(a) - _lessonNoOf(b)) || (Number(a.id) - Number(b.id)));
            for (let idx = 0; idx < _designs.length; idx++) {
              const a = _designs[idx];
              const want = idx + 1;
              if (_lessonNoOf(a) === want) continue;
              const content = a.content && typeof a.content === 'object' ? { ...a.content } : a.content;
              if (content && content.lessonMeta) {
                content.lessonMeta = { ...content.lessonMeta, lessonNumber: want };
              }
              const topic = content?.lessonMeta?.topic || a.metadata?.lessonTopic || '';
              const hrs = content?.lessonMeta?.totalHours ?? a.metadata?.lessonTotalHours ?? '?';
              await db.updateArtifact(a.id, {
                content,
                title: `教学设计 · 第${want}节「${topic}」（${hrs}学时）`,
                metadata: { ...(a.metadata || {}), lessonNumber: want },
              });
              renumbered += 1;
            }
            if (renumbered > 0) console.log(`[v2:deleteDesignLesson] F8 已重排 ${renumbered} 节为连续编号`);
          } else {
            console.log('[v2:deleteDesignLesson] F8 跳过重排：已有下游产物，避免跨阶段"第N节"错位');
          }
        } catch (e) {
          console.warn('[v2:deleteDesignLesson] F8 重排失败（不影响删除本身）：', e.message);
        }

        return { success: true, data: { deleted: true, artifactId, softDelete: true, renumbered } };
      }

      return { success: false, error: 'DB 不支持 updateArtifact' };
    } catch (error) {
      console.error('[v2:deleteDesignLesson] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 列出软删除的节课设计（回收站）────────────────────────────────────
  // 2026-05-15 P2-4 新增
  ipcMain.handle('v2:listDeletedDesignLessons', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const nbId = Number(notebookId);
      if (!Number.isFinite(nbId) || nbId <= 0) return { success: false, error: 'notebookId 无效' };

      const all = typeof db.listArtifacts === 'function' ? await db.listArtifacts({ notebookId: nbId }) : [];
      const deleted = all
        .filter((a) => a.stage === 'design' && a.status === 'deleted')
        .map((a) => ({
          artifactId: a.id,
          lessonNumber: a.metadata?.lessonNumber || 0,
          topic: a.metadata?.topic || a.content?.lessonMeta?.topic || '',
          totalHours: (a.metadata?.theoryHours || 0) + (a.metadata?.practiceHours || 0),
          deletedAt: a.metadata?.deletedAt || '',
        }))
        .sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''));

      return { success: true, data: { deleted } };
    } catch (error) {
      console.error('[v2:listDeletedDesignLessons] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 恢复软删除的节课设计 ────────────────────────────────────────────
  // 2026-05-15 P2-4 新增
  ipcMain.handle('v2:restoreDesignLesson', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const artifactId = Number(payload.artifactId);
      if (!Number.isFinite(artifactId) || artifactId <= 0) return { success: false, error: 'artifactId 无效' };

      if (typeof db.updateArtifact !== 'function') {
        return { success: false, error: 'DB 不支持 updateArtifact' };
      }
      // 找到 artifact 校验它当前是 deleted 状态
      const all = typeof db.listArtifacts === 'function' ? await db.listArtifacts({}) : [];
      const target = all.find((a) => a.id === artifactId);
      if (!target) return { success: false, error: '未找到对应 artifact' };
      if (target.status !== 'deleted') return { success: false, error: 'artifact 不处于已删除状态' };

      const newMeta = { ...(target.metadata || {}) };
      delete newMeta.deletedAt;
      await db.updateArtifact(artifactId, { status: 'draft', metadata: newMeta });
      console.log(`[v2:restoreDesignLesson] 恢复 artifactId=${artifactId}`);
      return { success: true, data: { artifactId, restored: true } };
    } catch (error) {
      console.error('[v2:restoreDesignLesson] 异常：', error);
      return { success: false, error: error.message };
    }
  });
}

module.exports = {
  register,
  // 2026-06-07：导出去重不变式 helper 供回归测试
  _internal: { _activeDesigns, _lessonNoOf, _smallestUnusedLesson, _findDraftDesignByLesson },
};
