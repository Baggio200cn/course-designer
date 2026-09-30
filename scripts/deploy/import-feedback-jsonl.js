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
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');

async function importFeedbackJsonl({ apply = false, dir = null, log = console.log } = {}) {
  if (!process.env.YUKE_PG_URL) throw new Error('需要 YUKE_PG_URL（服务器账本）；JSON 账本本来就读 JSONL，不用导');
  if (dir) process.env.YUKE_FEEDBACK_JSONL_DIR = dir;
  const feedback = require(path.join(ROOT, 'src/main/services/teacher-feedback-store.service.js'));
  const pg = require(path.join(ROOT, 'src/main/database/pg/client.js'));
  const Pg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
  await pg.ensureSchema();
  if (apply) await feedback.ensureTable();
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

module.exports = { importFeedbackJsonl };

if (require.main === module) {
  const args = process.argv.slice(2);
  const di = args.indexOf('--dir');
  importFeedbackJsonl({ apply: args.includes('--apply'), dir: di >= 0 ? path.resolve(args[di + 1]) : null })
    .then(async () => { try { await require(path.join(ROOT, 'src/main/database/db-pg.js')).closeAll(); } catch (_) { /* ignore */ } process.exit(0); })
    .catch((e) => { console.error(e && e.stack || e); process.exit(1); });
}
