'use strict';
/**
 * flow-store.js — 课程会话账本（2026-09-29 课程会话重构 B1）
 *
 * 与 job-store 同一做法：直连 pg/client（pg 池 / pglite 同一套 SQL），不进 db-simple / db-pg 适配器。
 *   · 乐观锁：每次写 rev+1；老师动作带 rev，对不上 → REV_CONFLICT（两个标签页同时点，恰好一个成功）。
 *   · 一课一个在跑会话：schema 的部分唯一索引 course_flows_live（done / abandoned 之外同课一行）。
 *   · 租户隔离：每条 SQL 都带 tenant。
 *   · 段衔接一个事务：锁会话行 → 算转移（纯函数 course-flow-machine）→ 取消 / 登记段单（jobs 表同一事务）→ 写回 rev+1。
 *     任何一步失败整体回滚：非法转移 / 守卫不过时库里什么都不变。
 *   · 自愈：在跑（activity 非空）却没有排队 / 在跑的段单 → 补登记恰好一张（行锁 + jobs 幂等键双保险）。
 * JSON 账本 / 桌面版（没有 YUKE_PG_URL）：一律抛 code:'NO_SERVER_FLOW'。
 */
const client = require('../database/pg/client');
const jobStore = require('./job-store');
const runEvents = require('./run-events');
const machine = require('../v2/course-flow-machine');

const STEP_CHANNEL = 'v2:courseFlowStep';
const MAX_HEALS = 3;   // 同一段反复"在跑却无活单"超过 3 次 → 判中断，交老师继续（防无限补单）

class FlowError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}
function enabled() { return Boolean(process.env.YUKE_PG_URL); }
function need() {
  if (!enabled()) throw new FlowError('NO_SERVER_FLOW', '课程会话需要服务器账本（Postgres）；本环境（桌面版 / JSON 账本）不提供，请用高级模式');
}

function J(v) { return JSON.stringify(v === undefined ? null : v); }
function iso(v) { return v == null ? null : (v instanceof Date ? v.toISOString() : String(v)); }
function row(r) {
  if (!r) return null;
  return {
    id: Number(r.id), tenant: r.tenant, notebookId: Number(r.notebook_id), status: r.status,
    activity: r.activity || null, requiredAction: r.required_action || null,
    sampleLesson: r.sample_lesson == null ? null : Number(r.sample_lesson),
    plan: r.plan || null, normPack: r.norm_pack || null, cursor: r.cursor || null, segments: r.segments || null,
    sampleSnapshot: r.sample_snapshot || null, outcome: r.outcome || null, reworkCounts: r.rework_counts || null,
    resumeTo: r.resume_to || null, rev: Number(r.rev) || 0,
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), finishedAt: iso(r.finished_at),
  };
}
// camelCase 字段 → [列名, 类型]；只有这些能被写（防止把任意键拼进 SQL）
const FIELDS = {
  status: ['status', 'text'], activity: ['activity', 'jsonb'], requiredAction: ['required_action', 'jsonb'], sampleLesson: ['sample_lesson', 'int'],
  plan: ['plan', 'jsonb'], normPack: ['norm_pack', 'jsonb'], cursor: ['cursor', 'jsonb'], segments: ['segments', 'jsonb'],
  sampleSnapshot: ['sample_snapshot', 'jsonb'], outcome: ['outcome', 'jsonb'], reworkCounts: ['rework_counts', 'jsonb'],
  resumeTo: ['resume_to', 'text'], finishedAt: ['finished_at', 'ts'],
};
function setClause(patch, params) {
  const sets = [];
  for (const [k, v] of Object.entries(patch || {})) {
    const f = FIELDS[k]; if (!f || v === undefined) continue;
    const [col, type] = f;
    if (type === 'ts') { if (v === 'now') sets.push(`${col} = now()`); else { params.push(v); sets.push(`${col} = $${params.length}::timestamptz`); } continue; }
    params.push(type === 'jsonb' ? J(v) : (v === null ? null : (type === 'int' ? Number(v) : String(v))));
    sets.push(`${col} = $${params.length}${type === 'jsonb' ? '::jsonb' : ''}`);
  }
  return sets;
}

