'use strict';
// Advisory links only. A missing link means teacher review, never automatic approval.
const {getArtifactLessonNumber} = require('../v2/artifact-lesson');
const {version} = require('./artifact-revision.service');
const {latestBlueprint} = require('./teaching-plan-contract.service');

function scopeFor(a) {
  const n=getArtifactLessonNumber(a);
  return ['schedule','report','material'].includes(a.stage) || !Number.isSafeInteger(n) || n<1 ? null : [n];
}
// These checks request a review. They cannot decide whether a student actually learned.
const requirements=require('./lesson-requirements.service');
const {concrete,observable,practical}=require('./review-action.service');
function assignedWork(unit,key){
  if(key==='questions'&&/^(?:single|multi(?:ple)?|(?:true_?)?false|choice|judg(?:e|ment)?|选择|判断|单选|多选)$/i.test(unit.type||unit.kind))return false;
  const task=[unit.instruction,unit.prompt,unit.text,unit.requirement,unit.description,unit.task,unit.question,unit.stem,unit.deliverable,unit.deliverables]
    .filter(v=>typeof v==='string').join('。');
  if(!task||/只(?:做|答|需|看)|仅(?:需|看|观看|回答)|不要求(?:实际)?操作|无需提交/.test(task)&&!/但|然而|另须|还须|另外/.test(task))return false;
  return observable(task);
}
// Ignore superseded assessments. A newer unconfirmed copy requires review;
// an old confirmed task cannot by itself fill the gap in a newer one.
function activeDocuments(documents,session){
  const reviewable=documents.filter(d=>d.status!=='deleted'&&getArtifactLessonNumber(d)===Number(session));
  const latest=new Map();
  for(const d of reviewable){
    if(!['quiz_set','homework_set'].includes(d.type))continue;
    const prev=latest.get(d.type);
    const at=x=>String(x.updatedAt||x.createdAt||'');
    if(!prev||at(d)>at(prev)||at(d)===at(prev)&&Number(d.id)>Number(prev.id))latest.set(d.type,d);
  }
  return reviewable.filter(d=>!latest.has(d.type)||latest.get(d.type)===d);
}
function align(plan, lesson, documents=[],sourceVersion) {
  const links=[], unknown=[], issues=[];
  const sources=[],targets=[],tasks=[],fulfilment=[];
  const edge=(from,to)=>links.push([from,to]);
  const activities=lesson.activities||[];
  const expected=new Set(activities.flatMap(a=>a.pointIds||[]));
  const points=plan.lessonSourcePoints?.[lesson.session] || plan.points || [];
  for (const point of points) {
    if (!expected.has(point.id) && !(point.disposition==='required' && (plan.lessons?.length===1 || plan.lessonSourcePoints?.[lesson.session]))) continue;
    const goal='goal/'+point.id;
    const origins=[point.source,...(point.additionalSources||[])].filter(Boolean);
    if (!origins.length && !point.sourceNote) unknown.push(point.title);
    for(const source of origins) {
      if(!source.materialId || !source.chunkHash || !source.locator) unknown.push(point.title);
      else {
        const id=JSON.stringify([source.materialId,source.locator,source.chunkHash]);
        sources.push({id,goal,version:source.materialRevision||source.chunkHash});
        edge(id,goal);
      }
    }
    const work=activities.filter(a=>a.pointIds?.includes(point.id) && ['practice','review'].includes(a.kind));
    if(!work.length) issues.push(point.title+'尚无对应的练习或复核任务');
    else if(!work.some(a=>a.evidence?.trim())) issues.push(point.title+'缺少可核对的学员交付物');
    const production=practical(point.objective||point.title);
    if(production)fulfilment.push({goal,title:point.title,state:'unverified',units:[]});
    if(production && work.length && !work.some(a=>observable(a.evidence)))
      issues.push(point.title+'需要核对是否有实际操作作品或过程证据');
    for (const a of work) {
      const task='task/'+lesson.session+'/'+activities.indexOf(a);
      edge(goal,task);
      const criteria=[a.teacherAnswer,a.rubric,a.criteria,a.lab?.acceptance,a.experiment?.acceptance].some(v=>concrete(v));
      tasks.push({goal,task,minutes:a.minutes,kind:a.kind,practical:production,
        delivered:!!a.evidence?.trim(),observable:observable(a.evidence),criteria});
      if(a.evidence?.trim()) {
        edge(task,task+'/work');
        if(criteria) edge(task+'/work',task+'/criteria');
        else unknown.push(point.title+'的评价标准');
      }
    }
  }
  const assessments=[];
  for(const doc of activeDocuments(documents,lesson.session)) {
    const c=doc.content||{};
    for (const key of ['pages','pptPages','questions','assignments','tasks','shots']) {
      if(!Array.isArray(c[key]))continue;
      c[key].forEach((unit,i)=>{
        if(!unit||unit.status==='deleted')return;
        const id=doc.id+'/'+key+'/'+(i+1);
        const {ids,unknown:unresolved}=requirements.link(unit,points);
        const known=ids.filter(pid=>expected.has(pid));
        const stageName={ppt:'课件',quiz:'测验',homework:'作业',video:'视频'}[doc.stage] || '教学材料';
        let viaPage=false;
        for(const pid of known)edge('goal/'+pid,id);
        if(key==='questions' && unit?.sourcePageNumber) {
          const slides=documents.filter(a=>a.type==='ppt_outline' && a.confirmed && !a.dirty && a.status!=='deleted' && getArtifactLessonNumber(a)===Number(lesson.session));
          if(slides.length===1) {
            const deck=slides[0], list=deck.content.pptPages?'pptPages':'pages';
            const index=deck.content[list]?.findIndex((p,j)=>Number(p.pageNumber||j+1)===Number(unit.sourcePageNumber));
            if(index>=0){edge(deck.id+'/'+list+'/'+(index+1),id);viaPage=true;}
          }
        }
        const unknownSource=unresolved||(!known.length&&!viaPage)||known.length!==ids.length;
        const label=stageName+' 第'+(i+1)+'项';
        if(unknownSource)unknown.push(label+'来源');
        const unitVersion=version({id,content:unit,confirmed:doc.confirmed,dirty:doc.dirty});
        targets.push({id,label,version:unitVersion,unknown:unknownSource});
        if((doc.stage==='quiz'&&key==='questions')||(doc.stage==='homework'&&['assignments','tasks'].includes(key))){
          const trusted=!!doc.confirmed&&!doc.dirty&&!unit.dirty&&unit.confirmed!==false&&
            !/draft|edited|stale|superseded|archived|review_needed/.test(doc.status||'')&&
            requirements.applicable(unit,lesson.session,sourceVersion);
          const standard=[unit.rubric,unit.criteria,unit.evaluationCriteria].some(v=>concrete(v));
          assessments.push({id,known,unknown:!known.length||unknownSource,trusted,proof:trusted&&assignedWork(unit,key),standard});
        }
        edge(id,'package/'+lesson.session);
      });
    }
  }
  // Distinguish a plan to assess from an actual assignment. A slide or a
  // rubric alone cannot prove an opportunity for the learner to perform.
  for(const row of fulfilment){
    const linked=assessments.filter(u=>u.known.some(id=>'goal/'+id===row.goal));
    row.units=linked.filter(u=>u.trusted&&!u.unknown&&u.proof).map(u=>u.id);
    row.withCriteria=linked.filter(u=>row.units.includes(u.id)&&u.standard).map(u=>u.id);
    if(row.units.length){
      row.state='linked';
      if(!row.withCriteria.length)unknown.push(row.title+'的实作评价依据');
    }
    else if(assessments.length&&!assessments.some(u=>u.unknown)&&linked.every(u=>u.trusted))row.state='missing';
  }
  for(const pid of expected)if(!points.some(p=>p.id===pid))unknown.push('有教学活动未关联当前知识点');
  const practice=activities.filter(a=>a.kind==='practice').reduce((total,a)=>total+a.minutes,0);
  return {lesson:lesson.session,minutes:lesson.minutes,practice,links,tasks,targets,sources,fulfilment,unknown:[...new Set(unknown)],issues};
}

