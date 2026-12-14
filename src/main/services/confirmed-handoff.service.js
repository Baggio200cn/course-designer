'use strict';
const crypto = require('node:crypto');
const {version} = require('./artifact-revision.service');
const {fingerprint} = require('./course-material-write.service');

const routes = {
  prep: ['course_context'], material: ['course_context'], blueprint: ['course_context'], schedule: ['course_context'],
  design: ['course_context','schedule_table'], ppt: ['course_context','schedule_table','design_doc'],
  lecture: ['course_context','schedule_table','design_doc','ppt_outline'],
  quiz: ['course_context','schedule_table','lecture_final'], homework: ['course_context','schedule_table','lecture_final'],
  video: ['course_context','schedule_table','ppt_outline','lecture_final'], report: ['course_context','schedule_table']
};
const names = {course_context:'备课稿',schedule_table:'课程蓝图',design_doc:'教学设计',ppt_outline:'课件',lecture_final:'讲稿'};
async function readHandoff(db, notebook, scope, request, history) {
  const {focusContext} = await import('../../shared/teacher-context.mjs');
  const lesson = Number(scope.lessonNumber) || null;
  const materialVersion = fingerprint(notebook.courseMaterials || []);
  const records = [];
  for (const type of routes[scope.stage] || []) {
    const courseWide = type === 'course_context' || type === 'schedule_table';
    if (!courseWide && !lesson) continue;
    const rows = await db.listArtifacts({notebookId:Number(scope.notebookId),type});
    const row = rows.find(a => a.confirmed && !a.dirty && a.status !== 'deleted' &&
      (courseWide || Number(a.metadata?.lessonNumber || a.metadata?.lessonContext?.lessonNumber ||
        a.content?.lessonMeta?.lessonNumber || a.content?.lessonNumber) === lesson));
    if (!row) continue;
    const content = row.content || {};
    const prep = content.preparationHandoff;
    if (type==='course_context' && prep?.fingerprint && prep.fingerprint!==materialVersion) continue;
    let keep;
    if (type==='course_context') {
      const p = prep || content;
      keep = {goal:p.goal,boundaries:p.boundaries,audience:p.audience,totalHours:p.totalHours,
        minutesPerHour:p.minutesPerHour,hoursPerSession:p.hoursPerSession,
        confirmedText:focusContext(p.materialDraft || '',request,history,2000)};
    } else if(type==='schedule_table') {
      const select = items => (Array.isArray(items)?items:[]).filter(r=>!lesson || Number(r.session || r.lessonNumber)===lesson);
      keep = {schedule:select(content.schedule),lessons:select(content.teachingPlan?.lessons)};
    } else {
      // Read teacher-facing text only. Never carry image payloads or internal metadata.
      keep = require('./artifact-revision.service').fields(content).map(f=>({path:f.path,text:f.text}));
    }
    const skill = type==='course_context' ? require('./teaching-skill.service').forStage(prep?.teachingSkill,scope.stage) : null;
    records.push({...(skill?{teachingSkill:skill}:{}),type,label:names[type],id:row.id,version:version(row),excerpt:focusContext(keep,request,history,3500)});
  }
  const key=crypto.createHash('sha256').update(JSON.stringify([scope.notebookId,scope.stage,lesson,materialVersion,
    records.map(r=>[r.type,r.id,r.version])])).digest('hex');
  return {key,records};
}
module.exports={readHandoff};
