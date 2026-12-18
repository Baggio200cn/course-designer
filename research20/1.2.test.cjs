const test=require('node:test'),a=require('node:assert/strict'),{authorize}=require('./boundary.cjs');
for(const [domain,action] of [['course','saveCandidate'],['learning','submitAttempt'],['improvement','replay']]){
 test(domain,()=>{
 const r={domain,space:'s',course:'c',lesson:'1',batch:'b',purpose:'test'};
 const p={id:'me',grants:[{...r,actions:[action,'publish','saveCandidate'],until:100}]};
 a.ok(authorize(p,r,action,1));
 for(const key of Object.keys(r))a.throws(()=>authorize(p,{...r,[key]:'other'},action,1));
 for(const bad of ['publish','charge','adopt',...(domain==='course'?[]:['saveCandidate'])])a.throws(()=>authorize(p,r,bad,1));
 a.throws(()=>authorize(p,r,action,100));a.throws(()=>authorize({},r,action,1));
 });}
