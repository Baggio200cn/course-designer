'use strict';
const assert=require('node:assert/strict');
const {request}=require('../src/main/services/revision-repair.service');
const input=JSON.stringify({instruction:'分别润色，原算式保留',fields:[{id:0,text:'问题一'},{id:1,text:'200分÷4次=50分/次'}]});
const r=(...pairs)=>({changes:pairs.map(([id,text])=>({id,text})),pending:[]});
const broken=r([0,'问题一：说出实际情境'],[1,'题二']);
let calls;
async function run(responses,limits){
  calls=[];
  return request({chatJson:async p=>{calls.push(JSON.parse(p.userPrompt));return responses.shift();}},'system',input,x=>x,()=>{},limits);
}
(async()=>{
  const success=await run([broken,r([1,'题二：200分÷4次=50分/次'])]);
  assert.equal(success.changes[0].text,broken.changes[0].text);
  assert.deepEqual(calls[1].fields.map(x=>x.id),[1]);
  assert.equal(success.changes.length,2);
  await assert.rejects(run([broken,r([0,'覆盖通过项'])]),/已通过/);
  await assert.rejects(run([broken,r([1,'题二']),r([1,'题二'])]),/第2处/);
  assert.equal(calls.length,3);
  await assert.rejects(run([broken,r(),r()]),/第2处/);
  await assert.rejects(run([broken],{tokens:8000}),/用量/);
  assert.equal(calls.length,1);
  await assert.rejects(run([broken],{feeLimit:0.2,quote:0.15}),/费用/);
  assert.equal(calls.length,1);
  await assert.rejects(run([],{feeLimit:0}),/费用/);
  assert.equal(calls.length,0);
  let t=0;
  await assert.rejects(run([broken],{ms:2,clock:()=>t++}),/超时/);
  assert.equal(calls.length,1);
  console.log('PASS scoped retries keep good fields, validate combined text, reject empty or late retries and stop on usage, cost or time limits');
})().catch(e=>{console.error(e);process.exitCode=1;});
