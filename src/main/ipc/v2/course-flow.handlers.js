/**
 * course-flow.handlers.js — 课程会话（一门课 = 一个托管会话）· 2026-09-29 课程会话重构 B1：会话账本 + 状态机；B2：编排段 + 副作用落地
 *
 * 通道（经 _registry 注册，守 H2）：
 *   v2:courseFlowGet          只读 + 读时自愈（在跑却无活单 → 补登记恰好一张段单）
 *   v2:courseFlowOpen         新建或 bootstrap 接入现有课程：按产物落到等待态，绝不自动开跑
 *   v2:courseFlowIntakeCheck  开课检查（零 AI）：学校预设 / 学时三项（与目标直达 buildPlan 同一份缺项文案）/ 素材 / 参考三类 / 特殊要求
 *   v2:courseFlowAct          老师动作 {flowId, rev, action, args}：rev 对不上 REV_CONFLICT；非法 BAD_TRANSITION；守卫不过 GUARD_FAILED
 *   v2:courseFlowStep         Worker 专用：跑一段（B2 业务体见 v2/course-flow-segments），段结束一个事务里推进 rev + 写状态（含快照 / outcome）+ 登记下一段
 * B2 副作用（状态机 effects）全部执行：markReviewed（v2:autoPathMarkReviewed，只翻 reviewed）/ snapshotSample / computeOutcome（batch-review 红黄绿）/
 *   proposePrefs · recordPreference（老师原话记进 flow.segments.prefsLog；D1 起同时写成本课程的 proposed 偏好 + 反馈台账一行，见 proposeFlowPrefs）/
 *   unlockReport（报告闸按 hasUnreviewedAutoPath 自然解锁，这里只回报）。
 *   v2:courseFlowTimeline     按 flow_id 读运行事件
 * 纪律：会话代码零 force 确认 / 零"知情跳过审核"（H10，门禁静态断言）；只经现有确认 handler 写 confirmed（B2 起）；
 *   会话通道不进 credit.CHANNEL_STAGE（子调用走已计量 handler，同一幂等键只扣一次）。
 * 桌面版 / JSON 账本：一律 code:'NO_SERVER_FLOW'（老师拍板⑩：桌面版不提供课程会话）。
 */
