'use strict';
const crypto = require('node:crypto');
const writes = require('./course-material-write.service');
const { version: artifactVersion } = require('./artifact-revision.service');
const TYPE = 'normalized_web_material_draft';
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const fail = (code, message) => { throw Object.assign(new Error(message), { code, retryable: false }); };
function canonicalUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch (_) { fail('BAD_URL', '请填写完整的公开网页链接。'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) fail('BAD_URL', '只支持不带账号密码的公网HTTP(S)标准端口链接。');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ip = require('node:net').isIP(host);
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || (ip && !require('./lecture-public-source.service').publicAddress(host))) fail('BAD_URL', '不允许读取本机或内网链接。');
  url.hash = ''; return String(url);
}
function labels(value, max, length, name) {
  if (!Array.isArray(value) || value.length > max || value.some(item => typeof item !== 'string' || !item.trim() || item.trim().length > length)) fail('BAD_TAGS', name + '格式无效。');
  return [...new Set(value.map(item => item.trim()))];
}
async function load(db, id) {
  if (!Number.isSafeInteger(id) || id <= 0) fail('BAD_ARGS', '课程编号无效。');
  const book = await db.getNotebookById(id);
  if (!book) fail('NOT_FOUND', '课程不存在或无权访问。');
  return book;
}
function selections(payload) {
  const lessonScope = payload.lessonScope == null ? [] : payload.lessonScope;
  if (!Array.isArray(lessonScope) || lessonScope.length > 120 || lessonScope.some(item => !Number.isSafeInteger(item) || item < 1 || item > 1000)) fail('BAD_SCOPE', '请用实际课次编号指定适用范围。');
  const courseTags = labels(payload.courseTags || [], 24, 60, '课程主题标签');
  const tags = labels(payload.tags || ['example'], 3, 30, '教学用途');
  if (!tags.length || tags.some(tag => !['example', 'style'].includes(tag))) fail('BAD_PURPOSE', '网页趋势背景采用为例子或样式参考，不自动作为课程标准或教材事实。');
  const sourceNature = payload.sourceNature || 'reprint';
  if (!['primary', 'reprint'].includes(sourceNature)) fail('BAD_SOURCE_NATURE', '请选择原始发布或转载／译文来源。');
  return { lessonScope: [...new Set(lessonScope)].sort((a, b) => a - b), courseTags, tags, sourceNature };
}
const { evidenceKind, videoUrl } = require('../../shared/blueprint-evidence');

