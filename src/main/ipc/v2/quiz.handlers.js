/**
 * v2 在线测验 stage handlers — v4.3.3
 *
 * Channels:
 *   v2:quizGenerate    —— AI 基于 PPT 骨架 + 讲稿 生成测验题集
 *   v2:quizSave        —— 保存/更新 quiz_set artifact（status=draft）
 *   v2:quizConfirm     —— 标 confirmed=true 解锁下游
 *   v2:quizList        —— 列出本笔记本所有 quiz_set
 *   v2:quizGet         —— 读取单个 quiz_set 详情
 *   v2:quizExportClassroomHtml —— 导出「课堂互动 HTML」（讲台展示 + 学生自测，单文件无依赖，便于课堂投影）
 */

'use strict';

const path = require('path');
const { dialog } = require('../../host/electron');
const { generateQuizFromPpt } = require('../../services/quiz.service');
const { resolveProviderConfig, createAiClientByConfig } = require('../../api/provider-config');
// v4.3.3 老师反馈（2026-05-31）：在线测验导出「课堂互动 HTML」（讲台展示 + 学生自测，单文件无依赖）。
const { exportQuizClassroomHtml } = require('../../export/quiz-classroom-html');
// v4.3.3 修复（codex 审计 2026-05-30）：列表"已确认"复用统一规则（confirmed + status），不读裸字段。
const { isArtifactConfirmed } = require('../../v2/contracts');

// v4.3.3 Bug1 真根因修复（codex 审计 2026-05-29）：
//   改用统一的 pickLatestArtifactByLesson（多来源解析 lessonNumber：metadata / metadata.lessonContext
//   / content.lessonMeta / content.lessonContext），根治"createArtifact 没存 metadata 时按节匹配失败、
//   多节课无 metadata 时串课"问题。
const { pickLatestArtifactByLesson, getArtifactLessonNumber } = require('../../v2/artifact-lesson');

function pickLatestByLesson(items, type, stage, lessonNumber) {
  return pickLatestArtifactByLesson(items, type, stage, lessonNumber);
}

function pickLatestPptByLesson(items, lessonNumber) {
  return pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', lessonNumber);
}

function pickLatestLectureByLesson(items, lessonNumber) {
  return pickLatestArtifactByLesson(items, 'lecture_final', 'lecture', lessonNumber);
}

// v4.3.3 老师反馈（2026-05-31）：讲稿与 PPT 编号不一致兜底匹配。
//   老师按自己素材编号导入讲稿（如第1-4节），PPT 却按进度表真实节次生成（如第10-13节），
//   导致测验按 lessonNumber 找不到 PPT。这里在节次号匹配失败时，用本节讲稿主题去匹配同主题 PPT。
function lessonTopicOf(a) {
  return String(a?.metadata?.topic || a?.content?.lessonMeta?.topic || a?.content?.lessonContext?.topic || '').trim();
}
function normTopic(s) {
  return String(s || '').replace(/[的之·、，,。：:\s（）()【】\[\]]/g, '').trim();
}
function topicsMatch(a, b) {
  const na = normTopic(a), nb = normTopic(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  // 取较短的一方做包含判断 + 至少 4 个字，避免短词误匹配
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
  return short.length >= 4 && long.includes(short);
}
function findPptForLesson(items, lessonNumber) {
  // ① 先按节次号精确找（原行为）
  let ppt = pickLatestArtifactByLesson(items, 'ppt_outline', 'ppt', lessonNumber);
  if (ppt) return ppt;
  // ② 节次号找不到 → 用本节讲稿主题做兜底匹配同主题 PPT
  const lecture = pickLatestArtifactByLesson(items, 'lecture_final', 'lecture', lessonNumber);
  const topic = lessonTopicOf(lecture);
  if (!topic) return null;
  return items
    .filter((a) => a.type === 'ppt_outline' && a.stage === 'ppt' && isArtifactConfirmed(a) && topicsMatch(lessonTopicOf(a), topic))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0] || null;
}

