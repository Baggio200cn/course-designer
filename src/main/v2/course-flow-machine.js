'use strict';
/**
 * course-flow-machine.js — 课程会话状态机（纯函数 · 2026-09-29 课程会话重构 B1）
 *
 * 方案 §2.2 的转移表逐行落成数据（TRANSITIONS），transition() 只做三件事：
 *   ① 找规则：status × event（段事件再按 activity.kind 匹配）——找不到 = BAD_TRANSITION；
 *   ② 过守卫：纯守卫看 flow/args 本身，事实守卫看调用方算好的 facts（读库在 handler 里做，这里零 IO）——不过 = GUARD_FAILED；
 *   ③ 出结果：patch（要写回 course_flows 的列）+ effects（副作用描述，由 flow-store / handler 执行）。
 * 不改入参、不读时钟（now 由调用方传）、不调 AI。可穷举测试（verify-course-flow）。
 *
 * 纪律（方案 §2.3 / H10 / H11）：会话不拥有产物；不通过件零 confirm；finish 守卫看"全部已复核且无红"，不看"流程跑完"。
 * activity = null 表示"等老师"（等待态不占 Worker 槽）；activity 非空 = 有一段在跑（一段一张 v2:courseFlowStep 单）。
 */

const STATES = Object.freeze(['intake', 'blueprint_pending', 'sample_running', 'sample_review', 'batch_running', 'acceptance', 'done', 'paused', 'failed', 'abandoned']);
const TERMINAL = Object.freeze(['done', 'abandoned']);   // 与 schema 的 course_flows_live 部分唯一索引一致
/** 会话"托管中"：同课手动批量 / 目标直达互斥（paused / failed / intake 让出给高级模式） */
const HOSTING_STATES = Object.freeze(['blueprint_pending', 'sample_running', 'sample_review', 'batch_running', 'acceptance']);
const TEACHER_EVENTS = Object.freeze(['submitIntake', 'reviseBlueprint', 'approveCourseBlueprint', 'reopenCourseBlueprint', 'openMaterialsWorkspace', 'returnToDesign', 'openAcceptance', 'confirmBlueprint', 'continueSample', 'steer', 'approveSample', 'backToBlueprint', 'pause', 'resume', 'abandon', 'reopen', 'acceptItems', 'finish']);
const INTERNAL_EVENTS = Object.freeze(['segmentDone', 'segmentFailed']);   // 只由段单（Worker）/ 自愈触发，v2:courseFlowAct 不接
const EVENTS = Object.freeze([...TEACHER_EVENTS, ...INTERNAL_EVENTS]);
const SEGMENT_KINDS = Object.freeze(['blueprint_gen', 'blueprint_revise', 'sample', 'batch', 'rework']);
const DEFAULT_STAGES = Object.freeze(['design', 'ppt', 'lecture', 'quiz', 'homework', 'video']);          // 样章 6 件
const DEFAULT_BATCH_STAGES = Object.freeze(['ppt', 'lecture', 'quiz', 'homework', 'video']);             // 设计在蓝图段已全课铺好
const DEFAULT_MAX_REWORK = 3;   // 老师拍板②：每件重做上限 3

const STATUS_LABEL = Object.freeze({
  intake: '开课信息', blueprint_pending: '课程蓝图待确认', sample_running: '正在制作所选课次', sample_review: '所选课次待审核', batch_running: '整课生成中',
  acceptance: '验收', done: '已完成', paused: '已暂停', failed: '中断', abandoned: '已放弃',
});

const batchStagesOf = (flow) => {
  const p = (flow && flow.plan) || {};
  return Array.isArray(p.batchStages) ? p.batchStages : DEFAULT_BATCH_STAGES.slice();
};
const stageIndexOf = (flow) => Number((flow && flow.cursor && flow.cursor.stageIndex) || 0);
const itemKeyOf = (args) => (args && args.item != null ? String(args.item) : '');
const maxReworkOf = (flow) => {
  const n = Number(flow && flow.plan && flow.plan.maxReworkPerItem);
  return n > 0 ? n : DEFAULT_MAX_REWORK;
};

