'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');
const fs = require('node:fs');
const crypto = require('node:crypto');
const Pg = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const service = require('../src/main/services/material-understanding.service');
const writes = require('../src/main/services/course-material-write.service');
const library = require('../src/main/services/material-library.service');

async function main() {
  const { values } = parseArgs({ options: { manifest: { type: 'string' }, output: { type: 'string' } } });
  const manifest = JSON.parse(fs.readFileSync(values.manifest, 'utf8').replace(/^\uFEFF/, ''));
  assert.equal(manifest.files.length, 18);
  const handlers = {};
  require('../src/main/ipc/system.handlers').register({ handle: (name, action) => { handlers[name] = action; } }, () => ({}));
  const materials = [];
  for (const [index, item] of manifest.files.entries()) {
    const bytes = fs.readFileSync(item.source);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), item.sha256);
    const channel = item.format === 'pptx' ? 'system:readPptxContent' : 'system:readDocxContent';
    const parsed = await handlers[channel]({}, { base64: bytes.toString('base64'), filename: item.filename, contentMode: 'full', includeVisualPages: true, maxChars: 200000 });
    assert(parsed.success, parsed.error);
    assert(parsed.data.extractionEvidence);
    materials.push({ id: 'actual-delivery-' + index, fileName: item.filename, text: parsed.data.text,
      extractionEvidence: parsed.data.extractionEvidence, tags: [], lessonScope: [] });
  }
  const db = Pg.fromTenant('actual18-understanding');
  const nb = await db.createNotebook({ name: '真实18份资料理解隔离课程', courseMaterials: materials });
  const before = await db.getNotebookById(nb.id);
  const payload = { materialIds: materials.map(material => material.id), request: '整理九节课件和配套讲稿，说明缺少原教材的边界', expectedFingerprint: writes.fingerprint(before.courseMaterials) };
  const context = service.prepare(before, payload, []);
  let calls = 0;
  const indexSeen = new Set();
  const sourceChunks = new Map(context.selected.flatMap(source => source.chunks.map(chunk => [JSON.stringify([source.material.id, chunk.locator, chunk.chunkHash]), chunk.excerpt])));
  const synthesisGroups = [];
  const mock = { chatJson: async ({ userPrompt }) => {
    calls++;
    const input = JSON.parse(userPrompt);
    assert(input.materials.every(item => item.chunks.every(chunk => chunk.excerpt.length <= 800)));
    if (input.phase === 'index') {
      assert(input.materials.length <= 10);
      assert(input.materials.reduce((sum, item) => sum + item.chunks.reduce((n, chunk) => n + chunk.excerpt.length, 0), 0) <= 12000);
      for (const item of input.materials) for (const chunk of item.chunks) {
        const key = JSON.stringify([item.materialId, chunk.locator, chunk.chunkHash]);
        assert.equal(sourceChunks.get(key), chunk.excerpt, '索引必须逐字读取实际原生文字块');
        assert(!indexSeen.has(key), '原生文字块不能重复冒充覆盖'); indexSeen.add(key);
      }
    } else {
      assert.equal(input.phase, 'synthesis');
      assert(userPrompt.length <= 24000, '综合比较需遵守实际请求字符预算');
      assert(input.materials.length <= 18);
      const seen = new Set();
      for (const item of input.materials) for (const chunk of item.chunks) {
        const key = JSON.stringify([item.materialId, chunk.locator, chunk.chunkHash]);
        assert(indexSeen.has(key), '综合引用必须已经进入完整索引');
        assert(sourceChunks.get(key).includes(chunk.excerpt), '综合摘录必须仍是同一来源原句');
        assert(!seen.has(key), '同一综合请求不能重复充填同一依据'); seen.add(key);
      }
      synthesisGroups.push(input.materials.map(item => item.materialId));
      if (input.materials.length !== 18) {
        assert.equal(input.materials.length, 2, '真实18文件每节应对照课件与独立讲稿');
        assert.equal(new Set(input.materials.map(item => item.allowedLessons[0])).size, 1, '逐节综合不得混入其他课次');
      }
    }
    return { suggestions: input.materials.map(item => ({
      materialId: item.materialId, purposes: ['content', 'boundary'], // Deliberately overclaims authority.
      lessonScope: item.allowedLessons.slice(0, 1), evidenceRole: 'primary-source',
      reason: '按实际提取的课次和内容给出待核对建议。',
      citations: item.chunks.slice(0, 1)
    })), conflicts: [] };
  } };
  const result = await service.draft(mock, context);
  const expectedChunks = context.selected.reduce((sum, source) => sum + source.chunks.length, 0);
  assert.equal(indexSeen.size, expectedChunks, '每一原生文字块必须真实送入模型索引');
  assert.equal(synthesisGroups.length, 10, '九节各自比较后，再对照一次全池规则');
  assert.equal(synthesisGroups.filter(group => group.length === 18).length, 1);
  assert.deepEqual(new Set(synthesisGroups.filter(group => group.length === 2).flat()), new Set(materials.map(item => item.id)), '每份资料均参与所属课次比较');
  assert.equal(result.coverage.coveredChunks, expectedChunks);
  assert.equal(result.coverage.coveredCharacters, result.coverage.totalCharacters);
  assert.equal(result.suggestions.length, 18);
  assert.equal(result.pairs.length, 9, JSON.stringify(result.conflicts));
  assert.equal(result.conflicts.length, 1, '成品用途应为组级一项判断');
  assert.equal(result.conflicts[0].id, 'teaching-output-use');
  assert(result.suggestions.every(item => item.evidenceRole === 'teaching-output' && item.purposes.every(tag => ['example', 'style'].includes(tag))));
  for (const pair of result.pairs) for (const reference of pair.citations) {
    assert([...reference.excerpt.matchAll(/第\s*0*(\d+)\s*[节课讲]/g)].some(match => Number(match[1]) === pair.lessonNumber), '配对必须引用正文课次');
  }
  assert.deepEqual((await db.getNotebookById(nb.id)).courseMaterials, before.courseMaterials, '理解草稿不能修改资料');
  const stored = await service.saveDraft(db, nb.id, result);
  const api = {};
  require('../src/main/ipc/v2/material.handlers').register({ handle: (name, action) => { api[name] = action; } }, () => ({ db }));
  const reloaded = await api['v2:getCourseContext']({}, { notebookId: nb.id });
  assert.equal(reloaded.data.materialUnderstanding.latestDraft.draftId, stored.draftId);
  const adopt = { notebookId: nb.id, draftId: stored.draftId, expectedFingerprint: result.expectedFingerprint, scheduleFingerprint: result.scheduleFingerprint };
  await assert.rejects(service.adopt(db, nb.id, adopt), { code: 'DECISION_REQUIRED' });
  const accepted = await service.adopt(db, nb.id, { ...adopt, decisions: { 'teaching-output-use': 'use_suggestion' } });
  assert.equal(accepted.adoptedCount, 18);
  const after = await db.getNotebookById(nb.id);
  assert.deepEqual(after.courseMaterials.map(item => item.text), before.courseMaterials.map(item => item.text));
  assert(after.courseMaterials.every(item => !library.deriveTags(item).some(tag => ['content', 'boundary'].includes(tag))));
  assert.equal(after.courseMaterialVersions.length, 36, '用途版本与原版同时保留');
  const reviewed = await api['v2:getCourseContext']({}, { notebookId: nb.id });
  assert.equal(reviewed.data.materialUnderstanding.latestDraft, null);
  assert.equal(reviewed.data.materialUnderstanding.lastReview.arrangement.pairs.length, 9);
  assert.equal(reviewed.data.materialUnderstanding.lastReview.decisions['teaching-output-use'], 'use_suggestion');
  assert((await service.adopt(db, nb.id, { ...adopt, decisions: { 'teaching-output-use': 'use_suggestion' } })).reused);
  const receipt = { state: 'passed-actual18-local-only', files: 18, pairedLessons: 9, modelBatches: calls, synthesisCalls: synthesisGroups.length, fullNativeChunks: indexSeen.size, totalNativeChunks: result.coverage.totalChunks, fullNativeCharacters: result.coverage.coveredCharacters,
    humanDecisionItems: 1, adoptedCount: 18, originalTextsUnchanged: true, persistedDraftReload: true,
    persistedReviewReload: true, selfCitationBlocked: true, modelProvider: 'local-mock', productionWrites: 0 };
  if (values.output) fs.writeFileSync(values.output, JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify(receipt, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
