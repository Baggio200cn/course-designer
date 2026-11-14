'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const pg = require('../database/pg/client');
let ready;
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const positive = n => Number.isSafeInteger(n) && n > 0;
async function ensure() {
  if (!ready) ready = pg.ensureSchema().then(async () => {
    for (const statement of fs.readFileSync(path.join(__dirname, '../database/pg/schema-course-delivery.sql'), 'utf8').split(';').filter(s => s.trim())) {
      try { await pg.query(statement); } catch (e) {
        if (!['23505', '42P07'].includes(e.code)) throw e;
        await pg.query(statement);
      }
    }
  }).catch(e => { ready = null; throw e; });
  return ready;
}
async function access(db, notebookId) {
  if (db?.kind !== 'pg' || !db.tenant) fail('UNSUPPORTED_STORE', '交付记录需要已登录的服务器账号。');
  if (!positive(notebookId)) fail('BAD_ARGS', '课程编号无效。');
  if (!await db.getNotebookById(notebookId)) fail('NOT_FOUND', '课程不存在或无权访问。');
  await ensure();
}
// Internal export hook only: NOT registered as a public IPC. A receipt means
// bytes were built, not that a browser downloaded them or a school accepted them.
async function recordExport(db, { notebookId, stage, selection, filename, bytes }) {
  if (db?.kind !== 'pg') return { tracked: false, reason: '本地存储暂未提供交付账本' };
  await access(db, notebookId);
  if (!['design', 'lecture', 'quiz', 'homework'].includes(stage) || !Array.isArray(selection) || !selection.length || selection.length > 200 ||
      !Buffer.isBuffer(bytes) || !bytes.length || typeof filename !== 'string' || filename.length > 160 ||
      selection.some(s => !positive(s.lessonNumber) || !positive(Number(s.artifactId)) || typeof s.version !== 'string' || typeof s.sourceVersion !== 'string')) fail('BAD_ARGS', '导出记录不完整。');
  const id = crypto.randomUUID();
  const doc = { schemaVersion: 1, state: 'package-generated', stage, filename, byteLength: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    items: selection.map(s => ({ lessonNumber: s.lessonNumber, artifactId: Number(s.artifactId), version: s.version, sourceVersion: s.sourceVersion })),
    evidence: 'server-export', acceptance: 'not-verified' };
  await pg.query('INSERT INTO course_delivery_packages(tenant,notebook_id,id,doc) VALUES($1,$2,$3,$4::jsonb)', [db.tenant, notebookId, id, JSON.stringify(doc)]);
  return { tracked: true, id, sha256: doc.sha256 };
}
async function list(db, notebookId) {
  await access(db, notebookId);
  const packages = (await pg.query('SELECT id,doc,created_at FROM course_delivery_packages WHERE tenant=$1 AND notebook_id=$2 ORDER BY created_at DESC,id DESC LIMIT 100', [db.tenant, notebookId])).rows;
  const events = packages.length ? (await pg.query('SELECT package_id,sequence,doc,created_at FROM course_delivery_events WHERE tenant=$1 AND notebook_id=$2 AND package_id=ANY($3::uuid[]) ORDER BY sequence', [db.tenant, notebookId, packages.map(p => p.id)])).rows : [];
  return { items: packages.map(p => ({ id: p.id, ...p.doc, createdAt: p.created_at,
    events: events.filter(e => e.package_id === p.id).map(e => ({ sequence: e.sequence, ...e.doc, recordedAt: e.created_at })) })),
    note: '目前记录教学设计、讲稿、测验、作业的“已确认课次”选批导出。旧下载与其他导出入口尚未接入，空清单不代表从未交付。最多显示最近100份包。' };
}
async function reportHandoff(db, p) {
  await access(db, p.notebookId);
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(p.packageId || '') || !Number.isSafeInteger(p.expectedSequence) || p.expectedSequence < 0 ||
      p.confirmed !== true || !['handoff', 'correction'].includes(p.kind) || typeof p.destination !== 'string' || !p.destination.trim() || p.destination.length > 200 ||
      typeof p.note !== 'string' || !p.note.trim() || p.note.length > 2000) fail('BAD_ARGS', '请填写接收方与交接说明，并确认这是您实际交接情况的记录。');
  return pg.transaction(async q => {
    const found = await q('SELECT id FROM course_delivery_packages WHERE tenant=$1 AND notebook_id=$2 AND id=$3 FOR UPDATE', [db.tenant, p.notebookId, p.packageId]);
    if (!found.rows.length) fail('NOT_FOUND', '文件包记录不存在或无权访问。');
    const last = (await q('SELECT sequence FROM course_delivery_events WHERE tenant=$1 AND notebook_id=$2 AND package_id=$3 ORDER BY sequence DESC LIMIT 1', [db.tenant, p.notebookId, p.packageId])).rows[0]?.sequence || 0;
    if (last !== p.expectedSequence) fail('CHANGED', '交接记录已更新，请刷新后再填写。');
    if (last >= 100) fail('LIMIT', '本包交接记录已达100条，请联系管理员核查。');
    if (!last && p.kind === 'correction') fail('BAD_ARGS', '尚无交接记录可以更正。');
    const doc = { kind: p.kind, destination: p.destination.trim(), note: p.note.trim(), evidence: 'teacher-reported', acceptance: 'not-verified' };
    await q('INSERT INTO course_delivery_events(tenant,notebook_id,package_id,sequence,doc) VALUES($1,$2,$3,$4,$5::jsonb)', [db.tenant, p.notebookId, p.packageId, last + 1, JSON.stringify(doc)]);
    return { sequence: last + 1 };
  });
}
module.exports = { recordExport, list, reportHandoff };
