'use strict';
const {confirmSchedule}=require('../src/main/services/teaching-plan-contract.service');
const {check}=require('./boundary.cjs');
const packs={
 demonstration:['demonstrate','practice','review'],
 inquiry:['diagnostic','explain','practice','review'],
 critique:['explain','practice','review'],
 schoolFive:['explain','demonstrate','practice','practice','review']
};
function compose(source,method){
 check(Object.hasOwn(packs,method)&&source.approvedPacks?.includes(method+'@1'),'UNLICENSED_PACK');
 check(method!=='schoolFive'||source.school==='广纺织','SCHOOL_SCOPE');
 check(source.risk==='low'||(source.risk==='hazard'&&source.safetyVerified===true),'SAFETY_FIRST');
 check(method!=='inquiry'||source.risk==='low','DIAGNOSTIC_RISK');
 const kinds=packs[method];
 const minutes=source.minutes;
 check(Number.isInteger(minutes)&&minutes>=kinds.length,'DURATION');
 const pointIds=source.knowledge.map(k=>k.id);
 const activities=kinds.map((kind,i)=>({
   kind,minutes:Math.floor(minutes/kinds.length)+(i<minutes%kinds.length?1:0),pointIds,
   evidence:kind==='diagnostic'?'先预测风险，不计成绩':source.work.artifact,
   ...(kind==='practice'?{rubric:source.work.criterion}:{})
 }));
 const result=confirmSchedule({points:source.knowledge,sourceFingerprint:source.version},{
  totalMinutes:minutes,lessons:[{session:source.lesson,minutes,activities}]
 },{diagnosticAllowed:method==='inquiry'&&source.risk==='low'});
 return {...result,method:method+'@1',rationale:method==='inquiry'?'低风险任务先观察起点，再讲解和独立复做。':
   method==='demonstration'?'先示范操作，再由学员独立复做。':method==='critique'?'以作品标准组织互评。':'采用本校已授权步骤。'};
}
module.exports={compose};
