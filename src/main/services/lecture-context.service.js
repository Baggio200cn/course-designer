'use strict';
// Lecture context is scoped to current artifacts. Cached whole-course facts and
// graph nodes have no source-version proof and must not become mandatory facts.
const { isArtifactConfirmed } = require('../v2/contracts');
const { getArtifactLessonNumber, pickLatestArtifactByLesson } = require('../v2/artifact-lesson');
const list = value => Array.isArray(value) ? value : [];
function policy() {
  return require('fs').readFileSync(require('path').join(__dirname, '../../../prompts/lecture-context.md'), 'utf8').replace(/\r\n/g, '\n').trim();
}
function latest(artifacts, type, lessonNumber) {
  return list(artifacts).filter(a => a && a.type === type && a.status !== 'deleted' &&
    (lessonNumber == null || getArtifactLessonNumber(a) === Number(lessonNumber)))
    .sort((a, b) => Number(b.id) - Number(a.id))[0] || null;
}
function valid(artifact) { return Boolean(artifact && isArtifactConfirmed(artifact) && !artifact.dirty); }
function latestLecture(artifacts, lessonNumber) {
  const scoped = list(artifacts).filter(a => getArtifactLessonNumber(a) === Number(lessonNumber));
  return pickLatestArtifactByLesson(scoped, 'lecture_final', 'lecture', lessonNumber);
}
function assertLatestLectureRevision(artifacts, item, expectedRevision) {
  const scoped = list(artifacts).filter(a => Number(a?.notebookId) === Number(item.notebookId));
  const current = latestLecture(scoped, getArtifactLessonNumber(item));
  const revision = current && require('./artifact-revision.service').version(current);
  if (revision !== expectedRevision) {
    throw Object.assign(new Error('本节讲稿已保存或修改，已保留当前版本，请刷新后查看。'), { code: 'LECTURE_TARGET_CHANGED' });
  }
}
function rowTitle(row) { return String(row?.content || row?.title || row?.topic || '').trim(); }
function buildDetails({ notebook = {}, artifacts = [], lessonNumber }) {
  const ln = Number(lessonNumber) || 0;
  const design = latest(artifacts, 'design_doc', ln);
  const ppt = latest(artifacts, 'ppt_outline', ln);
  if (!ln || !valid(design) || !valid(ppt)) return { text: '', rules: null };
  // Do not fall back to an older confirmed schedule when its latest replacement
  // is dirty/unconfirmed. A missing neighbour means unknown, not course completion.
  const plan = require('./teaching-plan-contract.service');
  const schedule = plan.latestBlueprint(artifacts) || latest(artifacts, 'schedule_table');
  const rows = valid(schedule) ? list(schedule.content?.schedule) : [];
  const current = rows.find(r => Number(r.session) === ln);
  const teachingBasis = current && plan.basisForLesson(schedule.content.teachingPlan, ln);
  let linksText = '衔接待核对：没有有效的当前进度表课次记录。';
  if (current) {
    const links = [];
    for (const [offset, label] of [[-1, '上一节'], [1, '下一节']]) {
      const row = rows.find(r => Number(r.session) === ln + offset);
      const title = rowTitle(row);
      if (title) links.push(`${label}（第${ln + offset}节）：「${title}」`);
    }
    linksText = links.length ? links.join('；') : '未找到相邻课次。';
  }
  // Current design/PPT already supply the knowledge backbone. The legacy graph
  // does not record source artifact versions, so even confirmed nodes cannot
  // safely establish current lesson coverage or force neighbouring topics.
  const norms = require('./knowledge-graph.service').normRulesBlock(notebook);
  const prefs = require('./teacher-prefs.service').prefsBlock(notebook, { stage:'lecture', lessonNumber:ln });
  const contextPolicy = policy();
  const pack = require('../../shared/teaching-mode').normPackIdentityOf(notebook);
  // Only record the blocks actually selected for this lesson. Other stages,
  // inactive preferences and capped-out preferences are not injected evidence.
  const rules = {
    schemaVersion: 1, scope: 'lecture-context',
    origin: ['five_phase', 'flexible'].includes(notebook.normPack?.teachingMode) ? 'course-snapshot' : 'builtin-compatibility',
    pack: { id: pack.id, name: pack.name, version: pack.version, teachingMode: pack.teachingMode },
    adoptedRef: notebook.normPackRef ? { id: notebook.normPackRef.id, version: notebook.normPackRef.version } : null,
    contextPolicy, normText: norms, preferenceText: prefs,
  };
  const teachingText = teachingBasis ? [
    '## 老师确认的本节知识点、出处与验收活动',
    JSON.stringify(teachingBasis),
    '按活动计划讲解、示范、练习或复核。发现课件有遗漏时，说明应补讲的知识点和出处。',
  ].join('\n') : '';
  return { text: [contextPolicy.replace('{{LESSON_LINKS}}', () => linksText), teachingText, norms, prefs].filter(Boolean).join('\n\n'), rules };
}
function build(args) { return buildDetails(args).text; }
// These sources have already passed preparation's role/dependency selection.
// Never run filename/lesson-prefix filtering again: a declared dependency may
// legitimately have another lesson's filename. This is evidence, not a verdict.
function evidenceText({ preparation = {}, designData = {}, pptPages = [] }) {
  const sources = new Map();
  for (const page of list(preparation.outline)) for (const source of list(page.sources)) {
    const text = String(source.text || '').trim();
    if (text) sources.set(text, [source.sourceDeclaration, text].filter(Boolean).join('\n'));
  }
  const design = designData?.content || designData || {};
  const minutes = Number(design.lessonMeta?.durationMinutes);
  const pages = require('./product-lineage.service').withoutReceipts({ pptPages }).pptPages;
  return [JSON.stringify(design), JSON.stringify(pages),
    Number.isFinite(minutes) && minutes > 0 ? `${minutes}分钟` : '',
    ...sources.values()].filter(Boolean).join('\n\n');
}
function bindingFor(artifact) {
  if (!artifact || artifact.type !== 'lecture_final' || artifact.status === 'deleted') return null;
  const review = artifact.metadata?.lectureSourceReview;
  const scriptHash = require('node:crypto').createHash('sha256').update(String(artifact.content?.finalScript || '')).digest('hex');
  const sourceFingerprint = (review?.scriptHash === scriptHash ? review.sourceFingerprint : '') ||
    artifact.content?.qualityMeta?.sourceFingerprint || artifact.metadata?.lecturePreparation?.sourceFingerprint || '';
  // Bind the editable document and its provenance. Confirmation-only transitions
  // do not change this revision; edits or provenance changes always do.
  const revision = require('crypto').createHash('sha256').update(JSON.stringify([artifact.id, artifact.content, artifact.metadata])).digest('hex');
  return { artifactId:Number(artifact.id), revision, sourceFingerprint, artifactRevision: require('./artifact-revision.service').version(artifact) };
}
function boundLecture(artifacts, payload, lessonNumber) {
  const binding = payload.sourceBinding;
  if (!binding || !binding.revision || !binding.sourceFingerprint) return null;
  const artifact = list(artifacts).find(a => Number(a.id) === Number(binding.artifactId) && a.type === 'lecture_final' && a.status !== 'deleted' && getArtifactLessonNumber(a) === Number(lessonNumber));
  const actual = bindingFor(artifact);
  if (!actual || actual.revision !== binding.revision || actual.sourceFingerprint !== binding.sourceFingerprint) return null;
  // currentScript/priorDraft may contain unsaved teacher edits of this exact base.
  return artifact;
}
module.exports = { build, buildDetails, latest, valid, latestLecture, assertLatestLectureRevision, evidenceText, bindingFor, boundLecture };
