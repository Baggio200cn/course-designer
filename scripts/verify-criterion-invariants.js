'use strict';
// Generated consistency tests for the comparison engine. The expected result
// follows from the input transform, not a second call to the implementation.
// These share templates. Count them as variants, not independent classroom trials.
const {compareCriteria}=require('../src/main/services/criterion-compatibility.service');
const assert=require('node:assert/strict');
const failures=[],totals={},seen=new Set();
function check(id,family,ref,test,want){
  assert(!seen.has(id));seen.add(id);
  const value=compareCriteria([ref],[test],(x,y)=>x===y);
  const key=want?'positive':'negative';
  totals[family]??={positive:0,negative:0,passed:0};
  totals[family][key]++;
  if(value?.standard===want)totals[family].passed++;
  else failures.push({id,family,ref,test,want,actual:value});
}
const data=[
 ['宽度误差','厘米','毫米',10],
 ['跑道长度','千米','米',1000],
 ['投料质量','千克','克',1000],
 ['活动耗时','分钟','秒',60],
 ['制作时长','小时','分钟',60],
 ['成本','元','分',100],
 ['画布面积','平方米','平方厘米',10000]
];
const ops=[['不超过','≤','<','≥'],['不低于','≥','>','≤'],['大于','>','≥','<'],['低于','<','≤','>']];
for(const [metric,big,small,factor] of data){
 for(const [op,exact,edge,swapped] of ops){
  for(const x of [0,1,7,103]){
   const y=x*factor;
   const ref=metric+op+x+big;
   const make=(symbol,n)=>metric+symbol+n+small;
   const id=metric+'-'+op+'-'+x;
   check(id+'-exact','conversion',ref,make(exact,y+'.00'),true);
   check(id+'-reverse','direction',ref,make(swapped,y),false);
   check(id+'-open','endpoints',ref,make(edge,y),false);
   check(id+'-off-one','value',ref,make(exact,y+1),false);
   check(id+'-conditional','negated',ref,'无需满足'+make(exact,y),false);
  }
 }
 for(const sign of ['≥','>'])for(const end of ['≤','<']){
  const reference=metric+sign+2+big+'且'+end+8+big;
  const interval=(l,r)=>metric+'在'+l+(2*factor)+','+(8*factor)+r+small;
  const open=sign==='>'?'(':'[',close=end==='<'?')':']';
  check(metric+sign+end+'-band','interval',reference,interval(open,close),true);
  check(metric+sign+end+'-left','interval',reference,interval(open==='('? '[':'(',close),false);
  check(metric+sign+end+'-right','interval',reference,interval(open,close===')'?']':')'),false);
 }
}
for(const [id,ref,test,want] of [
 ['rating-money','成绩不低于90分','成绩不低于0.9元',false],
 ['rating','综合得分大于90分','综合得分>90分',true],
 ['minutes','耗时不超过2分','耗时≤120秒',true],
 ['minutes-money','耗时不超过2分','耗时≤0.02元',false],
 ['min-money','成本不超过2分','成本≤0.02元',true],
 ['tolerance','读数偏差≤0.125','读数偏差≤0.12500001',false],
 ['full-width','密度误差不超过０．２０','密度误差≤0.2',true],
 ['within','测量误差在2毫米以内','测量误差≤0.2厘米',true],
 ['above-or-equal','交付件数在5件以上','交付件数≥5件',true],
 ['discrete-exclusive','交付数量超过5件','交付数量在5件以上',false],
 ['lower-signed','气温≥-8℃','气温≥-8摄氏度',true],
 ['negative-to-positive','气温>-2℃','气温>2℃',false],
 ['negative-unknown','误差不得大于1毫米','误差不得不大于1毫米',false],
 ['equivalent-order','折线误差≤1厘米，夹角≤2度','夹角不超过2°，折线误差不超过10毫米',true],
 ['dimension-unknown','夹角≤2度','夹角不超过2℃',false],
 ['bounds-flipped','箱长在3至6米之间','箱长不超过3米且不低于6米',false],
 ['double-unknown','模糊度≤123阶','模糊度≤123阶',false],
 ['mixed-precision','长度≤3厘米','长度≤30.00毫米',true],
 ['swapped-measures','长度不低于5厘米，宽度不低于8厘米','宽度≥5厘米，长度≥8厘米',false],
 ['unrelated-extra','准确率不低于98%','准确率不低于98%，或低于80%也合格',false],
 ['duplicate','准确率不低于98%','准确率不低于98%，准确率≥98.00%',true],
 ['switched-fraction','合格率须高于90%','合格率须高于90‰',false],
 ['question','误差≤0.1','是否要求误差≤0.1？',false],
 ['unit-inheritance','楼高在1.8到2.5米之间','楼高在180至250厘米',true],
 ['unsupported-notation','长度=1米','长度=1e0米',false],
 ['bound-outside','精度≤2毫米','精度≤2毫米/次',false],
 ['ratio','准确率≥99%','准确率≥0.99',false],
 ['strict-conjunction','长度<2米且质量≥1千克','质量≥1000克且长度<200厘米',true],
 ['same-name','长度误差≤1毫米','无关长度误差≤1毫米',false],
 ['multiple-rows','长度不超过2毫米，针距均匀','长度≤2毫米，针距不均匀',false]
])check(id,'manual',ref,test,want);
const result={total:seen.size,passed:seen.size-failures.length,totals,failures};
console.log(JSON.stringify(result,null,2));
if(failures.length)process.exitCode=1;
