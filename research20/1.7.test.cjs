const {compose}=require('./methods.cjs'),fixture=require('./fixture.cjs'),a=require('node:assert/strict'),t=require('node:test');
t('no auto-insertion, no grading probe, preserve duration',()=>{
 const s=fixture();
 for(const name of ['demonstration','inquiry','critique']){
 const r=compose(s,name);a.equal(r.totalMinutes,45);
 if(name==='inquiry')a.equal(r.lessons[0].activities[0].graded,false);
 }
 a.throws(()=>compose(s,'schoolFive'));a.throws(()=>compose(s,'unknown'));
 a.throws(()=>compose({...s,risk:'hazard'},'demonstration'));
 a.throws(()=>compose({...s,risk:'hazard',safetyVerified:true},'inquiry'));
 a.throws(()=>compose({...s,risk:undefined},'inquiry'));
 a.equal(compose({...s,school:'广纺织'},'schoolFive').lessons[0].activities.length,5);
});
t('frozen replay',()=>{
 const r=JSON.parse(require('node:child_process').execFileSync(process.execPath,['research20/replay.cjs']));
 a.equal(r.rows.length,10);a.ok(r.rows.every(x=>x.pass));a.equal(r.rows[2].error,'REQUIRED_COVERAGE_MISSING');
});
