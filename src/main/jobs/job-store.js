'use strict';
/**
 * job-store.js — 任务台的账本操作（批 2 · 2026-09-07）
 *
 * 四条原则（外审「元」的四点，逐条对应）：
 *   ① 登记即回单号：enqueue() 只写一行就返回，AI 一秒都不跑；
 *   ② Worker 领单逐步做：claim() 用 FOR UPDATE SKIP LOCKED 抢单 + 租约；进度/断点/结果都写回本表；
 *   ③ 前端按单号看：get()/list() 按租户隔离，刷新重登都能接着看；
 *   ④ Worker 崩了可恢复且不重复：租约过期的 running 单自动回队列、attempt+1；同键幂等，
 *      handler 记的 checkpoint 重试时原样带回（例如"产物已落库 id=123"→ 第二次只更新不新建）。
 *
 * 只依赖 pg/client.js（pg 池 / pglite 同一套 SQL）。所有时间用数据库 now()，两个进程不比手表。
 */
const client = require('../database/pg/client');

function J(v) { return JSON.stringify(v === undefined ? null : v); }
function iso(v) { return v == null ? null : (v instanceof Date ? v.toISOString() : String(v)); }
function row(r) {
  if (!r) return null;
  return {
    id: Number(r.id), tenant: r.tenant, channel: r.channel, payload: r.payload,
    idempotencyKey: r.idempotency_key || null, status: r.status,
    attempt: Number(r.attempt) || 0, maxAttempts: Number(r.max_attempts) || 3,
    notBefore: iso(r.not_before), leaseUntil: iso(r.lease_until), heartbeatAt: iso(r.heartbeat_at), worker: r.worker || null,
    scope: r.scope || null, progress: r.progress || null, checkpoint: r.checkpoint || null,
    result: r.result === undefined ? null : r.result, error: r.error || null, cancelRequested: Boolean(r.cancel_requested),
    createdAt: iso(r.created_at), startedAt: iso(r.started_at), finishedAt: iso(r.finished_at), updatedAt: iso(r.updated_at),
  };
}
const TERMINAL = new Set(['done', 'failed', 'cancelled']);

/** 登记一张单。同租户同 idempotencyKey 已在排队/在跑 → 返回那张（reused:true），不重复登记。 */
async function enqueue({ tenant, channel, payload, idempotencyKey = null, scope = null, maxAttempts = 3, reuseCompleted = false }) {
  if (!tenant || !channel) throw new Error('[jobs] enqueue 需要 tenant 与 channel');
  await client.ensureSchema();
  if (idempotencyKey) {
    if (reuseCompleted) {
      const completed = await client.query("SELECT * FROM jobs WHERE tenant = $1 AND idempotency_key = $2 AND status = 'done' AND result->>'success' = 'true' ORDER BY id DESC LIMIT 1", [tenant, idempotencyKey]);
      if (completed.rows.length) return { job: row(completed.rows[0]), reused: true };
    }
    const live = await client.query('SELECT * FROM jobs WHERE tenant = $1 AND idempotency_key = $2 AND status IN ($3, $4) ORDER BY id DESC LIMIT 1', [tenant, idempotencyKey, 'queued', 'running']);
    if (live.rows.length) return { job: row(live.rows[0]), reused: true };
  }
  try {
    return await client.transaction(async query => {
      // Order profile capture against administrator settings changes. Concurrent
      // enqueues may proceed; policy changes wait until this insert commits.
      await query('LOCK TABLE jobs IN ROW EXCLUSIVE MODE');
      const profiles = require('../../server/provider-profile');
      const pin = profiles.fromSettings(await profiles.readSettings(query, tenant));
      const trustedScope = scope && typeof scope === 'object' && !Array.isArray(scope) ? { ...scope } : {};
      delete trustedScope.providerPin;
      if (pin) trustedScope.providerPin = pin;
      const r = await query(
        'INSERT INTO jobs (tenant, channel, payload, idempotency_key, scope, max_attempts) VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6) RETURNING *',
        [tenant, channel, J(payload == null ? {} : payload), idempotencyKey, J(Object.keys(trustedScope).length ? trustedScope : null), Math.max(1, Number(maxAttempts) || 3)]);
      return { job: row(r.rows[0]), reused: false };
    });
  } catch (e) {
    if (e && e.code === '23505' && idempotencyKey) {
      const live = await client.query('SELECT * FROM jobs WHERE tenant = $1 AND idempotency_key = $2 AND status IN ($3, $4) ORDER BY id DESC LIMIT 1', [tenant, idempotencyKey, 'queued', 'running']);
      if (live.rows.length) return { job: row(live.rows[0]), reused: true };
    }
    throw e;
  }
}

