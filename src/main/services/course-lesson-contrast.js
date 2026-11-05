'use strict';
// Same-course, same-stage comparisons of actual content. A common rubric, source,
// teaching method or shot duration is not evidence of copied lesson content.
function segments(stage,c) {
  const rows = v => Array.isArray(v) ? v.filter(p=>p && typeof p==='object') : [];
  switch(stage) {
    case 'design': return rows(c.inClass?.phases).flatMap((p,i)=>[['教师活动',i+1,p.teacherActions],['学生活动',i+1,p.studentActions]]);
    case 'lecture': return String(c.finalScript || c.draftScript || '').split(/[\r\n。！？]+/).filter(s=>s.trim().length>=28).slice(0,3).map((s,i)=>['开场语句',i+1,s]);
    case 'quiz': return rows(c.questions).map((q,i)=>['题干',i+1,q.stem]);
    case 'homework': return rows(c.tasks).map((q,i)=>['任务要求',i+1,q.description]);
    case 'video': return [['首镜口播',1,c._introPackage?.shots?.[0]?.narration || c.narrationScript?.intro?.text]];
    default: return [];
  }
}
function crossLessonFindings(stage, latest) {
  const index=new Map(), result=new Map();
  for(const [ln,a] of latest){
    for(const [kind,n,raw] of segments(stage,a.content || {})){
      if(typeof raw!=='string') continue;
      const norm=raw.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'');
      if(norm.length<(stage==='quiz'?14:24)) continue;
      const k=kind+'\0'+norm;
      if(!index.has(k)) index.set(k,new Map());
      if(!index.get(k).has(ln)) index.get(k).set(ln,{kind,n,excerpt:raw.trim().slice(0,75)});
    }
  }
  for(const owners of index.values()){
    if(owners.size<2) continue;
    for(const [ln,{kind,n,excerpt}] of owners){
      const other=[...owners.keys()].filter(v=>v!==ln).sort((a,b)=>a-b);
      if(!result.has(ln)) result.set(ln,[]);
      const findings=result.get(ln);
      if(findings.length<3) findings.push({level:'info',code:'cross-lesson-content-match',where:'第'+ln+'节',
        detail:kind+' '+n+' 与第'+other.join('、')+'节文字相同：「'+excerpt+'」。若是前后衔接或有意复习可保留，否则请改为本节任务。',fixable:false});
    }
  }
  return result;
}
module.exports={crossLessonFindings};