// ── 守卫：pure = 只看 flow / args；fact = 调用方读库算好（true 才过）────────────────────
const GUARDS = {
  noSegment: { pure: (flow) => !flow.activity, msg: '有一段正在跑，等它结束或先暂停' },
  segmentActive: { pure: (flow) => Boolean(flow.activity), msg: '当前没有在跑的段，不需要暂停' },
  sampleLessonSet: { pure: (flow, args) => Number(flow.sampleLesson) > 0 || Number(args && args.sampleLesson) > 0, msg: '请先选择要制作的课次' },
  underReworkLimit: {
    pure: (flow, args) => { const k = itemKeyOf(args); if (!k) return false; return (Number((flow.reworkCounts || {})[k]) || 0) < maxReworkOf(flow); },
    msg: '这一件已达重做上限（或没指明要重做哪一件）',
  },
  planHasBatch: { pure: (flow) => batchStagesOf(flow).length > 0, msg: '会话计划里没有要批量生成的环节' },
  firstLessonOnly: { pure: flow => flow.plan?.firstLessonOnly === true, msg: '请在首课制作中继续。' },
  hasNextStage: { pure: (flow) => stageIndexOf(flow) + 1 < batchStagesOf(flow).length, msg: '已是最后一个环节' },
  isLastStage: { pure: (flow) => stageIndexOf(flow) + 1 >= batchStagesOf(flow).length, msg: '还有下一个环节' },
  hasResumeTo: { pure: (flow) => STATES.includes(flow.resumeTo) && !TERMINAL.includes(flow.resumeTo) && !['paused', 'failed'].includes(flow.resumeTo), msg: '不知道从哪一步继续（resume_to 缺失）' },
  intakeOk: { fact: true, msg: '开课信息还没齐（见缺项清单）' },
  blueprintReady: { fact: true, msg: '请先完成并确认所选课次的教学设计。' },
  sampleComplete: { fact: true, msg: '这节课的教学材料还未齐全' },
  failuresHandled: { fact: true, msg: '这节课还有待修改的材料' },
  creditEnough: { fact: true, msg: '学校额度不够跑完整课' },
  selectedNoRed: { fact: true, msg: '所选件里还有红项（未确认 / 需重看 / 复核不通过）' },
  allReviewedNoRed: { fact: true, msg: '还有红项或未复核的件，不能结束验收' },
};

const seg = (kind, stageFn = null) => ({ kind, stageFn });
const RUNNING_FROM = ['blueprint_pending', 'sample_running', 'sample_review', 'batch_running', 'acceptance'];
const ABANDONABLE = STATES.filter((s) => s !== 'abandoned');   // 方案：「任一 → abandon」（done 也可放弃，产物保留）

/**
 * 转移表（方案 §2.2 逐行）。字段：
 *   from[] · event · segment[]（段事件：只接这些 activity.kind）· guards[] · to（字符串或 (flow)=>状态）
 *   activity：undefined=不变 / null=清空（等老师）/ seg(kind) = 登记一段新单
 *   required：写 required_action（null 清空）· effects：副作用描述（B1 只执行 cancelSegments / enqueueSegment，其余标 deferred 交 B2）
 */
