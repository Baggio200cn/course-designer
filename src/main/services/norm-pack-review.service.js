'use strict';
// All public adoption channels require a reviewed receipt. Never follows a moving
// "latest" pointer when the teacher confirms an already displayed comparison.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const access = require('./norm-pack-access.service');
const store = require('./norm-pack-store.service');
const pg = require('../database/pg/client');
const fields = {
  teachingMode: '教学环节组织', units: '课时换算建议', extraRules: '追加教学规则',
  ppt: '课件样式规则', infographic: '图解布局规则', intake: '参考资料要求',
  courseProfileMap: '课程信息映射',
};
const canonical = x => Array.isArray(x) ? x.map(canonical) : x && typeof x === 'object'
  ? Object.fromEntries(Object.keys(x).sort().map(k => [k, canonical(x[k])])) : x;
const hash = x => crypto.createHash('sha256').update(JSON.stringify(canonical(x))).digest('hex');
const fail = (code, message) => { throw new store.PackError(code, message); };
function clean(pack) {
  if (!pack) return null;
  const snapshot = store.snapshotOf(pack);
  delete snapshot.snapshotAt;
  return snapshot;
}
let ready;
async function ensure() {
  if (!ready) ready = pg.ensureSchema().then(async () => {
    const sql = fs.readFileSync(path.join(__dirname, '../database/pg/schema-norm-adoptions.sql'), 'utf8');
    try { await pg.query(sql); } catch (e) {
      if (!['23505', '42P07'].includes(e.code)) throw e;
      await pg.query(sql);
    }
  }).catch(e => { ready = null; throw e; });
  return ready;
}
function validate(db, id, mode) {
  if (db?.kind !== 'pg' || !db.tenant) fail('NO_PACK_STORE', '规则审阅与留档需要服务器账本。');
  if (!Number.isSafeInteger(id) || id <= 0 || !['apply', 'upgrade'].includes(mode)) fail('BAD_ARGS', '课程编号或操作无效。');
}
async function preview(db, notebookId, opts = {}, { lockAuthorization = false } = {}) {
  const mode = opts.mode || 'apply';
  validate(db, notebookId, mode);
  const nb = await db.getNotebookById(notebookId);
  if (!nb) fail('NOT_FOUND', '课程不存在或无权访问。');
  const currentRef = store.refOf(nb);
  if (mode === 'upgrade' && !currentRef) fail('NO_PACK_BOUND', '请先选用学校规范包。');
  const id = mode === 'upgrade' ? currentRef.id : String(opts.id || '').trim();
  if (opts.version != null && (!Number.isSafeInteger(opts.version) || opts.version < 1)) fail('BAD_ARGS', '规则版本无效。');
  const identity = await access.actor(db, { lock: lockAuthorization });
  let target;
  try {
    target = await store.getPack(id, opts.version ?? null);
  } catch (error) {
    // Public callers must not distinguish a hidden pack from a missing one.
    if (error.code === 'PACK_NOT_FOUND') fail('PACK_NOT_FOUND', '找不到可选的规范包。');
    throw error;
  }
  if (!access.permits(target.pack, identity)) fail('PACK_NOT_FOUND', '找不到可选的规范包。');
  if (!target.builtin && target.status !== 'active') fail('PACK_NOT_FOUND', '该规则版本已不可选，请重新查看。');
  const before = clean(nb.normPack), after = clean(target.pack);
  const to = { id: after.id, version: Number(after.version) };
  if (mode === 'upgrade' && to.version <= currentRef.version) fail('NO_UPGRADE', '没有更高版本需要升级。');
  const changes = Object.entries(fields).filter(([k]) => hash(before?.[k] ?? null) !== hash(after[k] ?? null))
    .map(([key, label]) => ({ key, label, before: before?.[key] ?? null, after: after[key] ?? null }));
  const units = store.UNIT_FIELDS.map(key => ({ key, current: nb[key] ?? null, proposed: after.units?.[key] ?? null,
    willFill: mode === 'apply' && !(Number(nb[key]) > 0) && Number(after.units?.[key]) > 0 }));
  const receipt = hash({ tenant: db.tenant, notebookId, mode, currentRef, before, after, school: nb.school || '', units });
  return { notebookId, mode, from: currentRef, to, name: after.name, before, after, changes, units, receipt };
}
async function adopt(db, notebookId, opts = {}) {
  validate(db, notebookId, opts.mode);
  if (!/^[a-f0-9]{64}$/.test(opts.receipt || '') || !Number.isSafeInteger(opts.version)) fail('BAD_ARGS', '请先查看规则变化再确认。');
  // Initialize both stores before locking the course row.
  await preview(db, notebookId, opts);
  await ensure();
  return pg.transaction(async q => {
    const row = await q('SELECT id FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [db.tenant, notebookId]);
    if (!row.rows.length) fail('NOT_FOUND', '课程不存在或无权访问。');
    const review = await preview(db, notebookId, opts, { lockAuthorization: true });
    if (review.receipt !== opts.receipt) fail('RULE_REVIEW_CHANGED', '课程或规则已变化，请重新查看差异后确认。');
    let result;
    if (review.mode === 'apply') {
      result = await store.applyToNotebook(db, notebookId, review.to);
    } else {
      const notebook = await db.updateNotebook(notebookId, { normPackRef: review.to, normPack: { ...review.after, snapshotAt: new Date().toISOString() } });
      result = { notebook, normPackRef: review.to, upgraded: true, from: review.from, to: review.to, unitsApplied: [], unitsKept: [] };
    }
    await q('INSERT INTO norm_pack_adoptions (tenant,notebook_id,receipt,doc) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING',
      [db.tenant, notebookId, review.receipt, JSON.stringify(review)]);
    return { ...result, receipt: review.receipt };
  });
}
async function history(db, notebookId) {
  validate(db, notebookId, 'apply');
  if (!await db.getNotebookById(notebookId)) fail('NOT_FOUND', '课程不存在或无权访问。');
  await ensure();
  const rows = await pg.query('SELECT doc,created_at FROM norm_pack_adoptions WHERE tenant=$1 AND notebook_id=$2 ORDER BY created_at DESC,receipt DESC LIMIT 20', [db.tenant, notebookId]);
  return { items: rows.rows.map(row => ({ ...row.doc, createdAt: row.created_at })) };
}
module.exports = { preview, adopt, history };
