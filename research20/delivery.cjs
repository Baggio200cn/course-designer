'use strict';
const {authorize,check,digest}=require('./boundary.cjs');
const {randomUUID}=require('node:crypto');
const {validate,dependencies,materialize}=require('./products.cjs');
const {replace}=require('../src/main/services/artifact-revision.service');
const {trace}=require('./maps.cjs');
const issuers=new WeakMap();
function delivery(store,h){
 const {db,transaction}=store;
 const key=authorize(h.principal,h.resource,'read');
 const binding=structuredClone(h.binding);
 const {space,course,lesson}=h.resource;
 const session=store.session(h.principal,h.resource);
 db.exec(`CREATE TABLE IF NOT EXISTS delivery_history(
   n INTEGER PRIMARY KEY,scope TEXT NOT NULL,id TEXT NOT NULL,stage TEXT NOT NULL,
   state TEXT NOT NULL,data TEXT NOT NULL,UNIQUE(scope,id,state))`);
 const latest=(stage,state='adopted')=>JSON.parse(db.prepare('SELECT data FROM delivery_history WHERE scope=? AND stage=? AND state=? ORDER BY n DESC LIMIT 1').get(key,stage,state)?.data||'null');
 const get=(id,state)=>JSON.parse(db.prepare('SELECT data FROM delivery_history WHERE scope=? AND id=? AND state=?').get(key,id,state)?.data||'null');
 function put(row,state){
   db.prepare('INSERT INTO delivery_history(scope,id,stage,state,data) VALUES(?,?,?,?,?)').run(key,row.id,row.stage,state,JSON.stringify(row));
   const saved=get(row.id,state);
   check(digest(saved)===digest(row),'READBACK');
   return saved;
 }
 function guard(action){
   check(authorize(h.principal,h.resource,'read')===key&&authorize(h.principal,h.resource,action)===key,'CROSS_SCOPE');
   check(h.flags.delivery===true&&h.flags.version===h.version&&h.flags.space===space,'DISABLED');
   check(h.source&&h.isLoaded(h.source)&&binding.space===space&&binding.course===course&&binding.lesson===lesson&&
     h.source.space===space&&h.source.course===course&&String(h.source.lesson)===lesson&&h.source.version===binding.version,'SOURCE_SCOPE');
   const state=session.read();
   if(action!=='read')check(!state.paused,'PAUSED');
   return state;
 }
 function confirmBlueprint({id,hash,accept}){
   return transaction(()=>{
     const s=guard('confirmBlueprint'),b=s.snapshots.at(-1);
     check(accept===true&&b&&b.id===id&&b.hash===hash&&digest(b.candidate)===hash&&
       b.source===digest(h.source)&&b.constraints===digest(s.decisions),'STALE_BLUEPRINT');
     check(!trace(b.candidate.map).gaps.length,'MISSING_EVIDENCE');
     return get(id,'adopted')||put({id,hash,stage:'blueprint',source:b.source,body:b.candidate,
       constraints:b.constraints,confirmationId:randomUUID()},'adopted');
   });
 }
 function upstream(stage,options={}){
   const s=guard('read'),blueprint=latest('blueprint');
   check(blueprint&&blueprint.source===digest(h.source)&&blueprint.constraints===digest(s.decisions),'NEED_CONFIRMED_BLUEPRINT');
   const refs=[{stage:'blueprint',id:blueprint.id,hash:blueprint.hash}];
   const inputs={blueprint:blueprint.body};
   for(const dep of dependencies(stage,options)){
     const row=latest(dep);check(row,'NEED_'+dep.toUpperCase());
     active(row);
     refs.push({stage:dep,id:row.id,hash:row.hash});inputs[dep]=row.body;
   }
   return {refs,inputs};
 }
 function active(row){
   const ctx=upstream(row.stage,row.options);
   check(digest(ctx.refs)===digest(row.inputRefs),'STALE_INPUT');
   check(row.hash===digest(row.body),'INVALID_CONTENT');validate(row.stage,row.body,ctx.inputs);return ctx;
 }
 function prepare(stage,options={}){
   guard('propose');
   const {refs,inputs}=upstream(stage,options);
   const {plan,map}=inputs.blueprint;
   return {schema:'task-envelope/v2',spaceRef:space,courseId:course,lessonId:lesson,stage,purpose:'draft',
     snapshot:refs[0].hash,source:digest(h.source),inputRefs:refs,targets:map.abilities.map(s=>s.id),
     keep:{minutes:plan.totalMinutes,assessment:map.tasks,sourceRefs:map.knowledge.map(k=>[k.id,k.source,k.version])},
     next_steps:['检查交付','保存候选','核对后另行采用'],unresolved:['课堂效果待观察'],
     usage:{tokens:null,cost:null},inputs};
 }
 function propose(stage,options={},changes){
   return transaction(()=>{
     const s=guard('propose');
     const previous=latest(stage),base=previous?.hash||null;
     const opts={followSlides:options.followSlides===true};
     if(changes){check(previous&&options.base===base,'STALE_BASE');active(previous);opts.followSlides=previous.options.followSlides;}
     const {inputs,...envelope}=prepare(stage,opts);
     let body,paths=[];
     if(changes){
       check(Array.isArray(changes)&&changes.length,'NO_CHANGE');
       body=previous.body;
       for(const {path,value} of changes){
         check(Array.isArray(path)&&h.editable(stage,path)&&typeof value==='string'&&value.trim(),'SCOPE');
         const label=JSON.stringify(path);check(!paths.includes(label),'DUPLICATE_PATH');
         const next=replace({content:body},path,value);
         check(digest(next)!==digest(body),'NO_CHANGE');body=next;paths.push(label);
       }
       materialize(stage,body);
       if(stage==='ppt'&&body.pages[0].title!==previous.body.pages[0].title)paths.push(JSON.stringify(['pages',0,'title']));
       if(stage==='design')body.steps.forEach((step,i)=>{
         if(step.action!==previous.body.steps[i].action)paths.push(JSON.stringify(['steps',i,'action']));
       });
     }else{
       body=h.render(stage,structuredClone(inputs));paths=['/'];
     }
     validate(stage,body,inputs);
     const hash=digest(body);check(hash!==base||digest(previous.inputRefs)!==digest(envelope.inputRefs),'NO_CHANGE');
     const id=randomUUID(),epoch=s.seq;
     return put({...envelope,id,proposalId:id,idempotencyKey:id,options:opts,allowedPaths:paths,
       ...(stage==='homework'&&previous?{previousExtension:previous.body.extension}:{}),
       baseArtifact:previous?.id||null,base,epoch,body,hash,expires:Date.now()+300000},'proposed');
   });
 }
 function live(row){
   const s=guard('propose');
   check(row&&row.expires>Date.now()&&row.epoch===s.seq&&!get(row.id,'cancelled'),'EXPIRED');
   const prior=latest(row.stage);
   check((prior?.hash||null)===row.base&&(prior?.id||null)===row.baseArtifact,'STALE_BASE');
   const ctx=active(row);validate(row.stage,row.body,ctx.inputs);
 }
 function save({id,hash,accept}){
   return transaction(()=>{
     guard('saveCandidate');
     const p=get(id,'proposed');check(accept===true&&p?.hash===hash&&p,'UNCONFIRMED');
     const prior=get(id,'candidate');if(prior)return prior;
     live(p);
     return put({...p,confirmationId:randomUUID(),readbackHash:digest(p.body),unmet:[]},'candidate');
   });
 }
 function adopt({id,hash,confirmationId,accept}){
   return transaction(()=>{
     guard('adoptDelivery');
     const p=get(id,'candidate');
     check(p&&accept===true&&p.hash===hash&&p.confirmationId===confirmationId,'ADOPTION_REQUIRED');
     const prior=get(id,'adopted');if(prior){check(latest(p.stage).id===id,'SUPERSEDED');active(prior);return prior;}
     live(p);return put({...p,adoptionId:randomUUID()},'adopted');
   });
 }
 function cancel(id){
   return transaction(()=>{
     guard('pause');const p=get(id,'proposed');check(p&&!get(id,'adopted'),'NOT_PENDING');
     return get(id,'cancelled')||put({stage:p.stage,id},'cancelled');
   });
 }
 function preview(stage){
   guard('read');const p=latest(stage);check(p,'NOT_ADOPTED');active(p);return p;
 }
 function status(stage){
   guard('read');const row=latest(stage);if(!row)return {stage,status:'missing'};
   try{active(row);return {stage,status:'current',hash:row.hash}}
   catch(e){if(!e.code)throw e;return {stage,status:'review',reason:e.code,gap:e.gap,hash:row.hash}}
 }
 function board(){
   guard('read');
   const b=latest('blueprint');
   return {blueprint:b?.id,rows:Object.keys(require('./products.cjs').required).map(stage=>{
     const summary=status(stage);
     const pending=latest(stage,'candidate');
     if(pending&&pending.id!==latest(stage)?.id&&!get(pending.id,'adopted')){
       try{live(pending);return {...summary,pending};}catch(e){if(!e.code)throw e;}
     }
     return summary;
   })};
 }
 function exportReady(stage,host){check(host===h,'CROSS_SCOPE');guard('exportDelivery');return preview(stage)}
 const client={exportReady,confirmBlueprint,prepare,propose,save,adopt,cancel,preview,status,board};
 issuers.set(client,()=>{guard('releaseTask');return preview('homework')});
 return client;
}
module.exports={delivery,releaseTask:client=>{check(issuers.has(client),'UNTRUSTED');return issuers.get(client)()}};
