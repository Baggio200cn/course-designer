/**
 * course-flow.handlers.js — 课程会话（一门课 = 一个托管会话）· 2026-09-29 课程会话重构 B1：会话账本 + 状态机（无 UI、无 AI）
 *
 * 通道（经 _registry 注册，守 H2）：
 *   v2:courseFlowGet          只读 + 读时自愈（在跑却无活单 → 补登记恰好一张段单）
 *   v2:courseFlowOpen         新建或 bootstrap 接入现有课程：按产物落到等待态，绝不自动开跑
 *   v2:courseFlowIntakeCheck  开课检查（零 AI）：学校预设 / 学时三项（与目标直达 buildPlan 同一份缺项文案）/ 素材 / 参考三类 / 特殊要求
 *   v2:courseFlowAct          老师动作 {flowId, rev, action, args}：rev 对不上 REV_CONFLICT；非法 BAD_TRANSITION；守卫不过 GUARD_FAILED
 *   v2:courseFlowStep         Worker 专用：跑一段（B1 全是空段），段结束一个事务里推进 rev + 写状态 + 登记下一段
 *   v2:courseFlowTimeline     按 flow_id 读运行事件
 * 纪律：会话代码零 force 确认 / 零"知情跳过审核"（H10，门禁静态断言）；只经现有确认 handler 写 confirmed（B2 起）；
 *   会话通道不进 credit.CHANNEL_STAGE（子调用走已计量 handler，同一幂等键只扣一次）。
 * 桌面版 / JSON 账本：一律 code:'NO_SERVER_FLOW'（老师拍板⑩：桌面版不提供课程会话）。
 */
const machine = require('../../v2/course-flow-machine');
const segments = require('../../v2/course-flow-segments');
const flowStore = require('../../jobs/flow-store');
const runEvents = require('../../jobs/run-events');
const { hoursBlockers } = require('../../v2/intake-blockers');
const { checkPptReferenceGate } = require('../../services/ppt-reference-gate.service');
const ap = require('./autopath.handlers');

const { FlowError } = flowStore;

function need() {
  const ja = global.__yukeJobs && global.__yukeJobs.enabled ? global.__yukeJobs : null;
  if (!ja || typeof ja.tenant !== 'function' || !flowStore.enabled()) {
    throw new FlowError('NO_SERVER_FLOW', '课程会话需要服务器账本（Postgres + 任务台）；本环境（桌面版 / JSON 账本）不提供，请用高级模式');
  }
  return { ja, tenant: ja.tenant() };
}
function errOut(e) {
  const out = { success: false, code: (e && e.code) || 'ERROR', error: (e && e.message) || String(e) };
  if (e && e.guard) out.guard = e.guard;
  if (e && e.flow) out.data = { flow: e.flow };
  if (out.code === 'NO_SERVER_FLOW' || out.code === 'BAD_TRANSITION' || out.code === 'GUARD_FAILED' || out.code === 'REV_CONFLICT') out.noRetry = true;
  return out;
}
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const nbIdOf = (p) => { const n = Number(p && p.notebookId); return Number.isFinite(n) && n > 0 ? n : 0; };

function defaultPlan(args = {}) {
  return {
    v: 1,
    stages: machine.DEFAULT_STAGES.slice(),
    batchStages: machine.DEFAULT_BATCH_STAGES.slice(),
    maxReworkPerItem: machine.DEFAULT_MAX_REWORK,        // 老师拍板②
    withImages: args.withImages === true,                 // 老师拍板①：样章默认不配图（可勾选）
    intake: { noMaterials: args.noMaterials === true, specialRequirements: String(args.specialRequirements || '').slice(0, 2000) },
  };
}

