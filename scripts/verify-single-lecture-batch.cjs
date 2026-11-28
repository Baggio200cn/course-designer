'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const Pg = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const batch = require('../src/main/services/lesson-material-batch.service');
const { wrapIpcMain, HANDLERS } = require('../src/main/ipc/_invoke');
async function main() {
  let modelCalls = 0;
  const provider = require('../src/main/api/provider-config');
  provider.resolveProviderConfig = async () => ({ provider: 'moma' });
  provider.createAiClientByConfig = () => ({ chatJson: async () => {
    modelCalls++;
    return '# 合成课程 · 第1节 · 固定输入\n\n## 一、固定输入\n' +
      '比较结果前，我们先固定输入，再使用相同标准核对。'.repeat(35) +
      '\n\n## 二、课堂练习\n⟦教师提示：请学生并排核对两份记录。⟧\n\n## 参考与出处\n- 固定输入 —— 第1课教材.md 第1段';
  } });
  const db = Pg.fromTenant('single-lecture-batch');
  const notebook = await db.createNotebook({ name: '合成课程', minutesPerHour: 60, courseMaterials: [{ id: 'source-1', fileName: '第1课教材.md', tags: ['content'],
    lessonScope: [1], text: '固定输入后才能比较结果。使用相同标准核对两份记录，再解释差异。' }] });
  const metadata = { lessonNumber: 1, topic: '固定输入', theoryHours: 1, practiceHours: 1 };
  await db.createArtifact({ notebookId: notebook.id, type: 'schedule_table', stage: 'schedule', confirmed: true, status: 'confirmed', content: {
    header: { totalHours: 2, minutesPerHour: 60 }, schedule: [{ session: 1, content: '固定输入', hours: 2, theoryHours: 1, practiceHours: 1, durationMinutes: 120 }],
    teachingPlan: { points: [{ id: 'p1', text: '固定输入', sourceKind: 'teacher-design' }], lessons: [{ session: 1, topic: '固定输入', minutes: 120,
      activities: [{ title: '讲解与练习', minutes: 120, pointIds: ['p1'] }] }] }
  } });
  await db.createArtifact({ notebookId: notebook.id, type: 'design_doc', stage: 'design', confirmed: true, status: 'confirmed', metadata,
    content: { lessonMeta: metadata, keyPoints: ['固定输入'], inClass: { phases: [{ phase: '讲解与练习', duration: '120 分钟' }] } } });
  await db.createArtifact({ notebookId: notebook.id, type: 'ppt_outline', stage: 'ppt', confirmed: true, status: 'confirmed', metadata,
    content: { pptPages: [{ pageNumber: 1, title: '固定输入', keyContent: ['比较前固定输入和标准'] }] } });
  const ipc = wrapIpcMain({ handle() {} });
  require('../src/main/ipc/v2/lesson.handlers').register(ipc, () => ({ db }));
  require('../src/main/ipc/v2/batch-step.handlers').register(ipc, () => ({ db }));
  const before = await batch.overview(db, notebook.id);
  const cell = before[0].cells.find(item => item.stage === 'lecture');
  assert.equal(cell.state, 'ready', JSON.stringify(cell));
  const payload = { notebookId: notebook.id, items: batch.select(before, [cell]) };
  const job = { id: 919, checkpoint: {}, async setCheckpoint(value) { this.checkpoint = structuredClone(value); }, async setProgress(value) { this.progress = structuredClone(value); } };
  const generated = await batch.run(db, { __job: job }, payload, async () => {});
  assert.equal(generated.data.cells['1:lecture'].state, 'draft', JSON.stringify(generated));
  assert.equal(modelCalls, 1);
  const artifacts = await db.listArtifacts({ notebookId: notebook.id });
  const lectures = artifacts.filter(item => item.type === 'lecture_final');
  assert.equal(lectures.length, 1); assert.equal(lectures[0].confirmed, false); assert.equal(lectures[0].status, 'draft');
  const refreshed = await batch.overview(db, notebook.id);
  assert.equal(refreshed[0].cells.find(item => item.stage === 'lecture').state, 'draft');
  const listed = await HANDLERS.get('v2:lessonList')({}, notebook.id);
  assert.equal(listed.success, true, JSON.stringify(listed));
  const opened = await HANDLERS.get('v2:lessonGet')({}, { lessonId: lectures[0].id });
  assert.equal(opened.success, true);
  assert(opened.data.lesson.content.finalScript.includes('我们先固定输入'));
  assert.equal(opened.data.lesson.metadata.lessonNumber, 1);
  await batch.run(db, { __job: job }, payload, async () => {});
  assert.equal(modelCalls, 1, '完成后的同任务恢复不能重发模型或另建讲稿');
  assert.equal((await db.listArtifacts({ notebookId: notebook.id })).filter(item => item.type === 'lecture_final').length, 1);
  assert.throws(() => batch.select(refreshed, [cell]), /已有草稿/);
  const foreignDb = Pg.fromTenant('foreign-single-lecture');
  assert.equal(await foreignDb.getArtifactById(lectures[0].id), null);
  console.log('PASS single lecture batch: real batch+generation/get/list handlers, PGlite saved unconfirmed draft, refreshed matrix sees draft, current lesson opens full manuscript, completed job no duplicate model/write, existing draft and tenant protected. Model mocked only.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