async function get(id, tenant = null) {
  const n = Number(id); if (!Number.isSafeInteger(n)) return null;
  const r = tenant
    ? await client.query('SELECT * FROM jobs WHERE id = $1 AND tenant = $2', [n, tenant])
    : await client.query('SELECT * FROM jobs WHERE id = $1', [n]);
  return row(r.rows[0]);
}

async function list({ tenant, notebookId = null, status = null, samplePage = null, limit = 50 } = {}) {
  const conds = ['tenant = $1']; const params = [tenant];
  if (notebookId != null) { params.push(Number(notebookId)); conds.push(`(scope->>'notebookId')::numeric = $${params.length}`); }
  if (samplePage) {
    if (!Number.isSafeInteger(notebookId) || !Number.isSafeInteger(samplePage.lesson) || samplePage.lesson<1 || !samplePage.pageId) throw Error('请选择有效课次和页面');
    params.push(String(samplePage.lesson),String(samplePage.pageId));
    conds.push("channel='v2:pptStoryboardPrompts' AND payload->>'courseGalleryAction'='generate'",
      `payload->>'lessonNumber'=$${params.length-1}`,`payload->>'pageId'=$${params.length}`);
  }
  if (status) { params.push(String(status)); conds.push(`status = $${params.length}`); }
  params.push(Math.min(500, Math.max(1, Number(limit) || 50)));
  // 2026-09-08 老师「刷新 15 s」真凶：任务台每 15 s 轮询 /api/jobs?limit=20，列表把每张单的完整 result / payload
  //   （语境档案全文、网页抽取全文、参考解读原文……）整个带出——线上 4.1 MB / 48 s，一条 0.5 Mbps 出口被它长期占满，
  //   其余请求全部排队。列表只给摘要（消费方只读 result.success / result.error）；完整结果走 get(id)。
  const r = await client.query(`SELECT ${LIST_COLS} FROM jobs WHERE ${conds.join(' AND ')} ORDER BY id DESC LIMIT $${params.length}`, params);
  return r.rows.map(row);
}
const LIST_COLS = [
  'id', 'tenant', 'channel', 'NULL::jsonb AS payload', 'idempotency_key', 'status', 'attempt', 'max_attempts', 'not_before', 'lease_until', 'heartbeat_at', 'worker', 'scope', 'progress', 'NULL::jsonb AS checkpoint',
  "CASE WHEN result IS NULL THEN NULL ELSE jsonb_strip_nulls(jsonb_build_object('success', result->'success', 'error', left(result->>'error', 300), '_slim', true)) END AS result",
  'error', 'cancel_requested', 'created_at', 'started_at', 'finished_at', 'updated_at',
].join(', ');

/**
 * 2026-09-27 先修 P0-2 / P0-3：本课某通道最新一张单（可只要在跑的），整行返回（带 payload）。
 *   原来 boot.latest() 先 list() 最新 30 张再在内存里找——一门课单多了就找不到自己那张；list() 又把 payload 置空，
 *   目标直达的 target 永远读不到。这里一条 SQL 按条件取一张。
 */
async function latest({ tenant, notebookId = null, channel = null, live = false, stage = null, lessonNumber = null } = {}) {
  if (!tenant) return null;
  await client.ensureSchema();
  const conds = ['tenant = $1']; const params = [tenant];
  if (notebookId != null) { params.push(Number(notebookId)); conds.push(`(scope->>'notebookId')::numeric = $${params.length}`); }
  if (channel) { params.push(String(channel)); conds.push(`channel = $${params.length}`); }
  if (lessonNumber != null) { params.push(String(lessonNumber)); conds.push(`scope->>'lessonNumber' = $${params.length}`); }
  if (stage) { params.push(String(stage)); conds.push(`scope->>'stage' = $${params.length}`); }   // 批量运行单按环节区分
  if (live) conds.push("status IN ('queued', 'running')");
  const r = await client.query(`SELECT * FROM jobs WHERE ${conds.join(' AND ')} ORDER BY id DESC LIMIT 1`, params);
  return row(r.rows[0]);
}

