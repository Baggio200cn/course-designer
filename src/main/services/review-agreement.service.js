'use strict';
// Scope and freshness checks supplement the caller's tenant-bound DB. No token grants a write.
const {randomUUID}=require('node:crypto');
const {hash}=require('./teacher-execution.service');
const DISCUSSION='teacher_assistant_discussion';
const {explicitRead,shortApproval}=require('../../shared/teacher-turn-policy');
function room(p){
  return [Number(p.notebookId),p.stage,Number(p.lessonNumber)||0,Number(p.pageNumber)||0];
}
function keep(text){
  return String(text||'').split(/[，,。；;\n]/).map(s=>s.trim()).filter(s=>/保持原样|照旧|原封不动|只供参考|仅作参考|别改|保留|不变|不动|别动|不要动|先别|维持|不得|不要|不改|必须|不超过|不低于|禁止/.test(s));
}
function makeAgreement(p,request,reply,key){
  const target=hash(p.reviewTarget||null);
  const constraints=keep(request);
  const plan=hash([room(p),target,key,request,reply,constraints]);
  return {id:randomUUID(),target,plan,key,keep:constraints};
}
async function verify(db,p,key){
  const a=p.agreement;
  if(!a)return; // Old clients still have upstream and artifact compare-and-set checks.
  const rows=await db.listArtifacts({notebookId:Number(p.notebookId),type:DISCUSSION});
  const latest=rows.filter(x=>x.status!=='deleted' && (x.content?.kind==='edit'||x.content?.researchDecision==='pause') &&
    x.content.stage===p.stage && (x.content.lessonNumber||null)===(Number(p.lessonNumber)||null) &&
    (x.content.pageNumber||null)===(Number(p.pageNumber)||null))
    .sort((x,y)=>String(y.createdAt||'').localeCompare(String(x.createdAt||''))||Number(y.id)-Number(x.id))[0]?.content;
  const saved=latest?.handoff?.agreement;
  if(!saved || hash(saved.keep)!==hash(a.keep)||saved.id!==a.id || saved.plan!==a.plan || saved.key!==key ||
     saved.target!==hash(p.reviewTarget||null) || latest.teacher!==p.originalInstruction || latest.assistant!==p.summary ||
     saved.plan!==hash([room(p),saved.target,key,latest.teacher,latest.assistant,keep(latest.teacher)]))
    throw Error('方案、保留项或课程版本已变化，请核对本轮理解。');
}
function describe(phase,key,records,{request,kind,reply,limit,agreement}){
  const unresolved=kind==='clarify'?[reply]:[];
  return {key,stage:phase,keep:keep(request),pending:unresolved,
    sources:records.map(({id,version,keep,requirementsRevision})=>({id,version,keep,...(requirementsRevision?{requirementsRevision}:{})})),agreement,
    budget:{outputLimit:limit,remainingCost:null,paidAuthorization:false},
    next_steps:kind==='edit'?'等待教师同意本轮方案':kind==='clarify'?'等待教师补充':'只读讨论结束'};
}
function offer(p,changes){
  const scope=hash([room(p),Number(p.artifactId),p.version,p.basis||null,p.instruction,keep(p.instruction)]);
  return {scope,items:changes.map(({path,text})=>hash([scope,path,text]))};
}
function checkOffer(p,changes){
  if(!p.offer&&!p.generated)return; // Explicit manual edits remain available.
  const expected=offer(p,changes);
  if(p.accepted!==true||!p.basis||!p.operationId||explicitRead(p.instruction)||!p.instruction||
     p.offer?.scope!==expected.scope||!Array.isArray(p.offer?.items)||
     !expected.items.every(key=>p.offer.items.includes(key)))throw Error('候选与已审核的范围或文字不符，请重新预览后采用。');
}
module.exports={explicitRead,shortApproval,makeAgreement,verify,describe,keep,offer,checkOffer};
