'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const pg = require('../database/pg/client');

function recordedDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

// Database inventory. Physical exports and backup members need independent reconciliation.
async function listDatabaseObjects(db, notebookId, { dataRoot, query = pg.query } = {}) {
  if (db?.kind !== 'pg' || !db.tenant || !Number.isSafeInteger(notebookId) || notebookId < 1
    || !(await db.getNotebookById(notebookId))) throw new Error('课程不存在或无权访问。');
  const { rows } = await query(`
    SELECT id::text, type, doc->>'createdAt' AS entered_at, 'postgres-artifact' AS kind, doc->>'storagePath' AS storage_path, NULL AS first_stored_at
    FROM artifacts WHERE tenant=$1 AND notebook_id=$2
    UNION ALL
    SELECT id::text, 'resource', doc->>'createdAt', 'postgres-resource', storage_path, doc->>'firstStoredAt'
    FROM resources WHERE tenant=$1 AND notebook_id=$2
    UNION ALL
    SELECT COALESCE(NULLIF(material.value->>'id', ''), 'ordinal:' || material.ordinality), 'course-material', NULL, 'postgres-course-material', NULL,
      material.value->>'firstStoredAt'
    FROM notebooks
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(doc->'courseMaterials') = 'array' THEN doc->'courseMaterials' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS material(value, ordinality)
    WHERE tenant=$1 AND id=$2 AND jsonb_typeof(material.value)='object'
    UNION ALL
    SELECT storage_path, 'course-archive', NULL, 'postgres-course-archive', storage_path,
      to_char(first_stored_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    FROM course_archive_files WHERE tenant=$1 AND notebook_id=$2
    ORDER BY kind, id
  `, [db.tenant, notebookId]);
  const root = dataRoot && await fs.realpath(dataRoot);
  const files = new Map();
  if (root) {
    const paths = [...new Set(rows.map(row => row.storage_path).filter(Boolean))];
    if (paths.length) {
      const { rows: refs } = await query(`
        SELECT storage_path, COUNT(*) AS other_refs FROM (
          SELECT storage_path, tenant, notebook_id FROM resources WHERE storage_path = ANY($1::text[])
          UNION ALL
          SELECT doc->>'storagePath', tenant, notebook_id FROM artifacts
          WHERE (doc->>'storagePath') = ANY($1::text[])
            AND doc->>'status' IS DISTINCT FROM 'deleted'
          UNION ALL
          SELECT storage_path, tenant, notebook_id FROM course_archive_files WHERE storage_path = ANY($1::text[])
        ) refs WHERE tenant <> $2 OR notebook_id IS DISTINCT FROM $3
        GROUP BY storage_path
      `, [paths, db.tenant, notebookId]);
      const counts = new Map(refs.map(row => [row.storage_path, Number(row.other_refs)]));
      for (const file of paths) {
        files.set(file, {
          state: await inspectFile(root, file),
          otherExactPathReferences: counts.get(file) || 0,
        });
      }
    }
  }
  return {
    schema: 1,
    inventoryComplete: false,
    objects: rows.map(row => ({
      id: createHash('sha256').update(JSON.stringify([db.tenant, notebookId, row.kind, String(row.id)])).digest('hex'),
      type: row.type,
      // A row creation timestamp may belong to a copy or an imported version.
      // Expose it as evidence for reconciliation, never as original file age.
      artifactCreatedAt: recordedDate(row.entered_at),
      firstStoredAt: recordedDate(row.first_stored_at),
      fileEvidence: files.get(row.storage_path) || null,
      copies: [row.kind === 'postgres-artifact'
        ? { kind: row.kind, artifactId: String(row.id) }
        : row.kind === 'postgres-resource'
          ? { kind: row.kind, resourceId: String(row.id) }
          : row.kind === 'postgres-course-material'
            ? { kind: row.kind, materialId: String(row.id) }
            : { kind: row.kind }],
    })),
  };
}

async function inspectFile(root, file) {
  if (!path.isAbsolute(file)) return 'unresolved';
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep)
    || path.isAbsolute(relative)) return 'outside-root';
  try {
    const actual = await fs.realpath(file);
    if (path.relative(path.resolve(file), actual)) return 'alias-review';
    const stat = await fs.stat(actual);
    if (!stat.isFile()) return 'not-file';
    return stat.nlink > 1 ? 'alias-review' : 'present';
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return 'missing';
    throw error;
  }
}

function reminderWindow(firstStoredAt, now = new Date()) {
  const stored = recordedDate(firstStoredAt);
  if (!stored) return null;
  const localDay = date => new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [year, month, day] = localDay(new Date(stored)).split('-').map(Number);
  const targetMonth = month - 1 + 3;
  const maxDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  const expires = new Date(Date.UTC(year, targetMonth, Math.min(day, maxDay)));
  const expiresOn = expires.toISOString().slice(0, 10);
  const daysRemaining = (expires.getTime() - Date.parse(localDay(now))) / 86400000;
  const reminderDays = [1, 7, 14].find(days => daysRemaining > 0 && daysRemaining <= days) ?? null;
  return { expiresOn, daysRemaining, reminderDays };
}

function materialReminders(materials, now = new Date()) {
  const due = [];
  for (const material of Array.isArray(materials) ? materials : []) {
    const window = reminderWindow(material?.firstStoredAt, now);
    if (!window || window.daysRemaining > 14) continue;
    due.push({
      name: String(material.fileName || material.name || '未命名资料'),
      materialId: material.id == null ? null : String(material.id),
      reminderDays: window.reminderDays,
      expiresOn: window.expiresOn,
      daysRemaining: window.daysRemaining,
    });
  }
  return due.sort((a, b) => a.daysRemaining - b.daysRemaining);
}

async function recordArchiveDownload(tenant, file, query = pg.query) {
  await query(`
    INSERT INTO course_archive_download_receipts (tenant, notebook_id, storage_path)
    SELECT tenant, notebook_id, storage_path FROM course_archive_files
    WHERE tenant=$1 AND storage_path=$2
    ON CONFLICT (tenant, notebook_id, storage_path) DO UPDATE SET last_sent_at=now()
  `, [tenant, file]);
}

module.exports = { listDatabaseObjects, reminderWindow, materialReminders, recordArchiveDownload };
