'use strict';
const assert = require('node:assert/strict');
process.env.YUKE_PG_URL = 'pglite://memory';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const pg = require('../src/main/database/pg/client');
const { listDatabaseObjects, reminderWindow, materialReminders, recordArchiveDownload } = require('../src/main/services/teacher-retention-inventory.service');

async function main() {
  const date = '2026-01-31T12:00:00Z';
  const doc = JSON.stringify({ createdAt: date, text: 'private fixture' });
  await pg.query("INSERT INTO artifacts (tenant,id,notebook_id,type,doc) VALUES ('alpha',1,7,'lecture_final',$1)", [doc]);
  await pg.query("INSERT INTO resources (tenant,id,notebook_id,doc) VALUES ('alpha',1,7,$1), ('alpha',2,8,$1), ('beta',3,7,$1)", [doc]);
  const db = { kind: 'pg', tenant: 'alpha', getNotebookById: async id => id === 7 };
  const result = await listDatabaseObjects(db, 7);
  assert.equal(result.inventoryComplete, false);
  assert.equal(result.objects.length, 2);
  assert.notEqual(result.objects[0].id, result.objects[1].id);
  assert.deepEqual(result.objects.map(row => row.copies[0].kind), ['postgres-artifact', 'postgres-resource']);
  assert.ok(result.objects.every(row => row.firstStoredAt === null));
  assert.ok(!JSON.stringify(result).includes('private fixture'));
  await assert.rejects(listDatabaseObjects(db, 8));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'yuke-retention-'));
  try {
    const file = path.join(root, 'shared.txt');
    await fs.writeFile(file, 'fixture');
    await pg.query("UPDATE resources SET storage_path=$1 WHERE id IN (1,2,3)", [file]);
    const { objects } = await listDatabaseObjects(db, 7, { dataRoot: root });
    assert.deepEqual(objects[1].fileEvidence, { state: 'present', otherExactPathReferences: 2 });
    assert.ok(!JSON.stringify(objects).includes(file));
    await fs.unlink(file);
    const missing = await listDatabaseObjects(db, 7, { dataRoot: root });
    assert.equal(missing.objects[1].fileEvidence.state, 'missing');
  } finally {
    await fs.rmdir(root);
  }
  const manager = require('../src/main/database/db-pg').fromTenant('alpha');
  const imported = await manager.createResource({ notebookId: 7, storagePath: '/fixture/new' }, { newlyStored: true });
  assert.equal(imported.firstStoredAt, imported.createdAt);
  const renamed = await manager.updateResource(imported.id, { name: 'renamed', firstStoredAt: date });
  assert.equal(renamed.firstStoredAt, imported.firstStoredAt);
  const indexed = await listDatabaseObjects(db, 7);
  assert.ok(indexed.objects.some(row => row.firstStoredAt === imported.firstStoredAt));
  const replaced = await manager.updateResource(imported.id, { storagePath: '/fixture/replacement', firstStoredAt: date });
  assert.equal(replaced.firstStoredAt, undefined);
  const notebook = await manager.createNotebook({ name: 'inventory fixture', courseMaterials: [
    { id: 'legacy', text: 'legacy private text' },
  ] });
  const writes = require('../src/main/services/course-material-write.service');
  const saved = await writes.append(manager, notebook.id, { id: 'new', text: 'new private text' });
  const courseInventory = await listDatabaseObjects(manager, notebook.id);
  const byMaterialId = new Map(courseInventory.objects.map(row => [row.copies[0].materialId, row]));
  assert.equal(byMaterialId.get('legacy').firstStoredAt, null);
  assert.equal(byMaterialId.get('new').firstStoredAt, saved.materials[1].firstStoredAt);
  assert.ok(!JSON.stringify(courseInventory).includes('private text'));
  assert.equal(courseInventory.inventoryComplete, false);
  await pg.query("INSERT INTO notebooks (tenant,id,doc) VALUES ('alpha',7,'{}')");
  const archiveRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'yuke-archive-'));
  try {
    const archiveDb = {
      kind: 'pg', tenant: 'alpha', getApiKey: () => archiveRoot,
      getNotebookById: async id => id === 7 ? { id, name: 'archive fixture' } : null,
      getArtifactsByNotebook: async () => [{ id: 1, content: {
        header: { courseName: 'archive fixture' },
        schedule: [{ session: 1, chapter: 'Chapter', content: 'Lesson', hours: 2 }],
      } }],
    };
    const archive = require('../src/main/services/auto-archive.service').archiveConfirmedArtifact;
    const request = { db: archiveDb, notebookId: 7, stage: 'schedule', artifactId: 1 };
    assert.equal((await archive(request)).ok, true);
    const readArchive = async () => (await listDatabaseObjects(archiveDb, 7)).objects.find(row => row.type === 'course-archive');
    const first = (await readArchive()).firstStoredAt;
    assert.ok(Number.isFinite(Date.parse(first)));
    const [{ storage_path: archiveFile }] = (await pg.query(
      'SELECT storage_path FROM course_archive_files WHERE tenant=$1 AND notebook_id=$2', ['alpha', 7])).rows;
    await recordArchiveDownload('alpha', archiveFile);
    assert.equal((await archive(request)).ok, true);
    assert.equal((await readArchive()).firstStoredAt, first);
    assert.equal((await pg.query('SELECT 1 FROM course_archive_download_receipts WHERE storage_path=$1', [archiveFile])).rows.length, 0);
  } finally {
    await fs.rm(archiveRoot, { recursive: true });
  }
  assert.equal(reminderWindow(null), null);
  assert.deepEqual(reminderWindow('2026-01-30T16:00:00Z', new Date('2026-04-23T16:00:00Z')),
    { expiresOn: '2026-04-30', daysRemaining: 6, reminderDays: 7 });
  assert.equal(reminderWindow(date, new Date('2026-04-29T16:00:00Z')).reminderDays, null);
  assert.deepEqual(materialReminders([
    { fileName: 'expiring', firstStoredAt: date, text: 'private' },
    { name: 'unknown' },
    { name: 'later', firstStoredAt: '2026-04-01T00:00:00Z' },
  ], new Date('2026-04-24T00:00:00Z')), [{ name: 'expiring', materialId: null, reminderDays: 7, expiresOn: '2026-04-30', daysRemaining: 6 }]);
  const notices = require('../src/main/services/course-basis.service');
  const now = new Date();
  const stored = new Date(now);
  while (reminderWindow(stored.toISOString(), now).daysRemaining > 5) stored.setUTCDate(stored.getUTCDate() - 1);
  await manager.updateNotebook(notebook.id, { courseMaterials: [{ id: 'notice', firstStoredAt: stored.toISOString() }] });
  const [notice] = (await notices.status(manager, notebook.id)).retentionReminders;
  assert.equal(notice.acknowledged, false);
  assert.ok(notice.reminderDays);
  await assert.rejects(notices.acknowledgeRetention(manager, notebook.id, { ...notice, expiresOn: '2000-01-01' }));
  await notices.acknowledgeRetention(manager, notebook.id, notice);
  await notices.acknowledgeRetention(manager, notebook.id, notice);
  assert.equal((await notices.status(manager, notebook.id)).retentionReminders[0].acknowledged, true);
  const output = path.join(os.tmpdir(), 'archive-notice.docx');
  await pg.query('INSERT INTO course_archive_files VALUES ($1,$2,$3,$4,$5)',
    ['alpha', notebook.id, output, 1, stored.toISOString()]);
  const pending = (await notices.status(manager, notebook.id)).retentionReminders;
  const archivedNotice = pending.find(item => item.name === 'archive-notice.docx');
  assert.equal(archivedNotice.acknowledged, false);
  assert.notEqual(archivedNotice.materialId, notice.materialId);
  assert.ok(!JSON.stringify(pending).includes(JSON.stringify(output).slice(1, -1)));
  await assert.rejects(notices.acknowledgeRetention(
    require('../src/main/database/db-pg').fromTenant('beta'), notebook.id, archivedNotice));
  await notices.acknowledgeRetention(manager, notebook.id, archivedNotice);
  assert.equal((await notices.status(manager, notebook.id)).retentionReminders
    .find(item => item.materialId === archivedNotice.materialId).acknowledged, true);
  await recordArchiveDownload('beta', output);
  await recordArchiveDownload('alpha', output + '.missing');
  assert.equal((await pg.query('SELECT count(*) AS count FROM course_archive_download_receipts')).rows[0].count.toString(), '0');
  await recordArchiveDownload('alpha', output);
  await recordArchiveDownload('alpha', output);
  assert.equal((await pg.query('SELECT count(*) AS count FROM course_archive_download_receipts')).rows[0].count.toString(), '1');
  const sent = (await notices.status(manager, notebook.id)).retentionReminders
    .find(item => item.materialId === archivedNotice.materialId);
  assert.ok(Number.isFinite(Date.parse(sent.lastSentAt)));
  await manager.deleteNotebook(notebook.id);
  for (const table of ['course_archive_files', 'course_archive_download_receipts', 'course_retention_receipts']) {
    const { rows } = await pg.query(`SELECT 1 FROM ${table} WHERE tenant=$1 AND notebook_id=$2`, ['alpha', notebook.id]);
    assert.equal(rows.length, 0);
  }
  assert.equal((await pg.query("SELECT 1 FROM course_archive_files WHERE tenant='alpha' AND notebook_id=7")).rows.length, 1);
  console.log('Retention database inventory verified');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
