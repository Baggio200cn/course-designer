'use strict';
const {check}=require('./boundary.cjs');
const weights=Object.freeze({professional:25,dialogue:20,retention:20,reasoning:15,tools:10,speed:5,cost:5});
const valid=x=>Number.isFinite(x)&&x>=0;
function rank(catalog,task,trialOnly=true){
 const {scope,suite,needs,budget,latencyTarget,costTarget,classification,approved}=task;
 check(scope&&suite&&classification&&Array.isArray(needs)&&needs.length&&valid(budget)&&latencyTarget>0&&costTarget>0,'BAD_TASK');
 const result=[];
 for(const e of catalog){
   if(!e.id||!e.version||!approved?.includes(e.id+'@'+e.version)||e.scope!==scope||e.suite!==suite||
      e.privacy!==classification||e.permitted!==true||e.billingPending!==false||
      !valid(e.ceiling)||e.ceiling>budget||!needs.every(k=>Array.isArray(e.skills)&&e.skills.includes(k)))continue;
   if(trialOnly ? e.mode!=='fixture' : e.mode!=='live'||!e.verifiedReceipt||!e.verifiedUntil||e.verifiedUntil<=Date.now())continue;
   if(!valid(e.cost)||!valid(e.ms)||e.cost>e.ceiling)continue;
   const marks={...e.marks,speed:e.ms?Math.min(100,100*latencyTarget/e.ms):100,cost:e.cost?Math.min(100,100*costTarget/e.cost):100};
   if(Object.keys(weights).some(k=>!valid(marks[k])||marks[k]>100))continue;
   const score=Object.entries(weights).reduce((sum,[key,w])=>sum+w*marks[key],0)/100;
   result.push({id:e.id,version:e.version,score,trialOnly});
 }
 check(result.length,'NO_VERIFIED_ROUTE');
 return result.sort((a,b)=>b.score-a.score);
}
module.exports={rank,weights};
