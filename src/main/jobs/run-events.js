'use strict';
/**
 * run-events.js — 运行事件日志（2026-09-27 服务端托管化第三块）
 *
 * 为什么要有：一批生成（目标直达、按节批量、配图批量）的"经过"原来没有任何东西串起来——
 *   AI 调用记录（trace.jsonl）不带单号；job_events 1 小时就清；后台事件只留最近 1000 条。
 *   老师问"第 3 节为什么失败"，只能去翻服务器日志。
 *
 * 形状：一行一个事件，按运行单号（run_id = 运行单那张 jobs.id）串起来；保留 90 天。
 *   type 用短词：started / step / lesson.start / lesson.done / lesson.fail / lesson.skip / fix / note / finished …
 *   payload 只放摘要（超过 4000 字截断），全文仍在产物表 / trace 里。
 *
 * 只在 Postgres 模式存在（pglite / 外部 PG 同一套 SQL）；JSON 账本模式没有任务表，也就没有运行单。
 */
const client = require('../database/pg/client');

const KEEP_DAYS = Math.max(1, Number(process.env.YUKE_RUN_EVENTS_KEEP_DAYS) || 90);
const MAX_PAYLOAD_CHARS = 4000;

function iso(v) { return v == null ? null : (v instanceof Date ? v.toISOString() : String(v)); }
function slim(payload) {
  if (payload == null) return null;
  let s;
  try { s = JSON.stringify(payload); } catch (_) { return { text: String(payload).slice(0, MAX_PAYLOAD_CHARS) }; }
  if (s.length <= MAX_PAYLOAD_CHARS) return payload;
  return { _truncated: true, head: s.slice(0, MAX_PAYLOAD_CHARS) };
}
function row(r) {
  return {
    seq: Number(r.seq), runId: Number(r.run_id), jobId: r.job_id == null ? null : Number(r.job_id), tenant: r.tenant,
    notebookId: r.notebook_id == null ? null : Number(r.notebook_id), lessonNumber: r.lesson_number == null ? null : Number(r.lesson_number),
    type: r.type, payload: r.payload == null ? null : r.payload, at: iso(r.created_at),
    flowId: r.flow_id == null ? null : Number(r.flow_id),
  };
}

/**
 * 记一条事件。写不进去只打日志，绝不影响生成本身。
 * 2026-09-29 课程会话 B1：可带 flowId（会话号）。会话级事件（老师动作 / 巡检，不在任何单里）没有运行单 → runId=0 且必须带 flowId。
 */
async function append({ runId, jobId = null, tenant, notebookId = null, lessonNumber = null, type, payload = null, flowId = null }) {
  const rid = Number(runId);
  const fid = flowId == null || flowId === '' ? null : Number(flowId);
  const fidOk = Number.isSafeInteger(fid) && fid > 0;
  if (!Number.isSafeInteger(rid) || rid < 0 || (rid === 0 && !fidOk) || !tenant || !type) return null;
  await client.ensureSchema();
  const r = await client.query(
    'INSERT INTO run_events (run_id, job_id, tenant, notebook_id, lesson_number, type, payload, flow_id) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8) RETURNING *',
    [rid, jobId == null ? null : Number(jobId), String(tenant), notebookId == null ? null : Number(notebookId),
      lessonNumber == null || lessonNumber === '' ? null : Number(lessonNumber), String(type).slice(0, 40), JSON.stringify(slim(payload)), fidOk ? fid : null]);
  return row(r.rows[0]);
}

/** 按运行单取事件（按租户隔离；afterSeq 用来增量拉）。 */
async function list(runId, tenant, { afterSeq = 0, limit = 500 } = {}) {
  const rid = Number(runId);
  if (!Number.isSafeInteger(rid) || !tenant) return [];
  await client.ensureSchema();
  const r = await client.query(
    'SELECT * FROM run_events WHERE run_id = $1 AND tenant = $2 AND seq > $3 ORDER BY seq ASC LIMIT $4',
    [rid, String(tenant), Number(afterSeq) || 0, Math.min(2000, Math.max(1, Number(limit) || 500))]);
  return r.rows.map(row);
}

/** 按课程会话取事件（会话级 + 段内 + 段里子步骤；按租户隔离；afterSeq 增量拉）。 */
async function listByFlow(flowId, tenant, { afterSeq = 0, limit = 500 } = {}) {
  const fid = Number(flowId);
  if (!Number.isSafeInteger(fid) || fid <= 0 || !tenant) return [];
  await client.ensureSchema();
  const r = await client.query(
    'SELECT * FROM run_events WHERE flow_id = $1 AND tenant = $2 AND seq > $3 ORDER BY seq ASC LIMIT $4',
    [fid, String(tenant), Number(afterSeq) || 0, Math.min(2000, Math.max(1, Number(limit) || 500))]);
  return r.rows.map(row);
}

/** 清理超过保留期的事件（API 进程每天调一次）。 */
async function prune(days = KEEP_DAYS) {
  await client.ensureSchema();
  const r = await client.query("DELETE FROM run_events WHERE created_at < now() - ($1 || ' days')::interval", [String(Math.max(1, Number(days) || KEEP_DAYS))]);
  return Number(r.rowCount) || 0;
}

module.exports = { append, list, listByFlow, prune, KEEP_DAYS, MAX_PAYLOAD_CHARS, _slim: slim };
