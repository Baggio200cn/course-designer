'use strict';
// Ground truth generated independently from the system being tested.
// Each pair changes just one result. These are arithmetic checks, not teacher decisions.
const assert=require('node:assert/strict');
function references(){
  const rows=[];
  for(const [amount,count,unit,by,scale,resultUnit] of [
    [2000,100,'分','次',1,'分'],[2000,80,'分','次',1,'分'],[2000,50,'分','次',1,'分'],
    [24,6,'元','人',100,'分'],[35,7,'千克','件',1000,'克'],[16,4,'米','人',100,'厘米']
  ]){
    const result=amount*scale/count;
    assert(Number.isSafeInteger(result));
    const expression=n=>amount+unit+'÷'+count+by+'='+n+resultUnit+'/'+by;
    rows.push({scope:'仅验证数值和单位',valid:expression(result),invalid:expression(result+1)});
  }
  return rows;
}
function verify(){
  const {arithmetic}=require('../../src/main/services/review-calculation.service');
  for(const row of references()){
    for(const kind of ['valid','invalid']){
      const parsed=arithmetic(row[kind]);
      assert.equal(parsed.length,1,row[kind]);
      assert.equal(parsed[0].mismatch,kind==='invalid',row[kind]);
    }
  }
  const zero=arithmetic('2000分÷0次=0分/次');
  assert.equal(zero[0]?.mismatch,true);
}
module.exports={references,verify};
