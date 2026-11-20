'use strict';

const writes = require('./course-material-write.service');
const TYPE = 'course_context';

function required(value, name, limit) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > limit) throw Error(name + '不能为空，且最多' + limit + '字。');
  return text;
}

async function createDraft(db, notebookId, input) {
  if (!Number.isSafeInteger(notebookId) || notebookId <= 0) throw Error('课程编号无效。');
  const audience = required(input.audience, '适用对象', 300);
  const goal = required(input.goal, '课程目标', 2000);
  const boundaries = required(input.boundaries, '资料边界与待补项', 2000);
  const minutes = Number(input.minutes);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) throw Error('分享课时长须为 1–240 分钟。');
  return db._tx(async query => {
    await query('SELECT id FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [db.tenant, notebookId]);
    const book = await db.getNotebookById(notebookId);
    if (!book) throw Error('课程不存在或无权访问。');
    const materials = book.courseMaterials || [];
    if (writes.fingerprint(materials) !== input.expectedFingerprint) throw Error('资料已变化，请刷新并重新核对。');
    const active = materials.filter(m => !m.materialIntakeReview?.excluded && String(m.text || '').trim());
    if (!active.length) throw Error('请先采用至少一份能打开的备课资料。');
    const sources = active.map(m => ({
      id: m.id, name: m.fileName, tags: m.tags || [], url: m.sourceUrl || null,
      background: m.webProvenance?.classification === 'industry-context',
      completeness: m.webProvenance?.extraction?.state || null,
      statisticsVerified: m.webProvenance?.statisticsVerification?.verified === true
    }));
    const prior = (await db.getArtifactsByNotebook(notebookId)).find(item => item.type === TYPE && item.content?.preparationHandoff && !item.confirmed && item.status === 'draft');
    const content = {
      courseName: book.name, courseGoal: goal, totalHours: 1,
      chapters: [{ no: 1, title: book.name, hours: 1 }],
      preparationHandoff: { audience, goal, boundaries, minutes, sources, fingerprint: input.expectedFingerprint }
    };
    return prior ? await db.updateArtifact(prior.id, { content }) : await db.createArtifact({
      notebookId, type: TYPE, stage: 'material', title: '单节课备课交接', content, confirmed: false, status: 'draft'
    });
  });
}

function validateCurrent(artifact, book) {
  const handoff = artifact?.content?.preparationHandoff;
  if (handoff && handoff.fingerprint !== writes.fingerprint(book.courseMaterials || [])) {
    throw Error('备课资料已变化，请回到备课空间重新确认交接。');
  }
  return handoff || null;
}

function toReference(handoff) {
  return [
    '【教师确认的单节课备课交接】', '对象：' + handoff.audience, '目标：' + handoff.goal,
    '按一节课起草，合计 ' + handoff.minutes + ' 分钟。', '资料边界及待补：' + handoff.boundaries,
    ...handoff.sources.map(source => source.name + (source.background ? '（仅作行业背景。' +
      (source.completeness !== 'complete' ? '正文完整性待核。' : '') +
      (!source.statisticsVerified ? '统计口径待核，不引用具体数值。' : '') + '）' : '（采用的备课资料）'))
  ].join('\n');
}

module.exports = { createDraft, validateCurrent, toReference };
