'use strict';
const assert = require('node:assert/strict');
const { project, overview } = require('../src/main/services/course-review-overview.service');
const { TYPES } = require('../src/main/services/artifact-revision.service');
const book = { id: 1, name: '合成课程', courseMaterials: [] };
const art = (id, stage, ln, extra = {}) => ({ id, notebookId: 1, stage, type: TYPES[stage], status: 'confirmed', confirmed: true,
  metadata: ln ? { lessonNumber: ln } : {}, content: {}, ...extra });
const arts = [art(1, 'schedule', 0, { content: { schedule: [{ session: 1, topic: '本节' }, { session: 2, topic: '下节' }] } }),
  art(2, 'design', 1), art(3, 'ppt', 1), art(4, 'lecture', 1),
  art(5, 'design', 2, { dirty: true, dirtyReason: '素材已改' }), art(6, 'ppt', 2),
  art(7, 'quiz', 2), art(8, 'homework', 0), art(9, 'design', 3),
  art(10, 'video', 1, { metadata: { lessonNumber: 1, autoPath: { reviewed: false } } }),
  art(11, 'lecture', 1, { status: 'deleted' })];
const original = JSON.stringify(arts);
const result = project(book, arts, {});
const item = (ln, stage) => result.lessons.find(l => l.lessonNumber === ln).items.find(i => i.stage === stage);
assert.equal(result.unboundCount, 1);
assert.equal(item(1, 'lecture').artifactId, 4, 'deleted newest ignored');
assert.equal(item(1, 'lecture').basisState, 'unknown', 'legacy confirmation is not provenance');
assert(item(1, 'lecture').needsAttention);
assert.equal(item(1, 'video').state, 'human-review', 'autoPath confirmation is not human review');
assert(item(2, 'quiz').issues.some(x => x.includes('讲稿（第2节）')), 'other lesson lecture never satisfies dependency');
assert(item(2, 'ppt').issues.some(x => x.includes('教学设计（第2节）')), 'dirty confirmed upstream still needs review');
assert.equal(item(2, 'homework').state, 'missing', 'unbound legacy artifact not reused for another lesson');
assert.equal(result.lessons.find(l => l.lessonNumber === 3).inSchedule, false);
assert(item(3, 'design').issues.some(x => x.includes('进度表')));
assert.equal(item(1, 'ppt').basisState, 'unknown');
assert.equal(JSON.stringify(arts), original, 'projection does not modify confirmation or data');
const chain = project(book, [...arts, art(20, 'lecture', 2), art(21, 'homework', 2)], {});
const homework = chain.lessons.find(l => l.lessonNumber === 2).items.find(i => i.stage === 'homework');
assert.equal(homework.state, 'confirmed', 'upstream impact never silently revokes confirmation');
assert.equal(homework.basisState, 'unknown', 'dependency path does not establish generation provenance');
assert(homework.dependencyImpacts.some(d => d.stage === 'design' && d.lessonNumber === 2 && d.path.join('/') === '教学设计/讲稿/作业'), 'transitive dirty source remains visible past confirmed intermediates');
assert.equal(homework.dependencyImpacts.filter(d => d.stage === 'design').length, 1, 'diamond dependencies deduplicated');
assert(homework.dependencyImpacts.some(d => d.stage === 'lecture' && d.kind === 'unknown'), 'missing provenance distinguished from known change');
assert(!chain.lessons[0].items.find(i => i.stage === 'ppt').dependencyImpacts.some(d => d.lessonNumber === 2), 'no cross-lesson leakage');
assert(chain.course.find(i => i.stage === 'report').dependencyImpacts.some(d => d.stage === 'design' && d.lessonNumber === 2), 'report overview includes every visible lesson');
assert.equal(JSON.stringify(arts), original, 'dependency traversal never mutates data');
assert.equal(result.inventoryTotal, 10, 'deleted records excluded from inventory');
assert.equal(result.inventory.find(a => a.artifactId === 8).bound, false);
assert.equal(result.inventory.find(a => a.artifactId === 8).canOpen, false, 'unbound record cannot navigate to arbitrary lesson');
assert.equal(result.inventory.find(a => a.artifactId === 4).basisState, 'unknown');
assert(result.inventory.every(a => a.access === 'course-only'), 'inventory never grants school sharing');
const fresh = project(book, [...arts, art(12, 'ppt', 1, { confirmed: false, status: 'draft' })], {});
assert.equal(fresh.lessons[0].items.find(i => i.stage === 'ppt').state, 'draft', 'new draft not hidden by older confirmation');
assert.equal(fresh.inventory.find(a => a.artifactId === 3).canOpen, false, 'old record does not open newer record as itself');
const revised = project(book, [...arts, art(12, 'ppt', 1, { content: { text: 'changed' }, metadata: { lessonNumber: 1, apiKey: 'secret-test' } })], {});
assert.notEqual(fresh.inventory.find(a => a.artifactId === 12).fingerprint, revised.inventory.find(a => a.artifactId === 12).fingerprint);
assert(!JSON.stringify(revised.inventory).includes('secret-test'), 'inventory only returns allowlisted metadata');
const many = project(book, Array.from({ length: 205 }, (_, i) => art(i + 1, 'ppt', 1)), {});
assert.equal(many.inventoryTotal, 205);
assert.equal(many.inventory.length, 200, 'response inventory bounded with explicit total');
async function main() {
  let reads = 0;
  await assert.rejects(overview({ getNotebookById: async () => null, listArtifacts: async () => { reads++; } }, 1), { code: 'NOT_FOUND' });
  assert.equal(reads, 0, 'access check precedes artifact reads');
  await assert.rejects(overview({}, -1), { code: 'BAD_ARGS' });
  const db = { getNotebookById: async () => book, listArtifacts: async () => arts, getWorkflowState: async () => ({}) };
  assert.equal((await overview(db, 1)).lessons.length, 3);
  console.log('PASS course review overview: exact lesson, dirty/deleted/latest, unknown provenance, automatic confirmation, legacy and removed lesson, no mutation, denied access.');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
