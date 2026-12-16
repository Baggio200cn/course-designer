'use strict';
const assert=require('node:assert/strict');
const {makeIndex}=require('../src/main/services/review-index.service');
const {literal,runBounded}=require('../src/main/services/review-grounding.service');
const {render,plan}=require('../src/main/services/review-report.service');
const f=[{label:'第1项',text:'检查。重复内容。'},{label:'第2项',text:'重复内容。'}];
const p={text:'课前示例。',state:'已确认',version:'a1'},b={state:'ready',version:'b1',activities:[{task:'课前示例。'}]};
const idx=makeIndex(f,p,b,'c1');
const dup=idx.fragments.filter(x=>x.quote==='重复内容。');
assert.equal(dup.length,2);assert.notEqual(dup[0].key,dup[1].key);
for(const item of idx.fragments){
  assert(idx.verify(item));
  for(const change of [{version:'bad'},{start:99},{location:'伪造'},{digest:'假哈希'},{source:'other'}])assert(!idx.verify({...item,...change}));
}
const query='是否写入「课前示例」';
assert.match(literal(idx,query).line,/仅上游有该原句/);
assert.match(literal(idx,'是否写入「从未出现」').line,/已核实所读字段缺少/);
assert.match(literal(makeIndex(f,p,b,'c1','仅选中位置'),query).line,/证据不足/);
assert.match(render({index:idx,blue:b,instruction:query,reply:'未核对'}).reply,/仅上游有该原句/);
assert(!plan('不要复算金额，核对验收标准','',idx)[0].topics.includes('计算'));
let attempts=[];
const tasks=[{id:1},{id:2},{id:3,cost:2}];
const a=runBounded(tasks,(t,n)=>{attempts.push(t.id);return {verified:t.id===1||n===1};});
assert.deepEqual(attempts,[1,2,2]);assert.deepEqual(a.pending,[3]);
let time=0;
assert.equal(runBounded(tasks,()=>({verified:true}),{clock:()=>time++,ms:1}).locked.size,0);
assert.equal(runBounded(tasks,()=>({verified:false}),{rounds:50}).pending.length,3);
console.log('PASS ranges and provenance; repeated text, scoped absence, negatives, verified-slot locks, time and cost bounds');
