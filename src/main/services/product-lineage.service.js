'use strict';

const crypto = require('node:crypto');
const { signRecord } = require('./visual-review-receipt');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const { splitPassages } = require('./textbook-retrieval.service');
const { deriveTags } = require('./material-library.service');
const list = v => Array.isArray(v) ? v : [];
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, canonical(v[k])]));
  return v;
}
const hash = v => crypto.createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
const label = m => String(m.fileName || m.kind || '教材');
const projection = require('./material-use-projection.service');
const sourceMaterialHash = m => hash([label(m), String(m.text || ''), deriveTags(m).slice().sort(), m.sourceUrl || m.url || '']);
const materialHash = m => projection.decisionVersion(m) ? hash([sourceMaterialHash(m), projection.decisionVersion(m)]) : sourceMaterialHash(m);
function suppliedPassages(materials, passages, { lessonNumber } = {}) {
  const names = new Set(list(passages).map(p => p.source));
  const indexed = list(materials).filter(m => names.has(label(m))).map(m => ({
    material: m, paragraphs: splitPassages(projection.effectiveMaterialText(m, { lessonNumber })),
  }));
  return list(passages).map(p => {
    const matches = indexed.filter(({ material, paragraphs }) => label(material) === p.source && paragraphs[p.index - 1] === p.text);
    const material = matches.length === 1 ? matches[0].material : null;
    return { name: p.source, paragraph: p.index, passageHash: hash(p.text),
      materialId: material?.id == null ? null : String(material.id),
      materialHash: material ? materialHash(material) : null,
      ...(material && projection.decisionVersion(material) ? { sourceMaterialHash: sourceMaterialHash(material), decisionVersion: projection.decisionVersion(material) } : {}) };
  });
}
function artifactRef(artifact, input, part) {
  if (!artifact || !Number.isSafeInteger(Number(artifact.id)) || Number(artifact.id) <= 0) return null;
  return { id: Number(artifact.id), type: artifact.type, lessonNumber: getArtifactLessonNumber(artifact),
    inputHash: hash(input), part };
}
const pageFields = p => [String(p.title || ''), String(p.subtitle || ''), p.keyContent || '', String(p.summary || ''), String(p.speakerNotes || ''),
  String(p.dataPoint || ''), String(p.caseExample || ''), String(p.interactionPrompt || ''), list(p.exercises), p.diagram || null];
const quizFields = q => [q.sourcePageNumber, q.type, q.stem, list(q.options), q.correctAnswer, q.explanation, q.knowledgePoint, q.difficulty];
const homeworkFields = t => [t.type, t.title, t.description, t.deliverables, list(t.evaluationCriteria), list(t.knowledgePoints), list(t.referenceMaterials), t.estimatedMinutes];
const designFields = ({ generationLineage, ...content }) => content;
const fields = { design: designFields, ppt: pageFields, quiz: quizFields, homework: homeworkFields };
function safeCapture(options) {
  try { return capture(options); }
  catch (error) {
    console.warn('[product-lineage] 无法保存生成依据，将显示待核对：' + error.message);
    return null;
  }
}
function withoutReceipts(content) {
  if (!content || typeof content !== 'object') return content;
  const { generationLineage, ...out } = content;
  for (const key of ['pptPages', 'pages', 'questions', 'tasks']) {
    if (!Array.isArray(out[key])) continue;
    out[key] = out[key].map(unit => {
      if (!unit?.generationLineage && !unit?.reviewedLineage) return unit;
      const { generationLineage, reviewedLineage, ...text } = unit;
      return text;
    });
  }
  return out;
}
function tenantOf(db) {
  return db?.kind === 'pg' && db.tenant ? String(db.tenant) : '';
}

function capture({ db, notebookId, lessonNumber, stage, unit, references, materials = [], incomplete = false, rule, origin }) {
  const tenant = tenantOf(db);
  if (!tenant || !Number.isSafeInteger(Number(notebookId)) || Number(notebookId) <= 0 || !Number.isSafeInteger(Number(lessonNumber))
    || Number(lessonNumber) <= 0 || !fields[stage]) return null;
  const body = { schema: 1, notebookId: Number(notebookId), lessonNumber: Number(lessonNumber), stage,
    bodyHash: hash(fields[stage](unit)), references: references.filter(Boolean), materials, incomplete,
    ...(rule ? { ruleHash: hash(rule), ruleRef: rule.ref } : {}),
    ...(origin ? { origin } : {}) };
  return { ...body, signature: signRecord('course-product-lineage', tenant, canonical(body)) };
}

