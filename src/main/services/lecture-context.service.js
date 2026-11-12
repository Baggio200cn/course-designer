'use strict';
// Lecture context is scoped to current artifacts. Cached whole-course facts and
// graph nodes have no source-version proof and must not become mandatory facts.
const { isArtifactConfirmed } = require('../v2/contracts');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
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
function rowTitle(row) { return String(row?.content || row?.title || row?.topic || '').trim(); }
function build({ notebook = {}, artifacts = [], lessonNumber }) {
  const ln = Number(lessonNumber) || 0;
  const design = latest(artifacts, 'design_doc', ln);
  const ppt = latest(artifacts, 'ppt_outline', ln);
  if (!ln || !valid(design) || !valid(ppt)) return '';
  // Do not fall back to an older confirmed schedule when its latest replacement
  // is dirty/unconfirmed. A missing neighbour means unknown, not course completion.
  const schedule = latest(artifacts, 'schedule_table');
  const rows = valid(schedule) ? list(schedule.content?.schedule) : [];
  const current = rows.find(r => Number(r.session) === ln);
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
  return [policy().replace('{{LESSON_LINKS}}', () => linksText), norms, prefs].filter(Boolean).join('\n\n');
}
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
  return [JSON.stringify(design), JSON.stringify(pptPages),
    Number.isFinite(minutes) && minutes > 0 ? `${minutes}分钟` : '',
    ...sources.values()].filter(Boolean).join('\n\n');
}
function bindingFor(artifact) {
  if (!artifact || artifact.type !== 'lecture_final' || artifact.status === 'deleted') return null;
  const sourceFingerprint = artifact.content?.qualityMeta?.sourceFingerprint || artifact.metadata?.lecturePreparation?.sourceFingerprint || '';
  // Bind the editable document and its provenance. Confirmation-only transitions
  // do not change this revision; edits or provenance changes always do.
  const revision = require('crypto').createHash('sha256').update(JSON.stringify([artifact.id, artifact.content, artifact.metadata])).digest('hex');
  return { artifactId:Number(artifact.id), revision, sourceFingerprint };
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
module.exports = { build, latest, valid, evidenceText, bindingFor, boundLecture };
