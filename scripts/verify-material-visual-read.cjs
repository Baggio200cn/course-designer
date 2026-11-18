'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const JSZip = require('jszip');
const sharp = require('sharp');
const service = require('../src/main/services/material-visual-read.service');
const sha = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
async function main() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'material-visual-read-'));
  const file = path.join(directory, 'synthetic.pptx');
  const image = await sharp({ create: { width: 24, height: 16, channels: 3, background: '#185555' } }).png().toBuffer();
  const zip = new JSZip(); zip.file('ppt/media/image1.png', image);
  const bytes = await zip.generateAsync({ type: 'nodebuffer' }); await fs.writeFile(file, bytes);
  const material = { id: 'm1', originalFilePath: file, originalFileSha256: sha(bytes), extractionEvidence: {
    format: 'pptx', sourceSha256: sha(bytes), pages: [{ visuals: [{ locator: 'slide:1/image:1', part: 'ppt/media/image1.png',
      origin: 'embedded-image', mime: 'image/png', bytes: image.length, sha256: sha(image) }] }] } };
  const db = { getNotebookById: async id => id === 5 ? { id, courseMaterials: [material] } : null };
  const payload = { notebookId: 5, materialId: 'm1', locator: 'slide:1/image:1/ocr/part:1', expectedSourceSha256: sha(bytes), expectedImageSha256: sha(image) };
  const previousGuard = global.__yukeFileReadGuard;
  const realDirectory = await fs.realpath(directory);
  const guarded = [];
  global.__yukeFileReadGuard = value => { guarded.push(value); if (![directory, realDirectory].includes(path.dirname(value))) throw Object.assign(new Error('denied'), { code: 'FORBIDDEN' }); };
  try {
    const result = await service.read(db, payload);
    assert.equal(result.dataUrl, 'data:image/png;base64,' + image.toString('base64'));
    assert.equal(result.width, 24); assert.equal(guarded.length, 2);
    await assert.rejects(service.read(db, { ...payload, notebookId: 99 }), { code: 'NOT_FOUND' });
    await assert.rejects(service.read(db, { ...payload, materialId: 'foreign' }), { code: 'NOT_FOUND' });
    await assert.rejects(service.read(db, { ...payload, filePath: file }), { code: 'BAD_ARGS' });
    await assert.rejects(service.read(db, { ...payload, expectedSourceSha256: '0'.repeat(64) }), { code: 'MATERIAL_VISUAL_SOURCE_CHANGED' });
    await assert.rejects(service.read(db, { ...payload, expectedImageSha256: '0'.repeat(64) }), { code: 'MATERIAL_VISUAL_NOT_FOUND' });
    const visual = material.extractionEvidence.pages[0].visuals[0];
    visual.bytes = 4194305;
    await assert.rejects(service.read(db, payload), { code: 'MATERIAL_VISUAL_LIMIT' }); visual.bytes = image.length;
    visual.mime = 'image/svg+xml';
    await assert.rejects(service.read(db, payload), { code: 'MATERIAL_VISUAL_FORMAT' }); visual.mime = 'image/png';
    visual.part = '../../secret';
    await assert.rejects(service.read(db, payload), { code: 'MATERIAL_VISUAL_FORMAT' }); visual.part = 'ppt/media/image1.png';
    material.originalFilePath = path.join(os.tmpdir(), 'foreign.pptx');
    await assert.rejects(service.read(db, payload), { code: 'FORBIDDEN' }); material.originalFilePath = file;
    await fs.writeFile(file, Buffer.from('changed'));
    await assert.rejects(service.read(db, payload), { code: 'MATERIAL_VISUAL_SOURCE_CHANGED' });
    console.log('PASS original visual: exact archive/image SHA, own notebook/material, stored path guard twice, no arbitrary path, format/decompression-byte caps, source changes rejected.');
  } finally { global.__yukeFileReadGuard = previousGuard; await fs.rm(directory, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
