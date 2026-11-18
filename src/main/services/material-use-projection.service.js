'use strict';
const crypto = require('node:crypto');
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
function decisionVersion(material) {
  const exclusions = material?.materialUnderstanding?.exclusions || [];
  if (!exclusions.length) return null;
  const stable = exclusions.map(item => ({ locator: item.locator, chunkHash: item.chunkHash, excerpt: item.excerpt,
    origin: item.origin || 'native', sourceTextSha256: item.sourceTextSha256,
    lessonScope: [...(item.lessonScope || [])].map(Number).sort((a, b) => a - b), state: item.state || 'excluded' }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return hash(JSON.stringify(stable));
}
function isDecisionError(error) {
  return ['MATERIAL_DECISION_SOURCE_CHANGED', 'MATERIAL_DECISION_CITATION_UNAVAILABLE'].includes(error?.code);
}

function paragraphSpans(material, text) {
  const evidence = material.extractionEvidence;
  let paragraphs = evidence?.format === 'pptx' ? (evidence.pages || []).flatMap(page => page.paragraphs || [])
    : evidence?.format === 'docx' ? evidence.paragraphs || [] : [];
  paragraphs = paragraphs.filter(item => item.origin === 'native' && String(item.text || '').trim());
  if (!paragraphs.length) paragraphs = require('./textbook-retrieval.service').splitPassages(text).map((value, index) => ({ locator: 'paragraph:' + (index + 1), text: value }));
  const spans = new Map();
  let cursor = 0;
  for (const paragraph of paragraphs) {
    const index = text.indexOf(paragraph.text, cursor);
    if (index < 0) continue;
    spans.set(paragraph.locator, { start: index, text: paragraph.text });
    cursor = index + paragraph.text.length;
  }
  return spans;
}

function effectiveMaterialText(material, { lessonNumber } = {}) {
  const text = String(material.text || '');
  const all = material.materialUnderstanding?.exclusions || [];
  const exclusions = all.filter(item => !lessonNumber || !item.lessonScope?.length || item.lessonScope.includes(Number(lessonNumber)));
  if (!exclusions.length) return text;
  const currentHash = hash(text);
  if (material.materialUnderstanding?.projection?.effectiveTextSha256 === currentHash) return text;
  const spans = paragraphSpans(material, text);
  let projected = text;
  for (const exclusion of exclusions) {
    if (exclusion.sourceTextSha256 !== currentHash) fail('MATERIAL_DECISION_SOURCE_CHANGED', '资料更新后，先前的冲突取舍需要重新核对。');
    const match = String(exclusion.locator || '').match(/^(.*?)(?:\/part:(\d+))?$/);
    const paragraph = spans.get(match[1]);
    if (!paragraph || exclusion.origin === 'ocr-model') fail('MATERIAL_DECISION_CITATION_UNAVAILABLE', '无法在当前原生正文定位冲突片段，请先核对原文。');
    const offset = match[2] ? (Number(match[2]) - 1) * 800 : 0;
    const chunk = paragraph.text.slice(offset, offset + 800);
    const quoteOffset = chunk.indexOf(exclusion.excerpt);
    if (hash(chunk) !== exclusion.chunkHash || quoteOffset < 0) fail('MATERIAL_DECISION_CITATION_UNAVAILABLE', '冲突依据的位置或版本已变化，请重新核对。');
    const start = paragraph.start + offset + quoteOffset;
    // Preserve every line, character position, and sentence separator. Retrieval paragraph
    // numbering remains stable, while unrelated sentences in the same paragraph survive.
    const mask = exclusion.excerpt.replace(/[^\s。！？；]/g, '□');
    projected = projected.slice(0, start) + mask + projected.slice(start + exclusion.excerpt.length);
  }
  return projected;
}

function projectMaterialForUse(material, options) {
  if (!material?.materialUnderstanding?.exclusions?.length) return material;
  return { ...material, text: effectiveMaterialText(material, options), sourceTextSha256: hash(String(material.text || '')) };
}

module.exports = { effectiveMaterialText, projectMaterialForUse, decisionVersion, isDecisionError };
