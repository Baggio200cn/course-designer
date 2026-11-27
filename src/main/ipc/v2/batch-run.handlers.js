/**
 * batch-run.handlers.js — 批量运行单（2026-09-27 服务端托管化第一块，老师拍板方案 a）
 *
 * 为什么：每一节早已是服务器上的一张单，但"这一批"这一层——下一节是谁、失败重试和退避、生成后 AI 先修一轮、
 *   同时跑几节、进度、做完 / 失败名单、续跑——原来全在浏览器页面里（BatchLessonPanel + batch-runner）。
 *   页面一停（关页面 / 合盖 / 休眠），没开始的节就不会开始（2026-09-20 录屏批量停在半路的根因）。
 *
 * 现在：老师点开始，页面只提交一次「这一批」→ 登记一张 v2:batchRun 运行单 → Worker 领走，在同一进程内调用
 *   **现有的**整节 handler（与目标直达同一条路：invokeHandler / invokeHandlerWithEvent，不复制生成逻辑）。
 *   · 断点：每做完一节写进运行单 checkpoint.done；Worker 崩了 / 超时，运行单被重领时跳过已完成的节接着跑（maxAttempts 3）。
 *     每节自己的断点（如讲稿的 savedLessonId）存在 checkpoint.lessonCp[节]，重领后原样带回给那一节。
 *   · 进度：jobs.progress = { kind:'batch', step, total, text, doneCount, failCount, active, done, failed, skipped, retry, fixNotes, durations }，
 *     任何设备打开都从服务器读；任务台一行，「经过」看每一节的事件（run_events）。
 *   · 停止：运行单被取消后不再开新节；在做的那一节做完这一次就停（与页面端旧行为一致，结果照常落库）。
 *   · 重试 / 退避规则照搬页面端 batch-runner（限流 20 秒 × 次数、其余 3 秒 × 次数、每节最多 3 次、noRetry 直接判败）；
 *     门禁 verify-batch-run 断言两边的限流判定正则与常数一致（桌面版仍用页面端那份）。
 * 桌面版 / JSON 账本模式没有任务表：batchRunStart 返回 code:'NO_SERVER_BATCH'，页面走原来的页面端批量。
 */
const { invokeHandler, invokeHandlerWithEvent } = require('../_invoke');
const { checkPptReferenceGate } = require('../../services/ppt-reference-gate.service');   // 2026-09-29 课件参考闸门
const flowStore = require('../../jobs/flow-store');   // 2026-09-29 课程会话 B1：同课同环节被会话托管时不接手动批量
const { stopsBatch } = require('../../../shared/ai-failure-policy');

const RUN_CHANNEL = 'v2:batchRun';
const jobsApi = () => (global.__yukeJobs && global.__yukeJobs.enabled ? global.__yukeJobs : null);
const materialBatch = () => require('../../services/lesson-material-batch.service');
async function materialFlow(ja, notebookId, db) {
  const flow = await flowStore.getLive(ja?.tenant?.(), notebookId);
  if (!flow || flow.status !== 'sample_review' || flow.activity) throw Error('请先确认课程蓝图并进入课次材料制作。');
  if (!flow.plan?.blueprintApproval) throw Error('请先核准当前课程蓝图并进入材料制作。');
  await require('../../services/course-blueprint-approval.service').validateEntry(db,notebookId,flow.plan.blueprintApproval);
  return flow;
}
const LESSON_CONCURRENCY = Math.max(1, Number(process.env.YUKE_LESSON_CONCURRENCY) || 4);

// 每个环节：一节用哪个通道、生成后 AI 先修用哪个通道。只允许这张表里的通道（不接受页面传任意通道名）。
const STAGE_SPEC = {
  design: { channel: 'v2:generateDesign', fix: null, label: '教学设计' },
  ppt: { channel: 'v2:pptLessonBatchStep', fix: 'v2:pptCoverageFix', label: '课件' },
  lecture: { channel: 'v2:lectureLessonBatchStep', fix: 'v2:lectureAutoFix', label: '讲稿' },
  quiz: { channel: 'v2:quizLessonBatchStep', fix: 'v2:quizAutoFix', label: '测验' },
  homework: { channel: 'v2:homeworkLessonBatchStep', fix: 'v2:homeworkAutoFix', label: '作业' },
  video: { channel: 'v2:generateMicroVideo', fix: 'v2:videoAutoFix', label: '微课' },
  micro_intro: { channel: 'v2:microPlannerBatchItem', fix: null, label: '微课片头候选' },
};

