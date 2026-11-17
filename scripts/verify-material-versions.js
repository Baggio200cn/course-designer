'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Pg = require('../src/main/database/db-pg');
const client = require('../src/main/database/pg/client');
const writes = require('../src/main/services/course-material-write.service');
const { slimNotebook } = require('../src/main/services/notebook-slim.service');

async function main() {
  const db = Pg.fromTenant('material-versions');
  const original = { id: 'm1', fileName: '教材.md', text: '原文一', tags: ['content'] };
  const nb = await db.createNotebook({ name: '合成课程', courseMaterials: [original] });
  const read = () => db.getNotebookById(nb.id);
  const replace = async items => writes.replace(db, nb.id, items, writes.fingerprint((await read()).courseMaterials));
  const changed = { ...original, text: '原文二' };
  await replace([changed]);
  let saved = await read();
  assert.deepEqual(saved.courseMaterialVersions.map(item => item.material.text), ['原文一', '原文二']);
  const history = structuredClone(saved.courseMaterialVersions);
  await replace([changed]);
  assert.deepEqual((await read()).courseMaterialVersions, history);
  await replace(slimNotebook(await read()).courseMaterials);
  assert.equal((await read()).courseMaterials[0].text, '原文二', 'slim echo must retain server text');
  assert.deepEqual((await read()).courseMaterialVersions, history, 'slim echo must not create a blank revision');
  await assert.rejects(replace([{ id: 'unknown', fileName: 'missing.md', textOmitted: true }]), { code: 'MATERIAL_TEXT_MISSING' });
  const stale = writes.fingerprint((await read()).courseMaterials);
  await writes.append(db, nb.id, { id: 'm2', fileName: '案例.md', text: '案例原件' });
  await assert.rejects(writes.replace(db, nb.id, [original], stale), { code: 'MATERIALS_CHANGED' });
  assert.equal((await read()).courseMaterialVersions.length, 3);
  await replace([]);
  saved = await read();
  assert.equal(saved.courseMaterials.length, 0);
  assert.equal(saved.courseMaterialVersions.length, 3);
  await replace([saved.courseMaterialVersions[0].material]);
  saved = await read();
  assert.equal(saved.courseMaterials[0].text, '原文一');
  assert.equal(saved.courseMaterialVersions.length, 3);
  assert(!Object.hasOwn(slimNotebook(saved), 'courseMaterialVersions'));

  const handlers = {};
  require('../src/main/ipc/v2/material.handlers').register(
    { handle: (name, action) => { handlers[name] = action; } }, () => ({ db })
  );
  const summary = await handlers['v2:getCourseContext']({}, { notebookId: nb.id });
  assert(summary.success);
  assert.equal(summary.data.materialVersions.length, 3);
  assert(summary.data.materialVersions.every(item => !Object.hasOwn(item, 'material')));
  const full = await handlers['v2:getCourseContext']({}, { notebookId: nb.id, includeMaterialVersions: true });
  assert.equal(full.data.materialVersions[0].material.text, '原文一');
  const foreignDb = Pg.fromTenant('material-versions-foreign');
  const foreign = await foreignDb.createNotebook({ name: '其他租户', courseMaterials: [original] });
  assert.equal((await handlers['v2:getCourseContext']({}, { notebookId: foreign.id, includeMaterialVersions: true })).success, false);

  const notebookHandlers = {};
  require('../src/main/ipc/notebook.handlers').register(
    { handle: (name, action) => { notebookHandlers[name] = action; } },
    () => ({ db, ensureNotebookWorkspaceState: async value => value })
  );
  const update = await notebookHandlers['notebook:update']({}, { id: nb.id, data: { teacher: '合成老师', courseMaterialVersions: [] } });
  assert(update.success);
  assert.equal((await read()).courseMaterialVersions.length, 3, '课程表单不能擦除历史');
  console.log('PASS material versions: immutable edit/delete/restore, no-op dedup, atomic CAS conflict, slim summaries, history read, tenant isolation, form protection.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => client.closeAll());