// ── 读 ─────────────────────────────────────────────────────────────────────
async function get(id, tenant) {
  need(); await client.ensureSchema();
  const n = Number(id); if (!Number.isSafeInteger(n) || n <= 0 || !tenant) return null;
  return row((await client.query('SELECT * FROM course_flows WHERE id = $1 AND tenant = $2', [n, String(tenant)])).rows[0]);
}
/** 这门课在跑（非 done / abandoned）的那个会话 */
async function getLive(tenant, notebookId) {
  need(); await client.ensureSchema();
  if (!tenant || !(Number(notebookId) > 0)) return null;
  return row((await client.query(`SELECT * FROM course_flows WHERE tenant = $1 AND notebook_id = $2 AND status NOT IN ('done', 'abandoned') ORDER BY id DESC LIMIT 1`, [String(tenant), Number(notebookId)])).rows[0]);
}
/** 在跑的优先，否则最近一个 */
async function latest(tenant, notebookId) {
  const live = await getLive(tenant, notebookId);
  if (live) return live;
  return row((await client.query('SELECT * FROM course_flows WHERE tenant = $1 AND notebook_id = $2 ORDER BY id DESC LIMIT 1', [String(tenant), Number(notebookId)])).rows[0]);
}
/** 本会话排队 / 在跑的段单 */
async function liveJobs(tenant, flowId) {
  const r = await client.query(`SELECT id, status, attempt, idempotency_key FROM jobs WHERE tenant = $1 AND channel = $2 AND (scope->>'flowId')::numeric = $3 AND status IN ('queued', 'running') ORDER BY id`,
    [String(tenant), STEP_CHANNEL, Number(flowId)]);
  return r.rows.map((x) => ({ id: Number(x.id), status: x.status, attempt: Number(x.attempt) || 0, idempotencyKey: x.idempotency_key }));
}

// ── 建 ─────────────────────────────────────────────────────────────────────
/** 新建会话（落在等待态，activity 恒为 null——绝不自动开跑）。同课已有在跑会话 → 回那一个（reused） */
async function create({ tenant, notebookId, status = 'intake', requiredAction = null, plan = null, sampleLesson = null, cursor = null, outcome = null, sampleSnapshot = null }) {
  need(); await client.ensureSchema();
  if (!tenant || !(Number(notebookId) > 0)) throw new FlowError('BAD_REQUEST', '缺 tenant / notebookId');
  if (!machine.STATES.includes(status) || machine.TERMINAL.includes(status)) throw new FlowError('BAD_REQUEST', `新会话不能落在「${status}」`);
  try {
    const r = await client.query(
      `INSERT INTO course_flows (tenant, notebook_id, status, activity, required_action, plan, sample_lesson, cursor, rework_counts, outcome, sample_snapshot)
       VALUES ($1, $2, $3, NULL, $4::jsonb, $5::jsonb, $6, $7::jsonb, '{}'::jsonb, $8::jsonb, $9::jsonb) RETURNING *`,
      [String(tenant), Number(notebookId), status, J(requiredAction), J(plan), sampleLesson == null ? null : Number(sampleLesson), J(cursor), J(outcome), J(sampleSnapshot)]);   // B3：bootstrap 直接落验收时带上 outcome（否则验收页没东西可看）；D2：直接落样章待审时带上样章快照（否则认不出老师改了哪件）
    return { flow: row(r.rows[0]), reused: false };
  } catch (e) {
    if (e && e.code === '23505') { const live = await getLive(tenant, notebookId); if (live) return { flow: live, reused: true }; }
    throw e;
  }
}

// ── 段单 ───────────────────────────────────────────────────────────────────
function segmentKey(flowId, rev, activity) { return `flow:${flowId}:${rev}:${activity.kind}:${activity.stage || ''}`; }
function segmentPayload(flow, activity, rev) {
  return { flowId: flow.id, notebookId: flow.notebookId, rev, segment: activity.kind, stage: activity.stage || null };
}
async function enqueueSegment(flow, activity, rev) {
  const { job, reused } = await jobStore.enqueue({
    tenant: flow.tenant, channel: STEP_CHANNEL, payload: segmentPayload(flow, activity, rev),
    idempotencyKey: segmentKey(flow.id, rev, activity),
    scope: { notebookId: flow.notebookId, lessonNumber: null, flowId: flow.id, stage: activity.stage || null },
    maxAttempts: 3,   // Worker 崩了 / 超时 → 重领后段体按 checkpoint 跳过已完成的节
  });
  return { job, reused };
}
async function cancelSegments(flow) {
  const ids = (await liveJobs(flow.tenant, flow.id)).map((j) => j.id);
  for (const id of ids) await jobStore.cancel(id, flow.tenant);
  return ids;
}

/**
 * 一次转移（老师动作 / 段结束 / 自愈判中断都走这里）。一个事务：
 *   锁行 → rev / 段单归属核对 → machine.transition → 取消段单 / 登记下一段 → 写回（rev+1）。
 * @param {{ tenant, flowId, event, facts?, args?, expectedRev?:number|null, ownerJobId?:number|null, extraPatch?:object }} o
 * @returns {{ flow, transition, job, cancelled }}
 */