/** 测验产物标题唯一实现（题数必须跟内容走，2026-08-22）*/
function quizTitleOf(lessonNumber, questions) {
  return `第 ${lessonNumber} 节·在线测验（${(Array.isArray(questions) ? questions : []).length} 题）`;
}

const { version: artifactVersion } = require('../../services/artifact-revision.service');
function matchQuiz(items, payload) {
  const quiz = items.find(item => Number(item.id) === Number(payload.quizId) && item.type === 'quiz_set' && item.stage === 'quiz' && item.status !== 'deleted');
  if (!quiz || (payload.notebookId && Number(quiz.notebookId) !== Number(payload.notebookId)) ||
      (payload.lessonNumber && getArtifactLessonNumber(quiz) !== Number(payload.lessonNumber))) throw Error('找不到本节测验，请重新打开。');
  if (payload.expectedRevision && artifactVersion(quiz) !== payload.expectedRevision) throw Error('测验已更新，请重新读取后再操作。');
  return quiz;
}

function register(ipcMain, getDeps) {
  async function createAiClient(payload) {
    const { db } = getDeps();
    const config = await resolveProviderConfig({ payload, db, purpose: 'teaching_text' });
    return createAiClientByConfig(config);
  }

  // ── 生成测验 ─────────────────────────────────────────
  ipcMain.handle('v2:quizGenerate', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonNumber = Number(payload.lessonNumber);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!Number.isFinite(lessonNumber) || lessonNumber <= 0) return { success: false, error: 'lessonNumber 无效' };

      const items = await db.listArtifacts({ notebookId });
      // v4.3.3 老师反馈（2026-05-31）：节次号找不到时按主题兜底（讲稿/PPT 编号不一致场景）
      const pptArtifact = findPptForLesson(items, lessonNumber);
      if (!pptArtifact) {
        // v4.3.3 Bug1：区分"完全没 PPT"和"选错节"两种情况，给可执行提示
        const anyPpt = items.some((a) => a.type === 'ppt_outline' && a.stage === 'ppt');
        const error = anyPpt
          ? `第 ${lessonNumber} 节没有对应的 PPT（按节次号和主题都没匹配到）。请确认上方"选择节课"选对了节次，或回到"教学课件"阶段为本节生成 PPT。`
          : `本笔记本尚未生成任何 PPT。请先回到"教学课件"阶段生成并确认 PPT，再来出题。`;
        return { success: false, error };
      }
      const lectureArtifact = pickLatestLectureByLesson(items, lessonNumber);
      if (!isArtifactConfirmed(lectureArtifact) || lectureArtifact.dirty || !String(lectureArtifact.content?.finalScript || '').trim()) {
        return { success: false, code: 'LECTURE_NOT_CONFIRMED', noRetry: true, error: `请先审阅并确认第 ${lessonNumber} 节正式讲稿，再生成测验。` };
      }
      const pptPages = Array.isArray(pptArtifact.content?.pages) ? pptArtifact.content.pages
        : Array.isArray(pptArtifact.content?.pptPages) ? pptArtifact.content.pptPages
        : [];
      if (pptPages.length === 0) {
        return { success: false, error: 'PPT artifact 内 pages 为空' };
      }

      const lessonMeta = pptArtifact.metadata?.topic
        ? pptArtifact.metadata
        : (pptArtifact.content?.lessonMeta || {});

      const notebook = await db.getNotebookById(notebookId);
      const materials = Array.isArray(notebook?.courseMaterials) ? notebook.courseMaterials : [];
      const blueprintService = require('../../services/teaching-plan-contract.service');
      const blueprint = blueprintService.readLessonBlueprint(items, materials, lessonNumber);
      const facts = require('../../services/knowledge-graph.service').contextInjectionText(
        notebook || {}, lessonNumber, { stage: 'quiz', prefsLessonNumber: lessonNumber }
      );
      const aiClient = await createAiClient(payload);
      const result = await generateQuizFromPpt({
        courseMaterials: materials,
        // 2026-08-21 本体 v2 一期（INV8）：课程级事实块（平台/考核/身份只许引用）
        courseFactsText: [facts, blueprint ? '【老师确认的本节蓝图】\n' + JSON.stringify(blueprint.lesson) : ''].filter(Boolean).join('\n\n'),
        aiClient,
        lessonMeta,
        pptPages,
        lectureScript: String(lectureArtifact?.content?.finalScript || lectureArtifact?.content?.draftScript || ''),
        options: payload.options || {},
      });
      if (!result.success) return result;
      await blueprintService.assertBlueprintUnchanged(db, notebookId, lessonNumber, blueprint);

      const lineage = require('../../services/product-lineage.service');
      const blueprintRef = blueprint && lineage.artifactRef(blueprint.artifact, blueprint.lesson, {
        kind: 'blueprint-lesson', lessonNumber, version: blueprint.version,
      });
      const lectureRef = lectureArtifact && (lectureArtifact.content?.finalScript || lectureArtifact.content?.draftScript)
        ? lineage.artifactRef(lectureArtifact, lineage.projectedInput(lectureArtifact, { kind: 'quiz-lecture' }), { kind: 'quiz-lecture' }) : null;
      for (const unit of result.quizSet.questions) {
        const page = Number(unit.sourcePageNumber);
        const part = page > 0 && pptPages.filter(p => Number(p.pageNumber) === page).length === 1
          ? { kind: 'quiz-page', number: page } : { kind: 'quiz-context' };
        const receipt = lineage.capture({ db, notebookId, lessonNumber, stage: 'quiz', unit, materials: result.supplied,
          references: [blueprintRef, lectureRef, lineage.artifactRef(pptArtifact, lineage.projectedInput(pptArtifact, part), part)] });
        if (receipt) unit.generationLineage = receipt;
      }
      return { success: true, data: { quizSet: result.quizSet } };
    } catch (e) {
      console.error('[v2:quizGenerate]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 保存测验题集（draft） ──────────────────────────────
  // ── 🔧 AI 自动修复（2026-08-21 第3批复制：与讲稿同款「AI先修老师批」）────────
  //   诊断(确定性) → 组合指令 → AI patch(结构化JSON) → 修后校验(题数不减/结构完整)
  //   → 落库置未确认(过本体闸门) → 重跑质检 → 修复报告。
  ipcMain.handle('v2:quizAutoFix', async (event, payload = {}) => {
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
        .filter((a) => a.type === 'quiz_set' && a.status !== 'deleted'
          && (Number(a.metadata?.lessonNumber) || 0) === lessonNumber)
        .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
      if (!artifact) return { success: false, error: `第 ${lessonNumber} 节没有测验产物` };

      const before = reviewSvc.reviewQuizLesson(artifact, { notebook });
      const { instruction, fixableCount, skipped } = autofix.buildQuizCombinedInstruction(before.findings);
      if (!fixableCount) return { success: true, data: { nothingToFix: true, before: before.findings, skipped, lessonNumber } };

      const aiClient = createAiClientByConfig(await resolveProviderConfig({ payload, db, purpose: 'teaching_text' }));
      if (!aiClient) return { success: false, error: '未配置 AI 客户端' };
      const beforeQs = artifact.content?.questions || [];
      let parsed;
      try {
        const raw = await aiClient.chatJson({
          systemPrompt: instruction,
          userPrompt: JSON.stringify({ questions: beforeQs }).slice(0, 16000),
          temperature: 0.3, maxTokens: 8000,
        });
        parsed = (raw && typeof raw === 'object') ? raw : JSON.parse(String(raw).replace(/```(?:json)?|```/g, ''));
      } catch (e) {
        return { success: false, error: `AI 修复失败：${e.message}` };
      }
      const check = autofix.validatePatchedQuiz(beforeQs, parsed);
      if (!check.ok) return { success: false, error: `修复稿被拒收：${check.reason}——原题未动` };

      const updated = await db.updateArtifact(artifact.id, {
        content: { ...(artifact.content || {}), questions: parsed.questions },
        // 2026-08-22：标题里的题数必须跟着内容走——老师看到"（4 题）"实际 8 题就是这里没刷新
        title: quizTitleOf(lessonNumber, parsed.questions),
        status: 'edited', confirmed: false,
      });
      const after = reviewSvc.reviewQuizLesson(updated, { notebook });
      console.log(`[v2:quizAutoFix] 第${lessonNumber}节：修 ${fixableCount} 项，问题 ${before.findings.length}→${after.findings.length}`);
      return {
        success: true,
        data: {
          lessonNumber, fixedTargets: fixableCount,
          before: before.findings, after: after.findings, afterStatus: after.status,
          skipped, beforeChars: beforeQs.length, afterChars: parsed.questions.length, instruction,
        },
      };
    } catch (e) {
      console.error('[v2:quizAutoFix] 异常：', e);
      return { success: false, error: e.message };
    }
  });

  const saveQuiz = async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const quizId = Number(payload.quizId);
      const metadata = payload.metadata || {};
      const lineage = require('../../services/product-lineage.service');
      const content = lineage.filterForSave(payload.content || {},
        { db, notebookId, lessonNumber: metadata.lessonNumber, stage: 'quiz' });
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (!metadata.lessonNumber) return { success: false, error: 'metadata.lessonNumber 必填' };

      if (payload.reviewedSources !== undefined) {
        const lessonNumber = Number(metadata.lessonNumber);
        const bindings = payload.reviewedSources;
        const questions = content.questions;
        if (!Array.isArray(questions) || !Array.isArray(bindings) || !bindings.length ||
            new Set(bindings.map(binding => binding?.questionIndex)).size !== bindings.length) {
          return { success: false, error: '逐题来源记录无效' };
        }
        const items = await db.listArtifacts({ notebookId });
        if (quizId && !items.some(artifact => Number(artifact.id) === quizId && artifact.type === 'quiz_set' &&
            artifact.stage === 'quiz' && artifact.status !== 'deleted' && getArtifactLessonNumber(artifact) === lessonNumber)) {
          return { success: false, error: '测验不属于当前课程与课次' };
        }
        const ppt = pickLatestPptByLesson(items, lessonNumber);
        const lecture = pickLatestLectureByLesson(items, lessonNumber);
        if (![ppt, lecture].every(artifact => isArtifactConfirmed(artifact) && !artifact.dirty) ||
            !String(lecture?.content?.finalScript || '').trim()) {
          return { success: false, error: '请先确认本节课件与正式讲稿' };
        }
        const pages = ppt.content?.pages || ppt.content?.pptPages || [];
        for (const binding of bindings) {
          const { questionIndex, pageNumber, sectionTitle, pptId, lectureId, pptRevision, lectureRevision } = binding || {};
          const unit = Number.isSafeInteger(questionIndex) && questions[questionIndex];
          const page = { kind: 'quiz-page', number: Number(pageNumber) };
          const section = { kind: 'quiz-lecture-section', title: String(sectionTitle || '').trim() };
          const sectionInput = lineage.projectedInput(lecture, section);
          const { version } = require('../../services/artifact-revision.service');
          if (!unit || Number(ppt.id) !== Number(pptId) || Number(lecture.id) !== Number(lectureId) ||
              (pptRevision && pptRevision !== version(ppt)) || (lectureRevision && lectureRevision !== version(lecture)) ||
              !Array.isArray(pages) ||
              pages.filter(entry => Number(entry.pageNumber) === page.number).length !== 1 || !sectionInput) {
            return { success: false, error: '逐题来源与当前课件或正式讲稿不匹配，请重新核对' };
          }
          const receipt = lineage.capture({ db, notebookId, lessonNumber, stage: 'quiz', unit, origin: 'manual-source-review',
            references: [lineage.artifactRef(ppt, lineage.projectedInput(ppt, page), page),
              lineage.artifactRef(lecture, sectionInput, section)] });
          if (!receipt) return { success: false, error: '无法保存逐题来源记录' };
          questions[questionIndex] = { ...unit, reviewedLineage: receipt };
        }
      }

      const revisionOptions = payload.expectedRevision
        ? { expectedRevision: payload.expectedRevision }
        : undefined;

      let artifact;
      const title = quizTitleOf(metadata.lessonNumber, content.questions);
      if (quizId && typeof db.updateArtifact === 'function') {
        // v4.3.3 修复（codex 审计 2026-05-30）：编辑保存后必须把 confirmed 置回 false，
        //   否则留下"confirmed=true 但 status=draft"不一致态——报告悄悄锁回、UI 仍显示已确认。
        artifact = await db.updateArtifact(quizId, { content, metadata, title, status: 'draft', confirmed: false }, revisionOptions);
      } else {
        artifact = await db.createArtifact({
          notebookId, type: 'quiz_set', stage: 'quiz',
          title, content, metadata, status: 'draft', confirmed: false,
        });
      }
      // v4.3.3 codex 复审（2026-05-30）：保存=改成草稿（撤销确认），下游 video/report 标 dirty。
      if (typeof db.markDownstreamDirty === 'function') {
        try { await db.markDownstreamDirty(notebookId, 'quiz', 'quiz-edited', [Number(metadata.lessonNumber)]); } catch (_) {}
      }
      // v4.3.3 codex 第3轮复审（2026-05-30）：保存撤销确认后必须按 artifacts 重算 unlockedStages，
      //   否则持久化 workflow 仍含 report（报告阶段卡保持"已解锁"）。syncWorkflowStageAvailability
      //   内部走 computeUnlockedStages(artifacts) 重算，保持 currentStage 在 quiz。
      if (typeof syncWorkflowStageAvailability === 'function') {
        try { await syncWorkflowStageAvailability(notebookId, { preferredStage: 'quiz' }); } catch (_) {}
      }
      return { success: true, data: { quizId: artifact?.id, metadata } };
    } catch (e) {
      console.error('[v2:quizSave]', e);
      return { success: false, error: e.message };
    }
  };
  ipcMain.handle('v2:quizSave', saveQuiz);
  ipcMain.handle('v2:quizConversation', async (event, payload = {}) => {
    try {
      const { db } = getDeps();
      const review=require('../../services/assessment-candidate.service');
      return await review.run(db,payload,async()=>{
      const notebookId = Number(payload.notebookId), lessonNumber = Number(payload.lessonNumber);
      if (!notebookId || !lessonNumber || !payload.expectedRevision) throw Error('请重新打开本节测验。');
      const items = await db.listArtifacts({ notebookId });
      const replay=review.replay('quiz',payload,items);
      if(replay)return replay;
      const quiz = matchQuiz(items, payload);
      const lecture = pickLatestLectureByLesson(items, lessonNumber);
      const ppt = findPptForLesson(items, lessonNumber);
      const instruction = String(payload.instruction || '').trim();
      if (!instruction || instruction.length > 4000) throw Error('请输入 1 至 4000 字的要求。');
      const editing = payload.mode === 'edit' && !require('../../../shared/teacher-turn-policy').discussionOnly(payload);
      if (!['edit','question'].includes(payload.mode)) throw Error('请选择讨论或改题。');
      if (editing && [lecture,ppt].some(item => !isArtifactConfirmed(item) || item.dirty)) throw Error('请先确认本节讲稿和课件，再修改测验。');
      const service = require('../../services/quiz-conversation.service');
      const questions = quiz.content.questions;
      const request = service.makeRequest({ editing, questions, lecture, ppt, instruction, history:payload.history });
      const approved=payload.candidate&&review.approve('quiz',payload,lecture,ppt);
      const ai = approved?null:await createAiClient(payload);
      const guard=require('../../../shared/teaching-preservation');
      const {reply,response,updated}=await guard.repair(async feedback=>{
        const raw = approved?{reply:'已读回修改后的草稿，待教师确认。',changes:approved}:await ai.chatJson(feedback ? {...request,systemPrompt:request.systemPrompt+feedback} : request);
        if (ai?.lastMeta?.finishReason === 'length') throw Error('助手回复超出长度，当前测验已保留。');
        const response = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const reply = String(response?.reply || '').trim();
        if (!reply) throw Error('助手没有返回有效答复，请重试。');
        if (editing) {
          if(!Array.isArray(response.changes)||!response.changes.length) guard.rejectEdit('没有提交题目修改');
          const updated = service.applyChanges(questions, response.changes);
          if(require('node:util').isDeepStrictEqual(questions,updated)) guard.rejectEdit('题目没有实际改动');
          questions.forEach((row,i)=>guard.protect(row,updated[i],instruction));
          guard.checkRequest(instruction,response.changes.map(({number})=>updated[number-1]));
          return {reply,response,updated};
        }
        return {reply,response};
      });
      if (editing) {
        const current = await db.listArtifacts({ notebookId });
        matchQuiz(current, payload);
        const latestLecture = pickLatestLectureByLesson(current, lessonNumber);
        const latestPpt = findPptForLesson(current, lessonNumber);
        if (!latestLecture || !latestPpt || artifactVersion(lecture) !== artifactVersion(latestLecture) || artifactVersion(ppt) !== artifactVersion(latestPpt)) throw Error('讲稿或课件已更新，请重新核对后再改题。');
        if(!approved)return {success:true,data:{
          candidate:review.proposal('quiz',payload,response.changes,lecture,ppt),
          reply:'请核对下方修改前后内容。尚未覆盖当前版本。'}};
        const lineage = require('../../services/product-lineage.service');
        const references = [[lecture,{kind:'quiz-lecture'}],[ppt,{kind:'quiz-context'}]].map(([artifact,part]) =>
          lineage.artifactRef(artifact, lineage.projectedInput(artifact,part),part));
        for (const {number} of response.changes) {
          const unit = updated[number-1];
          const receipt = lineage.capture({db,notebookId,lessonNumber,stage:'quiz',unit,references,origin:'teacher-conversation'});
          if (receipt) unit.generationLineage = receipt;
        }
        const expected = lineage.filterForSave({ questions:updated }, {db, notebookId, lessonNumber, stage:'quiz'});
        const assessmentReview=review.receipt('quiz',payload,expected.questions);
        const saved = await saveQuiz(event, { notebookId, quizId:quiz.id, expectedRevision:payload.expectedRevision,
          metadata:{ ...quiz.metadata, lessonNumber, assessmentReview }, content:{ ...quiz.content, questions:updated } });
        if (!saved.success) return saved;
        const persisted = await db.getArtifactById(quiz.id);
        if (!persisted || persisted.confirmed || persisted.metadata?.assessmentReview?.id!==assessmentReview.id || !require('node:util').isDeepStrictEqual(
          persisted.content?.questions, JSON.parse(JSON.stringify(expected.questions))))
          throw Error('未读回本次修改的完整草稿，请核对最新内容。');
        return { success:true, data:{ reply, artifactId:persisted.id, version:artifactVersion(persisted) } };
      }
      return { success:true, data:{readOnly:true,reply:require('../../services/discussion-safety.service').checkedDiscussion(reply,'quiz')} };
      });
    } catch (error) { return { success:false, error:error.message }; }
  });

  // ── 确认（解锁下游 video / report） ─────────────────────
  ipcMain.handle('v2:quizConfirm', async (event, payload = {}) => {
    const { db, syncWorkflowStageAvailability } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const quizId = Number(payload.quizId);
      if (!Number.isFinite(quizId) || quizId <= 0) return { success: false, error: 'quizId 无效' };
      if (payload.expectedRevision) matchQuiz(await db.listArtifacts({notebookId:Number(payload.notebookId)}), payload);
      const updated = await db.updateArtifact(quizId, {
        confirmed: true, status: 'confirmed', confirmedAt: new Date().toISOString(),
      },payload.stageUnitScope?{expectedRevision:payload.stageUnitScope.version,stageUnitScope:payload.stageUnitScope,invalidateStageUnits:true}:payload.expectedRevision ? {expectedRevision:payload.expectedRevision} : {});
      const notebookId = Number(updated?.notebookId || payload.notebookId);
      if (Number.isFinite(notebookId) && notebookId > 0) {
        // 2026-08-08 确认即归档：成品自动写进备课空间对应阶段文件夹（失败不阻断确认，
        //   老师可稍后手动导出；磁盘文件是单向副本，删了不影响系统内产物）。
        try {
          const { archiveConfirmedArtifact } = require('../../services/auto-archive.service');
          archiveConfirmedArtifact({ db, notebookId, stage: 'quiz', artifactId: quizId })
            .catch((e) => console.warn('[auto-archive] quiz 异步失败：' + e.message));
        } catch (e) { console.warn('[auto-archive] quiz 触发失败：' + e.message); }
        if (typeof syncWorkflowStageAvailability === 'function') {
          try { await syncWorkflowStageAvailability(notebookId, { preferredStage: 'quiz' }); } catch (_) {}   // 2026-08-08 单节确认只解锁不跳转
        }
        // v4.3.3 Codex #5：上游 quiz 改 → homework/video/report 标 dirty
        if (!payload.stageUnitScope && typeof db.markDownstreamDirty === 'function') {
          const lessonNumber = require('../../v2/artifact-lesson').getArtifactLessonNumber(updated);
          try { await db.markDownstreamDirty(notebookId, 'quiz', 'quiz-confirmed', lessonNumber ? [lessonNumber] : null); } catch (_) {}
        }
      }
      // 2026-09-30：确认全部落库（含脏标 / 解锁重算）后恰好发一次失效事件——别的标签页 / 会话里的「需重看」不用手动刷新（唯一入口见 v2/confirm-invalidate.js）
      require('../../v2/confirm-invalidate').emitConfirmInvalidate(getDeps(), { notebookId, stage: 'quiz', artifactId: quizId, channel: 'v2:quizConfirm' });
      return { success: true, data: { quizId, confirmed: true } };
    } catch (e) {
      console.error('[v2:quizConfirm]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 列出本笔记本所有 quiz_set ──────────────────────────
  ipcMain.handle('v2:quizList', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const id = Number(notebookId);
      if (!Number.isFinite(id) || id <= 0) return { success: false, error: 'notebookId 无效' };
      const items = await db.listArtifacts({ notebookId: id });
      const quizzes = items
        .filter((a) => a.type === 'quiz_set' && a.stage === 'quiz' && a.status !== 'deleted')
        .sort((a, b) => (Number(a.metadata?.lessonNumber) || 0) - (Number(b.metadata?.lessonNumber) || 0))
        .map((a) => ({
          id: a.id,
          type: a.type, stage: a.stage, status: a.status, dirty: a.dirty === true,
          metadata: { ...a.metadata, lessonNumber: require('../../v2/artifact-lesson').getArtifactLessonNumber(a) },
          lessonNumber: getArtifactLessonNumber(a),
          topic: a.metadata?.topic || '',
          totalQuestions: (a.content?.questions || []).length,
          confirmed: isArtifactConfirmed(a),
          createdAt: a.createdAt,
          updatedAt: a.updatedAt,
        }));
      return { success: true, data: { notebookId: id, quizzes } };
    } catch (e) {
      console.error('[v2:quizList]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 读取单个 quiz_set ──────────────────────────────────
  ipcMain.handle('v2:quizGet', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const quizId = Number(payload.quizId);
      if (!Number.isFinite(quizId) || quizId <= 0) return { success: false, error: 'quizId 无效' };
      const items = await db.listArtifacts(payload.notebookId ? {notebookId:Number(payload.notebookId)} : {});
      const target = matchQuiz(items, payload);
      if (!target) return { success: false, error: '未找到该 quiz_set' };
      return { success: true, data: { quiz: target, version:artifactVersion(target) } };
    } catch (e) {
      console.error('[v2:quizGet]', e);
      return { success: false, error: e.message };
    }
  });

  // ── 导出「课堂互动 HTML」（讲台展示 + 学生自测，单文件无依赖，便于课堂投影）──────
  ipcMain.handle('v2:quizExportClassroomHtml', async (event, payload = {}) => {
    const { db, mainWindow } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      const notebook = await db.getNotebookById(notebookId);
      if (!notebook) return { success: false, error: 'Notebook not found' };

      const items = await db.listArtifacts({ notebookId });
      // 优先用显式 quizId；否则按节次取最新 quiz_set（仅用于取元信息 + 血缘，不修改它）
      let quizArtifact = null;
      if (Number(payload.quizId) > 0) {
        quizArtifact = items.find((a) => Number(a.id) === Number(payload.quizId)) || null;
      } else if (Number(payload.lessonNumber) > 0) {
        quizArtifact = pickLatestByLesson(items, 'quiz_set', 'quiz', Number(payload.lessonNumber));
      }
      // codex 第2轮复审（2026-05-31）：优先用前端传来的"当前在编内容"导出，绝不通过 Save 改源 artifact
      //   （Save 会撤销确认）。无 content 时才回退 DB 已存内容。
      if (payload.requireConfirmed) {
        quizArtifact = matchQuiz(items, payload);
        if (!isArtifactConfirmed(quizArtifact) || quizArtifact.dirty) throw Error('请先确认当前版本的测验，再导出。');
      }
      const quizSet = (!payload.requireConfirmed && payload.content && Array.isArray(payload.content.questions))
        ? payload.content
        : (quizArtifact?.content || {});
      const questions = Array.isArray(quizSet.questions) ? quizSet.questions : [];
      if (questions.length === 0) return { success: false, error: '未找到该节测验题集或题集为空，请先生成并保存' };

      const lessonNumber = Number(quizArtifact?.metadata?.lessonNumber) || Number(quizSet.metadata?.lessonNumber) || Number(payload.lessonNumber) || '';
      const topic = quizArtifact?.metadata?.topic || quizSet.metadata?.topic || '';
      const picked = await dialog.showSaveDialog(mainWindow || null, {
        title: '导出课堂互动测验 HTML',
        defaultPath: `${notebook.name || '课程'}${lessonNumber ? '-第' + lessonNumber + '节' : ''}-课堂测验.html`,
        filters: [{ name: 'HTML', extensions: ['html'] }],
      });
      if (picked.canceled || !picked.filePath) return { cancelled: true };
      const outputPath = picked.filePath.endsWith('.html') ? picked.filePath : `${picked.filePath}.html`;

      const result = exportQuizClassroomHtml({
        quizSet,
        meta: { courseName: notebook.name || '课程', lessonNumber, topic },
        outputPath,
      });

      if (typeof db.createArtifact === 'function') {
        await db.createArtifact({
          notebookId,
          type: 'quiz_export_html',
          stage: 'quiz',
          title: `${notebook.name || '课程'}${lessonNumber ? ' 第' + lessonNumber + '节' : ''} 课堂互动测验 HTML`,
          content: { filePath: outputPath, questionCount: result.questionCount },
          format: 'html',
          status: 'exported',
          confirmed: true,
          storagePath: outputPath,
          previewText: path.basename(outputPath),
          metadata: { lessonNumber: lessonNumber || 0, topic },
          sourceArtifactIds: quizArtifact ? [quizArtifact.id] : [],
        });
      }
      return { success: true, data: { filePath: outputPath, questionCount: result.questionCount } };
    } catch (e) {
      console.error('[v2:quizExportClassroomHtml]', e);
      return { success: false, error: e.message };
    }
  });
}

// v4.3.3 Bug1：导出 pickLatestByLesson 供行为单测（验证节次匹配回退逻辑）
// v4.3.3 老师反馈（2026-05-31）：导出主题兜底匹配供行为单测
module.exports = { register, pickLatestByLesson, pickLatestPptByLesson, findPptForLesson, topicsMatch };