// —— 与页面端 batch-runner.js 同一套规则（门禁逐字比对正则与常数）——
const RATE_LIMIT_RE = /burst|request burst|限流|rate limit|slow down|System protection|too many/i;
const BASE_BACKOFF_MS = 20000;
const NORMAL_BACKOFF_MS = 3000;
const MAX_RETRIES = 3;

const sleep = (ms, shouldStop) => new Promise((resolve) => {
  const t0 = Date.now();
  const tick = () => { if (shouldStop && shouldStop()) return resolve(false); if (Date.now() - t0 >= ms) return resolve(true); setTimeout(tick, Math.min(1000, ms)); };
  tick();
});

/** 整节 handler / 生成 handler 的两种返回形状统一成 { ok, error, warn, noRetry } */
function normalizeResult(r) {
  if (!r) return { ok: false, error: '空返回' };
  if (r.success === false) return { ok: false, error: r.error || '失败', noRetry: Boolean(r.noRetry || r.code === 'BAD_REQUEST') };
  const d = r.data && typeof r.data === 'object' ? r.data : {};
  if (d.ok === false) return { ok: false, error: d.error || '失败', noRetry: Boolean(d.noRetry), warn: d.warn || '' };
  return { ok: true, warn: d.warn || '', ...(d.awaitingConfirm === true ? { awaitingConfirm: true } : {}) };
}

function summarizeFix(fr) {
  if (!fr) return '先修无返回';
  if (fr.success === false) return '先修失败：' + String(fr.error || '').slice(0, 60);
  const d = fr.data || {};
  const n = Number(d.fixed || d.fixedCount || (Array.isArray(d.fixes) ? d.fixes.length : 0)) || 0;
  return n ? `先修 ${n} 处` : (d.message ? String(d.message).slice(0, 60) : '先修完成');
}

/**
 * 纯调度：K 路并行跑 items（已完成的跳过），每节带重试 / 退避；所有副作用经 hooks 注入（门禁可直接喂假 handler 断言）。
 * hooks: { runItem(item, attempt) → {ok,error,noRetry,warn}, onEvent(type, ln, payload), isDone(ln), shouldStop(), sleepMs? }
 */
async function scheduleBatch(items, { concurrency = 1, hooks }) {
  const list = Array.isArray(items) ? items : [];
  const state = { done: [], failed: [], skipped: [], active: [], retry: null, durations: [], aborted: false, pausedReason: '', pending: [] };
  if (hooks.onState) hooks.onState(state);
  let cursor = 0;
  const shouldStop = () => Boolean(hooks.shouldStop && hooks.shouldStop());
  const doSleep = hooks.sleepMs || ((ms) => sleep(ms, shouldStop));
  async function runOne(item) {
    const ln = Number(item.lessonNumber);
    if (hooks.isDone && hooks.isDone(ln)) { state.skipped.push(ln); hooks.onEvent('lesson.skip', ln, { reason: '已完成（断点续跑）' }); return; }
    state.active.push(ln);
    const t0 = Date.now();
    let res = { ok: false, error: '' };
    try {
      for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
        if (shouldStop() || state.pausedReason) { state.aborted = true; res = null; break; }
        hooks.onEvent('lesson.start', ln, { attempt });
        try { res = await hooks.runItem(item, attempt); } catch (e) { res = { ok: false, error: (e && e.message) || String(e) }; }
        if (stopsBatch(res)) {
          state.pausedReason = String(res.error); state.aborted = true; res.noRetry = true;
          hooks.onEvent('batch.paused', ln, { error: state.pausedReason });
        }
        if (res.ok || res.noRetry) break;
        if (attempt < MAX_RETRIES) {
          const waitMs = (RATE_LIMIT_RE.test(String(res.error || '')) ? BASE_BACKOFF_MS : NORMAL_BACKOFF_MS) * attempt;
          state.retry = { lessonNumber: ln, attempt, waitMs, error: String(res.error || '').slice(0, 200) };
          hooks.onEvent('lesson.retry', ln, state.retry);
          const slept = await doSleep(waitMs);
          state.retry = null;
          if (slept === false) { state.aborted = true; res = null; break; }
        }
      }
    } finally {
      const k = state.active.indexOf(ln); if (k >= 0) state.active.splice(k, 1);
    }
    if (res === null) return;   // 停止：这一节既不算成功也不算失败（与页面端一致）
    state.durations.push(Date.now() - t0);
    if (res.ok) { state.done.push(ln); hooks.onEvent('lesson.done', ln, { warn: res.warn || '', ms: Date.now() - t0 }); }
    else { state.failed.push({ lessonNumber: ln, error: String(res.error || '失败').slice(0, 300) }); hooks.onEvent('lesson.fail', ln, { error: res.error || '失败', noRetry: Boolean(res.noRetry) }); }
  }
  async function lane() {
    while (cursor < list.length) {
      if (shouldStop() || state.pausedReason) { state.aborted = true; return; }
      const it = list[cursor++];
      await runOne(it);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, list.length)) }, () => lane()));
  const settled = new Set([...state.done, ...state.skipped, ...state.failed.map(f => f.lessonNumber)]);
  state.pending = list.map(it => Number(it.lessonNumber)).filter(n => !settled.has(n));
  return state;
}

