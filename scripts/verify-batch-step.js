#!/usr/bin/env node
'use strict';
/**
 * verify-batch-step.js — 按节批量「一节一张单」门禁（2026-09-08 老师拍板）
 *   ① 课件：规划 → 保存待确认候选 → 质检；质检失败保留候选、noRetry；不代老师确认
 *   ② 讲稿：草稿 → 正式稿 → 保存 → 确认；断点记 savedLessonId；未经审核（REVIEW_SKIPPED）→ 留草稿、ok:false 说明
 *   ③ 测验 / 作业：生成 → 保存，metadata 带节次主题
 *   ④ 接线：四通道在 job-channels / ai-routing / preload；四处前端 generateOne 在 Web 模式投单；任务台有标签
 * 用 _invoke 注册表打桩，不调 AI、不碰库。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  console.log('\n═══ verify-batch-step · 按节批量一节一张单 ═══\n');
  const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  const calls = [];
  const stub = (ch, fn) => HANDLERS.set(ch, async (event, payload) => { calls.push({ ch, payload }); return fn(payload, event); });
  stub('v2:generatePptPlan', (p) => ({ success: true, data: { pages: [{ pageNumber: 1, title: '封面', keyContent: ['a'] }, { pageNumber: 2, title: '正文', imagePrompt: '已有' }], textbookReceipt: { matchedSegments: 0, reason: '无对口素材' } } }));
  let pptDraft = null;
  stub('v2:savePptStage', (p) => {
    pptDraft = {id:43,type:'ppt_outline',stage:'ppt',status:'draft',confirmed:false,metadata:{lessonNumber:p.lessonContext.lessonNumber},content:{pptPages:p.pptPages}};
    return {success:true};
  });
  stub('v2:confirmPptStage', () => { throw Error('批量不可代确认'); });
  let blocks = [];
  stub('v2:assessPptPagesQuality', () => ({ success: true, data: { blocks } }));
  let lectureBlock = false;
  stub('v2:lessonGenerateDraft', async (p, event) => {
    if (lectureBlock) return { success: false, noRetry: true, code: 'LECTURE_PREPARATION_BLOCKED', error: '缺讲内容素材' };
    const savedLessonId = event.__job?.checkpoint?.savedLessonId;
    if (savedLessonId) return { success: true, data: { draftScript: '草'.repeat(300), lessonId: savedLessonId, resumed: true } };
    await event.__job?.setCheckpoint({ savedLessonId: 501 });
    return { success: true, data: { draftScript: '草'.repeat(300), lessonId: 501 } };
  });
  stub('v2:lessonGenerateFormal', () => ({ success: true, data: { finalScript: '终稿', qualityMeta: { reviewSkipped: false } } }));
  stub('v2:lessonSave', (p) => ({ success: true, data: { lessonId: p.lessonId || 502 } }));
  let skipReview = false;
  stub('v2:lessonConfirm', () => (skipReview ? { success: false, code: 'REVIEW_SKIPPED', gate: { skipReason: '审稿超时' } } : { success: true }));
  stub('v2:quizGenerate', () => ({ success: true, data: { quizSet: { metadata: { chapter: '第一章' }, questions: [1, 2] } } }));
  stub('v2:quizSave', () => ({ success: true, data: { quizId: 701 } }));
  let hwMissing = false;
  stub('v2:homeworkGenerate', (p) => (hwMissing ? { success: false, code: 'HOMEWORK_COUNT_MISSING', noRetry: true, error: '第 2 节进度表缺作业次数，请补' } : { success: true, data: { homeworkSet: { metadata: { chapter: '第二章' }, tasks: [0, 0, 0] } } }));
  stub('v2:homeworkSave', () => ({ success: true, data: { homeworkId: 801 } }));

  const design = { id: 42, type: 'design_doc', stage: 'design', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 2, topic: '双时空色彩', theoryHours: 1, practiceHours: 1 } };
  const db = { getNotebookById: async () => ({ id: 9, name: '漫剧课' }), listArtifacts: async () => [design,...(pptDraft?[pptDraft]:[])] };
  const fakeIpc = { handle: (ch, fn) => HANDLERS.set(ch, fn) };
  require(path.join(ROOT, 'src/main/ipc/v2/batch-step.handlers.js')).register(fakeIpc, () => ({ db }));
  const call = (ch, payload, job = null) => HANDLERS.get(ch)({ __job: job }, payload);

  // ① 课件
  const p1 = await call('v2:pptLessonBatchStep', { notebookId: 9, lessonNumber: 2, templateKey: 'tpl', styleMode: 'gnfz', externalReferences: [{ purpose: 'style', digest: 'x' }, { purpose: 'content', digest: 'y' }] });
  const seq = calls.map((c) => c.ch);
  const plan = calls.find((c) => c.ch === 'v2:generatePptPlan').payload; const conf = calls.find((c) => c.ch === 'v2:savePptStage').payload;
  ok(p1.success && p1.data.ok === true && p1.data.awaitingConfirm===true && !pptDraft.confirmed && /未引用到备课空间教材/.test(p1.data.warn || ''), '① 课件整节：待确认草稿 + 教材零命中如实 warn');
  ok(seq.join('>') === 'v2:generatePptPlan>v2:savePptStage>v2:assessPptPagesQuality', `① 顺序：规划 → 保存候选 → 质检（${seq.join(' > ')}）`);
  ok(plan.designId === 42 && plan.externalReferences.length === 2 && plan.templateKey === 'tpl' && !/payload\.styleMode === 'reference' \? 'reference' : 'gnfz'/.test(read('src/main/ipc/v2/batch-step.handlers.js')),
    '① 规划用已确认设计；版式模式 / 参考不在整节单里判定（2026-09-29 改口：页面传的参考原样转给 v2:generatePptPlan 作兼容，模式与注入由它按库判定，见 verify-ppt-reference-gate）');
  calls.length = 0; pptDraft=null;
  HANDLERS.set('v2:generatePptPlan', async () => ({ success: false, code: 'PPT_REFS_MISSING', noRetry: true, error: '「其他学校参考」模式需先确认：风格参考、内容素材、配图风格（缺 配图风格）。' }));
  const pg = await call('v2:pptLessonBatchStep', { notebookId: 9, lessonNumber: 2 });
  ok(pg.success && pg.data.ok === false && pg.data.noRetry === true && pg.data.code === 'PPT_REFS_MISSING' && /缺 配图风格/.test(pg.data.error) && !calls.some((c) => c.ch === 'v2:confirmPptStage'),
    '① 参考闸门拦截 → ok:false + noRetry（批量不退避重试），原话带缺项，不落库');
  stub('v2:generatePptPlan', (p) => ({ success: true, data: { pages: [{ pageNumber: 1, title: '封面', keyContent: ['a'] }, { pageNumber: 2, title: '正文', imagePrompt: '已有' }], textbookReceipt: { matchedSegments: 0, reason: '无对口素材' } } }));
  ok(conf.lessonContext.lessonNumber === 2 && conf.lessonContext.topic === '双时空色彩' && conf.lessonContext.designId===42 && conf.lessonContext.totalHours === 2 && conf.pptPages.every((p) => p._lessonNumber === 2 && p.imagePrompt), '① 保存带准确课次/设计身份，缺 imagePrompt 的页已补');
  calls.length = 0; blocks = ['P3 占位'];
  const p2 = await call('v2:pptLessonBatchStep', { notebookId: 9, lessonNumber: 2 });
  ok(p2.success && p2.data.ok === false && p2.data.noRetry===true && p2.data.awaitingConfirm===true && /质检发现/.test(p2.data.error) && !pptDraft.confirmed, '① 质检有 block → 保留未确认候选且不重试');
  blocks = [];
  const p3 = await call('v2:pptLessonBatchStep', { notebookId: 9, lessonNumber: 5 });
  ok(p3.success && p3.data.ok === false && p3.data.noRetry === true && /最新教学设计尚未确认/.test(p3.data.error), '① 无已确认设计 → ok:false + noRetry（面板不重试）');

  // ② 讲稿
  calls.length = 0; const cps = []; const job = { checkpoint: {}, setCheckpoint: async (c) => { cps.push(c); }, setProgress: async () => {} };
  const l1 = await call('v2:lectureLessonBatchStep', { notebookId: 9, lessonMeta: { lessonNumber: 2, topic: 't' } }, job);
  // 2026-10-04 讲稿专题讲义（逐页链路已删）：整节单只调一次生成（生成端已落库 + 体检），停在待确认——不再走正式稿 / 保存 / 代确认
  ok(l1.success && l1.data.ok === true && l1.data.lessonId === 501 && l1.data.awaitingConfirm === true && calls.map((c) => c.ch).join('>') === 'v2:lessonGenerateDraft', '② 讲稿整节：一次生成 → 待老师确认（不代确认）');
  ok(cps.length === 1 && cps[0].savedLessonId === 501 && !calls.some((c) => /lessonGenerateFormal|lessonSave|lessonConfirm/.test(c.ch)), '② 生成落库即记断点 savedLessonId；不再另存、不代确认');
  calls.length = 0;
  const l3 = await call('v2:lectureLessonBatchStep', { notebookId: 9, lessonMeta: { lessonNumber: 2 } }, { checkpoint: { savedLessonId: 777 }, setCheckpoint: async () => {}, setProgress: async () => {} });
  ok(l3.data.lessonId === 777 && calls.find((c) => c.ch === 'v2:lessonGenerateDraft' && !c.payload.lessonId), '② 上一任 Worker 已落库 → 传递任务断点，生成入口直接回读');
  lectureBlock = true;
  const l4 = await call('v2:lectureLessonBatchStep', { notebookId: 9, lessonMeta: { lessonNumber: 2 } });
  ok(l4.data.noRetry && l4.data.code === 'LECTURE_PREPARATION_BLOCKED' && l4.data.error === '缺讲内容素材', '② 预审缺项传回明确的不可重试状态');
  lectureBlock = false;

  // ③ 测验 / 作业
  calls.length = 0;
  const q = await call('v2:quizLessonBatchStep', { notebookId: 9, lessonNumber: 2, topic: '色彩' });
  const qs = calls.find((c) => c.ch === 'v2:quizSave').payload;
  ok(q.success && q.data.ok === true && q.data.id === 701 && qs.metadata.lessonNumber === 2 && qs.metadata.topic === '色彩' && qs.metadata.chapter === '第一章', '③ 测验整节：生成 → 保存，metadata 带节次 / 主题 / 章');
  const h = await call('v2:homeworkLessonBatchStep', { notebookId: 9, lessonNumber: 2, topic: '色彩' });
  const hg = calls.find((c) => c.ch === 'v2:homeworkGenerate').payload;
  ok(h.success && h.data.ok === true && h.data.id === 801 && hg.options.taskCount === undefined, '③ 作业整节：生成（2026-09-29 拍板⑦：不再写死 taskCount 4，题数由 v2:homeworkGenerate 从进度表读）→ 保存');
  hwMissing = true;
  const h2 = await call('v2:homeworkLessonBatchStep', { notebookId: 9, lessonNumber: 2, topic: '色彩' });
  hwMissing = false;
  ok(h2.success && h2.data.ok === false && h2.data.noRetry === true && h2.data.error === '第 2 节进度表缺作业次数，请补', '③ ⑦ 进度表缺作业次数 → 该节作业显式失败、noRetry（批量不退避重试）');

  // ④ 接线
  const four = ['v2:pptLessonBatchStep', 'v2:lectureLessonBatchStep', 'v2:quizLessonBatchStep', 'v2:homeworkLessonBatchStep'];
  const jc = require(path.join(ROOT, 'src/main/jobs/job-channels.json')).channels;
  const routing = require(path.join(ROOT, 'src/main/api/ai-routing.json')).channels;
  const pre = read('src/preload/index.js');
  ok(four.every((c) => jc.includes(c)) && four.every((c) => routing[c] === 'create') && four.every((c) => pre.includes(`'${c}'`)), '④ 四通道在 job-channels（Worker 单）/ ai-routing（create）/ preload');
  ok(/pptBatchStepWeb\(api, \{/.test(read('src/renderer/src/v2/V2App.jsx')) && /api\.pptLessonBatchStepV2\((\{|pptBatchStepPayload\()/.test(read('src/renderer/src/v2/workbench/batch-step.js')) && /api\.lectureLessonBatchStepV2\(\{/.test(read('src/renderer/src/v2/LectureStage.jsx')) && /api\.quizLessonBatchStepV2\(\{/.test(read('src/renderer/src/v2/QuizStage.jsx')) && /api\.homeworkLessonBatchStepV2\(\{/.test(read('src/renderer/src/v2/HomeworkStage.jsx')), '④ 四处前端 generateOne 在 Web 模式投单（桌面仍走老路）');
  const lm = read('src/renderer/src/v2/workbench/lesson-matrix.js');
  ok(four.every((c) => lm.includes(`'${c}': `)) && /课件（批量·整节）/.test(lm), '④ 任务台：四通道有产物归属与中文标签');
  ok(/v2BatchStepHandlers\.register\(ipcMain, getDeps\)/.test(read('src/main/ipc/_registry.js')), '④ 注册表已挂');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
