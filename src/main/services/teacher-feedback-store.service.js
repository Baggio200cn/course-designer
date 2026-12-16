'use strict';
/**
 * teacher-feedback-store.service.js — 老师反馈台账存取（2026-09-30 课程会话重构 D0）
 *
 * 为什么有这个模块：review.handlers 的两本台账（不满意 reject-ledger / 忽略 review-ignore-ledger）原来写在
 *   代码目录 `.claude/autopilot/*.jsonl`——不按租户隔离（A 校老师"忽略"的第 3 节 INV9，会把 B 校同 notebookId 的同一条问题也藏掉），
 *   部署替换代码目录时还有丢数风险。现在：
 *   · 服务器账本（YUKE_PG_URL）：Postgres 表 teacher_feedback 为准，**每条 SQL 都带 tenant**；
 *     DDL 在 database/pg/schema-teacher-feedback.sql，首次使用时幂等建表（沿用 C3 norm_packs 的按需建表，schema.sql 一字不动）。
 *     JSONL 保留一版**双写**（只追加、不改写既有行）：report-dossier.readLedgers 的过程留痕计数仍读 JSONL；
 *     夜跑 gap-engine 实查不读这两本（它读 gap-runs/ 与 dev-api-usage.jsonl），无依赖。
 *   · JSON 账本（没有 YUKE_PG_URL）：行为与改动前逐字一致——只读写 JSONL（门禁 verify-feedback-ledger 拿冻结的旧 handler 对拍）。
 *
 * 记录形状（三个通道的返回形状不变，由本模块把库行还原成旧 JSONL 记录）：
 *   reject：{ at, notebookId, stage, lessonNumber, artifactId, machineStatus, reasons, note }
 *   ignore：{ at, notebookId, stage, lessonNumber, code, detail }
 *   steer / sample_edit（课程会话，D1 起）：只进库，不写 JSONL（没有旧消费方）。
 * JSONL 目录可用 YUKE_FEEDBACK_JSONL_DIR 改到别处（门禁用临时目录，绝不往仓库台账里写测试数据）。
 */
const fs = require('fs');
const path = require('path');

const KINDS = Object.freeze(['reject', 'ignore', 'steer', 'sample_edit']);
const JSONL_FILES = Object.freeze({ reject: 'reject-ledger.jsonl', ignore: 'review-ignore-ledger.jsonl' });
const DEFAULT_DIR = path.join(__dirname, '../../../.claude/autopilot');

function pgOn() { return Boolean(process.env.YUKE_PG_URL); }
function pg() { return require('../database/pg/client'); }
function jsonlDir() { return process.env.YUKE_FEEDBACK_JSONL_DIR || DEFAULT_DIR; }
function jsonlPath(kind) { return JSONL_FILES[kind] ? path.join(jsonlDir(), JSONL_FILES[kind]) : null; }

/** 当前租户（与 db-pg.resolveTenant 同口径：Web 请求上下文的用户 → YUKE_TENANT → _system） */
function currentTenant() {
  try {
    const ctx = require('../../server/context');
    const u = typeof ctx.currentUserId === 'function' ? ctx.currentUserId() : null;
    if (u) return String(u);
  } catch (_) { /* 非 Web 环境：没有 context 模块 */ }
  return process.env.YUKE_TENANT || '_system';
}

// ── 按需建表（同 norm-pack-store：进程内一次；两进程并发首跑撞 pg_type 唯一键 → 重试一次）──
const TABLE_SQL = path.join(__dirname, '../database/pg/schema-teacher-feedback.sql');
let tablePromise = null;
function ddlStatements() {
  // 先去掉整行注释再按语句末尾的「;」拆（逐条跑：参数化 query 不接受多语句）
  const sql = fs.readFileSync(TABLE_SQL, 'utf8').replace(/\r\n/g, '\n').split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');
  return sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
}
/**
 * 读路径不建表：表还不存在（本环境从没记过反馈）→ 直接当 0 条；表已建过（本进程）→ 不再查目录。
 *   只读的复核是否查库还先看课程标记（mayHaveFeedback）——D0 实测：pglite + 单调假钟下，复核里每多一次查询
 *   （哪怕只是查目录），其后用例的报告 spanMs 就差 1ms，广纺织金样会挂。
 */
let tableSeen = false;
async function tableExists() {
  if (tableSeen) return true;
  await pg().ensureSchema();
  const r = await pg().query("SELECT to_regclass('teacher_feedback') IS NOT NULL AS ok", []);
  tableSeen = Boolean(r.rows[0] && r.rows[0].ok);
  return tableSeen;
}
async function ensureTable() {
  if (!tablePromise) {
    tablePromise = (async () => {
      await pg().ensureSchema();
      for (const st of ddlStatements()) {
        try { await pg().query(st); } catch (e) {
          if (!/already exists|duplicate key/i.test(String(e && e.message))) throw e;
          await pg().query(st);
        }
      }
      tableSeen = true;
    })().catch((e) => { tablePromise = null; throw e; });
  }
  return tablePromise;
}

