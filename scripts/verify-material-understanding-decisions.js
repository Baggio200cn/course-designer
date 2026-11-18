'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Pg = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const service = require('../src/main/services/material-understanding.service');
const writes = require('../src/main/services/course-material-write.service');
const lib = require('../src/main/services/material-library.service');
const retrieval = require('../src/main/services/textbook-retrieval.service');

async function setup(tenant) {
  const db = Pg.fromTenant(tenant);
  const source = [
    { id: 'a', fileName: '教材A.md', text: '相同句。\n第1课时长120分钟。其它知识保留。\n相同句。', tags: ['content'], lessonScope: [1] },
    { id: 'b', fileName: '教材B.md', text: '相同句。\n第1课时长100分钟。其它知识保留。\n相同句。', tags: ['content'], lessonScope: [1] }
  ];
  const nb = await db.createNotebook({ name: '局部冲突合成课程', courseMaterials: source });
  const before = await db.getNotebookById(nb.id);
  const context = service.prepare(before, { materialIds: ['a', 'b'], request: '核对时长冲突', expectedFingerprint: writes.fingerprint(before.courseMaterials) }, []);
  const quotes = context.selected.map(item => {
    const chunk = item.chunks.find(part => part.locator === 'paragraph:2');
    return { ...chunk, excerpt: item.material.id === 'a' ? '第1课时长120分钟。' : '第1课时长100分钟。' };
  });
  const record = await service.draft({ chatJson: async ({ userPrompt }) => {
    const input = JSON.parse(userPrompt);
    return { suggestions: input.materials.map(item => ({ materialId: item.materialId, purposes: ['content'], lessonScope: [1],
      reason: '核对教材时长', evidenceRole: 'primary-source', citations: [quotes.find(quote => quote.materialId === item.materialId)] })),
      conflicts: [{ materialIds: ['a', 'b'], question: '本节按哪份教材的时长？', citations: quotes }] };
  } }, context);
  const stored = await service.saveDraft(db, nb.id, record);
  return { db, nb, before, record, stored };
}
async function main() {
  const { db, nb, before, record, stored } = await setup('fragment-selected');
  assert.equal(record.conflicts.length, 1);
  const conflict = record.conflicts[0];
  assert(conflict.options.some(option => option.id === 'use_material:a'));
  await service.adopt(db, nb.id, { draftId: stored.draftId, expectedFingerprint: record.expectedFingerprint,
    scheduleFingerprint: record.scheduleFingerprint, decisions: { [conflict.id]: 'use_material:a' } });
  const after = await db.getNotebookById(nb.id);
  assert.deepEqual(after.courseMaterials.map(item => item.text), before.courseMaterials.map(item => item.text));
  const selected = lib.selectForPurpose(after.courseMaterials, 'content', { strict: true, lessonNumber: 1 });
  assert(selected.find(item => item.id === 'a').text.includes('120分钟'));
  const masked = selected.find(item => item.id === 'b').text;
  assert(!masked.includes('100分钟'));
  assert(masked.includes('其它知识保留。'));
  assert.equal(masked.length, before.courseMaterials[1].text.length);
  assert.equal(retrieval.splitPassages(masked).length, retrieval.splitPassages(before.courseMaterials[1].text).length);
  assert.equal(masked.split('\n')[2], '相同句。', '重复句不能误删');
  assert.equal(lib.selectForPurpose(selected, 'content', { strict: true, lessonNumber: 1 }).find(item => item.id === 'b').text, masked, '投影重复应用幂等');

  const deferred = await setup('fragment-deferred');
  const decision = deferred.record.conflicts[0];
  await service.adopt(deferred.db, deferred.nb.id, { draftId: deferred.stored.draftId,
    expectedFingerprint: deferred.record.expectedFingerprint, scheduleFingerprint: deferred.record.scheduleFingerprint,
    decisions: { [decision.id]: 'defer' } });
  const pending = lib.selectForPurpose((await deferred.db.getNotebookById(deferred.nb.id)).courseMaterials, 'content', { strict: true, lessonNumber: 1 });
  assert(pending.every(item => !/1[02]0分钟/.test(item.text) && item.text.includes('其它知识保留')));
  assert(pending.every(item => item.materialUnderstanding.exclusions[0].state === 'pending-review'));
  const changed = structuredClone(after.courseMaterials);
  changed[1].text += '新版本。';
  assert.throws(() => lib.selectForPurpose(changed, 'content', { strict: true, lessonNumber: 1 }), { code: 'MATERIAL_DECISION_SOURCE_CHANGED' });
  console.log('PASS executable conflict decisions: selected source retained, opposing excerpt masked in real purpose selection, deferred fragments remain unresolved, same-paragraph remainder/line/length/locators preserved, repeat-safe, source-change review required.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