async function preview(db, payload, extractor = require('./web-extractor.service')) {
  const notebookId = Number(payload.notebookId);
  const book = await load(db, notebookId);
  const url = canonicalUrl(payload.url);
  const officialOriginalUrl = payload.officialOriginalUrl ? canonicalUrl(payload.officialOriginalUrl) : null;
  const selection = selections(payload);
  const basis = require('./material-classification.service').scheduleBasis(await db.getArtifactsByNotebook(notebookId));
  if (basis.lessons.length && selection.lessonScope.some(number => !basis.lessons.includes(number))) fail('BAD_SCOPE', '所选课次不在当前课程进度表中，请先核对。');
  // All network access remains in the existing public-only extractor. It pins
  // public DNS destinations and checks every redirect; no browser/Jina fallback.
  const snapshot = payload.importMode === 'teacher-snapshot';
  if (!snapshot && videoUrl(url)) fail('VIDEO_SOURCE_UNREAD', '请导入有正文的网页，或粘贴可用的字幕和文字稿。');
  if (payload.providedText != null && !snapshot) fail('BAD_IMPORT_MODE', '粘贴正文需要明确选择正文快照导入方式。');
  if (payload.importMode && !['teacher-snapshot', 'public-web'].includes(payload.importMode)) fail('BAD_IMPORT_MODE', '网页导入方式无效。');
  if (snapshot && (typeof payload.providedText !== 'string' || !payload.providedText.trim())) fail('EMPTY_SOURCE', '请粘贴需要保存的正文快照。');
  const response = snapshot ? { success: true, data: { text: payload.providedText, url,
    title: String(payload.providedTitle || url), method: 'teacher-provided-snapshot',
    extraction: { scope: 'teacher-provided-snapshot', state: 'unknown', truncated: null, networkRead: false,
      verifiedAgainstOriginalPublication: false } } } : await extractor.extractFromUrl(url, { publicOnly: true, fullText: true });
  if (!response?.success) fail('EXTRACTION_FAILED', response?.error || '网页正文未读取成功，请换公开来源或上传原文。');
  const body = response.data || {};
  const text = String(body.markdown || body.text || '').trim();
  if (!snapshot && evidenceKind({ excerpt: text, url: body.url || url }) === 'video-page') fail('VIDEO_SOURCE_UNREAD', '该页是视频页面，请导入有正文的网页。');
  if (!text) fail('EMPTY_SOURCE', '没有读取到网页主文，尚未保存资料。');
  if (text.length > 500000) fail('SOURCE_TOO_LARGE', '提取结果超过全文保存容量，请上传所需章节；本次未静默截断。');
  const extraction = body.extraction || { scope: 'extracted-main-body', state: 'unknown', truncated: null, verifiedAgainstOriginalPublication: false };
  const record = { schemaVersion: 1, originalInputUrl: String(payload.url).trim(), sourceUrl: url, resolvedUrl: canonicalUrl(body.url || url), officialOriginalUrl,
    accessedAt: snapshot ? null : new Date().toISOString(), capturedAt: new Date().toISOString(),
    sourceAcquisition: snapshot ? 'teacher-provided-snapshot' : 'public-web-extraction', title: String(body.title || url).trim().slice(0, 300),
    text, textFormat: body.markdown ? 'markdown' : 'text', bodyHash: hash(text), chars: text.length,
    extraction: { ...extraction, storedBodyChars: text.length }, method: body.method || 'web-extractor',
    injectionSuspect: Boolean(body.injectionSuspect), course: { id: notebookId, name: book.name },
    ...selection, classification: 'industry-context', statisticsVerification: { state: 'not-verified', verified: false,
      explanation: '尚未逐项核对官方原文与统计口径；采用只表示同意作为教学背景使用。' },
    originalLinkRelation: officialOriginalUrl ? 'teacher-declared-link-not-yet-verified' : 'not-provided',
    scheduleFingerprint: basis.scheduleFingerprint };
  const draft = await db.createArtifact({ notebookId, type: TYPE, stage: 'material', title: '网页素材待采用：' + record.title,
    content: record, status: 'draft', confirmed: false, metadata: { sourceKind: TYPE } });
  return { ...record, draftId: draft.id, draftVersion: artifactVersion(await db.getArtifactById(draft.id)), adopted: false };
}
async function read(db, payload) {
  const notebookId = Number(payload.notebookId); await load(db, notebookId);
  const list = (await db.getArtifactsByNotebook(notebookId)).filter(item => item.type === TYPE && item.status !== 'deleted'
    && (!payload.draftId || Number(item.id) === Number(payload.draftId))).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const draft = list[0];
  if (!draft) return { draft: null };
  return { draft: { ...draft.content, draftId: draft.id, draftVersion: artifactVersion(draft), adopted: Boolean(draft.metadata?.adoption), adoption: draft.metadata?.adoption || null } };
}
async function adopt(db, payload) {
  const notebookId = Number(payload.notebookId);
  if (db.kind !== 'pg') fail('SERVER_REQUIRED', '标准化网页资料需要服务器版本保存支持。');
  return await db._tx(async query => {
    await query('SELECT id FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [db.tenant, notebookId]);
    const book = await load(db, notebookId);
    const draft = (await db.getArtifactsByNotebook(notebookId)).find(item => item.type === TYPE && item.status !== 'deleted' && Number(item.id) === Number(payload.draftId));
    if (!draft) fail('NOT_FOUND', '没有找到待采用网页资料，请重新读取。');
    if (draft.metadata?.adoption) return { ...draft.metadata.adoption, reused: true };
    if (!payload.draftVersion || payload.draftVersion !== artifactVersion(draft)) fail('DRAFT_CHANGED', '待采用网页资料已变化，请重新载入并核对当前版本。');
    const record = draft.content;
    const selection = selections(record);
    if (hash(record.text) !== record.bodyHash || canonicalUrl(record.sourceUrl) !== record.sourceUrl) fail('SOURCE_CHANGED', '待采用正文或来源信息已变化，请重新读取核对。');
    if ((record.extraction?.state !== 'complete' || record.extraction?.truncated !== false) && payload.allowPartial !== true) fail('PARTIAL_SOURCE', '这份正文未确认完整提取，请核对缺失部分后明确选择保留不完整资料，或补齐原文。');
    require('./material-classification.service').assertSchedule(await db.getArtifactsByNotebook(notebookId), record.scheduleFingerprint);
    const current = book.courseMaterials || [];
    const sameUrl = current.filter(item => item.webProvenance?.sourceUrl === record.sourceUrl);
    const existing = sameUrl.find(item => item.webProvenance.bodyHash === record.bodyHash);
    if (existing) {
      const adoption = { materialId: existing.id, bodyHash: record.bodyHash, reused: true, version: existing.webProvenance.version,
        materialsFingerprint: writes.fingerprint(current), adoptedAt: new Date().toISOString() };
      await db.updateArtifact(draft.id, { metadata: { ...draft.metadata, adoption } });
      return adoption;
    }
    const previous = sameUrl.sort((a, b) => b.webProvenance.version - a.webProvenance.version)[0];
    const version = (previous?.webProvenance.version || 0) + 1;
    const id = 'web_' + hash(record.sourceUrl + '\n' + record.bodyHash).slice(0, 24);
    const linked = current.find(item => item.webProvenance?.sourceUrl === record.officialOriginalUrl && item.webProvenance?.sourceNature === 'primary');
    const { text, scheduleFingerprint, course, tags, lessonScope, courseTags, ...provenance } = record;
    const material = { id, fileName: record.title + '.md', kind: '其他', text, chars: text.length, tags: selection.tags, lessonScope: selection.lessonScope, courseTags: selection.courseTags,
      sourceUrl: record.sourceUrl, sourcePath: record.sourceUrl, uploadedAt: record.capturedAt || record.accessedAt, adoptedAt: new Date().toISOString(),
      webProvenance: { ...provenance, course: { id: notebookId, name: book.name }, version, supersedesMaterialId: previous?.id || null,
        statisticsVerification: { state: 'not-verified', verified: false, explanation: '尚未逐项核对官方原文与统计口径。' },
        linkedOriginalMaterialId: linked?.id || null, adoptedAsReference: true, explicitlyAdoptedByTeacher: true, originalUnchanged: true },
      materialUnderstanding: { evidenceRole: 'external-background', outputKind: 'source' } };
    const saved = await writes.replace(db, notebookId, [...current, material], writes.fingerprint(current));
    const adoption = { materialId: id, bodyHash: record.bodyHash, version, materialsFingerprint: saved.fingerprint, adoptedAt: material.adoptedAt,
      sourceNature: record.sourceNature, statisticsVerified: false };
    await db.updateArtifact(draft.id, { metadata: { ...draft.metadata, adoption } });
    return adoption;
  });
}
module.exports = { preview, read, adopt, canonicalUrl, selections, TYPE };
