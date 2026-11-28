/**
 * batch-step.handlers.js — 按节批量的「一节一张单」（2026-09-08 老师拍板）
 *
 * 老师问「批量课件还在生成中，刷新会受影响吗」——会：此前每一节分两步，"生成"是账本里的单（Worker 跑），
 * "确认落库"是浏览器收到结果后再发的一次调用。刷新 → 在跑的节后台跑完但没人认领，白烧；没开始的不启动。
 * 现在每一节 = 一张单，生成与落库在服务器端完成，浏览器只投单：刷新 / 关页 / 断网都不丢，
 * 课件、讲稿保存待确认候选，质检通过也不代替教师确认。
 * 任务台一节一行。四个环节各一张：课件 / 讲稿 / 测验 / 作业。
 *
 * 纪律：只用 invokeHandler 调**同一批** handler（不复制生成逻辑），与目标直达同一条路；结果形状对齐前端
 * generateOne 的 { ok, error, warn }，前端零判断。不替老师知情：讲稿未经审核 → 留草稿、ok:false 说明。
 */
const { invokeHandler, invokeHandlerWithEvent } = require('../_invoke');
const { STAGE_PRIMARY_TYPE } = require('../../v2/contracts');
const { GATE_CODE } = require('../../services/ppt-reference-gate.service');   // 2026-09-29 课件参考闸门

function isLive(a) { return a && a.status !== 'deleted'; }
function isConfirmed(a) { return isLive(a) && a.confirmed === true && ['confirmed', 'exported', 'review_needed'].includes(String(a.status || '')); }
function lessonNumberOf(a) {
  const m = a.metadata || {};
  return Number(m.lessonNumber) || Number(m.lessonContext && m.lessonContext.lessonNumber) || Number(a.content && a.content.lessonMeta && a.content.lessonMeta.lessonNumber) || 0;
}
async function confirmedDesignFor(db, notebookId, lessonNumber) {
  const type = STAGE_PRIMARY_TYPE.design;
  return (await db.listArtifacts({ notebookId })).filter((a) => a.type === type && a.stage === 'design' && isConfirmed(a) && lessonNumberOf(a) === Number(lessonNumber))
    .sort((a, b) => (require('./autopath.handlers').newerArtifact(a, b) ? -1 : 1))[0] || null;   // 2026-09-29：按创建时间取最新（id 带随机抖动）
}
function lessonMetaFromDesign(a) {
  const m = a.metadata || {}; const lm = (a.content && a.content.lessonMeta) || {};
  return {
    lessonNumber: lessonNumberOf(a), topic: String(m.topic || lm.topic || '').trim(), chapter: String(m.chapter || lm.chapter || ''),
    theoryHours: Number(m.theoryHours || lm.theoryHours) || 0, practiceHours: Number(m.practiceHours || lm.practiceHours) || 0, weekRange: String(m.weekRange || lm.weekRange || ''),
  };
}
// 与前端 normalizePptPagesWithPrompts 的服务端最小等价（autopath 同款）：缺 imagePrompt 的页给一句确定性描述
function ensurePagePrompts(pages, courseName) {
  return (Array.isArray(pages) ? pages : []).map((p, i) => {
    if (p && (p.visualReview || require('../../../shared/ppt-visual-review').routePage(p)==='diagram')) return require('../../../shared/ppt-visual-review').clearNonAiPrompt(p);
    if (p && String(p.imagePrompt || '').trim()) return p;
    const key = Array.isArray(p && p.keyContent) ? p.keyContent.join('；') : String((p && p.keyContent) || '');
    return { ...p, imagePrompt: `${courseName || '课程'}·${(p && p.title) || '第 ' + (i + 1) + ' 页'}：${key.slice(0, 80)}。扁平插画，无文字。` };
  });
}
const bad = (error) => ({ success: true, data: { ok: false, error: String(error || '未知') } });
const good = (extra = {}) => ({ success: true, data: { ok: true, ...extra } });