function register(ipcMain, getDeps) {
  // ── 提交一批：登记运行单立即返回（AI 一秒都不跑）──────────────────────
  ipcMain.handle('v2:batchRunStart', async (event, payload = {}) => {
    try {
      const ja = jobsApi();
      if (!ja) return { success: false, code: 'NO_SERVER_BATCH', error: '服务器端批量需要任务台（Postgres），本环境走页面端批量' };
      const notebookId = Number(payload.notebookId);
      const stage = String(payload.stage || '');
      const spec = STAGE_SPEC[stage];
      if (!Number.isFinite(notebookId) || notebookId <= 0) return { success: false, error: 'notebookId 无效' };
      if (stage === 'lesson_materials') {
        const flow = await materialFlow(ja, notebookId, getDeps().db);
        const rows = await materialBatch().overview(getDeps().db, notebookId);
        const items = materialBatch().select(rows, payload.selection);
        const previous=await ja.latest({notebookId,channel:RUN_CHANNEL,stage});
        const resume=materialBatch().recoverChildCheckpoints(previous,items,flow.id);
        const {job,reused} = await ja.enqueue({channel:RUN_CHANNEL,payload:{stage,notebookId,flowId:flow.id,items,resume},
          idempotencyKey:'batchrun:'+notebookId+':'+stage,scope:{notebookId,stage},maxAttempts:2});
        if (reused) throw Error('本课已有材料批次运行，请查看进度。');
        return {success:true,data:{runId:job.id}};
      }
      if (!spec) return { success: false, error: `不支持的批量环节：${stage}` };
      let items = (Array.isArray(payload.items) ? payload.items : [])
        .map((it) => ({ lessonNumber: Number(it && it.lessonNumber), payload: (it && it.payload && typeof it.payload === 'object') ? it.payload : {} }))
        .filter((it) => it.lessonNumber > 0);
      const selectedDrafts = Array.isArray(payload.selection);
      if (!items.length && !selectedDrafts) return { success: false, error: '一节都没选' };
      let skipped=[];
      if (selectedDrafts) {
        ({items,skipped} = await require('../../services/stage-selected-delivery.service').prepareSelectedDrafts(getDeps().db, payload));
        if (!items.length) return {success:true,data:{runId:null,skipped}};
      }
      if (stage === 'micro_intro') ({items,skipped}=await require('../../services/micro-planner-batch.service').selectBatch(getDeps().db,payload));
      // 2026-09-29 课件参考闸门：「其他学校参考」模式三类没确认齐 → 不登记运行单（与 v2:generatePptPlan 同一条规则，库为准）
      if (stage === 'ppt') {
        const g = await checkPptReferenceGate(getDeps().db, notebookId);
        if (!g.ok) return { success: false, code: g.code, noRetry: true, error: g.error, data: { missing: g.missing } };
      }
      // 2026-09-29 课程会话 B1：同课同环节正由课程会话托管 → 不登记手动批量（会话那边也不在手动批量在跑时开段，两边互斥）
      const hosted = await flowStore.hostedBlock(typeof ja.tenant === 'function' ? ja.tenant() : null, notebookId, [stage === 'micro_intro' ? 'video' : stage]);
      if (hosted) return hosted;
      const seen = new Set(); const uniq = items.filter((it) => (seen.has(it.lessonNumber) ? false : (seen.add(it.lessonNumber), true)));
      const concurrency = ['micro_intro','ppt'].includes(stage) ? 1 : Math.max(1, Math.min(LESSON_CONCURRENCY, Number(payload.concurrency) || LESSON_CONCURRENCY));
      const running = await ja.latest({ notebookId, channel: RUN_CHANNEL, live: true, stage });
      if (running && selectedDrafts) return {success:false,error:'本环节已有批次运行，请先查看该批进度。'};
      if (running) return { success: true, data: { runId: running.id, reused: true, ...(stage==='micro_intro'?{skipped:running.payload?.skipped||[]}: {}) } };
      const { job, reused } = await ja.enqueue({
        channel: RUN_CHANNEL,
        payload: { notebookId, stage, items: uniq, ...(skipped.length?{skipped}:{}), ...(selectedDrafts?{selectedDrafts:true}:{}), fix: Boolean(!selectedDrafts && payload.fix && spec.fix), concurrency, courseName: String(payload.courseName || '') },
        idempotencyKey: `batchrun:${notebookId}:${stage}`,
        scope: { notebookId, lessonNumber: null, stage },
        maxAttempts: stage === 'micro_intro' ? 1 : 3, // 片头付费调用不自动重试；老师只重新选择未完成项。
      });
      if (selectedDrafts && reused) return {success:false,error:'已有运行单，请刷新后核对正在处理的课次。'};
      return { success: true, data: { runId: job.id, reused,...(stage==='micro_intro'||selectedDrafts?{skipped:job.payload?.skipped||skipped}:{}) } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 看这一批：本课本环节最新一张运行单（任何设备打开都一样）──────────────
  ipcMain.handle('v2:batchRunStatus', async (event, payload = {}) => {
    try {
      const ja = jobsApi();
      if (!ja) return { success: true, data: { status: 'unsupported' } };
      const notebookId = Number(payload.notebookId); const stage = String(payload.stage || '');
      const j = await ja.latest({ notebookId, channel: RUN_CHANNEL, stage });
      if (stage === 'lesson_materials') {
        const rows = await materialBatch().overview(getDeps().db, notebookId);
        return {success:true,data:{rows,runId:j?.id,status:j?.status||'idle',cells:j?.progress?.cells||{},error:j?.error||''}};
      }
      if (!j) return { success: true, data: { status: 'idle' } };
      const items = (j.payload && Array.isArray(j.payload.items)) ? j.payload.items.map((it) => Number(it.lessonNumber)) : [];
      return { success: true, data: { runId: j.id, status: j.status, progress: j.progress || null, error: j.error || '', lessons: items, skipped:j.payload?.skipped||[], fix: Boolean(j.payload && j.payload.fix), createdAt: j.createdAt, startedAt: j.startedAt, finishedAt: j.finishedAt, cancelRequested: j.cancelRequested } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 停这一批：只取消这一张运行单（原来页面端的停止会取消本页见过的所有在跑任务）──
  ipcMain.handle('v2:batchRunCancel', async (event, payload = {}) => {
    try {
      const ja = jobsApi();
      if (!ja) return { success: false, error: '本环境没有服务器端批量' };
      const notebookId = Number(payload.notebookId); const stage = String(payload.stage || '');
      const j = await ja.latest({ notebookId, channel: RUN_CHANNEL, live: true, stage });
      if (!j) return { success: true, data: { cancelled: false } };
      await ja.cancel(j.id);
      return { success: true, data: { cancelled: true, runId: j.id } };
    } catch (e) { return { success: false, error: e.message }; }
  });

  // ── 运行单本体：Worker 领单后在这里跑整批 ────────────────────────────
  ipcMain.handle(RUN_CHANNEL, async (event, payload = {}) => {
    const { db } = getDeps();
    const jb = event && event.__job;
    const notebookId = Number(payload.notebookId); const stage = String(payload.stage || '');
    if (stage === 'lesson_materials') {
      return materialBatch().run(db,event,payload,async () => {
        const flow=await materialFlow(jobsApi(),notebookId,db);
        if (flow.id !== payload.flowId) throw Error('课程会话已变化，请刷新后重新选择');
      });
    }
    const spec = STAGE_SPEC[stage];
    if (!db || !spec || !(notebookId > 0)) return { success: false, error: '运行单参数无效' };
    const items = Array.isArray(payload.items) ? payload.items : [];
    const cp = { done: [], awaitingConfirm: [], lessonCp: {}, fixNotes: {}, ...((jb && jb.checkpoint) || {}) };
    const doneSet = new Set((cp.done || []).map(Number));
    const awaitingConfirm = new Set(cp.awaitingConfirm.map(Number));
    const ja = jobsApi();
    const ev = (type, lessonNumber, p) => { try { if (ja && typeof ja.runEvent === 'function') void ja.runEvent({ type, lessonNumber, payload: { stage, ...(p || {}) } }); } catch (_) { /* best-effort */ } };
    const shouldStop = () => Boolean(jb && typeof jb.isCancelled === 'function' && jb.isCancelled());
    const courseName = String(payload.courseName || '') || ((await db.getNotebookById(notebookId)) || {}).name || '课程';

    // 教学设计：页面只给节次，lessonForm 在服务器按进度表行构造（与目标直达 lessonFormFromRow 同一份，门禁锁前后端字段集）
    let buildDesign = null;   // 局部闭包：不挂到模块级 STAGE_SPEC 上（同一 Worker 里两门课同时跑设计批量不会串）
    if (stage === 'design') {
      const ap = require('./autopath.handlers');
      const designRows = await ap.scheduleRows(db, notebookId);
      buildDesign = (ln) => { const row = designRows.find((r) => Number(r.session) === Number(ln)); return row ? ap.lessonFormFromRow(row) : null; };   // 缺学时抛 LESSON_HOURS_MISSING（老师拍板⑥，不再按 2 学时兜底）
    }

    let state = null;
    let last = 0; let pendingFlush = null;
    const progressOf = () => {
      const s = state || { done: [], failed: [], skipped: [], active: [], durations: [] };
      const done = [...doneSet].sort((a, b) => a - b);
      const failCount = s.failed.length;
      const total = items.length;
      const active = s.active.slice().sort((a, b) => a - b);
      const text = active.length ? `正在做第 ${active.join('、')} 节 · 已完成 ${done.length}/${total}${failCount ? ` · 失败 ${failCount}` : ''}` : `已完成 ${done.length}/${total}${failCount ? ` · 失败 ${failCount}` : ''}`;
      return { kind: 'batch', stage, step: done.length + failCount, total, text: s.pausedReason ? `批量已暂停：${s.pausedReason}` : text, pausedReason: s.pausedReason || '', pending: s.pending || [], doneCount: done.length, failCount, active, done, awaitingConfirm: [...awaitingConfirm], failed: s.failed, skipped: s.skipped, retry: s.retry || null, fixNotes: cp.fixNotes || {}, durations: (s.durations || []).slice(-20) };
    };
    const flush = async () => { if (!jb || typeof jb.setProgress !== 'function') return; try { await jb.setProgress(progressOf()); } catch (_) { /* 进度写不上不阻断 */ } };
    const bump = () => { const now = Date.now(); if (now - last > 800) { last = now; void flush(); } else if (!pendingFlush) { pendingFlush = setTimeout(() => { pendingFlush = null; last = Date.now(); void flush(); }, 900); } };
    const saveCp = async () => {
      if (typeof jb?.setCheckpoint === 'function') {
        await jb.setCheckpoint({ done: [...doneSet], awaitingConfirm: [...awaitingConfirm], lessonCp: cp.lessonCp, fixNotes: cp.fixNotes });
      }
    };

    // 每一节给子 handler 一个"子单"：进度写到运行单的文字里，断点存在本节名下（不覆盖运行单自己的进度 / 断点）
    const childEvent = (ln) => ({
      __job: jb ? {
        id: jb.id, attempt: jb.attempt, checkpoint: (cp.lessonCp || {})[ln] || null,
        setProgress: async () => { bump(); },
        setCheckpoint: async (o) => { cp.lessonCp = { ...(cp.lessonCp || {}), [ln]: { ...((cp.lessonCp || {})[ln] || {}), ...(o || {}) } }; await saveCp(); },
        isCancelled: () => shouldStop(),
      } : undefined,
    });

    // 2026-09-29 课件参考闸门：登记后老师又切了模式 / 删了参考 → 整批不开工，事件里写明缺哪类（每节在 v2:generatePptPlan 还会再过一次同一闸门）
    if (stage === 'ppt') {
      const g = await checkPptReferenceGate(db, notebookId);
      if (!g.ok) {
        ev('finished', null, { status: 'blocked', code: g.code, missing: g.missing, error: g.error });
        return { success: false, code: g.code, error: g.error, data: { status: 'blocked', missing: g.missing, done: [...doneSet], failed: [], skipped: [] } };
      }
    }
    ev('started', null, { total: items.length, resumed: doneSet.size > 0, done: [...doneSet], fix: Boolean(payload.fix) });
    await flush();
    const concurrency = ['micro_intro','ppt'].includes(stage) ? 1 : Math.max(1, Math.min(LESSON_CONCURRENCY, Number(payload.concurrency) || 1));
    state = await scheduleBatch(items, {
      concurrency,
      hooks: {
        onState: (s) => { state = s; },
        isDone: (ln) => doneSet.has(Number(ln)),
        shouldStop,
        onEvent: (type, ln, p) => { ev(type, ln, p); bump(); },
        runItem: async (item) => {
          const ln = Number(item.lessonNumber);
          let recoveredLecture = stage === 'lecture' && Boolean(cp.lessonCp?.[ln]?.savedLessonId);
          if (!recoveredLecture && stage === 'lecture' && payload.selectedDrafts && Number(jb?.attempt) > 1) {
            const artifacts = await db.listArtifacts({ notebookId });
            const lecture = require('../../services/lecture-context.service').latestLecture(artifacts, ln);
            recoveredLecture = Number(jb?.id) > 0 && lecture?.metadata?.lectureDraftJobId === Number(jb.id);
          }
          if (payload.selectedDrafts && !recoveredLecture) {
            const check=await require('../../services/stage-selected-delivery.service').prepareSelectedDrafts(db,{
              notebookId,stage,selection:[{lessonNumber:ln,sourceVersion:item.sourceVersion}]});
            if (!check.items.length) return {ok:false,noRetry:true,error:check.skipped[0]?.reason || '本节版本已变化'};
          }
          let r;
          if (stage === 'design') {
            let lessonForm = null;
            try { lessonForm = buildDesign(ln); } catch (e) { return { ok: false, noRetry: true, error: e.message }; }
            if (!lessonForm || !lessonForm.topic) return { ok: false, noRetry: true, error: `进度表里找不到第 ${ln} 次课或缺主题` };
            r = await invokeHandler(spec.channel, { notebookId, courseName, lessonMeta: lessonForm });
          } else {
            const pl = { ...(item.payload || {}), notebookId, lessonNumber: ln };
            if (!pl.courseName || pl.courseName === '课程') pl.courseName = courseName;   // 页面有时拿不到课程名：用服务器上的真名
            r = await invokeHandlerWithEvent(spec.channel, childEvent(ln), pl);
          }
          const res = normalizeResult(r);
          if (res.ok) {
            doneSet.add(ln);
            if (res.awaitingConfirm) awaitingConfirm.add(ln);
            if (payload.fix && spec.fix && !r?.data?.kept &&
                !(stage === 'ppt' && res.awaitingConfirm)) {   // 保留成品及已通过质检的课件候选
              try { const fr = await invokeHandler(spec.fix, { notebookId, lessonNumber: ln }); if (stopsBatch(fr) || stopsBatch(fr?.data)) res.error = fr.error || fr.data.error; cp.fixNotes = { ...(cp.fixNotes || {}), [ln]: summarizeFix(fr) }; ev('fix', ln, { ok: !(fr && fr.success === false), note: cp.fixNotes[ln] }); }
              catch (e) { if (stopsBatch(e)) res.error = e.message; cp.fixNotes = { ...(cp.fixNotes || {}), [ln]: '先修异常：' + String(e && e.message || e).slice(0, 60) }; ev('fix', ln, { ok: false, error: e.message }); }
            }
            try { await saveCp(); } catch (_) { /* Child handlers recover saved content by job or artifact. */ }
          }
          return res;
        },
      },
    });
    if (pendingFlush) { clearTimeout(pendingFlush); pendingFlush = null; }
    await flush();
    const status = state.pausedReason ? 'paused' : state.aborted ? 'cancelled' : (state.failed.length ? 'done_with_failures' : 'done');
    ev('finished', null, { status: state.pausedReason ? 'paused' : state.aborted ? 'cancelled' : (state.failed.length ? 'done_with_notes' : 'done'), done: [...doneSet].length, failed: state.failed.length, pending: state.pending, pausedReason: state.pausedReason });
    return { success: true, data: { status, pausedReason: state.pausedReason, pending: state.pending, done: [...doneSet].sort((a, b) => a - b), awaitingConfirm: [...awaitingConfirm], failed: state.failed, skipped: state.skipped, aborted: state.aborted, fixNotes: cp.fixNotes || {} } };
  });
}

module.exports = { register, scheduleBatch, normalizeResult, summarizeFix, STAGE_SPEC, RUN_CHANNEL, RATE_LIMIT_RE, BASE_BACKOFF_MS, NORMAL_BACKOFF_MS, MAX_RETRIES };
