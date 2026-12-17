'use strict';
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const revision = require('./artifact-revision.service');
const { fingerprint } = require('./course-material-write.service');
const { getArtifactLessonNumber } = require('../v2/artifact-lesson');
const { upstreamStages } = require('../v2/stage-graph');
const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');

function basis({notebook,artifacts}, scope) {
  const types = new Set([...upstreamStages(scope.stage).map(s=>revision.TYPES[s]),'course_context']);
  const latest = new Map();
  for (const item of artifacts) {
    if (!types.has(item.type) || item.status==='deleted') continue;
    const n = getArtifactLessonNumber(item);
    if (scope.stage!=='report' && scope.stage!=='schedule' && n && n!==Number(scope.lessonNumber)) continue;
    const key = item.type+'#'+(n||0);
    const prev = latest.get(key);
    if (!prev || String(item.updatedAt||item.createdAt||'')>String(prev.updatedAt||prev.createdAt||'') ||
        (item.updatedAt===prev.updatedAt && Number(item.id)>Number(prev.id))) latest.set(key,item);
  }
  return hash([scope.notebookId,scope.stage,scope.lessonNumber,fingerprint(notebook.courseMaterials||[]),
    Array.from(latest,([k,a])=>[k,revision.version(a)]).sort()]);
}

function assertBasis(state,p) {
  if (p.basis && p.basis!==basis(state,p)) throw Error('本轮依据有变化，请刷新后核对差异。');
}

function operation(p,changes) {
  if (!p.operationId) return null;
  if (!/^[a-z0-9_-]{8,100}$/i.test(p.operationId)) throw Error('操作编号无效');
  return {id:p.operationId, request:hash([p.notebookId,p.artifactId,p.version,p.basis,p.stage,p.lessonNumber,...(p.offer?[p.offer.scope]:[]),
    changes.map(({path,text})=>[path,text])])};
}

function verified(a, expected, sourceVersion) {
  if (!a || revision.version(a)===sourceVersion || a.confirmed || !isDeepStrictEqual(a.content,expected))
    throw Error('未能核对写入后的完整草稿，请刷新查看当前版本，勿重复提交。');
  return {verified:true,artifactId:a.id,version:revision.version(a),sourceVersion};
}

function replay(a,op,p) {
  const prior=a.metadata?.teacherWrite;
  if (!op || !prior || prior.id!==op.id) return null;
  if (op.request!==prior.request || prior.contentHash!==hash(a.content) || Number(a.id)!==Number(p.artifactId))
    throw Error('该操作对应的内容已变化，请刷新后核对。');
  return {saved:true,replayed:true,receipt:verified(a,a.content,p.version),message:'已核对此前保存的草稿，未重复写入。'};
}
// Keep the write + re-read inside the same transaction. Desktop JSON calls share a queue.
const queues=new WeakMap();
async function serialize(db,notebookId,work) {
  const id=Number(notebookId);
  if(!Number.isSafeInteger(id)||id<=0)throw Error('请选择课程。');
  if(db.kind==='pg')return require('./course-material-write.service').withNotebookLock(db,id,work);
  let byCourse=queues.get(db);
  if(!byCourse){byCourse=new Map();queues.set(db,byCourse);}
  const done=(byCourse.get(id)||Promise.resolve()).catch(()=>{}).then(work);
  byCourse.set(id,done);
  try{return await done;}finally{if(byCourse.get(id)===done)byCourse.delete(id);}
}
module.exports={serialize,basis,assertBasis,operation,verified,replay,hash};