const machine = require('../../v2/course-flow-machine');
const segments = require('../../v2/course-flow-segments');
const flowStore = require('../../jobs/flow-store');
const runEvents = require('../../jobs/run-events');
const { hoursBlockers, homeworkBlockers } = require('../../v2/intake-blockers');
const { pilotOf } = require('../../v2/flow-pilot');
const { checkPptReferenceGate } = require('../../services/ppt-reference-gate.service');
const ap = require('./autopath.handlers');
const outcomeLib = require('../../v2/course-flow-outcome');
const prefsSvc = require('../../services/teacher-prefs.service');
const feedback = require('../../services/teacher-feedback-store.service');
const { invokeHandler } = require('../_invoke');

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
  // ① 学校规范包 / 学校预设：只认老师显式点选过（school-preset.apply 写 schoolPresetId；规范包 v2:normPackApply 写 normPackRef={id,version}）
  const packRef = nb.normPackRef && typeof nb.normPackRef === 'object' ? String(nb.normPackRef.id || '').trim() : String(nb.normPackRef || '').trim();
  const presetOk = Boolean(packRef || String(nb.schoolPresetId || '').trim());
  items.push({ key: 'normPack', label: '学校规范包 / 学校预设', ok: presetOk, packId: packRef || null, missing: presetOk ? [] : ['还没选学校规范包——在下面点选本校规范包（或到「备课资料 → 课程基本信息」选学校预设；不替你猜学校口径）'] });
  // ② 学时三项 + 进度表缺学时的次课：与目标直达 buildPlan blockers 同一个函数（逐字同源）
  const hours = hoursBlockers({ notebook: nb, rows, designDone, needSchedule: !scheduleDone, needLessonHours: true });
  items.push({ key: 'hours', label: '总学时 / 每次课学时 / 每学时分钟数', ok: !hours.length, missing: hours });
  // ③ 素材：课程语境已确认，或老师显式勾选「无素材」
  const arts = (await db.listArtifacts({ notebookId })) || [];
  const ctxOk = arts.some((a) => a && a.type === 'course_context' && a.stage === 'material' && a.confirmed === true && a.status !== 'deleted');
  const matOk = ctxOk || intake.noMaterials === true;
  items.push({ key: 'materials', label: '课程素材', ok: matOk, noMaterials: intake.noMaterials === true, missing: matOk ? [] : ['素材还没确认——到「备课资料」上传并确认课程语境；确实没有素材请勾选「无素材」'] });
  // ④ 课件参考三类（非广纺织课程；与 v2:generatePptPlan 同一道闸）。
  //   B3（2026-09-29）改为「待补项」不拦开课：参考区（课程 → 课件参考）要等第一节教学设计确认、课件环节解锁后才能进，
  //   开课就拦 = 新课永远过不了开课（死锁）。真正的闸在样章课件前（段失败 → required_action=fix_refs，给「去补课件参考」直达）。
  const gate = await checkPptReferenceGate(db, notebookId, { notebook: nb });
  items.push({ key: 'pptRefs', label: '课件参考三类', ok: gate.ok, blocking: false, mode: gate.mode, missing: gate.ok ? [] : [gate.error], hint: gate.ok ? '' : '生成样章课件前要补齐（蓝图确认前可先去「课程 → 课件参考」补）' });
  // ⑤ 进度表「作业次数」（B3：老师拍板⑦之后缺了样章作业必挡，提前按节列出；待补项，不拦开课——进度表还没生成时查不了）
  const hw = homeworkBlockers(rows);
  items.push({ key: 'homework', label: '进度表「作业次数」', ok: !hw.length, blocking: false, missing: hw, hint: hw.length ? '到「课程 → 教学进度表」每节填上作业次数（1–6）' : (scheduleDone ? '' : '进度表生成后再查') });
  // ⑥ 特殊要求：可选
  items.push({ key: 'special', label: '特殊要求（可选）', ok: true, optional: true, value: String(intake.specialRequirements || '') });
  const missing = items.filter((i) => !i.ok && i.blocking !== false).reduce((a, i) => a.concat(i.missing), []);
  const todo = items.filter((i) => !i.ok && i.blocking === false).reduce((a, i) => a.concat(i.missing), []);
  return { ok: missing.length === 0, items, missing, todo, scheduleDone };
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