const TRANSITIONS = Object.freeze([
  { id: 'T01', from: ['intake'], event: 'submitIntake', guards: ['intakeOk'], to: 'blueprint_pending', activity: seg('blueprint_gen'), required: null,
    effects: [], desc: '开课信息齐 → 蓝图段：进程内 v2:autoPathRun{target:ppt}（只铺进度表 + 全部设计）' },
  { id: 'T02', phasedFrom: ['sample_review','acceptance'], from: ['blueprint_pending'], event: 'reviseBlueprint', guards: ['noSegment'], to: 'blueprint_pending', activity: seg('blueprint_revise'), required: null,
    effects: [], desc: '一句话改蓝图：generateDesign{teacherInstruction} → confirmDesign' },
  { id: 'T24', phasedFrom: ['sample_review','acceptance'], from: ['intake','blueprint_pending'], event: 'approveCourseBlueprint', guards: ['noSegment'], to: 'blueprint_pending', activity: null,
    required: { kind: 'design_lessons', items: [] }, effects: [], desc: '教师核准整课蓝图，进入教学设计' },
  { id: 'T25', phasedFrom: ['sample_review','acceptance'], from: ['blueprint_pending'], event: 'reopenCourseBlueprint', guards: ['noSegment'], to: 'blueprint_pending', activity: null,
    required: { kind: 'confirm_blueprint', items: [] }, effects: [], desc: '返回蓝图编辑，重新核准后制作' },
  { id: 'T26', phasedFrom: ['sample_review','acceptance'], from: ['blueprint_pending'], event: 'openMaterialsWorkspace', guards: ['noSegment', 'sampleLessonSet', 'blueprintReady'], to: 'sample_review',
    activity: null, required: { kind: 'review_sample', items: [] }, effects: [], desc: '打开已确认设计的课次制作台，等教师选择制作内容' },
  { id: 'T27', from: ['sample_review'], event: 'returnToDesign', guards: ['noSegment'], to: 'blueprint_pending',
    activity: null, required: { kind: 'design_lessons', items: [] }, effects: [], desc: '返回教学设计' },
  { id: 'T28', phasedFrom: ['blueprint_pending'], from: ['sample_review'], event: 'openAcceptance', guards: ['noSegment'], to: 'acceptance',
    activity: null, required: {kind:'accept',items:[]}, effects: [{kind:'computeOutcome'}], desc: '查看全课成果与缺项' },
  { id: 'T03', from: ['blueprint_pending'], event: 'confirmBlueprint', guards: ['noSegment', 'sampleLessonSet', 'blueprintReady'], to: 'sample_running', activity: seg('sample'), required: null,
    effects: [{ kind: 'markReviewed', scope: 'blueprint' }], desc: '蓝图确认：autoPathMarkReviewed；登记样章段' },
  { id: 'T04', from: ['blueprint_pending'], event: 'segmentDone', segment: ['blueprint_gen', 'blueprint_revise'], to: 'blueprint_pending', activity: null, required: { kind: 'confirm_blueprint', items: [] },
    effects: [], desc: '蓝图段结束 → 等老师确认蓝图' },
  { id: 'T05', from: ['sample_running'], event: 'segmentDone', segment: ['sample'], to: 'sample_review', activity: null, required: { kind: 'review_sample', items: [] },
    effects: [{ kind: 'snapshotSample' }], desc: '样章段结束 → 记 sample_snapshot 哈希，等老师审样章' },
  { id: 'T22', from: ['sample_review'], event: 'continueSample', guards: ['noSegment', 'firstLessonOnly'], to: 'sample_running', activity: seg('sample'), required: null,
    effects: [], desc: '首课已有候选确认后继续生成剩余材料' },
  { id: 'T06', from: ['sample_review'], event: 'steer', guards: ['noSegment', 'underReworkLimit'], to: 'sample_review', activity: seg('rework'), required: null, countRework: true,
    effects: [{ kind: 'recordPreference' }], desc: '样章一句话改：按节偏好 + 重做该件' },
  { id: 'T07', from: ['sample_review'], event: 'segmentDone', segment: ['rework'], to: 'sample_review', activity: null, required: { kind: 'review_sample', items: [] },
    effects: [], desc: '样章重做结束 → 回到待审' },
  { id: 'T08', from: ['sample_review'], event: 'approveSample', guards: ['noSegment', 'planHasBatch', 'sampleComplete', 'failuresHandled', 'creditEnough'], to: 'batch_running',
    cursor: () => ({ stageIndex: 0 }), activity: seg('batch', (flow) => batchStagesOf(flow)[0]), required: null,
    effects: [{ kind: 'proposePrefs' }], desc: '样章通过：理由写成偏好提议；登记批量第 1 段' },
  { id: 'T09', from: ['sample_review'], event: 'backToBlueprint', guards: ['noSegment'], to: 'blueprint_pending', activity: null, required: { kind: 'confirm_blueprint', items: [] },
    effects: [], desc: '退回蓝图' },
  { id: 'T23', from: ['failed'], event: 'backToBlueprint', guards: ['noSegment', 'firstLessonOnly'], to: 'blueprint_pending',
    activity: null, clearResume: true, required: { kind: 'confirm_blueprint', items: [] }, effects: [], desc: '首课中断后返回蓝图' },
  { id: 'T10', from: ['batch_running'], event: 'segmentDone', segment: ['batch'], guards: ['hasNextStage'], to: 'batch_running',
    cursor: (flow) => ({ ...(flow.cursor || {}), stageIndex: stageIndexOf(flow) + 1 }), activity: seg('batch', (flow) => batchStagesOf(flow)[stageIndexOf(flow) + 1]), required: null,
    effects: [], desc: '环节段结束且还有下一环节 → 自接续（cursor+1）' },
  { id: 'T11', from: ['batch_running'], event: 'segmentDone', segment: ['batch'], guards: ['isLastStage'], to: 'acceptance', activity: null, required: { kind: 'accept', items: [] },
    effects: [{ kind: 'computeOutcome' }], desc: '最后一段结束 → 算 outcome，进验收' },
  { id: 'T12', from: RUNNING_FROM, event: 'pause', guards: ['segmentActive'], to: 'paused', resumeTo: 'from', activity: null, required: { kind: 'resume', items: [] },
    effects: [{ kind: 'cancelSegments' }], desc: '暂停：只取消本会话段单' },
  { id: 'T13', from: ['acceptance'], event: 'steer', guards: ['noSegment', 'underReworkLimit'], to: 'acceptance', activity: seg('rework'), required: null, countRework: true,
    effects: [{ kind: 'recordPreference' }], desc: '验收一句话改：重做本节下游' },
  { id: 'T14', from: ['acceptance'], event: 'segmentDone', segment: ['rework'], to: 'acceptance', activity: null, required: { kind: 'accept', items: [] },
    effects: [{ kind: 'computeOutcome' }], desc: '验收重做结束 → 重算 outcome，回到验收' },
  { id: 'T15', from: ['acceptance'], event: 'acceptItems', guards: ['noSegment', 'selectedNoRed'], to: 'acceptance',
    effects: [{ kind: 'markReviewed', scope: 'selected' }, { kind: 'computeOutcome' }], desc: '逐件通过：只翻 reviewed（不翻 confirmed），重算 outcome' },
  { id: 'T16', from: ['acceptance'], event: 'finish', guards: ['noSegment', 'allReviewedNoRed'], to: 'done', activity: null, required: null, finished: true,
    effects: [{ kind: 'unlockReport' }], desc: '结束验收（H11：无红且全已复核）→ 报告闸解锁' },
  { id: 'T17', from: ['paused', 'failed'], event: 'resume', guards: ['hasResumeTo'], to: (flow) => flow.resumeTo, activity: 'restore', required: null, clearResume: true,
    effects: [], desc: '继续：回到 resume_to；暂停 / 中断时在跑的那段重新登记（剩余节次从产物推出）' },
  { id: 'T18', from: ABANDONABLE, event: 'abandon', to: 'abandoned', activity: null, required: null, finished: true,
    effects: [{ kind: 'cancelSegments' }], desc: '放弃：产物保留，高级模式可用' },
  { id: 'T19', from: ['done'], event: 'reopen', to: 'acceptance', activity: null, required: { kind: 'accept', items: [] }, finished: false,
    effects: [{ kind: 'computeOutcome' }], desc: '重开验收（重算 outcome）' },
  { id: 'T20', from: RUNNING_FROM, event: 'segmentFailed', segment: SEGMENT_KINDS.slice(), to: 'failed', resumeTo: 'from', activity: null,
    required: 'failure', effects: [], desc: '段失败 → 中断（resume 重跑该段）' },
]);

