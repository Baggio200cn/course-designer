'use strict';
const assert=require('node:assert/strict');
const {arithmetic}=require('../src/main/services/review-calculation.service');
const {audit}=require('../src/main/services/revision-audit.service');
const probes=[
  ['15元÷3次=5角',true],['15元÷3次=50角/次',false],['15元÷3次=500分',false],
  ['15元÷3次=50角/人',true],['10元÷2次=5元/人',true],['105分÷7次=15分/次',false],
  ['800厘米÷2人=4米/人',false],['800厘米÷2人=4米/课时',true],
  ['5米×3米=15平方米',false],['5米×3米=15米',true],['5米×3米=15平方米/人',true],
  ['21元÷7件=3小时',true],['15元÷3次=5元/次/人',true],['105分÷7次=15分/次x',true],
  ['12÷0=0',true],['32元÷4件=8元/件+4',true],['52千克÷4人=13000克/人',false]
];
(async()=>{
 for(const [expr,want] of probes){
   const parsed=arithmetic(expr);
   assert.equal(parsed.length,1,expr);
   assert.equal(parsed[0].mismatch,want,expr);
   const out=await audit({chatJson:async()=>'都正确。'},{stage:'design',instruction:'请核实算式并验算。',fields:[{text:expr+'。'}]});
   assert.equal(out.issues.includes('calculation_error'),want,expr);
   if(want)assert(out.pending>0&&!out.reply.includes('算式 · 已写入'),expr);
 }
 console.log('PASS '+probes.length+' quantity checks including scaling, divisors, zero, residuals and incompatible dimensions');
})().catch(e=>{console.error(e);process.exitCode=1;});
