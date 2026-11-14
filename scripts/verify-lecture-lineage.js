'use strict';
// Pure input-change diagnostics. No network, generation, or production writes.
const assert = require('assert/strict');
const prep = require('../src/main/services/lecture-preparation.service');
const lineage = require('../src/main/services/lecture-lineage.service');
const clone = value => JSON.parse(JSON.stringify(value));
const notebook = { id: 1, name: '合成课程', courseMaterials: [
  { id: 'm1', fileName: '第2课-正文.md', tags: ['content'], text: '模型选型需要固定测试输入。质量、成本和时间必须按同一口径比较。' },
  { id: 'style', fileName: '第2课-风格.md', tags: ['style'], text: 'STYLE_ONLY' },
  { id: 'm3', fileName: '第3课-正文.md', tags: ['content'], text: 'OTHER_LESSON' },
] };
const artifacts = [
  { id: 21, type: 'ppt_outline', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 2 }, content: { pptPages: [
    { pageNumber: 1, title: '模型选型', keyContent: ['固定测试输入'] },
    { pageNumber: 2, title: '模型选型比较', keyContent: ['固定测试输入'] },
  ] } },
  { id: 22, type: 'design_doc', status: 'confirmed', confirmed: true, metadata: { lessonNumber: 2 }, content: { keyPoints: ['模型选型'] } },
];
const build = (nb = notebook, arts = artifacts) => prep.prepare({ notebook: nb, artifacts: arts, lessonNumber: 2 }).lineage;
const saved = build();
assert(saved.evidence.length > 0);
assert.equal(saved.materials.length, 1);
assert.equal(saved.evidence.length, new Set(saved.evidence.map(s => s.hash)).size);
assert(saved.pages.every(p => p.evidence.length > 0));
assert(!/STYLE_ONLY|OTHER_LESSON/.test(JSON.stringify(saved)));
assert.equal(lineage.compare(saved, build()).state, 'unchanged');
const ruled = clone(notebook);
ruled.normPack = { id: 'school-test', name: '合成学校规则', version: 1, teachingMode: 'flexible', extraRules: ['RULE_ONE'] };
ruled.normPackRef = { id: 'school-test', version: 1 };
ruled.teacherPrefs = { v: 1, items: [
  { id: 'p1', text: 'ACTIVE_LECTURE', status: 'active', stages: ['lecture'], lessonScope: [2] },
  { id: 'p2', text: 'OTHER_STAGE', status: 'active', stages: ['quiz'] },
  { id: 'p3', text: 'UNAPPROVED', status: 'proposed', stages: ['lecture'] },
] };
const ruleSaved = build(ruled);
assert.equal(ruleSaved.rules.origin, 'course-snapshot');
assert(ruleSaved.rules.normText.includes('RULE_ONE'));
assert(ruleSaved.rules.preferenceText.includes('ACTIVE_LECTURE'));
assert(!/OTHER_STAGE|UNAPPROVED/.test(JSON.stringify(ruleSaved.rules)));
assert.equal(saved.rules.origin, 'builtin-compatibility');
const upgraded = clone(ruled); upgraded.normPack.version = 2; upgraded.normPackRef.version = 2;
assert(lineage.compare(ruleSaved, build(upgraded)).reasons.some(s => s.includes('规则版本')), 'version-only upgrades remain traceable');
const ruleBefore = JSON.stringify(ruleSaved.rules);
ruled.normPack.extraRules[0] = 'RULE_TWO';
assert.equal(JSON.stringify(ruleSaved.rules), ruleBefore, 'later rule edits cannot mutate saved receipt');
const changedFacts = clone(notebook); changedFacts.courseFacts = { topic: '修订后的课题' };
assert(lineage.compare(saved, build(changedFacts)).reasons.some(s => s.includes('事实档案')));
const edited = clone(notebook); edited.courseMaterials[0].text += '\n新增知识说明';
assert(lineage.compare(saved, build(edited)).reasons.some(s => s.includes('正文')));
const styled = clone(notebook); styled.courseMaterials[1].text += '修改风格';
assert.equal(lineage.compare(saved, build(styled)).state, 'unchanged', 'style-only inputs do not become lecture facts');
const moved = clone(notebook); moved.courseMaterials[0].tags = ['style'];
assert(lineage.compare(saved, build(moved)).reasons.some(s => s.includes('不再属于')));
const removed = clone(notebook); removed.courseMaterials = [];
assert.equal(lineage.compare(saved, build(removed)).state, 'changed');
const dirty = clone(artifacts); dirty[0].dirty = true;
assert(lineage.compare(saved, build(notebook, dirty)).reasons.some(s => s.includes('重新审阅')));
const replacement = clone(artifacts); replacement[0].id = 24;
assert.equal(lineage.compare(saved, build(notebook, replacement)).state, 'changed', 'same content replacement still has different provenance');
assert.equal(lineage.compare(saved, build(notebook, artifacts.slice(1))).state, 'changed');
assert.equal(lineage.compare(null, saved).state, 'unknown');
assert.equal(lineage.compare({ ...saved, upstream: [{}, {}] }, saved).state, 'unknown');
assert.equal(lineage.compare({ ...saved, notebookId: 2 }, saved).state, 'unknown');
const ambiguous = clone(saved); ambiguous.materials.push(clone(saved.materials[0]));
assert(lineage.compare(ambiguous, saved).reasons.some(s => s.includes('无法唯一')));
const original = JSON.stringify(saved);
build(edited); assert.equal(JSON.stringify(saved), original, 'captured paragraph evidence is immutable to later input edits');
async function main() {
  const lecture = { id: 50, type: 'lecture_final', title: '合成第2节讲稿', metadata: { lessonNumber: 2, lecturePreparation: { lineage: saved } } };
  const db = { getNotebookById: async () => edited, listArtifacts: async () => [...artifacts, lecture], getWorkflowState: async () => ({}) };
  const result = await lineage.audit(db, 1);
  assert.equal(result.items[0].state, 'changed');
  assert.equal(result.mode, 'shadow');
  assert.equal(lecture.confirmed, undefined, 'diagnostics do not confirm or mutate artifacts');
  assert.equal(result.items[0].rulesState, 'unchanged');
  lecture.metadata.lecturePreparation.lineage = ruleSaved;
  db.getNotebookById = async () => upgraded;
  assert.equal((await lineage.audit(db, 1)).items[0].rulesState, 'changed');
  const noRules = clone(ruleSaved); delete noRules.rules; delete noRules.rulesHash;
  lecture.metadata.lecturePreparation.lineage = noRules;
  assert.equal((await lineage.audit(db, 1)).items[0].rulesState, 'unknown', 'legacy data is never backfilled from present-day rules');
  const tampered = clone(ruleSaved); tampered.rules.normText += 'tampered';
  lecture.metadata.lecturePreparation.lineage = tampered;
  assert.equal((await lineage.audit(db, 1)).items[0].rulesState, 'unknown', 'mismatched receipt must not display as verified history');
  const channels = {};
  require('../src/main/ipc/v2/course-basis.handlers').register({ handle: (name, fn) => { channels[name] = fn; } }, () => ({ db: { getNotebookById: async () => null, listArtifacts: async () => { throw new Error('must not read foreign artifacts'); } } }));
  const denied = await channels['v2:courseBasisImpact']({}, { notebookId: 1, tenant: 'other' });
  assert.equal(denied.code, 'NOT_FOUND');
  console.log('PASS lecture lineage: exact deduplicated passages, page order, role/lesson isolation, changed/removed/new versions, ambiguous/legacy records, tenant boundary, no approval mutation.');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
