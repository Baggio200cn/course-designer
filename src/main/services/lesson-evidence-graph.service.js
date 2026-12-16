'use strict';
// Advisory links only. A missing link means teacher review, never automatic approval.
const {getArtifactLessonNumber} = require('../v2/artifact-lesson');
const {version} = require('./artifact-revision.service');
const {latestBlueprint} = require('./teaching-plan-contract.service');

function scopeFor(a) {
  const n=getArtifactLessonNumber(a);
  return ['schedule','report','material'].includes(a.stage) || !Number.isSafeInteger(n) || n<1 ? null : [n];
}
function align(plan, lesson, documents=[]) {
  const links=[], unknown=[], issues=[];
  const edge=(from,to)=>links.push([from,to]);
  const activities=lesson.activities||[];
  const expected=new Set(activities.flatMap(a=>a.pointIds||[]));
  const points=plan.lessonSourcePoints?.[lesson.session] || plan.points || [];
  for (const point of points) {
    if (!expected.has(point.id) && !(point.disposition==='required' && (plan.lessons?.length===1 || plan.lessonSourcePoints?.[lesson.session]))) continue;
    const goal='goal/'+point.id;
    const sources=[point.source,...(point.additionalSources||[])].filter(Boolean);
    if (!sources.length && !point.sourceNote) unknown.push(point.title);
    for(const source of sources) {
      if(!source.chunkHash || !source.locator) unknown.push(point.title);
      else edge(JSON.stringify([source.materialId,source.locator,source.chunkHash]),goal);
    }
    const work=activities.filter(a=>a.pointIds?.includes(point.id) && ['practice','review'].includes(a.kind));
    if(!work.length) issues.push(point.title+'尚无对应的练习或复核任务');
    else if(!work.some(a=>a.evidence?.trim())) issues.push(point.title+'缺少可核对的学员交付物');
    const production=/制作|做出|缝制|实操|完成样片|独立操作/.test(point.objective||'');
    if(production && work.length && !work.some(a=>a.kind==='practice' && /样片|作品|实物|操作记录|成品|实操|实作|演示|制作/.test(a.evidence||'')))
      issues.push(point.title+'需要核对是否有实际操作作品或过程证据');
    for (const a of work) {
      const task='task/'+lesson.session+'/'+activities.indexOf(a);
      edge(goal,task);
      if(a.evidence?.trim()) {
        edge(task,task+'/work');
        if(a.teacherAnswer || a.rubric || a.criteria || a.lab?.acceptance) edge(task+'/work',task+'/criteria');
        else unknown.push(point.title+'的评价标准');
      }
    }
  }
  for(const doc of documents) {
    if(doc.status==='deleted'||getArtifactLessonNumber(doc)!==Number(lesson.session))continue;
    const c=doc.content||{};
    for (const key of ['pages','pptPages','questions','assignments','shots']) {
      if(!Array.isArray(c[key]))continue;
      c[key].forEach((unit,i)=>{
        const id=doc.id+'/'+key+'/'+(i+1);
        const ids=Array.isArray(unit?.pointIds)?unit.pointIds:unit?.pointId?[unit.pointId]:[];
        const known=ids.filter(pid=>expected.has(pid));
        const stageName={ppt:'课件',quiz:'测验',homework:'作业',video:'视频'}[doc.stage] || '教学材料';
        if(!known.length) unknown.push(stageName+' 第'+(i+1)+'项来源');
        for(const pid of known)edge('goal/'+pid,id);
        if(key==='questions' && unit?.sourcePageNumber) {
          const slides=documents.filter(a=>a.type==='ppt_outline' && a.confirmed && !a.dirty && a.status!=='deleted' && getArtifactLessonNumber(a)===Number(lesson.session));
          if(slides.length===1) {
            const deck=slides[0], list=deck.content.pptPages?'pptPages':'pages';
            const index=deck.content[list]?.findIndex((p,j)=>Number(p.pageNumber||j+1)===Number(unit.sourcePageNumber));
            if(index>=0)edge(deck.id+'/'+list+'/'+(index+1),id);
          }
        }
        edge(id,'package/'+lesson.session);
      });
    }
  }
  const practice=activities.filter(a=>a.kind==='practice').reduce((total,a)=>total+a.minutes,0);
  return {lesson:lesson.session,minutes:lesson.minutes,practice,links,unknown:[...new Set(unknown)],issues};
}

function impacted(graph,source) {
  const result=new Set([source]);
  for (const current of result) for(const [from,to] of graph.links) if(from===current)result.add(to);
  result.delete(source);
  return [...result];
}

function inspect(artifacts,scope,evidence) {
  const a=latestBlueprint(artifacts);
  if(evidence.state!=='ready'||!a?.content?.teachingPlan)return {state:'待核对来源',issues:[],unknown:[]};
  const plan=a.content.teachingPlan;
  const lesson=plan.lessons.find(l=>Number(l.session)===Number(scope.lessonNumber));
  if(!lesson)return {state:'无单节映射',issues:[],unknown:[]};
  const graph=align(plan,lesson,artifacts);
  return {...graph,state:'待教师核对',sourceVersion:version(a)};
}
module.exports={align,impacted,scopeFor,inspect};