function fail(code, error, extra = {}) { return { ok: false, code, error, ...extra }; }

function candidatesFor(flow, event) {
  const st = flow && flow.status;
  const phased = Object.hasOwn(flow?.plan || {}, 'blueprintApproval') && !flow.plan.firstLessonOnly;
  return TRANSITIONS.filter(t => t.event === event && (t.from.includes(st) || (phased && t.phasedFrom?.includes(st))));
}

function checkGuard(name, flow, facts, args) {
  const g = GUARDS[name];
  if (!g) return false;
  if (g.fact) return Boolean(facts && facts[name] === true);
  return Boolean(g.pure(flow, args || {}));
}

/**
 * @param {object} flow   flow-store 行（camelCase）
 * @param {string} event
 * @param {object} facts  事实守卫的结论（{ intakeOk:true, … }）
 * @param {object} args   { item?, sampleLesson?, error?, now? }
 * @returns {{ ok:true, rule, from, to, event, patch, newActivity, effects } | { ok:false, code:'BAD_TRANSITION'|'GUARD_FAILED', error, guard? }}
 */
function transition(flow, event, facts = {}, args = {}) {
  if (!flow || !STATES.includes(flow.status)) return fail('BAD_TRANSITION', `会话状态无效：${flow && flow.status}`);
  if (!EVENTS.includes(event)) return fail('BAD_TRANSITION', `不认识的动作：${event}`);
  let cands = candidatesFor(flow, event);
  if (INTERNAL_EVENTS.includes(event)) {
    const kind = flow.activity && flow.activity.kind;
    cands = cands.filter((t) => Array.isArray(t.segment) && kind && t.segment.includes(kind));
  }
  if (!cands.length) return fail('BAD_TRANSITION', `「${STATUS_LABEL[flow.status] || flow.status}」时不能做「${event}」`);
  let firstFail = null;
  for (const t of cands) {
    const bad = (t.guards || []).find((g) => !checkGuard(g, flow, facts, args));
    if (bad) { if (!firstFail) firstFail = { guard: bad, rule: t.id }; continue; }
    return build(t, flow, event, args || {});
  }
  return fail('GUARD_FAILED', GUARDS[firstFail.guard] ? GUARDS[firstFail.guard].msg : firstFail.guard, { guard: firstFail.guard, rule: firstFail.rule });
}

