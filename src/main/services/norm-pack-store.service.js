'use strict';
/**
 * norm-pack-store.service.js — 学校规范包存取（2026-09-30 课程会话重构 C3 · 方案 §2.4）
 *
 * 两处来源合并成一张「可选包」列表：
 *   · 内置包：src/main/norm-packs/*.json（经 shared/teaching-mode.normPackCatalog 取，深冻结，随代码发版）；
 *   · 库内包：平台表 norm_packs(id, version, doc, status, created_by, created_at)（DDL：database/pg/schema-norm-packs.sql，首次使用时建），
 *     由平台管理员 /api/admin/norm-packs 新建。
 *     **版本不可变**：编辑 = 插入 version+1 的新行，永不 UPDATE doc；已绑课程的快照在老师点「升级」前不变。
 *     库内包 id 不许与内置包同名（新学校用新 id）——内置包不会被库内同 id 高版本覆盖。
 *     库内包 match 一律 null：只经老师显式选包生效，绝不改动没选包课程的判定（广纺织金样逐字不变）。
 *
 * 课程绑定（老师显式选包，H14 纪律同 school-preset.service.apply）：
 *   applyToNotebook → notebook.normPackRef = { id, version } + notebook.normPack = 快照（extraRules 已落成文字）；
 *     units 只在这一步写入课程对应字段，且**只填老师没填的**（值为空 / 0），老师已填的一律不动；
 *   upgradeNotebook → 已绑课程换成该包最新版快照（units 不再写：升级不替老师改学时）。
 *
 * 纪律：
 *   · 判定只经 shared/teaching-mode（本文件不判五段、不判版式）；本文件零 AI。
 *   · extraRules 文字是包数据：内置包放 prompts/norm-packs/<id>/*.md（H5），库内包存在 doc 里（管理员录入的数据，不是代码里的 prompt）。
 *   · JSON 账本（没有 YUKE_PG_URL）：只列内置包、可选内置包；新建库内包回 NO_PACK_STORE。
 *
 * 可见性（2026-09-30 D 前拍板②）：包带 visibleTo（学校名或租户 id 列表；'*' = 所有人；空 = 仅平台管理员可见）。
 *   老师侧只经 listVisibleFor / applyToNotebook({ viewer }) 看到、选到「看得到」的包——判定唯一入口 shared/norm-pack.packVisibility
 *   （经 teaching-mode.normPackVisibility）：内置通用包人人可见；内置广纺织包只对学校命中广纺织（或已选用）的课程可见；
 *   cmri-fde 只对 visibleTo 命中（中国移动人工智能研究室）或已选用的课程可见；库内包按 visibleTo；本课程已选用的包一律可见（便于升级）。
 *   visibleTo 不进课程快照（快照里不留别校名单）；只有平台管理员的列表（listAll）带它。
 */
const fs = require('fs');
const path = require('path');
const tm = require('../../shared/teaching-mode');

const PROMPTS_ROOT = path.join(__dirname, '../../../prompts');
const RULES_DIR = path.join(PROMPTS_ROOT, 'norm-packs');
const UNIT_FIELDS = ['termsPerYear', 'weeksPerTerm', 'sessionsPerWeek', 'hoursPerSession', 'minutesPerHour'];
const STYLE_MODES = ['gnfz', 'reference'];
const PPT_REFS = ['required', 'not_required'];
const ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const MAX_RULES = 20;
const MAX_RULE_CHARS = 1000;
const MAX_VISIBLE = 50;
const MAX_VISIBLE_CHARS = 80;

class PackError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function pgOn() { return Boolean(process.env.YUKE_PG_URL); }
function pg() { return require('../database/pg/client'); }

