'use strict';
// Derived from an already validated, lesson-scoped blueprint. This projection
// is disposable. Only the confirmed artifact is authoritative.
const {createHash}=require('node:crypto');
const {practical,concrete}=require('./review-action.service');
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function requirement(id,detail){
  return {id,revision:digest(detail),...detail};
}
function compile(lesson,session,version){
  if(!lesson||!Number.isSafeInteger(+session)||+session<1||!version)return;
  const goals=lesson.points.map(p=>{
    const sources=[p.source,...(p.additionalSources||[])].filter(Boolean).map(s=>({
      material:s.materialId,locator:s.locator,chunk:s.chunkHash,revision:s.materialRevision,contextOnly:!!s.scopeOnly
    }));
    return requirement('goal/'+p.id,{title:p.title,objective:p.objective,practical:practical(p.objective||p.title),
      sources,...(p.preparationCitation?{preparation:{version:p.preparationCitation.version,digest:digest(p.preparationCitation.quote)}}:{}),
      ...(p.sourceKind==='teacher-design'?{teacherDesign:true}:{})});
  });
  const cases=new Map();
  const tasks=lesson.activities.map((a,i)=>{
    const ids=[];
    for(const c of a.cases||[]){
      const input={costFen:c.costFen,attempts:c.attempts,successes:c.successes};
      const id='case/'+digest(input);
      if(!cases.has(id))cases.set(id,requirement(id,input));
      ids.push(id);
    }
    const standard=[a.criteria,a.rubric,a.experiment?.acceptance].filter(v=>concrete(v));
    return requirement('task/'+session+'/'+i,{order:i+1,kind:a.kind,minutes:a.minutes,goals:a.pointIds.map(pid=>'goal/'+pid),
      work:a.evidence||'',standard,caseIds:ids,assumption:a.assumption,answer:a.teacherAnswer,
      ...(a.experiment?{procedure:{variable:a.experiment.variable,task:a.experiment.task,rule:a.experiment.rule}}:{})});
  });
  const timing={total:lesson.minutes,practice:tasks.reduce((n,a)=>a.kind==='practice'?n+a.minutes:n,0)};
  const body={session:+session,timing,goals,tasks,cases:[...cases.values()],boundaries:lesson.boundaries,skill:lesson.teachingSkill?.revision};
  return {schema:1,version,digest:digest(body),...body};
}
// The full contract remains on this side of the provider boundary. Only
// bounded teaching content is put into a conversation, never traces or IDs.
function brief(contract,limit=3000) {
  if(!contract)return;
  const {session,timing,cases,tasks,goals}=contract;
  const data={lessonNumber:session,totalMinutes:timing.total,practiceMinutes:timing.practice,
    caseCount:cases.length,activities:[],cases:[],goals:[],omitted:0};
  for(const [key,rows] of [
    ['cases',cases.map(({costFen,attempts,successes})=>({costFen,attempts,successes}))],
    ['activities',tasks.map(({order,kind,minutes,work,standard,assumption,answer,procedure})=>({
      order,kind,minutes,work,standard,assumption,hasTeacherAnswer:!!answer,procedure
    }))],
    ['goals',goals.map(({title,objective})=>({title,objective}))]
  ]){
    for(const row of rows){
      if(JSON.stringify(data).length+JSON.stringify(row).length+2>limit)data.omitted++;
      else data[key].push(row);
    }
  }
  return data;
}
function binding(artifact,lesson,session,version){
  return {artifact,version,lesson,requirements:compile(lesson,session,version)};
}
function labels(text){
  return String(text||'').normalize('NFKC').trim().replace(/\s+/gu,' ');
}
// Legacy quiz/homework records use the label, not the ID. Do not infer
// links by fuzzy topic matching or by position after a textbook change.
function link(unit,points){
  const ids=Array.isArray(unit.pointIds)?unit.pointIds:unit.pointId?[unit.pointId]:[];
  if(ids.length)return {ids:[...new Set(ids)],unknown:false};
  const entries=Array.isArray(unit.knowledgePoints)?unit.knowledgePoints:unit.knowledgePoint?[unit.knowledgePoint]:[];
  const matches=entries.map(label=>points.filter(p=>labels(label)&&labels(p.title)===labels(label)));
  return {ids:[...new Set(matches.filter(a=>a.length===1).map(a=>a[0].id))],unknown:matches.some(a=>a.length!==1)};
}
// New assessment units with a generation receipt cannot silently borrow a
// different blueprint's goal by matching its title. Legacy links remain advisory.
function applicable(unit,session,version){
  const receipt=unit.generationLineage;
  if(!receipt)return true;
  const refs=(Array.isArray(receipt.references)?receipt.references:[]).filter(r=>r?.part?.kind==='blueprint-lesson');
  return +receipt.lessonNumber===+session&&refs.length===1&&+refs[0].part.lessonNumber===+session&&
    !!version&&refs[0].part.version===version;
}
module.exports={compile,brief,binding,link,applicable};
