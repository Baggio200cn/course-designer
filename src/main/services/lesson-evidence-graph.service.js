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
function practical(objective) {
  const action=String(objective||'').split(/[，。；,;]/).filter(s=>!/(?:无需|不要求|不做|不用|禁止|仅需了解|了解|描述|说出|列举|辨认|识别|阐述|解释).{0,12}(?:操作|制作|加工|实操|工艺|步骤|原理|方法|流程)/.test(s));
  return action.some(s=>/制作|做出|缝制|缝合|制成|实操|完成样片|独立操作|实作|独立装配|组装|接线|裁剪|亲手|焊接|搭建|实地测量|完成.{0,5}(?:调试|装配|安装|修复)/.test(s));
}
function observable(evidence) {
  return String(evidence||'').split(/[，、。；,;]/).some(s=>{
    if(/(?:不提交|未交|不需要|不用|无需|不作|免交|不做|不操作|只需回答|不包含|不要求)/.test(s))return false;
    const proof=/样片|作品|实物|操作记录|成品|实作|现场演示|现场操作|操作演示|实操记录|样品|实测(?:值|结果|数据)|过程(?:记录|照片|视频|录像)|操作(?:照片|视频|录像)|实拍|制品|实训记录|接线图与实物|演示视频|装配视频|样布|试样|成衣|装配件|检测单|实验记录|缝好的布片/.test(s);
    return proof&&!/选择题|单选|多选|判断题|填空|选出|勾选|只答|笔试|名称|背诵/.test(s);
  });
}
function align(plan, lesson, documents=[]) {
  const links=[], unknown=[], issues=[];
  const sources=[],targets=[],tasks=[];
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
    if(production && work.length && !work.some(a=>observable(a.evidence)))
      issues.push(point.title+'需要核对是否有实际操作作品或过程证据');
    for (const a of work) {
      const task='task/'+lesson.session+'/'+activities.indexOf(a);
      edge(goal,task);
      const criteria=[a.teacherAnswer,a.rubric,a.criteria,a.lab?.acceptance].some(v=>
        (typeof v==='string'&&v.trim()&&!/^(?:略|待补|待定)$/.test(v.trim()))||
        (!!v&&typeof v==='object'&&Object.keys(v).length>0));
      tasks.push({goal,task,minutes:a.minutes,kind:a.kind,practical:production,
        delivered:!!a.evidence?.trim(),observable:observable(a.evidence),criteria});
      if(a.evidence?.trim()) {
        edge(task,task+'/work');
        if(criteria) edge(task+'/work',task+'/criteria');
        else unknown.push(point.title+'的评价标准');
      }
    }
  }
  for(const doc of documents) {
    if(doc.status==='deleted'||getArtifactLessonNumber(doc)!==Number(lesson.session))continue;
    const c=doc.content||{},docVersion=version(doc);
    for (const key of ['pages','pptPages','questions','assignments','shots']) {
      if(!Array.isArray(c[key]))continue;
      c[key].forEach((unit,i)=>{
        const id=doc.id+'/'+key+'/'+(i+1);
        const ids=Array.isArray(unit?.pointIds)?unit.pointIds:unit?.pointId?[unit.pointId]:[];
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
        const unknownSource=(!known.length&&!viaPage)||known.length!==ids.length;
        const label=stageName+' 第'+(i+1)+'项';
        if(unknownSource)unknown.push(label+'来源');
        targets.push({id,label,version:docVersion,unknown:unknownSource});
        edge(id,'package/'+lesson.session);
      });
    }
  }
  for(const pid of expected)if(!points.some(p=>p.id===pid))unknown.push('有教学活动未关联当前知识点');
  const practice=activities.filter(a=>a.kind==='practice').reduce((total,a)=>total+a.minutes,0);
  return {lesson:lesson.session,minutes:lesson.minutes,practice,links,tasks,targets,sources,unknown:[...new Set(unknown)],issues};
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
  const graph=align(adjusted?{...plan,lessonSourcePoints:{[session]:adjusted}}:plan,lesson,artifacts);
  const changed=prior?.changedPointIds;
  const impact=changed?.length?impactedUnits(graph,changed):null;
  return {...graph,impact,state:'待教师核对',sourceVersion:version(a)};
}
module.exports={practical,observable,impactedUnits,align,impacted,scopeFor,inspect};