// ── JSONL（旧台账；JSON 账本模式下是唯一来源，服务器账本下是双写副本）──
function readJsonl(kind) {
  const f = jsonlPath(kind);
  if (!f || !fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
function appendJsonl(kind, rec) {
  const f = jsonlPath(kind);
  if (!f) return false;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(rec) + '\n', 'utf8');
  return true;
}

// ── 旧记录 ⇄ 库行 ──────────────────────────────────────────────────────────
function rowFromRecord(kind, rec) {
  if (kind === 'reject') {
    return { notebookId: rec.notebookId, lessonNumber: rec.lessonNumber, stage: rec.stage, artifactId: rec.artifactId || null,
      reasons: Array.isArray(rec.reasons) ? rec.reasons : [], text: rec.note || '', meta: { machineStatus: rec.machineStatus || '' }, at: rec.at };
  }
  if (kind === 'ignore') {
    return { notebookId: rec.notebookId, lessonNumber: rec.lessonNumber, stage: rec.stage, artifactId: null,
      reasons: [], text: rec.detail || '', meta: { code: rec.code || '' }, at: rec.at };
  }
  return { notebookId: rec.notebookId, lessonNumber: rec.lessonNumber || null, stage: rec.stage || null, artifactId: rec.artifactId || null,
    reasons: Array.isArray(rec.reasons) ? rec.reasons : [], text: rec.text || '', meta: rec.meta || null, at: rec.at };
}
const isoOf = (v) => (v ? new Date(v).toISOString() : null);
function recordFromRow(r) {
  const meta = r.meta && typeof r.meta === 'object' ? r.meta : {};
  const reasons = Array.isArray(r.reasons) ? r.reasons : [];
  const base = { at: isoOf(r.created_at), notebookId: Number(r.notebook_id), stage: r.stage || '', lessonNumber: Number(r.lesson_number) || 0 };
  if (r.kind === 'reject') return { ...base, artifactId: Number(r.artifact_id) || 0, machineStatus: String(meta.machineStatus || ''), reasons, note: r.text || '' };
  if (r.kind === 'ignore') return { ...base, code: String(meta.code || ''), detail: r.text || '' };
  return { ...base, id: Number(r.id), kind: r.kind, artifactId: Number(r.artifact_id) || 0, reasons, text: r.text || '', meta };
}

/**
 * 记一条反馈。服务器账本：写库（为准）+ reject/ignore 双写 JSONL（失败只告警）；JSON 账本：只写 JSONL（与改动前一致）。
 * @param {'reject'|'ignore'|'steer'|'sample_edit'} kind
 * @param {Object} rec  旧 JSONL 记录形状（reject / ignore）或 { notebookId, lessonNumber, stage, artifactId, reasons, text, meta, at }
 */
async function record(kind, rec, { tenant = null, jsonl = true } = {}) {   // jsonl:false = 只写库（存量导入用，不重复追加 JSONL）
  if (!KINDS.includes(kind)) throw new Error(`teacher-feedback：未知 kind ${kind}`);
  if (!pgOn()) {
    if (JSONL_FILES[kind]) appendJsonl(kind, rec);
    return { store: 'jsonl' };
  }
  await ensureTable();
  const t = String(tenant || currentTenant());
  const row = rowFromRecord(kind, rec);
  const r = await pg().query(
    `INSERT INTO teacher_feedback (tenant, notebook_id, kind, lesson_number, stage, artifact_id, reasons, text, meta, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10) RETURNING id`,
    [t, Number(row.notebookId) || 0, kind, row.lessonNumber == null ? null : Number(row.lessonNumber) || 0, row.stage == null ? null : String(row.stage),
      row.artifactId ? Number(row.artifactId) : null, JSON.stringify(row.reasons || []), String(row.text || ''), row.meta == null ? null : JSON.stringify(row.meta), row.at || new Date().toISOString()]);
  if (JSONL_FILES[kind] && jsonl) {
    try { appendJsonl(kind, rec); } catch (e) { console.warn(`[teacher-feedback] JSONL 双写失败（库里已记）：${e.message}`); }
  }
  return { store: 'pg', id: Number(r.rows[0] && r.rows[0].id) };
}

/**
 * 读反馈（旧记录形状，按写入顺序）。服务器账本只读本租户；JSON 账本读 JSONL（与改动前一致：不分租户）。
 * @param {{ notebookId?, stage? }} filter  不传 = 本租户全部
 */
async function list(kind, { notebookId = null, stage = null, tenant = null } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`teacher-feedback：未知 kind ${kind}`);
  if (!pgOn()) {
    return readJsonl(kind).filter((r) => (notebookId == null || r.notebookId === notebookId) && (stage == null || r.stage === stage));
  }
  if (!(await tableExists())) return [];
  const params = [String(tenant || currentTenant()), kind];
  let where = 'tenant = $1 AND kind = $2';
  if (notebookId != null) { params.push(Number(notebookId)); where += ` AND notebook_id = $${params.length}`; }
  if (stage != null) { params.push(String(stage)); where += ` AND stage = $${params.length}`; }
  const r = await pg().query(`SELECT * FROM teacher_feedback WHERE ${where} ORDER BY id`, params);
  return r.rows.map(recordFromRow);
}