/** 取消：排队中的立刻取消；在跑的只打请求标记，Worker 在心跳处看到后丢弃结果。 */
async function cancel(id, tenant) {
  const n = Number(id);
  return client.transaction(async (q) => {
    const r = await q('SELECT * FROM jobs WHERE id = $1 AND tenant = $2 FOR UPDATE', [n, tenant]);
    if (!r.rows.length) return null;
    const j = row(r.rows[0]);
    if (TERMINAL.has(j.status)) return j;
    if (j.status === 'queued') {
      const u = await q('UPDATE jobs SET status = $3, cancel_requested = true, finished_at = now(), updated_at = now() WHERE id = $1 AND tenant = $2 RETURNING *', [n, tenant, 'cancelled']);
      return row(u.rows[0]);
    }
    const u = await q('UPDATE jobs SET cancel_requested = true, updated_at = now() WHERE id = $1 AND tenant = $2 RETURNING *', [n, tenant]);
    return row(u.rows[0]);
  });
}

/**
 * 领一张单：排队且到了 not_before 的，或 running 但租约过期的（Worker 死了）。
 * 抢到就加租约、attempt+1；attempt 超上限的直接判 failed 不再领。
 */
async function claim(workerName, { leaseSec = 90, channels = null } = {}) {
  await client.ensureSchema();
  return client.transaction(async (q) => {
    const params = [];
    let chanCond = '';
    if (Array.isArray(channels) && channels.length) { params.push(channels); chanCond = ` AND channel = ANY($${params.length})`; }
    const r = await q(
      `SELECT * FROM jobs WHERE ((status = 'queued' AND not_before <= now()) OR (status = 'running' AND lease_until IS NOT NULL AND lease_until < now()))${chanCond}
       ORDER BY (SELECT count(*) FROM jobs r WHERE r.tenant = jobs.tenant AND r.status = 'running' AND r.lease_until > now()) ASC, created_at ASC
       LIMIT 1 FOR UPDATE SKIP LOCKED`, params);   // 2026-09-08 租户公平：在跑越少的租户先领（批量并行后一位老师不堵别人；独占时仍吃满槽）
    if (!r.rows.length) return null;
    const j = row(r.rows[0]);
    const expired = j.status === 'running';
    if (j.attempt >= j.maxAttempts) {
      const f = await q(`UPDATE jobs SET status = 'failed', error = $2, finished_at = now(), updated_at = now(), lease_until = NULL WHERE id = $1 RETURNING *`,
        [j.id, (expired ? 'Worker 中途退出，' : '') + `已重试 ${j.attempt} 次仍未完成`]);
      return { job: row(f.rows[0]), exhausted: true };
    }
    params.length = 0;
    const u = await q(
      `UPDATE jobs SET status = 'running', worker = $2, attempt = attempt + 1, lease_until = now() + ($3 || ' seconds')::interval, heartbeat_at = now(),
         started_at = COALESCE(started_at, now()), updated_at = now(),
         error = CASE WHEN $4 THEN COALESCE(error, '') || '（上一任 Worker 租约过期，接手续跑）' ELSE error END
       WHERE id = $1 RETURNING *`, [j.id, workerName, String(leaseSec), expired]);
    return { job: row(u.rows[0]), resumed: expired };
  });
}

/** 心跳：续租，并把"是否被请求取消"带回给 Worker */
async function heartbeat(id, workerName, leaseSec = 90) {
  const r = await client.query(
    `UPDATE jobs SET heartbeat_at = now(), lease_until = now() + ($3 || ' seconds')::interval, updated_at = now() WHERE id = $1 AND worker = $2 AND status = 'running' RETURNING cancel_requested`,
    [Number(id), workerName, String(leaseSec)]);
  if (!r.rows.length) return { lost: true, cancelRequested: false };
  return { lost: false, cancelRequested: Boolean(r.rows[0].cancel_requested) };
}

