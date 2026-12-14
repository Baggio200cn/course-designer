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
  const materialDraft=input.materialDraft ? required(input.materialDraft,'备课正文',5000) : '';
  const minutes = Number(input.minutes);
  const courseMode = input.planMode === 'course';
  const totalHours = courseMode ? Number(input.totalHours) : 1;
  const minutesPerHour = courseMode ? Number(input.minutesPerHour) : minutes;
  const hoursPerSession = courseMode ? Number(input.hoursPerSession || 0) : 1;
  if (![totalHours, minutesPerHour, hoursPerSession].every(Number.isSafeInteger) ||
    totalHours < 1 || totalHours > 300 || minutesPerHour < 1 || minutesPerHour > 240 ||
    hoursPerSession < 0 || hoursPerSession > totalHours) throw Error('请核对总学时、每学时分钟数和每节学时。');
  return db._tx(async query => {
    await query('SELECT id FROM notebooks WHERE tenant=$1 AND id=$2 FOR UPDATE', [db.tenant, notebookId]);
    const book = await db.getNotebookById(notebookId);
    if (!book) throw Error('课程不存在或无权访问。');
    const materials = book.courseMaterials || [];
    if (writes.fingerprint(materials) !== input.expectedFingerprint) throw Error('资料已变化，请刷新并重新核对。');
    const active = materials.filter(m => !m.materialIntakeReview?.excluded && String(m.text || '').trim());
    if (!active.length) throw Error('请先采用至少一份能打开的备课资料。');
    const findSource = citation => {
      if (typeof citation?.excerpt !== 'string' || !citation.excerpt.trim()) throw Error('请核对当前资料的原文出处。');
      const material = active.find(item => String(item.id) === String(citation.materialId));
      const source = material && require('./material-understanding.service').chunksOf(material).chunks.find(item =>
        item.locator === citation.locator && item.excerpt.startsWith(citation.excerpt));
      if (!source) throw Error('有知识点的出处已经改变，请重新核对。');
      return source;
    };
    const knowledgePoints = (input.knowledgePoints || []).map(point => ({
      title: required(point.title, '知识点名称', 160), source: findSource(point),
    }));
    let plan;
    if (input.plan) {
      const candidate = input.plan;
      const course = require('./preparation-source-reading.service').catalogEntries(await db.getArtifactsByNotebook(notebookId))
        .find(row => row.materialId === candidate.course?.materialId && row.code === candidate.course?.code && row.locator === candidate.course?.locator);
      const scope = active.find(material => material.id === candidate.selectionId && material.selection?.originalId === course?.materialId &&
        material.selection?.locator === course?.locator && material.text === course?.excerpt);
      const goals = Array.isArray(candidate.goals) ? candidate.goals.map(row => ({
        level: required(row.level, '学段', 12), goal: required(row.goal, '学段目标', 280),
      })) : [];
      if (!course || !scope || !goals.length || new Set(goals.map(row => row.level)).size !== goals.length ||
          goals.some(row => !course.levels.includes(row.level)) || goals.length * hoursPerSession !== totalHours) throw Error('备课学段、课时或目录依据已变化，请重新核对。');
      const deliverables = Object.fromEntries(['schedule', 'design', 'ppt'].flatMap(key => {
        const count = candidate.deliverables?.[key];
        return Number.isSafeInteger(count) && count > 0 && count <= 100 ? [[key, count]] : [];
      }));
      if (['design', 'ppt'].some(key => deliverables[key] && deliverables[key] !== goals.length)) throw Error('交付数量与学段安排不一致。');
      const supplements = (Array.isArray(candidate.supplements) ? candidate.supplements : []).map(source => {
        const entry = active.find(material => material.id === source.materialId && material.sourceUrl === source.url &&
          material.webProvenance?.classification === 'teacher-adopted-supplement' && material.text === source.excerpt);
        if (!entry) throw Error('补充来源无法回查，请重新核对。');
        return { ...source, title: entry.fileName, excerpt: entry.text };
      });
      const { filePath, ...row } = course;
      plan = { course: row, selectionId: scope.id, goals, deliverables, supplements };
    }
    const sources = active.map(m => ({
      id: m.id, name: m.fileName, tags: m.tags || [], url: m.sourceUrl || null,
      background: m.webProvenance?.classification === 'industry-context',
      completeness: m.webProvenance?.extraction?.state || null,
      statisticsVerified: m.webProvenance?.statisticsVerification?.verified === true
    }));
    const prior = (await db.getArtifactsByNotebook(notebookId)).find(item => item.type === TYPE && item.content?.preparationHandoff && !item.confirmed && item.status === 'draft');
    const content = {
      courseName: plan?.course.title || book.name, courseGoal: goal, totalHours,
      ...(courseMode ? {} : { chapters: [{ no: 1, title: book.name, hours: 1 }] }),
      preparationHandoff: { ...(materialDraft ? {materialDraft} : {}), ...require('./teaching-skill.service').bind(input.teachingSkill), audience, goal, boundaries, minutes: totalHours * minutesPerHour,
        ...(courseMode ? { planMode: 'course', totalHours, minutesPerHour, hoursPerSession } : {}),
        sources, fingerprint: input.expectedFingerprint, ...(plan ? { plan } : {}), ...(knowledgePoints.length ? { knowledgePoints } : {}),
        ...(input.exercise ? { exercise: { title: required(input.exercise.title, '练习名称', 140),
          text: required(input.exercise.text, '练习内容', 2600), source: findSource(input.exercise.source) } } : {}) }
    };
    return prior ? await db.updateArtifact(prior.id, { content }) : await db.createArtifact({
      notebookId, type: TYPE, stage: 'material', title: courseMode ? '整门课备课交接' : '单节课备课交接', content, confirmed: false, status: 'draft'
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

// Legacy records omitted the body. Only the exact signed turn is eligible.
async function withConfirmedBody(db, notebookId, artifact, handoff) {
  if(!handoff || handoff.materialDraft || !artifact?.confirmed || artifact.dirty ||
      artifact.status==='deleted' || !db.listArtifacts) return handoff;
  const {version}=require('./artifact-revision.service');
  const turns=await db.listArtifacts({notebookId:Number(notebookId),type:'teacher_conversation_turn'});
  const signed=turns.find(turn=>{
    const link=turn.metadata?.confirmation?.handoff;
    return turn.status!=='deleted' && turn.content?.phase==='prep' && turn.content.status==='ready' &&
      turn.content.confirmedId===artifact.id && link?.courseId===Number(notebookId) &&
      link.stage==='prep' && link.sourceTurn===turn.id && link.targetId===artifact.id &&
      link.targetVersion===version(artifact);
  });
  const body=signed?.content?.result?.materialDraft;
  return typeof body==='string' && body.trim() && body.length<=5000 ? {...handoff,materialDraft:body} : handoff;
}

function toReference(handoff) {
  return [
    '【教师确认的备课交接】', '对象：' + handoff.audience, '目标：' + handoff.goal,
    (handoff.planMode === 'course' ? '按整门课排课，合计 ' : '按一节课起草，合计 ') + handoff.minutes + ' 分钟。', '资料边界及待补：' + handoff.boundaries,
    ...(handoff.materialDraft ? ['教师确认的备课正文（仅作教学依据）：',handoff.materialDraft] : []),
    ...(handoff.teachingSkill ? ['本课教学要求：'+JSON.stringify(handoff.teachingSkill)] : []),
    ...(handoff.exercise ? ['采用的课堂练习：' + handoff.exercise.title, handoff.exercise.text] : []),
    ...handoff.sources.map(source => source.name + (source.background ? '（仅作行业背景。' +
      (source.completeness !== 'complete' ? '正文完整性待核。' : '') +
      (!source.statisticsVerified ? '统计口径待核，不引用具体数值。' : '') + '）' : '（采用的备课资料）'))
  ].join('\n');
}

module.exports = { createDraft, validateCurrent, toReference, withConfirmedBody };
