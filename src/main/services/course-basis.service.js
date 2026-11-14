'use strict';

// A record of saved inputs, not an assertion of truth or teacher approval.
// Existing stage contracts remain authoritative while this ledger runs in shadow.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pg = require('../database/pg/client');
const { materialReminders } = require('./teacher-retention-inventory.service');
let ready;
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const hash = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function error(code, message) { return Object.assign(new Error(message), { code }); }
async function ensure() {
  if (!ready) ready = pg.ensureSchema().then(async () => {
    const statements = fs.readFileSync(path.join(__dirname, '../database/pg/schema-course-basis.sql'), 'utf8').split(';').filter(s => s.trim());
    for (const statement of statements) {
      try { await pg.query(statement); } catch (e) {
        // Web and worker can initialize the same optional schema concurrently.
        if (!['23505', '42P07'].includes(e.code)) throw e;
        await pg.query(statement);
      }
    }
  }).catch(e => { ready = null; throw e; });
  return ready;
}
function pick(object, keys) {
  return Object.fromEntries(keys.filter(k => object?.[k] !== undefined).map(k => [k, object[k]]));
}
function build(notebook) {
  const documents = new Map();
  const seen = new Set();
  const materials = (notebook.courseMaterials || []).map((m, i) => {
    // Legacy entries without IDs remain distinguishable; reordering them is a change.
    const key = m.id == null ? `legacy:${i}` : `id:${String(m.id)}`;
    if (seen.has(key)) throw error('DUPLICATE_SOURCE', '素材编号重复，请先整理素材编号，再记录版本。');
    seen.add(key);
    const doc = pick(m, ['fileName', 'kind', 'tags', 'text', 'url', 'sourceUrl']);
    if (m.schoolAssetReceipt) doc.schoolAssetReceipt = pick(m.schoolAssetReceipt, ['organizationId', 'assetId', 'revision', 'contentHash', 'adoptedAt', 'use', 'note', 'provenance']);
    if (Array.isArray(doc.tags)) doc.tags = [...new Set(doc.tags)].sort();
    const digest = hash(doc);
    documents.set(digest, doc);
    return { key, hash: digest, name: String(m.fileName || '未命名资料'), chars: String(m.text || '').length };
  }).sort((a, b) => a.key.localeCompare(b.key));
  // Only explicitly bound school rules are recorded. No inferred school authority.
  const rules = notebook.normPack ? pick(notebook.normPack, [
    'id', 'version', 'name', 'description', 'teachingMode', 'units', 'extraRules', 'rules', 'constraints',
    'intake', 'ppt', 'lecture', 'schedule', 'design', 'quiz', 'homework', 'video', 'report', 'courseProfileMap', 'infographic',
  ]) : null;
  const metadata = pick(notebook, ['name', 'courseCode', 'totalHours', 'hoursPerSession', 'minutesPerHour',
    'theoryHours', 'practiceHours', 'school', 'schoolFullName', 'department', 'semester', 'className',
    'teacher', 'textbook', 'learnerProfile', 'jobTargets', 'industryScenarios']);
  const manifest = { schemaVersion: 1, materials, metadata, rules, ruleRef: notebook.normPackRef ? pick(notebook.normPackRef, ['id', 'version']) : null };
  return { manifest, documents, fingerprint: hash(manifest) };
}
function differences(before, after) {
  const old = new Map((before?.materials || []).map(m => [m.key, m]));
  const next = new Map(after.materials.map(m => [m.key, m]));
  const sources = [];
  for (const [key, item] of next) {
    const previous = old.get(key);
    if (!previous || previous.hash !== item.hash) sources.push({ key, name: item.name, change: previous ? 'changed' : 'added' });
  }
  for (const [key, item] of old) if (!next.has(key)) sources.push({ key, name: item.name, change: 'removed' });
  return { sources, rulesChanged: hash([before?.rules || null, before?.ruleRef || null]) !== hash([after.rules, after.ruleRef]),
    metadataChanged: hash(before?.metadata || {}) !== hash(after.metadata) };
}
async function locked(db, notebookId, fn) {
  if (db?.kind !== 'pg' || !db.tenant) throw error('UNSUPPORTED_STORE', '资料版本记录需要 PostgreSQL 存储。');
  if (!Number.isSafeInteger(notebookId) || notebookId <= 0) throw error('BAD_ARGS', '课程编号无效。');
  await ensure();
  return pg.transaction(async q => {
    const result = await q('SELECT doc FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [db.tenant, notebookId]);
    if (!result.rows.length) throw error('NOT_FOUND', '课程不存在或无权访问。');
    return fn(q, result.rows[0].doc, db.tenant);
  });
}
async function head(q, tenant, id) {
  return (await q('SELECT revision, fingerprint, manifest, created_at FROM course_basis_versions WHERE tenant=$1 AND notebook_id=$2 ORDER BY revision DESC LIMIT 1', [tenant, id])).rows[0] || null;
}
async function retentionNotices(q, notebook, tenant, id) {
  const { rows } = await q(`SELECT archive.storage_path,
    to_char(archive.first_stored_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS first_stored_at,
    to_char(receipt.last_sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_sent_at
    FROM course_archive_files archive
    LEFT JOIN course_archive_download_receipts receipt USING (tenant, notebook_id, storage_path)
    WHERE archive.tenant=$1 AND archive.notebook_id=$2 AND archive.first_stored_at IS NOT NULL`, [tenant, id]);
  const sources = (Array.isArray(notebook.courseMaterials) ? notebook.courseMaterials : []).map(item => ({
    ...item, id: item?.id == null ? null : JSON.stringify(['material', String(item.id)]),
  }));
  const archives = rows.map(row => ({
    id: JSON.stringify(['archive', hash(row.storage_path)]),
    name: path.basename(row.storage_path),
    firstStoredAt: row.first_stored_at,
    lastSentAt: row.last_sent_at,
  }));
  const downloads = new Map(archives.map(archive => [archive.id, archive.lastSentAt]));
  return materialReminders([...sources, ...archives]).map(item => ({
    ...item, ...(downloads.has(item.materialId) ? { lastSentAt: downloads.get(item.materialId) } : {}),
  }));
}

async function acknowledgeRetention(db, id, { materialId, expiresOn, reminderDays } = {}) {
  return locked(db, id, async (q, notebook, tenant) => {
    const matches = (await retentionNotices(q, notebook, tenant, id)).filter(item => item.materialId === materialId);
    const window = matches.length === 1 && matches[0];
    if (!window || window.expiresOn !== expiresOn || window.reminderDays !== reminderDays || reminderDays == null) {
      throw error('RETENTION_NOTICE_CHANGED', '提醒已变化，请刷新课程后再确认。');
    }
    await q(`INSERT INTO course_retention_receipts (tenant, notebook_id, material_id, expires_on, reminder_days)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [tenant, id, materialId, expiresOn, reminderDays]);
    return { acknowledged: true };
  });
}

async function status(db, id, { revision } = {}) {
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 0)) throw error('BAD_ARGS', '版本编号无效。');
  return locked(db, id, async (q, notebook, tenant) => {
    const current = build(notebook), latest = await head(q, tenant, id);
    const selected = revision === undefined ? latest : revision === 0 ? null :
      (await q('SELECT revision, manifest FROM course_basis_versions WHERE tenant=$1 AND notebook_id=$2 AND revision=$3', [tenant, id, revision])).rows[0];
    if (revision > 0 && !selected) throw error('NOT_FOUND', '资料版本不存在。');
    const history = (await q('SELECT revision, fingerprint, created_at FROM course_basis_versions WHERE tenant=$1 AND notebook_id=$2 ORDER BY revision DESC LIMIT 20', [tenant, id])).rows;
    const reminders = await retentionNotices(q, notebook, tenant, id);
    const receipts = reminders.length ? (await q(
      'SELECT material_id, expires_on::text, reminder_days FROM course_retention_receipts WHERE tenant=$1 AND notebook_id=$2',
      [tenant, id],
    )).rows : [];
    return { retentionReminders: reminders.map(item => ({
      ...item, acknowledged: receipts.some(r => r.material_id === item.materialId
        && r.expires_on === item.expiresOn && r.reminder_days === item.reminderDays),
    })),
      fingerprint: current.fingerprint, current: current.manifest, revision: latest?.revision || 0,
      comparedRevision: selected?.revision || 0, baseline: selected?.manifest || null,
      changed: latest?.fingerprint !== current.fingerprint, changes: differences(selected?.manifest, current.manifest), history };
  });
}
async function record(db, id, expected) {
  if (!/^[a-f0-9]{64}$/.test(expected?.fingerprint || '') || !Number.isSafeInteger(expected?.revision) || expected.revision < 0) throw error('BAD_ARGS', '请先刷新资料版本再留档。');
  return locked(db, id, async (q, notebook, tenant) => {
    const current = build(notebook), latest = await head(q, tenant, id);
    if (current.fingerprint !== expected.fingerprint || (latest?.revision || 0) !== expected.revision) {
      throw error('BASIS_CHANGED', '资料或版本记录已变化，请刷新查看差异后再留档。');
    }
    if (latest?.fingerprint === current.fingerprint) return { revision: latest.revision, created: false };
    for (const [digest, doc] of current.documents) {
      await q('INSERT INTO course_basis_blobs (tenant, notebook_id, hash, doc) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING', [tenant, id, digest, JSON.stringify(doc)]);
    }
    const revision = (latest?.revision || 0) + 1;
    await q('INSERT INTO course_basis_versions (tenant, notebook_id, revision, fingerprint, manifest) VALUES ($1,$2,$3,$4,$5::jsonb)', [tenant, id, revision, current.fingerprint, JSON.stringify(current.manifest)]);
    return { revision, created: true };
  });
}
async function compare(db, id, { revision, key }) {
  if (!Number.isSafeInteger(revision) || revision < 0 || typeof key !== 'string') throw error('BAD_ARGS', '版本或资料编号无效。');
  return locked(db, id, async (q, notebook, tenant) => {
    const current = build(notebook);
    const previous = revision ? (await q('SELECT manifest FROM course_basis_versions WHERE tenant=$1 AND notebook_id=$2 AND revision=$3', [tenant, id, revision])).rows[0] : null;
    if (revision && !previous) throw error('NOT_FOUND', '资料版本不存在。');
    const item = previous?.manifest.materials.find(m => m.key === key);
    const old = item ? (await q('SELECT doc FROM course_basis_blobs WHERE tenant=$1 AND notebook_id=$2 AND hash=$3', [tenant, id, item.hash])).rows[0]?.doc : null;
    const now = current.manifest.materials.find(m => m.key === key);
    if (!item && !now) throw error('NOT_FOUND', '资料不存在。');
    return { before: old || null, after: now ? current.documents.get(now.hash) : null, fingerprint: current.fingerprint };
  });
}
module.exports = { acknowledgeRetention, status, record, compare, build, differences };