async function setProgress(id, progress) {
  await client.query('UPDATE jobs SET progress = $2::jsonb, updated_at = now() WHERE id = $1', [Number(id), J(progress)]);
}
/** 断点：浅合并（handler 记"已落库 id"这类小事实，重试时原样带回） */
async function setCheckpoint(id, patch) {
  const r = await client.query('UPDATE jobs SET checkpoint = COALESCE(checkpoint, $3::jsonb) || $2::jsonb, updated_at = now() WHERE id = $1 RETURNING checkpoint', [Number(id), J(patch || {}), J({})]);
  return r.rows.length ? r.rows[0].checkpoint : null;
}

/** 只有当前持有租约的 Worker 能写终态：迟到的旧 Worker（租约已被接手）写不进去，防止覆盖接手者的结果 */
async function complete(id, result, workerName = null) {
  const r = await client.query(`UPDATE jobs SET status = CASE WHEN cancel_requested THEN 'cancelled' ELSE 'done' END, result = $2::jsonb, finished_at = now(), updated_at = now(), lease_until = NULL
    WHERE id = $1 AND status = 'running' AND ($3::text IS NULL OR worker = $3) RETURNING *`, [Number(id), J(result), workerName]);
  return row(r.rows[0]);
}

/** 失败：还有次数 → 回队列退避 backoffSec；没有 → failed。不可重试的错误（retryable:false）直接 failed。 */
async function fail(id, error, { retryable = true, backoffSec = 30, workerName = null } = {}) {
  const msg = String(error && error.message || error || '未知错误').slice(0, 2000);
  const r = await client.query(
    `UPDATE jobs SET
       status = CASE WHEN $3 AND attempt < max_attempts AND NOT cancel_requested THEN 'queued' WHEN cancel_requested THEN 'cancelled' ELSE 'failed' END,
       error = $2,
       not_before = CASE WHEN $3 AND attempt < max_attempts THEN now() + ($4 || ' seconds')::interval ELSE not_before END,
       finished_at = CASE WHEN $3 AND attempt < max_attempts AND NOT cancel_requested THEN NULL ELSE now() END,
       lease_until = NULL, updated_at = now()
     WHERE id = $1 AND status = 'running' AND ($5::text IS NULL OR worker = $5) RETURNING *`, [Number(id), msg, Boolean(retryable), String(backoffSec), workerName]);
  return row(r.rows[0]);
}

async function markCancelled(id, workerName = null) {
  const r = await client.query(`UPDATE jobs SET status = 'cancelled', finished_at = now(), updated_at = now(), lease_until = NULL WHERE id = $1 AND status = 'running' AND ($2::text IS NULL OR worker = $2) RETURNING *`, [Number(id), workerName]);
  return row(r.rows[0]);
}

// ── 事件转推 ──
async function appendEvent(jobId, tenant, channel, payload) {
  await client.query('INSERT INTO job_events (job_id, tenant, channel, payload) VALUES ($1, $2, $3, $4::jsonb)', [Number(jobId), tenant, String(channel), J(payload == null ? {} : payload)]);
}
async function pollEvents(sinceSeq = 0, limit = 200) {
  const r = await client.query('SELECT seq, job_id, tenant, channel, payload FROM job_events WHERE seq > $1 ORDER BY seq ASC LIMIT $2', [Number(sinceSeq) || 0, limit]);
  return r.rows.map((x) => ({ seq: Number(x.seq), jobId: Number(x.job_id), tenant: x.tenant, channel: x.channel, payload: x.payload }));
}
async function latestEventSeq() {
  const r = await client.query('SELECT COALESCE(MAX(seq), 0) AS m FROM job_events');
  return Number(r.rows[0].m) || 0;
}
/** 最近变过的单（API 进程据此推 job:update） */
async function pollUpdated(sinceIso, limit = 200) {
  const r = await client.query('SELECT * FROM jobs WHERE updated_at > $1 ORDER BY updated_at ASC LIMIT $2', [sinceIso || new Date(0).toISOString(), limit]);
  return r.rows.map(row);
}
async function pruneEvents(olderThanSec = 3600) {
  await client.query(`DELETE FROM job_events WHERE created_at < now() - ($1 || ' seconds')::interval`, [String(olderThanSec)]);
}

