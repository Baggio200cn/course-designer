/**
 * school-preset.service.js — 学校预设（2026-08-07 新增）
 *
 * ── 立项（老师拍板）────────────────────────────────────────────────────
 *   老师原提案是「首页做一个广纺织入口 + 一个通用入口」。
 *   我建议改成**新建课程时选学校预设**，老师采纳。理由：
 *     · "广纺织入口"是把校名写死进代码——H14 违规的升级版（以前只是字段有默认值，
 *       现在整个入口都是硬编码）；第二所学校来了要再加一个入口，第三所呢？
 *     · 预设是**数据**：广纺织只是其中一条记录，可增删改，别的学校老师自己存一份。
 *   体验上完全等价：刘老师团队点一下就带出全套换算规则。
 *
 * ── H14 边界（本文件最重要的一条）──────────────────────────────────────
 *   **老师没有显式选择预设时，一个字段都不填。**
 *   不是"先填上广纺织的值再让老师改"——那正是 H14 禁止的"缺失伪装成已确定"。
 *   选了预设 = 老师的显式选择，此时带出的值是老师认可的，不算编造。
 */

const { normalizeTimeUnits, NUM_FIELDS, checkConsistency } = require('./unit-system.service');

const COLLECTION = 'schoolPresets';

async function readAll(db) {
  try {
    const list = await db.listSchoolPresets();
    return Array.isArray(list) ? list : [];
  } catch (_) { return []; }
}

async function writeAll(db, list) {
  await db.replaceSchoolPresets(list);
  return list;
}

/** 列出全部预设（按使用次数降序，常用的排前面） */
async function list(db) {
  return (await readAll(db)).slice().sort((a, b) => (b.usedCount || 0) - (a.usedCount || 0));
}

function validate(p = {}) {
  const errors = [];
  const name = String(p.name || '').trim();
  if (!name) errors.push('学校名称必填');
  const units = normalizeTimeUnits(p);
  const missing = NUM_FIELDS.filter((k) => !units[k]);
  if (missing.length) {
    errors.push(`换算规则缺：${missing.join(' / ')} —— 预设的意义就是一次填全，缺项等于没预设`);
  }
  return { ok: errors.length === 0, errors, units, name, shortName: String(p.shortName || '').trim() };
}

async function create(db, payload = {}) {
  const v = validate(payload);
  if (!v.ok) return { ok: false, errors: v.errors };
  const list0 = await readAll(db);
  if (list0.some((x) => x.name === v.name)) {
    return { ok: false, errors: [`已存在同名学校预设「${v.name}」，请直接选用或改名`] };
  }
  const item = {
    id: `sp_${Date.now()}`,
    name: v.name,
    shortName: v.shortName || v.name,
    ...v.units,
    usedCount: 0,
    createdAt: new Date().toISOString(),
  };
  await writeAll(db, list0.concat(item));
  return { ok: true, preset: item };
}

async function update(db, id, payload = {}) {
  const v = validate(payload);
  if (!v.ok) return { ok: false, errors: v.errors };
  const list0 = await readAll(db);
  const i = list0.findIndex((x) => x.id === id);
  if (i < 0) return { ok: false, errors: ['预设不存在'] };
  list0[i] = { ...list0[i], name: v.name, shortName: v.shortName || v.name, ...v.units, updatedAt: new Date().toISOString() };
  await writeAll(db, list0);
  return { ok: true, preset: list0[i] };
}

async function remove(db, id) {
  const list0 = await readAll(db);
  const next = list0.filter((x) => x.id !== id);
  if (next.length === list0.length) return { ok: false, errors: ['预设不存在'] };
  await writeAll(db, next);
  return { ok: true };
}

/** 老师选用某预设时调用：回传要写进课程的字段 + 计一次使用（让常用的排前面） */
async function apply(db, id, { totalHours = 0 } = {}) {
  const list0 = await readAll(db);
  const p = list0.find((x) => x.id === id);
  if (!p) return { ok: false, errors: ['预设不存在'] };
  const i = list0.findIndex((x) => x.id === id);
  list0[i] = { ...list0[i], usedCount: (list0[i].usedCount || 0) + 1, lastUsedAt: new Date().toISOString() };
  await writeAll(db, list0);

  const units = normalizeTimeUnits(p);
  const consistency = totalHours ? checkConsistency({ totalHours, units }) : null;
  return {
    ok: true,
    // 这些字段会写进 notebook —— 但只有老师**点了选用**才会写
    fields: {
      school: p.shortName || p.name,
      schoolFullName: p.name,
      schoolPresetId: p.id,
      ...units,
      // 兼容既有字段名：进度表/教学设计一直用 hoursPerSession / minutesPerHour
      hoursPerSession: units.hoursPerSession,
      minutesPerHour: units.minutesPerHour,
    },
    consistency,
  };
}

module.exports = { COLLECTION, list, create, update, remove, apply, validate, _readAll: readAll };
