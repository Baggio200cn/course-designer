'use strict';
const crypto = require('crypto');
const materialVersions = require('./material-version.service');
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
function fingerprint(materials) {
  // Derived search segments/counts are not a teacher edit.
  const source = (materials || []).map(m => {
    if (!m || typeof m !== 'object') return m;
    const { segments, segmentCount, chars, firstStoredAt, ...rest } = m;
    return rest;
  });
  return crypto.createHash('sha256').update(JSON.stringify(canonical(source))).digest('hex');
}
const localQueues = new WeakMap();
async function withNotebookLock(db, notebookId, operation) {
  if (db.kind !== 'pg') return operation();
  return db._tx(async query => {
    await query('SELECT id FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [db.tenant, notebookId]);
    return operation();
  });
}

async function mutate(db, notebookId, transform, beforeCommit = null, afterWrite = null) {
  if (!Number.isSafeInteger(notebookId) || notebookId <= 0) fail('BAD_ARGS', '素材保存参数无效。');
  const write = async () => {
    const nb = await db.getNotebookById(notebookId);
    if (!nb) fail('NOT_FOUND', '课程不存在。');
    const current = Array.isArray(nb.courseMaterials) ? nb.courseMaterials : [];
    const materials = transform(current);
    if (beforeCommit) await beforeCommit();
    const courseMaterialVersions = materialVersions.appendVersions(nb.courseMaterialVersions, current, materials);
    await db.updateNotebook(notebookId, { courseMaterials: materials, courseMaterialVersions });
    if (afterWrite) await afterWrite();
    return { notebook: nb, materials, fingerprint: fingerprint(materials) };
  };
  if (db.kind === 'pg') return withNotebookLock(db, notebookId, write);
  // Desktop store has no SQL transaction; serialize calls on its single store instance.
  const prior = localQueues.get(db) || Promise.resolve();
  const operation = prior.catch(() => {}).then(write);
  localQueues.set(db, operation);
  return operation;
}
function withStorageDates(current, incoming) {
  const previous = new Map(current.filter(item => item?.id != null).map(item => [item.id, item]));
  const now = new Date().toISOString();
  return incoming.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const { firstStoredAt, textOmitted, ...material } = item;
    if (material.id == null || material.id === '') return material;
    const prior = previous.get(material.id);
    if (textOmitted || !Object.prototype.hasOwnProperty.call(material, 'text')) {
      if (textOmitted && !prior) fail('MATERIAL_TEXT_MISSING', '素材原文尚未载入，请重新读取文件后保存。');
      if (prior) material.text = prior.text;
    }
    if (!prior) return { ...material, firstStoredAt: now };
    return prior.firstStoredAt ? { ...material, firstStoredAt: prior.firstStoredAt } : material;
  });
}
async function replace(db, notebookId, materials, expectedFingerprint, beforeCommit = null) {
  if (!Array.isArray(materials)) fail('BAD_ARGS', '素材保存参数无效。');
  return mutate(db, notebookId, current => {
    // Legacy callers may initialize an empty pool, never replace an existing one blindly.
    if (expectedFingerprint !== fingerprint(current) && !(expectedFingerprint == null && current.length === 0)) {
      fail('MATERIALS_CHANGED', '素材池已由其他页面更新。服务器内容未被覆盖，请保留本页修改，重新载入最新素材后再合并。');
    }
    return withStorageDates(current, materials);
  }, beforeCommit);
}
async function append(db, notebookId, material) {
  if (!material || typeof material !== 'object' || Array.isArray(material)) fail('BAD_ARGS', '新增素材无效。');
  // Long-running URL extraction must append to the pool at commit time.
  return mutate(db, notebookId, current => [...current, ...withStorageDates(current, [material])]);
}
module.exports = { mutate, fingerprint, replace, append, withNotebookLock, initialize: materials => withStorageDates([], materials) };