// ── Worker 心跳 ──
async function workerHeartbeat(name, info = null) {
  await client.ensureSchema();
  await client.query('INSERT INTO workers (name, info) VALUES ($1, $2::jsonb) ON CONFLICT (name) DO UPDATE SET heartbeat_at = now(), info = EXCLUDED.info', [name, J(info)]);
}
async function deleteWorker(name) {
  try { await client.query('DELETE FROM workers WHERE name = $1', [name]); } catch (_) { /* 退出路径，不阻断 */ }
}
async function workersAlive(withinSec = 60) {
  await client.ensureSchema();
  const r = await client.query(`SELECT name, started_at, heartbeat_at, info FROM workers WHERE heartbeat_at > now() - ($1 || ' seconds')::interval ORDER BY name`, [String(withinSec)]);
  return r.rows.map((x) => ({ name: x.name, startedAt: iso(x.started_at), heartbeatAt: iso(x.heartbeat_at), info: x.info }));
}
async function stats() {
  await client.ensureSchema();
  const r = await client.query(`SELECT status, count(*)::int AS n FROM jobs WHERE created_at > now() - interval '24 hours' GROUP BY status`);
  const out = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 };
  for (const x of r.rows) out[x.status] = Number(x.n) || 0;
  const live = await client.query(`SELECT count(*)::int AS n FROM jobs WHERE status IN ('queued', 'running')`);
  out.live = Number(live.rows[0].n) || 0;
  // 2026-09-19 停摆探测（事故：4 张卡死的单占满槽位，212 张排队 3 小时无人知）：
  //   有单排队超过 STALL_SEC 而这段时间里没有任何一张单结束 → stalled。只看事实，不猜原因。
  const s = await client.query(`SELECT
      COALESCE(EXTRACT(EPOCH FROM (now() - MIN(created_at) FILTER (WHERE status = 'queued' AND not_before <= now()))), 0)::int AS oldest_queued_sec,
      COALESCE(EXTRACT(EPOCH FROM (now() - MAX(finished_at))), -1)::int AS since_finish_sec,
      COALESCE(EXTRACT(EPOCH FROM (now() - MIN(started_at) FILTER (WHERE status = 'running'))), 0)::int AS oldest_running_sec
    FROM jobs WHERE status IN ('queued', 'running') OR finished_at > now() - interval '24 hours'`);
  const x = s.rows[0] || {};
  out.oldestQueuedSec = Number(x.oldest_queued_sec) || 0;
  out.sinceLastFinishSec = Number(x.since_finish_sec);
  out.oldestRunningSec = Number(x.oldest_running_sec) || 0;
  out.stalled = out.queued > 0 && out.oldestQueuedSec > STALL_SEC && (out.sinceLastFinishSec < 0 || out.sinceLastFinishSec > STALL_SEC);
  return out;
}
const STALL_SEC = Math.max(60, Number(process.env.YUKE_JOB_STALL_SEC) || 600);

/** 平台管理员任务总览（2026-09-19）：在跑的逐张列出；排队的按账号 × 通道汇总；近 24 小时按状态汇总 */
async function overview() {
  await client.ensureSchema();
  const running = (await client.query(`SELECT id, tenant, channel, attempt, worker, scope, progress, started_at, heartbeat_at, lease_until, cancel_requested,
      EXTRACT(EPOCH FROM (now() - started_at))::int AS age_sec FROM jobs WHERE status = 'running' ORDER BY started_at ASC LIMIT 100`)).rows
    .map((r) => ({ id: Number(r.id), tenant: r.tenant, channel: r.channel, attempt: Number(r.attempt), worker: r.worker, scope: r.scope || null, progress: r.progress || null,
      startedAt: iso(r.started_at), heartbeatAt: iso(r.heartbeat_at), ageSec: Number(r.age_sec) || 0, cancelRequested: Boolean(r.cancel_requested) }));
  const queued = (await client.query(`SELECT tenant, channel, count(*)::int AS n, MIN(created_at) AS oldest, EXTRACT(EPOCH FROM (now() - MIN(created_at)))::int AS oldest_sec
      FROM jobs WHERE status = 'queued' GROUP BY tenant, channel ORDER BY n DESC, oldest ASC LIMIT 200`)).rows
    .map((r) => ({ tenant: r.tenant, channel: r.channel, n: Number(r.n), oldest: iso(r.oldest), oldestSec: Number(r.oldest_sec) || 0 }));
  const recent = (await client.query(`SELECT tenant, status, count(*)::int AS n FROM jobs WHERE created_at > now() - interval '24 hours' GROUP BY tenant, status ORDER BY n DESC LIMIT 300`)).rows
    .map((r) => ({ tenant: r.tenant, status: r.status, n: Number(r.n) }));
  const failed = (await client.query(`SELECT id, tenant, channel, left(error, 200) AS error, finished_at FROM jobs WHERE status = 'failed' AND finished_at > now() - interval '24 hours' ORDER BY finished_at DESC LIMIT 30`)).rows
    .map((r) => ({ id: Number(r.id), tenant: r.tenant, channel: r.channel, error: r.error, finishedAt: iso(r.finished_at) }));
  return { stats: await stats(), workers: await workersAlive(60), running, queued, recent, failed };
}