function impacted(graph,source) {
  const result=new Set([source]);
  for (const current of result) for(const [from,to] of graph.links) if(from===current)result.add(to);
  result.delete(source);
  return [...result];
}

function impactedUnits(graph,changedPoints) {
  const affected=new Set(changedPoints.flatMap(id=>impacted(graph,'goal/'+id)));
  return {items:graph.targets.filter(u=>affected.has(u.id)).map(({id,label,version})=>({id,label,version})),
    unknown:graph.targets.filter(u=>u.unknown).map(u=>u.label),
    packages:[...affected].filter(n=>n.startsWith('package/'))};
}
function inspect(artifacts,scope,evidence) {
  const a=latestBlueprint(artifacts);
  if(evidence.state!=='ready'||!a?.content?.teachingPlan)return {state:'待核对来源',issues:[],unknown:[]};
  const plan=a.content.teachingPlan;
  const lesson=plan.lessons.find(l=>Number(l.session)===Number(scope.lessonNumber));
  if(!lesson)return {state:'无单节映射',issues:[],unknown:[]};
  const session=Number(lesson.session);
  const prior=a.metadata?.lessonSourceReviews?.[session];
  const adjusted=prior?require('./blueprint-source-review.service').reviewedLesson(a,session).points:plan.lessonSourcePoints?.[session];
  const graph=align(adjusted?{...plan,lessonSourcePoints:{[session]:adjusted}}:plan,lesson,artifacts,evidence.version);
  const changed=prior?.changedPointIds;
  const impact=changed?.length?impactedUnits(graph,changed):null;
  return {...graph,impact,state:'待教师核对',sourceVersion:evidence.version||version(a)};
}
module.exports={practical,observable,impactedUnits,align,impacted,scopeFor,inspect};
