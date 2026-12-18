'use strict';
const {DatabaseSync}=require('node:sqlite');
const {randomUUID}=require('node:crypto');
const {check,digest,authorize}=require('./boundary.cjs');
const {inputKey,outcome,report}=require('./assessment.cjs');
const roles={publisher:['assign'],student:['readTask','submitAttempt'],reviewer:['assess'],observer:['observe'],researcher:['report'],support:['incident']};
const hints=['先回顾要交付的作品。','把任务缩小到一份来稿，核对输入和输出。','示范一次检查：对照清单中的来源编号，确认原件仍可找到。'];
const text=v=>typeof v==='string'&&v.trim().length>0;
function learning(file,now=Date.now){
 const db=new DatabaseSync(file);
 const existing=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
 if(existing.some(x=>!["works","learning_events","learn_outbox","attempt_index"].includes(x.name))){
   db.close();check(false,'SEPARATE_STORE');
 }
 db.exec(`PRAGMA busy_timeout=2000;
 CREATE TABLE IF NOT EXISTS learning_events(n INTEGER PRIMARY KEY,scope TEXT,id TEXT,kind TEXT,actor TEXT,time INTEGER,value TEXT);
 CREATE TABLE IF NOT EXISTS works(scope TEXT,id TEXT,value TEXT,PRIMARY KEY(scope,id));
 CREATE TABLE IF NOT EXISTS learn_outbox(id TEXT PRIMARY KEY,signal TEXT);`);
 function atomic(fn){
   db.exec('BEGIN IMMEDIATE');
   try{const x=fn();db.exec('COMMIT');return x}catch(e){db.exec('ROLLBACK');throw e}
 }
 // Bind once on the server. Neither identity, scope nor storage path comes from the browser.
 function connect(user,resource){
   const scope=digest([resource.domain,resource.space,resource.course,resource.lesson,resource.batch,resource.purpose]);
   const identity=digest([user.id,user.role,resource]);
   function auth(action){
     check(resource.domain==='learning'&&identity===digest([user.id,user.role,resource])&&
       Object.hasOwn(roles,user.role)&&roles[user.role].includes(action),'DENIED');
     authorize(user,resource,action,now());
   }
   function log(id,kind,data){
     db.prepare('INSERT INTO learning_events(scope,id,kind,actor,time,value) VALUES(?,?,?,?,?,?)')
       .run(scope,id,kind,user.id,now(),JSON.stringify(data));
   }
   function all(){
     const tasks=new Map();
     for(const row of require("./sqlite-rows.cjs")(db.prepare('SELECT * FROM learning_events WHERE scope=? ORDER BY n'),scope)){
       const data=JSON.parse(row.value);
       if(row.kind==='assign')tasks.set(row.id,{...data,hints:[],history:[],reviews:new Map()});
       const t=tasks.get(row.id);
       if(row.kind==='hint')t.hints.push(data);
       if(row.kind==='submit')t.submission=data;
       if(row.kind==='observe')t.observed=data.condition;
       if(row.kind==='appeal')t.appeal={base:t.review?.id??null,...data,id:data.id||'legacy-'+row.n};
       if(row.kind==='review'||row.kind==='resolve'){
         t.review={...data,id:data.id||'legacy-'+row.n};
         if(data.key)t.reviews.set(data.key,data.request);
         // Historical review events alone cannot prove an appeal was adjudicated.
         if(row.kind==='resolve'&&data.appealId===t.appeal?.id)t.appeal=null;
       }
       t.history.push({kind:row.kind,at:row.time});
     }
     for(const t of tasks.values())if(t.submission){
       const data=db.prepare('SELECT value FROM works WHERE scope=? AND id=?').get(scope,t.id);
       if(data){try{t.work=JSON.parse(data.value)}catch{t.work=null}}
     }
     return [...tasks.values()];
   }
   function find(id){
     const t=all().find(t=>t.id===id);
     check(t&&(user.role!=='student'||t.student===user.id),'DENIED');
     return t;
   }
   // courseConnection is a trusted read-only producer capability, not a supplied snapshot.
   function assign(courseConnection,{student,mode,files,hash,accept,after,delay=0}){
     auth('assign');check(accept===true&&text(student)&&['practice','independent','retest'].includes(mode),'BAD_ASSIGNMENT');
     const row=require('./delivery.cjs').releaseTask(courseConnection);
     check(row.courseId===resource.course&&row.spaceRef===resource.space&&row.lessonId===resource.lesson&&
       row.adoptionId&&row.hash===hash&&row.hash===digest(row.body)&&row.body.kind==='practical'&&
       row.body.independent&&row.keep.assessment.some(x=>x.operation==='整理'&&x.object==='文件'),'BAD_SNAPSHOT');
     const clean=files.map(({id,name,hash,date})=>({id,name,hash,date}));
     const input=inputKey(clean);
     if(mode!=='practice')check(clean.some(x=>!x.date.trim())&&new Set(clean.map(f=>f.name)).size<clean.length,'NO_EXCEPTIONS');
     return atomic(()=>{
       const past=all().filter(t=>t.student===student);
       const latest=past.filter(t=>t.mode!=='practice'&&t.revision===row.id).at(-1);
       if(mode==='independent')check(!latest,'USE_RETEST');
       if(mode==='retest')check(latest&&latest.id===after&&latest.submission&&latest.revision===row.id&&
         Number.isSafeInteger(delay)&&delay>=0&&now()-latest.submission.at>=delay,'NOT_READY');
       check(!past.some(t=>t.input===input||clean.some(f=>t.files.some(old=>old.hash===f.hash))),'NOT_NOVEL');
       const id=randomUUID();
       log(id,'assign',{id,student,mode,files:clean,input,revision:row.id,snapshot:row.snapshot,hash,
        after:mode==='retest'?after:null,requirements:{selfCheck:/自(?:我)?(?:查|检|核对|检查)/.test(row.body.extension)},body:row.body});
       return id;
     });
   }
   function view(id){
     auth('readTask');const t=find(id);
     return {id,mode:t.mode,files:t.files,input:t.input,revision:t.revision,hash:t.hash,task:t.body,requirements:t.requirements,
       hints:t.hints,status:outcome(t).status,feedback:t.review?.reason,reviewId:t.review?.id,appeal:t.appeal,submitted:!!t.submission};
   }
   function hint(id){
     auth('submitAttempt');
     return atomic(()=>{
       const t=find(id);check(!t.submission,'CLOSED');
       if(t.mode!=='practice')return {allowed:false,message:'本轮独立完成，不提供解题步骤。可另行练习。'};
       const latest=all().filter(v=>v.student===t.student&&v.id!==id&&v.submission&&v.revision===t.revision).at(-1);
       const earlier=latest&&outcome(latest);
       const gap=earlier?.result?.missing?.length?'originals':earlier?.result?.uncovered?.length?'exceptions':null;
       const level=Math.min(t.hints.length,hints.length-1);
       const message=(level===0&&gap)?(gap==='originals'?'上次的清单缺原件，请检查输入和输出是否一一对应。':'上次的异常说明有遗漏，请核对是否有多种异常。'):hints[level];
       log(id,'hint',{level:level+1,at:now(),gap,message});
       return {allowed:true,message};
     });
   }
   function submit(id,work){
     auth('submitAttempt');
     return atomic(()=>{
       const t=find(id);
       check(work&&Object.getPrototypeOf(work)===Object.prototype&&work.run===id&&work.input===t.input,'BAD_WORK');
       check(Object.keys(work).every(k=>['run','input','manifest','exceptions','log','selfCheck'].includes(k)),'IMMUTABLE');
       check(JSON.stringify(work).length<=100000,'TOO_LARGE');
       const hash=digest(work);
       if(t.submission){check(t.submission.hash===hash,'IMMUTABLE');return t.submission}
       const receipt={id,hash,at:now(),revision:t.revision};
       db.prepare('INSERT INTO works VALUES(?,?,?)').run(scope,id,JSON.stringify(work));log(id,'submit',receipt);
       return receipt;
     });
   }
   function observe(id,condition){
     auth('observe');return atomic(()=>{
       const t=find(id);check(t.student!==user.id&&t.submission&&!t.observed&&['independent','assisted'].includes(condition),'BAD_OBSERVATION');
       log(id,'observe',{condition});
     });
   }
   function review(id,{hash,reason,pass,base=null,appealId=null,operationId}){
     auth('assess');return atomic(()=>{
       const t=find(id);
       check(user.id!==t.student&&t.work&&t.submission.hash===hash&&hash===digest(t.work)&&text(reason)&&typeof pass==='boolean','BAD_REVIEW');
       // Legacy clients may only issue a first review. Replays read the current outcome.
       const resolve=appealId!==null;
       check(!resolve||text(operationId),'OPERATION_REQUIRED');
       const request=digest([user.id,id,hash,base,appealId,pass,reason]);
       const key=operationId===undefined?'first:'+request:'explicit:'+operationId;
       check(operationId===undefined||text(operationId),'OPERATION_REQUIRED');
       if(t.reviews.has(key)){
         check(t.reviews.get(key)===request,'OPERATION_CONFLICT');
         return outcome(t);
       }
       check(base===(t.review?.id??null),'STALE_REVIEW');
       if(resolve)check(text(appealId)&&t.appeal?.id===appealId&&t.appeal.base===base,'STALE_APPEAL');
       else check(!t.appeal&&!t.review,'FIRST_REVIEW_ONLY');
       log(id,resolve?'resolve':'review',{id:randomUUID(),key,request,hash,reason,pass,base,appealId});
       return outcome(find(id));
     });
   }
   function appeal(id,reason){
     auth('submitAttempt');return atomic(()=>{
       const t=find(id);check(t.submission&&!t.appeal&&text(reason),'BAD_APPEAL');log(id,'appeal',{id:randomUUID(),base:t.review?.id??null,reason});
     });
   }
   function inspect(id){
     auth('assess');const t=find(id);check(t.student!==user.id,'DENIED');
     return {files:t.files,task:t.body,requirements:t.requirements,observed:t.observed,hints:t.hints,review:t.review,work:t.work,receipt:t.submission,criteria:t.body.criterion,result:outcome(t),history:t.history,appeal:t.appeal};
   }
   function summary(revision){
     auth('report');const tasks=all().filter(t=>t.revision===revision);return report(tasks);
   }
   function flagLoss(id){
     auth('incident');return atomic(()=>{
       const t=find(id);check(outcome(t).status==='lost','NOT_LOST');
       if(t.history.some(e=>e.kind==='incident'))return;
       const eventId=randomUUID();
       log(id,'incident',{kind:'storage',eventId});
       db.prepare('INSERT INTO learn_outbox VALUES(?,?)').run(eventId,JSON.stringify({eventId,failure:'STORAGE_LOSS',stage:'homework'}));
     });
   }
   function signal(id){
     auth('incident');find(id);
     const row=db.prepare("SELECT value FROM learning_events WHERE scope=? AND id=? AND kind='incident'").get(scope,id);
     check(row,'NO_SIGNAL');
     const eventId=JSON.parse(row.value).eventId;
     const record=db.prepare('SELECT signal FROM learn_outbox WHERE id=?').get(eventId??null);
     check(record,'UNBOUND_SIGNAL');
     return JSON.parse(record.signal);
   }
   return {assign,view,hint,submit,observe,review,appeal,inspect,summary,flagLoss,signal};
 }
 return {connect,close:()=>db.close()};
}
module.exports={learning};
