const test=require('node:test'),a=require('node:assert/strict');
const {fixture,files,answer}=require('./learner-fixtures.cjs');
const {accept}=require('./pilot.cjs');
function setup(ctx){
 const x=fixture();ctx.after(()=>x.close());
 const id=x.assign('z'),s=x.role('student','z'),e=x.role('reviewer'),r=x.role('researcher');
 const grade=(i,w)=>{
  const {hash}=s.submit(i,w);
  x.role('observer').observe(i,'independent');
  const cmd={hash,pass:true,reason:'合成初审'};
  e.review(i,cmd);return cmd;
 };
 const cmd=grade(id,answer(s.view(id)));
 return {x,id,s,e,r,cmd,grade};
}
test('first review retry does not resolve an appeal; explicit same-verdict resolution is idempotent',ctx=>{
 const {x,id,s,e,r,cmd}=setup(ctx);
 s.appeal(id,'核对是否漏记');
 const before=e.inspect(id);
 a.equal(e.review(id,cmd).status,'disputed');a.deepEqual(e.inspect(id),before);
 a.equal(r.summary(x.r.id).counts.disputed,1);
 a.throws(()=>e.review(id,{...cmd,operationId:'old',pass:false}),/STALE_REVIEW/);
 const resolve={...cmd,operationId:'confirm',base:before.review.id,appealId:before.appeal.id};
 a.throws(()=>e.review(id,{...resolve,appealId:'wrong'}),/STALE_APPEAL/);
 a.throws(()=>e.review(id,{...resolve,operationId:undefined}),/OPERATION_REQUIRED/);
 a.equal(e.review(id,resolve).status,'passed');a.equal(s.view(id).appeal,null);
 const settled=e.inspect(id);
 a.notEqual(settled.review.id,before.review.id);a.equal(settled.review.appealId,before.appeal.id);
 a.equal(r.summary(x.r.id).passed,1);
 e.review(id,resolve);a.deepEqual(e.inspect(id),settled);
 a.throws(()=>e.review(id,{...resolve,pass:false}),/OPERATION_CONFLICT/);
 s.appeal(id,'再次核对');
 a.equal(e.review(id,resolve).status,'disputed');
 a.throws(()=>e.review(id,{...resolve,operationId:'late'}),/STALE_REVIEW/);
 const next=e.inspect(id);
 e.review(id,{...cmd,operationId:'correct',base:next.review.id,appealId:next.appeal.id,pass:false,reason:'复核后更正'});
 a.equal(e.review(id,cmd).status,'failed');a.equal(s.view(id).feedback,'复核后更正');
 a.equal(r.summary(x.r.id).counts.failed,1);
 a.deepEqual(e.inspect(id).history.slice(-5).map(row=>row.kind),['review','appeal','resolve','appeal','resolve']);
});
test('first assignment and retest use adopted revision; novelty guard covers older revisions too',ctx=>{
 const {x,id,s,r,grade}=setup(ctx);
 const old=r.summary(x.r.id),v=s.view(id);
 const q=accept(x.f,x.f.propose('homework',{base:x.r.hash},[{path:['extension'],value:'另附一份自查表。'}]));
 const send=(mode,n,after)=>x.assign('z',mode,{hash:q.hash,files:files(n),after});
 a.throws(()=>send('independent','z'),/NOT_NOVEL/);
 a.throws(()=>send('retest','fresh',id),/NOT_READY/);
 const fresh=send('independent','fresh');
 a.equal(s.view(fresh).revision,q.id);a.equal(r.summary(q.id).passed,0);
 a.equal(r.summary(q.id).counts.unobserved,1);
 a.throws(()=>send('independent','more'),/USE_RETEST/);
 grade(fresh,answer(s.view(fresh)));
 a.throws(()=>send('retest','more',id),/NOT_READY/);
 a.throws(()=>send('retest','fresh',fresh),/NOT_NOVEL/);
 const retest=send('retest','more',fresh);
 a.equal(s.view(retest).status,'unobserved');a.equal(r.summary(q.id).assigned,1);
 a.deepEqual(r.summary(x.r.id),old);a.deepEqual(s.view(id),v);
});
for(const copy of [true,false])test('retest with changed duplicate groups and missing dates, copy='+copy,ctx=>{
 const {x,id,s,grade,r,e}=setup(ctx);
 const batch=[...files('changed'),...files('other').slice(0,2)].map((f,i)=>({...f,id:'f'+(i+1),
  name:['甲','乙','乙','丙','甲'][i],date:[0,3].includes(i)?'':'2026-01-02'}));
 const next=x.assign('z','retest',{files:batch,after:id}),w=answer(s.view(next));
 if(!copy)w.exceptions=[['f1','name'],['f5','name'],['f2','name'],['f3','name'],['f1','date'],['f4','date']]
  .map(([id,type])=>({id,type,reason:type==='name'?'同名保留并分目录归档':'向提供者核实日期'}));
 grade(next,w);
 const result=e.inspect(next).result;
 a.equal(result.status,copy?'failed':'passed');a.equal(result.result.uncovered.length,copy?4:0);
 a.equal(result.result.spurious,copy);a.equal(r.summary(x.r.id).passed,copy?0:1);
 a.equal(s.view(id).status,'passed');
});