// ── 开课检查（零 AI）──────────────────────────────────────────────────────────
async function intakeCheck(db, notebookId, { plan = null, args = {} } = {}) {
  const nb = await db.getNotebookById(notebookId);
  if (!nb) throw new FlowError('NOT_FOUND', '课程不存在');
  const rows = await ap.scheduleRows(db, notebookId);
  const scheduleDone = rows.length > 0;
  const designDone = scheduleDone ? new Set((await ap.confirmedByLesson(db, notebookId, 'design')).keys()) : null;
  const intake = { ...obj(plan && plan.intake), ...(args.noMaterials !== undefined ? { noMaterials: args.noMaterials === true } : {}), ...(args.specialRequirements !== undefined ? { specialRequirements: String(args.specialRequirements || '') } : {}) };
  const items = [];
  // ① 学校规范包 / 学校预设：只认老师显式点选过（school-preset.apply 写 schoolPresetId；规范包 C 批写 normPackRef）
  const presetOk = Boolean(String(nb.normPackRef || '').trim() || String(nb.schoolPresetId || '').trim());
  items.push({ key: 'normPack', label: '学校规范包 / 学校预设', ok: presetOk, missing: presetOk ? [] : ['还没选学校预设——到「备课资料 → 课程基本信息」点选本校预设（不替你猜学校口径）'] });
  // ② 学时三项 + 进度表缺学时的次课：与目标直达 buildPlan blockers 同一个函数（逐字同源）
  const hours = hoursBlockers({ notebook: nb, rows, designDone, needSchedule: !scheduleDone, needLessonHours: true });
  items.push({ key: 'hours', label: '总学时 / 每次课学时 / 每学时分钟数', ok: !hours.length, missing: hours });
  // ③ 素材：课程语境已确认，或老师显式勾选「无素材」
  const arts = (await db.listArtifacts({ notebookId })) || [];
  const ctxOk = arts.some((a) => a && a.type === 'course_context' && a.stage === 'material' && a.confirmed === true && a.status !== 'deleted');
  const matOk = ctxOk || intake.noMaterials === true;
  items.push({ key: 'materials', label: '课程素材', ok: matOk, noMaterials: intake.noMaterials === true, missing: matOk ? [] : ['素材还没确认——到「备课资料」上传并确认课程语境；确实没有素材请勾选「无素材」'] });
  // ④ 课件参考三类（非广纺织课程；与 v2:generatePptPlan 同一道闸）
  const gate = await checkPptReferenceGate(db, notebookId, { notebook: nb });
  items.push({ key: 'pptRefs', label: '课件参考三类', ok: gate.ok, mode: gate.mode, missing: gate.ok ? [] : [gate.error] });
  // ⑤ 特殊要求：可选
  items.push({ key: 'special', label: '特殊要求（可选）', ok: true, optional: true, value: String(intake.specialRequirements || '') });
  const missing = items.filter((i) => !i.ok).reduce((a, i) => a.concat(i.missing), []);
  return { ok: missing.length === 0, items, missing, scheduleDone };
}

// ── bootstrap：现有课程按产物映射到等待态（activity 恒为 null）────────────────────
async function bootstrap(db, notebookId, plan, args) {
  const check = await intakeCheck(db, notebookId, { plan, args });
  const intakeState = { status: 'intake', requiredAction: check.ok ? { kind: 'submit_intake', items: [] } : { kind: 'intake_missing', items: check.missing }, sampleLesson: null, reason: '新课 / 蓝图没铺完 → 开课信息' };
  const rows = await ap.scheduleRows(db, notebookId);
  if (!rows.length) return intakeState;
  const lessons = rows.map((r) => Number(r.session));
  const by = {};
  for (const st of plan.stages) by[st] = await ap.confirmedByLesson(db, notebookId, st);
  if (!by.design || !lessons.every((ln) => by.design.has(ln))) return intakeState;
  const complete = lessons.filter((ln) => plan.stages.every((st) => by[st] && by[st].has(ln)));
  const picked = Number(args.sampleLesson) > 0 ? Number(args.sampleLesson) : null;
  if (complete.length === lessons.length) return { status: 'acceptance', requiredAction: { kind: 'accept', items: [] }, sampleLesson: picked || complete[0] || null, reason: '每节 6 件都已确认 → 验收' };
  if (complete.length) { const s = picked && complete.includes(picked) ? picked : complete[0]; return { status: 'sample_review', requiredAction: { kind: 'review_sample', items: [] }, sampleLesson: s, reason: `第 ${s} 节 6 件已齐 → 样章待审` }; }
  return { status: 'blueprint_pending', requiredAction: { kind: 'confirm_blueprint', items: [] }, sampleLesson: picked, reason: '进度表与每节设计已确认 → 蓝图待确认' };
}

