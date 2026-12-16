/**
 * v2 课后作业 stage handlers — v4.3.3
 *
 * Channels:
 *   v2:homeworkGenerate    —— AI 基于讲稿 + PPT 生成作业题集
 *   v2:homeworkSave        —— 保存/更新 homework_set artifact
 *   v2:homeworkConfirm     —— 标 confirmed=true
 *   v2:homeworkList        —— 列出本笔记本所有 homework_set
 *   v2:homeworkGet         —— 读取单个详情
 *   v2:homeworkExportWord  —— 导出作业 Word（version: student 学生版 / teacher 教师版含评分要点+参考资料）
 */

'use strict';

const path = require('path');
const { dialog } = require('../../host/electron');
const { generateHomeworkFromLecture } = require('../../services/homework.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
// v4.3.3 老师反馈（2026-05-31）：课后作业导出 Word（学生版 / 教师版）。
const { exportHomeworkWord } = require('../../export/homework-word');
// v4.3.3 修复（codex 审计 2026-05-30）：列表"已确认"复用统一规则（confirmed + status），不读裸字段。
const { isArtifactConfirmed } = require('../../v2/contracts');
// v4.3.3 Bug1 真根因修复（codex 审计 2026-05-29 · 问题4）：
//   课后作业找讲稿/PPT 同样改用统一多来源节次解析 + 鲁棒回退，
//   不再只读 metadata.lessonNumber（否则 createArtifact 没存 metadata 时报"本节尚无讲稿"）。
const { version: artifactVersion } = require('../../services/artifact-revision.service');
const { getArtifactLessonNumber, pickLatestArtifactByLesson } = require('../../v2/artifact-lesson');
// v4.3.3 老师反馈（2026-05-31）：复用测验侧的"主题兜底找 PPT"，处理讲稿/PPT 编号不一致
const { findPptForLesson } = require('./quiz.handlers');

function pickLatestByLessonAndType(items, lessonNumber, type, stage) {
  return pickLatestArtifactByLesson(items, type, stage, lessonNumber);
}

/**
 * 老师拍板 ⑦（2026-09-29 · 课程会话 B2）：作业题数的唯一判定入口。
 *   原来 batch-step `taskCount: 4` + 前端四处 `taskCount: 4` + service `|| 4` 写死（H14）。
 *   现在：调用方显式给了题数（老师在界面上指定）→ 用它；否则读已确认进度表该节「作业次数」；缺失（空 / 0 / 没有进度表）→
 *   显式失败「第 N 节进度表缺作业次数，请补」（noRetry：批量不退避重试，原话给老师）。零 AI、在建 AI 客户端之前判定（不扣费）。
 */
async function resolveHomeworkTaskCount(db, notebookId, lessonNumber, options = {}) {
  const { homeworkCountOfRow, homeworkCountMissingText } = require('../../v2/intake-blockers');
  const explicit = Number(options && options.taskCount);
  if (explicit > 0) return { ok: true, taskCount: explicit, source: 'payload' };
  let rows = [];
  try { rows = await require('./autopath.handlers').scheduleRows(db, notebookId); } catch (_) { rows = []; }
  const row = rows.find((r) => Number(r.session) === Number(lessonNumber));
  const n = homeworkCountOfRow(row);
  if (n > 0) return { ok: true, taskCount: n, source: 'schedule' };
  return { ok: false, code: 'HOMEWORK_COUNT_MISSING', error: homeworkCountMissingText(Number(lessonNumber)) };
}

function matchHomework(items, payload) {
  const homework = items.find(item => Number(item.id) === Number(payload.homeworkId) && item.type === 'homework_set' && item.stage === 'homework' && item.status !== 'deleted');
  if (!homework || (payload.notebookId && Number(homework.notebookId) !== Number(payload.notebookId)) ||
      (payload.lessonNumber && getArtifactLessonNumber(homework) !== Number(payload.lessonNumber))) throw Error('找不到本节作业，请重新打开。');
  if (payload.expectedRevision && artifactVersion(homework) !== payload.expectedRevision) throw Error('作业已更新，请重新读取后再操作。');
  return homework;
}

function register(ipcMain, getDeps) {
  async function createAiClient(payload) {
    const { db } = getDeps();
    const config = await resolveProviderConfig({ payload, db, purpose: 'teaching_text' });
    return createAiClientByConfig(config);
  }

  ipcMain.handle('v2:homeworkGenerate', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!Number.isFinite(lessonNumber) || lessonNumber <= 0) return { success: false, error: 'lessonNumber 无效' };

      const items = await db.listArtifacts({ notebookId });
      const lectureArtifact = pickLatestByLessonAndType(items, lessonNumber, 'lecture_final', 'lecture');
      if (!isArtifactConfirmed(lectureArtifact) || lectureArtifact.dirty || !String(lectureArtifact.content?.finalScript || '').trim()) {
        return { success: false, code: 'LECTURE_NOT_CONFIRMED', noRetry: true, error: `请先审阅并确认第 ${lessonNumber} 节正式讲稿，再生成作业。` };
      }
      const pptArtifact = findPptForLesson(items, lessonNumber);
      const pptPages = pptArtifact
        ? (Array.isArray(pptArtifact.content?.pages) ? pptArtifact.content.pages
          : Array.isArray(pptArtifact.content?.pptPages) ? pptArtifact.content.pptPages : [])
        : [];

      const lessonMeta = lectureArtifact.metadata?.topic
        ? lectureArtifact.metadata
        : (lectureArtifact.content?.lessonMeta || {});

      // 老师拍板 ⑦：题数从进度表读，缺则显式失败（在建 AI 客户端之前：不调 AI、不扣费）
      const tc = await resolveHomeworkTaskCount(db, notebookId, lessonNumber, payload.options || {});
      if (!tc.ok) return { success: false, code: tc.code, noRetry: true, error: tc.error };

      const notebook = await db.getNotebookById(notebookId);
      const materials = Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [];
      const blueprintService = require('../../services/teaching-plan-contract.service');
      const blueprint = blueprintService.readLessonBlueprint(items, materials, lessonNumber);
      const facts = require('../../services/knowledge-graph.service').contextInjectionText(notebook || {}, lessonNumber, { stage: 'homework' });
      const aiClient = await createAiClient(payload);
      const result = await generateHomeworkFromLecture({
        courseMaterials: materials,
        // 2026-08-21 本体 v2 一期（INV8）：课程级事实块（平台/考核/身份只许引用）
        courseFactsText: [facts, blueprint ? '【老师确认的本节蓝图】\n' + JSON.stringify(blueprint.lesson) : ''].filter(Boolean).join('\n\n'),
        aiClient,
        lessonMeta,
        pptPages,
        lectureScript: String(lectureArtifact?.content?.finalScript || lectureArtifact?.content?.draftScript || ''),
        options: { ...(payload.options || {}), taskCount: tc.taskCount },
      });
      if (!result.success) return result;
      await blueprintService.assertBlueprintUnchanged(db, notebookId, lessonNumber, blueprint);
      const lineage = require('../../services/product-lineage.service');
      const refs = [[lectureArtifact, 'homework-lecture-excerpt'], [pptArtifact, 'homework-context']].filter(([artifact, kind]) =>
        artifact && (kind === 'homework-context' ? pptPages.length : artifact.content?.finalScript || artifact.content?.draftScript))
        .map(([artifact, kind]) => lineage.artifactRef(artifact, lineage.projectedInput(artifact, { kind }), { kind }));
      if (blueprint) refs.push(lineage.artifactRef(blueprint.artifact, blueprint.lesson, {
        kind: 'blueprint-lesson', lessonNumber, version: blueprint.version,
      }));
      for (const unit of result.homeworkSet.tasks) {
        const receipt = lineage.capture({ db, notebookId, lessonNumber, stage: 'homework', unit, references: refs, materials: result.supplied });
        if (receipt) unit.generationLineage = receipt;
      }
      return { success: true, data: { homeworkSet: result.homeworkSet, taskCount: tc.taskCount, taskCountSource: tc.source } };
    } catch (e) {
      console.error('[v2:homeworkGenerate]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 🔧 AI 自动修复（2026-08-21 第3批复制：与讲稿/测验同款「AI先修老师批」）───
  ipcMain.handle('v2:homeworkAutoFix', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber);
      if (!notebookId || !lessonNumber) return { success: false, error: '缺 notebookId / lessonNumber' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      // 2026-09-09：内容素材参考并入素材池（与讲稿同口径）
      try {
        const _wf = typeof db.getWorkflowState === 'function' ? await db.getWorkflowState(notebookId) : null;
        if (_wf) notebook.courseMaterials = require('../../services/source-contract.service').mergeCourseMaterials(notebook.courseMaterials, _wf);
      } catch (e) { console.warn('[v2] 并入内容素材参考失败：' + e.message); }
      const autofix = require('../../services/lecture-autofix.service');
      const reviewSvc = require('../../services/batch-review.service');
      const artifact = (await db.getArtifactsByNotebook(notebookId) || [])
        .filter((a) => a.type === 'homework_set' && a.status !== 'deleted'
          && (Number(a.metadata?.lessonNumber) || 0) === lessonNumber)
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (!artifact) return { success: false, error: `第 ${lessonNumber} 节没有作业产物` };

      const before = reviewSvc.reviewHomeworkLesson(artifact, { notebook });
      const meta = artifact.metadata || {};
      const hours = (Number(meta.theoryHours) || 0) + (Number(meta.practiceHours) || 0) || Number(meta.totalHours) || 2;
      const { instruction, fixableCount, skipped } = autofix.buildHomeworkCombinedInstruction(before.findings, { hours });
      if (!fixableCount) return { success: true, data: { nothingToFix: true, before: before.findings, skipped, lessonNumber } };

      const aiClient = createAiClientByConfig(await resolveProviderConfig({ payload, db, purpose: 'teaching_text' }));
      if (!aiClient) return { success: false, error: '未配置 AI 客户端' };
      const beforeTasks = artifact.content?.tasks || [];
      let parsed;
      try {
        const raw = await aiClient.chatJson({
          systemPrompt: instruction,
          userPrompt: JSON.stringify({ tasks: beforeTasks }).slice(0, 16000),
          temperature: 0.3, maxTokens: 8000,
        });
        parsed = (raw && typeof raw === 'object') ? raw : JSON.parse(String(raw).replace(/```(?:json)?|```/g, ''));
      } catch (e) {
        return { success: false, error: `AI 修复失败：${e.message}` };
      }
      const check = autofix.validatePatchedHomework(beforeTasks, parsed);
      if (!check.ok) return { success: false, error: `修复稿被拒收：${check.reason}——原任务未动` };

      const updated = await db.updateArtifact(artifact.id, {
        content: { ...(artifact.content || {}), tasks: parsed.tasks },
        status: 'edited', confirmed: false,
      });
      const after = reviewSvc.reviewHomeworkLesson(updated, { notebook });
      console.log(`[v2:homeworkAutoFix] 第${lessonNumber}节：修 ${fixableCount} 项，问题 ${before.findings.length}→${after.findings.length}`);
      return {
        success: true,
        data: {
          lessonNumber, fixedTargets: fixableCount,
          before: before.findings, after: after.findings, afterStatus: after.status,
          skipped, beforeChars: beforeTasks.length, afterChars: parsed.tasks.length, instruction,
        },
      };
    } catch (e) {
      console.error('[v2:homeworkAutoFix] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  const saveHomework = async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const homeworkId = Number(payload.homeworkId);
      const metadata = payload.metadata || {};
      const content = require('../../services/product-lineage.service').filterForSave(payload.content || {},
        { db, notebookId, lessonNumber: metadata.lessonNumber, stage: 'homework' });
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!metadata.lessonNumber) return { success: false, error: 'metadata.lessonNumber 必填' };

      if (payload.reviewedSources !== undefined) {
        const lessonNumber = Number(metadata.lessonNumber);
        const bindings = payload.reviewedSources;
        const tasks = content.tasks;
        if (!Array.isArray(tasks) || !Array.isArray(bindings) || !bindings.length ||
            new Set(bindings.map(binding => binding?.taskIndex)).size !== bindings.length) {
          return { success: false, error: '逐项作业来源记录无效' };
        }
        const items = await db.listArtifacts({ notebookId });
        const existing = pickLatestByLessonAndType(items, lessonNumber, 'homework_set', 'homework');
        if (!existing || Number(existing.id) !== homeworkId) {
          return { success: false, error: '作业已变化或不属于当前课次' };
        }
        const ppt = pickLatestByLessonAndType(items, lessonNumber, 'ppt_outline', 'ppt');
        const lecture = pickLatestByLessonAndType(items, lessonNumber, 'lecture_final', 'lecture');
        if (![ppt, lecture].every(artifact => isArtifactConfirmed(artifact) && !artifact.dirty) ||
            !String(lecture?.content?.finalScript || '').trim()) {
          return { success: false, error: '请先确认本节课件与正式讲稿' };
        }
        const lineage = require('../../services/product-lineage.service');
        const pages = ppt.content?.pptPages || ppt.content?.pages || [];
        for (const binding of bindings) {
          const { taskIndex, pageNumber, sectionTitle, pptId, lectureId, pptRevision, lectureRevision } = binding || {};
          const unit = Number.isSafeInteger(taskIndex) && tasks[taskIndex];
          const page = { kind: 'homework-page', number: Number(pageNumber) };
          const section = { kind: 'homework-lecture-section', title: String(sectionTitle || '').trim() };
          const sectionInput = lineage.projectedInput(lecture, section);
          const { version } = require('../../services/artifact-revision.service');
          if (!unit || Number(ppt.id) !== Number(pptId) || Number(lecture.id) !== Number(lectureId) ||
              (pptRevision && pptRevision !== version(ppt)) || (lectureRevision && lectureRevision !== version(lecture)) ||
              !Array.isArray(pages) || pages.filter(entry => Number(entry.pageNumber) === page.number).length !== 1 || !sectionInput) {
            return { success: false, error: '作业来源与当前课件或正式讲稿不匹配，请重新核对' };
          }
          const receipt = lineage.capture({ db, notebookId, lessonNumber, stage: 'homework', unit, origin: 'manual-source-review',
            references: [lineage.artifactRef(ppt, lineage.projectedInput(ppt, page), page),
              lineage.artifactRef(lecture, sectionInput, section)] });
          if (!receipt) return { success: false, error: '无法保存逐项作业来源记录' };
          tasks[taskIndex] = { ...unit, reviewedLineage: receipt };
        }
      }

      const revisionOptions = payload.expectedRevision
        ? { expectedRevision: payload.expectedRevision }
        : undefined;

      let artifact;
      const title = `第 ${metadata.lessonNumber} 节·课后作业（${(content.tasks || []).length} 道）`;
      if (homeworkId && typeof db.updateArtifact === 'function') {
        // v4.3.3 修复（codex 审计 2026-05-30）：编辑保存后把 confirmed 置回 false，
        //   消除"confirmed=true 但 status=draft"不一致态（报告悄悄锁回、UI 仍显示已确认）。
        artifact = await db.updateArtifact(homeworkId, { content, metadata, title, status: 'draft', confirmed: false }, revisionOptions);
      } else {
        artifact = await db.createArtifact({
          notebookId, type: 'homework_set', stage: 'homework',
          title, content, metadata, status: 'draft', confirmed: false,
        });
      }
      // v4.3.3 codex 复审（2026-05-30）：保存=撤销确认，下游 video/report 标 dirty，避免状态滞后。
      if (typeof db.markDownstreamDirty === 'function') {
        try { await db.markDownstreamDirty(notebookId, 'homework', 'homework-edited', [Number(metadata.lessonNumber)]); } catch (_) {}
      }
      // v4.3.3 codex 第3轮复审（2026-05-30）：保存撤销确认后按 artifacts 重算 unlockedStages，
      //   否则持久化 workflow 仍含 report（报告卡保持"已解锁"）。
      if (typeof syncWorkflowStageAvailability === 'function') {
        try { await syncWorkflowStageAvailability(notebookId, { preferredStage: 'homework' }); } catch (_) {}
      }
      return { success: true, data: { homeworkId: artifact?.id, metadata } };
    } catch (e) {
      console.error('[v2:homeworkSave]', e);
      return { success: false, error: e.message };
    }
  };
  ipcMain.handle('v2:homeworkSave', saveHomework);
  ipcMain.handle('v2:homeworkConversation', async (event, payload = {}) => {
    try {
      const { db } = getDeps();
      const review=require('../../services/assessment-candidate.service');
      return await review.run(db,payload,async()=>{
      const notebookId = Number(payload.notebookId), lessonNumber = Number(payload.lessonNumber);
      if (!notebookId || !lessonNumber || !payload.expectedRevision) throw Error('请重新打开本节作业。');
      const items = await db.listArtifacts({ notebookId });
      const replay=review.replay('homework',payload,items);
      if(replay)return replay;
      const homework = matchHomework(items, payload);
      const lecture = pickLatestByLessonAndType(items, lessonNumber, 'lecture_final', 'lecture');
      const ppt = findPptForLesson(items, lessonNumber);
      const instruction = String(payload.instruction || '').trim();
      if (!instruction || instruction.length > 4000) throw Error('请输入 1 至 4000 字的要求。');
      const editing = payload.mode === 'edit' && !require('../../../shared/teacher-turn-policy').discussionOnly(payload);
      if (!['edit','question'].includes(payload.mode)) throw Error('请选择讨论或改题。');
      if (editing && (!isArtifactConfirmed(lecture) || lecture.dirty)) throw Error('请先确认本节讲稿，再修改作业。');
      const service = require('../../services/homework-conversation.service');
      const tasks = homework.content.tasks;
      const request = service.makeRequest({ editing, tasks, lecture, ppt, instruction, history:payload.history });
      const approved=payload.candidate&&review.approve('homework',payload,lecture,ppt);
      const ai = approved?null:await createAiClient(payload);
      const guard=require('../../../shared/teaching-preservation');
      const {reply,response,updated}=await guard.repair(async feedback=>{
        const raw = approved?{reply:'已读回修改后的草稿，待教师确认。',changes:approved}:await ai.chatJson(feedback ? {...request,systemPrompt:request.systemPrompt+feedback} : request);
        if (ai?.lastMeta?.finishReason === 'length') throw Error('助手回复超出长度，当前作业已保留。');
        const response = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const reply = String(response?.reply || '').trim();
        if (!reply) throw Error('助手没有返回有效答复，请重试。');
        if (editing) {
          if(!Array.isArray(response.changes)||!response.changes.length) guard.rejectEdit('没有提交题目修改');
          const updated = service.applyChanges(tasks, response.changes);
          if(require('node:util').isDeepStrictEqual(tasks,updated)) guard.rejectEdit('题目没有实际改动');
          tasks.forEach((row,i)=>guard.protect(row,updated[i],instruction));
          guard.checkRequest(instruction,response.changes.map(({number})=>updated[number-1]));
          return {reply,response,updated};
        }
        return {reply,response};
      });
      if (editing) {
        const current = await db.listArtifacts({ notebookId });
        matchHomework(current, payload);
        const latestLecture = pickLatestByLessonAndType(current, lessonNumber, 'lecture_final', 'lecture');
        const latestPpt = findPptForLesson(current, lessonNumber);
        if (!latestLecture || artifactVersion(lecture) !== artifactVersion(latestLecture) || (ppt && artifactVersion(ppt)) !== (latestPpt && artifactVersion(latestPpt))) throw Error('讲稿或课件已更新，请重新核对后再改题。');
        if(!approved)return {success:true,data:{
          candidate:review.proposal('homework',payload,response.changes,lecture,ppt),
          reply:'请核对下方修改前后内容。尚未覆盖当前版本。'}};
        const lineage = require('../../services/product-lineage.service');
        const references = [[lecture,{kind:'homework-lecture-excerpt'}],[ppt,{kind:'homework-context'}]].filter(([artifact]) => artifact).map(([artifact,part]) =>
          lineage.artifactRef(artifact, lineage.projectedInput(artifact,part),part));
        for (const {number} of response.changes) {
          const unit = updated[number-1];
          const receipt = lineage.capture({db,notebookId,lessonNumber,stage:'homework',unit,references,origin:'teacher-conversation'});
          if (receipt) unit.generationLineage = receipt;
        }
        const minutes = updated.reduce((sum,t)=>sum+(Number(t.estimatedMinutes)||0),0);
        const expected = lineage.filterForSave({ tasks:updated }, {db, notebookId, lessonNumber, stage:'homework'});
        const assessmentReview=review.receipt('homework',payload,expected.tasks);
        const saved = await saveHomework(event, { notebookId, homeworkId:homework.id, expectedRevision:payload.expectedRevision,
          metadata:{ ...homework.metadata, lessonNumber, assessmentReview }, content:{ ...homework.content, tasks:updated, metadata:{ ...homework.content.metadata, totalEstimatedMinutes:minutes, estimatedHours:Math.round(minutes/6)/10 } } });
        if (!saved.success) return saved;
        const persisted = await db.getArtifactById(homework.id);
        if (!persisted || persisted.confirmed || persisted.metadata?.assessmentReview?.id!==assessmentReview.id || !require('node:util').isDeepStrictEqual(
          persisted.content?.tasks, JSON.parse(JSON.stringify(expected.tasks))))
          throw Error('未读回本次修改的完整草稿，请核对最新内容。');
        return { success:true, data:{ reply, artifactId:persisted.id, version:artifactVersion(persisted) } };
      }
      return { success:true, data:{readOnly:true,reply:require('../../services/discussion-safety.service').checkedDiscussion(reply,'homework')} };
      });
    } catch (error) { return { success:false, error:error.message }; }
  });
  ipcMain.handle('v2:homeworkConfirm', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const homeworkId = Number(payload.homeworkId);
      if (!Number.isFinite(homeworkId) || homeworkId <= 0) return { success: false, error: 'homeworkId 无效' };
      if (payload.expectedRevision) matchHomework(await db.listArtifacts({notebookId:Number(payload.notebookId)}), payload);
      const updated = await db.updateArtifact(homeworkId, {
        confirmed: true, status: 'confirmed', confirmedAt: new Date().toISOString(),
      },payload.stageUnitScope?{expectedRevision:payload.stageUnitScope.version,stageUnitScope:payload.stageUnitScope,invalidateStageUnits:true}:payload.expectedRevision ? {expectedRevision:payload.expectedRevision} : {});
      const notebookId = Number(updated?.notebookId || payload.notebookId);
      if (Number.isFinite(notebookId) && notebookId > 0) {
        // 2026-08-08 确认即归档：成品自动写进备课空间对应阶段文件夹（失败不阻断确认，
        //   老师可稍后手动导出；磁盘文件是单向副本，删了不影响系统内产物）。
        try {
          const { archiveConfirmedArtifact } = require('../../services/auto-archive.service');
          archiveConfirmedArtifact({ db, notebookId, stage: 'homework', artifactId: homeworkId })
            .catch((e) => console.warn('[auto-archive] homework 异步失败：' + e.message));
        } catch (e) { console.warn('[auto-archive] homework 触发失败：' + e.message); }
        if (typeof syncWorkflowStageAvailability === 'function') {
          try { await syncWorkflowStageAvailability(notebookId, { preferredStage: 'homework' }); } catch (_) {}   // 2026-08-08 单节确认只解锁不跳转
        }
        // v4.3.3 Codex #5：上游 homework 改 → video/report 标 dirty
        if (!payload.stageUnitScope && typeof db.markDownstreamDirty === 'function') {
          const lessonNumber = require('../../v2/artifact-lesson').getArtifactLessonNumber(updated);
          try { await db.markDownstreamDirty(notebookId, 'homework', 'homework-confirmed', lessonNumber ? [lessonNumber] : null); } catch (_) {}
        }
      }
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'homework', artifactId: homeworkId, channel: 'v2:homeworkConfirm' });
      return { success: true, data: { homeworkId, confirmed: true } };
    } catch (e) {
      console.error('[v2:homeworkConfirm]', e);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('v2:homeworkList', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };
      const items = await db.listArtifacts({ notebookId: id });
      const homeworks = items
        .filter((a) => a.type === 'homework_set' && a.stage === 'homework' && a.status !== 'deleted')
        .sort((a, b) => (Number(a.metadata?.lessonNumber) || 0) - (Number(b.metadata?.lessonNumber) || 0))
        .map((a) => ({
          id: a.id,
          type: a.type, stage: a.stage, status: a.status, dirty: a.dirty === true,
          metadata: { ...a.metadata, lessonNumber: require('../../v2/artifact-lesson').getArtifactLessonNumber(a) },
          lessonNumber: Number(a.metadata?.lessonNumber) || 0,
          topic: a.metadata?.topic || '',
          totalTasks: (a.content?.tasks || []).length,
          totalEstimatedMinutes: a.content?.metadata?.totalEstimatedMinutes || 0,
          confirmed: isArtifactConfirmed(a),
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        }));
      return { success: true, data: { notebookId: id, homeworks } };
    } catch (e) {
      console.error('[v2:homeworkList]', e);
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('v2:homeworkGet', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const homeworkId = Number(payload.homeworkId);
      if (!Number.isFinite(homeworkId) || homeworkId <= 0) return { success: false, error: 'homeworkId 无效' };
      const items = await db.listArtifacts(payload.notebookId ? {notebookId:Number(payload.notebookId)} : {});
      const target = matchHomework(items, payload);
      return { success:true, data:{homework:target, version:artifactVersion(target)} };
    } catch (e) {
      console.error('[v2:homeworkGet]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 导出作业 Word（version: 'student' 学生版 / 'teacher' 教师版含评分要点+参考资料）──────
  ipcMain.handle('v2:homeworkExportWord', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };
      const version = payload.version === 'teacher' ? 'teacher' : 'student';

      const items = await db.listArtifacts({ notebookId });
      let hwArtifact = null;
      if (Number(payload.homeworkId) > 0) {
        hwArtifact = items.find((a) => Number(a.id) === Number(payload.homeworkId)) || null;
      } else if (Number(payload.lessonNumber) > 0) {
        hwArtifact = pickLatestByLessonAndType(items, Number(payload.lessonNumber), 'homework_set', 'homework');
      }
      // codex 第2轮复审（2026-05-31）：优先用前端传来的"当前在编内容"导出，绝不通过 Save 改源 artifact
      //   （Save 会撤销确认）。无 content 时才回退 DB 已存内容。
      if (payload.requireConfirmed) {
        hwArtifact = matchHomework(items, payload);
        if (!isArtifactConfirmed(hwArtifact) || hwArtifact.dirty) throw Error('请先确认本节作业。');
      }
      const homeworkSet = (!payload.requireConfirmed && payload.content && Array.isArray(payload.content.tasks))
        ? payload.content
        : (hwArtifact?.content || {});
      if (!Array.isArray(homeworkSet.tasks) || homeworkSet.tasks.length === 0) {
        return { success: false, error: '未找到该节作业或作业为空，请先生成并保存' };
      }

      const lessonNumber = Number(hwArtifact?.metadata?.lessonNumber) || Number(homeworkSet.metadata?.lessonNumber) || Number(payload.lessonNumber) || '';
      const topic = hwArtifact?.metadata?.topic || homeworkSet.metadata?.topic || '';
      const verLabel = version === 'teacher' ? '教师版' : '学生版';
      const picked = await dialog.showSaveDialog(mainWindow || null, {
        title: `导出课后作业 Word（${verLabel}）`,
        defaultPath: `${notebook.name || '课程'}${lessonNumber ? '-第' + lessonNumber + '节' : ''}-课后作业-${verLabel}.docx`,
        filters: [{ name: 'Word', extensions: ['docx'] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const outputPath = picked.filePath.endsWith('.docx') ? picked.filePath : `${picked.filePath}.docx`;

      const result = await exportHomeworkWord({
        homeworkSet,
        meta: { courseName: notebook.name || '课程', lessonNumber, topic },
        version,
        outputPath,
      });

      if (typeof db.createArtifact === 'function') {
        await db.createArtifact({
          notebookId,
          type: 'homework_export_word',
          stage: 'homework',
          title: `${notebook.name || '课程'}${lessonNumber ? ' 第' + lessonNumber + '节' : ''} 课后作业 Word（${verLabel}）`,
          content: { filePath: outputPath, version, taskCount: result.taskCount },
          format: 'docx',
          status: 'exported',
          confirmed: true,
          storagePath: outputPath,
          previewText: path.basename(outputPath),
          metadata: { lessonNumber: lessonNumber || 0, topic, version },
          sourceArtifactIds: hwArtifact ? [hwArtifact.id] : [],
        });
      }
      return { success: true, data: { filePath: outputPath, version, taskCount: result.taskCount } };
    } catch (e) {
      console.error('[v2:homeworkExportWord]', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { register, resolveHomeworkTaskCount };
