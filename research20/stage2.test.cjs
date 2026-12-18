const t=require('node:test'),a=require('node:assert/strict');
const {open}=require('./memory.cjs'),{pilot,setup,accept}=require('./pilot.cjs'),{delivery}=require('./delivery.cjs'),{workspace}=require('./blueprint.cjs');
function init(ctx){
 const db=open(':memory:'),h=pilot(),f=setup(db,h);ctx.after(()=>db.close());
 return {db,h,f};
}
t('separate explicit blueprint confirmation',()=>{
 const db=open(':memory:'),h=pilot(),f=delivery(db,h);
 const api=workspace(db,h),{offer}=api('turn',{seq:0,text:'请直接起草示范方案'});
 api('confirmCandidate',{...offer,accept:true});a.throws(()=>f.propose('design'),/NEED_CONFIRMED/);
 a.throws(()=>f.confirmBlueprint(offer),/STALE/);
 h.principal.grants[0].actions=['read','saveCandidate'];a.throws(()=>f.confirmBlueprint({...offer,accept:true}),/SCOPE/);db.close();
});
t('standalone exercises, conditional slides, design duration',ctx=>{
 const {f}=init(ctx);accept(f,f.propose('homework'));
 const d=accept(f,f.propose('design'));a.equal(d.body.steps[0].kind,'diagnostic');
 a.equal(d.body.steps.reduce((n,v)=>n+v.minutes,0),45);
 a.throws(()=>f.propose('lecture',{followSlides:true}),/NEED_PPT/);
 a.deepEqual(f.propose('lecture').inputRefs.map(x=>x.stage),['blueprint','design']);
});
t('adoption distinct from proposal and candidate, cancelled and stale results denied',ctx=>{
 const {f,db,h}=init(ctx),p=f.propose('homework'),q=f.propose('homework');
 const c=f.save({...p,accept:true});a.equal(f.save({...p,accept:true}).confirmationId,c.confirmationId);
 a.throws(()=>f.preview('homework'));a.throws(()=>f.adopt({...p,accept:true}));
 f.adopt({...c,accept:true});a.throws(()=>f.save({...q,accept:true}),/STALE/);
 const r=f.propose('quiz');f.cancel(r.id);a.throws(()=>f.save({...r,accept:true}),/EXPIRED/);
 const u=f.propose('quiz');const api=workspace(db,h);api('turn',{seq:api('read').seq,text:'暂停'});
 a.throws(()=>f.save({...u,accept:true}));api('resume',{seq:api('read').seq});a.throws(()=>f.save({...u,accept:true}));
});
t('local edit preserves other branches and rejects unrelated paths',ctx=>{
 const {f}=init(ctx);
 for(const s of ['design','ppt','lecture','video','homework','quiz'])accept(f,f.propose(s,{followSlides:s==='lecture'}));
 const hashes=['lecture','video','quiz'].map(s=>f.preview(s).hash);
 const base=f.preview('homework').hash;
 const edit=(path,value)=>f.propose('homework',{base},[{path:[path],value}]);
 a.throws(()=>edit('criterion','新评分'));a.throws(()=>edit('extension',f.preview('homework').body.extension),/NO_CHANGE/);
 accept(f,edit('extension','补交重名处置说明。'));
 a.deepEqual(['lecture','video','quiz'].map(s=>f.preview(s).hash),hashes);
 accept(f,f.propose('ppt',{base:f.preview('ppt').hash},[{path:['caption'],value:'新课件'}]));
 for(const s of ['lecture','video'])a.equal(f.status(s).status,'review');
 for(const s of ['design','quiz','homework'])a.equal(f.status(s).status,'current');
});
t('authority and source change',ctx=>{
 const {h,f}=init(ctx),p=f.propose('quiz');
 h.source.knowledge[0].source='新资料';a.throws(()=>f.save({...p,accept:true}));
 h.resource.lesson='2';a.throws(()=>f.prepare('homework'));
});
t('six styles plus fourth frames, retain duration and narration',ctx=>{
 const {f}=init(ctx);
 for(const s of ['design','lecture','video'])accept(f,f.propose(s));
 const old=f.preview('video'),changes=old.body.shots.map((_,i)=>({path:['shots',i,'artDirection'],value:'蓝色线描'}));
 for(const field of ['visual','startFrame','endFrame'])changes.push({path:['shots',3,field],value:'局部放大重名处理'+field});
 a.throws(()=>f.propose('video',{base:old.hash},[...changes,{path:['shots',3,'narration'],value:'换稿'}]));
 const next=accept(f,f.propose('video',{base:old.hash},changes));
 for(const [i,x]of next.body.shots.entries()){
  a.equal(x.artDirection,'蓝色线描');a.equal(x.narration,old.body.shots[i].narration);a.equal(x.seconds,10);
  if(i!==3)a.equal(x.visual,old.body.shots[i].visual);
 }
});
t('empty report and no phantom skill',ctx=>{
 const {f,h}=init(ctx);accept(f,f.propose('design'));
 a.equal(f.propose('report').body.actual,null);
 const render=h.render;h.render=(s,i)=>({...render(s,i),kind:'choice'});
 a.throws(()=>f.propose('homework'),/REQUIRED/);
});
t('cannot export via other identity or after export revoked',ctx=>{
 const {f,h}=init(ctx);accept(f,f.propose('homework'));a.throws(()=>f.exportReady('homework',pilot()),/CROSS/);
 h.principal.grants[0].actions=h.principal.grants[0].actions.filter(x=>x!=='exportDelivery');
 a.throws(()=>f.exportReady('homework',h),/SCOPE/);a.ok(f.preview('homework'));
});
t('expired offers and modified client result cannot replace current draft',ctx=>{
 const {f}=init(ctx),p=f.propose('design');
 const old=p.body.goal;p.body.goal='改变目标';
 const c=f.save({...p,accept:true});a.equal(c.body.goal,old);
 ctx.mock.method(Date,'now',()=>p.expires+1);a.throws(()=>f.adopt({...c,accept:true}),/EXPIRED/);
 a.equal(f.status('design').status,'missing');
});
t('unapproved fields remain blocked during adoption',ctx=>{
 const {f,h}=init(ctx),c=f.save({...f.propose('quiz'),accept:true});
 h.principal.grants[0].actions=h.principal.grants[0].actions.filter(x=>x!=='adoptDelivery');
 a.throws(()=>f.adopt({...c,accept:true}),/SCOPE/);a.throws(()=>f.preview('quiz'));
});
