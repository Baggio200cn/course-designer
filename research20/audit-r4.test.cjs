'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {open}=require('./memory.cjs'),{workspace}=require('./blueprint.cjs'),lab=require('./lab.cjs');
function check(ctx){
 const db=open(':memory:'),host=lab();ctx.after(()=>db.close());
 let api=workspace(db,host);
 return (text,expected,relation)=>{
   const r=api('turn',{text,seq:api('read').seq});
   if(!expected){assert.ok(!r.offer);assert.ok(!api('read').last);return;}
   if(expected==='avoid'&&!r.offer){assert.equal(r.decision.action,'clarify');return;}
   const o=r.offer;assert.ok(o,'expected proposal');
   const method=o.candidate.plan.method;
   if(expected==='avoid')assert.notEqual(method,'critique@1');else assert.equal(method,expected+'@1');
   if(relation)assert.equal(o.candidate.methodRules.find(x=>x.action==='select')?.relation,relation);
   const saved=api('confirmCandidate',{id:o.id,hash:o.hash,accept:true});
   api=workspace(db,host);const last=api('read').last;
   assert.equal(saved.receipt.hash,o.hash);assert.equal(last.hash,o.hash);
   assert.deepEqual(last.candidate,o.candidate);assert.equal(last.candidate.plan.method,method);
   console.log(JSON.stringify({text,method,hash:last.hash,rules:last.candidate.methodRules}));
 };
}
for(const row of [
 ['直接起草，采用同伴评价','critique'],
 ['请直接起草，采用示范但不要互评','demonstration'],
 ['请直接起草，先示范','demonstration','sequence'],
 ['请直接起草，互评不用了改成示范','demonstration','replacement'],
 ['直接起草，不考虑互评','avoid'],
 ['直接起草，互评先放一放','avoid'],
 ['请直接起草，不要示范也不要互评','inquiry']
])test(row[0],ctx=>check(ctx)(...row));
test('本次排除，重开后可明确选用',ctx=>{
 const run=check(ctx);run('这次不用互评，请直接起草','demonstration');run('请直接起草互评方案','critique');
});
for(const row of [
 ['请直接起草，先示范再练习','demonstration','sequence'],
 ['直接起草，互评改成先试','inquiry','replacement'],
 ['请直接起草，把示范换成互评','critique','replacement'],
 ['请直接起草，可能把示范换成互评'],
 ['请直接起草，不要把互评改成示范'],
 ['请比较“先示范再练习”和“互评改成先试”'],
 ['先示范再练习合适吗？'],
 ['直接起草，先示范还是互评还没定']
])test(row[0],ctx=>check(ctx)(...row));