function read(receipt, { tenant, notebookId, lessonNumber, stage, unit }) {
  if (!tenant || receipt?.schema !== 1 || receipt.notebookId !== Number(notebookId) ||
    receipt.lessonNumber !== Number(lessonNumber) || receipt.stage !== stage || !fields[stage]
    || typeof receipt.signature !== 'string' || !/^[a-f0-9]{64}$/.test(receipt.signature)) return null;
  const { signature, ...body } = receipt;
  if (!Array.isArray(body.references) || !Array.isArray(body.materials)) return null;
  let expected;
  try { expected = signRecord('course-product-lineage', tenant, canonical(body)); }
  catch (_) { return null; }
  if (!crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))) return null;
  if (body.bodyHash !== hash(fields[stage](unit))) return null;
  return body;
}

function isCourseReference(ref) {
  return ['design-schedule', 'design-context', 'blueprint-lesson'].includes(ref.part.kind);
}
function currentRef(artifacts, ref) {
  if (ref.part.kind === 'blueprint-lesson') {
    const blueprint = require('./teaching-plan-contract.service').latestBlueprint(artifacts);
    return require('../v2/contracts').isArtifactConfirmed(blueprint) && !blueprint.dirty ? blueprint : null;
  }
  if (ref.part.kind === 'design-context') {
    return artifacts.filter(a => a.type === 'course_context' && a.confirmed === true && a.status !== 'deleted')
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
  }
  if (ref.part.kind === 'design-schedule') {
    return artifacts.filter(a => a.type === 'schedule_table' && a.stage === 'schedule' && a.confirmed && a.status !== 'deleted')
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
  }
  return artifacts.filter(a => a.type === ref.type && a.status !== 'deleted'
    && getArtifactLessonNumber(a) === ref.lessonNumber).sort((a, b) => Number(b.id) - Number(a.id))[0];
}
function projectedInput(artifact, part, notebook) {
  if (part.kind === 'blueprint-lesson') {
    if (notebook && artifact.metadata?.lessonSourceReviews) {
      try {
        return require('./teaching-plan-contract.service').readLessonBlueprint([artifact],notebook.courseMaterials || [],part.lessonNumber).lesson;
      } catch { return null; } // A removed or rejected source requires review.
    }
    return require('./teaching-plan-contract.service').basisForLesson(artifact.content?.teachingPlan, part.lessonNumber);
  }
  if (part.kind === 'design-context') {
    return require('./design.service').projectCourseContext(artifact.content);
  }
  if (part.kind === 'design-schedule') {
    return require('./design.service').buildScheduleHint(artifact.content, part.lessonNumber);
  }
  if (part.kind === 'design-section') {
    const slices = require('../script/ppt-pipeline-v2')._internal._sliceDesignBySection(artifact.content, artifact.metadata);
    return part.sections.map(({ key, limit }) => {
      const text = key === 'homework'
        ? require('../../shared/ppt-design-alignment').homeworkOf(artifact.content).map((h, i) => (i + 1) + '. ' + h).join('\n')
        : String(slices[key] || '');
      return text.slice(0, limit);
    });
  }
  if (part.kind === 'homework-lecture-excerpt') {
    return require('./homework.service').buildHomeworkContext([], artifact.content?.finalScript || artifact.content?.draftScript || '');
  }
  if (part.kind === 'quiz-lecture' || part.kind === 'homework-lecture') {
    return String(artifact.content?.finalScript || artifact.content?.draftScript || '').slice(0, part.kind === 'quiz-lecture' ? 8000 : 5000);
  }
  if (part.kind === 'quiz-lecture-section' || part.kind === 'homework-lecture-section') {
    const script = String(artifact.content?.finalScript || artifact.content?.draftScript || '');
    const sections = script.split(/^##[ \t]+/m).slice(1).filter(section => section.split(/\r?\n/, 1)[0].trim() === part.title);
    return sections.length === 1 ? sections[0].trim() : null;
  }
  const pages = Array.isArray(artifact.content?.pages) ? artifact.content.pages : list(artifact.content?.pptPages);
  const select = ['quiz-page', 'homework-page'].includes(part.kind) ? pages.filter(p => Number(p.pageNumber) === part.number) : pages;
  const content = part.kind.startsWith('quiz-') ? require('./quiz.service').buildQuizSourceContext : require('./homework.service').buildHomeworkContext;
  return content(select);
}

// Keep unchanged content portable through ordinary saves. A manually edited
// unit may retain its history but cannot claim the original generated receipt.
function filterForSave(content, { db, notebookId, lessonNumber, stage }) {
  const key = stage === 'quiz' ? 'questions' : 'tasks';
  if (!Array.isArray(content[key])) return content;
  return { ...content, [key]: content[key].map(unit => {
    if (!unit?.generationLineage && !unit?.reviewedLineage) return unit;
    const scope = { tenant: tenantOf(db), notebookId, lessonNumber, stage, unit };
    const { generationLineage, reviewedLineage, ...remaining } = unit;
    if (read(generationLineage, scope)) remaining.generationLineage = generationLineage;
    if (read(reviewedLineage, scope)) remaining.reviewedLineage = reviewedLineage;
    if (remaining.generationLineage === generationLineage && remaining.reviewedLineage === reviewedLineage) return unit;
    return remaining;
  }) };
}

function matchesUnnumberedMaterial(material, reference, lessonNumber) {
  if (labelForMaterial(material) !== reference.name) return false;
  try { return hash(splitPassages(projection.effectiveMaterialText(material, { lessonNumber }))[reference.paragraph - 1] || '') === reference.passageHash; }
  catch (error) { if (projection.isDecisionError(error)) return false; throw error; }
}

function audit({ tenant, notebook, artifact, artifacts, stage, lessonNumber }) {
  const content = artifact?.content || {};
  const units = stage === 'design' ? [content] : stage === 'ppt' ? list(content.pptPages || content.pages) : stage === 'quiz' ? list(content.questions) : list(content.tasks);
  const details = units.map((unit, i) => {
    const label = stage === 'design' ? '本节教学设计' : stage === 'ppt' ? '第' + (unit.pageNumber || i + 1) + '页'
      : stage === 'homework' ? '任务 ' + (i + 1) + (unit.title ? ' · ' + unit.title : '') : '第' + (i + 1) + '题';
    const scope = { tenant, notebookId: notebook.id, lessonNumber, stage, unit };
    const receipt = read(unit.reviewedLineage, scope) || read(unit.generationLineage, scope);
    if (!receipt) return { label, state: 'unknown', reasons: [] };
    const reasons = [];
    if (receipt.ruleHash && receipt.ruleHash !== hash({ ref: notebook.normPackRef || null, snapshot: notebook.normPack || null })) {
      reasons.push({ kind: 'rule' });
    }
    const unknown = receipt.incomplete || receipt.references.length === 0 || receipt.references.some(r => !r.lessonNumber && !isCourseReference(r))
      || receipt.materials.some(m => !m.materialHash);
    for (const ref of receipt.references) {
      if (!ref.lessonNumber && !isCourseReference(ref)) continue;
      const current = currentRef(artifacts, ref);
      if (!current || Number(current.id) !== ref.id || hash(projectedInput(current, ref.part, notebook)) !== ref.inputHash) {
        reasons.push({ kind: 'artifact', artifactId: ref.id, lessonNumber: ref.lessonNumber, type: ref.type, part: ref.part.kind });
      }
    }
    for (const ref of receipt.materials) {
      if (!ref.materialHash) continue;
      const matches = list(notebook.courseMaterials).filter(m => ref.materialId == null
        ? matchesUnnumberedMaterial(m, ref, lessonNumber)
        : m.id != null && String(m.id) === ref.materialId);
      if (matches.length !== 1 || materialHash(matches[0]) !== ref.materialHash) {
        reasons.push({ kind: 'material', name: ref.name, paragraph: ref.paragraph });
      }
    }
    return { label, state: reasons.length ? 'changed' : unknown ? 'unknown' : 'unchanged', reasons,
      sources: receipt.references.map(ref => ({ artifactId: ref.id, type: ref.type, lessonNumber: ref.lessonNumber,
        part: ref.part.kind, ...(['quiz-page', 'homework-page'].includes(ref.part.kind) ? { candidatePage: ref.part.number } : {}),
        ...(['quiz-lecture-section', 'homework-lecture-section'].includes(ref.part.kind) ? { sectionTitle: ref.part.title } : {}),
        ...(ref.part.kind === 'design-section' ? { sections: ref.part.sections.map(s => s.key) } : {}) })),
      ...(receipt.origin ? { origin: receipt.origin } : {}),
      ...(receipt.ruleRef ? { ruleRef: receipt.ruleRef } : {}),
      materials: receipt.materials.map(({ name, paragraph }) => ({ name, paragraph })) };
  });
  return { units: details, state: details.some(u => u.state === 'changed') ? 'changed'
    : details.length && details.every(u => u.state === 'unchanged') ? 'unchanged' : 'unknown' };
}
const labelForMaterial = label;

module.exports = { supportedStages: Object.keys(fields), suppliedPassages, artifactRef, capture: safeCapture, read, audit, projectedInput, filterForSave, withoutReceipts };