async function applyTransition({ tenant, flowId, event, facts = {}, args = {}, expectedRev = null, ownerJobId = null, extraPatch = null }) {
  need(); await client.ensureSchema();
  return client.transaction(async (q) => {
    const cur = row((await q('SELECT * FROM course_flows WHERE id = $1 AND tenant = $2 FOR UPDATE', [Number(flowId), String(tenant)])).rows[0]);
    if (!cur) throw new FlowError('NOT_FOUND', '会话不存在（或不属于本账号）');
    if (expectedRev != null && cur.rev !== Number(expectedRev)) throw new FlowError('REV_CONFLICT', '会话已被别处更新（另一个标签页或后台段刚写过），请刷新后再操作', { flow: cur });
    if (ownerJobId != null && !(cur.activity && Number(cur.activity.jobId) === Number(ownerJobId))) throw new FlowError('STALE_SEGMENT', '这张段单已不归当前会话所有（被暂停 / 接手 / 重登记过）', { flow: cur });
    const t = machine.transition(cur, event, facts, { ...(args || {}), now: new Date().toISOString() });
    if (!t.ok) throw new FlowError(t.code, t.error, { guard: t.guard, rule: t.rule, flow: cur });
    const patch = { ...t.patch };
    // B2：段 / 老师动作算好的副作用结果与转移同一事务落库（snapshotSample / computeOutcome / 偏好记录 / 缺项清单）
    if (extraPatch) {
      for (const k of ['plan', 'sampleLesson', 'sampleSnapshot', 'outcome', 'segments']) if (extraPatch[k] !== undefined) patch[k] = extraPatch[k];
      if (extraPatch.requiredAction !== undefined) patch.requiredAction = extraPatch.requiredAction;
      else if (Array.isArray(extraPatch.requiredActionItems) && patch.requiredAction && typeof patch.requiredAction === 'object') patch.requiredAction = { ...patch.requiredAction, items: extraPatch.requiredActionItems };
    }
    const newRev = cur.rev + 1;
    let cancelled = [];
    if (t.effects.some((e) => e.kind === 'cancelSegments')) cancelled = await cancelSegments(cur);
    let job = null;
    if (t.newActivity) {
      const { job: j } = await enqueueSegment(cur, t.newActivity, newRev);
      job = j;
      patch.activity = { ...t.newActivity, ...(extraPatch && extraPatch.activityArgs ? { args: extraPatch.activityArgs } : {}), jobId: j.id };
    }
    const params = [cur.id, cur.tenant, cur.rev];
    const sets = setClause(patch, params);
    const u = await q(`UPDATE course_flows SET ${sets.concat(['rev = rev + 1', 'updated_at = now()']).join(', ')} WHERE id = $1 AND tenant = $2 AND rev = $3 RETURNING *`, params);
    if (!u.rows.length) throw new FlowError('REV_CONFLICT', '会话已被别处更新，请刷新后再操作');
    return { flow: row(u.rows[0]), transition: t, job, cancelled };
  });
}

/** 只改 required_action（守卫不过但要把缺什么告诉老师，如 credit_short）：rev 乐观锁 +1，状态 / 段不动 */
async function setRequiredAction({ tenant, flowId, expectedRev, requiredAction }) {
  need(); await client.ensureSchema();
  const u = await client.query(`UPDATE course_flows SET required_action = $4::jsonb, rev = rev + 1, updated_at = now() WHERE id = $1 AND tenant = $2 AND rev = $3 RETURNING *`,
    [Number(flowId), String(tenant), Number(expectedRev), J(requiredAction)]);
  if (!u.rows.length) throw new FlowError('REV_CONFLICT', '会话已被别处更新，请刷新后再操作');
  return row(u.rows[0]);
}

/**
 * 自愈：在跑（activity 非空、托管态）却没有排队 / 在跑的段单 →
 *   上一张段单 failed / cancelled，或已补过 MAX_HEALS 次 → segmentFailed 判中断（交老师"继续"）；
 *   否则（段单丢了 / 已 done 但会话没推进）→ 补登记恰好一张（行锁串行 + jobs 幂等键）。
 */
