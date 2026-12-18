const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {improvement,historicalSignal}=require('./improvement.cjs');
const {fixture,answer}=require('./learner-fixtures.cjs');
const scope={domain:'improvement',space:'lab',course:'regression',purpose:'offline',lesson:'1'};
const analyst=()=>({id:'analyst',grants:[{...scope,actions:['readSignal','replay'],until:100}]});
test('N15 signed-in domains stay separate, replay old, current and mutant on same public inputs',async ctx=>{
 const dir=fs.mkdtempSync(path.resolve('../../output/h20-s4/replay-'));console.log(dir);
 const file=path.join(dir,'synthetic.db'),x=fixture(file);
 const service=improvement(path.join(dir,'quality.db'),scope,()=>1);
 ctx.after(()=>{x.close();service.close()});
 const actor=analyst(),api=service.connect(actor);
 const course=service.source('course'),learn=service.source('learning');
 const id=x.assign('PRIVATE'),s=x.role('student','PRIVATE'),support=x.role('support');
 s.submit(id,answer(s.view(id)));
 a.throws(()=>support.signal(id));a.throws(()=>s.signal(id));
 const fault=new DatabaseSync(file);fault.prepare('DELETE FROM works WHERE id=?').run(id);fault.close();
 support.flagLoss(id);
 const signal=support.signal(id),before=s.view(id),original=x.f.preview('homework');
 a.throws(()=>x.role('support','op',{...x.res,batch:'other'}).signal(id));
 a.throws(()=>historicalSignal(x.h));
 x.h.principal.grants[0].actions.push('reportIncident');
 const incident=historicalSignal(x.h);
 for(const bad of [{...signal,text:'PRIVATE'},{...signal,eventId:'PRIVATE'},{...signal,failure:'PREFERENCE'},incident,{...signal,stage:'other'}])a.throws(()=>learn(bad));
 a.throws(()=>course(signal));a.deepEqual(api.list(),[]);
 for(let i=0;i<2;i++){course(incident);learn(signal)}
 a.equal(api.list().length,2);a.ok(api.list().every(x=>x.count===1));
 a.throws(()=>service.connect(x.h.principal).list());a.throws(()=>service.connect(x.user('student','PRIVATE')).list());
 a.throws(()=>x.l.connect(actor,x.res).view(id));
 a.throws(()=>improvement(file,scope));
 await a.rejects(api.replay('unknown'));
 const evidence=[];
 for(const kind of ['STORAGE_LOSS','RECHECK_MISMATCH']){
  const proof=await api.replay(kind);
  a.equal(proof.verdict,'engineering-only');
  for(const secret of ['PRIVATE',signal.eventId,id])a.ok(!JSON.stringify(proof).includes(secret));
  evidence.push(proof);
 }
 a.deepEqual(x.f.preview('homework'),original);a.deepEqual(s.view(id),before);
 a.equal(api.publish,undefined);actor.grants=[];a.throws(()=>api.list());
 fs.writeFileSync(path.join(dir,'paired.json'),JSON.stringify(evidence,null,2));
});
test('reject every off-domain store mapping before schema writes',()=>{
 const dir=fs.mkdtempSync(path.resolve('../../output/h20-s4/isolation-'));
 const open=[require('./memory.cjs').open,require('./learning.cjs').learning,f=>improvement(f,scope)];
 for(const [i,init] of open.entries()){
  const file=path.join(dir,i+'.db');
  init(file).close();
  const bytes=fs.readFileSync(file);
  for(const attempt of open.filter(x=>x!==init)){
   a.throws(()=>attempt(file),/SEPARATE_STORE/);
   a.deepEqual(fs.readFileSync(file),bytes);
  }
 }
});
