'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Pg = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const service = require('../src/main/services/material-understanding.service');
const writes = require('../src/main/services/course-material-write.service');

async function main() {
  const db = Pg.fromTenant('understanding-negative');
  const materials = [
    { id: 'source', fileName: '教材.md', text: '第1课专业原理。原文事实应回查。', tags: ['content'], lessonScope: [1] },
    { id: 'image', fileName: '第1节课件.pptx', text: '', tags: [], extractionEvidence: { format: 'pptx', pages: [{ pageNumber: 1, nativeText: '', visuals: [{ textStatus: 'pending-ocr', description: '不能当作已读到的文字' }] }] } }
  ];
  const nb = await db.createNotebook({ name: '合成理解测试', courseMaterials: materials });
  const payload = { materialIds: ['source', 'image'], request: '核对资料', expectedFingerprint: writes.fingerprint(nb.courseMaterials) };
  const context = service.prepare(nb, payload, []);
  const partial = structuredClone(nb);
  partial.courseMaterials[0].extractionEvidence = { format: 'docx', paragraphs: [
    { locator: 'paragraph:1', text: partial.courseMaterials[0].text, origin: 'native' }
  ], coverage: { nativeText: 'partial', totalNativeChars: 1000, extractedNativeChars: 30, omittedNativeChars: 970 } };
  assert.throws(() => service.prepare(partial, { ...payload, expectedFingerprint: writes.fingerprint(partial.courseMaterials) }, []),
    error => error.code === 'MATERIAL_TEXT_INCOMPLETE');
  const edited = service.chunksOf({ id: 'edited', text: '教师已改成新的正文。', extractionEvidence: { format: 'docx', paragraphs: [
    { locator: 'paragraph:1', text: '原件中的旧正文。', origin: 'native' }
  ] } });
  assert.equal(edited.coverage.nativeEvidenceStale, true);
  assert.equal(edited.chunks[0].excerpt, '教师已改成新的正文。', '不能用旧原件覆盖教师的新正文');
  const good = { suggestions: [
    { materialId: 'source', purposes: ['content'], lessonScope: [1], reason: '原文提供原理', evidenceRole: 'primary-source', citations: context.selected[0].chunks.slice(0, 1) },
    { materialId: 'image', purposes: [], lessonScope: [], reason: '图片文字未识别', evidenceRole: 'unresolved', citations: [] }
  ], conflicts: [] };
  const validated = service.validate(good, context);
  const combined = service.finish(context, validated.suggestions, validated.conflicts);
  assert.equal(combined.suggestions[1].evidenceRole, 'unresolved');
  assert.equal(combined.suggestions[1].coverage.unrecognizedImageText, 1);
  assert.deepEqual(combined.suggestions[1].purposes, []);
  assert.equal(combined.pairs.length, 0);
  assert.equal(combined.conflicts[0].kind, 'missing-source');
  const bad = structuredClone(good);
  bad.suggestions[0].citations[0].excerpt = '模型凭空编造的内容';
  assert.throws(() => service.validate(bad, context), { code: 'INVALID_UNDERSTANDING' });
  const wrongId = structuredClone(good);
  wrongId.suggestions[0].materialId = 'foreign';
  assert.throws(() => service.validate(wrongId, context), { code: 'INVALID_UNDERSTANDING' });
  const wrongScope = structuredClone(good);
  wrongScope.suggestions[0].lessonScope = [9];
  assert.throws(() => service.validate(wrongScope, context), { code: 'INVALID_UNDERSTANDING' });
  const fakeRead = structuredClone(good);
  fakeRead.suggestions[1] = { ...fakeRead.suggestions[1], purposes: ['content'], evidenceRole: 'primary-source' };
  assert.throws(() => service.validate(fakeRead, context), { code: 'INVALID_UNDERSTANDING' });
  const complete = await service.draft({ chatJson: async ({ userPrompt }) => { const input = JSON.parse(userPrompt); return { suggestions: good.suggestions.filter(item => input.materials.some(source => source.materialId === item.materialId)), conflicts: [] }; } }, context);
  const stored = await service.saveDraft(db, nb.id, complete);
  const adoption = { draftId: stored.draftId, expectedFingerprint: combined.expectedFingerprint, scheduleFingerprint: combined.scheduleFingerprint, decisions: { 'decision-1': 'defer' } };
  const oldDraft = await db.createArtifact({ notebookId: nb.id, type: 'material_understanding_draft', stage: 'material', content: combined, metadata: { sourceKind: 'material-understanding-sampled-draft' } });
  await assert.rejects(service.adopt(db, nb.id, { ...adoption, draftId: oldDraft.id }), { code: 'UNDERSTANDING_INCOMPLETE' });
  await writes.append(db, nb.id, { id: 'new', fileName: '新素材.md', text: '新原文' });
  await assert.rejects(service.adopt(db, nb.id, adoption), { code: 'MATERIALS_CHANGED' });
  await assert.rejects(service.adopt(Pg.fromTenant('understanding-foreign'), nb.id, adoption), { code: 'NOT_FOUND' });
  const unsupported = { ...adoption, decisions: { 'decision-1': 'invented-option' } };
  await assert.rejects(service.adopt(db, nb.id, unsupported), { code: 'DECISION_REQUIRED' });
  console.log('PASS understanding safety: exact source citations/IDs/scope, unknown images remain unread, missing-source decisions, stale-source CAS, decision allowlist and tenant isolation.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
