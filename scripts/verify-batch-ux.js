#!/usr/bin/env node
'use strict';
/**
 * verify-batch-ux.js — 批量体验四小件 + 三档设置 + 形式源剥离 门禁（2026-09-08 老师「现在就全部开工」）
 *   ① 闸门可配置：request-utils 读 YUKE_AI_MAX_INFLIGHT；Worker 单元放 8
 *   ② 真进度条：课件管线事件 → { step, total, text }（步数 = 页数 + 2，单调递增，末步 = 总步）；
 *      v2:generatePptPlan 把它写进 event.__job；整节单经 invokeHandlerWithEvent 把 __job 传给子步骤
 *   ③ 预计剩余 / 跑完通知 / 课件批量并发 2（BatchLessonPanel / PptStage 接线）
 *   ④ 三档在课程设置：v2:setSourceMode 写 workflowState.sourceMode，非法档位拒绝；抽屉选择器三档；preload 暴露
 *   ⑤ 形式源剥离：风格 / 配图风格参考未解读时绝不回退原文
 * 用 _invoke 注册表打桩，不调 AI、不碰库。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  console.log('\n═══ verify-batch-ux · 批量体验四小件 / 三档设置 / 形式源剥离 ═══\n');

  // ① 闸门
  const ru = read('src/main/api/request-utils.js');
  ok(/const MAX_INFLIGHT = Math\.max\(1, Number\(process\.env\.YUKE_AI_MAX_INFLIGHT\) \|\| 4\);/.test(ru), '① 全局闸门读 YUKE_AI_MAX_INFLIGHT（默认 4）');
  ok(/Environment=YUKE_AI_MAX_INFLIGHT=8/.test(read('scripts/deploy/setup-worker-service.sh')), '① Worker 单元闸门 8');

  // ② 真进度条
  const { createPptProgressMapper } = require(path.join(ROOT, 'src/main/services/ppt-progress.service.js'));
  const map = createPptProgressMapper();
  const seq = [{ phase: 'outline-start' }, { phase: 'outline-done', totalPages: 5 }, { phase: 'detail-start', totalPages: 5, concurrency: 4 }, { phase: 'detail-page-done', current: 1, total: 5, pageTitle: '封面' }, { phase: 'detail-page-done', current: 3, total: 5, pageTitle: '正文很长很长很长很长很长很长很长很长很长很长很长很长很长' }, { phase: 'detail-page-done', current: 5, total: 5, pageTitle: 'x' }, { phase: 'detail-all-done' }, { phase: 'exercise-start' }, { phase: 'all-done', totalPages: 6 }];
  const out = seq.map(map);
  const steps = out.filter(Boolean).map((p) => p.step);
  ok(out[0].step === 0 && out[1].total === 7 && out[3].step === 2 && out[4].step === 4 && out[4].text.length < 40 && out[6].step === 6 && out[7] === null && out[8].step === 7 && out[8].total === 7, '② 管线事件 → 进度：总步 = 页数 + 2，未知阶段不写，末步 = 总步');
  ok(steps.every((s, i) => i === 0 || s >= steps[i - 1]), '② 步数单调递增');
  const ph = read('src/main/ipc/v2/ppt.handlers.js');
  ok(/createPptProgressMapper\(\)/.test(ph) && /const p = pptProgress\(evt\); if \(p\) jb\.setProgress\(p\)/.test(ph), '② v2:generatePptPlan：进度写进 event.__job（桌面推送保留）');
  const { HANDLERS, invokeHandlerWithEvent, invokeHandler } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  const seen = [];
  HANDLERS.set('t:probe', async (event, payload) => { seen.push(event); return payload; });
  const job = { setProgress: async () => {} };
  await invokeHandlerWithEvent('t:probe', { __job: job }, 1);
  await invokeHandlerWithEvent('t:probe', null, 2);
  await invokeHandler('t:probe', 3);
  ok(seen[0].__job === job && seen[0].__internal === true && !('__job' in seen[1]) && !('__job' in seen[2]), '② invokeHandlerWithEvent 保留任务事件（无单不造假字段）');
  HANDLERS.set('v2:generateDesign', async (event) => event);
  const authorized = await invokeHandlerWithEvent('v2:generateDesign', { __internal: true, cwcAcceptanceCandidate: true });
  const rejected = await invokeHandlerWithEvent('v2:generateDesign', { cwcAcceptanceCandidate: true });
  const unrelated = await invokeHandlerWithEvent('t:probe', { __internal: true, cwcAcceptanceCandidate: true });
  ok(authorized.cwcAcceptanceCandidate === true && rejected.cwcAcceptanceCandidate === undefined && unrelated === undefined &&
    !('cwcAcceptanceCandidate' in seen.at(-1)), '② 候选事件只经指定通道透传，普通调用不能启用');
  const bs = read('src/main/ipc/v2/batch-step.handlers.js');
  ok(/invokeHandlerWithEvent\('v2:generatePptPlan', event, \{/.test(bs), '② 课件整节单：规划子步骤拿到同一张单');
  // 运行时：整节单里 generatePptPlan 收到 __job
  let gotJob = null;
  HANDLERS.set('v2:generatePptPlan', async (event) => { gotJob = event.__job; return { success: true, data: { pages: [{ pageNumber: 1, title: 'a', keyContent: ['x'] }] } }; });
  let pptCandidate=null;
  HANDLERS.set('v2:savePptStage', async (_event,p) => {
    pptCandidate={id:2,type:'ppt_outline',stage:'ppt',confirmed:false,status:'draft',metadata:{lessonNumber:1},content:{pptPages:p.pptPages}};
    return {success:true};
  });
  HANDLERS.set('v2:confirmPptStage', async () => {throw Error('批量不得代确认');});
  HANDLERS.set('v2:assessPptPagesQuality', async () => ({ success: true, data: { blocks: [] } }));
  const design = { id: 1, type: 'design_doc', stage: 'design', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 1, topic: 't' } };
  require(path.join(ROOT, 'src/main/ipc/v2/batch-step.handlers.js')).register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db: { getNotebookById: async () => ({ id: 9, name: 'n' }), listArtifacts: async () => [design,...(pptCandidate?[pptCandidate]:[])] } }));
  const progress = [];
  const r = await HANDLERS.get('v2:pptLessonBatchStep')({ __job: { setProgress: async (p) => { progress.push(p); } } }, { notebookId: 9, lessonNumber: 1 });
  ok(r && r.success && r.data && r.data.ok === true && r.data.awaitingConfirm === true && !pptCandidate.confirmed && gotJob && typeof gotJob.setProgress === 'function' && progress.length >= 2, `② 整节单保存待确认候选：规划 handler 拿到 __job，单子收到 ${progress.length} 次进度`);

  // ③ 面板
  const bl = read('src/renderer/src/v2/BatchLessonPanel.jsx');
  ok(/const timingRef = useRef\(\{ start: \{\}, durations: \[\] \}\)/.test(bl) && /setEta\(Math\.round\(med \* remaining \/ lanes \/ 60000\)\)/.test(bl) && /首节完成后给出预计剩余/.test(bl) && /预计还需约/.test(bl), '③ 预计剩余：本次已完成节耗时中位数 × 剩余 ÷ 并发，首节前不猜');
  ok(/new Notification\('驭课 · 批量完成'/.test(bl) && /createOscillator/.test(bl) && /document\.title = '✅ 批量完成 · '/.test(bl) && /notifyDone\(r\);/.test(bl) && /Notification\.requestPermission\(\)/.test(bl), '③ 跑完通知：系统通知 + 提示音 + 标签页标题（开跑时申请权限）');
  ok(/concurrency = null,/.test(bl) && /concurrency \? Math\.min\(Number\(concurrency\) \|\| 1, lessonConcurrency\(\)\) : lessonConcurrency\(\)/.test(bl) && /<BatchLessonPanel preflight=\{onBatchPreflight\} concurrency=\{2\}/.test(read('src/renderer/src/v2/PptStage.jsx')), '③ 课件批量并发 2（每节内部已 4 路，先出第一节）');

  // ④ 三档设置
  HANDLERS.clear();
  const wsWrites = [];
  require(path.join(ROOT, 'src/main/ipc/v2/material.handlers.js')).register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db: { upsertWorkflowState: async (id, patch) => { wsWrites.push([id, patch]); return { notebookId: id, ...patch }; } } }));
  const s1 = await HANDLERS.get('v2:setSourceMode')({}, { notebookId: 7, mode: 'textbook' });
  const s2 = await HANDLERS.get('v2:setSourceMode')({}, { notebookId: 7, mode: 'wild' });
  const s3 = await HANDLERS.get('v2:setSourceMode')({}, { notebookId: 'x', mode: 'free' });
  ok(s1.success && s1.data.label === '以教材为本' && wsWrites.length === 1 && wsWrites[0][1].sourceMode === 'textbook', '④ v2:setSourceMode 写 workflowState.sourceMode');
  ok(!s2.success && /档位无效/.test(s2.error) && !s3.success && wsWrites.length === 1, '④ 非法档位 / 非法 notebookId 拒绝、不落库');
  ok(/setSourceModeV2: \(payload\) => ipcRenderer\.invoke\('v2:setSourceMode', payload\)/.test(read('src/preload/index.js')), '④ preload 暴露 setSourceModeV2（Web 桥自动带上）');
  const cd = read('src/renderer/src/v2/shell/ContextDrawer.jsx');
  ok(/data-testid="source-mode-select"/.test(cd) && /<option value="textbook">/.test(cd) && /<option value="balanced">/.test(cd) && /<option value="free">/.test(cd) && /sourceModeCtl\.set\(e\.target\.value\)/.test(cd), '④ 语境抽屉：三档选择器');
  const va = read('src/renderer/src/v2/V2App.jsx');
  ok(/sourceModeCtl=\{\{ mode: workflowState\?\.sourceMode \|\| 'balanced', set: \(m\) => api\.setSourceModeV2\(/.test(va) && va.split('\n').length <= 4965, `④ V2App 接线（${va.split('\n').length} 行 ≤ 4965；B3 收紧，只降不升）`);

  // ⑥ 配图后重新归档（2026-09-09）
  {
    const ph6 = read('src/main/ipc/v2/ppt.handlers.js');
    ok(/ipcMain\.handle\('v2:archivePptLessons'/.test(ph6) && /archiveConfirmedArtifact\(\{ db, notebookId, stage: 'ppt', artifactId: a\.id \}\)/.test(ph6) && /archivePptLessonsV2/.test(read('src/preload/index.js')), '⑥ v2:archivePptLessons：按节取最新课件产物重新归档；preload 暴露');
    ok(/archiveTouchedLessons\(api, selectedNotebookId, pagesToGenerate, succeededCount\)/.test(read('src/renderer/src/v2/V2App.jsx')) && /api\.archivePptLessonsV2\(\{ notebookId, lessons: touched \}\)/.test(read('src/renderer/src/v2/workbench/batch-step.js')), '⑥ 批量配图跑完自动重新归档涉及的节（课程库文件始终带图）');
    HANDLERS.clear();
    require(path.join(ROOT, 'src/main/ipc/v2/ppt.handlers.js')).register({ handle: (ch, fn) => HANDLERS.set(ch, fn) }, () => ({ db: { listArtifacts: async () => [] }, v2Runtime: {}, normalizePptStagePayload: (x) => x }));
    const r6 = await HANDLERS.get('v2:archivePptLessons')({}, { notebookId: 9, lessons: [2, 3] });
    ok(r6.success && r6.data.skipped.join(',') === '2,3' && r6.data.done.length === 0, '⑥ 没有课件产物的节记 skipped，不报错');
    const r7 = await HANDLERS.get('v2:archivePptLessons')({}, { notebookId: 9 });
    ok(r7.success === false, '⑥ 缺 lessons 拒绝');
  }

  // ⑤ 形式源剥离
  // Verify the emitted prompt. The shape and order of nested conditionals may change.
  const {generateOutline}=require('../src/main/script/ppt-pipeline-v2');
  let actualPrompt='';
  const stop=new Error('prompt captured');
  try {
    await generateOutline({lectureScript:'讲稿正文',courseName:'来源回归',modules:[],totalHours:1,
      externalReferences:[
        {confirmed:true,purpose:'style',content:'禁止样式正文'},
        {confirmed:true,purpose:'style',digest:'采用留白版式',content:'禁止解读样式正文'},
        {confirmed:true,purpose:'imageStyle',content:'禁止配图正文'},
        {confirmed:true,purpose:'content',content:'只用这个事实。排除非选段。',sourceEvidence:{excerpt:'只用这个事实。'}},
        {confirmed:false,purpose:'content',content:'未确认的素材正文'}
      ],
      aiClient:{chatJson:async({userPrompt})=>{actualPrompt=userPrompt;throw stop;}}
    });
  } catch(e) { if(e!==stop)throw e; }
  ok(actualPrompt.includes('采用留白版式')&&actualPrompt.includes('不提供任何文字内容')&&!/禁止样式正文|禁止解读样式正文|禁止配图正文/.test(actualPrompt),'⑤ 风格参考只提供已确认的版式解读或占位，绝不混入素材原文');
  ok(actualPrompt.includes('只用这个事实。')&&!/排除非选段|未确认的素材正文/.test(actualPrompt),'⑤ 内容只引用核实过的选段，未确认材料不进入事实依据');

  // ⑦ 批量守护 + 重试识别（2026-09-20 录屏实测：电脑休眠 2 小时，补缺 54 张停在第 24 张；首轮 11 张失败 7 张）
  {
    const bg = read('src/renderer/src/v2/workbench/batch-guard.js');
    ok(/navigator\.wakeLock\.request\('screen'\)/.test(bg) && /visibilitychange/.test(bg) && /beforeunload/.test(bg) && /localStorage\.setItem\(KEY\(meta\.notebookId, meta\.kind, meta\.stage\)/.test(bg), '⑦ batch-guard：常亮锁 + 切回前台重申请 + 关页提醒 + 本机记录（2026-09-27 起按 种类 + 环节 分键）');
    const bl = read('src/renderer/src/v2/BatchLessonPanel.jsx');
    ok(/beginBatch\(\{ notebookId, kind: 'lessons', stage: stageLabel, lessons: target\.map/.test(bl) && /finished: Boolean\(batchResult\) && \(!batchResult\.aborted \|\| stopAskedRef\.current\)/.test(bl), '⑦ 按节批量：开跑登记；只有跑完 / 老师主动停才清续跑记录（被动中止保留）');
    ok(/data-testid="batch-interrupted"/.test(bl) && /继续上次批量/.test(bl) && /data-testid="batch-keep-open"/.test(bl), '⑦ 面板：中断横幅一键续跑 + 进行中如实提示');
    const va7 = read('src/renderer/src/v2/V2App.jsx');
    ok(/beginBatch\(\{ notebookId: selectedNotebookId, kind: 'images'/.test(va7) && /_endGuard\(\{ finished: true \}\)/.test(va7), '⑦ 批量配图：同一套守护');
    ok(/data-testid="ppt-images-interrupted"/.test(read('src/renderer/src/v2/PptStage.jsx')), '⑦ 课件页：配图中断横幅');
    const { RETRYABLE, pauseReason } = require('../src/shared/image-order-policy');
    const { buildApiErrorMessage } = require(path.join(ROOT, 'src/main/api/request-utils.js'));
    const e429 = buildApiErrorMessage({ status: 429, detail: 'The service is currently unable to handle additional requests', requestId: 'x', retries: 2 });
    const e503 = buildApiErrorMessage({ status: 503, detail: '', requestId: '', retries: 2 });
    const eBurst = buildApiErrorMessage({ status: 429, detail: 'System protection triggered by request burst.', requestId: '', retries: 2 });
    const overdrawn = buildApiErrorMessage({status:429,detail:'insufficient quota'});
    ok(va7.includes('const { RETRYABLE, pauseReason } = imageOrderPolicy') && RETRYABLE.test(e429) && !pauseReason(e429)
      && !!pauseReason(e503) && !!pauseReason(eBurst) && !!pauseReason(overdrawn), '⑦ 实际供应商文案：明确429可退避；503、突发保护、欠额429均暂停，不重发');
    ok(!/文本服务/.test(e429 + e503), '⑦ 文本 / 出图共用的报错不再写「文本服务」');
    ok(/response\.status === 429 \? Math\.max\(4000, backoffMs\)/.test(read('src/main/api/request-utils.js')), '⑦ 普通 429 退避起步 ≥ 4 秒（原 0.7s / 1.4s）');
  }

  // ⑧ 2026-09-22 录屏缺陷台账 B11 / B12
  {
    const br = read('src/renderer/src/v2/BatchReviewPanel.jsx');
    const webBranch = (br.match(/window\.__YUKE_WEB__\s*\n?\s*\? <>([^<]*)<\/>/) || [])[1] || '';
    ok(webBranch.length > 10 && !/\{wsRoot\}/.test(webBranch) && /课程库/.test(webBranch), '⑧ B11：批量复核面板 Web 分支不渲染 wsRoot（服务器绝对路径 + 账号目录）');
    ok(/\{dbPath && !\(typeof window !== 'undefined' && window\.__YUKE_WEB__\)/.test(br), '⑧ B11：数据库路径行只在桌面版显示');
    const ps = read('src/renderer/src/v2/PptStage.jsx');
    ok(/const _clearLn = Number\(viewLessonNumber\) \|\| 0;/.test(ps) && /const _clearOwn = _clearLn \? visiblePages : pages;/.test(ps), '⑧ B12：「清空重做」按左栏选中的节计数（不再写全课页数）');
    ok(/lessonContext: _clearCtx,/.test(ps) && !/pptOutline: \{ pages: \[\] \},[\s\S]{0,400}lessonContext: pptState\.lessonContext \|\| null,/.test(ps), '⑧ B12：清空时 lessonContext 按选中节现配，不沿用可能陈旧的 pptState.lessonContext');
    ok(/filter\(\(pg\) => Number\(pg\._lessonNumber\) !== _clearLn\)/.test(ps) && /其他节不受影响/.test(ps) && /清空\{_clearLn \? `第 \$\{_clearLn\} 节的` : ''\} \{_clearOwn\.length\} 页重做/.test(ps), '⑧ B12：清完只从画面去掉这一节；按钮与确认框写明「第 N 节的 M 页」');
  }

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
