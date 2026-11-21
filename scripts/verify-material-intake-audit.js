'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Db = require('../src/main/database/db-pg'), pg = require('../src/main/database/pg/client');
const service = require('../src/main/services/material-intake-audit.service');
const understanding = require('../src/main/services/material-understanding.service');
const writes = require('../src/main/services/course-material-write.service');
async function main() {
  const db = Db.fromTenant('intake-teacher'), other = Db.fromTenant('intake-other');
  const pool = [
    { id: 'relevant', fileName: '烹饪笔记.md', text: 'AI客户项目需要先记录客户问题、证据位置和验收条件。AI项目资料核对课的正式总时长120分钟。', tags: ['content'], lessonScope: [1], sourceUrl: 'https://github.blog/known-source', webProvenance: { officialOriginalUrl: 'https://github.blog/original-not-read' } },
    { id: 'irrelevant', fileName: '必备课程资料.md', text: '这份材料只介绍如何煎鱼、如何控制油温和烘焙饼干，不包含客户任务资料。', tags: ['content'], lessonScope: [1] },
    { id: 'duplicate', fileName: '另一份笔记.md', text: 'AI客户项目需要先记录客户问题、证据位置和验收条件。AI项目资料核对课的正式总时长120分钟。', tags: ['content'], lessonScope: [1] },
    { id: 'duration', fileName: '本课时间说明.md', text: 'AI项目资料核对课的正式总时长100分钟。', tags: ['content'], lessonScope: [1] },
    { id: 'failed', fileName: '扫描件.pdf', text: '', parseError: '扫描件识别失败', tags: [], lessonScope: [1] },
  ];
  const nb = await db.createNotebook({ name: '首轮审核隔离课程', courseMaterials: pool });
  await db.createArtifact({ notebookId: nb.id, type: 'course_context', stage: 'material', confirmed: false, content: { courseGoal: 'AI未获确认而自行提出的目标不能作为自动审核依据。' } });
  await service.recordFailures(db, { notebookId: nb.id, failures: [{ name: '损坏附件.docx', error: '文件无法解析，未读入。' }] });
  await service.recordFailures(db, { notebookId: nb.id, failures: [{ name: '另一个损坏附件.docx', error: '第二批解析失败，未读入。' }] });
  const empty = await service.state(db, { notebookId: nb.id });
  assert(empty.needGoal); assert.equal(empty.needsAudit, false);
  assert(empty.technical.some(item => item.kind === 'parse-failed-before-import'));
  assert(empty.technical.some(item => item.name === '损坏附件.docx'), 'later failed upload does not erase unresolved earlier failure');
  const noModel = await service.setGoal(db, { notebookId: nb.id, goal: '客户经理学会核对AI项目资料，找到客户验收标准。' });
  assert.equal(noModel.status, 'needs-model'); assert.equal(noModel.needsAudit, false);
  for (const [key, value] of Object.entries({ ai_provider: 'moma', moma: 'synthetic-key', moma_model_text: 'kimi-k3' })) await db.saveApiKey(key, value);
  let calls = 0;
  const client = { chatJson: async ({ userPrompt }) => {
    calls++; const input = JSON.parse(userPrompt);
    if (input.phase) {
      const a = input.materials.find(item => item.materialId === 'relevant'), b = input.materials.find(item => item.materialId === 'duration');
      return { suggestions: input.materials.map(item => ({ materialId: item.materialId, purposes: item.chunks.length ? ['content'] : [], lessonScope: item.chunks.length ? item.allowedLessons.slice(0, 1) : [],
        evidenceRole: item.chunks.length ? 'primary-source' : 'unresolved', reason: item.chunks.length ? '记录本份实际正文。' : '本份没有读到正文。', citations: item.chunks.slice(0, 1), signals: [] })),
        conflicts: input.phase === 'synthesis' && a?.chunks.length && b?.chunks.length ? [{ materialIds: ['relevant', 'duration'], question: '同一AI项目资料核对课的正式总时长采用120分钟还是100分钟？', citations: [a.chunks[0], b.chunks[0]] }] : [] };
    }
    const good = input.materials.find(item => item.materialId === 'relevant').citations[0];
    const bad = input.materials.find(item => item.materialId === 'irrelevant').citations[0];
    return { existing: [{ topic: '已有客户问题、证据和验收条件的说明', citations: [good] }],
      missing: [{ need: '具体客户已经确认的验收标准原文', reason: '课程目标要求核对验收，现有材料只说明应记录，未提供客户确认文本。', goalExcerpt: '找到客户验收标准' }],
      irrelevant: [{ materialId: 'irrelevant', reason: '正文只讲煎鱼烘焙，与核对客户AI项目资料的任务不符；文件名不能证明相关。', goalExcerpt: '核对AI项目资料', citations: [bad] }],
      links: [{ linkId: input.sourceLinks[0].id, reason: '这份已保存来源与客户项目资料的证据记录有关，可继续查原文。', citations: [good] }] };
  } };
  const before = await service.state(db, { notebookId: nb.id });
  assert(before.needsAudit);
  const jobs = require('../src/main/jobs/job-store');
  const { job } = await jobs.enqueue({ tenant: db.tenant, channel: 'v2:runMaterialIntakeAudit', payload: { notebookId: nb.id } });
  await jobs.cancel(job.id, db.tenant);
  await db.createArtifact({ notebookId: nb.id, type: service.REPORT, stage: 'material',
    content: { auditKey: before.auditKey, state: 'running' }, metadata: { jobId: job.id } });
  const interrupted = await service.state(db, { notebookId: nb.id });
  assert.equal(interrupted.report.state, 'failed');
  assert.equal(interrupted.report.jobId, job.id);
  await Promise.all([service.run(db, { notebookId: nb.id, auditKey: before.auditKey }, client), service.run(db, { notebookId: nb.id, auditKey: before.auditKey }, client)]);
  assert.equal(calls, 0, 'terminal jobs with a running report require an explicit retry');
  await Promise.all([service.run(db, { notebookId: nb.id, auditKey: before.auditKey, retry: true }, client), service.run(db, { notebookId: nb.id, auditKey: before.auditKey, retry: true }, client)]);
  const complete = await service.state(db, { notebookId: nb.id });
  assert.equal(complete.report.state, 'complete'); assert.equal(complete.report.irrelevant[0].materialId, 'irrelevant');
  assert(complete.report.irrelevant[0].citations[0].excerpt.includes('煎鱼'));
  assert(complete.report.duplicates.length); assert.equal(complete.search.publicSearchExecuted, false);
  assert(complete.report.conflicts.some(item => item.question.includes('120分钟')));
  assert(service.sourceLinks(pool).some(item => item.status === 'declared-original-not-read-not-verified'));
  assert.equal(complete.report.links[0].status, 'read-extracted-text-not-verified'); assert.equal(complete.report.links[0].verified, false);
  const count = calls;
  const conflictIndex = complete.report.conflicts.findIndex(item => item.question.includes('120分钟'));
  const selected = await service.decide(db, { notebookId: nb.id, reportId: complete.reportId,
    action: 'choose-conflict-source', conflictIndex, materialId: 'relevant' });
  assert.equal(selected.report.conflictSelections[conflictIndex], 'relevant');
  assert.equal(selected.auditKey, before.auditKey);
  assert.equal(calls, count);
  const choices = (await db.getNotebookById(nb.id)).courseMaterials.find(item => item.id === 'relevant').teachingConflictChoices;
  assert(Object.values(choices)[0].refs[0].chunkHash);
  await assert.rejects(service.decide(db, { notebookId: nb.id, reportId: complete.reportId,
    action: 'choose-conflict-source', conflictIndex, materialId: 'failed' }), { code: 'BAD_CONFLICT_SELECTION' });
  await service.run(db, { notebookId: nb.id, auditKey: before.auditKey }, client);
  await service.state(db, { notebookId: nb.id });
  assert.equal(calls, count, 'refresh and concurrent first audit never duplicate model charges');
  const excluded = await service.decide(db, { notebookId: nb.id, reportId: complete.reportId, materialId: 'irrelevant', action: 'exclude' });
  assert.equal(excluded.auditKey, before.auditKey); assert.equal(excluded.needsAudit, false);
  const after = (await db.getNotebookById(nb.id)).courseMaterials;
  assert.equal(after.length, pool.length); assert.deepEqual(after.map(item => item.text), pool.map(item => item.text));
  const library = require('../src/main/services/material-library.service');
  assert(!library.selectForPurpose(after, ['content']).some(item => item.id === 'irrelevant'));
  assert(!library.selectForPurpose(after, []).some(item => item.id === 'irrelevant'));
  assert(!library.auditLibrary(after).untagged.includes('必备课程资料.md'), 'excluded material does not become another teacher tagging warning');
  await service.decide(db, { notebookId: nb.id, reportId: complete.reportId, materialId: 'irrelevant', action: 'restore' });
  assert(library.selectForPurpose((await db.getNotebookById(nb.id)).courseMaterials, ['content']).some(item => item.id === 'irrelevant'));
  assert.equal(calls, count, 'teacher exclusion/restoration does not trigger a new paid audit');
  await assert.rejects(service.decide(db, { notebookId: nb.id, reportId: complete.reportId, materialId: 'failed', action: 'exclude' }), { code: 'DECISION_NOT_PROPOSED' });
  await assert.rejects(service.state(other, { notebookId: nb.id }), { code: 'NOT_FOUND' });
  const ctx = understanding.prepare(await db.getNotebookById(nb.id), { materialIds: pool.map(item => item.id), expectedFingerprint: writes.fingerprint((await db.getNotebookById(nb.id)).courseMaterials), request: 'test' }, []);
  assert.throws(() => service.validate({ existing: [], missing: [], irrelevant: [{ materialId: 'relevant', reason: '仅因文件名而排除', goalExcerpt: '客户经理', citations: [] }], links: [] }, ctx, complete.goal, []), { code: 'AUDIT_EVIDENCE_INVALID' });
  assert.throws(() => service.validate({ existing: [], missing: [], irrelevant: [], links: [{ linkId: 'invented-link', reason: '模型编造链接', citations: [ctx.selected[0].chunks[0]] }] }, ctx, complete.goal, []), { code: 'AUDIT_LINK_INVALID' });
  const latest = await db.getNotebookById(nb.id); await db.updateNotebook(nb.id, { courseMaterials: [...latest.courseMaterials, { id: 'new', fileName: '新资料.md', text: '新材料正文', tags: ['example'] }] });
  const changed = await service.state(db, { notebookId: nb.id }); assert(changed.needsAudit); assert.notEqual(changed.auditKey, complete.auditKey);
  await assert.rejects(service.decide(db, { notebookId: nb.id, reportId: complete.reportId, materialId: 'irrelevant', action: 'exclude' }), { code: 'AUDIT_SOURCE_CHANGED' });
  console.log('PASS real PG first intake audit: one core goal question, no model/no paid task, once-per-goal/source concurrent cache, full native indexing, evidence-backed relevance not filenames, distinct parse/original/missing issues, saved link truth, explicit reversible exclusion, originals retained, new-source re-audit and tenant/version guards. Mock model only.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
