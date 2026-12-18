const test=require('node:test'),a=require('node:assert/strict');
const {fixture,files,answer}=require('./learner-fixtures.cjs');
const {DatabaseSync}=require('node:sqlite'),{learning}=require('./learning.cjs');
const fs=require('node:fs'),path=require('node:path');
function init(ctx){const x=fixture();ctx.after(()=>x.close());return x}
test('frozen cohort, immutable work, receipts, loss and reopened aggregate',()=>{
 const dir=fs.mkdtempSync(path.resolve('../../output/h20-s4/cohort-')),file=path.join(dir,'learning.db');
 const x=fixture(file),{assign,role,r,res,user}=x;
 const before=x.f.preview('homework');
 const statuses=['passed','failed','assisted','insufficient','lost','disputed','unobserved','review'];
 const proof=[];
 for(const status of statuses){
  const id=assign(status),s=role('student',status),work=answer(s.view(id));
  if(status!=='unobserved'){
   if(status==='failed'){work.manifest.pop();work.log.at(-1).action='未保留'}
   if(status==='insufficient')delete work.log;
   const receipt=s.submit(id,work);a.deepEqual(s.submit(id,work),receipt);
   a.throws(()=>s.submit(id,{...work,grade:100}),/IMMUTABLE/);
   role('observer').observe(id,status==='assisted'?'assisted':'independent');
   if(!['review','lost'].includes(status))role('reviewer').review(id,{hash:receipt.hash,reason:'合成复核：处理理由已核对',pass:true});
   if(status==='disputed')s.appeal(id,'请求复核');
   if(status==='lost'){
    const fault=new DatabaseSync(file);fault.prepare('DELETE FROM works WHERE id=?').run(id);fault.close();
    role('support').flagLoss(id);role('support').flagLoss(id);
   }
  }
  const actual=s.view(id).status;a.equal(actual,status);proof.push({status,actual});
 }
 const summary=role('researcher').summary(r.id);
 a.deepEqual(summary.counts,Object.fromEntries(statuses.map(k=>[k,1])));
 a.equal(summary.assigned,8);a.equal(summary.submitted,7);a.equal(summary.perIndependent,0.5);a.equal(summary.perAssigned,0.125);
 a.equal(summary.observedLosses,1);a.deepEqual(x.f.preview('homework'),before);
 x.close();
 const reopened=learning(file,()=>101);
 a.deepEqual(reopened.connect(user('researcher'),res).summary(r.id),summary);reopened.close();
 const inspect=new DatabaseSync(file,{readOnly:true});
 const events=inspect.prepare('select signal from learn_outbox').all();a.equal(events.length,1);
 inspect.close();fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify({summary,proof,events},null,2));console.log(dir);
});
test('withdraw prompts, new material, timed retest, freeze historical evaluation',ctx=>{
 const x=init(ctx),s=x.role('student','a'),p=x.assign('a','practice');
 for(const level of [1,2,3,3]){a.ok(s.hint(p).allowed);a.equal(s.view(p).hints.at(-1).level,level)}
 s.submit(p,answer(s.view(p)));x.role('observer').observe(p,'independent');a.equal(s.view(p).status,'assisted');
 a.throws(()=>x.assign('a'),/NOVEL/);
 const id=x.assign('a','independent',{files:files(5)});a.ok(!s.hint(id).allowed);a.equal(s.view(id).hints.length,0);
 const w=answer(s.view(id));w.manifest.push(w.manifest[0]);s.submit(id,w);
 a.equal(s.view(id).status,'insufficient');x.role('observer').observe(id,'independent');a.equal(s.view(id).status,'failed');
 const repeat=()=>x.assign('a','retest',{files:files(6),after:id,delay:900});
 a.throws(repeat,/NOT_READY/);x.advance(901);const next=repeat();
 a.equal(s.view(id).status,'failed');const receipt=s.submit(next,answer(s.view(next)));
 x.role('observer').observe(next,'independent');a.equal(s.view(next).status,'review');
 x.role('reviewer').review(next,{hash:receipt.hash,pass:false,reason:'理由不足'});a.equal(s.view(next).status,'failed');
 s.appeal(next,'复核理由');a.equal(s.view(next).status,'disputed');
 const audit=x.role('reviewer').inspect(next);
 x.role('reviewer').review(next,{base:audit.review.id,appealId:audit.appeal.id,operationId:'resolve',hash:receipt.hash,pass:true,reason:'已重新核实理由'});a.equal(s.view(next).status,'passed');
 a.equal(x.role('researcher').summary(x.r.id).passed,1);
});
test('no learner cross-read, purpose swap, private Coach bleed, or self-award',ctx=>{
 const x=init(ctx),id=x.assign('a');
 for(const r of [{...x.res,batch:'b'},{...x.res,space:'other'},{...x.res,purpose:'coach'}])a.throws(()=>x.role('student','a',r).view(id));
 const s=x.role('student','a');a.throws(()=>x.role('student','b').view(id));a.throws(()=>s.inspect(id));a.throws(()=>s.summary(x.r.id));
 a.throws(()=>x.l.connect(x.h.principal,x.h.resource).view(id));
 a.throws(()=>s.submit(id,{run:'other',input:'other'}));
 const w=answer(s.view(id));s.submit(id,w);a.throws(()=>x.role('observer','a').observe(id,'independent'));
 a.throws(()=>x.role('reviewer','a').inspect(id));a.throws(()=>s.review(id,{}));
 const u=x.user('student','a');const api=x.l.connect(u,x.res);u.grants=[];a.throws(()=>api.view(id));
});
test('explicit release, provenance, input and pinned adoption',ctx=>{
 const x=init(ctx);a.throws(()=>x.assign('a','independent',{accept:false}));
 a.throws(()=>x.role('publisher').assign({preview:()=>x.r},{accept:true,student:'a',mode:'independent'}));
 a.throws(()=>x.assign('a','independent',{hash:'other'}));const id=x.assign('a');
 const s=x.role('student','a'),p=s.view(id);
 const {accept}=require('./pilot.cjs');
 accept(x.f,x.f.propose('homework',{base:x.r.hash},[{path:['extension'],value:'附自查记录'}]));
 a.deepEqual(p,s.view(id));a.throws(()=>x.assign('b'));
});
test('practice feedback is personal and incomplete logs cannot certify independence',ctx=>{
 const x=init(ctx),s=x.role('student','a'),id=x.assign('a'),w=answer(s.view(id));
 a.equal(x.role('researcher').summary(x.r.id).perIndependent,null);
 w.manifest.pop();w.log.at(-1).action='未保留';
 s.submit(id,w);x.role('observer').observe(id,'independent');
 const p=x.assign('a','practice',{files:files(20)});
 a.match(s.hint(p).message,/缺原件/);
 const b=x.role('student','b'),q=x.assign('b','practice');
 a.doesNotMatch(b.hint(q).message,/上次/);
 const flipped=files('a').reverse();flipped[0].name='改名';
 a.throws(()=>x.assign('a','retest',{files:flipped,after:id}),/NOT_NOVEL/);
 const j=x.assign('b','independent',{files:files(22)}),v=answer(b.view(j));
 v.log[0].action='未保留';b.submit(j,v);x.role('observer').observe(j,'independent');
 a.equal(b.view(j).status,'insufficient');
});
test('reviewer sees the pinned task and cannot override missing required self-check',ctx=>{
 const x=init(ctx),id=x.assign('a'),s=x.role('student','a'),v=s.view(id),w=answer(v);
 delete w.selfCheck;
 const receipt=s.submit(id,w);x.role('observer').observe(id,'independent');
 const reviewer=x.role('reviewer'),audit=reviewer.inspect(id);
 a.deepEqual(audit.files,v.files);a.deepEqual(audit.task,v.task);
 a.equal(reviewer.review(id,{hash:receipt.hash,pass:true,reason:'模拟误判'}).status,'insufficient');
});