/**
 * 管理员批量取消：排队的立刻取消；在跑的打取消标记（Worker 在心跳处看到后丢弃结果）。
 * 必须给至少一个过滤条件（ids / tenant / channel / olderThanMin），防止误清全库。
 */
async function cancelMany({ ids = null, tenant = null, channel = null, olderThanMin = null, includeRunning = false } = {}) {
  const conds = []; const params = [];
  if (Array.isArray(ids) && ids.length) { params.push(ids.map(Number).filter((n) => n > 0)); conds.push(`id = ANY($${params.length}::bigint[])`); }
  if (tenant) { params.push(String(tenant)); conds.push(`tenant = $${params.length}`); }
  if (channel) { params.push(String(channel)); conds.push(`channel = $${params.length}`); }
  if (olderThanMin != null && Number(olderThanMin) >= 0) { params.push(String(Math.floor(Number(olderThanMin) * 60))); conds.push(`created_at < now() - ($${params.length} || ' seconds')::interval`); }
  if (!conds.length) throw new Error('批量取消必须至少给一个条件（ids / tenant / channel / olderThanMin）');
  const where = conds.join(' AND ');
  const q1 = await client.query(`UPDATE jobs SET status = 'cancelled', cancel_requested = true, finished_at = now(), updated_at = now(), error = COALESCE(error, '') || '（管理员批量取消）' WHERE status = 'queued' AND ${where} RETURNING id`, params);
  let flagged = 0;
  if (includeRunning) { const q2 = await client.query(`UPDATE jobs SET cancel_requested = true, updated_at = now() WHERE status = 'running' AND ${where} RETURNING id`, params); flagged = q2.rows.length; }
  return { cancelled: q1.rows.length, flaggedRunning: flagged };
}

/**
 * 幂等键：同一通道 + 同一份载荷（键排序后的稳定 JSON 的 sha1）= 同一张单。
 * 老师连点两次同一个按钮 → 同键 → 排队/在跑时回同一张；参数不同（换了节、换了 prompt）→ 新单。
 * 载荷里的易变字段（_ 开头 / ts / nonce / requestId / retry）不参与。
 */
function idempotencyKeyFor(channel, payload) {
  const crypto = require('crypto');
  const p = payload && typeof payload === 'object' ? payload : {};
  const stable = (v) => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) { if (/^_|^(ts|time|timestamp|nonce|requestId|retry|attempt)$/.test(k)) continue; o[k] = stable(v[k]); } return o; }
    return v;
  };
  const nb = p.notebookId != null ? Number(p.notebookId) : '';
  const h = crypto.createHash('sha1').update(JSON.stringify(stable(p))).digest('hex').slice(0, 16);
  return `${channel}:${nb}:${h}`;
}
function scopeFor(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const nb = Number(p.notebookId); const ln = p.lessonNumber != null ? Number(p.lessonNumber) : (p.lessonMeta && p.lessonMeta.lessonNumber != null ? Number(p.lessonMeta.lessonNumber) : null);
  return { notebookId: Number.isFinite(nb) ? nb : null, lessonNumber: Number.isFinite(ln) ? ln : null };
}

module.exports = { enqueue, get, list, latest, cancel, claim, heartbeat, setProgress, setCheckpoint, complete, fail, markCancelled, appendEvent, pollEvents, latestEventSeq, pollUpdated, pruneEvents, workerHeartbeat, deleteWorker, workersAlive, stats, overview, cancelMany, STALL_SEC, idempotencyKeyFor, scopeFor, TERMINAL };
