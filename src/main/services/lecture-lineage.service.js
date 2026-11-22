'use strict';
// Shadow provenance only. A supplied passage is not proof that the output used it
// correctly; this service never confirms an artifact or changes stage gates.
const crypto = require('crypto');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const { isArtifactConfirmed } = require('../v2/contracts');
const library = require('./material-library.service');
const list = value => Array.isArray(value) ? value : [];
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const hash = value => crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
function material(m) {
  const decisionVersion = require('./material-use-projection.service').decisionVersion(m);
  return { key: m.id == null ? `name:${m.fileName || ''}` : `id:${m.id}`, name: String(m.fileName || ''),
    hash: hash({ text: m.text || '', tags: library.deriveTags(m).slice().sort(), url: m.sourceUrl || m.url || '', ...(decisionVersion ? { decisionVersion } : {}) }),
    ...(decisionVersion ? { decisionVersion } : {}) };
}
function capture({ notebook, ppt, design, materials, outline, context, rules }) {
  const upstream = [[ppt, '结构顺序'], [design, '教学约束']].filter(([a]) => a).map(([a, relation]) => ({
    id: Number(a.id), type: a.type, relation, hash: hash(require('./product-lineage.service').withoutReceipts(a.content)), confirmed: isArtifactConfirmed(a), dirty: Boolean(a.dirty),
  }));
  // Retain the exact paragraphs actually supplied by preparation.render, once
  // each, rather than claiming every selected document was read in full.
  const evidence = new Map();
  const pages = outline.map(p => ({ pageNumber: p.pageNumber, evidence: p.sources.map(s => {
    const digest = hash([s.source, s.index, s.text]);
    if (!evidence.has(digest)) evidence.set(digest, { hash: digest, source: s.source, index: s.index,
      text: s.text, declaration: s.sourceDeclaration || '', nature: s.evidenceNature || '' });
    return { hash: digest, roles: s.roles.slice() };
  }) }));
  return { schemaVersion: 1, scope: 'lecture-preparation', notebookId: Number(notebook.id),
    upstream, materials: materials.map(material), contextHash: hash(context), courseFactsHash: hash(notebook.courseFacts || null),
    evidence: [...evidence.values()], pages,
    rules: rules ? JSON.parse(JSON.stringify(rules)) : null, rulesHash: rules ? hash(rules) : null };
}
function validRules(record) {
  return record?.rules?.schemaVersion === 1 && record.rules.scope === 'lecture-context' &&
    record.rulesHash === hash(record.rules);
}
function compare(saved, current) {
  const valid = r => r?.schemaVersion === 1 && r.scope === 'lecture-preparation' && Array.isArray(r.upstream) &&
    r.upstream.length === 2 && ['ppt_outline', 'design_doc'].every(type => r.upstream.some(a => a?.type === type && Number.isSafeInteger(a.id) && typeof a.hash === 'string')) &&
    Array.isArray(r.materials) && r.materials.every(m => m && typeof m.key === 'string' && typeof m.hash === 'string') &&
    Array.isArray(r.pages) && Array.isArray(r.evidence) && typeof r.contextHash === 'string' && typeof r.courseFactsHash === 'string';
  if (!valid(saved) || saved.notebookId !== current.notebookId) return { state: 'unknown', reasons: ['旧成果没有完整的生成依据记录，关联待补。'] };
  const reasons = [];
  for (const before of saved.upstream) {
    const after = current.upstream.find(a => a.type === before.type);
    if (!after) reasons.push(`${before.relation}：对应上游成果已移除。`);
    else if (after.id !== before.id || after.hash !== before.hash) reasons.push(`${before.relation}：上游成果版本已变化。`);
    else if (!after.confirmed || after.dirty) reasons.push(`${before.relation}：上游成果需要重新审阅。`);
  }
  const ambiguous = rows => new Set(rows.map(m => m.key)).size !== rows.length;
  if (ambiguous(saved.materials) || ambiguous(current.materials)) reasons.push('素材存在重复编号或无编号的同名文件，无法唯一核对关联。');
  const old = new Map(saved.materials.map(m => [m.key, m]));
  const now = new Map(current.materials.map(m => [m.key, m]));
  for (const [key, before] of old) {
    const after = now.get(key);
    if (!after) reasons.push(`事实依据候选：${before.name} 已移除或不再属于本节可用素材。`);
    else if (after.hash !== before.hash || after.name !== before.name) reasons.push(`事实依据候选：${before.name} 名称、正文、用途或来源地址已变化。`);
  }
  for (const [key, after] of now) if (!old.has(key)) reasons.push(`事实依据候选：新增 ${after.name}，尚未用于此稿。`);
  if (saved.contextHash !== current.contextHash) reasons.push('讲稿的课次衔接、规则或教师偏好发生变化。');
  if (saved.blueprint?.version !== current.blueprint?.version) reasons.push('已确认的课程蓝图版本已变化，请复核本节知识点与验收安排。');
  if (validRules(saved) && validRules(current) && saved.rulesHash !== current.rulesHash) reasons.push('生成时采用的规则版本或实际注入规则已变化。');
  if (saved.courseFactsHash !== current.courseFactsHash) reasons.push('课程事实档案已变化，需要结合原始素材复核讲稿。');
  return { state: reasons.length ? 'changed' : 'unchanged', reasons };
}
async function audit(db, notebookId) {
  if (!Number.isSafeInteger(notebookId) || notebookId <= 0) throw Object.assign(new Error('课程编号无效。'), { code: 'BAD_ARGS' });
  // getNotebookById and listArtifacts are tenant scoped; never accept tenant from payload.
  const notebook = await db.getNotebookById(notebookId);
  if (!notebook) throw Object.assign(new Error('课程不存在或无权访问。'), { code: 'NOT_FOUND' });
  const artifacts = await db.listArtifacts({ notebookId });
  const wf = typeof db.getWorkflowState === 'function' ? await db.getWorkflowState(notebookId) : null;
  return auditSnapshot(notebook, artifacts, wf);
}
function auditSnapshot(notebook, artifacts, wf) {
  const merged = { ...notebook, courseMaterials: require('./source-contract.service').mergeCourseMaterials(notebook.courseMaterials, wf || {}) };
  const latest = new Map();
  for (const a of artifacts) {
    if (a.type !== 'lecture_final' || a.status === 'deleted') continue;
    const lesson = getArtifactLessonNumber(a);
    if (!lesson) continue;
    if (!latest.has(lesson) || Number(a.id) > Number(latest.get(lesson).id)) latest.set(lesson, a);
  }
  const preparation = require('./lecture-preparation.service');
  return { scope: 'lecture', mode: 'shadow', note: '仅核对已记录的生成输入是否变化；不代表讲稿知识正确、教师已审核或所有环节已建立关联。',
    items: [...latest].sort(([a], [b]) => a - b).map(([lessonNumber, a]) => {
      const review = a.metadata?.lectureSourceReview;
      const scriptHash = require('node:crypto').createHash('sha256').update(String(a.content?.finalScript || '')).digest('hex');
      const saved = (review?.scriptHash === scriptHash ? review.lineage : null) || a.metadata?.lecturePreparation?.lineage;
      const current = preparation.prepare({ notebook: merged, artifacts, lessonNumber }).lineage;
      const result = compare(saved, current);
      return { artifactId: a.id, lessonNumber, title: a.title || `第 ${lessonNumber} 节讲稿`, ...result,
        evidenceCount: list(saved?.evidence).length, pageCount: list(saved?.pages).length,
        rules: validRules(saved) ? saved.rules : null,
        rulesState: !validRules(saved) ? 'unknown' : !validRules(current) ? 'unavailable' : saved.rulesHash === current.rulesHash ? 'unchanged' : 'changed' };
    }) };
}
module.exports = { capture, compare, audit, auditSnapshot };