// ── 事实守卫（读库，零 AI）。B2：样章不通过 / 验收红黄绿都按 batch-review.reviewStage（经 v2:reviewStageBatch）算 outcome ──
async function estimateFor(tenant, flow, lessons, stages) {
  const m = global.__yukeMeter;
  if (m && typeof m.estimateFlow === 'function') return m.estimateFlow(tenant, flow.notebookId, lessons, stages);
  return { ok: true, metered: false, need: 0 };
}
const itemKeys = (args) => (Array.isArray(args && args.items) ? args.items : []).map((x) => (typeof x === 'string' ? x : outcomeLib.keyOf(Number(x && x.lessonNumber), String((x && x.stage) || ''))));
async function computeFacts(db, tenant, flow, action, args) {
  const f = {};
  const nbId = flow.notebookId;
  const plan = flow.plan || defaultPlan();
  const stages = Array.isArray(plan.stages) ? plan.stages : machine.DEFAULT_STAGES.slice();
  if (action === 'submitIntake') { const ic = await intakeCheck(db, nbId, { plan, args }); f.intakeOk = ic.ok; f._intake = ic; }
  if (action === 'confirmBlueprint') {
    const rows = await ap.scheduleRows(db, nbId);
    const d = await ap.confirmedByLesson(db, nbId, 'design');
    f.blueprintReady = rows.length > 0 && rows.every((r) => d.has(Number(r.session)));
  }
  if (action === 'approveSample') {
    const ln = Number(flow.sampleLesson);
    const maps = {}; for (const st of stages) maps[st] = await ap.confirmedByLesson(db, nbId, st);
    f.sampleComplete = ln > 0 && stages.every((st) => maps[st].has(ln));
    const oc = f.sampleComplete ? await segments.computeOutcome(db, flow) : null;
    f.failuresHandled = Boolean(oc) && stages.every((st) => { const c = oc.cells[outcomeLib.keyOf(ln, st)]; return c && c.color !== 'red'; });
    f._sampleRed = oc ? stages.map((st) => oc.cells[outcomeLib.keyOf(ln, st)]).filter((c) => c && c.color === 'red').map((c) => ({ lessonNumber: c.lessonNumber, stage: c.stage, reason: c.reasons.join('；') })) : [];
    const rows = await ap.scheduleRows(db, nbId);
    const est = await estimateFor(tenant, flow, rows.map((r) => Number(r.session)).filter((n) => n !== ln), machine.batchStagesOf(flow));
    f.creditEnough = Boolean(est && est.ok);
    f._estimate = est;
  }
  if (action === 'acceptItems' || action === 'finish') {
    const oc = await segments.computeOutcome(db, flow);
    if (action === 'acceptItems') f.selectedNoRed = outcomeLib.selectionHasNoRed(oc, itemKeys(args));
    else f.allReviewedNoRed = outcomeLib.finishable(oc);
    f._outcome = oc;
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
  if (action === 'reviseBlueprint') out.activityArgs = { text: String(args.text || '').slice(0, 1000), lessonNumbers: (Array.isArray(args.lessonNumbers) ? args.lessonNumbers : (args.lessonNumber ? [args.lessonNumber] : [])).map(Number).filter((n) => n > 0) };
  if (action === 'steer') out.activityArgs = { item: String(args.item || ''), text: String(args.text || '').slice(0, 1000) };
  // proposePrefs / recordPreference（D 批前只记录）：老师原话记进 flow.segments.prefsLog，不写任何偏好、不影响生成
  const said = String(args.reason || args.text || '').trim();
  if ((action === 'approveSample' || action === 'steer') && said) {
    const segs = { ...(flow.segments || {}) };
    const scope = args.scope === 'course' ? 'course' : 'lesson';   // B3 SteerBox「仅这节 / 全课」——D 批前只记录，不影响生成
    segs.prefsLog = [...(Array.isArray(segs.prefsLog) ? segs.prefsLog : []), { at: new Date().toISOString(), action, item: action === 'steer' ? String(args.item || '') : null, scope, reasons: (Array.isArray(args.reasons) ? args.reasons : []).map(String).slice(0, 6), text: said.slice(0, 1000), status: 'recorded' }].slice(-100);
    out.segments = segs;
  }
  return out;
}
/** steer 参数校验（B2 只支持：该节该件无文字重做；教学设计带文字重做）。不合法 → 错误文案；合法 → null */
function steerProblem(flow, args) {
  const it = outcomeLib.parseKey(args && args.item);
  const stages = (flow.plan && Array.isArray(flow.plan.stages)) ? flow.plan.stages : machine.DEFAULT_STAGES;
  if (!it || !stages.includes(it.stage)) return '没指明要重做哪一件（item 形如 L3:ppt）';
  if (String((args && args.text) || '').trim() && it.stage !== 'design') return '课程会话这一版只支持「重做该节该件（不带文字）」和「教学设计带文字重做」；其它件要按意见改，请到高级模式手改';
  if (flow.status === 'sample_review' && it.lessonNumber !== Number(flow.sampleLesson)) return `样章阶段只能重做样章第 ${flow.sampleLesson} 节的件`;
  return null;
}
const REWORK_LIMIT_TEXT = '重做次数已达上限，请到高级模式手改';
/**
 * D1（2026-09-30）：样章通过的理由 / 一句话改 → 本课程的偏好**提议**（proposed，不注入；老师在偏好面板「采纳」才生效）+ 反馈台账一行。
 *   来源：样章通过 = sample_edit（全部环节、全课）；样章阶段的一句话改 = sample_reject；验收阶段 = steer。
 *   一句话改：环节 = 该件的环节；「仅这节」→ lessonScope=[该节]，「全课」→ 不限节。勾的原因按确定性映射表转规范句（零 AI），老师原话另成一条。
 *   老师原话优先取 args.note（SteerBox 单独传的那句话）；旧前端没有 note 时退回 reason / text。
 * 在转移落库之后调用；失败只告警，不影响会话。
 */
async function proposeFlowPrefs(db, tenant, flow, action, args) {
  const reasons = (Array.isArray(args.reasons) ? args.reasons : []).map(String).slice(0, 6);
  const own = String(args.note !== undefined ? args.note : (args.reason || args.text || '')).trim();
  if (!own && !reasons.length) return null;
  let stage = null; let lessonNumber = null; let lessonScope = null;
  if (action === 'steer') {
    const it = outcomeLib.parseKey(args.item);
    if (it) { stage = it.stage; lessonNumber = it.lessonNumber; }
    if (args.scope !== 'course' && lessonNumber) lessonScope = [lessonNumber];
  }
  const kind = action === 'approveSample' ? 'sample_edit' : (flow.status === 'sample_review' ? 'sample_reject' : 'steer');
  const at = new Date().toISOString();
  const inputs = prefsSvc.rejectReasonPrefs({ reasons, note: own, stage, lessonNumber, artifactId: null, kind, lessonScope, at });
  const r = await prefsSvc.proposeMany(db, flow.notebookId, inputs, { now: at });
  try {
    await feedback.record(action === 'approveSample' ? 'sample_edit' : 'steer', { notebookId: flow.notebookId, lessonNumber, stage, reasons, text: own, meta: { flowId: flow.id, action, item: args.item || null, scope: args.scope || null, prefKind: kind }, at }, { tenant });
  } catch (e) { console.warn('[course-flow] 反馈台账写入失败（偏好提议已写）：' + e.message); }
  return { added: r.added, merged: r.merged, ids: r.items.map((x) => x.id) };
}
/** 手动批量 / 目标直达还在跑 → 会话不登记段单（与 batch-run / autopath 里的托管守卫互为两面） */
async function manualRunLive(ja, notebookId) {
  const b = await ja.latest({ notebookId, channel: 'v2:batchRun', live: true });
  if (b) return { id: b.id, channel: 'v2:batchRun', stage: b.scope && b.scope.stage };
  const a = await ja.latest({ notebookId, channel: 'v2:autoPathRun', live: true });
  if (a) return { id: a.id, channel: 'v2:autoPathRun' };
  return null;
}
const EXECUTED_EFFECTS = new Set(['cancelSegments', 'enqueueSegment', 'markReviewed', 'snapshotSample', 'computeOutcome', 'proposePrefs', 'recordPreference', 'unlockReport']);
const segLog = (flow, entry) => { const segs = { ...(flow.segments || {}) }; segs.log = [...(Array.isArray(segs.log) ? segs.log : []), { at: new Date().toISOString(), ...entry }].slice(-60); return segs; };

function register(ipcMain, getDeps) {
  ipcMain.handle('v2:courseFlowGet', async (event, payload = {}) => {
    try {
      const { tenant } = need();
      const pilot = pilotOf(tenant);   // B3：前端入口按服务器结论显示，不硬编码白名单
      const flowId = Number(payload.flowId) || 0;
      const notebookId = nbIdOf(payload);
      if (!flowId && !notebookId) {
        if (payload.pilot === true) return { success: true, data: { flow: null, pilot } };
        return { success: false, code: 'BAD_REQUEST', error: '缺 flowId / notebookId' };
      }
      let flow = flowId ? await flowStore.get(flowId, tenant) : await flowStore.latest(tenant, notebookId);
      if (!flow) return { success: true, data: { flow: null, pilot } };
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
      // B3：样章待审时顺带回整课预估（「样章通过 → 开始批量（预计 X Credit）」），与 approveSample 的 creditEnough 守卫同一个 estimateFlow
      let estimate = null;
      if (payload.withEstimate === true && flow.status === 'sample_review') {
        try {
          const { db } = getDeps();
          const rows = await ap.scheduleRows(db, flow.notebookId);
          estimate = await estimateFor(tenant, flow, rows.map((r) => Number(r.session)).filter((n) => n !== Number(flow.sampleLesson)), machine.batchStagesOf(flow));
        } catch (e) { estimate = { ok: true, metered: false, need: 0, error: e.message }; }
      }
      return { success: true, data: { flow, statusLabel: machine.STATUS_LABEL[flow.status] || flow.status, allowed: machine.allowedEvents(flow), liveJobs: jobs.map((j) => ({ id: j.id, status: j.status })), healed, pilot, ...(estimate ? { estimate } : {}) } };
    } catch (e) { return errOut(e); }
  });

  ipcMain.handle('v2:courseFlowOpen', async (event, payload = {}) => {
    try {
      const { tenant } = need();
      const notebookId = nbIdOf(payload);
      if (!notebookId) return { success: false, code: 'BAD_REQUEST', error: 'notebookId 无效' };
      const { db } = getDeps();
      if (!db) throw new Error('Database not initialized');
      const nbRow = await db.getNotebookById(notebookId);
      if (!nbRow) return { success: false, code: 'NOT_FOUND', error: '课程不存在' };
      // B3 试点：只有白名单租户能新开会话、把课程标成 flowMode='flow'（服务器判，不信前端）
      const pilot = pilotOf(tenant);
      if (!pilot.allowed) return { success: false, code: 'FLOW_NOT_PILOT', noRetry: true, error: pilot.reason };
      if (nbRow.flowMode !== 'flow') await db.updateNotebook(notebookId, { flowMode: 'flow' });
      const live = await flowStore.getLive(tenant, notebookId);
      if (live) return { success: true, data: { flow: live, reused: true, allowed: machine.allowedEvents(live) } };
      const args = obj(payload.args);
      const plan = defaultPlan(args);
      const b = await bootstrap(db, notebookId, plan, args);
      // B3：现有课程 bootstrap 直接落到验收 → 当场算一次 outcome（与 T11 同一个 computeOutcome），验收页才有红黄绿可看
      const outcome = b.status === 'acceptance' ? await segments.computeOutcome(db, { notebookId, plan, segments: {} }) : null;
      const { flow, reused } = await flowStore.create({ tenant, notebookId, status: b.status, requiredAction: b.requiredAction, plan, sampleLesson: b.sampleLesson, outcome });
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
      const args = { ...obj(payload.args) };
      if (!machine.TEACHER_EVENTS.includes(action)) return errOut(new FlowError('BAD_TRANSITION', `不支持的动作：${action || '（空）'}`));
      if (!Number.isInteger(Number(payload.rev)) || payload.rev === null || payload.rev === '') return { success: false, code: 'BAD_REQUEST', error: '缺 rev（乐观锁）' };
      const rev = Number(payload.rev);
      const flow = await flowStore.get(flowId, tenant);
      if (!flow) return { success: false, code: 'NOT_FOUND', error: '会话不存在（或不属于本账号）' };
      if (flow.rev !== rev) return errOut(new FlowError('REV_CONFLICT', '会话已被别处更新，请刷新后再操作', { flow }));
      const { db } = getDeps();
      // 样章节默认 = 进度表最小节次（从数据推出，老师可改）
      if (action === 'confirmBlueprint' && !(Number(args.sampleLesson) > 0) && !(Number(flow.sampleLesson) > 0)) {
        const rows = await ap.scheduleRows(db, flow.notebookId);
        if (rows.length) args.sampleLesson = Math.min(...rows.map((r) => Number(r.session)));
      }
      if (action === 'steer' && ['sample_review', 'acceptance'].includes(flow.status)) {
        const bad = steerProblem(flow, args);
        if (bad) return { success: false, code: 'BAD_REQUEST', noRetry: true, error: bad, data: { flow } };
      }
      const facts = await computeFacts(db, tenant, flow, action, args);
      const preview = machine.transition(flow, action, facts, args);
      if (!preview.ok) {
        const out = errOut(new FlowError(preview.code, preview.error, { guard: preview.guard, flow }));
        if (preview.guard === 'intakeOk' && facts._intake) { out.error = facts._intake.missing.join('；') || out.error; out.data = { ...(out.data || {}), missing: facts._intake.missing, items: facts._intake.items }; }
        if (preview.guard === 'underReworkLimit' && args.item) out.error = REWORK_LIMIT_TEXT;
        if (preview.guard === 'failuresHandled') out.data = { ...(out.data || {}), red: facts._sampleRed || [] };
        if ((preview.guard === 'selectedNoRed' || preview.guard === 'allReviewedNoRed') && facts._outcome) out.data = { ...(out.data || {}), red: facts._outcome.red, unreviewed: facts._outcome.unreviewed };
        if (preview.guard === 'creditEnough' && facts._estimate) {
          // 额度不够：把缺多少写进 required_action（credit_short），状态不动
          const est = facts._estimate;
          const ra = { kind: 'credit_short', items: [`跑完整课还需 ${est.need} Credit，学校当前剩余 ${Math.max(0, Number(est.remaining) || 0)} Credit——请联系学校管理员购买加油包后再点「样章通过」`], need: est.need, remaining: est.remaining };
          try { out.data = { ...(out.data || {}), flow: await flowStore.setRequiredAction({ tenant, flowId, expectedRev: rev, requiredAction: ra }), estimate: est }; } catch (e) { out.data = { ...(out.data || {}), estimate: est }; }
          out.code = 'CREDIT_SHORT';
          out.error = ra.items[0];
        }
        return out;
      }
      if (preview.newActivity) {
        const m = await manualRunLive(ja, flow.notebookId);
        if (m) return { success: false, code: 'MANUAL_RUN_LIVE', noRetry: true, error: `这门课有一个手动${m.channel === 'v2:batchRun' ? '批量' : '目标直达'}任务（#${m.id}）还在跑，会话先不开段；等它结束或先停掉`, data: { flow, run: m } };
      }
      const { _estimate, _intake, _outcome, _sampleRed, ...factsOnly } = facts;   // eslint-disable-line no-unused-vars
      const extraPatch = extraPatchFor(flow, action, args);
      const executed = [];
      // 逐件通过：先只翻 reviewed（v2:autoPathMarkReviewed，不翻 confirmed、不标下游脏），再重算 outcome，与转移同一事务落库
      // B3 拍板①：黄草稿（复核只有 warn、还没确认）先经该环节现有确认 handler 确认（segments.confirmDraft，不绕复核、零强制），确认不了的不翻 reviewed、如实回报
      const acceptFailures = [];
      if (action === 'acceptItems') {
        for (const k of itemKeys(args)) {
          const it = outcomeLib.parseKey(k);
          if (!it) continue;
          const cell = _outcome && _outcome.cells[k];
          if (cell && cell.pendingConfirm && cell.reviewArtifactId) {
            const c = await segments.confirmDraft(db, flow.notebookId, it.stage, cell.reviewArtifactId);
            if (!c.ok) { acceptFailures.push({ item: k, error: c.error }); continue; }
            if (!executed.includes('confirmDraft')) executed.push('confirmDraft');
          }
          await invokeHandler('v2:autoPathMarkReviewed', { notebookId: flow.notebookId, stage: it.stage, lessonNumber: it.lessonNumber });
        }
        executed.push('markReviewed');
      }
      if (preview.effects.some((e) => e.kind === 'computeOutcome')) { extraPatch.outcome = await segments.computeOutcome(db, flow); executed.push('computeOutcome'); }
      if (action === 'finish' && _outcome) extraPatch.outcome = _outcome;
      if (preview.effects.some((e) => e.kind === 'proposePrefs' || e.kind === 'recordPreference')) executed.push(action === 'steer' ? 'recordPreference' : 'proposePrefs');
      const out = await flowStore.applyTransition({ tenant, flowId, event: action, facts: factsOnly, args, expectedRev: rev, extraPatch });
      // 蓝图确认：进度表与全部设计只翻 reviewed（老师看过蓝图 = 复核过；不翻 confirmed、不走 confirmX，下游不标脏）
      if (action === 'confirmBlueprint') {
        for (const st of ['schedule', 'design']) await invokeHandler('v2:autoPathMarkReviewed', { notebookId: flow.notebookId, stage: st });
        executed.push('markReviewed');
      }
      let report = null;
      if (action === 'finish') {
        // unlockReport：报告闸（report.handlers → hasUnreviewedAutoPath）自然解锁；这里只如实回报还剩哪些环节有未复核的自动产物
        const pending = await ap.hasUnreviewedAutoPath(db, flow.notebookId);
        report = { unlocked: pending.length === 0, pendingStages: pending };
        executed.push('unlockReport');
      }
      const deferred = out.transition.effects.filter((e) => !EXECUTED_EFFECTS.has(e.kind)).map((e) => e.kind);
      await flowStore.logEvent({ tenant, flowId, notebookId: flow.notebookId, type: 'flow.act', payload: { action, rule: out.transition.rule, from: out.transition.from, to: out.transition.to, jobId: out.job ? out.job.id : null, cancelled: out.cancelled, executed, deferred } });
      let prefsProposed = null;
      if (action === 'approveSample' || action === 'steer') {
        try { prefsProposed = await proposeFlowPrefs(db, tenant, flow, action, args); } catch (e) { console.warn('[course-flow] 偏好提议写入失败：' + e.message); }
      }
      return { success: true, data: { flow: out.flow, ...(prefsProposed ? { prefsProposed } : {}), transition: { rule: out.transition.rule, from: out.transition.from, to: out.transition.to }, job: out.job ? { id: out.job.id, status: out.job.status } : null, cancelled: out.cancelled, executedEffects: executed, deferredEffects: deferred, allowed: machine.allowedEvents(out.flow), ...(_estimate ? { estimate: _estimate } : {}), ...(report ? { report } : {}), ...(acceptFailures.length ? { acceptFailures } : {}) } };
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
    const { db } = getDeps();
    const sctx = {
      db, job: jb, flow, activity: act, kind: act.kind, stage: act.stage || null, checkpoint: jb.checkpoint || {},
      setCheckpoint: (p) => (typeof jb.setCheckpoint === 'function' ? jb.setCheckpoint(p) : Promise.resolve(null)),
      isCancelled: () => Boolean(typeof jb.isCancelled === 'function' && jb.isCancelled()),
      setProgress: (p) => (typeof jb.setProgress === 'function' ? jb.setProgress(p) : Promise.resolve()),
      log,
    };
    let res;
    try { res = await segments.runSegment(act.kind, sctx); } catch (e) { await log('segment.error', { attempt: jb.attempt, error: String(e && e.message || e).slice(0, 300) }); throw e; }   // 抛 → Worker 退避重试，断点带回
    if (sctx.isCancelled()) { await log('segment.cancelled'); return { success: true, data: { cancelled: true } }; }
    const ev = res && res.ok ? 'segmentDone' : 'segmentFailed';
    // 段结束的副作用（snapshotSample / computeOutcome）先算好，与转移同一事务落库
    const rp = (res && res.patch) || {};
    const extraPatch = {};
    const entry = { kind: act.kind, stage: act.stage || null, jobId: jb.id, ok: ev === 'segmentDone', summary: String((res && (res.summary || res.error)) || '').slice(0, 300) };
    let segs = segLog(flow, entry);
    if (res && res.segmentsLog && res.segmentsLog.stage) segs = { ...segs, batch: { ...(segs.batch || {}), [res.segmentsLog.stage]: { ...res.segmentsLog, at: new Date().toISOString() } } };
    extraPatch.segments = segs;
    if (ev === 'segmentDone') {
      if (Array.isArray(rp.requiredActionItems)) extraPatch.requiredActionItems = rp.requiredActionItems;
      if (Number(rp.sampleLesson) > 0 && !(Number(flow.sampleLesson) > 0)) extraPatch.sampleLesson = Number(rp.sampleLesson);
      if (rp.sampleSnapshot) extraPatch.sampleSnapshot = rp.sampleSnapshot;
      const pv = machine.transition(flow, ev, {}, {});
      if (pv.ok) {
        const withSegs = { ...flow, segments: segs };
        if (pv.effects.some((e) => e.kind === 'snapshotSample')) extraPatch.sampleSnapshot = await segments.snapshotSample(db, withSegs);
        if (pv.effects.some((e) => e.kind === 'computeOutcome')) extraPatch.outcome = await segments.computeOutcome(db, withSegs);
      }
    } else if (rp.requiredAction) extraPatch.requiredAction = rp.requiredAction;   // 如参考闸门拦下 → fix_refs（列缺项）
    try {
      const out = await flowStore.applyTransition({ tenant, flowId, event: ev, ownerJobId: jb.id, args: { error: res && res.error }, extraPatch });
      await log(ev === 'segmentDone' ? 'segment.done' : 'segment.fail', { to: out.flow.status, nextJobId: out.job ? out.job.id : null, summary: (res && res.summary) || '', error: (res && res.error) || '', requiredAction: out.flow.requiredAction ? out.flow.requiredAction.kind : null });
      return { success: ev === 'segmentDone', data: { status: out.flow.status, rev: out.flow.rev, nextJobId: out.job ? out.job.id : null }, ...(ev === 'segmentFailed' ? { error: (res && res.error) || '段失败', noRetry: true } : {}) };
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
