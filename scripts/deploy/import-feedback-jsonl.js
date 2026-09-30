#!/usr/bin/env node
'use strict';
/**
 * import-feedback-jsonl.js — 把旧台账 JSONL 一次性导进 teacher_feedback（2026-09-30 课程会话重构 D0 · 存量迁移）
 *
 * 为什么要：D0 起服务器账本下复核的「忽略」/ 附带的「不满意」只读库（按租户）。部署前写在代码目录
 *   .claude/autopilot/{reject-ledger,review-ignore-ledger}.jsonl 里的旧记录不在库里——不导入的话，老师以前点过「忽略」的
 *   质检问题会重新冒出来。旧记录没有租户字段：按 notebookId 在 notebooks 表里找**唯一**拥有这门课的租户，找到才导；
 *   找不到 / 多个租户同 id → 跳过并列出（宁可不导，不导错租户）。
 *
 * 幂等：同一租户 + 类别 + notebookId + 时间 + 文字已在库 → 跳过。导入后给该课打 hasTeacherFeedback 标记（复核才会查库）。
 * 默认只演练（--dry-run），加 --apply 才写库。JSONL 原文件不动。
 *
 * 用法（服务器上，env 同 Web 服务）：
 *   YUKE_PG_URL=... node scripts/deploy/import-feedback-jsonl.js            演练：打印会导入 / 跳过多少条
 *   YUKE_PG_URL=... node scripts/deploy/import-feedback-jsonl.js --apply    写库
 *   可选 --dir <目录>：JSONL 所在目录（默认同存取模块：YUKE_FEEDBACK_JSONL_DIR 或 <代码目录>/.claude/autopilot）
 *
 * 2026-09-30 部署准备：改为**服务器启动时自动跑一次**（server.js 在 listen 之后调 autoImport；服务器 ssh 常年不可用，老师跑不了脚本）。
 *   · JSONL 的真实位置（查过 deploy.sh / .gitignore / systemd 单元）：生产 = /opt/yuke/app/.claude/autopilot/（代码目录；单元没设
 *     YUKE_FEEDBACK_JSONL_DIR）。reject-ledger.jsonl 被 .gitignore 忽略；review-ignore-ledger.jsonl 是入库文件、服务器上被追加过。
 *     deploy.sh 正常部署走 `git pull --ff-only`——本地改过的入库文件只要进来的提交没碰它就原样保留，被忽略的文件不受影响；
 *     只有 `--rollback`（git reset --hard）会把 review-ignore-ledger.jsonl 打回仓库版本。所以导入读的就是存取模块同一个目录（jsonlDir），
 *     并且在新版第一次启动时就导，赶在任何回滚之前。
 *   · 幂等两层：① 数据目录标记 feedback-jsonl-import.json 记上次成功时两本 JSONL 的内容指纹（sha256）——没变就整趟跳过（零查询）；
 *     ② 指纹变了（双写追加了新行）才逐条跑，逐条按「租户 + 类别 + notebookId + 时间 + 文字」去重（原有机制），重复跑条数不变。
 *   · 表按需建：一条要写的都没有就不建 teacher_feedback（门禁「只读不建表」不受影响）。
 *   · 失败只告警、不阻断启动；结果（含失败原因）写进同一个标记文件，平台管理员 GET /api/admin/feedback-import 可看，POST 可强制重跑。
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const MARK_NAME = 'feedback-jsonl-import.json';

async function importFeedbackJsonl({ apply = false, dir = null, log = console.log } = {}) {
  if (!process.env.YUKE_PG_URL) throw new Error('需要 YUKE_PG_URL（服务器账本）；JSON 账本本来就读 JSONL，不用导');
  if (dir) process.env.YUKE_FEEDBACK_JSONL_DIR = dir;
  const feedback = require(path.join(ROOT, 'src/main/services/teacher-feedback-store.service.js'));
  const pg = require(path.join(ROOT, 'src/main/database/pg/client.js'));
  const Pg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
  await pg.ensureSchema();
  let tableReady = false;   // 按需建表：真有一条要写才建（没东西可导的环境不多出一张表）
  const ownerCache = new Map();
  const ownersOf = async (nbId) => {
    if (!ownerCache.has(nbId)) ownerCache.set(nbId, (await pg.query('SELECT tenant FROM notebooks WHERE id = $1', [nbId])).rows.map((r) => r.tenant));
    return ownerCache.get(nbId);
  };
  const exists = async (tenant, kind, rec) => {
    const has = (await pg.query("SELECT to_regclass('teacher_feedback') IS NOT NULL AS ok", [])).rows[0].ok;
    if (!has) return false;
    const row = feedback.rowFromRecord(kind, rec);
    const r = await pg.query('SELECT 1 FROM teacher_feedback WHERE tenant = $1 AND kind = $2 AND notebook_id = $3 AND created_at = $4 AND text = $5 LIMIT 1',
      [tenant, kind, Number(row.notebookId) || 0, row.at || null, String(row.text || '')]);
    return r.rows.length > 0;
  };
  const report = { imported: 0, duplicate: 0, noOwner: [], ambiguous: [], marked: 0, byKind: {} };
  const marked = new Set();
  for (const kind of ['reject', 'ignore']) {
    const recs = feedback.readJsonl(kind);
    report.byKind[kind] = { total: recs.length, imported: 0 };
    for (const rec of recs) {
      const nbId = Number(rec && rec.notebookId);
      if (!(nbId > 0) || !rec.at) { report.noOwner.push({ kind, notebookId: rec && rec.notebookId, why: '记录缺 notebookId / at' }); continue; }
      const owners = await ownersOf(nbId);
      if (owners.length === 0) { report.noOwner.push({ kind, notebookId: nbId }); continue; }
      if (owners.length > 1) { report.ambiguous.push({ kind, notebookId: nbId, tenants: owners }); continue; }
      const tenant = owners[0];
      if (await exists(tenant, kind, rec)) { report.duplicate++; continue; }
      if (apply) {
        if (!tableReady) { await feedback.ensureTable(); tableReady = true; }
        await feedback.record(kind, rec, { tenant, jsonl: false });
        if (!marked.has(`${tenant}:${nbId}`)) {
          marked.add(`${tenant}:${nbId}`);
          if (await feedback.markNotebook(Pg.fromTenant(tenant), nbId)) report.marked++;
        }
      }
      report.imported++; report.byKind[kind].imported++;
    }
  }
  log(`[import-feedback-jsonl] ${apply ? '已写库' : '演练（加 --apply 才写库）'}：导入 ${report.imported} 条（reject ${report.byKind.reject.imported}/${report.byKind.reject.total} · ignore ${report.byKind.ignore.imported}/${report.byKind.ignore.total}）· 已在库跳过 ${report.duplicate} · 找不到课程 ${report.noOwner.length} · 多租户同 id ${report.ambiguous.length}${apply ? ` · 打标记 ${report.marked} 门课` : ''}`);
  for (const x of report.ambiguous.slice(0, 20)) log(`  多租户同 id，未导：${x.kind} notebookId=${x.notebookId} 租户=${x.tenants.join('/')}`);
  return report;
}

// ── 启动自动导入（2026-09-30 部署准备）─────────────────────────────────────
function markPath(dataRoot) { return dataRoot ? path.join(dataRoot, MARK_NAME) : null; }
/** 两本 JSONL 的内容指纹（目录 + 文件名 + 全文；文件不存在记 missing） */
function jsonlFingerprint() {
  const feedback = require(path.join(ROOT, 'src/main/services/teacher-feedback-store.service.js'));
  const h = crypto.createHash('sha256');
  const files = {};
  h.update(String(feedback.jsonlDir()));
  for (const kind of ['reject', 'ignore']) {
    const fp = feedback.jsonlPath(kind);
    let buf = null;
    try { buf = fs.readFileSync(fp); } catch (_) { buf = null; }
    h.update(`\n${kind}:`); h.update(buf || 'missing');
    files[kind] = { path: fp, bytes: buf ? buf.length : null };
  }
  return { fingerprint: h.digest('hex'), dir: feedback.jsonlDir(), files };
}
function lastImport(dataRoot) {
  const mp = markPath(dataRoot);
  try { return mp && fs.existsSync(mp) ? JSON.parse(fs.readFileSync(mp, 'utf8')) : null; } catch (_) { return null; }
}
function writeMark(dataRoot, doc) {
  const mp = markPath(dataRoot);
  if (!mp) return;
  try { const tmp = `${mp}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n'); fs.renameSync(tmp, mp); } catch (e) { console.warn('[feedback-import] 写导入回执失败：' + e.message); }
}
let running = null;
/**
 * 启动时（或管理员 POST）自动导入：幂等、失败不抛（返回 {ok:false, error}）。
 * @param {{ dataRoot, force?, who?, log? }} o  force = 忽略指纹强制逐条跑（仍按内容去重）
 * @returns {{ ok, skipped?, at, by, fingerprint, dir, files, report? , error? }}
 */
async function autoImport({ dataRoot, force = false, who = '', log = console.log } = {}) {
  if (running) return running;
  running = (async () => {
    const at = new Date().toISOString();
    let fpInfo = null;
    try {
      if (!process.env.YUKE_PG_URL) return { ok: true, skipped: 'json-ledger', at, note: 'JSON 账本模式本来就读 JSONL，不用导' };
      fpInfo = jsonlFingerprint();
      const last = lastImport(dataRoot);
      if (!force && last && last.ok === true && last.fingerprint === fpInfo.fingerprint) {
        return { ...last, skipped: 'unchanged', checkedAt: at };
      }
      const report = await importFeedbackJsonl({ apply: true, log: (m) => log(m) });
      const doc = { ok: true, at, by: String(who || ''), fingerprint: fpInfo.fingerprint, dir: fpInfo.dir, files: fpInfo.files,
        report: { imported: report.imported, duplicate: report.duplicate, marked: report.marked, byKind: report.byKind, noOwner: report.noOwner.length, ambiguous: report.ambiguous.length, ambiguousSample: report.ambiguous.slice(0, 20) } };
      writeMark(dataRoot, doc);
      return doc;
    } catch (e) {
      const doc = { ok: false, at, by: String(who || ''), error: String(e && e.message || e).slice(0, 500), ...(fpInfo ? { dir: fpInfo.dir, files: fpInfo.files } : {}) };
      writeMark(dataRoot, doc);   // 失败也留回执（不记指纹 → 下次启动会再试）
      return doc;
    }
  })();
  try { return await running; } finally { running = null; }
}

module.exports = { importFeedbackJsonl, autoImport, lastImport, jsonlFingerprint, MARK_NAME };

if (require.main === module) {
  const args = process.argv.slice(2);
  const di = args.indexOf('--dir');
  importFeedbackJsonl({ apply: args.includes('--apply'), dir: di >= 0 ? path.resolve(args[di + 1]) : null })
    .then(async () => { try { await require(path.join(ROOT, 'src/main/database/db-pg.js')).closeAll(); } catch (_) { /* ignore */ } process.exit(0); })
    .catch((e) => { console.error(e && e.stack || e); process.exit(1); });
}