// ── 事实守卫（读库，零 AI）。B1：验收两项是保守近似（确认 + 未脏 + 已复核），B2 接 batch-review.reviewStage 红黄绿 ──
async function estimateFor(tenant, flow, lessons, stages) {
  const m = global.__yukeMeter;
  if (m && typeof m.estimateFlow === 'function') return m.estimateFlow(tenant, flow.notebookId, lessons, stages);
  return { ok: true, metered: false, need: 0 };
}
const artOk = (a) => Boolean(a) && !a.dirty && !(a.metadata && a.metadata.autoPath && a.metadata.autoPath.pendingConfirm);
async function computeFacts(db, tenant, flow, action, args) {
  const f = {};
  const nbId = flow.notebookId;
  const plan = flow.plan || defaultPlan();
  const stages = Array.isArray(plan.stages) ? plan.stages : machine.DEFAULT_STAGES.slice();
  if (action === 'submitIntake') f.intakeOk = (await intakeCheck(db, nbId, { plan, args })).ok;
  if (action === 'confirmBlueprint') {
    const rows = await ap.scheduleRows(db, nbId);
    const d = await ap.confirmedByLesson(db, nbId, 'design');
    f.blueprintReady = rows.length > 0 && rows.every((r) => d.has(Number(r.session)));
  }
  if (action === 'approveSample') {
    const ln = Number(flow.sampleLesson);
    const maps = {}; for (const st of stages) maps[st] = await ap.confirmedByLesson(db, nbId, st);
    f.sampleComplete = ln > 0 && stages.every((st) => maps[st].has(ln));
    f.failuresHandled = f.sampleComplete && stages.every((st) => artOk(maps[st].get(ln)));
    const rows = await ap.scheduleRows(db, nbId);
    const est = await estimateFor(tenant, flow, rows.map((r) => Number(r.session)).filter((n) => n !== ln), machine.batchStagesOf(flow));
    f.creditEnough = Boolean(est && est.ok);
    f._estimate = est;
  }
  if (action === 'acceptItems') {
    const items = (Array.isArray(args.items) ? args.items : []).map((x) => ({ ln: Number(x && x.lessonNumber), st: String((x && x.stage) || '') })).filter((x) => x.ln > 0 && stages.includes(x.st));
    const maps = {}; for (const st of stages) maps[st] = await ap.confirmedByLesson(db, nbId, st);
    f.selectedNoRed = items.length > 0 && items.every((x) => artOk(maps[x.st].get(x.ln)));
  }
  if (action === 'finish') {
    const rows = await ap.scheduleRows(db, nbId);
    const maps = {}; for (const st of stages) maps[st] = await ap.confirmedByLesson(db, nbId, st);
    f.allReviewedNoRed = rows.length > 0 && rows.every((r) => stages.every((st) => {
      const a = maps[st].get(Number(r.session));
      return artOk(a) && !(a.metadata && a.metadata.autoPath && a.metadata.autoPath.reviewed !== true);
    }));
  }
  return f;
}
function extraPatchFor(flow, action, args) {
  const out = {};
  if (action === 'submitIntake' && (args.noMaterials !== undefined || args.specialRequirements !== undefined)) {
    const plan = { ...(flow.plan || defaultPlan()) };
    plan.intake = { ...obj(plan.intake), ...(args.noMaterials !== undefined ? { noMaterials: args.noMaterials === true } : {}), ...(args.specialRequirements !== undefined ? { specialRequirements: String(args.specialRequirements || '').slice(0, 2000) } : {}) };
    out.plan = plan;
  }
  if (action === 'confirmBlueprint' && Number(args.sampleLesson) > 0) out.sampleLesson = Number(args.sampleLesson);
  return out;
}
/** 手动批量 / 目标直达还在跑 → 会话不登记段单（与 batch-run / autopath 里的托管守卫互为两面） */
async function manualRunLive(ja, notebookId) {
  const b = await ja.latest({ notebookId, channel: 'v2:batchRun', live: true });
  if (b) return { id: b.id, channel: 'v2:batchRun', stage: b.scope && b.scope.stage };
  const a = await ja.latest({ notebookId, channel: 'v2:autoPathRun', live: true });
  if (a) return { id: a.id, channel: 'v2:autoPathRun' };
  return null;
}
const EXECUTED_EFFECTS = new Set(['cancelSegments', 'enqueueSegment']);

