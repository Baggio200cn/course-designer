/**
 * batch-step.handlers.js — 按节批量的「一节一张单」（2026-09-08 老师拍板）
 *
 * 老师问「批量课件还在生成中，刷新会受影响吗」——会：此前每一节分两步，"生成"是账本里的单（Worker 跑），
 * "确认落库"是浏览器收到结果后再发的一次调用。刷新 → 在跑的节后台跑完但没人认领，白烧；没开始的不启动。
 * 现在每一节 = 一张单，生成 + 落库 + 确认（+ 质检）全在服务器端完成，浏览器只投单：刷新 / 关页 / 断网都不丢，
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
  // ── 课件：规划 → 补图提示 → 确认 → 质检（与 V2App.handleBatchGeneratePptLesson 同序）──
  ipcMain.handle('v2:pptLessonBatchStep', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebookId = Number(payload.notebookId); const ln = Number(payload.lessonNumber);
      if (!Number.isFinite(notebookId) || notebookId <= 0 || !(ln > 0)) return { success: false, error: 'notebookId / lessonNumber 无效' };
      const nb = await db.getNotebookById(notebookId);
      if (!nb) return { success: false, error: 'Notebook not found' };
      const courseName = String(payload.courseName || nb.name || '课程');
      const existing = await require('../../services/ppt-page-writeback.service').outlineFor(db,notebookId,ln);
      const explicitlyReworkingThisLesson = payload.reworkLessonNumber === ln;
      if (!explicitlyReworkingThisLesson && existing && (existing.confirmed || (existing.content?.pptPages || existing.content?.pages || []).some(p=>p.imagePath || p.imageUrl))) {
        if (existing.dirty) return {success:true,data:{ok:false,noRetry:true,kept:true,error:'本节已有成品但上游已变化，请先复核；批量保留原课件'}};
        return good({kept:true, artifactId:existing.id, warn:'本节已有确认课件或配图，批量保留'});
      }
      const design = await confirmedDesignFor(db, notebookId, ln);
      if (!design) return { success: true, data: { ok: false, noRetry: true, error: `第${ln}节无已确认教学设计` } };
      const lm = lessonMetaFromDesign(design);
      // 2026-09-29：版式模式与参考不在这里判定——v2:generatePptPlan 按库里的模式 / 已确认参考过单一闸门并决定注入哪些；
      //   页面传来的参考只作兼容（库里从未存过参考清单时才用）。
      const refs = Array.isArray(payload.externalReferences) ? payload.externalReferences : [];
      const say = async (text) => { const jb = event && event.__job; if (jb && typeof jb.setProgress === 'function') { try { await jb.setProgress({ step: 1, total: 3, text }); } catch (_) { /* ignore */ } } };
      await say(`第 ${ln} 节：规划页面…`);
      const plan = await invokeHandlerWithEvent('v2:generatePptPlan', event, {   // 2026-09-08 真进度条：规划的逐页进度写进这张单
        notebookId, designId: design.id, courseName, prevPages: [], imageAspect: '16:9',
        imageQuality: payload.imageQuality || 'medium', templateKey: payload.templateKey || 'reference',
        mainAccentColor: payload.mainAccentColor || '', imageStylePreset: payload.imageStylePreset || 'flat', externalReferences: refs,
      });
      // 参考闸门拦截是确定性失败：noRetry（批量不退避重试 3 次），原话给老师
      if (plan && plan.success === false && (plan.code === GATE_CODE || plan.noRetry)) return { success: true, data: { ok: false, noRetry: true, code: plan.code, error: `第${ln}节未开工：${plan.error}` } };
      if (!plan || !plan.success) return bad((plan && plan.error) || '大纲生成失败');
      const tkr = (plan.data && plan.data.textbookReceipt) || null;
      const warnParts = [];
      if (tkr && !(tkr.matchedSegments > 0)) warnParts.push(`第${ln}节课件未引用到备课空间教材（${tkr.reason || '无对口素材'}），按教学设计生成`);
      const raw = plan.data && (Array.isArray(plan.data.pages) && plan.data.pages.length ? plan.data.pages : plan.data.pptPages);
      const pages = ensurePagePrompts(raw, courseName).map((p) => ({ ...p, _lessonNumber: ln }));
      await say(`第 ${ln} 节：确认落库…`);
      const c = await invokeHandler('v2:confirmPptStage', {
        notebookId, pptPages: pages, templateKey: payload.templateKey || 'reference',
        lessonContext: { lessonNumber: ln, topic: lm.topic, totalHours: (lm.theoryHours + lm.practiceHours) || undefined },
      });
      if (!c || !c.success) return bad((c && c.error) || '确认失败');
      // 按节质量隔离（簇P0-3）：占位 / 泛化 / 无锚点的节判"需重试"，不算成功
      try {
        const qa = await invokeHandler('v2:assessPptPagesQuality', { pages, lessonNumber: ln });
        const blocks = (qa && qa.data && qa.data.blocks) || [];
        if (qa && qa.success && blocks.length) return {success:true,data:{ok:false,noRetry:true,error:`质检未过需重试：${blocks.slice(0, 2).join('；')}${blocks.length > 2 ? ` 等${blocks.length}项` : ''}；请先在本节审阅，批量不会重做已保存课件。`}};
      } catch (_) { /* 质检异常不阻断 */ }
      return good({ warn: warnParts.join('；') || undefined, pages: pages.length });
    } catch (e) { return { success: false, error: e.message }; }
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
      // 断点：上一任已把草稿落库 → 只更新那份（lessonGenerateDraft 自己也认 checkpoint.savedLessonId）
      let lessonId = Number(payload.lessonId) || (jb && jb.checkpoint && Number(jb.checkpoint.savedLessonId)) || 0;
      await say(1, `第 ${ln} 节：生成讲稿…`);
      const dr = await invokeHandler('v2:lessonGenerateDraft', { notebookId, lessonMeta, referenceMaterials: [], ...(lessonId ? { lessonId } : {}) });
      if (!dr || !dr.success) return bad((dr && dr.error) || '草稿生成失败');
      // 先记断点再查长度：生成端已落库，失败重试要沿用同一份（否则每次重试多建一份讲稿）
      lessonId = Number(dr.data && dr.data.lessonId) || lessonId;
      if (lessonId && jb && typeof jb.setCheckpoint === 'function') { try { await jb.setCheckpoint({ savedLessonId: lessonId }); } catch (_) { /* ignore */ } }
      const draftScript = String(dr.data && dr.data.draftScript || '');
      if (draftScript.length < 200) return bad('讲稿过短');
      const summary = (dr.data && dr.data.sourceReceipt && dr.data.sourceReceipt.summary) || '';
      if (payload.autoConfirm !== true) {
        await say(2, `第 ${ln} 节：已生成，待老师确认`);
        return good({ lessonId, awaitingConfirm: true, summary });
      }
      // 课程会话托管（老师开启的全自动）：沿用整节单确认——体检有问题 v2:lessonConfirm 判 REVIEW_SKIPPED，留草稿给老师，不重试
      await say(2, `第 ${ln} 节：确认…`);
      const cf = await invokeHandler('v2:lessonConfirm', { notebookId, lessonId });
      if (!cf || !cf.success) {
        if (cf && cf.code === 'REVIEW_SKIPPED') return { success: true, data: { ok: false, noRetry: true, code: 'REVIEW_SKIPPED', lessonId, error: `已保存为草稿但未确认：自动核查未通过（${(cf.gate && cf.gate.skipReason) || ''}），请到单节页看一遍后再确认` } };
        return bad((cf && cf.error) || '确认失败');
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
