'use strict';
// Extraction is evidence, not image understanding. Alt text is never labelled OCR.
const crypto = require('crypto');
const path = require('path').posix;
const JSZip = require('jszip');
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const MAX_EVIDENCE_CHARS = 200000;
const MAX_PREVIEW_BYTES = 1500000;
function decodeXml(value) {
  return String(value || '').replace(/&#x([0-9a-f]+);|&#(\d+);/gi, (all, hex, dec) => {
    const code = parseInt(hex || dec, hex ? 16 : 10);
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  }).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
function attributes(tag) {
  return Object.fromEntries([...String(tag).matchAll(/([\w:]+)\s*=\s*["']([^"']*)["']/g)].map(m => [m[1], decodeXml(m[2])]));
}
function relationships(xml, base) {
  const result = new Map();
  for (const m of String(xml || '').matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const a = attributes(m[0]);
    if (!a.Id || !a.Target || a.TargetMode === 'External') continue;
    const target = path.normalize(a.Target.startsWith('/') ? a.Target.slice(1) : path.join(base, a.Target));
    if (target.startsWith('../') || target.startsWith('/')) continue;
    result.set(a.Id, target);
  }
  return result;
}
function paragraphs(xml, prefix, namespace = 'a') {
  const re = new RegExp(`<${namespace}:p(?:\\s[^>]*)?>[\\s\\S]*?<\\/${namespace}:p>`, 'g');
  return [...String(xml).matchAll(re)].map((m, i) => {
    const runs = new RegExp(`<${namespace}:t(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${namespace}:t>|<${namespace}:(br|tab)\\b[^>]*\\/?>`, 'g');
    const text = [...m[0].matchAll(runs)].map(r => r[2] ? (r[2] === 'br' ? '\n' : '\t') : decodeXml(r[1])).join('');
    return { locator: `${prefix}paragraph:${i + 1}`, text, origin: 'native', textSha256: sha256(text) };
  }).filter(p => p.text.trim());
}
function boundParagraphs(input, budget) {
  const out = [];
  for (const p of input) {
    const remain = Math.max(0, budget.remaining);
    if (!remain) break;
    const text = p.text.slice(0, remain);
    budget.remaining -= text.length;
    out.push({ ...p, text, textSha256: sha256(text), ...(text.length < p.text.length ? { truncated: true, originalChars: p.text.length } : {}) });
  }
  return out;
}
async function embeddedVisuals(zip, xml, rels, prefix, previewBudget) {
  const images = [];
  const pictures = [...String(xml).matchAll(/<(?:p:pic|w:drawing)\b[\s\S]*?<\/(?:p:pic|w:drawing)>/g)];
  for (const [i, picture] of pictures.entries()) {
    const embedded = picture[0].match(/<a:blip\b[^>]*r:embed=["']([^"']+)/)?.[1];
    const part = rels.get(embedded), file = part && zip.file(part);
    const locator = `${prefix}image:${i + 1}`;
    const attrs = attributes(picture[0].match(/<(?:p:cNvPr|wp:docPr)\b[^>]*>/)?.[0] || '');
    if (!file) { images.push({ locator, origin: 'embedded-image', textStatus: 'unavailable', reason: 'embedded-image-part-missing' }); continue; }
    const bytes = await file.async('nodebuffer');
    const ext = path.extname(part).slice(1).toLowerCase();
    const mime = ({ png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml' })[ext] || 'application/octet-stream';
    const image = { locator, part, sha256:sha256(bytes),bytes:bytes.length,mime,origin:'embedded-image',textStatus:'pending-ocr',description:String(attrs.descr||attrs.title||'').slice(0,2000),descriptionOrigin:'image-alt-text',descriptionIsExtractedText:false };
    images.push(image);
    // Preview bytes remain separate from extractionEvidence and are never general context.
    if (previewBudget && /^image\/(png|jpeg|webp)$/.test(mime) && previewBudget.pages.length < 6 && bytes.length <= previewBudget.remaining) {
      previewBudget.remaining -= bytes.length;
      previewBudget.pages.push({ locator, sha256:image.sha256,kind:'embedded-image-not-full-page',mime,dataUrl:`data:${mime};base64,${bytes.toString('base64')}` });
    }
  }
  return images;
}
function coverage(totalChars, extractedChars, visuals, extra = {}) {
  return { nativeText:extractedChars<totalChars?'partial':'all',totalNativeChars:totalChars,extractedNativeChars:extractedChars,omittedNativeChars:Math.max(0,totalChars-extractedChars),imageCount:visuals.length,pendingImageCount:visuals.filter(v=>v.textStatus==='pending-ocr').length,imageUnderstanding:visuals.length?'not-performed':'no-embedded-images',...extra };
}
function attachReviewerImageText(pages, entries, sourceSha256) {
  if (!Array.isArray(entries) || !entries.length) return;
  let remaining = 20000;
  if (entries.length > 100) throw new Error('人工补充图中文字超过 100 项，请分批核对');
  const seen = new Set();
  for (const item of entries) {
    const text = String(item?.text || '').trim();
    const page = pages.find(p => p.visuals?.some(v => v.locator === item?.locator));
    const visual = page?.visuals.find(v => v.locator === item?.locator);
    if (item?.sourceSha256 !== sourceSha256 || !visual?.sha256 || item?.imageSha256 !== visual.sha256 || seen.has(item.locator)) throw new Error('人工图文补充与原文件或原图不匹配，请重新核对');
    if (!text || text.length > remaining) throw new Error('人工图文补充为空或超过本次 20000 字限制');
    remaining -= text.length; seen.add(item.locator);
    const entry = { locator: `${item.locator}/reviewer-text`, imageLocator: item.locator, imageSha256: visual.sha256, sourceSha256, text, textSha256:sha256(text), origin:'reviewer-provided', reviewed:false };
    page.imageText = [...(page.imageText || []),entry];
    visual.textStatus = 'reviewer-text-unverified';
  }
}
async function docxEvidence(buffer, raw, { includeVisualPages = false } = {}) {
  const zip = await JSZip.loadAsync(buffer), xml = await zip.file('word/document.xml').async('string');
  const relXml = zip.file('word/_rels/document.xml.rels');
  const rels = relationships(relXml ? await relXml.async('string') : '', 'word');
  const preview = includeVisualPages ? {remaining:MAX_PREVIEW_BYTES,pages:[]} : null;
  const visuals = await embeddedVisuals(zip,xml,rels,'',preview);
  const all = String(raw).split(/\n\s*\n/).map((text,i)=>({locator:`paragraph:${i+1}`,text,origin:'native',textSha256:sha256(text)})).filter(p=>p.text.trim());
  const budget={remaining:MAX_EVIDENCE_CHARS},parts=boundParagraphs(all,budget);
  return { extractionEvidence:{schemaVersion:1,format:'docx',sourceSha256:sha256(buffer),locatorScheme:'mammoth-paragraph-order',paragraphs:parts,visuals,coverage:coverage(all.reduce((n,p)=>n+p.text.length,0),MAX_EVIDENCE_CHARS-budget.remaining,visuals)},...(preview?{visualPreviews:{kind:'embedded-image-not-full-page',sampledImages:preview.pages.length,totalImages:visuals.length,pages:preview.pages}}:{}) };
}
module.exports={sha256,decodeXml,attributes,relationships,paragraphs,boundParagraphs,embeddedVisuals,coverage,docxEvidence,attachReviewerImageText,MAX_EVIDENCE_CHARS,MAX_PREVIEW_BYTES};