// 按需建表（DDL 在 database/pg/schema-norm-packs.sql；不放 schema.sql 的原因写在该文件头）。
//   进程内只跑一次；API 与 Worker 两个进程同时首跑时 CREATE TABLE IF NOT EXISTS 偶发撞 pg_type 唯一键 → 重试一次即可。
const TABLE_SQL = path.join(__dirname, '../database/pg/schema-norm-packs.sql');
let tablePromise = null;
async function ensureTable() {
  if (!tablePromise) {
    tablePromise = (async () => {
      await pg().ensureSchema();
      const sql = fs.readFileSync(TABLE_SQL, 'utf8');
      try { await pg().query(sql); } catch (e) {
        if (!/already exists|duplicate key/i.test(String(e && e.message))) throw e;
        await pg().query(sql);
      }
    })().catch((e) => { tablePromise = null; throw e; });
  }
  return tablePromise;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

// ── 内置包 ──────────────────────────────────────────────────────────────────
function builtinPacks() { return tm.normPackCatalog(); }
function builtinById(id) { return builtinPacks().find((p) => p.id === id) || null; }
function isBuiltinId(id) { return Boolean(builtinById(String(id || ''))); }

// ── extraRules：内置包的 file 引用落成文字（路径只许在 prompts/norm-packs/ 下的 .md） ─────────────
function ruleText(r) {
  if (typeof r === 'string') return r.trim();
  const o = obj(r);
  if (!o) return '';
  if (typeof o.text === 'string' && o.text.trim()) return o.text.trim();
  if (typeof o.file === 'string' && o.file.trim()) {
    const abs = path.resolve(PROMPTS_ROOT, o.file.trim());
    if (!abs.startsWith(RULES_DIR + path.sep) || !abs.endsWith('.md')) throw new PackError('BAD_RULE_FILE', `规则文件必须在 prompts/norm-packs/ 下且是 .md：${o.file}`);
    return fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').trim();
  }
  return '';
}
function resolvedRules(pack) {
  const list = Array.isArray(pack && pack.extraRules) ? pack.extraRules : [];
  return list.map((r, i) => ({ id: (obj(r) && r.id) || `r${i + 1}`, text: ruleText(r) })).filter((r) => r.text);
}

/** 课程快照：包全文（extraRules 落成文字），课程只存它——之后包再出新版本也不影响这门课 */
function snapshotOf(pack) {
  const doc = clone(pack);
  delete doc.visibleTo;   // D 前拍板②：可见名单是平台数据，不进课程快照（不在别校课程里留名单）
  doc.extraRules = resolvedRules(pack);
  doc.snapshotAt = new Date().toISOString();
  return doc;
}

/** 列表摘要（老师选包用：id、version、名称、简介、教学模式） */
function summaryOf(pack, { builtin = false, status = 'active', createdAt = null, createdBy = null, withVisibility = false } = {}) {
  let rules = 0;
  try { rules = resolvedRules(pack).length; } catch (_) { rules = 0; }
  return {
    id: pack.id, version: Number(pack.version) || 1, name: String(pack.name || pack.id),
    description: String(pack.description || ''), teachingMode: pack.teachingMode,
    pptStyleMode: pack.ppt && pack.ppt.defaultStyleMode, exportTheme: (pack.ppt && pack.ppt.exportTheme) || null,
    pptReferences: pack.intake && pack.intake.pptReferences, extraRulesCount: rules,
    unitFields: obj(pack.units) ? UNIT_FIELDS.filter((k) => Number(pack.units[k]) > 0) : [],
    builtin, status, createdAt, createdBy,
    ...(withVisibility ? { visibleTo: visibleToOf(pack) } : {}),   // 只给平台管理员（listAll）
  };
}
function visibleToOf(pack) { return Array.isArray(pack && pack.visibleTo) ? pack.visibleTo.map((x) => String(x == null ? '' : x).trim()).filter(Boolean) : []; }

/** 管理员录入的 visibleTo：数组或以逗号 / 顿号 / 换行分隔的字符串 → 去空、去重、限长 */
function parseVisibleTo(v, errors) {
  if (v === undefined || v === null || v === '') return [];
  const raw = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[,，、;；\n]/) : null);
  if (!raw) { errors.push('visibleTo 必须是学校名 / 租户 id 列表（数组，或用逗号分隔的字符串）'); return []; }
  const out = [];
  for (const x of raw) {
    const s = String(x == null ? '' : x).trim();
    if (!s) continue;
    if (s.length > MAX_VISIBLE_CHARS) { errors.push(`visibleTo 里「${s.slice(0, 20)}…」超过 ${MAX_VISIBLE_CHARS} 字`); continue; }
    if (!out.includes(s)) out.push(s);
  }
  if (out.length > MAX_VISIBLE) errors.push(`visibleTo 最多 ${MAX_VISIBLE} 项`);
  return out.slice(0, MAX_VISIBLE);
}

