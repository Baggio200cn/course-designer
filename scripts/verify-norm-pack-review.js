'use strict';
// Real database transactions, synthetic courses and school rules. No model calls.
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('assert/strict');
const pg = require('../src/main/database/pg/client');
const Pg = require('../src/main/database/db-pg');
const store = require('../src/main/services/norm-pack-store.service');
const review = require('../src/main/services/norm-pack-review.service');
async function main() {
  const db = Pg.fromTenant('rule-teacher-a'), other = Pg.fromTenant('rule-teacher-b');
  const nb = await db.createNotebook({ name: '规则预览合成课', school: '测试学校', minutesPerHour: 45 });
  const doc = { id: 'review-school', name: '审阅测试规则', teachingMode: 'flexible', visibleTo: ['rule-teacher-a'],
    units: { minutesPerHour: 60, hoursPerSession: 2 }, extraRules: ['说明课程依据来源'] };
  await store.createPack(doc);
  const opts = { id: doc.id, mode: 'apply', version: 1 };
  const first = await review.preview(db, nb.id, opts);
  assert.equal((await db.getNotebookById(nb.id)).normPackRef, undefined, 'preview is read only');
  assert(first.units.find(u => u.key === 'hoursPerSession').willFill);
  assert(!first.units.find(u => u.key === 'minutesPerHour').willFill);
  assert(!('visibleTo' in first.after), 'other-school visibility is not exposed');
  await assert.rejects(review.preview(other, nb.id, opts), { code: 'NOT_FOUND' });
  const foreign = await other.createNotebook({ name: '其他老师的课' });
  await assert.rejects(review.preview(other, foreign.id, opts), { code: 'PACK_NOT_FOUND' });
  await db.updateNotebook(nb.id, { hoursPerSession: 3 });
  await assert.rejects(review.adopt(db, nb.id, { ...opts, receipt: first.receipt }), { code: 'RULE_REVIEW_CHANGED' });
  assert.equal((await db.getNotebookById(nb.id)).normPackRef, undefined, 'stale preview does not bind');
  const fresh = await review.preview(db, nb.id, opts);
  await store.createPack({ ...doc, extraRules: ['新版追加规则：记录成果修改'] });
  const bound = await review.adopt(db, nb.id, { ...opts, receipt: fresh.receipt });
  assert.equal(bound.normPackRef.version, 1, 'new publication does not change the version already reviewed');
  assert.equal(bound.notebook.minutesPerHour, 45); assert.equal(bound.notebook.hoursPerSession, 3);
  assert.equal(bound.notebook.normPack.extraRules[0].text, doc.extraRules[0]);
  const upgrade = await review.preview(db, nb.id, { mode: 'upgrade' });
  assert.equal(upgrade.to.version, 2);
  assert(upgrade.changes.some(c => c.key === 'extraRules'));
  await store.createPack({ ...doc, units: { minutesPerHour: 80 }, extraRules: ['第三版规则'] });
  const upgraded = await review.adopt(db, nb.id, { mode: 'upgrade', ...upgrade.to, receipt: upgrade.receipt });
  assert.equal(upgraded.to.version, 2, 'upgrade pins the reviewed version');
  assert.equal(upgraded.notebook.minutesPerHour, 45, 'upgrade does not overwrite teacher time');
  assert.equal(Number((await pg.query('SELECT count(*) n FROM norm_pack_adoptions')).rows[0].n), 2);
  const receipt = (await pg.query('SELECT doc FROM norm_pack_adoptions WHERE receipt=$1', [fresh.receipt])).rows[0].doc;
  assert.equal(receipt.after.extraRules[0].text, doc.extraRules[0], 'adoption receipt retains original rules');
  const history = await review.history(db, nb.id);
  assert.equal(history.items.length, 2);
  assert.equal(history.items.find(x => x.to.version === 1).after.extraRules[0].text, doc.extraRules[0]);
  assert(history.items.every(x => x.createdAt));
  await assert.rejects(review.history(other, nb.id), { code: 'NOT_FOUND' });
  assert.deepEqual((await review.history(other, foreign.id)).items, [], 'history cannot inherit another course receipts');
  const latest = await review.preview(db, nb.id, { mode: 'upgrade' });
  const raced = await Promise.allSettled([1, 2].map(() => review.adopt(db, nb.id, { mode: 'upgrade', ...latest.to, receipt: latest.receipt })));
  assert.equal(raced.filter(x => x.status === 'fulfilled').length, 1, 'concurrent upgrades apply exactly once');
  assert.equal(Number((await pg.query('SELECT count(*) n FROM norm_pack_adoptions')).rows[0].n), 3);
  // An old private version cannot leak just because the newest version is public.
  await store.createPack({ ...doc, id: 'private-history', visibleTo: ['rule-teacher-a'] });
  await store.createPack({ ...doc, id: 'private-history', visibleTo: ['*'] });
  await assert.rejects(review.preview(other, foreign.id, { id: 'private-history', version: 1 }), { code: 'PACK_NOT_FOUND' });
  const channels = {};
  require('../src/main/ipc/v2/norm-pack.handlers').register({ handle: (name, fn) => { channels[name] = fn; } }, () => ({ db: other }));
  assert.equal((await channels['v2:normPackPreview']({}, { notebookId: nb.id, ...opts, tenant: db.tenant })).code, 'NOT_FOUND');
  assert.equal((await channels['v2:normPackHistory']({}, { notebookId: nb.id, tenant: db.tenant })).code, 'NOT_FOUND');
  assert.equal((await channels['v2:normPackAdoptReviewed']({}, { notebookId: nb.id, ...opts })).code, 'BAD_ARGS');
  // Old public endpoints must not silently bypass reviewed adoption.
  const ownChannels = {};
  require('../src/main/ipc/v2/norm-pack.handlers').register({ handle: (name, fn) => { ownChannels[name] = fn; } }, () => ({ db }));
  const legacy = await db.createNotebook({ name: '旧客户端合成课' });
  const initial = JSON.stringify(await db.getNotebookById(legacy.id));
  assert.equal((await ownChannels['v2:normPackApply']({}, { notebookId: legacy.id, ...opts })).code, 'RULE_REVIEW_REQUIRED');
  assert.equal(JSON.stringify(await db.getNotebookById(legacy.id)), initial, 'legacy apply without review cannot change data');
  assert.equal((await channels['v2:normPackApply']({}, { notebookId: legacy.id, ...opts })).code, 'NOT_FOUND');
  const legacyPreview = await review.preview(db, legacy.id, opts);
  assert.equal((await ownChannels['v2:normPackApply']({}, { notebookId: legacy.id, ...opts, mode: 'upgrade', receipt: legacyPreview.receipt })).success, true, 'legacy channel fixes operation mode');
  const boundLegacy = JSON.stringify(await db.getNotebookById(legacy.id));
  assert.equal((await ownChannels['v2:normPackUpgrade']({}, { notebookId: legacy.id })).code, 'RULE_REVIEW_REQUIRED');
  assert.equal(JSON.stringify(await db.getNotebookById(legacy.id)), boundLegacy, 'legacy upgrade without review cannot follow latest');
  const legacyUpgrade = await review.preview(db, legacy.id, { mode: 'upgrade' });
  const adoptedLegacy = await ownChannels['v2:normPackUpgrade']({}, { notebookId: legacy.id, ...legacyUpgrade.to, receipt: legacyUpgrade.receipt, mode: 'apply' });
  assert.equal(adoptedLegacy.data.to.version, 3);
  assert.equal((await review.history(db, legacy.id)).items.length, 2, 'legacy aliases also write review history');
  const notebookChannels = {};
  require('../src/main/ipc/notebook.handlers').register({ handle: (name, fn) => { notebookChannels[name] = fn; } },
    () => ({ db, ensureNotebookWorkspaceState: async x => x }));
  const saved = await db.getNotebookById(legacy.id);
  for (const data of [{ normPack: null }, { normPackRef: { id: doc.id, version: 1 } },
    { normPack: { ...saved.normPack, extraRules: [] } }]) {
    const result = await notebookChannels['notebook:update']({}, { id: legacy.id, data: { ...data, name: '不应保存' } });
    assert.equal(result.code, 'RULE_REVIEW_REQUIRED');
    assert.deepEqual(await db.getNotebookById(legacy.id), saved, 'generic updates cannot change reviewed rules or partially save');
  }
  const echoed = await notebookChannels['notebook:update']({}, { id: legacy.id,
    data: { name: '正常改名', normPack: saved.normPack, normPackRef: saved.normPackRef } });
  assert.equal(echoed.success, true);
  assert.equal(echoed.data.name, '正常改名');
  assert.deepEqual(echoed.data.normPack, saved.normPack);
  const concurrentChannels = {};
  const guardedDb = Object.create(db);
  guardedDb.updateNotebook = async (id, patch) => {
    assert(!Object.hasOwn(patch, 'normPack') && !Object.hasOwn(patch, 'normPackRef'), 'unchanged rule echoes are excluded from writes');
    return db.updateNotebook(id, patch);
  };
  require('../src/main/ipc/notebook.handlers').register({ handle: (name, fn) => { concurrentChannels[name] = fn; } },
    () => ({ db: guardedDb, ensureNotebookWorkspaceState: async x => x }));
  assert.equal((await concurrentChannels['notebook:update']({}, { id: legacy.id,
    data: { name: '只更新课程名', normPack: saved.normPack, normPackRef: saved.normPackRef } })).success, true);
  const countBefore = (await db.getAllNotebooks()).length;
  assert.equal((await notebookChannels['notebook:create']({}, { name: '伪造规则的新课', normPack: saved.normPack })).code, 'RULE_REVIEW_REQUIRED');
  assert.equal((await db.getAllNotebooks()).length, countBefore, 'rejected creation leaves no course');
  assert.equal((await notebookChannels['notebook:create']({}, { name: '正常新课', normPack: null, normPackRef: null })).success, true);
  assert.equal((await notebookChannels['notebook:update']({}, { id: foreign.id, data: { normPack: saved.normPack } })).code, 'NOT_FOUND');
  await pg.query('DELETE FROM notebooks WHERE tenant=$1 AND id=$2', [db.tenant, nb.id]);
  assert.equal(Number((await pg.query('SELECT count(*) n FROM norm_pack_adoptions WHERE notebook_id=$1', [nb.id])).rows[0].n), 0, 'course deletion also removes its rule receipts');
  assert.equal((await review.history(db, legacy.id)).items.length, 2, 'deletion preserves other course receipts');
  console.log('PASS reviewed rules: tenant isolation, exact-version visibility, read-only comparison, stale-page rejection, pinned apply/upgrade, teacher units, immutable receipts, concurrent upgrade, cascade cleanup.');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => pg.closeAll());
