#!/usr/bin/env node
'use strict';
/**
 * verify-batch-run.js — 服务端托管化第二批门禁（2026-09-27）：批量整批登记到服务端（批量运行单）
 *
 *   ① 调度：K 路并行、已完成的跳过、限流退避 20 秒 × 次数 / 其余 3 秒 × 次数、每节最多 3 次、noRetry 直接判败、停止后不开新节
 *   ② 与页面端 batch-runner 同一套规则（桌面版仍用页面端那份）：限流判定正则与常数逐字一致
 *   ③ 运行单本体：断点续跑（checkpoint.done 跳过）、每节自己的断点存在本节名下、AI 先修一轮、进度形状、经过事件
 *   ④ 登记：只认白名单环节、节次去重、同课同环节一张在跑、maxAttempts 3；没有任务台时明说 NO_SERVER_BATCH（页面走老路）
 *   ⑤ 页面：Web 有任务台 → 整批交给服务器；停止只停这一批；卸载不停；六个环节都接了 serverRun
 * 零外部依赖：pglite 内存库 + 进程内假 handler，不调 AI。
 */
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
const br = require(path.join(ROOT, 'src/main/ipc/v2/batch-run.handlers.js'));
const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));

let pass = 0; let fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

(async () => {
  console.log('\n═══ verify-batch-run · 批量运行单 ═══\n');
  await client.ensureSchema();

  // ── ① 调度 ────────────────────────────────────────────────────
  const waits = []; const events = []; const calls = [];
  const s1 = await br.scheduleBatch([{ lessonNumber: 1 }, { lessonNumber: 2 }, { lessonNumber: 3 }, { lessonNumber: 4 }], {
    concurrency: 2,
    hooks: {
      isDone: (ln) => ln === 1,
      sleepMs: async (ms) => { waits.push(ms); return true; },
      onEvent: (t, ln) => events.push(`${t}:${ln}`),
      runItem: async (item, attempt) => {
        calls.push(`${item.lessonNumber}#${attempt}`);
        if (item.lessonNumber === 2 && attempt === 1) return { ok: false, error: 'request burst too fast，限流' };
        if (item.lessonNumber === 3) return { ok: false, noRetry: true, error: '第3节无已确认教学设计' };
        if (item.lessonNumber === 4 && attempt < 3) return { ok: false, error: '网络抖了一下' };
        return { ok: true };
      },
    },
  });
  ok(s1.skipped.join() === '1' && s1.done.sort().join() === '2,4' && s1.failed.length === 1 && s1.failed[0].lessonNumber === 3, '① 已完成的跳过；第 2、4 节重试后成功；第 3 节 noRetry 直接判败');
  ok(!calls.includes('3#2') && calls.filter((c) => c.startsWith('4#')).length === 3, '① noRetry 不重试；普通失败最多 3 次');
  ok(waits.includes(20000) && waits.includes(3000) && waits.includes(6000), `① 限流退避 20 秒；其余 3 秒 × 次数（实际等待 ${waits.join('/')} ms）`);
  ok(events.includes('lesson.skip:1') && events.includes('lesson.retry:2') && events.includes('lesson.fail:3') && events.includes('lesson.done:4'), '① 每节开始 / 重试 / 完成 / 失败 / 跳过都发事件');
  let stopAfter = 0;
  const s2 = await br.scheduleBatch([1, 2, 3, 4, 5].map((n) => ({ lessonNumber: n })), { concurrency: 1, hooks: { shouldStop: () => stopAfter >= 2, onEvent: () => {}, runItem: async () => { stopAfter += 1; return { ok: true }; } } });
  ok(s2.aborted === true && s2.done.length === 2, '① 停止后不再开新节（做完的照算）');

  // ── ② 与页面端规则一致 ────────────────────────────────────────
  const bRunner = read('src/renderer/src/v2/batch-runner.js');
  const reSrc = (bRunner.match(/function defaultIsRateLimit\(err\) \{\s*return (\/[^\n]+\/i)\.test/) || [])[1];
  ok(reSrc === String(br.RATE_LIMIT_RE), `② 限流判定正则与页面端逐字一致（${reSrc || '没找到页面端正则'}）`);
  ok(br.BASE_BACKOFF_MS === 20000 && br.NORMAL_BACKOFF_MS === 3000 && br.MAX_RETRIES === 3 && /Number\(opts\.normalBackoffMs\) \|\| 3000/.test(bRunner) && /baseBackoffMs: 20000,\s*\n\s*maxRetries: 3,/.test(read('src/renderer/src/v2/BatchLessonPanel.jsx')), '② 退避常数与每节次数与页面端一致');

  // ── ③ 运行单本体 ──────────────────────────────────────────────
  const regs = new Map();
  const resumedLecture = { id: 761, type: 'lecture_final', stage: 'lecture', status: 'draft', metadata: { lessonNumber: 6, lectureDraftJobId: 46 } };
  br.register({ handle: (ch, fn) => { regs.set(ch, fn); HANDLERS.set(ch, fn); } }, () => ({ db: {
    getNotebookById: async () => ({ id: 7, name: '漫剧课' }),
    listArtifacts: async () => [resumedLecture],
  } }));
  const stepCalls = []; const fixCalls = [];
  HANDLERS.set('v2:quizLessonBatchStep', async (event, payload) => {
    stepCalls.push({ ln: payload.lessonNumber, topic: payload.topic, hasJob: Boolean(event.__job), cp: event.__job && event.__job.checkpoint });
    if (event.__job) await event.__job.setCheckpoint({ savedId: 100 + payload.lessonNumber });
    return { success: true, data: payload.lessonNumber === 3 ? { ok: false, error: '出题失败', noRetry: true } : { ok: true } };
  });
  HANDLERS.set('v2:quizAutoFix', async (event, payload) => { fixCalls.push(payload.lessonNumber); return { success: true, data: { fixed: 2 } }; });
  const runEvs = [];
  global.__yukeJobs = { enabled: true, runEvent: async (e) => { runEvs.push(e); return true; } };
  const progress = []; let checkpoint = { done: [1], lessonCp: { 2: { savedId: 555 } } };
  const job = { id: 42, attempt: 2, checkpoint, setProgress: async (p) => { progress.push(p); }, setCheckpoint: async (o) => { checkpoint = { ...checkpoint, ...o }; }, isCancelled: () => false };
  const r1 = await regs.get('v2:batchRun')({ __job: job }, { notebookId: 7, stage: 'quiz', fix: true, concurrency: 2, items: [1, 2, 3, 4].map((n) => ({ lessonNumber: n, payload: { topic: '第' + n + '节' } })) });
  ok(r1.success && r1.data.done.join() === '1,2,4' && r1.data.failed.length === 1 && r1.data.skipped.join() === '1', '③ 断点续跑：checkpoint 里已完成的第 1 节跳过；2、4 成功；3 失败');
  ok(!stepCalls.some((c) => c.ln === 1) && stepCalls.find((c) => c.ln === 2).cp.savedId === 555 && stepCalls.every((c) => c.hasJob && c.topic), '③ 子 handler 拿到本节自己的断点（第 2 节 savedId=555）与页面给的请求体');
  ok(checkpoint.done.sort().join() === '1,2,4' && checkpoint.lessonCp[4].savedId === 104 && checkpoint.lessonCp[2].savedId === 102, '③ 每做完一节写进运行单断点；每节断点存在本节名下');
  ok(fixCalls.sort().join() === '2,4' && checkpoint.fixNotes && /先修 2 处/.test(checkpoint.fixNotes[2]), '③ 生成成功的节才跑 AI 先修一轮，摘要进断点');
  const lastP = progress[progress.length - 1];
  ok(lastP && lastP.kind === 'batch' && lastP.total === 4 && lastP.doneCount === 3 && lastP.failCount === 1 && lastP.step === 4 && /已完成 3\/4/.test(lastP.text), '③ 进度形状：kind=batch、step/total 可画进度条、文字人话');
  ok(['started', 'lesson.skip', 'lesson.done', 'lesson.fail', 'fix', 'finished'].every((t) => runEvs.some((e) => e.type === t)) && runEvs.every((e) => e.payload && e.payload.stage === 'quiz'), '③ 经过事件：开始 / 跳过 / 完成 / 失败 / 先修 / 结束都记，带环节');
  let cancelNow = false; const stepCalls2 = [];
  HANDLERS.set('v2:quizLessonBatchStep', async (event, payload) => { stepCalls2.push(payload.lessonNumber); cancelNow = true; return { success: true, data: { ok: true } }; });
  const r2 = await regs.get('v2:batchRun')({ __job: { id: 43, checkpoint: null, setProgress: async () => {}, setCheckpoint: async () => {}, isCancelled: () => cancelNow } }, { notebookId: 7, stage: 'quiz', concurrency: 1, items: [1, 2, 3].map((n) => ({ lessonNumber: n })) });
  ok(r2.data.aborted === true && stepCalls2.join() === '1' && r2.data.status === 'cancelled', '③ 运行单被取消：在做的那节做完，不再开新节');
  const r3 = await regs.get('v2:batchRun')({ __job: { id: 44 } }, { notebookId: 7, stage: 'nope', items: [{ lessonNumber: 1 }] });
  ok(r3.success === false, '③ 不认识的环节直接拒绝（只认白名单，不接受页面传的通道名）');
  ok(Object.values(br.STAGE_SPEC).every((s) => typeof s.channel === 'string') && br.STAGE_SPEC.design.channel === 'v2:generateDesign' && br.STAGE_SPEC.video.channel === 'v2:generateMicroVideo', '③ 六个环节的通道白名单（设计 / 微课直接调生成 handler）');
  ok(br.normalizeResult({ success: true, data: { ok: false, error: 'x', noRetry: true } }).noRetry === true && br.normalizeResult({ success: true, data: { artifactId: 1 } }).ok === true && br.normalizeResult({ success: false, error: 'y' }).ok === false, '③ 两种返回形状统一成 {ok,error,noRetry}');

  const returnedLecture = [];
  let repeatedFixes = 0;
  HANDLERS.set('v2:lectureLessonBatchStep', async (event, payload) => {
    returnedLecture.push([payload.lessonNumber, event.__job?.checkpoint?.savedLessonId || null]);
    return { success: true, data: { ok: true, kept: true } };
  });
  HANDLERS.set('v2:lectureAutoFix', async () => { repeatedFixes++; return { success: true }; });
  const lectureRun = await regs.get('v2:batchRun')({__job:{id:46,attempt:2,checkpoint:{lessonCp:{5:{savedLessonId:760}}}}},
    {notebookId:7,stage:'lecture',selectedDrafts:true,fix:true,items:[5,6].map(lessonNumber=>({lessonNumber}))});
  ok(lectureRun.data.done.join() === '5,6' && JSON.stringify(returnedLecture) === '[[5,760],[6,null]]' && repeatedFixes === 0,
    '③ 已选讲稿恢复按已落库断点或任务号回读，避免因已有草稿跳过续领或再次 AI 修订');

  const introCalls=[];let introActive=0,introPeak=0,introStop=false;
  HANDLERS.set('v2:microPlannerBatchItem',async(event,payload)=>{
    introCalls.push(payload.lessonNumber);introPeak=Math.max(introPeak,++introActive);
    await new Promise(resolve=>setTimeout(resolve,5));introActive--;
    if(payload.lessonNumber===2)return {success:false,noRetry:true,error:'候选结构不完整'};
    if(payload.lessonNumber===3)introStop=true;
    return {success:true,data:{candidateOnly:true}};
  });
  const intro=await regs.get('v2:batchRun')({__job:{id:45,checkpoint:null,setProgress:async()=>{},setCheckpoint:async()=>{},isCancelled:()=>introStop}},
    {notebookId:7,stage:'micro_intro',concurrency:4,fix:true,items:[1,2,3,4].map(lessonNumber=>({lessonNumber}))});
  ok(introPeak===1&&introCalls.join()==='1,2,3','③ 片头批量强制串行，失败不重试，停止后不调用下一节');
  ok(intro.success&&intro.data.done.join()==='1,3'&&intro.data.failed[0].lessonNumber===2&&intro.data.pending.join()==='4'&&Object.keys(intro.data.fixNotes).length===0,'③ 片头候选完成/失败/未开始分开记账，不进入旧版AI自动修订');

  // ── ④ 登记 ────────────────────────────────────────────────────
  delete global.__yukeJobs;
  const noJobs = await regs.get('v2:batchRunStart')({}, { notebookId: 7, stage: 'quiz', items: [{ lessonNumber: 1 }] });
  ok(noJobs.success === false && noJobs.code === 'NO_SERVER_BATCH', '④ 没有任务台 → NO_SERVER_BATCH（页面走页面端批量）');
  const T = 'TB';
  global.__yukeJobs = {
    enabled: true,
    enqueue: (o) => store.enqueue({ tenant: T, ...o }),
    latest: (o) => store.latest({ tenant: T, ...o }),
    cancel: (id) => store.cancel(id, T),
  };
  const st1 = await regs.get('v2:batchRunStart')({}, { notebookId: 7, stage: 'quiz', fix: true, items: [{ lessonNumber: 2 }, { lessonNumber: 2 }, { lessonNumber: 3, payload: { topic: 't' } }, { lessonNumber: 0 }] });
  const j1 = st1.success ? await store.get(st1.data.runId, T) : null;
  ok(j1 && j1.channel === 'v2:batchRun' && j1.maxAttempts === 3 && j1.payload.items.map((i) => i.lessonNumber).join() === '2,3' && j1.scope.stage === 'quiz' && j1.payload.fix === true, '④ 登记一张运行单：节次去重去零、maxAttempts 3、scope 带环节');
  const st2 = await regs.get('v2:batchRunStart')({}, { notebookId: 7, stage: 'quiz', items: [{ lessonNumber: 5 }] });
  ok(st2.success && st2.data.runId === j1.id && st2.data.reused === true, '④ 同课同环节已有一批在跑 → 返回那张，不重复登记');
  const st3 = await regs.get('v2:batchRunStart')({}, { notebookId: 7, stage: 'homework', items: [{ lessonNumber: 5 }] });
  ok(st3.success && st3.data.runId !== j1.id, '④ 同课不同环节互不影响');
  const stat = await regs.get('v2:batchRunStatus')({}, { notebookId: 7, stage: 'quiz' });
  ok(stat.success && stat.data.runId === j1.id && stat.data.lessons.join() === '2,3', '④ 按环节查到这一批（节次清单给续跑横幅用）');
  const can = await regs.get('v2:batchRunCancel')({}, { notebookId: 7, stage: 'quiz' });
  const afterCancel = await store.get(j1.id, T);
  const other = await store.get(st3.data.runId, T);
  ok(can.success && can.data.cancelled && afterCancel.status === 'cancelled' && other.status === 'queued', '④ 停止只取消这一批，另一个环节的批量照跑');
  ok((await regs.get('v2:batchRunStart')({}, { notebookId: 7, stage: 'quiz', items: [] })).success === false && (await regs.get('v2:batchRunStart')({}, { notebookId: 7, stage: 'report', items: [{ lessonNumber: 1 }] })).success === false, '④ 空名单 / 不支持的环节拒绝登记');

  // ── 接线 ──────────────────────────────────────────────────────
  const { CHANNEL_MAX_MIN } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
  ok(CHANNEL_MAX_MIN['v2:batchRun'] === 240, '接线：Worker 给运行单 240 分钟（超时 → 重领按断点续跑）');
  ok(/'v2:batchRun', 'v2:batchRunStart', 'v2:batchRunStatus', 'v2:batchRunCancel'/.test(read('scripts/gen-job-channels.js')) && !require(path.join(ROOT, 'src/main/jobs/job-channels.json')).channels.includes('v2:batchRun'), '接线：运行单不走 HTTP 自动投单（与目标直达同）');
  ok(/v2BatchRunHandlers\.register\(ipcMain, getDeps\)/.test(read('src/main/ipc/_registry.js')) && ['batchRunStartV2', 'batchRunStatusV2', 'batchRunCancelV2'].every((k) => read('src/preload/index.js').includes(k + ':')), '接线：注册表 + preload（Web 经 api-bridge 同源）');
  ok(/'v2:batchRun': '批量运行单'/.test(read('src/renderer/src/v2/workbench/lesson-matrix.js')), '接线：任务台中文名');

  // ── ⑤ 页面 ────────────────────────────────────────────────────
  const bl = read('src/renderer/src/v2/BatchLessonPanel.jsx');
  ok(/const serverMode = Boolean\(serverRun && serverRun\.stage && typeof window !== 'undefined' && window\.__YUKE_WEB__ && api && typeof api\.batchRunStartV2 === 'function'/.test(bl) && /if \(serverMode\) \{ const handled = await runServerBatch\(target, \{ resume, onlyLessons \}\); if \(handled\) return; \}/.test(bl), '⑤ Web 有任务台 → 整批交给服务器；NO_SERVER_BATCH 时退回页面端');
  ok(/if \(serverMode && srvRef\.current\.live\) \{ api\.batchRunCancelV2\(\{ notebookId, stage: serverRun\.stage \}\)/.test(bl) && /return \(\) => clearTimeout\(srvTimer\.current\);   \/\/ 卸载只停轮询/.test(bl), '⑤ 停止只取消这一张运行单；离开页面只停轮询（批量照跑）');
  ok(/if \(costBaseRef\.current\) \{\s*const base0 = costBaseRef\.current; costBaseRef\.current = null;/.test(bl) && /setCostBill\(bill\)/.test(bl.split('const pollServer')[0]), '⑤ 服务器批量跑完也出本批账单（本页从头开着时；与页面端同口径）');
  ok(/data-testid="batch-server-run"/.test(bl) && /interrupted\.server \? interrupted\.reason/.test(bl), '⑤ 服务器在跑时如实说「关页面也不影响」；续跑横幅从服务器读（任何设备）');
  const sites = { 'PptStage.jsx': "stage: 'ppt'", 'LectureStage.jsx': "stage: 'lecture'", 'QuizStage.jsx': "stage: 'quiz'", 'HomeworkStage.jsx': "stage: 'homework'", 'DesignStage.jsx': "stage: 'design'" };
  const missing = Object.entries(sites).filter(([f, k]) => !read('src/renderer/src/v2/' + f).includes('serverRun={') || !read('src/renderer/src/v2/' + f).includes(k)).map(([f]) => f);
  ok(missing.length === 0, `⑤ 五个原有环节仍接 serverRun（缺：${missing.join('、') || '无'}）`);
  ok(br.STAGE_SPEC.micro_intro.channel === 'v2:microPlannerBatchItem' && /batchRunStartV2/.test(read('src/renderer/src/v2/assistant/MicroPlannerBatch.jsx')) && /MicroPlannerPage/.test(read('src/renderer/src/v2/MicroVideoStage.jsx')), '⑤ 微课改用工作台的候选批量，不复用旧微课自动修订表单');
  ok(/serverRun=\{batchInfographic \? null :/.test(read('src/renderer/src/v2/DesignStage.jsx')), '⑤ 教学设计勾了「同时生成信息图」仍走页面端（信息图内容由页面拼）');
  ok(/export function pptBatchStepPayload\(/.test(read('src/renderer/src/v2/workbench/batch-step.js')) && /pptLessonBatchStepV2\(pptBatchStepPayload\(/.test(read('src/renderer/src/v2/workbench/batch-step.js')), '⑤ 课件一节的请求体：一节一张单与批量运行单共用同一份');
  ok(/'verify-batch-run'|verify-batch-run\.js/.test(read('package.json').split('"verify:gate"')[1] || ''), '本门禁已串进 verify:gate');

  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过 ═══`);
  try { await client.closeAll(); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
