#!/usr/bin/env node
'use strict';
/**
 * migrate-json-to-pg.js — 把 db-simple 的单 JSON 库导入 Postgres（账本改造 批 1 · 2026-09-07）
 *
 * 原则：
 *   · 逐字段原样搬——每个集合的每条记录整个 doc 进 jsonb，索引列由 db-pg 同一套 *Cols() 派生，
 *     不经过 createXxx()（那会重算 id / 默认值），迁完的库与 JSON 逐字段相等。
 *   · 可对账——`--verify` 迁完立刻反向导出成 db-simple 形状，与源文件逐集合逐条深比较，
 *     有一处不同就退出码 1（这是批 1 的完成判据之一）。
 *   · 不覆盖——目标租户已有数据默认拒绝；`--replace` 才先清该租户再导。
 *   · JSON 文件只读，不动。
 *
 * 用法：
 *   # 服务器布局：<dataRoot>/users/<邀请码>/userData/course-designer-data.json，每个用户一个租户
 *   YUKE_PG_URL=postgres://... node scripts/deploy/migrate-json-to-pg.js --data-root /opt/yuke/data --verify
 *   # 单文件
 *   YUKE_PG_URL=pglite://./pgdata node scripts/deploy/migrate-json-to-pg.js --file x.json --tenant YK-XXXX --verify
 *   # 只看清点，不写
 *   node scripts/deploy/migrate-json-to-pg.js --data-root /opt/yuke/data --dry-run
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');

const ARRAY_COLLECTIONS = [
  // [JSON 键, 表名, 列派生器名（db-pg 实例方法）, id 列取法]
  ['notebooks', 'notebooks', '_notebookCols', 'num'],
  ['frameworks', 'frameworks', '_frameworkCols', 'num'],
  ['modules', 'modules', '_moduleCols', 'num'],
  ['artifacts', 'artifacts', '_artifactCols', 'num'],
  ['operations', 'operations', '_operationCols', 'num'],
  ['backendEvents', 'backend_events', '_eventCols', 'num'],
  ['resources', 'resources', '_resourceCols', 'num'],
  ['agent_memories', 'agent_memories', null, 'num'],
  ['generation_audit', 'generation_audit', null, 'text'],
  ['schoolPresets', 'school_presets', null, 'text'],
];
const KEYED_BY_NOTEBOOK = [
  ['workflowStates', 'workflow_states', 'array'],     // 数组，元素带 notebookId
  ['agent_pause_states', 'agent_pause_states', 'array'],
  ['sessions', 'sessions', 'object'],                 // 对象，键 = notebookId
];
const KV = [['settings', 'settings'], ['globalState', 'global_state']];
const ALL_TABLES = ['notebooks', 'frameworks', 'modules', 'artifacts', 'operations', 'backend_events', 'workflow_states', 'resources', 'settings', 'agent_memories', 'agent_pause_states', 'generation_audit', 'sessions', 'school_presets', 'global_state'];

function J(v) { return JSON.stringify(v === undefined ? null : v); }
function safeInt(v) { const n = Number(v); return Number.isSafeInteger(n) ? n : null; }

function loadJson(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  return JSON.parse(raw);
}

/** 清点：每个集合多少条，哪些记录 id 不合法（进不了 bigint 主键） */
function inspect(data) {
  const counts = {}; const problems = [];
  for (const [key, table, , idKind] of ARRAY_COLLECTIONS) {
    const arr = Array.isArray(data[key]) ? data[key] : [];
    counts[key] = arr.length;
    if (idKind === 'num') {
      const seen = new Set();
      arr.forEach((doc, i) => {
        const id = safeInt(doc && doc.id);
        if (id === null) problems.push(`${key}[${i}] id 不是安全整数：${JSON.stringify(doc && doc.id)}`);
        else if (seen.has(id)) problems.push(`${key}[${i}] id 重复：${id}`);
        seen.add(id);
      });
    }
  }
  for (const [key, table, shape] of KEYED_BY_NOTEBOOK) {
    if (shape === 'array') {
      const arr = Array.isArray(data[key]) ? data[key] : [];
      counts[key] = arr.length;
      const seen = new Set();
      arr.forEach((doc, i) => {
        const nb = safeInt(doc && doc.notebookId);
        if (nb === null) problems.push(`${key}[${i}] notebookId 不是安全整数：${JSON.stringify(doc && doc.notebookId)}`);
        else if (seen.has(nb)) problems.push(`${key}[${i}] notebookId 重复：${nb}（同一课两份状态，只能留一份）`);
        seen.add(nb);
      });
    } else {
      const obj = data[key] && typeof data[key] === 'object' ? data[key] : {};
      counts[key] = Object.keys(obj).length;
      for (const k of Object.keys(obj)) if (safeInt(k) === null) problems.push(`${key}.${k} 键不是安全整数`);
    }
  }
  for (const [key] of KV) counts[key] = Object.keys(data[key] && typeof data[key] === 'object' ? data[key] : {}).length;
  return { counts, problems };
}

