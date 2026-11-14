'use strict';
// Real isolated database: generic course forms cannot erase source text or
// overwrite an asynchronous material-pool save. No model or production calls.
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Pg = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const { slimNotebook } = require('../src/main/services/notebook-slim.service');
const writes = require('../src/main/services/course-material-write.service');
async function main() {
  const db = Pg.fromTenant('material-form-guard');
  const channels = {};
  const proxy = Object.create(db);
  let beforeWrite;
  proxy.updateNotebook = async (id, patch) => {
    assert(!Object.hasOwn(patch, 'courseMaterials'), 'generic update never writes material echoes');
    if (beforeWrite) { const action = beforeWrite; beforeWrite = null; await action(); }
    return db.updateNotebook(id, patch);
  };
  require('../src/main/ipc/notebook.handlers').register({ handle: (k, fn) => { channels[k] = fn; } },
    () => ({ db: proxy, ensureNotebookWorkspaceState: async x => x }));
  const materials = [{ id: 'source-1', name: '素材', text: '需要完整保留的原始教学事实', purpose: 'content', segments: ['检索片段'] }];
  const created = await channels['notebook:create']({}, { name: '合成课程', courseMaterials: materials });
  assert(created.success);
  const id = created.data.id;
  const initial = (await db.getNotebookById(id)).courseMaterials;
  assert.ok(Number.isFinite(Date.parse(initial[0].firstStoredAt)));
  const update = data => channels['notebook:update']({}, { id, data });
  for (const echo of [initial, slimNotebook(created.data).courseMaterials]) {
    const result = await update({ name: '修改课程名', courseMaterials: echo });
    assert(result.success);
    assert.deepEqual((await db.getNotebookById(id)).courseMaterials, initial);
  }
  for (const invalid of [[], null, [{ ...materials[0], text: '未经过素材版本检查的改写' }]]) {
    const before = await db.getNotebookById(id);
    assert.equal((await update({ name: '不能部分保存', courseMaterials: invalid })).code, 'MATERIALS_REVIEW_REQUIRED');
    assert.deepEqual(await db.getNotebookById(id), before);
  }
  const added = { id: 'source-2', name: '并发新增', text: '从链接提取的新增来源' };
  beforeWrite = () => writes.append(db, id, added);
  assert((await update({ name: '正常改名并保留并发新增', courseMaterials: slimNotebook(created.data).courseMaterials })).success);
  const saved = (await db.getNotebookById(id)).courseMaterials;
  const firstStoredAt = saved[1].firstStoredAt;
  assert.ok(Number.isFinite(Date.parse(firstStoredAt)));
  assert.deepEqual(saved, [...initial, { ...added, firstStoredAt }]);
  const edited = await writes.replace(db, id, [materials[0], { ...added, name: '改名', firstStoredAt: '2000-01-01T00:00:00Z' }], writes.fingerprint(saved));
  assert.equal(edited.materials[1].firstStoredAt, firstStoredAt);
  assert.equal(edited.materials[0].firstStoredAt, initial[0].firstStoredAt);

  assert.equal((await update({ courseMaterials: materials })).code, 'MATERIALS_REVIEW_REQUIRED', 'stale whole form cannot erase new source');
  assert((await update({ teacher: '合成老师' })).success, 'field-only forms remain usable');
  const other = Pg.fromTenant('material-form-foreign');
  const foreign = await other.createNotebook({ name: '其他账号' });
  assert.equal((await channels['notebook:update']({}, { id: foreign.id, data: { courseMaterials: [] } })).code, 'NOT_FOUND');
  console.log('PASS course material form guard: full/slim echoes, source text retention, rejected changes atomic, concurrent append retained, create compatibility, tenant isolation.');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => pg.closeAll());