/**
 * 这门课在服务器账本里有没有记过反馈（课程上的标记 notebook.hasTeacherFeedback，记第一条时写上）。
 *   只读的复核（v2:reviewStageBatch）据此决定要不要查库：没记过就不查——
 *   ① 省两次查询；② 广纺织金样捕获器（pglite + 单调假钟）对"多一次查询"都敏感：D0 实测只读路径每次复核多查两次库，
 *   其后用例的报告 spanMs 就差 1ms（pglite 写文件取时间）。标记跟着课程走，天然按租户隔离（B 校同 id 的课没有这个标记）。
 *   JSON 账本：一律 true（与改动前一样每次读 JSONL）。
 */
function mayHaveFeedback(notebook) {
  if (!pgOn()) return true;
  return Boolean(notebook && notebook.hasTeacherFeedback === true);
}
/** 记完第一条后给课程打标记（服务器账本；课程不存在 / 已有标记 → 不写） */
async function markNotebook(db, notebookId) {
  if (!pgOn() || !db || typeof db.getNotebookById !== 'function') return false;
  const nb = await db.getNotebookById(Number(notebookId));
  if (!nb || nb.hasTeacherFeedback === true) return false;
  await db.updateNotebook(Number(notebookId), { hasTeacherFeedback: true });
  return true;
}

// Rule candidates can cite only a concrete sample edit recorded for the
// authenticated teacher and course. Older unversioned rows remain readable
// through list(), but cannot serve as evidence for a reusable rule.
async function ruleEvidence(db, { notebookId, feedbackId }) {
  if (!pgOn() || db?.kind !== 'pg' || !db.tenant) return null;
  if (![notebookId, feedbackId].every(id => Number.isSafeInteger(id) && id > 0)) return null;
  if (!(await tableExists())) return null;
  const { rows: [row] } = await pg().query(
    `SELECT * FROM teacher_feedback
     WHERE tenant = $1 AND notebook_id = $2 AND id = $3 AND kind = 'sample_edit'`,
    [db.tenant, notebookId, feedbackId],
  );
  return evidenceFromRow(row);
}

function evidenceFromRow(row) {
  const revisions = row?.meta?.revisionEvidence || row?.meta;
  const before = revisions?.before;
  const after = revisions?.after;
  if (row?.meta?.action !== 'approveSample' || row.meta.hasReason !== true || !row.text?.trim()
    || !row.stage || !row.lesson_number || !row.artifact_id
    || ![before, after].every(item => Number.isSafeInteger(item?.artifactId) && item.artifactId > 0
      && /^[a-f0-9]{40}$/.test(item.hash))
    || before.hash === after.hash || (!row.meta.revisionEvidence && Number(row.artifact_id) !== after.artifactId)) return null;
  return {
    feedbackId: Number(row.id), notebookId: Number(row.notebook_id), stage: row.stage, lessonNumber: row.lesson_number,
    reason: row.text.trim(), recordedAt: isoOf(row.created_at),
    before: { artifactId: before.artifactId, hash: before.hash },
    after: { artifactId: after.artifactId, hash: after.hash },
  };
}

async function listRuleEvidence(db, notebookId) {
  if (!pgOn() || db?.kind !== 'pg' || !db.tenant || !(await tableExists())) return [];
  const { rows } = await pg().query(
    `SELECT * FROM teacher_feedback WHERE tenant=$1 AND notebook_id=$2 AND kind='sample_edit'
     ORDER BY id DESC LIMIT 100`, [db.tenant, notebookId],
  );
  return rows.map(evidenceFromRow).filter(Boolean);
}

// Offline projection only, retaining no free text or identifiers. Legacy unscoped files are excluded.
async function correctionCounts(db, notebookId) {
  if (!pgOn() || !db?.tenant || !await db.getNotebookById(Number(notebookId))) return [];
  const counts=new Map();
  for(const kind of ['reject','steer','sample_edit']) {
    const rows=await list(kind,{notebookId:Number(notebookId),tenant:db.tenant});
    for(const row of rows) if (['prep','blueprint','schedule','design','ppt','lecture','quiz','homework','video','report'].includes(row.stage))
      counts.set(row.stage,(counts.get(row.stage)||0)+1);
  }
  return [...counts].map(([stage,occurrences])=>({stage,kind:'teacher_correction',scope:'lesson',occurrences}));
}
module.exports = { correctionCounts, KINDS, JSONL_FILES, pgOn, mayHaveFeedback, markNotebook, jsonlDir, jsonlPath, currentTenant, ensureTable, record, list, readJsonl, recordFromRow, rowFromRecord, ruleEvidence, listRuleEvidence };