async function tenantRowCount(client, tenant) {
  let total = 0;
  for (const t of ALL_TABLES) {
    const r = await client.query(`SELECT count(*)::int AS n FROM ${t} WHERE tenant = $1`, [tenant]);
    total += Number(r.rows[0].n) || 0;
  }
  return total;
}

/**
 * 导入一个 JSON 库到一个租户。返回 { counts, problems }。
 * opts.replace：先清该租户；否则租户非空即抛错。
 */
async function migrateData(data, tenant, opts = {}) {
  const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
  const DatabaseManagerPg = require(path.join(ROOT, 'src/main/database/db-pg.js'));
  const db = DatabaseManagerPg.fromTenant(tenant);
  const { counts, problems } = inspect(data);
  if (problems.length && !opts.force) {
    throw new Error(`源数据有 ${problems.length} 条进不了库（--force 可跳过这些记录）：\n  ` + problems.slice(0, 20).join('\n  '));
  }
  await client.ensureSchema();
  const existing = await tenantRowCount(client, tenant);
  if (existing > 0 && !opts.replace) throw new Error(`租户 ${tenant} 已有 ${existing} 行，拒绝覆盖（--replace 才清掉重导）`);

  await client.transaction(async (q) => {
    for (const t of ALL_TABLES) await q(`DELETE FROM ${t} WHERE tenant = $1`, [tenant]);
    const skipped = [];
    for (const [key, table, colsFn, idKind] of ARRAY_COLLECTIONS) {
      const arr = Array.isArray(data[key]) ? data[key] : [];
      const seen = new Set();
      for (const doc of arr) {
        if (!doc || typeof doc !== 'object') { skipped.push(`${key}: 非对象记录`); continue; }
        let row;
        if (colsFn) row = { tenant, ...db[colsFn](doc) };
        else if (table === 'agent_memories') row = { tenant, notebook_id: safeInt(doc.notebookId), doc: J(doc) };
        else if (table === 'generation_audit') row = { tenant, notebook_id: safeInt(doc.notebookId), created_at: typeof doc.createdAt === 'string' ? doc.createdAt : null, doc: J(doc) };
        else row = { tenant, doc: J(doc) };
        if (idKind === 'num') {
          const id = safeInt(doc.id);
          if (id === null || seen.has(id)) { skipped.push(`${key}: id ${JSON.stringify(doc.id)} 不合法/重复`); continue; }
          seen.add(id); row.id = id;
        } else {
          row.id = doc.id == null ? null : String(doc.id);
        }
        await db._insertPlain(q, table, row);
      }
    }
    for (const [key, table, shape] of KEYED_BY_NOTEBOOK) {
      const seen = new Set();
      const entries = shape === 'array'
        ? (Array.isArray(data[key]) ? data[key] : []).map((doc) => [doc && doc.notebookId, doc])
        : Object.entries(data[key] && typeof data[key] === 'object' ? data[key] : {});
      for (const [k, doc] of entries) {
        const nb = safeInt(k);
        if (nb === null || seen.has(nb) || !doc || typeof doc !== 'object') { skipped.push(`${key}: notebookId ${JSON.stringify(k)} 不合法/重复`); continue; }
        seen.add(nb);
        await q(`INSERT INTO ${table} (tenant, notebook_id, doc) VALUES ($1, $2, $3::jsonb)`, [tenant, nb, J(doc)]);
      }
    }
    for (const [key, table] of KV) {
      const obj = data[key] && typeof data[key] === 'object' ? data[key] : {};
      for (const [k, v] of Object.entries(obj)) {
        if (v === undefined) continue;
        await q(`INSERT INTO ${table} (tenant, key, value) VALUES ($1, $2, $3::jsonb) ON CONFLICT (tenant, key) DO UPDATE SET value = EXCLUDED.value`, [tenant, String(k), J(v)]);
      }
    }
    if (skipped.length) counts._skipped = skipped;
  });
  return { counts, problems };
}

/** 反向导出成 db-simple 形状（集合顺序按 seq，与 JSON 数组顺序一致） */
async function exportTenant(tenant) {
  const client = require(path.join(ROOT, 'src/main/database/pg/client.js'));
  await client.ensureSchema();
  const out = {};
  for (const [key, table] of ARRAY_COLLECTIONS) {
    const r = await client.query(`SELECT doc FROM ${table} WHERE tenant = $1 ORDER BY seq`, [tenant]);
    out[key] = r.rows.map((x) => x.doc);
  }
  for (const [key, table, shape] of KEYED_BY_NOTEBOOK) {
    const r = await client.query(`SELECT notebook_id, doc FROM ${table} WHERE tenant = $1 ORDER BY seq`, [tenant]);
    if (shape === 'array') out[key] = r.rows.map((x) => x.doc);
    else { out[key] = {}; for (const x of r.rows) out[key][String(x.notebook_id)] = x.doc; }
  }
  for (const [key, table] of KV) {
    const r = await client.query(`SELECT key, value FROM ${table} WHERE tenant = $1 ORDER BY key`, [tenant]);
    out[key] = {}; for (const x of r.rows) out[key][x.key] = x.value;
  }
  return out;
}

