const t=require('node:test'),a=require('node:assert/strict');
const {open}=require('./memory.cjs'),{workspace}=require('./blueprint.cjs'),lab=require('./lab.cjs');
function scenario(ctx){
 const db=open(':memory:'),h=lab();ctx.after(()=>db.close());
 let api=workspace(db,h);
 const turn=text=>api('turn',{seq:api('read').seq,text});
 const reopen=()=>{api=workspace(db,h);return api('read')};
 function verify(text,method){
   const {offer}=turn(text);
   a.ok(offer,'no proposal');a.equal(offer.candidate.plan.method,method+'@1');
   const {id,hash}=offer;
   const r=api('confirmCandidate',{id,hash,accept:true});
   a.deepEqual(r.last.candidate,offer.candidate);a.deepEqual(reopen().last.candidate,offer.candidate);
   return offer;
 }
 return {turn,reopen,verify};
}
for(const [text,method] of [
 ['这次避开互评，请直接起草','demonstration'],
 ['我不希望互评，直接起草','demonstration'],
 ['请直接起草，先别用互评但采用示范','demonstration'],
 ['请直接起草，采用示范但别用互评','demonstration'],
 ['这轮不采用示范而改用互评，请直接起草','critique'],
 ['请直接起草，不用互评也不用示范，改用先试','inquiry'],
 ['请直接起草，采用互评','critique'],
 ['请直接起草，资料里提到互评，实际选用示范','demonstration'],
 ['请直接起草，用先试而非互评','inquiry'],
 ['互评不采用，示范优先，请直接起草','demonstration'],
 ['请直接起草，互评只是举例','demonstration']
])t(text,ctx=>scenario(ctx).verify(text,method));
for(const text of ['请直接起草，互评或示范还没定','请直接起草，可能用互评','请直接起草，不排除互评','请直接起草，示范和互评二选一']){
 t(text,ctx=>{const x=scenario(ctx),r=x.turn(text);a.ok(!r.offer);a.equal(r.decision.action,'clarify');a.deepEqual(x.reopen().understanding,[])});
}
t('once only, then explicitly choose after reopen',ctx=>{
 const x=scenario(ctx);x.verify('这次不要互评，请直接起草','demonstration');
 a.deepEqual(x.reopen().understanding,[]);x.verify('请直接起草互评方案','critique');
});
t('persistent exclusions survive explicit requests',ctx=>{
 const x=scenario(ctx);x.turn('本课程始终禁止互评');x.reopen();
 a.ok(!x.turn('请直接起草互评方案').offer);
});
