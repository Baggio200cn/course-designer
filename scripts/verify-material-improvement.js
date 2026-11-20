'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Db = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const service = require('../src/main/services/material-improvement.service');
const writes = require('../src/main/services/course-material-write.service');
const base = '今天我们从客户提出的一个问题讲起。先把问题写清楚，再看手里有没有能支持判断的资料。能力地图不是自动宣布学生会了什么，而是把任务、能力和证据对应起来。我们先读这条示例记录，指出它支持哪项能力，再检查其中没有回答的条件。';
const body = base.repeat(3);
async function main() {
  const db = Db.fromTenant('improvement-teacher');
  const other = Db.fromTenant('improvement-other');
  const pool = [
    { id: 'lecture-1', fileName: 'L01-第1节-讲稿.docx', text: body + 'cost_per_success 保留字段。\n\n参考与出处\n冻结原始Workshop资料，第1节。尚无稳定页号。', tags: ['content'], lessonScope: [1] },
    { id: 'lecture-2', fileName: 'L02-第2节-讲稿.docx', text: body, tags: ['content'], lessonScope: [2] },
    { id: 'ppt-1', fileName: '第1节课件.pptx', text: '能力地图，先看任务，再看对应证据。', tags: ['content'], lessonScope: [1] },
    { id: 'md-1', fileName: '第1节原始Workshop.md', text: '能力地图用来对应任务、能力与证据，自动生成的内容需要核对。', tags: ['content'], lessonScope: [1] },
    { id: 'context', fileName: '官方文章译文.md', text: '转载内容只是行业背景案例。', tags: ['example'], lessonScope: [1] },
  ];
  const original = pool.find(item => item.id === 'md-1');
  original.text += '未经确认的效果数字99%。';
  const quoted = require('../src/main/services/material-understanding.service').chunksOf(original).chunks[0];
  original.materialUnderstanding = { evidenceRole: 'primary-source', exclusions: [{ locator: quoted.locator, chunkHash: quoted.chunkHash,
    excerpt: '未经确认的效果数字99%。', sourceTextSha256: crypto.createHash('sha256').update(original.text).digest('hex'), lessonScope: [1], state: 'alternative-source-selected' }] };
  const nb = await db.createNotebook({ name: '改进流程隔离课程', courseMaterials: pool });
  const confirmed = await db.createArtifact({ notebookId: nb.id, type: 'lecture_final', stage: 'lecture', content: { finalScript: body }, confirmed: true, metadata: { lessonNumber: 1 } });
  const plan = await service.createPlan(db, { notebookId: nb.id, goal: '只把选中的讲稿讲得清楚，保留公式与原始事实', audience: '学校领导，了解建设方法而不学习编程', targetMaterialIds: ['lecture-1', 'lecture-2'], expectedFingerprint: writes.fingerprint(pool) });
  assert.deepEqual(plan.steps.map(item => item.lessonNumber), [1, 2]);
  assert.deepEqual(plan.sourceIds, ['md-1'], 'old teaching products and context articles cannot self-certify primary facts');
  const inputs = [];
  let pending = true;
  const client = { chatJson: async ({ userPrompt, systemPrompt }) => {
    const input = JSON.parse(userPrompt); inputs.push(input);
    assert.equal(input.audience, plan.audience); assert(systemPrompt.includes('实际读者'));
    assert(input.sources.filter(item => item.role === 'primary').every(item => item.materialId === 'md-1'));
    assert(input.sources.filter(item => item.role === 'primary').every(item => !item.excerpt.includes('99%')), 'teacher-excluded claims do not re-enter generation');
    return { body: body + (input.lessonNumber === 1 ? 'cost_per_success 保留字段。' : ''), diagnosis: ['首次术语先用白话解释，再说明例子的输入和判断动作。'],
      citations: [input.sources[0]], decisions: pending ? ['是否删掉没有原始依据的项目效果数字？'] : [] };
  } };
  const first = await service.runLesson(db, { notebookId: nb.id, planId: plan.planId, lessonNumber: 1, jobId: 10 }, client);
  assert.equal(first.quality.independentReadabilityReview, false);
  assert(first.body.includes('冻结原始Workshop资料，第1节。尚无稳定页号。'), 'source appendix survives body rewrite');
  await assert.rejects(service.adopt(db, { notebookId: nb.id, planId: plan.planId, candidateId: first.candidateId, candidateVersion: first.candidateVersion, decisionsAcknowledged: true }), { code: 'DECISION_REQUIRED' });
  await assert.rejects(service.runLesson(db, { notebookId: nb.id, planId: plan.planId, lessonNumber: 3 }, client), { code: 'OUTSIDE_PLAN' });
  await assert.rejects(service.read(other, { notebookId: nb.id }), { code: 'NOT_FOUND' });
  await assert.rejects(service.runLesson(db, { notebookId: nb.id, planId: plan.planId, lessonNumber: 2 }, { chatJson: async () => { throw Error('Synthetic model failure'); } }), /Synthetic model failure/);
  assert.equal((await service.read(db, { notebookId: nb.id })).candidates[0].candidateId, first.candidateId, 'other lesson failure does not erase persisted result');
  pending = false;
  const updated = await service.runLesson(db, { notebookId: nb.id, planId: plan.planId, lessonNumber: 1, retry: true, feedback: '删掉无据效果数字，不需要再问，保留原稿其它内容。', jobId: 11 }, client);
  assert(inputs.at(-1).teacherDecisions[0].includes('不需要再问'));
  assert.equal(inputs.at(-1).previousDraft, first.body);
  await assert.rejects(service.adopt(db, { notebookId: nb.id, planId: plan.planId, candidateId: first.candidateId }), { code: 'CANDIDATE_CHANGED' });
  await assert.rejects(service.adopt(db, { notebookId: nb.id, planId: plan.planId, candidateId: updated.candidateId, candidateVersion: 'stale' }), { code: 'CANDIDATE_CHANGED' });
  const accepted = await service.adopt(db, { notebookId: nb.id, planId: plan.planId, candidateId: updated.candidateId, candidateVersion: updated.candidateVersion });
  assert((await service.adopt(db, { notebookId: nb.id, planId: plan.planId, candidateId: updated.candidateId })).reused);
  const restored = await service.read(db, { notebookId: nb.id });
  const summary = await service.read(db, { notebookId: nb.id, summaryOnly: true });
  assert(summary.candidates.every(item => !Object.hasOwn(item, 'body') && !Object.hasOwn(item, 'before')), 'polling returns statuses without full lecture payloads');
  assert(restored.candidates[0].adopted); assert.equal(restored.candidates[0].adoption.resultId, accepted.resultId);
  assert.deepEqual((await db.getNotebookById(nb.id)).courseMaterials, pool);
  assert.deepEqual((await db.getArtifactsByNotebook(nb.id)).find(item => item.id === confirmed.id), confirmed, 'confirmed course lecture is untouched');
  const result = (await db.getArtifactsByNotebook(nb.id)).find(item => item.id === accepted.resultId);
  assert.equal(result.metadata.evidenceRole, 'teaching-output'); assert.deepEqual(result.metadata.purposes, ['example', 'style']); assert.equal(result.confirmed, false);
  const retry2 = await service.runLesson(db, { notebookId: nb.id, planId: plan.planId, lessonNumber: 2 }, client);
  assert(retry2.candidateId);
  for (const contaminated of ['修改后：' + body, '【P14 dataPoint】' + body, '<html><body>' + body + '</body></html>']) assert.throws(() => service.safeBody(contaminated), { code: 'INVALID_CANDIDATE' });
  const context = inputs[0];
  assert.throws(() => service.parseCandidate({ body, diagnosis: [], citations: [{ ...context.sources[0], excerpt: '伪造依据' }], decisions: [] }, context), { code: 'INVALID_CITATION' });
  await db.updateNotebook(nb.id, { courseMaterials: [...pool, { id: 'new', fileName: '新材料.md', text: '变更依据', tags: ['content'] }] });
  assert((await service.read(db, { notebookId: nb.id })).stale);
  await assert.rejects(service.runLesson(db, { notebookId: nb.id, planId: plan.planId, lessonNumber: 2, retry: true }, client), { code: 'IMPROVEMENT_SOURCE_CHANGED' });
  await assert.rejects(service.adopt(db, { notebookId: nb.id, planId: plan.planId, candidateId: retry2.candidateId }), { code: 'IMPROVEMENT_SOURCE_CHANGED' });
  console.log('PASS real PG teaching improvement: explicit audience/scope, non-primary old outputs, persistent sample/feedback/adoption, failed lesson independent retry, no confirmation overwrite, stale source rejection, body/citation guards and tenant isolation. Local model mock only.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