function build(t, flow, event, args) {
  const now = args.now || null;
  const to = typeof t.to === 'function' ? t.to(flow) : t.to;
  const patch = { status: to };
  let newActivity = null;
  if (t.activity === null) patch.activity = null;
  else if (t.activity === 'restore') {
    const saved = flow.cursor && flow.cursor.resumeActivity;
    newActivity = saved && saved.kind ? { kind: saved.kind, ...(saved.stage ? { stage: saved.stage } : {}), ...(saved.args ? { args: saved.args } : {}), since: now, jobId: null } : null;
    patch.activity = newActivity;
  } else if (t.activity && t.activity.kind) {
    const stage = t.activity.stageFn ? t.activity.stageFn(flow) : null;
    newActivity = { kind: t.activity.kind, ...(stage ? { stage } : {}), since: now, jobId: null };
    patch.activity = newActivity;
  }
  if (t.required === 'failure') patch.requiredAction = { kind: 'segment_failed', items: [String(args.error || '段执行失败').slice(0, 500)] };
  else if (t.required !== undefined) patch.requiredAction = t.required ? JSON.parse(JSON.stringify(t.required)) : null;
  let cursor = t.cursor ? t.cursor(flow) : (flow.cursor ? { ...flow.cursor } : null);
  if (t.resumeTo === 'from') {
    patch.resumeTo = flow.status;
    const a = flow.activity;
    cursor = { ...(cursor || {}), resumeActivity: a && a.kind ? { kind: a.kind, ...(a.stage ? { stage: a.stage } : {}), ...(a.args ? { args: a.args } : {}) } : null };   // B2：重做 / 改蓝图的参数随段一起记，resume 原样重跑
  }
  if (t.clearResume) {
    patch.resumeTo = null;
    if (cursor) { const { resumeActivity, ...rest } = cursor; cursor = rest; }   // eslint-disable-line no-unused-vars
  }
  if (t.cursor || t.resumeTo === 'from' || t.clearResume) patch.cursor = cursor;
  if (t.countRework) {
    const k = itemKeyOf(args);
    patch.reworkCounts = { ...(flow.reworkCounts || {}), [k]: (Number((flow.reworkCounts || {})[k]) || 0) + 1 };
  }
  if (t.finished === true) patch.finishedAt = 'now';
  else if (t.finished === false) patch.finishedAt = null;
  const effects = (t.effects || []).map((e) => ({ ...e }));
  if (newActivity) effects.push({ kind: 'enqueueSegment', segment: newActivity.kind, stage: newActivity.stage || null });
  return { ok: true, rule: t.id, from: flow.status, to, event, patch, newActivity, effects };
}

/** 当前状态下有规则的动作（不看守卫；给界面决定亮哪些按钮） */
function allowedEvents(flow, { includeInternal = false } = {}) {
  if (!flow) return [];
  const list = includeInternal ? EVENTS : TEACHER_EVENTS;
  return list.filter((ev) => {
    let c = candidatesFor(flow, ev);
    if (INTERNAL_EVENTS.includes(ev)) { const k = flow.activity && flow.activity.kind; c = c.filter((t) => k && t.segment.includes(k)); }
    return c.length > 0;
  });
}

/** 展开后的 (状态, 动作) 对数——门禁与 DECISIONS 报数用 */
function pairCount() { return TRANSITIONS.reduce((n, t) => n + t.from.length, 0); }

module.exports = {
  STATES, TERMINAL, HOSTING_STATES, TEACHER_EVENTS, INTERNAL_EVENTS, EVENTS, SEGMENT_KINDS, DEFAULT_STAGES, DEFAULT_BATCH_STAGES, DEFAULT_MAX_REWORK,
  STATUS_LABEL, GUARDS, TRANSITIONS, transition, allowedEvents, pairCount, batchStagesOf,
};
