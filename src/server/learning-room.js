'use strict';
// Only the server provisions rooms. The signed-in account, not a URL or model,
// determines whether a class or a de-identified incident may be read.
const {randomUUID}=require('node:crypto');
const {readFileSync}=require('node:fs');
const pg=require('../main/database/pg/client');
const Db=require('../main/database/db-pg');
const {digest,check}=require('../main/services/research20/boundary.cjs');
const {version}=require('../main/services/artifact-revision.service');
const {getArtifactLessonNumber}=require('../main/v2/artifact-lesson');
const {readLessonBlueprint}=require('../main/services/teaching-plan-contract.service');
const {applicable}=require('../main/services/lesson-requirements.service');
const roles=['publisher','student','observer','reviewer','improvement'];
function room(uid){
 const env=process.env.YUKE_ROOM_FILE;
 check(env&&process.env.YUKE_PG_URL&&process.env.YUKE_SESSION_SECRET?.length>=32,'DENIED');
 const rooms=JSON.parse(readFileSync(env,'utf8'));
 const active=rooms.filter(g=>Number.isSafeInteger(g.until)&&g.until>Date.now()&&roles.some(k=>g[k]===uid));
 // Do not infer a room or a role on ambiguous grants.
 check(active.length===1,'DENIED');
 const g=active[0],ids=roles.map(k=>g[k]);
 check(ids.every(id=>typeof id==='string'&&id.trim())&&new Set(ids).size===roles.length&&
   [g.course,g.lesson].every(v=>Number.isSafeInteger(v)&&v>0)&&typeof g.batch==='string'&&g.batch.trim(),'DENIED');
 return {g,role:roles.find(k=>g[k]===uid),scope:digest([g.publisher,g.course,g.lesson,g.batch,g.student]),
   partition:digest([g.publisher,g.batch,g.improvement])};
}
async function init(){
 await pg.ensureSchema();
 await pg.query('CREATE TABLE IF NOT EXISTS h20_attempts (id text primary key, scope text not null, revision text not null, round int not null, doc jsonb not null, unique(scope,revision,round))');
 await pg.query('CREATE TABLE IF NOT EXISTS h20_signals (id text primary key, partition_key text not null, category text not null, state text not null, unique(partition_key,id))');
}
const text=v=>typeof v==='string'&&v.trim().length>0&&v.length<=8000;
async function current(g){
 const db=Db.fromTenant(g.publisher);
 const artifacts=await db.listArtifacts({notebookId:g.course});
 const book=await db.getNotebookById(g.course);
 const basis=readLessonBlueprint(artifacts,book.courseMaterials||[],g.lesson);
 const a=artifacts.find(x=>x.type==='homework_set'&&x.stage==='homework'&&x.status!=='deleted'&&Number(getArtifactLessonNumber(x))===g.lesson);
 check(basis&&a?.confirmed&&!a.dirty&&['confirmed','exported'].includes(a.status),'UNCONFIRMED');
 const audit=require('../main/services/product-lineage.service').audit({tenant:g.publisher,notebook:book,artifacts,artifact:a,stage:'homework',lessonNumber:g.lesson});
 const tasks=(a.content.tasks||[]).map((u,i)=>{
   const prompt=[u.description,u.deliverables].filter(text).join('\n');
   const criterion=Array.isArray(u.evaluationCriteria)?u.evaluationCriteria.filter(text).join('、'):'';
   if(audit.units[i]?.state!=='unchanged'||!text(prompt)||!text(criterion)||u.dirty||u.confirmed===false||!u.generationLineage||!applicable(u,g.lesson,basis.version))return null;
   const link=require('../main/services/lesson-requirements.service').link(u,basis.lesson.points);
   if(link.unknown||!link.ids.length||!link.ids.every(id=>basis.lesson.points.some(pt=>pt.id===id)))return null;
   return {i,prompt,criterion,goals:[...link.ids].sort()};
 }).filter(Boolean);
 check(tasks.length,'NO_TASK');
 return {revision:digest([a.id,version(a),basis.version]),tasks,blueprint:basis.version};
}
const allowed={publisher:['list','assign'],student:['list','submit','appeal'],observer:['list','observe'],reviewer:['list','review','resolve'],improvement:['list','triage']};
function present(t,role){
 const data={id:t.id,revision:t.revision,round:t.round,task:t.task,state:t.state,seq:t.events.length};
 if(role==='student'||role==='reviewer')Object.assign(data,{work:t.work,feedback:t.feedback,appeal:t.appeal});
 if(role==='reviewer')data.observation=t.observation;
 return data;
}
async function dispatch(uid,p){
 const {role,scope,g,partition}=room(uid);
 check(allowed[role].includes(p?.action),'DENIED');
 await init();
 return pg.transaction(async q=>{
   const action=p.action;
   if(role==='improvement'){
     if(action==='triage'){
       check(['investigate','dismiss'].includes(p.decision),'BAD_DECISION');
       const changed=await q("UPDATE h20_signals SET state=$1 WHERE id=$2 AND partition_key=$3 AND state='pending' RETURNING id",[p.decision,p.id,partition]);
       check(changed.rows.length===1,'STALE');
     }
     const rows=await q('SELECT id,category,state FROM h20_signals WHERE partition_key=$1 ORDER BY id',[partition]);
     return {role,signals:rows.rows};
   }
   const list=async()=> (await q('SELECT doc FROM h20_attempts WHERE scope=$1 ORDER BY revision,round',[scope])).rows.map(x=>x.doc);
   if(action==='list'){
     const data={role,items:(await list()).map(t=>present(t,role))};
     if(role==='publisher')data.source=await current(g);
     return data;
   }
   let t;
   if(action==='assign'){
     check(p.confirm===true,'NEED_CONFIRMATION');
     const source=await current(g);
     const task=source.tasks.find(x=>x.i===p.i);
     check(task&&source.revision===p.revision,'STALE');
     const all=await list(),past=all.filter(x=>x.revision===source.revision);
     const prev=past.at(-1);
     check((prev?.id||null)===(p.after||null)&&(!prev||['passed','failed','assisted'].includes(prev.state)),'BAD_RETEST');
     check(!prev||digest(prev.task.goals)===digest(task.goals),'GOAL_MISMATCH');
     const key=task.prompt.normalize('NFKC').replace(/[\s\p{P}]+/gu,'');
     check(key&&!all.some(x=>x.key===key),'REPEATED_INPUT');
     t={id:randomUUID(),revision:source.revision,blueprint:source.blueprint,round:past.length+1,task,key,events:[],state:'open'};
   }else{
     const row=await q('SELECT doc FROM h20_attempts WHERE id=$1 AND scope=$2 FOR UPDATE',[p.id,scope]);
     t=row.rows[0]?.doc;
     check(t&&p.seq===t.events.length,'STALE');
     if(action==='submit'){
       check(t.state==='open'&&text(p.text),'CLOSED');
       t.work=p.text.trim();t.state='submitted';
     }else if(action==='observe'){
       check(t.state==='submitted'&&['independent','assisted'].includes(p.observation),'BAD_OBSERVATION');
       t.observation=p.observation;t.state='review';
     }else if(action==='appeal'){
       check(['passed','failed','assisted'].includes(t.state)&&text(p.text),'BAD_APPEAL');
       t.appeal={id:randomUUID(),reason:p.text.trim()};t.state='disputed';
     }else{
       check(text(p.text)&&typeof p.pass==='boolean','BAD_REVIEW');
       check(action==='resolve'?t.state==='disputed'&&p.appealId===t.appeal?.id:t.state==='review','STALE');
       t.feedback=p.text.trim();
       t.state=!p.pass?'failed':t.observation==='independent'?'passed':'assisted';
       if(action==='resolve'){
         if(t.events.at(-2)?.state!==t.state)
           await q("INSERT INTO h20_signals VALUES($1,$2,'REVIEW_CHANGED','pending')",[randomUUID(),partition]);
         delete t.appeal;
       }
     }
   }
   t.events.push({action,actor:digest([scope,uid]),at:Date.now(),state:t.state,
     ...(action==='appeal'?{appeal:t.appeal}:{}),...(['review','resolve'].includes(action)?{feedback:t.feedback,appealId:p.appealId}:{} )});
   const latest=room(uid);
   check(latest.scope===scope&&latest.role===role&&latest.partition===partition,'DENIED');
   if(action==='assign')await q('INSERT INTO h20_attempts VALUES($1,$2,$3,$4,$5)',[t.id,scope,t.revision,t.round,JSON.stringify(t)]);
   else await q('UPDATE h20_attempts SET doc=$1 WHERE id=$2 AND scope=$3',[JSON.stringify(t),t.id,scope]);
   return {role,item:present(t,role)};
 });
}
module.exports={dispatch,room};
