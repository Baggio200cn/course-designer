const {rank}=require('./route.cjs'),a=require('node:assert/strict'),t=require('node:test');
const task={scope:'lab',suite:'A',classification:'synthetic',needs:['json'],budget:0,latencyTarget:200,costTarget:1,approved:['a@1','b@1']};
const model={mode:'fixture',id:'a',version:'1',scope:'lab',suite:'A',privacy:'synthetic',skills:['json'],billingPending:false,ceiling:0,cost:0,ms:200,permitted:true,marks:{professional:100,dialogue:100,retention:100,reasoning:100,tools:100}};
t('same frozen trial, no live fallback',()=>{
 const b={...model,id:'b',marks:{...model.marks,professional:0}};
 a.deepEqual(rank([b,model],task).map(r=>r.score),[100,75]);
 for(const delta of [{suite:'B'},{skills:[]},{billingPending:true},{ceiling:1},{privacy:'raw'},{mode:'live'},{permitted:false},{marks:{}}])a.throws(()=>rank([{...model,...delta}],task),/NO_VERIFIED_ROUTE/);
 a.throws(()=>rank([model],task,false));a.throws(()=>rank([{...model,mode:'live'}],task,false));
});
