'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { STAGE_EXPORT } = require('./auto-archive.service');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const { isArtifactConfirmed } = require('../v2/contracts');
const { version } = require('./artifact-revision.service');
const { readLessonBlueprint } = require('./teaching-plan-contract.service');
const stages = ['design', 'ppt', 'lecture', 'quiz', 'homework'];

async function prepare(db, notebookId) {
  const nb = await db.getNotebookById(notebookId);
  if (!nb) throw Error('找不到这门课程。');
  const items = await db.listArtifacts({ notebookId });
  const blueprint = readLessonBlueprint(items, nb.courseMaterials || [], 1);
  if (!blueprint) throw Error('请先确认第一节的课程蓝图。');
  const artifacts = stages.map(stage => items.filter(item => item.stage === stage && item.type === STAGE_EXPORT[stage].type &&
    item.status !== 'deleted' && getArtifactLessonNumber(item) === 1)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0) || Number(b.id) - Number(a.id))[0]);
  const missing = stages.filter((_, index) => !isArtifactConfirmed(artifacts[index]) || artifacts[index].dirty);
  if (missing.length) throw Error('请先确认第一节的' + missing.map(stage => STAGE_EXPORT[stage].label).join('、') + '。');
  return { nb, items, artifacts, stamp: [blueprint.version, ...artifacts.map(version)].join(':') };
}

async function render(db, notebookId) {
  const initial = await prepare(db, notebookId);
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'yuke-first-lesson-'));
  const cleanup = () => fs.rm(folder, { recursive: true, force: true });
  try {
    const files = [];
    for (let index = 0; index < stages.length; index++) {
      const spec = STAGE_EXPORT[stages[index]];
      const name = spec.label + spec.ext;
      const outputPath = path.join(folder, name);
      await spec.run({ nb: initial.nb, artifact: initial.artifacts[index], items: initial.items, lessonNumber: 1, outputPath, db });
      if (!(await fs.stat(outputPath)).size) throw Error(spec.label + '导出为空，请单独重试下载。');
      files.push({ name, path: outputPath });
    }
    if ((await prepare(db, notebookId)).stamp !== initial.stamp) throw Error('导出期间已确认内容发生变化，请重新下载。');
    return { files, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

module.exports = { prepare, render };