// ── 校验（管理员新建 / 新版本）──────────────────────────────────────────────
function validateDoc(input = {}) {
  const errors = [];
  const src = obj(input) || {};
  const id = String(src.id || '').trim();
  if (!ID_RE.test(id)) errors.push('id 只能用小写字母 / 数字 / 连字符，2–48 位（如 test-school）');
  if (isBuiltinId(id)) errors.push(`「${id}」是内置包 id，不能在库里新建或覆盖——新学校请用新 id`);
  const name = String(src.name || '').trim();
  if (!name) errors.push('name（包名称）必填');
  const teachingMode = String(src.teachingMode || '').trim();
  if (!tm.TEACHING_MODES.includes(teachingMode)) errors.push(`teachingMode 只能是现有变体族：${tm.TEACHING_MODES.join(' / ')}（不引入新 prompt）`);
  const base = teachingMode === 'five_phase' ? builtinById('gztextile') : builtinById('generic-flexible');
  const ppt = { ...(base ? base.ppt : {}), ...(obj(src.ppt) || {}) };
  if (!STYLE_MODES.includes(ppt.defaultStyleMode)) errors.push(`ppt.defaultStyleMode 只能是 ${STYLE_MODES.join(' / ')}`);
  if (ppt.exportTheme === '' || ppt.exportTheme === undefined) ppt.exportTheme = null;
  if (ppt.exportTheme !== null) {
    let known = [];
    try { known = Object.keys(require('../export/ppt').TEMPLATE_STYLE || {}); } catch (_) { known = []; }
    if (!known.includes(String(ppt.exportTheme))) errors.push(`ppt.exportTheme 必须是现有导出模板（${known.join(' / ')}）或留空（= 按老师所选模板）`);
  }
  const infographic = { ...(base ? base.infographic : {}), ...(obj(src.infographic) || {}) };
  try {
    const specs = require('./infographic-card.service')._internal.LAYOUT_SPECS || {};
    if (!specs[infographic.lessonLayout]) errors.push(`infographic.lessonLayout 必须是现有信息图版式：${infographic.lessonLayout}`);
  } catch (_) { /* 取不到版式表时不拦 */ }
  const intake = { ...(base ? base.intake : {}), ...(obj(src.intake) || {}) };
  if (!PPT_REFS.includes(intake.pptReferences)) errors.push(`intake.pptReferences 只能是 ${PPT_REFS.join(' / ')}`);
  let units = null;
  if (src.units !== undefined && src.units !== null) {
    if (!obj(src.units)) errors.push('units 必须是对象或留空');
    else {
      units = {};
      for (const k of UNIT_FIELDS) {
        const v = src.units[k];
        if (v === undefined || v === null || v === '' || Number(v) === 0) { units[k] = 0; continue; }
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > 1000) errors.push(`units.${k} 必须是正数或留空`);
        else units[k] = n;
      }
    }
  }
  const rawRules = src.extraRules === undefined || src.extraRules === null ? [] : src.extraRules;
  const extraRules = [];
  if (!Array.isArray(rawRules)) errors.push('extraRules 必须是数组（每条一段文字）');
  else {
    if (rawRules.length > MAX_RULES) errors.push(`extraRules 最多 ${MAX_RULES} 条`);
    rawRules.slice(0, MAX_RULES).forEach((r, i) => {
      const text = typeof r === 'string' ? r.trim() : (obj(r) && typeof r.text === 'string' ? r.text.trim() : '');
      if (obj(r) && r.file) { errors.push(`extraRules 第 ${i + 1} 条：库内包只收文字（text），不收文件引用`); return; }
      if (!text) return;
      if (text.length > MAX_RULE_CHARS) errors.push(`extraRules 第 ${i + 1} 条超过 ${MAX_RULE_CHARS} 字`);
      extraRules.push({ id: (obj(r) && r.id && String(r.id).slice(0, 40)) || `r${extraRules.length + 1}`, text });
    });
  }
  const visibleTo = parseVisibleTo(src.visibleTo, errors);   // 空 = 仅平台管理员可见（老师列表里没有）
  const doc = {
    id, name, description: String(src.description || '').trim().slice(0, 400), visibleTo,
    match: null,   // 库内包只经显式选包生效（不参与按校名的兼容判定）
    teachingMode, units, ppt: { defaultStyleMode: ppt.defaultStyleMode, exportTheme: ppt.exportTheme },
    courseProfileMap: null, infographic: { lessonLayout: infographic.lessonLayout },
    intake: { pptReferences: intake.pptReferences }, extraRules,
  };
  return { ok: errors.length === 0, errors, doc };
}

