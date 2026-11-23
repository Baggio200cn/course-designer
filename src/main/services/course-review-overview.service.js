'use strict';
// Read-only projection. This is a work queue, never a quality/publishing gate.
const { STAGE_REQUIREMENTS, isArtifactConfirmed } = require('../v2/contracts');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const { TYPES, version } = require('./artifact-revision.service');
const { auditSnapshot } = require('./lecture-lineage.service');
const productLineage = require('./product-lineage.service');
const names = { schedule: '教学进度表', design: '教学设计', ppt: '课件', lecture: '讲稿', quiz: '测验', homework: '作业', video: '微课片头', report: '教学实施报告' };
const perLesson = ['design', 'ppt', 'lecture', 'quiz', 'homework', 'video'];
const positive = n => Number.isSafeInteger(n) && n > 0;
function latest(artifacts, stage, lessonNumber) {
  return artifacts.filter(a => a.stage === stage && a.type === TYPES[stage] && a.status !== 'deleted' &&
    (!perLesson.includes(stage) || getArtifactLessonNumber(a) === lessonNumber))
    .sort((a, b) => (Date.parse(b.createdAt || b.updatedAt) || 0) - (Date.parse(a.createdAt || a.updatedAt) || 0) || Number(b.id) - Number(a.id))[0];
}
function state(a) {
  return !a ? 'missing' : a.dirty ? 'dirty' : a.metadata?.autoPath && a.metadata.autoPath.reviewed !== true ? 'human-review' : isArtifactConfirmed(a) ? 'confirmed' : 'draft';
}
function project(notebook, artifacts, workflow, tenant) {
  const schedule = latest(artifacts, 'schedule');
  const rows = Array.isArray(schedule?.content?.schedule) ? schedule.content.schedule : [];
  const planned = new Map(rows.map(r => [Number(r.session || r.lessonNumber), r]).filter(([n]) => positive(n)));
  const numbers = [...new Set([...planned.keys(), ...artifacts.filter(a => perLesson.includes(a.stage) && a.type === TYPES[a.stage] && a.status !== 'deleted').map(getArtifactLessonNumber).filter(positive)])].sort((a, b) => a - b);
  const lineage = new Map(auditSnapshot(notebook, artifacts, workflow).items.map(x => [x.lessonNumber, x]));
  function item(stage, ln = 0) {
    const a = latest(artifacts, stage, ln), issues = [];
    if (a?.dirty) issues.push(String(a.dirtyReason || '上游已修改，请重新审阅。'));
    if (state(a) === 'human-review') issues.push('自动生成记录尚未经过教师复核。');
    // Report-wide completeness is shown by the lesson matrix, not invented as
    // a replacement for the existing report gate.
    if (perLesson.includes(stage)) for (const req of STAGE_REQUIREMENTS[stage] || []) {
      const dep = latest(artifacts, req.stage, ln);
      if (!dep || !isArtifactConfirmed(dep) || dep.dirty || state(dep) === 'human-review') issues.push(`${names[req.stage]}${req.stage === 'schedule' ? '' : `（第${ln}节）`}待完成或复核。`);
      if (req.stage === 'schedule' && !planned.has(ln)) issues.push('当前教学进度表中没有这一课次，请核对课次关联。');
    }
    const receipt = stage === 'lecture' ? lineage.get(ln) : null;
    // Never attach a receipt from another version selected by a legacy reader.
    const sameReceipt = receipt && Number(receipt.artifactId) === Number(a?.id);
    const productBasis = a && productLineage.supportedStages.includes(stage) && (stage !== 'design' || a.content?.generationLineage)
      ? productLineage.audit({ tenant, notebook, artifact: a, artifacts, stage, lessonNumber: ln }) : null;
    const basisState = !a ? 'not-generated' : productBasis ? productBasis.state
      : stage !== 'lecture' ? 'not-tracked' : sameReceipt ? receipt.state : 'unknown';
    if (sameReceipt) issues.push(...receipt.reasons);
    if (a && stage === 'lecture' && !sameReceipt) issues.push('当前讲稿的生成依据记录待核对。');
    if (sameReceipt && receipt.rulesState === 'unknown') issues.push('这份讲稿没有可核验的规则版本记录。');
    if (productBasis?.state === 'unknown') issues.push(stage === 'design' ? '本节教学设计的生成依据尚未完整记录。' : '部分页面或题目缺少可核验的生成依据。');
    for (const unit of productBasis?.units || []) if (unit.state === 'changed') {
      issues.push(unit.label + '的已记录生成依据已变化，请复核。');
    }
    return { stage, name: names[stage], lessonNumber: ln, artifactId: a?.id || null, revision: a ? version(a) : null, state: state(a), basisState,
      ...(productBasis ? { sourceUnits: productBasis.units } : {}),
      issues: [...new Set(issues)], needsAttention: state(a) !== 'confirmed' || issues.length > 0 };
  }
  const lessons = numbers.map(lessonNumber => ({ lessonNumber, topic: planned.get(lessonNumber)?.topic || planned.get(lessonNumber)?.chapterTitle || '',
    inSchedule: planned.has(lessonNumber), items: perLesson.map(s => item(s, lessonNumber)) }));
  const course = ['schedule', 'report'].map(s => item(s));
  // Dependency impact is a read-only explanation, not evidence that a saved
  // downstream artifact is wrong. Preserve its confirmation and provenance.
  const nodeKey = (stage, ln) => `${stage}:${perLesson.includes(stage) ? ln : 0}`;
  const nodes = new Map([...course, ...lessons.flatMap(l => l.items)].map(i => [nodeKey(i.stage, i.lessonNumber), i]));
  const ownReasons = new Map([...nodes].map(([key, i]) => [key, [
    ...(i.state === 'confirmed' ? [] : [{ kind: 'review', reason: ({ missing: '尚未生成', draft: '尚未确认', dirty: '上游修改后待复核', 'human-review': '自动生成后待教师复核' })[i.state] }]),
    ...(i.basisState === 'changed' ? [{ kind: 'changed', reason: '已记录的生成依据发生变化' }] : []),
    ...(i.basisState === 'unknown' ? [{ kind: 'unknown', reason: '生成依据记录不完整，需核对' }] : []),
    ...(i.stage === 'design' && !planned.has(i.lessonNumber) ? [{ kind: 'review', reason: '当前进度表未包含此课次' }] : [])
  ]]));
  for (const target of nodes.values()) {
    const impacts = new Map();
    const queue = [{ node: target, path: [target.name] }], visited = new Set([nodeKey(target.stage, target.lessonNumber)]);
    while (queue.length) {
      const { node, path } = queue.shift();
      for (const req of STAGE_REQUIREMENTS[node.stage] || []) {
        // Report overview summarizes every visible lesson; it does not replace
        // the existing report gate or interpret scope as a new requirement.
        const lessonNumbers = node.stage === 'report' && perLesson.includes(req.stage) ? numbers : [node.lessonNumber];
        for (const ln of lessonNumbers) {
          const key = nodeKey(req.stage, ln), upstream = nodes.get(key);
          if (!upstream || visited.has(key)) continue;
          visited.add(key);
          const nextPath = [upstream.name, ...path];
          for (const issue of ownReasons.get(key) || []) impacts.set(`${key}:${issue.kind}`, {
            stage: upstream.stage, name: upstream.name, lessonNumber: upstream.lessonNumber,
            artifactId: upstream.artifactId, ...issue, path: nextPath
          });
          queue.push({ node: upstream, path: nextPath });
        }
      }
    }
    target.dependencyImpacts = [...impacts.values()];
    target.needsAttention ||= target.dependencyImpacts.length > 0;
  }
  // Inventory of existing saved records, not a shared school library or an
  // immutable revision archive. Never send arbitrary metadata/secrets here.
  const saved = artifacts.filter(a => TYPES[a.stage] && a.type === TYPES[a.stage] && a.status !== 'deleted')
    .sort((a, b) => (Date.parse(b.updatedAt || b.createdAt) || 0) - (Date.parse(a.updatedAt || a.createdAt) || 0) || Number(b.id) - Number(a.id));
  const inventory = saved.slice(0, 200).map(a => {
    const ln = perLesson.includes(a.stage) ? getArtifactLessonNumber(a) : 0;
    const bound = !perLesson.includes(a.stage) || positive(ln);
    const current = bound && Number(latest(artifacts, a.stage, ln)?.id) === Number(a.id);
    const status = current ? item(a.stage, ln) : null;
    return { artifactId: a.id, name: names[a.stage], stage: a.stage, lessonNumber: positive(ln) ? ln : 0,
      bound, current, state: state(a), savedAt: a.updatedAt || a.createdAt || null, fingerprint: version(a),
      basisState: status?.basisState || 'unknown', issues: status?.issues || [], dependencyImpacts: status?.dependencyImpacts || [],
      canOpen: Boolean(current), access: 'course-only' };
  });
  return { notebookId: Number(notebook.id), name: notebook.name, observedAt: new Date().toISOString(), mode: 'read-only', course, lessons,
    inventory, inventoryTotal: saved.length, reusePreview: require('./teaching-reuse-preview.service').preview(notebook, artifacts),
    unboundCount: artifacts.filter(a => perLesson.includes(a.stage) && a.type === TYPES[a.stage] && a.status !== 'deleted' && !positive(getArtifactLessonNumber(a))).length,
    note: '状态来自已保存记录。已确认只表示老师已确认该成果，独立质量验收另有结论。课件、测验和作业展示有记录的生成输入及变化。测验页码是模型给出的定位候选，来源记录仍需教学核对。' };
}
async function overview(db, notebookId) {
  if (!positive(notebookId)) throw Object.assign(new Error('课程编号无效。'), { code: 'BAD_ARGS' });
  const book = await db.getNotebookById(notebookId);
  if (!book) throw Object.assign(new Error('课程不存在或无权访问。'), { code: 'NOT_FOUND' });
  const artifacts = await db.listArtifacts({ notebookId });
  const workflow = await db.getWorkflowState(notebookId);
  return project(book, artifacts, workflow, db.tenant);
}
module.exports = { overview, project };
