'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const JSZip = require('jszip');
const sharp = require('sharp');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fail = code => { throw Object.assign(new Error('无法读取这处已保存原图，请重新核对资料版本或权限。'), { code }); };

async function read(db, payload = {}) {
  const allowed = ['notebookId', 'materialId', 'locator', 'expectedSourceSha256', 'expectedImageSha256'];
  if (Object.keys(payload).some(key => !allowed.includes(key)) || !Number.isSafeInteger(Number(payload.notebookId)) || Number(payload.notebookId) <= 0
    || !['string', 'number'].includes(typeof payload.materialId) || typeof payload.locator !== 'string' || payload.locator.length > 180
    || !/^[a-f0-9]{64}$/.test(payload.expectedSourceSha256 || '') || !/^[a-f0-9]{64}$/.test(payload.expectedImageSha256 || '')) fail('BAD_ARGS');
  const notebook = await db.getNotebookById(Number(payload.notebookId));
  if (!notebook) fail('NOT_FOUND');
  const material = (notebook.courseMaterials || []).find(item => String(item.id) === String(payload.materialId));
  if (!material) fail('NOT_FOUND');
  const evidence = material.extractionEvidence;
  if (!['pptx', 'docx'].includes(evidence?.format) || material.originalFileSha256 !== payload.expectedSourceSha256
    || evidence.sourceSha256 !== payload.expectedSourceSha256) fail('MATERIAL_VISUAL_SOURCE_CHANGED');
  const locator = payload.locator.replace(/\/ocr(?:\/part:\d+)?$/, '');
  const image = [...(evidence.pages || []).flatMap(page => page.visuals || []), ...(evidence.visuals || [])]
    .find(item => item.locator === locator && item.sha256 === payload.expectedImageSha256);
  if (!image) fail('MATERIAL_VISUAL_NOT_FOUND');
  if (image.origin !== 'embedded-image' || !/^image\/(png|jpeg|webp)$/.test(image.mime || '')
    || typeof image.part !== 'string' || !/^(ppt|word)\/media\/[^/\\]+$/.test(image.part)) fail('MATERIAL_VISUAL_FORMAT');
  if (image.bytes > 4 * 1024 * 1024) fail('MATERIAL_VISUAL_LIMIT');
  const original = material.originalFilePath;
  if (typeof original !== 'string' || !path.isAbsolute(original)) fail('MATERIAL_VISUAL_UNAVAILABLE');
  if (global.__yukeFileReadGuard) global.__yukeFileReadGuard(original);
  const resolved = await fs.realpath(original);
  if (global.__yukeFileReadGuard) global.__yukeFileReadGuard(resolved);
  const stat = await fs.stat(resolved);
  if (!stat.isFile() || stat.size > 40 * 1024 * 1024) fail('MATERIAL_VISUAL_LIMIT');
  const buffer = await fs.readFile(resolved);
  if (hash(buffer) !== payload.expectedSourceSha256) fail('MATERIAL_VISUAL_SOURCE_CHANGED');
  const zip = await JSZip.loadAsync(buffer);
  const part = zip.file(image.part);
  if (!part) fail('MATERIAL_VISUAL_NOT_FOUND');
  if (part._data?.uncompressedSize > 4 * 1024 * 1024) fail('MATERIAL_VISUAL_LIMIT');
  const bytes = await part.async('nodebuffer');
  if (bytes.length > 4 * 1024 * 1024) fail('MATERIAL_VISUAL_LIMIT');
  if (hash(bytes) !== payload.expectedImageSha256) fail('MATERIAL_VISUAL_SOURCE_CHANGED');
  let metadata;
  try { metadata = await sharp(bytes, { limitInputPixels: 25000000 }).metadata(); } catch (_) { fail('MATERIAL_VISUAL_UNREADABLE'); }
  const expected = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' }[image.mime];
  if (metadata.format !== expected || !metadata.width || !metadata.height || metadata.width * metadata.height > 25000000) fail('MATERIAL_VISUAL_FORMAT');
  return { materialId: material.id, locator: image.locator, sourceSha256: payload.expectedSourceSha256, imageSha256: image.sha256,
    mime: image.mime, width: metadata.width, height: metadata.height, dataUrl: `data:${image.mime};base64,${bytes.toString('base64')}` };
}
module.exports = { read };
