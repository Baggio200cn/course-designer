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
const learnerWork=require('./learner-work.service');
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
  const sources=[],targets=[],tasks=[],fulfilment=[],objectives=new Map();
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
    // All selected goals appear in the inventory, even if their modality
    // cannot be inferred. Knowledge goals need no invented practical work.
    const cognitive=/解释|了解|说明|概括|辨认|识别|描述|比较|区分|复述|列举|理解|简述|分析|说出|知道/.test(point.objective||'');
    const kind=production?'practice':cognitive?'knowledge':'uncertain';
    fulfilment.push({goal,title:point.title,kind,state:'unverified',units:[],withCriteria:[]});
    objectives.set(goal,{point,work});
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
          assessments.push({id,label,known,unknown:unknownSource||!known.length,trusted,
            task:trusted&&!unknownSource&&known.length?learnerWork.profile(unit,key):null});
        }
        edge(id,'package/'+lesson.session);
      });
    }
  }
  // Distinguish a plan to assess from an actual assignment. A slide or a
  // rubric alone cannot prove an opportunity for the learner to perform.
  for(const row of fulfilment){
    const {point,work}=objectives.get(row.goal);
    if(row.kind!=='practice'){
      row.reason=row.kind==='knowledge'?'知识目标，请核对题目与评价要求。':'目标类型待核，请核对学生要完成的任务。';
      continue;
    }
    const linked=assessments.filter(u=>u.known.some(id=>'goal/'+id===row.goal));
    const checks=linked.filter(u=>u.task).map(u=>({id:u.id,label:u.label,...learnerWork.fit(point,work,u.task)}));
    row.units=checks.filter(x=>x.state==='linked').map(x=>x.id);
    row.withCriteria=checks.filter(x=>x.state==='linked'&&x.standard&&!x.deliveryReason).map(x=>x.id);
    if(row.units.length){
      row.state='linked';
      // A matching assignment never masks a conflicting sibling. Retain
      // valid task links and report each unresolved assessment separately.
      const incomplete=checks.filter(x=>x.state==='linked'&&x.deliveryReason);
      if(incomplete.length){
        row.deliveryReason=incomplete.map(x=>x.label.replace(/ /g,'')+'：'+x.deliveryReason).join(' ');
        for(const x of incomplete)unknown.push(row.title+'的学员交付物（'+x.label+'）');
      }
      const pending=checks.filter(x=>x.state==='linked'&&!x.standard);
      if(pending.length){
        row.criteriaReason=pending.map(x=>x.label.replace(/ /g,'')+'：'+(x.reason||'未找到与本项目标和作品相符的评价要求。')).join(' ');
        for(const x of pending)unknown.push(row.title+'的实作评价依据（'+x.label+'）');
      }
      continue;
    }
    const uncertain=checks.find(x=>x.state==='unverified');
    if(uncertain)row.reason=uncertain.reason;
    else if(assessments.length&&!assessments.some(u=>u.unknown)&&linked.every(u=>u.trusted)){
      row.state='missing';
    }else row.reason='测验或作业的版本、内容或知识点归属待核。';
    if(row.state==='unverified')unknown.push(row.title+'的实作任务');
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