/** 归一化：JSON 往返（去 undefined）+ 键排序 */
function normalize(v) {
  const j = JSON.parse(JSON.stringify(v === undefined ? null : v));
  const sortKeys = (x) => {
    if (Array.isArray(x)) return x.map(sortKeys);
    if (x && typeof x === 'object') { const o = {}; for (const k of Object.keys(x).sort()) o[k] = sortKeys(x[k]); return o; }
    return x;
  };
  return sortKeys(j);
}
/** 逐集合逐条比较，返回差异列表（路径 + 摘要） */
function compare(source, exported, { max = 30 } = {}) {
  const diffs = [];
  const walk = (a, b, p) => {
    if (diffs.length >= max) return;
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b)) { diffs.push(`${p}: 一边是数组一边不是`); return; }
      if (a.length !== b.length) { diffs.push(`${p}: 长度 ${a.length} vs ${b.length}`); }
      for (let i = 0; i < Math.min(a.length, b.length); i++) walk(a[i], b[i], `${p}[${i}]`);
      return;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      for (const k of keys) walk(a[k], b[k], `${p}.${k}`);
      return;
    }
    if (a !== b) diffs.push(`${p}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  };
  const keys = [...ARRAY_COLLECTIONS.map((c) => c[0]), ...KEYED_BY_NOTEBOOK.map((c) => c[0]), ...KV.map((c) => c[0])];
  for (const k of keys) {
    const sv = source[k] === undefined ? (k === 'sessions' || k === 'settings' || k === 'globalState' ? {} : []) : source[k];
    walk(normalize(sv), normalize(exported[k]), k);
  }
  return diffs;
}

/** 服务器布局扫描：<root>/users/<id>/userData/course-designer-data.json */
function listTenantFiles(dataRoot) {
  const usersDir = path.join(dataRoot, 'users');
  if (!fs.existsSync(usersDir)) return [];
  return fs.readdirSync(usersDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ tenant: e.name, file: path.join(usersDir, e.name, 'userData', 'course-designer-data.json') }))
    .filter((x) => fs.existsSync(x.file));
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const has = (name) => argv.includes(name);
  const jobs = [];
  if (opt('--file')) jobs.push({ tenant: opt('--tenant') || '_system', file: opt('--file') });
  else if (opt('--data-root')) jobs.push(...listTenantFiles(opt('--data-root')));
  else { console.error('用法：--data-root <dir> | --file <json> --tenant <id>  [--verify] [--replace] [--dry-run] [--force]'); process.exit(2); }
  if (!jobs.length) { console.error('没有找到任何 JSON 库'); process.exit(2); }
  if (!has('--dry-run') && !process.env.YUKE_PG_URL) { console.error('未设置 YUKE_PG_URL'); process.exit(2); }

  let failed = 0;
  for (const job of jobs) {
    const data = loadJson(job.file);
    const { counts, problems } = inspect(data);
    const total = Object.values(counts).reduce((s, n) => s + (typeof n === 'number' ? n : 0), 0);
    console.log(`\n▶ 租户 ${job.tenant} ← ${job.file}`);
    console.log('  清点：' + Object.entries(counts).filter(([, n]) => typeof n === 'number').map(([k, n]) => `${k}=${n}`).join(' · ') + ` · 合计 ${total}`);
    if (problems.length) { console.log(`  ⚠ ${problems.length} 条进不了库：`); problems.slice(0, 10).forEach((p) => console.log('    · ' + p)); }
    if (has('--dry-run')) continue;
    try {
      const r = await migrateData(data, job.tenant, { replace: has('--replace'), force: has('--force') });
      if (r.counts._skipped) console.log(`  ⚠ 跳过 ${r.counts._skipped.length} 条：` + r.counts._skipped.slice(0, 5).join('；'));
      console.log('  ✓ 已导入');
      if (has('--verify')) {
        const back = await exportTenant(job.tenant);
        const diffs = compare(data, back);
        if (diffs.length) { failed += 1; console.log(`  ✗ 反向对账有 ${diffs.length} 处不同：`); diffs.forEach((d) => console.log('    · ' + d)); }
        else console.log('  ✓ 反向导出与源文件逐字段相等');
      }
    } catch (e) {
      failed += 1;
      console.log('  ✗ ' + e.message);
    }
  }
  try { require(path.join(ROOT, 'src/main/database/db-pg.js')).closeAll(); } catch (_) { /* ignore */ }
  console.log(`\n[migrate-json-to-pg] ${jobs.length} 个租户 · 失败 ${failed}`);
  process.exit(failed ? 1 : 0);
}

module.exports = { migrateData, exportTenant, compare, inspect, loadJson, listTenantFiles, normalize };
if (require.main === module) main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