function register(ipcMain, getDeps) {
  ipcMain.handle('v2:courseFlowGet', async (event, payload = {}) => {
    try {
      const { tenant } = need();
      const flowId = Number(payload.flowId) || 0;
      const notebookId = nbIdOf(payload);
      if (!flowId && !notebookId) return { success: false, code: 'BAD_REQUEST', error: '缺 flowId / notebookId' };
      let flow = flowId ? await flowStore.get(flowId, tenant) : await flowStore.latest(tenant, notebookId);
      if (!flow) return { success: true, data: { flow: null } };
      let healed = null;
      if (flow.activity && machine.HOSTING_STATES.includes(flow.status)) {
        const h = await flowStore.heal(tenant, flow.id);
        if (h.healed) {
          healed = { action: h.action, jobId: h.job ? h.job.id : null, reason: h.reason || '' };
          flow = h.flow;
          await flowStore.logEvent({ tenant, flowId: flow.id, notebookId: flow.notebookId, type: 'flow.heal', payload: { by: 'read', ...healed } });
        }
      }
      const jobs = await flowStore.liveJobs(tenant, flow.id);
      return { success: true, data: { flow, statusLabel: machine.STATUS_LABEL[flow.status] || flow.status, allowed: machine.allowedEvents(flow), liveJobs: jobs.map((j) => ({ id: j.id, status: j.status })), healed } };
    } catch (e) { return errOut(e); }
  });

  ipcMain.handle('v2:courseFlowOpen', async (event, payload = {}) => {
    try {
      const { tenant } = need();
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, code: 'BAD_REQUEST', error: 'notebookId 无效' };
      const { db } = getDeps();
      if (!db) throw new Error('Database not initialized');
      if (!(await db.getNotebookById(notebookId))) return { success: false, code: 'NOT_FOUND', error: '课程不存在' };
      const live = await flowStore.getLive(tenant, notebookId);
      if (live) return { success: true, data: { flow: live, reused: true, allowed: machine.allowedEvents(live) } };
      const args = obj(payload.args);
      const plan = defaultPlan(args);
      const b = await bootstrap(db, notebookId, plan, args);
      const { flow, reused } = await flowStore.create({ tenant, notebookId, status: b.status, requiredAction: b.requiredAction, plan, sampleLesson: b.sampleLesson });
      if (!reused) await flowStore.logEvent({ tenant, flowId: flow.id, notebookId, type: 'flow.open', payload: { status: flow.status, reason: b.reason } });
      return { success: true, data: { flow, reused, bootstrap: b.reason, allowed: machine.allowedEvents(flow) } };
    } catch (e) { return errOut(e); }
  });

  ipcMain.handle('v2:courseFlowIntakeCheck', async (event, payload = {}) => {
    try {
      const { tenant } = need();
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, code: 'BAD_REQUEST', error: 'notebookId 无效' };
      const { db } = getDeps();
      if (!db) throw new Error('Database not initialized');
      const flow = Number(payload.flowId) > 0 ? await flowStore.get(Number(payload.flowId), tenant) : await flowStore.getLive(tenant, notebookId);
      return { success: true, data: await intakeCheck(db, notebookId, { plan: flow && flow.notebookId === notebookId ? flow.plan : null, args: obj(payload.args) }) };
    } catch (e) { return errOut(e); }
  });

  ipcMain.handle('v2:courseFlowAct', async (event, payload = {}) => {
    try {
      const { ja, tenant } = need();
      const flowId = Number(payload.flowId);
      const action = String(payload.action || '');
      const args = obj(payload.args);
      if (!machine.TEACHER_EVENTS.includes(action)) return errOut(new FlowError('BAD_TRANSITION', `不支持的动作：${action || '（空）'}`));
      if (!Number.isInteger(Number(payload.rev)) || payload.rev === null || payload.rev === '') return { success: false, code: 'BAD_REQUEST', error: '缺 rev（乐观锁）' };
      const rev = Number(payload.rev);
      const flow = await flowStore.get(flowId, tenant);
      if (!flow) return { success: false, code: 'NOT_FOUND', error: '会话不存在（或不属于本账号）' };
      if (flow.rev !== rev) return errOut(new FlowError('REV_CONFLICT', '会话已被别处更新，请刷新后再操作', { flow }));
      const { db } = getDeps();
      const facts = await computeFacts(db, tenant, flow, action, args);
      const preview = machine.transition(flow, action, facts, args);
      if (!preview.ok) return errOut(new FlowError(preview.code, preview.error, { guard: preview.guard, flow }));
      if (preview.newActivity) {
        const m = await manualRunLive(ja, flow.notebookId);
        if (m) return { success: false, code: 'MANUAL_RUN_LIVE', noRetry: true, error: `这门课有一个手动${m.channel === 'v2:batchRun' ? '批量' : '目标直达'}任务（#${m.id}）还在跑，会话先不开段；等它结束或先停掉`, data: { flow, run: m } };
      }
      const { _estimate, ...factsOnly } = facts;
      const out = await flowStore.applyTransition({ tenant, flowId, event: action, facts: factsOnly, args, expectedRev: rev, extraPatch: extraPatchFor(flow, action, args) });
      const deferred = out.transition.effects.filter((e) => !EXECUTED_EFFECTS.has(e.kind)).map((e) => e.kind);
      await flowStore.logEvent({ tenant, flowId, notebookId: flow.notebookId, type: 'flow.act', payload: { action, rule: out.transition.rule, from: out.transition.from, to: out.transition.to, jobId: out.job ? out.job.id : null, cancelled: out.cancelled, deferred } });
      return { success: true, data: { flow: out.flow, transition: { rule: out.transition.rule, from: out.transition.from, to: out.transition.to }, job: out.job ? { id: out.job.id, status: out.job.status } : null, cancelled: out.cancelled, deferredEffects: deferred, allowed: machine.allowedEvents(out.flow), ...(_estimate ? { estimate: _estimate } : {}) } };
    } catch (e) { return errOut(e); }
  });

  // Worker 专用：前端直调（没有 __job）一律拒；段单归属以 flow.activity.jobId 为准（别人投的同通道单跑不动会话）
  ipcMain.handle('v2:courseFlowStep', async (event, payload = {}) => {
    const jb = event && event.__job;
    if (!jb) return { success: false, code: 'WORKER_ONLY', noRetry: true, error: 'v2:courseFlowStep 只由 Worker 领段单执行' };
    let tenant;
    try { ({ tenant } = need()); } catch (e) { return errOut(e); }
    const flowId = Number(payload.flowId);
    const flow = await flowStore.get(flowId, tenant);
    if (!flow) return { success: false, code: 'NOT_FOUND', noRetry: true, error: '会话不存在' };
    const act = flow.activity;
    const log = (type, p) => flowStore.logEvent({ tenant, flowId, notebookId: flow.notebookId, type, payload: { segment: act ? act.kind : null, stage: act ? act.stage || null : null, ...(p || {}) }, runId: jb.id, jobId: jb.id });
    if (!act || Number(act.jobId) !== Number(jb.id)) { await log('segment.stale', { status: flow.status }); return { success: true, data: { stale: true, status: flow.status } }; }
    await log('segment.start', { attempt: jb.attempt, resumedFrom: (jb.checkpoint && Array.isArray(jb.checkpoint.done)) ? jb.checkpoint.done.length : 0 });
    const sctx = {
      flow, activity: act, kind: act.kind, stage: act.stage || null, checkpoint: jb.checkpoint || {},
      setCheckpoint: (p) => (typeof jb.setCheckpoint === 'function' ? jb.setCheckpoint(p) : Promise.resolve(null)),
      isCancelled: () => Boolean(typeof jb.isCancelled === 'function' && jb.isCancelled()),
      setProgress: (p) => (typeof jb.setProgress === 'function' ? jb.setProgress(p) : Promise.resolve()),
      log,
    };
    let res;
    try { res = await segments.runSegment(act.kind, sctx); } catch (e) { await log('segment.error', { attempt: jb.attempt, error: String(e && e.message || e).slice(0, 300) }); throw e; }   // 抛 → Worker 退避重试，断点带回
    if (sctx.isCancelled()) { await log('segment.cancelled'); return { success: true, data: { cancelled: true } }; }
    const ev = res && res.ok ? 'segmentDone' : 'segmentFailed';
    try {
      const out = await flowStore.applyTransition({ tenant, flowId, event: ev, ownerJobId: jb.id, args: { error: res && res.error } });
      await log(ev === 'segmentDone' ? 'segment.done' : 'segment.fail', { to: out.flow.status, nextJobId: out.job ? out.job.id : null, summary: (res && res.summary) || '', error: (res && res.error) || '' });
      return { success: ev === 'segmentDone', data: { status: out.flow.status, rev: out.flow.rev, nextJobId: out.job ? out.job.id : null }, ...(ev === 'segmentFailed' ? { error: (res && res.error) || '段失败' } : {}) };
    } catch (e) {
      if (e && e.code === 'STALE_SEGMENT') { await log('segment.stale', { at: 'finish' }); return { success: true, data: { stale: true } }; }
      throw e;
    }
  });

  ipcMain.handle('v2:courseFlowTimeline', async (event, payload = {}) => {
    try {
      const { tenant } = need();
      const flow = await flowStore.get(Number(payload.flowId), tenant);
      if (!flow) return { success: false, code: 'NOT_FOUND', error: '会话不存在（或不属于本账号）' };
      return { success: true, data: { flowId: flow.id, events: await runEvents.listByFlow(flow.id, tenant, { afterSeq: Number(payload.afterSeq) || 0, limit: Number(payload.limit) || 500 }) } };
    } catch (e) { return errOut(e); }
  });
}

module.exports = { register, intakeCheck, bootstrap, computeFacts, defaultPlan };
