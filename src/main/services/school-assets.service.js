'use strict';
// Selected text only; membership never grants access to another tenant's course.
// Platform provisioning functions are NOT registered on the teacher IPC surface.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pg = require('../database/pg/client');
const { TYPES, version, fields } = require('./artifact-revision.service');
const { isArtifactConfirmed } = require('../v2/contracts');
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const idOK = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const roles = ['teacher', 'reviewer', 'admin'];
let ready;
async function ensure() {
  if (!ready) ready = pg.ensureSchema().then(async () => {
    const statements = fs.readFileSync(path.join(__dirname, '../database/pg/schema-school-assets.sql'), 'utf8').split(';').filter(s => s.trim());
    for (const statement of statements) {
      try { await pg.query(statement); } catch (e) {
        if (!['23505', '42P07'].includes(e.code)) throw e;
        await pg.query(statement);
      }
    }
  }).catch(e => { ready = null; throw e; });
  return ready;
}
function identity(db) {
  if (db?.kind !== 'pg' || !idOK(db.tenant)) fail('NO_STORE', '校本资产需要已登录的服务器账号。');
  return db.tenant;
}
function text(value, label, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) fail('BAD_ARGS', `${label}不能为空或超过长度限制。`);
  return value.trim();
}
async function member(q, organizationId, tenant, allowed = roles, lock = false) {
  if (!idOK(organizationId)) fail('BAD_ARGS', '学校编号无效。');
  const r = await q(`SELECT role,revision FROM teaching_memberships WHERE organization_id=$1 AND tenant=$2 AND active=true${lock ? ' FOR UPDATE' : ''}`, [organizationId, tenant]);
  if (!r.rows.length || !allowed.includes(r.rows[0].role)) fail('FORBIDDEN', '未获得该校本库的操作授权。');
  return r.rows[0];
}
async function audit(q, organizationId, actor, action, doc) {
  await q('INSERT INTO teaching_authorization_events(organization_id,actor,action,doc) VALUES ($1,$2,$3,$4::jsonb)', [organizationId, actor, action, JSON.stringify(doc)]);
}
// Only the platform-admin HTTP route may call these two provisioning functions.
async function provisionOrganization(actor, p) {
  if (!idOK(actor) || !idOK(p.id)) fail('BAD_ARGS', '账号或学校编号无效。');
  const name = text(p.name, '学校名称', 120);
  await ensure();
  return pg.transaction(async q => {
    const r = await q('INSERT INTO teaching_organizations(id,name) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id,name', [p.id, name]);
    if (!r.rows.length) fail('CONFLICT', '学校编号已存在，请使用原学校记录。');
    await audit(q, p.id, actor, 'organization-created', { name });
    return r.rows[0];
  });
}
async function provisionMember(actor, p) {
  if (!idOK(actor) || !idOK(p.organizationId) || !idOK(p.tenant) || !roles.includes(p.role) || typeof p.active !== 'boolean' || !Number.isSafeInteger(p.expectedRevision) || p.expectedRevision < 0) fail('BAD_ARGS', '请填写有效账号、角色、授权状态和当前版本。');
  await ensure();
  return pg.transaction(async q => {
    const org = await q('SELECT id FROM teaching_organizations WHERE id=$1 FOR UPDATE', [p.organizationId]);
    if (!org.rows.length) fail('NOT_FOUND', '学校不存在。');
    const old = (await q('SELECT role,active,revision FROM teaching_memberships WHERE organization_id=$1 AND tenant=$2 FOR UPDATE', [p.organizationId, p.tenant])).rows[0];
    if ((old?.revision || 0) !== p.expectedRevision) fail('CHANGED', '成员权限已改变，请刷新后重试。');
    const revision = (old?.revision || 0) + 1;
    await q(`INSERT INTO teaching_memberships(organization_id,tenant,role,active,revision) VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT(organization_id,tenant) DO UPDATE SET role=EXCLUDED.role,active=EXCLUDED.active,revision=EXCLUDED.revision`, [p.organizationId, p.tenant, p.role, p.active, revision]);
    await audit(q, p.organizationId, actor, 'membership-changed', { tenant: p.tenant, before: old || null, after: { role: p.role, active: p.active, revision } });
    return { revision };
  });
}
async function administration() {
  await ensure();
  return { organizations: (await pg.query('SELECT id,name FROM teaching_organizations ORDER BY name,id')).rows,
    memberships: (await pg.query('SELECT organization_id AS "organizationId",tenant,role,active,revision FROM teaching_memberships ORDER BY organization_id,tenant')).rows };
}
async function organizations(db, { lock = false } = {}) {
  const tenant = identity(db); await ensure();
  return { items: (await pg.query(`SELECT o.id,o.name,m.role FROM teaching_organizations o JOIN teaching_memberships m ON m.organization_id=o.id WHERE m.tenant=$1 AND m.active=true ORDER BY o.name,o.id${lock ? ' FOR SHARE OF m' : ''}`, [tenant])).rows };
}
async function source(db, p) {
  if (!positive(p.notebookId) || !positive(p.artifactId)) fail('BAD_ARGS', '请选择本课的一份成果。');
  const nb = await db.getNotebookById(p.notebookId);
  const a = nb && await db.getArtifactById(p.artifactId);
  if (!a || Number(a.notebookId) !== p.notebookId || a.status === 'deleted' || TYPES[a.stage] !== a.type) fail('NOT_FOUND', '成果不存在或无权访问。');
  if (!isArtifactConfirmed(a) || a.dirty || (a.metadata?.autoPath && a.metadata.autoPath.reviewed !== true)) fail('UNREVIEWED', '请先在原课程复核并确认这份成果。');
  return a;
}
async function sourceOptions(db, p) {
  identity(db);
  const a = await source(db, p);
  return { artifactId: a.id, fingerprint: version(a), fields: fields(a.content).filter(f => f.text.trim()).map(f => ({ path: f.path, text: f.text, label: f.label || '正文' })) };
}
async function submit(db, p) {
  const tenant = identity(db);
  if (!positive(p.notebookId) || !positive(p.artifactId)) fail('BAD_ARGS', '请选择本课的一份成果。');
  const title = text(p.title, '成果标题', 160), purpose = text(p.purpose, '适用范围与局限', 2000);
  if (p.sharingConfirmed !== true) fail('CONSENT_REQUIRED', '请确认有权将所选文字提交本校共享审核。');
  if (p.redactionConfirmed !== true) fail('REDACTION_REQUIRED', '请先核对标题、用途和正文，移除个人识别信息后再提交。');
  await ensure();
  return pg.transaction(async q => {
    await member(q, p.organizationId, tenant, roles, true);
    // Serialize with the owning course/artifact writer; do not trust a client snapshot.
    await q('SELECT id FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [tenant, p.notebookId]);
    await q('SELECT id FROM artifacts WHERE tenant=$1 AND id=$2 FOR UPDATE', [tenant, p.artifactId]);
    const a = await source(db, p);
    if (version(a) !== p.fingerprint) fail('CHANGED', '原成果已变化，请重新选择提交内容。');
    const selected = fields(a.content).find(f => JSON.stringify(f.path) === JSON.stringify(p.path));
    if (!selected) fail('BAD_ARGS', '请选择可分享的正文段落。');
    const content = text(selected.text, '提交文字', 50000);
    const shareableFields = [title, purpose, content];
    const identifiable = /(?:学生姓名|学生手机号|学号|身份证号(?:码)?)[：:=]\s*(?!已脱敏|已隐去|匿名|\*|【已删除】)[\p{L}\d]{2,}|(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dXx](?!\w)/u;
    if (shareableFields.some(value => identifiable.test(value.normalize('NFKC'))))
      fail('REDACTION_REQUIRED', '所选标题、用途或正文仍含疑似个人识别信息。请在原成果中脱敏并重新确认，或选择其他段落。');
    const doc = { title, purpose, content, source: { artifactId: a.id, notebookId: p.notebookId, stage: a.stage, path: selected.path, fingerprint: version(a) }, provenance: 'teacher-reviewed-artifact-excerpt', contentHash: hash(content) };
    // No indefinite retention exception: three calendar months, clamped to month end.
    const now = new Date(), expiry = new Date(now);
    const day = expiry.getUTCDate(); expiry.setUTCDate(1); expiry.setUTCMonth(expiry.getUTCMonth() + 3);
    const last = new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate(); expiry.setUTCDate(Math.min(day, last));
    const id = crypto.randomUUID();
    await q('INSERT INTO school_asset_candidates(id,organization_id,author,status,doc,expires_at) VALUES ($1,$2,$3,$4,$5::jsonb,$6)', [id, p.organizationId, tenant, 'pending', JSON.stringify(doc), expiry.toISOString()]);
    await audit(q, p.organizationId, tenant, 'asset-submitted', { id, contentHash: doc.contentHash, sourceFingerprint: doc.source.fingerprint, redactionConfirmed: true, sharingConfirmed: true, reviewedFieldsHash: hash(shareableFields) });
    return { id, revision: 1, status: 'pending' };
  });
}
function visible(row, tenant) {
  // No original tenant/course identifiers or private metadata sent to other users.
  return { id: row.id, title: row.doc.title, purpose: row.doc.purpose, content: row.doc.content, contentHash: row.doc.contentHash,
    status: row.status, revision: row.revision, mine: row.author === tenant, stage: row.doc.source.stage,
    expiresAt: row.expires_at, createdAt: row.created_at, reviewNote: row.doc.review?.note || '',
    provenance: row.doc.provenance };
}
async function list(db, p) {
  const tenant = identity(db); await ensure();
  return pg.transaction(async q => {
    const m = await member(q, p.organizationId, tenant, roles, true);
    const rows = await q(`SELECT * FROM school_asset_candidates WHERE organization_id=$1 AND expires_at>now() AND (status='approved' OR author=$2 OR $3) ORDER BY created_at DESC,id LIMIT 201`, [p.organizationId, tenant, ['reviewer', 'admin'].includes(m.role)]);
    return { role: m.role, items: rows.rows.slice(0, 200).map(row => visible(row, tenant)), truncated: rows.rows.length > 200 };
  });
}
async function review(db, p) {
  const tenant = identity(db), note = text(p.note, '审核说明', 2000);
  if (!['approved', 'rejected', 'withdrawn'].includes(p.decision) || !positive(p.revision) || !idOK(p.id)) fail('BAD_ARGS', '审核操作无效。');
  await ensure();
  return pg.transaction(async q => {
    await member(q, p.organizationId, tenant, p.decision === 'withdrawn' ? roles : ['reviewer', 'admin'], true);
    const row = (await q('SELECT * FROM school_asset_candidates WHERE organization_id=$1 AND id=$2 AND expires_at>now() FOR UPDATE', [p.organizationId, p.id])).rows[0];
    if (!row) fail('NOT_FOUND', '成果不存在或已到期。');
    if (row.revision !== p.revision || row.doc.contentHash !== p.contentHash) fail('CHANGED', '审核内容或状态已改变，请刷新后重试。');
    if (p.decision !== 'withdrawn' && row.author === tenant) fail('SELF_REVIEW', '不能审核通过或驳回自己提交的成果，请由另一位授权人员审核。');
    if (p.decision === 'withdrawn' && row.author !== tenant) fail('FORBIDDEN', '只能撤回自己提交的成果。');
    if (p.decision !== 'withdrawn' && row.status !== 'pending' || p.decision === 'withdrawn' && !['pending', 'approved'].includes(row.status)) fail('BAD_STATE', '该成果当前状态不支持此操作。');
    const doc = { ...row.doc, review: { note, actor: tenant, decision: p.decision, at: new Date().toISOString() } };
    await q('UPDATE school_asset_candidates SET status=$1,revision=revision+1,doc=$2::jsonb WHERE id=$3', [p.decision, JSON.stringify(doc), p.id]);
    await audit(q, p.organizationId, tenant, 'asset-reviewed', { id: p.id, before: row.status, after: p.decision, contentHash: row.doc.contentHash, note });
    return { id: p.id, status: p.decision, revision: row.revision + 1 };
  });
}
async function adopt(db, p) {
  const tenant = identity(db);
  if (!positive(p.notebookId) || !positive(p.revision) || !idOK(p.id) || !['example', 'style'].includes(p.use)) fail('BAD_ARGS', '请选择目标课程及参考用途。');
  if (p.applicabilityConfirmed !== true) fail('CONSENT_REQUIRED', '请先核对本课适用性，再引用此文字。');
  const note = text(p.note, '本课使用说明', 2000);
  await ensure();
  return pg.transaction(async q => {
    await member(q, p.organizationId, tenant, roles, true);
    const row = (await q('SELECT * FROM school_asset_candidates WHERE organization_id=$1 AND id=$2 AND expires_at>now() FOR UPDATE', [p.organizationId, p.id])).rows[0];
    if (!row || row.status !== 'approved') fail('UNAVAILABLE', '共享成果未通过审核、已撤回或已到期，请刷新。');
    if (row.revision !== p.revision || row.doc.contentHash !== p.contentHash) fail('CHANGED', '共享成果已改变，请重新核对。');
    await q('SELECT id FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [tenant, p.notebookId]);
    const nb = await db.getNotebookById(p.notebookId);
    if (!nb) fail('NOT_FOUND', '目标课程不存在或无权访问。');
    const materials = Array.isArray(nb.courseMaterials) ? nb.courseMaterials : [];
    const materialId = `school-${row.id}-v${row.revision}`;
    // A repeated click or response loss cannot duplicate or overwrite an adopted copy.
    const existing = materials.find(m => m.id === materialId);
    if (existing) return { materialId, alreadyAdopted: true };
    const receipt = { organizationId: p.organizationId, assetId: row.id, revision: row.revision, contentHash: row.doc.contentHash,
      adoptedAt: new Date().toISOString(), use: p.use, note, provenance: row.doc.provenance };
    const content = ['【校本教师成果参考，不是原始事实证明】', `标题：${row.doc.title}`, `来源记录：${row.id} · 版本 ${row.revision}`,
      `适用范围与局限：${row.doc.purpose}`, `本课使用说明：${note}`,
      p.use === 'style' ? '用途：仅参考表达与组织形式，不采用其中的课程事实。' : '用途：教学举例参考；其中事实和数据仍需本课原始素材支持，不能作为真实事件已获证实的依据。',
      '以下为获准共享的原文：', row.doc.content].join('\n\n');
    await db.updateNotebook(p.notebookId, { courseMaterials: [...materials, { id: materialId, fileName: `校本参考-${row.doc.title}.md`, kind: '其他',
      tags: [p.use], text: content, addedAt: receipt.adoptedAt, schoolAssetReceipt: receipt }] });
    await audit(q, p.organizationId, tenant, 'asset-adopted', { notebookId: p.notebookId, materialId, ...receipt });
    return { materialId, alreadyAdopted: false };
  });
}
module.exports = { provisionOrganization, provisionMember, administration, organizations, sourceOptions, submit, list, review, adopt };
