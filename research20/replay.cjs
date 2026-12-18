'use strict';
const path = require('node:path');
const root = path.resolve(process.argv[2] || '.');
const {confirmSchedule} = require(path.join(root,'src/main/services/teaching-plan-contract.service'));
const {discussionOnly} = require(path.join(root,'src/shared/teacher-turn-policy'));
const points=[{id:'a',title:'文件整理',disposition:'required',prerequisiteIds:[]}];
const scenarios = [
 ['先讲后练',['explain','practice'],true],
 ['先诊断',['diagnostic','explain','practice'],true],
 ['诊断不能代替验收',['diagnostic','explain'],false],
 ['普通练习先行',['practice','explain'],false],
 ['未核风险',['diagnostic','explain','practice'],false,'unknown'],
 ['危险前置',['diagnostic','explain','practice'],false,'hazard'],
 ['讲解无验收',['explain'],false]
];
const rows=scenarios.map(([name,kinds,expected,risk='low'])=>{
 const activities=kinds.map(kind=>({kind,minutes:5,pointIds:['a'],evidence:'独立交整理清单'}));
 const totalMinutes=activities.length*5;
 try{
  const plan=confirmSchedule({points,sourceFingerprint:'mock'}, {totalMinutes,lessons:[{session:1,minutes:totalMinutes,activities}]},
   {diagnosticAllowed:risk==='low'});
  const actual=plan.lessons[0].activities.map(a=>a.kind).join()===kinds.join();
  return {name,expected,actual,pass:actual===expected,plan};
 }catch(e){if(!e.code || e.code==='MODULE_NOT_FOUND') throw e;
  return {name,expected,actual:false,pass:!expected,error:e.code}}
});
for(const [instruction,expected] of [['请先解释，不改稿。',true],['只修改标题，正文先别动。',false],['暂缓修改，先评一评。',true]]){
 const actual=discussionOnly({instruction});rows.push({instruction,expected,actual,pass:actual===expected});
}
console.log(JSON.stringify({node:process.version,mode:'offline-contract',rows},null,2));
