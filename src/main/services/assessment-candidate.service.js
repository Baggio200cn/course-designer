'use strict';
// The review id binds a proposal to this tenant's current artifact, sources and request.
// It is a freshness check, not an authorization token. The host authorizes the teacher.
const {hash,serialize}=require('./teacher-execution.service');
const {version}=require('./artifact-revision.service');
const policy=require('../../shared/teacher-turn-policy');
function fields(stage){return stage==='quiz'?'questions':'tasks';}
function binding(stage,p,changes){
  return hash([stage,Number(p.notebookId),Number(p.lessonNumber),Number(p[stage+'Id']),p.expectedRevision,p.instruction,changes]);
}
function proposal(stage,p,changes,lecture,ppt){
  const id=hash([binding(stage,p,changes),lecture&&version(lecture),ppt&&version(ppt)]);
  return {id,changes};
}
function approve(stage,p,lecture,ppt){
  const c=p.candidate;
  if(!p.accepted||p.mode!=='edit'||policy.discussionOnly(p)||!c?.id||!Array.isArray(c.changes)||!c.changes.length||
     c.id!==proposal(stage,p,c.changes,lecture,ppt).id)throw Error('题目、要求或上游依据已变化，请重新预览。');
  return c.changes;
}
function receipt(stage,p,expected){
  return {id:p.candidate.id,request:binding(stage,p,p.candidate.changes),output:hash(expected)};
}
function replay(stage,p,items){
  if(!p.candidate||p.accepted!==true||p.mode!=='edit'||policy.discussionOnly(p))return null;
  const a=items.find(r=>Number(r.id)===Number(p[stage+'Id'])&&Number(r.notebookId)===Number(p.notebookId)&&
    r.type===stage+'_set'&&r.stage===stage&&r.status!=='deleted');
  const prior=a?.metadata?.assessmentReview;
  if(!prior||prior.id!==p.candidate.id)return null;
  if(a.confirmed||a.dirty||a.status!=='draft'||prior.request!==binding(stage,p,p.candidate.changes)||
    prior.output!==hash(a.content[fields(stage)]))throw Error('已采用的草稿已有后续变化，请重新读取。');
  return {success:true,data:{version:version(a),artifactId:a.id,reply:'已核对此前采用的草稿，没有重复修改。',replayed:true}};
}
async function run(db,p,work){
  if(p.candidate||p.accepted){
    if(p.accepted!==true||!p.candidate||policy.discussionOnly(p))throw Error('仅在老师采用预览后才能写入本节草稿。');
    return serialize(db,p.notebookId,work);
  }
  return work();
}
module.exports={run,proposal,approve,receipt,replay};
