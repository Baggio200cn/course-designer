'use strict';
const crypto=require('node:crypto');
const {TYPES,version}=require('./artifact-revision.service');
const {stageUnitMap,valuesOf,validateValues,applyUnitValues}=require('./stage-review-units');
const {STAGE_REQUIREMENTS,isArtifactConfirmed}=require('../v2/contracts');
const {getArtifactLessonNumber}=require('../v2/artifact-lesson');
const {retrieveForLesson,materialsForLesson}=require('./textbook-retrieval.service');
const {selectForPurpose}=require('./material-library.service');
const {explicitLessons}=require('./visual-world.service');
const {mergeCourseMaterials}=require('./source-contract.service');
const stages=['design','lecture','quiz','homework'];
const names={schedule:'教学进度表',design:'教学设计',lecture:'讲稿',ppt:'课件',quiz:'测验',homework:'作业'};
const fingerprint=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
const equal=(a,b)=>JSON.stringify(Object.entries(a||{}).sort())===JSON.stringify(Object.entries(b||{}).sort());
const safeId=n=>Number.isSafeInteger(Number(n)) && Number(n)>0;

function latest(arts,stage,ln) {
  return arts.filter(a=>a.type===TYPES[stage] && a.stage===stage && a.status!=='deleted' &&
    (stage==='schedule' || getArtifactLessonNumber(a)===ln)).sort((a,b)=>
      new Date(b.createdAt||b.updatedAt)-new Date(a.createdAt||a.updatedAt)||Number(b.id)-Number(a.id))[0]||null;
}
function validateScope(p) {
  if(!stages.includes(p.stage) || !safeId(p.notebookId) || (p.lessonNumber!=null && !safeId(p.lessonNumber)))
    throw Error('课程、课次或环节无效');
}
async function load(db,p) {
  validateScope(p);
  const id=Number(p.notebookId);
  const book=await db.getNotebookById(id);
  const arts=await db.listArtifacts({notebookId:id});
  const wf=await db.getWorkflowState(id);
  return dataset(book,arts,wf);
}
function dataset(book,arts,wf) {
  if(!book)throw Error('课程不存在或无权访问');
  const schedule=latest(arts,'schedule',0),rows=Array.isArray(schedule?.content?.schedule)?schedule.content.schedule:[];
  const merged=mergeCourseMaterials(book.courseMaterials,wf).map(m=>{
    if(!m._fromPptRef)return m;
    const ref=(wf?.pptExternalReferences||[]).find(r=>r.confirmed && (r.purpose||'content')==='content' && (r.filename||'课件参考素材')===m.fileName);
    return {...m,tags:['content'],lessonScope:ref?.lessonScope};
  });
  const materials=selectForPurpose(merged,['content','example'],{strict:true});
  return {book,arts,wf,schedule,rows,materials};
}
function dbScope(p) {
  return {stage:p.stage,lessonNumber:Number(p.lessonNumber),notebookId:Number(p.notebookId),artifactId:Number(p.artifactId),
    version:p.version,sourceVersion:p.sourceVersion};
}
function verifyStoredScope(scope,book,arts,wf,confirm) {
  validateScope(scope);
  const c=sourceContext(dataset(book,arts,wf),scope.stage,scope.lessonNumber);
  if(!c.artifact || c.artifact.id!==scope.artifactId || version(c.artifact)!==scope.version || c.sourceVersion!==scope.sourceVersion)
    throw Error('本节或关联上游刚刚发生变化，请刷新后再保存');
  if(confirm && (c.issues.length || lessonView(c,{includeSources:false}).units.some(u=>u.needsReview)))
    throw Error('本节仍有上游或修改项待复核，不能确认');
}
function affectedByScope(scope,artifact) {
  return artifact.status!=='deleted' && Number(artifact.notebookId)===scope.notebookId &&
    require('../v2/stage-graph').downstreamStages(scope.stage).includes(artifact.stage) &&
    (artifact.stage==='report' || getArtifactLessonNumber(artifact)===scope.lessonNumber);
}
function sourceContext(data,stage,ln) {
  const row=data.rows.find(r=>Number(r.session||r.lessonNumber)===ln)||null;
  const artifact=latest(data.arts,stage,ln),issues=[];
  const deps=(STAGE_REQUIREMENTS[stage]||[]).map(req=>({stage:req.stage,art:latest(data.arts,req.stage,ln)}));
  for(const {stage:s,art} of deps){
    if(!art || !isArtifactConfirmed(art) || art.dirty)issues.push('请先确认'+(s==='schedule'?'课程的':'第'+ln+'节的')+names[s]+'。');
    else if(s==='schedule' && !row)issues.push('已确认的教学进度表里没有第'+ln+'节。');
  }
  const materials=materialsForLesson(data.materials,ln).filter(m=>{
    const scope=explicitLessons(m.lessonScope,m.text);
    return !scope.length || scope.includes(ln);
  });
  const topic=row?.topic || row?.chapterTitle || artifact?.metadata?.topic || artifact?.content?.lessonMeta?.topic || '';
  const courseFacts=require('./knowledge-graph.service').contextInjectionText(data.book,ln,{stage});
  const facts={courseName:data.book.name,courseFacts};
  const sourceVersion=fingerprint([stage,ln,row,facts,deps.map(({stage:s,art})=>art?
    [s,art.id,art.confirmed,art.dirty,art.status,s==='schedule'?row:version(art)]:[s,null]),
    materials.map(m=>[m.id,m.fileName,m.text,m.lessonScope])]);
  return {ln,stage,artifact,topic,issues,deps,materials,row,courseFacts,sourceVersion};
}
function sourceSnippets(c,u) {
  const sources=[];
  if(c.row)sources.push({label:'教学进度表 · 第'+c.ln+'节',text:String(c.topic||'')});
  if(c.courseFacts)sources.push({label:'课程口径和本节知识点',text:c.courseFacts.slice(0,1500)});
  const terms=u.title+' '+u.fields.map(f=>f.value).join(' ');
  for(const {stage,art} of c.deps){
    if(!art || stage==='schedule')continue;
    if(stage==='ppt'){
      const pages=art.content?.pptPages||art.content?.pages||[];
      const ranked=pages.map((p,i)=>{const t=String(p.title||''),text=[t,...[].concat(p.keyContent||p.summary||[])].join(' · ');
        let match=0;for(let n=0;n+1<t.length;n++)if(terms.includes(t.slice(n,n+2)))match++;
        return {n:Number(p.pageNumber)||i+1,t,text,match};});
      ranked.sort((a,b)=>Number(b.n===u.sourcePageNumber)-Number(a.n===u.sourcePageNumber)||b.match-a.match||a.n-b.n);
      for(const p of ranked.slice(0,3))sources.push({label:'本节课件 P'+p.n,text:p.text.slice(0,750)});
    }else {
      const other=stageUnitMap(stage,art.content||{}).units;
      const ranking=other.map(unit=>{const body=unit.fields.map(x=>x.value).join(' · ');
        const sample=(u.title+' '+u.fields.map(f=>f.value).join(' ')).slice(0,400);
        let score=0;for(let k=0;k+1<sample.length;k+=2)if(body.includes(sample.slice(k,k+2)))score++;
        return {unit,body,score};}).sort((a,b)=>b.score-a.score);
      for(const m of ranking.slice(0,2))sources.push({label:'第'+c.ln+'节'+names[stage]+' · '+m.unit.title,text:m.body.slice(0,750)});
    }
  }
  const found=retrieveForLesson(c.materials,{lessonNumber:c.ln,topic:c.topic,keyPoints:[terms.slice(0,1200)]},{maxChars:1200,purposes:['content','example'],strict:true});
  for(const m of (found.passages||[]).slice(0,2))sources.push({label:m.source+' · 第'+m.index+'段',text:String(m.text||'').slice(0,500)});
  return sources;
}
function lessonView(c,{includeSources=true}={}) {
  const a=c.artifact;
  const units=stageUnitMap(c.stage,a?.content||{}).units.map(u=>{
    const values=valuesOf(u);
    const lastReview=a.metadata?.stageUnitReviews?.[u.id]||null;
    const changed=a.metadata?.stageUnitEdits?.[u.id]===true || Boolean(lastReview);
    const needsReview=Boolean(changed && (!lastReview || lastReview.sourceVersion!==c.sourceVersion ||
      (!equal(lastReview.before,values) && !equal(lastReview.proposal,values))));
    return {id:u.id,title:u.title,fields:u.fields.map(({key,label,value})=>({key,label,value})),
      sources:includeSources?sourceSnippets(c,u):[],lastReview,needsReview};
  });
  return {lessonNumber:c.ln,topic:c.topic,status:!a?'missing':a.dirty?'dirty':isArtifactConfirmed(a)?'confirmed':'draft',
    artifactId:a?.id||null,version:a?version(a):null,sourceVersion:c.sourceVersion,upstreamReady:!c.issues.length,issues:c.issues,units};
}
async function readStageUnits(db,p) {
  const data=await load(db,p);
  const numbers=p.lessonNumber==null?[...new Set([...data.rows.map(r=>Number(r.session||r.lessonNumber)),
    ...data.arts.filter(a=>a.stage===p.stage && a.type===TYPES[p.stage] && a.status!=='deleted').map(getArtifactLessonNumber)])].filter(safeId):[Number(p.lessonNumber)];
  return {lessons:numbers.sort((a,b)=>a-b).map(n=>lessonView(sourceContext(data,p.stage,n),{includeSources:p.includeSources!==false}))};
}
async function current(db,p) {
  if(!safeId(p.lessonNumber) || !safeId(p.artifactId) || typeof p.version!=='string' || typeof p.sourceVersion!=='string')throw Error('缺少当前课次、产物或上游版本，请刷新');
  const c=sourceContext(await load(db,p),p.stage,Number(p.lessonNumber));
  if(!c.artifact || Number(c.artifact.id)!==Number(p.artifactId) || version(c.artifact)!==p.version || c.sourceVersion!==p.sourceVersion)
    throw Error('本节正文或上游资料已变化，请刷新后重新审阅');
  return c;
}
function selected(c,inputs) {
  if(!Array.isArray(inputs) || !inputs.length || inputs.length>80 || inputs.some(i=>!i || typeof i.id!=='string') ||
      new Set(inputs.map(x=>x.id)).size!==inputs.length)throw Error('请选择本节有效的单元');
  const map=stageUnitMap(c.stage,c.artifact.content).units;
  return inputs.map(i=>{
    const unit=map.find(u=>u.id===i.id);
    if(!unit)throw Error('所选单元不属于本节，请刷新');
    validateValues(unit,i.values);
    return {unit,before:i.values,sources:sourceSnippets(c,unit)};
  });
}
async function persist(db,p,c,inputs,reviews) {
  await current(db,p); // Recheck dependencies after all model calls.
  const a=c.artifact,content=applyUnitValues(p.stage,a.content,inputs,{strict:Boolean(reviews)});
  const changed=inputs.some(i=>!equal(valuesOf(stageUnitMap(c.stage,a.content).units.find(u=>u.id===i.id)),i.values));
  if(!changed && !reviews)return {lesson:lessonView(c)};
  const metadata={...a.metadata,stageUnitEdits:{...a.metadata?.stageUnitEdits},stageUnitReviews:{...a.metadata?.stageUnitReviews}};
  for(const i of inputs)metadata.stageUnitEdits[i.id]=true;
  for(const r of reviews||[])metadata.stageUnitReviews[r.unitId]={...r,sourceVersion:c.sourceVersion};
  if(changed && p.stage==='lecture')content.qualityMeta=null;
  await db.updateArtifact(a.id,{content,metadata,confirmed:false,status:'edited'},
    {expectedRevision:p.version,stageUnitScope:dbScope(p),invalidateStageUnits:changed});
  const result=await readStageUnits(db,{notebookId:p.notebookId,stage:p.stage,lessonNumber:p.lessonNumber});
  return {lesson:result.lessons[0]};
}
async function saveStageUnits(db,p) {
  const c=await current(db,p);selected(c,p.units);
  return persist(db,p,c,p.units);
}
async function reviewStageUnits(db,p,model,systemPrompt,onProgress=async()=>{}) {
  const c=await current(db,p), rows=selected(c,p.units);
  const instruction=p.instruction||'';
  if(typeof instruction!=='string' || instruction.length>4000)throw Error('修改要求过长');
  const client=await model();if(!client)throw Error('当前账号尚未配置文字模型');
  const reviews=[];
  for(let i=0;i<rows.length;i+=3){
    const group=rows.slice(i,i+3);
    await onProgress(i,rows.length);
    const request={stage:p.stage,lesson:c.ln,topic:c.topic,upstreamReady:!c.issues.length,instruction,
      units:group.map(({unit,before,sources})=>({unitId:unit.id,title:unit.title,before,sources}))};
    if(JSON.stringify(request).length>90000)throw Error('所选内容过长，请缩小复核范围');
    const raw=await client.chatJson({systemPrompt,userPrompt:JSON.stringify(request),maxTokens:8000});
    if(client.lastMeta?.finishReason==='length')throw Error('复核稿被截断，原稿已保留，请减少所选单元');
    const result=typeof raw==='string'?JSON.parse(raw.replace(/^\s*```(?:json)?\s*/i,'').replace(/\s*```$/,'')):raw;
    if(!Array.isArray(result?.reviews) || result.reviews.length!==group.length)throw Error('模型没有完整复核所选单元，原稿已保留');
    for(const {unit,before} of group){
      const hits=result.reviews.filter(r=>r?.unitId===unit.id);
      if(hits.length!==1 || typeof hits[0].note!=='string' || !hits[0].note.trim())throw Error('模型缺少本单元复核结论');
      const proposal=hits[0].proposal;
      validateValues(unit,proposal);
      const originalCode=Object.values(before).join(' ').match(/\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b/g)||[];
      if(originalCode.some(word=>!Object.values(proposal).join(' ').includes(word)))throw Error('复核稿遗漏本单元原有的代码或取数字段');
      const changes=unit.fields.filter(f=>before[f.key]!==proposal[f.key]).map(f=>({key:f.key,label:f.label,before:before[f.key],after:proposal[f.key]}));
      reviews.push({unitId:unit.id,before,proposal,changes,note:hits[0].note.trim().slice(0,1500)});
    }
  }
  const {lesson}=await persist(db,p,c,reviews.map(r=>({id:r.unitId,values:r.proposal})),reviews);
  return {lessonNumber:c.ln,artifactId:c.artifact.id,version:lesson.version,sourceVersion:lesson.sourceVersion,reviews,lesson};
}
async function confirmStageUnit(db,p,invoke) {
  const c=await current(db,p),lesson=lessonView(c);
  if(c.issues.length)throw Error(c.issues.join(' '));
  if(!lesson.units.length || (p.stage==='lecture' && !String(c.artifact.content.finalScript||'').trim()))throw Error('本节尚无可确认的正式内容');
  if(lesson.units.some(u=>u.needsReview))throw Error('本节还有已改但尚未复核的单元，请先复核这些修改');
  applyUnitValues(p.stage,c.artifact.content,lesson.units.map(u=>({id:u.id,values:Object.fromEntries(u.fields.map(f=>[f.key,f.value]))})),{strict:true});
  const [channel,key]={design:['v2:confirmDesign','artifactId'],lecture:['v2:lessonConfirm','lessonId'],quiz:['v2:quizConfirm','quizId'],homework:['v2:homeworkConfirm','homeworkId']}[p.stage];
  const result=await invoke(channel,{notebookId:Number(p.notebookId),[key]:c.artifact.id,stageUnitScope:dbScope(p),
    acknowledgeSkippedReview:p.acknowledgeSkippedReview===true});
  if(!result.success)return result;
  const after=await readStageUnits(db,{notebookId:p.notebookId,stage:p.stage,lessonNumber:p.lessonNumber});
  return {success:true,data:{lesson:after.lessons[0]}};
}
module.exports={readStageUnits,saveStageUnits,reviewStageUnits,confirmStageUnit,current,verifyStoredScope,affectedByScope};
