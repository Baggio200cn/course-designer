'use strict';
// Disposable real database transactions; no private courses or model calls.
if (process.env.YUKE_ISOLATED_SCHOOL_DB === '1') {
  const url = new URL(process.env.YUKE_PG_URL);
  if (url.pathname !== '/yuke_school_test' || !url.searchParams.get('host')?.startsWith('/tmp/yuke-school-db-')) {
    throw Error('学校试点回归仅允许使用专用临时数据库');
  }
} else {
  process.env.YUKE_PG_URL = 'pglite://memory';
}
const assert = require('assert/strict');
const pg = require('../src/main/database/pg/client');
const Pg = require('../src/main/database/db-pg');
const service = require('../src/main/services/school-assets.service');
let checks = 0;
async function rejects(fn, code) { await assert.rejects(fn, e => e.code === code); checks++; }
async function main() {
  const teacher = Pg.fromTenant('asset-teacher'), reviewer = Pg.fromTenant('asset-reviewer'), peer = Pg.fromTenant('asset-peer'), outsider = Pg.fromTenant('asset-outsider');
  await service.provisionOrganization('platform-admin', { id: 'school-a', name: '共享测试学校' });
  await service.provisionOrganization('platform-admin', { id: 'school-b', name: '共享测试学校' });
  for (const [tenant, role] of [['asset-teacher', 'teacher'], ['asset-reviewer', 'reviewer'], ['asset-peer', 'teacher']]) await service.provisionMember('platform-admin', { organizationId: 'school-a', tenant, role, active: true, expectedRevision: 0 });
  await service.provisionMember('platform-admin', { organizationId: 'school-b', tenant: outsider.tenant, role: 'admin', active: true, expectedRevision: 0 });
  assert.equal((await service.organizations(teacher)).items.length, 1); checks++;
  await rejects(() => service.list(outsider, { organizationId: 'school-a' }), 'FORBIDDEN');
  await rejects(() => service.provisionMember('platform-admin', { organizationId: 'school-a', tenant: teacher.tenant, role: 'admin', active: true, expectedRevision: 0 }), 'CHANGED');
  const nb = await teacher.createNotebook({ name: '私有课程', school: '共享测试学校' });
  const a = await teacher.createArtifact({ notebookId: nb.id, type: 'lecture_final', stage: 'lecture', metadata: { lessonNumber: 1 }, content: { finalScript: '这是隔离测试使用的完整讲稿正文，不属于真实教师课程资料。'.repeat(8) + ' 学号：SYNTHETIC2026', text: '可以共享的教学类比。', privateNote: '不提交的私人段落', metadata: { secret: 'NEVER_SHARE' } }, confirmed: true, status: 'confirmed' });
  const opts = await service.sourceOptions(teacher, { notebookId: nb.id, artifactId: a.id });
  assert(!JSON.stringify(opts).includes('NEVER_SHARE')); checks++;
  await rejects(() => service.sourceOptions(outsider, { notebookId: nb.id, artifactId: a.id }), 'NOT_FOUND');
  const p = { organizationId: 'school-a', notebookId: nb.id, artifactId: a.id, fingerprint: opts.fingerprint, path: ['text'], title: '教学类比', purpose: '适用于入门解释；不代替专业定义。', sharingConfirmed: true, redactionConfirmed: true };
  await rejects(() => service.submit(teacher, { ...p, sharingConfirmed: false }), 'CONSENT_REQUIRED');
  await rejects(() => service.submit(teacher, { ...p, redactionConfirmed: false }), 'REDACTION_REQUIRED');
  await rejects(() => service.submit(teacher, { ...p, purpose: '学号：SYNTHETIC2026' }), 'REDACTION_REQUIRED');
  await rejects(() => service.submit(teacher, { ...p, title: '学生姓名：虚构测试名' }), 'REDACTION_REQUIRED');
  await rejects(() => service.submit(teacher, { ...p, fingerprint: 'stale' }), 'CHANGED');
  await rejects(() => service.submit(teacher, { ...p, path: ['metadata', 'secret'] }), 'BAD_ARGS');
  await rejects(() => service.submit(teacher, { ...p, path: ['finalScript'] }), 'REDACTION_REQUIRED');
  const submission = await service.submit(teacher, p);
  assert.equal((await service.list(peer, { organizationId: 'school-a' })).items.length, 0); checks++;
  const r = (await service.list(reviewer, { organizationId: 'school-a' })).items[0];
  assert.equal(r.content, '可以共享的教学类比。'); assert(!JSON.stringify(r).includes('私人')); assert(!JSON.stringify(r).includes('notebookId')); checks++;
  const decision = { organizationId: 'school-a', id: submission.id, revision: r.revision, contentHash: r.contentHash, decision: 'approved', note: '核对原理与适用范围，准予校内参考。' };
  await rejects(() => service.review(teacher, decision), 'FORBIDDEN');
  await service.provisionMember('platform-admin', { organizationId: 'school-a', tenant: teacher.tenant, role: 'reviewer', active: true, expectedRevision: 1 });
  await rejects(() => service.review(teacher, decision), 'SELF_REVIEW');
  await rejects(() => service.review(reviewer, { ...decision, contentHash: 'wrong' }), 'CHANGED');
  await service.review(reviewer, decision);
  await rejects(() => service.review(reviewer, decision), 'CHANGED');
  assert.equal((await service.list(peer, { organizationId: 'school-a' })).items[0].status, 'approved'); checks++;
  const target = await peer.createNotebook({ name: '参考目标课程', courseMaterials: [{ id: 'original', text: '原始素材保留', tags: ['content'] }] });
  const adoption = { organizationId: 'school-a', notebookId: target.id, id: submission.id, revision: 2, contentHash: r.contentHash, use: 'example', note: '仅用于入门类比，专业定义仍按本课教材核对。', applicabilityConfirmed: true };
  await rejects(() => service.adopt(peer, { ...adoption, applicabilityConfirmed: false }), 'CONSENT_REQUIRED');
  await rejects(() => service.adopt(peer, { ...adoption, revision: 1 }), 'CHANGED');
  await rejects(() => service.adopt(peer, { ...adoption, notebookId: nb.id }), 'NOT_FOUND');
  await rejects(() => service.adopt(outsider, adoption), 'FORBIDDEN');
  await rejects(() => service.adopt(peer, { ...adoption, use: 'boundary' }), 'BAD_ARGS');
  const beforeBasis = require('../src/main/services/course-basis.service').build(await peer.getNotebookById(target.id)).fingerprint;
  const materialWrite = require('../src/main/services/course-material-write.service');
  const beforeMaterials = (await peer.getNotebookById(target.id)).courseMaterials;
  const beforeFingerprint = materialWrite.fingerprint(beforeMaterials);
  const copied = await service.adopt(peer, adoption);
  await rejects(() => materialWrite.replace(peer, target.id, beforeMaterials, beforeFingerprint), 'MATERIALS_CHANGED');
  await rejects(() => materialWrite.replace(peer, target.id, beforeMaterials), 'MATERIALS_CHANGED');
  assert.equal((await service.adopt(peer, adoption)).alreadyAdopted, true); checks++;
  const after = await peer.getNotebookById(target.id);
  assert.equal(after.courseMaterials.length, 2); assert.equal(after.courseMaterials[0].text, '原始素材保留');
  const copy = after.courseMaterials[1]; assert.equal(copy.id, copied.materialId); assert(copy.text.includes('不是原始事实证明'));
  assert.deepEqual(copy.tags, ['example']); assert.equal(copy.schoolAssetReceipt.contentHash, r.contentHash);
  assert(!JSON.stringify(copy).includes('不提交的私人段落')); checks++;
  assert.notEqual(require('../src/main/services/course-basis.service').build(after).fingerprint, beforeBasis); checks++;
  const currentFingerprint = materialWrite.fingerprint(after.courseMaterials);
  const competing = await Promise.allSettled([
    materialWrite.replace(peer, target.id, [...after.courseMaterials, { id: 'tab-a', text: '页面A新增' }], currentFingerprint),
    materialWrite.replace(peer, target.id, [...after.courseMaterials, { id: 'tab-b', text: '页面B新增' }], currentFingerprint),
  ]);
  assert.equal(competing.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(competing.find(x => x.status === 'rejected').reason.code, 'MATERIALS_CHANGED');
  assert.equal((await peer.getNotebookById(target.id)).courseMaterials.length, 3); checks++;
  // Two links fetched concurrently append at commit time, never from stale fetch-start snapshots.
  await Promise.all([
    materialWrite.append(peer, target.id, { id: 'url-a', text: '链接A正文' }),
    materialWrite.append(peer, target.id, { id: 'url-b', text: '链接B正文' }),
  ]);
  const withLinks = (await peer.getNotebookById(target.id)).courseMaterials;
  assert.equal(withLinks.length, 5);
  assert(withLinks.some(m => m.id === 'url-a') && withLinks.some(m => m.id === 'url-b'));
  assert.equal(withLinks[1].schoolAssetReceipt.assetId, submission.id); checks++;
  // Source changes never silently overwrite the submitted snapshot.
  await teacher.updateArtifact(a.id, { content: { finalScript: '这是修改后的隔离测试讲稿，仍然不属于真实教师课程资料。'.repeat(8), text: '原课程已修改。' }, confirmed: false, dirty: true });
  assert.equal((await service.list(peer, { organizationId: 'school-a' })).items[0].content, '可以共享的教学类比。'); checks++;
  await rejects(() => service.submit(teacher, p), 'UNREVIEWED');
  await service.provisionMember('platform-admin', { organizationId: 'school-a', tenant: peer.tenant, role: 'teacher', active: false, expectedRevision: 1 });
  await rejects(() => service.list(peer, { organizationId: 'school-a' }), 'FORBIDDEN');
  await rejects(() => service.adopt(peer, adoption), 'FORBIDDEN');
  await service.review(teacher, { ...decision, revision: 2, decision: 'withdrawn', note: '停止共享，原课程已更新。' });
  await service.provisionMember('platform-admin', { organizationId: 'school-a', tenant: peer.tenant, role: 'teacher', active: true, expectedRevision: 2 });
  assert.equal((await service.list(peer, { organizationId: 'school-a' })).items.length, 0); checks++;
  await rejects(() => service.adopt(peer, adoption), 'UNAVAILABLE');
  assert.equal((await peer.getNotebookById(target.id)).courseMaterials[1].text, copy.text); checks++;
  await pg.query('UPDATE school_asset_candidates SET expires_at=now()-interval \'1 day\' WHERE id=$1', [submission.id]);
  assert.equal((await service.list(teacher, { organizationId: 'school-a' })).items.length, 0); checks++;
  await rejects(() => service.review(reviewer, { ...decision, revision: 3 }), 'NOT_FOUND');
  // Platform provisioning is deliberately absent from all teacher IPC handlers.
  const handlers = new Map(); require('../src/main/ipc/v2/school-assets.handlers').register({ handle: (k, fn) => handlers.set(k, fn) }, () => ({ db: outsider }));
  assert.deepEqual([...handlers.keys()].filter(key => key.startsWith('v2:schoolAsset')).sort(), [
    'v2:schoolAssetAdopt', 'v2:schoolAssetList', 'v2:schoolAssetOrganizations',
    'v2:schoolAssetReview', 'v2:schoolAssetSourceOptions', 'v2:schoolAssetSubmit',
  ]); checks++;
  assert(![...handlers.keys()].some(key => /provision/i.test(key))); checks++;
  const denied = await handlers.get('v2:schoolAssetList')(null, { organizationId: 'school-a', tenant: reviewer.tenant, role: 'admin' });
  assert.equal(denied.code, 'FORBIDDEN'); checks++;
  const events = (await pg.query('SELECT actor,action,doc FROM teaching_authorization_events')).rows;
  assert(events.some(e => e.action === 'asset-reviewed')); checks++;
  const approved = events.filter(e => e.action === 'asset-reviewed' && e.doc?.after === 'approved');
  const submitted = events.filter(e => e.action === 'asset-submitted');
  assert.equal(submitted.length,1); assert.equal(submitted[0].actor,teacher.tenant);
  assert.equal(submitted[0].doc.redactionConfirmed,true); assert.equal(submitted[0].doc.sharingConfirmed,true);
  assert(approved.some(e => e.actor===reviewer.tenant)); checks++;
  console.log(`PASS school assets: ${checks} checks; selected excerpt, explicit memberships, review separation, revocation, expiry; no AI calls.`);
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => pg.closeAll());