// ── 读 ─────────────────────────────────────────────────────────────────────
function rowOf(r) {
  const doc = obj(r.doc) || (typeof r.doc === 'string' ? JSON.parse(r.doc) : {});
  return { pack: { ...doc, id: r.id, version: Number(r.version) }, status: r.status, createdBy: r.created_by || null, createdAt: r.created_at ? new Date(r.created_at).toISOString() : null };
}
async function dbRows(sql, params = []) {
  if (!pgOn()) return [];
  await ensureTable();
  return (await pg().query(sql, params)).rows.map(rowOf).filter((x) => !isBuiltinId(x.pack.id));
}

/** 老师可选：内置包 + 库内各 id 最新的 active 版本 */
async function listSelectable() {
  const out = builtinPacks().map((p) => summaryOf(p, { builtin: true }));
  const rows = await dbRows(`SELECT DISTINCT ON (id) id, version, doc, status, created_by, created_at FROM norm_packs WHERE status = 'active' ORDER BY id, version DESC`);
  for (const x of rows) out.push(summaryOf(x.pack, { status: x.status, createdAt: x.createdAt, createdBy: x.createdBy }));
  return out;
}

/** 管理员：内置包 + 库内全部版本（带 visibleTo） */
async function listAll() {
  const out = builtinPacks().map((p) => summaryOf(p, { builtin: true, withVisibility: true }));
  const rows = await dbRows('SELECT id, version, doc, status, created_by, created_at FROM norm_packs ORDER BY id, version');
  for (const x of rows) out.push(summaryOf(x.pack, { status: x.status, createdAt: x.createdAt, createdBy: x.createdBy, withVisibility: true }));
  return out;
}

/** 看这门课的人（老师）：{ school, tenant, selectedId }——selectedId = 本课程已选用的包 id */
function viewerOf(notebook, tenant = '') {
  const ref = refOf(notebook);
  return { school: String((notebook && notebook.school) || '').trim(), tenant: String(tenant || ''), selectedId: ref ? ref.id : '' };
}
const visibleFor = (pack, viewer) => Boolean(tm.normPackVisibility(pack, viewer || {}));

/** 老师侧选包列表：内置包 + 库内各 id 最新 active 版，只留 viewer 看得到的（D 前拍板②） */
async function listVisibleFor(viewer = {}) {
  const out = builtinPacks().filter((p) => visibleFor(p, viewer)).map((p) => summaryOf(p, { builtin: true }));
  const rows = await dbRows(`SELECT DISTINCT ON (id) id, version, doc, status, created_by, created_at FROM norm_packs WHERE status = 'active' ORDER BY id, version DESC`);
  for (const x of rows) if (visibleFor(x.pack, viewer)) out.push(summaryOf(x.pack, { status: x.status, createdAt: x.createdAt, createdBy: x.createdBy }));
  return out;
}

/** 取一个包（version 不传 = 最新）；内置包只有它自己的版本 */
async function getPack(id, version = null) {
  const key = String(id || '').trim();
  if (!key) throw new PackError('PACK_NOT_FOUND', '没指定规范包');
  const b = builtinById(key);
  if (b) {
    if (version != null && Number(version) !== Number(b.version)) throw new PackError('PACK_NOT_FOUND', `内置包「${key}」没有第 ${version} 版（当前第 ${b.version} 版）`);
    return { pack: b, builtin: true };
  }
  const rows = version != null
    ? await dbRows('SELECT id, version, doc, status, created_by, created_at FROM norm_packs WHERE id = $1 AND version = $2', [key, Number(version)])
    : await dbRows(`SELECT id, version, doc, status, created_by, created_at FROM norm_packs WHERE id = $1 AND status = 'active' ORDER BY version DESC LIMIT 1`, [key]);
  if (!rows.length) throw new PackError('PACK_NOT_FOUND', `找不到规范包「${key}」${version != null ? `第 ${version} 版` : ''}`);
  return { pack: rows[0].pack, builtin: false, status: rows[0].status };
}