async function heal(tenant, flowId) {
  need(); await client.ensureSchema();
  return client.transaction(async (q) => {
    const cur = row((await q('SELECT * FROM course_flows WHERE id = $1 AND tenant = $2 FOR UPDATE', [Number(flowId), String(tenant)])).rows[0]);
    if (!cur || !cur.activity || !machine.HOSTING_STATES.includes(cur.status)) return { healed: false, flow: cur };
    const live = await liveJobs(cur.tenant, cur.id);
    if (live.length) return { healed: false, flow: cur, liveJobs: live.length };
    const last = cur.activity.jobId ? await jobStore.get(cur.activity.jobId, cur.tenant) : null;
    const heals = Number(cur.activity.heals) || 0;
    if ((last && (last.status === 'failed' || last.status === 'cancelled')) || heals >= MAX_HEALS) {
      const why = last && last.status === 'failed' ? `段单 #${last.id} 失败：${String(last.error || '').slice(0, 200)}`
        : (last && last.status === 'cancelled' ? `段单 #${last.id} 被取消` : `段单反复丢失（已补登记 ${heals} 次）`);
      const t = machine.transition(cur, 'segmentFailed', {}, { error: why, now: new Date().toISOString() });
      if (!t.ok) return { healed: false, flow: cur, error: t.error };
      const params = [cur.id, cur.tenant, cur.rev];
      const sets = setClause(t.patch, params);
      const u = await q(`UPDATE course_flows SET ${sets.concat(['rev = rev + 1', 'updated_at = now()']).join(', ')} WHERE id = $1 AND tenant = $2 AND rev = $3 RETURNING *`, params);
      return { healed: true, action: 'failed', reason: why, flow: row(u.rows[0]) };
    }
    const act = { ...cur.activity, heals: heals + 1 };
    const newRev = cur.rev + 1;
    const { job } = await enqueueSegment(cur, act, newRev);
    const u = await q(`UPDATE course_flows SET activity = $4::jsonb, rev = rev + 1, updated_at = now() WHERE id = $1 AND tenant = $2 AND rev = $3 RETURNING *`,
      [cur.id, cur.tenant, cur.rev, J({ ...act, jobId: job.id })]);
    return { healed: true, action: 'requeued', job, previousJob: last ? { id: last.id, status: last.status } : null, flow: row(u.rows[0]) };
  });
}

/** API 进程每分钟巡检：所有在跑会话逐个自愈（跨租户；每个会话自己一个事务） */
async function patrol({ limit = 200 } = {}) {
  if (!enabled()) return { checked: 0, healed: [] };
  await client.ensureSchema();
  const r = await client.query(`SELECT id, tenant FROM course_flows WHERE activity IS NOT NULL AND status = ANY($1) ORDER BY updated_at ASC LIMIT $2`,
    [machine.HOSTING_STATES.slice(), Math.max(1, Number(limit) || 200)]);
  const healed = [];
  for (const x of r.rows) {
    try {
      const h = await heal(x.tenant, Number(x.id));
      if (h.healed) {
        healed.push({ flowId: Number(x.id), tenant: x.tenant, action: h.action });
        await logEvent({ tenant: x.tenant, flowId: Number(x.id), notebookId: h.flow && h.flow.notebookId, type: 'flow.heal', payload: { by: 'patrol', action: h.action, jobId: h.job ? h.job.id : null, reason: h.reason || '' } });
      }
    } catch (e) { console.warn(`[flow] 巡检会话 #${x.id} 失败：${e.message}`); }
  }
  return { checked: r.rows.length, healed };
}

/**
 * 同课同环节被会话托管中 → 手动批量 / 目标直达返回这个（两边互斥）。没托管 → null。
 * 托管态：machine.HOSTING_STATES；托管的环节：plan.stages（默认样章 6 件）+ 进度表（蓝图段铺）。
 */
async function hostedBlock(tenant, notebookId, stages) {
  if (!enabled() || !tenant || !(Number(notebookId) > 0)) return null;
  const f = await getLive(tenant, notebookId);
  if (!f || !machine.HOSTING_STATES.includes(f.status)) return null;
  const hosted = new Set(['schedule', ...((f.plan && Array.isArray(f.plan.stages)) ? f.plan.stages : machine.DEFAULT_STAGES)]);
  const hit = (Array.isArray(stages) ? stages : []).filter((s) => hosted.has(s));
  if (!hit.length) return null;
  return {
    success: false, code: 'FLOW_HOSTED', noRetry: true,
    error: `这门课正由课程会话托管（会话 #${f.id} · ${machine.STATUS_LABEL[f.status] || f.status}）——请在课程会话里继续；要手动批量 / 目标直达，先在会话里暂停或放弃。`,
    data: { flowId: f.id, status: f.status, stages: hit },
  };
}

/** 会话事件：会话级（老师动作 / 巡检）run_id = 0；段内事件 run_id = 段单号。写不进去只打日志。 */
async function logEvent({ tenant, flowId, notebookId = null, type, payload = null, runId = 0, jobId = null, lessonNumber = null }) {
  try {
    return await runEvents.append({ runId: runId || 0, jobId, tenant, notebookId, lessonNumber, type, payload, flowId });
  } catch (e) { console.warn('[flow] 事件记录失败（不影响会话）：' + e.message); return null; }
}

module.exports = {
  STEP_CHANNEL, MAX_HEALS, FlowError, enabled, get, getLive, latest, liveJobs, create, applyTransition, setRequiredAction, heal, patrol, hostedBlock, logEvent,
  segmentKey, segmentPayload, _row: row,
};
