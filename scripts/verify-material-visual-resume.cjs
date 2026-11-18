'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const JSZip = require('jszip');
const service = require('../src/main/services/material-understanding.service');
const writes = require('../src/main/services/course-material-write.service');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
async function main() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'visual-resume-'));
  try {
    const zip = new JSZip(); const visuals = [];
    for (let i = 0; i < 8; i++) {
      const bytes = await sharp({ create: { width: 16 + i, height: 16, channels: 3, background: '#185555' } }).png().toBuffer();
      const part = 'ppt/media/image' + i + '.png'; zip.file(part, bytes);
      visuals.push({ locator: 'slide:1/image:' + (i + 1), sha256: hash(bytes), part, mime: 'image/png', origin: 'embedded-image', textStatus: 'pending-ocr' });
    }
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const original = path.join(folder, 'test.pptx'); await fs.writeFile(original, buffer);
    const material = { id: 'm', fileName: '第1节课件.pptx', text: '第1节 原生标题。', tags: [], lessonScope: [1], originalFilePath: original, originalFileSha256: hash(buffer),
      extractionEvidence: { format: 'pptx', sourceSha256: hash(buffer), pages: [{ locator: 'slide:1', nativeText: '第1节 原生标题。', paragraphs: [{ locator: 'slide:1/paragraph:1', origin: 'native', text: '第1节 原生标题。' }], visuals }] } };
    const notebook = { id: 1, courseMaterials: [material] };
    const payload = { materialIds: ['m'], request: '读取原文，不猜未识图', expectedFingerprint: writes.fingerprint([material]) };
    let calls = 0;
    const vision = { chatVision: async () => { calls++; return '合成识图文字，待核对。'; } };
    const text = { chatJson: async ({ userPrompt }) => ({ suggestions: JSON.parse(userPrompt).materials.map(item => ({ materialId: item.materialId,
      purposes: ['style'], lessonScope: [1], evidenceRole: 'teaching-output', reason: '合成待审', citations: item.chunks.slice(0, 1), signals: [] })), conflicts: [] }) };
    const first = service.prepare(notebook, payload, []); await service.augmentVisual(first, vision);
    assert.equal(calls, 6); const record = await service.draft(text, first);
    assert.equal(record.coverage.unrecognizedImageText, 2); assert.equal(record.visualEvidence.length, 6);
    assert(record.visualEvidence.every(item => item.sourceSha256 === hash(buffer) && !item.reviewed));
    const artifact = { id: 9, type: 'material_understanding_draft', content: record, metadata: {}, status: 'draft' };
    const resumed = service.prepare(notebook, { ...payload, continueVisualDraftId: 9 }, [artifact]);
    await service.augmentVisual(resumed, vision);
    assert.equal(calls, 8, '续读只发剩余两张，不重发原六张');
    const complete = await service.draft(text, resumed);
    assert.equal(complete.coverage.visionModelCalls, 2); assert.equal(complete.coverage.unrecognizedImageText, 0);
    assert.equal(complete.visualEvidence.length, 8); assert.equal(complete.coverage.ocrChunks, 8);
    assert.equal(material.text, '第1节 原生标题。');
    const corrupt = structuredClone(artifact); corrupt.content.visualEvidence[0].excerpt += 'tampered';
    assert.throws(() => service.prepare(notebook, { ...payload, continueVisualDraftId: 9 }, [corrupt]), { code: 'MATERIAL_VISUAL_CACHE_STALE' });
    const adopted = { ...artifact, metadata: { adoption: {} } };
    assert.throws(() => service.prepare(notebook, { ...payload, continueVisualDraftId: 9 }, [adopted]), { code: 'MATERIAL_VISUAL_CACHE_STALE' });
    console.log('PASS visual continuation: six first calls, two remaining calls, no repeated image charge, source/hash bound draft cache, tamper/adopted cache rejected, original untouched. Mock vision/text only.');
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