// ── 写（平台管理员）────────────────────────────────────────────────────────
/** 新建包 / 新版本：同 id 已有 → version = 最大 + 1（旧版本原样保留，不可变） */
async function createPack(input, { createdBy = '' } = {}) {
  if (!pgOn()) throw new PackError('NO_PACK_STORE', '规范包入库需要服务器账本（Postgres）；JSON 账本只能用内置包');
  const v = validateDoc(input);
  if (!v.ok) throw new PackError('BAD_PACK', v.errors.join('；'));
  await ensureTable();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await pg().transaction(async (q) => {
        const cur = await q('SELECT COALESCE(MAX(version), 0) AS v FROM norm_packs WHERE id = $1', [v.doc.id]);
        const version = Number(cur.rows[0] && cur.rows[0].v) + 1;
        const doc = { ...v.doc, version };
        await q('INSERT INTO norm_packs (id, version, doc, status, created_by) VALUES ($1, $2, $3::jsonb, $4, $5)', [doc.id, version, JSON.stringify(doc), 'active', String(createdBy || '')]);
        return summaryOf(doc, { createdBy: String(createdBy || ''), withVisibility: true });   // 管理员看得到自己设的 visibleTo
      });
    } catch (e) {
      if (/duplicate key|unique/i.test(String(e && e.message)) && attempt < 2) continue;   // 两个管理员同时提交同一 id：重取版本号
      throw e;
    }
  }
  throw new PackError('PACK_CONFLICT', '版本号冲突，请重试');
}

// ── 课程绑定（老师显式选包）──────────────────────────────────────────────────
const refOf = (nb) => (obj(nb && nb.normPackRef) && nb.normPackRef.id ? { id: String(nb.normPackRef.id), version: Number(nb.normPackRef.version) || 1 } : null);

/**
 * @param {{ id, version?, viewer? }} opts  viewer 传了（老师通道）→ 只许选看得到的包；看不到与不存在同一个回答（不泄露包名）。
 *   不传 viewer = 服务层 / 平台侧绑定（门禁、对照用例）。
 */
async function applyToNotebook(db, notebookId, { id, version = null, viewer = null } = {}) {
  const nb = await db.getNotebookById(Number(notebookId));
  if (!nb) throw new PackError('NOT_FOUND', '课程不存在');
  const { pack } = await getPack(id, version);
  if (viewer && !visibleFor(pack, viewer)) throw new PackError('PACK_NOT_FOUND', `找不到规范包「${String(id || '').trim()}」${version != null ? `第 ${version} 版` : ''}`);
  const patch = { normPackRef: { id: pack.id, version: Number(pack.version) || 1 }, normPack: snapshotOf(pack) };
  // units：只在老师显式选包这一步写入，且只填老师没填的（H14；与 school-preset.service.apply 同纪律）
  const applied = []; const kept = [];
  if (obj(pack.units)) {
    for (const k of UNIT_FIELDS) {
      const v = Number(pack.units[k]);
      if (!(v > 0)) continue;
      if (Number(nb[k]) > 0) { kept.push(k); continue; }
      patch[k] = v; applied.push(k);
    }
  }
  const updated = await db.updateNotebook(Number(notebookId), patch);
  return { notebook: updated, normPackRef: patch.normPackRef, pack: summaryOf(pack, { builtin: isBuiltinId(pack.id) }), unitsApplied: applied, unitsKept: kept };
}

async function upgradeNotebook(db, notebookId) {
  const nb = await db.getNotebookById(Number(notebookId));
  if (!nb) throw new PackError('NOT_FOUND', '课程不存在');
  const ref = refOf(nb);
  if (!ref) throw new PackError('NO_PACK_BOUND', '这门课还没选学校规范包——先选包');
  const { pack } = await getPack(ref.id, null);
  const latest = Number(pack.version) || 1;
  if (latest <= ref.version) return { upgraded: false, from: ref, to: ref, notebook: nb };
  const to = { id: pack.id, version: latest };
  const updated = await db.updateNotebook(Number(notebookId), { normPackRef: to, normPack: snapshotOf(pack) });   // units 不动（升级不替老师改学时）
  return { upgraded: true, from: ref, to, notebook: updated, pack: summaryOf(pack, { builtin: isBuiltinId(pack.id) }) };
}

module.exports = {
  PackError, UNIT_FIELDS, pgOn, ensureTable, MAX_RULE_CHARS,
  listSelectable, listAll, listVisibleFor, viewerOf, visibleToOf, getPack, createPack, validateDoc,
  applyToNotebook, upgradeNotebook, snapshotOf, summaryOf, resolvedRules, isBuiltinId, refOf,
};
