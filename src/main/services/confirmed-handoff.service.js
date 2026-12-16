'use strict';
const crypto = require('node:crypto');
const {version} = require('./artifact-revision.service');
const {fingerprint} = require('./course-material-write.service');

const routes = {
  prep: ['course_context'], material: ['course_context'], blueprint: ['course_context'], schedule: ['course_context'],
  design: ['course_context','schedule_table'], ppt: ['course_context','schedule_table','design_doc'],
  lecture: ['course_context','schedule_table','design_doc','ppt_outline'],
  quiz: ['course_context','schedule_table','ppt_outline','lecture_final'], homework: ['course_context','schedule_table','lecture_final'],
  video: ['course_context','schedule_table','ppt_outline','lecture_final'], report: ['course_context','schedule_table']
};
const names = {course_context:'备课稿',schedule_table:'课程蓝图',design_doc:'教学设计',ppt_outline:'课件',lecture_final:'讲稿'};
// A single labelled activity in a single confirmed lesson, never a course-wide estimate.
function practiceShare(prep) {
  const text=String(prep.materialDraft||'').normalize('NFKC').replace(/\*/g,'');
  const minutes=Number(prep.minutes);
  if(!(minutes>0) || (prep.planMode==='course' && prep.hoursPerSession!==prep.totalHours && prep.totalHours!==1)) return;
  const rows=[...text.matchAll(/^\s*\|\s*([^|\n]+?)\s*\(\s*(\d+)\s*分钟\s*\)\s*\|/gm)];
  if(rows.reduce((n,r)=>n+Number(r[2]),0)!==minutes) return;
  const practice=rows.filter(r=>/^(实操练习|实操|实作|动手练习|实训练习|实训|实践操作)$/.test(r[1].trim()));
  if(practice.length!==1) return;
  const n=Number(practice[0][2]);
  return {source:practice[0][0].trim(),calculation:n+'分钟 ÷ '+minutes+'分钟 = '+(n*100/minutes).toFixed(2)+'%'};
}
async function readHandoff(db, notebook, scope, request, history) {
  const {focusContext} = await import('../../shared/teacher-context.mjs');
  const lesson = Number(scope.lessonNumber) || null;
  const materialVersion = fingerprint(notebook.courseMaterials || []);
  const records = [];
  for (const type of routes[scope.stage] || []) {
    const courseWide = type === 'course_context' || type === 'schedule_table';
    if (!courseWide && !lesson) continue;
    const rows = await db.listArtifacts({notebookId:Number(scope.notebookId),type});
    const row = rows.slice().sort((a,b)=>new Date(b.updatedAt||b.createdAt)-new Date(a.updatedAt||a.createdAt)||Number(b.id)-Number(a.id)).find(a => a.confirmed && !a.dirty && a.status !== 'deleted' &&
      (courseWide || Number(a.metadata?.lessonNumber || a.metadata?.lessonContext?.lessonNumber ||
        a.content?.lessonMeta?.lessonNumber || a.content?.lessonNumber) === lesson));
    if (!row) continue;
    const content = row.content || {};
    const prep = content.preparationHandoff;
    if (type==='course_context' && prep?.fingerprint && prep.fingerprint!==materialVersion) continue;
    let keep;
    if (type==='course_context') {
      const p = await require('./preparation-handoff.service').withConfirmedBody(db,scope.notebookId,row,prep) || content;
      // Only hand off the teacher-approved roles in scope. References are not facts.
      const pool=new Map((notebook.courseMaterials||[]).map(m=>[String(m.id),m]));
      const uses=(p.sources||[]).flatMap(source=>{
        const m=pool.get(String(source.id));
        if(!m || m.materialIntakeReview?.excluded || (lesson && m.lessonScope?.length && !m.lessonScope.map(Number).includes(lesson)))return [];
        const tags=require('./material-library.service').deriveTags(m);
        if(!tags.length)return [];
        const labels=require('./material-library.service').PURPOSE_TAGS.filter(t=>tags.includes(t.key)).map(t=>t.label);
        return [{name:String(source.name||'').slice(0,100),roles:source.background?'仅作行业背景':labels.join('、')}];
      });
      keep = {practiceShare:practiceShare(p),goal:p.goal,boundaries:p.boundaries,audience:p.audience,totalHours:p.totalHours,
        minutesPerHour:p.minutesPerHour,hoursPerSession:p.hoursPerSession,
        confirmedText:focusContext(p.materialDraft || '',request,history,scope.stage==='blueprint'?5000:2000),
        ...(uses.length?{资料用途节选:uses.slice(0,12),适用资料数:uses.length}:{})};
    } else if(type==='schedule_table') {
      const select = items => (Array.isArray(items)?items:[]).filter(r=>!lesson || Number(r.session || r.lessonNumber)===lesson);
      keep = {minutesPerHour:content.header?.minutesPerHour,totalHours:content.header?.totalHours,schedule:select(content.schedule),lessons:select(content.teachingPlan?.lessons)};
    } else {
      // Read teacher-facing text only. Never carry image payloads or internal metadata.
      keep = require('./artifact-revision.service').fields(content).map(f=>({path:f.path,text:f.text}));
    }
    const skill = type==='course_context' ? require('./teaching-skill.service').forStage(prep?.teachingSkill,scope.stage) : null;
    const constraints = type==='schedule_table' && lesson ? (keep.lessons||[]).map(l=>({
      session:l.session,minutes:l.minutes,practiceMinutes:(l.activities||[]).filter(a=>a.kind==='practice').reduce((n,a)=>n+a.minutes,0),
      requiredEvidence:(l.activities||[]).filter(a=>a.evidence).map(a=>a.evidence)
    })) : [];
    records.push({...(constraints.length?{keep:constraints}:{}),...(skill?{teachingSkill:skill}:{}),type,label:names[type],id:row.id,version:version(row),excerpt:focusContext(keep,request,history,type==='course_context' && scope.stage==='blueprint'?12000:3500)});
  }
  const key=crypto.createHash('sha256').update(JSON.stringify([scope.notebookId,scope.stage,lesson,Number(scope.pageNumber)||null,materialVersion,
    records.map(r=>[r.type,r.id,r.version])])).digest('hex');
  return {key,records};
}
module.exports={readHandoff};