function register(ipcMain, getDeps) {
  // ── 课件：规划 → 保存未确认候选 → 质检；确认仍由教师完成 ──
  ipcMain.handle('v2:pptLessonBatchStep', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId); const ln = Number(payload.lessonNumber);
      if (!Number.isFinite(notebookId) || notebookId <= 0 || !(ln > 0)) return { success: false, error: 'notebookId / lessonNumber 无效' };
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const courseName = String(payload.courseName || nb.name || '课程');
      const wb = require('../../services/ppt-page-writeback.service');
      const { version } = require('../../services/artifact-revision.service');
      const existing = await wb.outlineFor(db,notebookId,ln);
      const explicitlyReworkingThisLesson = payload.reworkLessonNumber === ln;
      if (!explicitlyReworkingThisLesson && existing && (existing.confirmed || (existing.content?.pptPages || existing.content?.pages || []).length)) {
        if (existing.dirty) return {success:true,data:{ok:false,noRetry:true,kept:true,error:'本节已有成品但上游已变化，请先复核；批量保留原课件'}};
        if (!isConfirmed(existing)) {
          // A saved candidate can still have unresolved quality findings. A resumed
          // batch must recheck it without silently turning yesterday's failure green.
          const receipt={kept:true,artifactId:existing.id,awaitingConfirm:true};
          try {
            const qa=await invokeHandler('v2:assessPptPagesQuality',{pages:existing.content?.pptPages || existing.content?.pages || [],lessonNumber:ln});
            if (!qa?.success || !Array.isArray(qa.data?.blocks)) throw Error(qa?.error || '质检未返回完整结果');
            if (qa.data.blocks.length) return {success:true,data:{ok:false,noRetry:true,...receipt,error:`本节候选已保留，仍需修改：${qa.data.blocks.slice(0,2).join('；')}；未重新生成。`}};
          } catch(e) {return {success:true,data:{ok:false,noRetry:true,...receipt,error:`本节候选已保留，质检未完成：${e.message}；未重新生成。`}};}
        }
        return good({kept:true, artifactId:existing.id, awaitingConfirm:!isConfirmed(existing), warn:isConfirmed(existing)?'本节已有确认课件，批量保留':'本节候选已保存，待老师审阅确认；批量不重复生成'});
      }
      // Select the latest version before checking confirmation; never use an older
      // confirmed design while its replacement is still awaiting teacher review.
      const latestDesign = async () => (await db.listArtifacts({notebookId}))
        .filter(a=>isLive(a) && a.type==='design_doc' && a.stage==='design' && lessonNumberOf(a)===ln)
        .sort((a,b)=>require('./autopath.handlers').newerArtifact(a,b)?-1:1)[0] || null;
      const design = await latestDesign();
      if (!isConfirmed(design) || design.dirty) return { success: true, data: { ok: false, noRetry: true, error: `第${ln}节最新教学设计尚未确认或需要复核` } };
      const designVersion = version(design), targetVersion = existing ? version(existing) : null;
      const pin = event?.__internal === true ? event.cwcDesignPin : null;
      if (pin && (Number(design.id) !== pin.id || designVersion !== pin.revision)) {
        return { success: true, data: { ok: false, noRetry: true, error: '已审阅教学设计刚刚发生变化，尚未生成课件。' } };
      }
      const lm = lessonMetaFromDesign(design);
      // 2026-09-29：版式模式与参考不在这里判定——v2:generatePptPlan 按库里的模式 / 已确认参考过单一闸门并决定注入哪些；
      //   页面传来的参考只作兼容（库里从未存过参考清单时才用）。
      const refs = Array.isArray(payload.externalReferences) ? payload.externalReferences : [];
      const say = async (text) => { const jb = event && event.__job; if (jb && typeof jb.setProgress === 'function') { try { await jb.setProgress({ step: 1, total: 3, text }); } catch (_) { /* ignore */ } } };
      const jb = event && event.__job;
      const recovered = jb?.checkpoint?.pptBatchCandidate;
      const candidate = recovered?.notebookId===notebookId && recovered?.lessonNumber===ln ? recovered : null;
      if (!candidate && jb?.checkpoint?.pptBatchRequest?.lessonNumber===ln) return {success:true,data:{ok:false,noRetry:true,error:'上次课件生成在回执保存前中断，受理结果未确定；已停止自动重发，请先核查任务记录。'}};
      if (candidate && (candidate.designVersion!==designVersion || candidate.targetVersion!==targetVersion)) return {success:true,data:{ok:false,noRetry:true,error:'已生成候选的教学设计或本节课件已变化，请先审阅，未重新调用模型。'}};
      if (!candidate && typeof jb?.setCheckpoint==='function') await jb.setCheckpoint({pptBatchRequest:{notebookId,lessonNumber:ln}});
      await say(`第 ${ln} 节：${candidate?'恢复已生成候选':'规划页面'}…`);
      const plan = candidate ? {success:true,data:{pages:candidate.pages,textbookReceipt:candidate.textbookReceipt}} : await invokeHandlerWithEvent('v2:generatePptPlan', event, {   // 2026-09-08 真进度条：规划的逐页进度写进这张单
        notebookId, designId: design.id, courseName, textDraftOnly: payload.textDraftOnly === true, prevPages: [], imageAspect: '16:9',
        imageQuality: payload.imageQuality || 'medium', templateKey: payload.templateKey || 'reference',
        mainAccentColor: payload.mainAccentColor || '', imageStylePreset: payload.imageStylePreset || 'flat', externalReferences: refs,
      });
      // 参考闸门拦截是确定性失败：noRetry（批量不退避重试 3 次），原话给老师
      if (plan && plan.success === false && (plan.code === GATE_CODE || plan.noRetry)) return { success: true, data: { ok: false, noRetry: true, code: plan.code, error: `第${ln}节未开工：${plan.error}` } };
      if (!plan || !plan.success) return {success:true,data:{ok:false,noRetry:true,error:(plan && plan.error) || '大纲生成失败，请核查任务后再决定是否重做'}};
      const tkr = (plan.data && plan.data.textbookReceipt) || null;
      const warnParts = [];
      if (tkr && !(tkr.matchedSegments > 0)) warnParts.push(`第${ln}节课件未引用到备课空间教材（${tkr.reason || '无对口素材'}），按教学设计生成`);
      const raw = plan.data && (Array.isArray(plan.data.pages) && plan.data.pages.length ? plan.data.pages : plan.data.pptPages);
      const pages = ensurePagePrompts(raw, courseName).map((p) => ({ ...p, _lessonNumber: ln }));
      if (!pages.length) return {success:true,data:{ok:false,noRetry:true,error:'模型没有返回可保存的课件页，未修改原课件'}};
      if (!candidate && typeof jb?.setCheckpoint==='function') await jb.setCheckpoint({pptBatchCandidate:{notebookId,lessonNumber:ln,designVersion,targetVersion,pages,textbookReceipt:tkr}});
      const currentDesign = await latestDesign();
      const currentTarget = await wb.outlineFor(db,notebookId,ln);
      if (!currentDesign || version(currentDesign)!==designVersion || (currentTarget?version(currentTarget):null)!==targetVersion)
        return {success:true,data:{ok:false,noRetry:true,error:'生成期间教学设计或本节课件已变化，已保留运行单候选，未覆盖老师的稿件。'}};
      await say(`第 ${ln} 节：保存候选（未确认）…`);
      const c = await invokeHandler('v2:savePptStage', {
        notebookId, pptPages: pages, templateKey: payload.templateKey || 'reference',
        pptBatchScope:{notebookId,lessonNumber:ln,designId:Number(design.id),designVersion,artifactId:existing?Number(existing.id):null,targetVersion},
        lessonContext: { ...lm, designId:design.id, totalHours: (lm.theoryHours + lm.practiceHours) || undefined },
      });
      if (!c || !c.success) return {success:true,data:{ok:false,noRetry:true,error:`课件已生成但候选保存失败：${c?.error || '保存未完成'}；请恢复本任务，勿重复生成。`}};
      const saved = await wb.outlineFor(db,notebookId,ln);
      if (!saved || !(saved.content?.pptPages || saved.content?.pages || []).length) return {success:true,data:{ok:false,noRetry:true,error:'候选保存回执无法读回，请核查本节任务记录；未自动重发。'}};
      const receipt = {awaitingConfirm:!isConfirmed(saved),artifactId:saved?.id,pages:pages.length,
        ...(c.historySnapshot?{historySnapshot:c.historySnapshot}:{})};
      await say(`第 ${ln} 节：候选质检…`);
      // 按节质量隔离（簇P0-3）：占位 / 泛化 / 无锚点的节判"需重试"，不算成功
      try {
        const qa = await invokeHandler('v2:assessPptPagesQuality', { pages:saved.content.pptPages || saved.content.pages, lessonNumber: ln });
        const blocks = (qa && qa.data && qa.data.blocks) || [];
        if (!qa?.success || !Array.isArray(qa.data?.blocks)) throw Error(qa?.error || '质检未返回完整结果');
        if (blocks.length) return {success:true,data:{ok:false,noRetry:true,...receipt,error:`候选已保存，质检发现：${blocks.slice(0, 2).join('；')}${blocks.length > 2 ? ` 等${blocks.length}项` : ''}；请在本节审阅修改，不会自动重做。`}};
      } catch (e) { return {success:true,data:{ok:false,noRetry:true,...receipt,error:`候选已保存，质检未完成：${e.message}；请重新审阅，不会自动确认或重做。`}}; }
      return good({ ...receipt, warn:[...warnParts,receipt.awaitingConfirm?'候选已保存，待老师审阅确认':'页面未改变，保留原确认状态'].join('；') });
    } catch (e) { return { success: false, noRetry:true, error: e.message }; }
  });

  // ── 讲稿（2026-10-04 专题讲义）：一次出稿（生成端已落库 + 体检）→ 页面手动批量停在待确认（老师在批量复核「全部确认」）；
  //    课程会话托管带 autoConfirm 才确认（体检未过留草稿，不代老师放行）──
  ipcMain.handle('v2:lectureLessonBatchStep', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId);
      const lessonMeta = payload.lessonMeta || {};
      const ln = Number(lessonMeta.lessonNumber);
      if (!Number.isFinite(notebookId) || notebookId <= 0 || !(ln > 0)) return { success: false, error: 'notebookId / lessonMeta.lessonNumber 无效' };
      const jb = event && event.__job;
      const say = async (step, text) => { if (jb && typeof jb.setProgress === 'function') { try { await jb.setProgress({ step, total: 2, text }); } catch (_) { /* ignore */ } } };
      await say(1, `第 ${ln} 节：生成讲稿…`);
      // 由生成 handler 记录实际落库断点，恢复时按同一任务回读既有产物。
      const dr = await invokeHandlerWithEvent('v2:lessonGenerateDraft', event, {
        notebookId, lessonMeta, lessonId: payload.lessonId, preserveExisting: true,
        preparationFingerprint: payload.preparationFingerprint, speechOptions: payload.speechOptions, frameworkNotes: payload.frameworkNotes,
      });
      if (!dr?.success) {
        const recovery = dr?.data?.recoveryCandidateId ? {
          recoveryCandidateId:dr.data.recoveryCandidateId, changedSources:dr.data.changedSources,
        } : {};
        return { success:true, data:{ ok:false, noRetry:Boolean(dr?.noRetry), code:dr?.code, error:dr?.error || '草稿生成失败', ...recovery } };
      }
      const lessonId = Number(dr.data?.lessonId) || 0;
      const draftScript = String(dr.data && dr.data.draftScript || '');
      if (!lessonId || draftScript.length < 200) {
        return { success: true, data: { ok: false, noRetry: true, error: !lessonId ? '找不到已保存的讲稿版本' : '讲稿过短，已保留原稿，请在本节核对' } };
      }
      const summary = (dr.data && dr.data.sourceReceipt && dr.data.sourceReceipt.summary) || '';
      if (payload.autoConfirm !== true) {
        await say(2, `第 ${ln} 节：已生成，待老师确认`);
        return good({ lessonId, awaitingConfirm: true, ...(dr.data?.resumed ? { kept: true } : {}), summary });
      }
      // 课程会话托管（老师开启的全自动）：沿用整节单确认——体检有问题 v2:lessonConfirm 判 REVIEW_SKIPPED，留草稿给老师，不重试
      await say(2, `第 ${ln} 节：确认…`);
      const cf = await invokeHandler('v2:lessonConfirm', { notebookId, lessonId });
      if (!cf || !cf.success) {
        if (cf && cf.code === 'REVIEW_SKIPPED') return { success: true, data: { ok: false, noRetry: true, code: 'REVIEW_SKIPPED', lessonId, error: `已保存为草稿但未确认：自动核查未通过（${(cf.gate && cf.gate.skipReason) || ''}），请到单节页看一遍后再确认` } };
        return { success: true, data: { ok: false, noRetry: true, code: cf?.code, lessonId, error: `讲稿已保存，确认未完成：${cf?.error || '请在本节核对'}` } };
      }
      return good({ lessonId, summary });
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 测验 / 作业：生成 → 保存（与 QuizStage.generateOneQuiz / HomeworkStage.generateOneHomework 同序）──
  // 通道名必须是字面量写在 ipcMain.handle(...) 里：gen-job-channels 靠正则扫，变量名扫不到就进不了 Worker 单
  const setStepImpl = ({ genChannel, saveChannel, setKey, label, options }) => {
    return async (event, payload = {}) => {
      const { db } = getDeps();
      try {
        if (!db) throw new Error('Database not initialized');
        const notebookId = Number(payload.notebookId); const ln = Number(payload.lessonNumber);
        if (!Number.isFinite(notebookId) || notebookId <= 0 || !(ln > 0)) return { success: false, error: 'notebookId / lessonNumber 无效' };
        const g = await invokeHandler(genChannel, { notebookId, lessonNumber: ln, options: { ...(options || {}), ...((payload.options && typeof payload.options === 'object') ? payload.options : {}) } });
        // 确定性失败（如 ⑦ 进度表缺作业次数）：noRetry，批量不退避重试 3 次，原话给老师
        if (g && g.success === false && g.noRetry) return { success: true, data: { ok: false, noRetry: true, code: g.code, error: String(g.error || `${label}生成失败`) } };
        if (!g || !g.success) return bad((g && g.error) || `${label}生成失败`);
        const set = g.data && g.data[setKey];
        if (!set) return bad(`无${label}`);
        const sv = await invokeHandler(saveChannel, {
          notebookId, metadata: { lessonNumber: ln, topic: String(payload.topic || ''), chapter: (set.metadata && set.metadata.chapter) || '' }, content: set,
        });
        if (!sv || !sv.success) return bad((sv && sv.error) || '保存失败');
        return good({ id: sv.data && (sv.data.quizId || sv.data.homeworkId || sv.data.id) });
      } catch (e) { return { success: false, error: e.message }; }
    };
  };
  ipcMain.handle('v2:quizLessonBatchStep', setStepImpl({ genChannel: 'v2:quizGenerate', saveChannel: 'v2:quizSave', setKey: 'quizSet', label: '题集', options: {} }));
  ipcMain.handle('v2:homeworkLessonBatchStep', setStepImpl({ genChannel: 'v2:homeworkGenerate', saveChannel: 'v2:homeworkSave', setKey: 'homeworkSet', label: '作业集', options: {} }));   // ⑦ 题数不写死：v2:homeworkGenerate 从进度表该节「作业次数」读，缺则显式失败
}

module.exports = { register, confirmedDesignFor, lessonMetaFromDesign, ensurePagePrompts };
