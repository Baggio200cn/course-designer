const assert=require('node:assert/strict');
const {reconcileExplicit:reconcile}=require('../src/main/services/course-context-explicit');
const material={kind:'课程标准',text:'课程名称：边界核对课。总学时18。第一章：变量，6学时；第二章：函数，12学时。未指定教学平台、教师姓名和评分权重。'};
const missing={totalHours:null,chapters:[{no:'二',title:'函数',hours:12}],unresolved:[{field:'totalHours'},{field:'teacher'}]};
const fixed=reconcile(missing,material);
assert.equal(fixed.totalHours,18);assert.deepEqual(fixed.chapters.map(c=>[c.title,c.hours]),[['变量',6],['函数',12]]);
assert.deepEqual(fixed.unresolved,[{field:'teacher'}]);assert.equal(fixed.teacher,undefined);
assert.equal(missing.chapters.length,1);
assert.throws(()=>reconcile({...missing,totalHours:20},material),/总学时/);
assert.throws(()=>reconcile({...missing,chapters:[{title:'函数',hours:15}]},material),/章节学时/);
assert.equal(reconcile(missing,{...material,kind:'其他'}),missing);
assert.equal(reconcile({}, {kind:'课程标准',text:'假设总学时18。举例第一章：变量，6学时。'}).totalHours,undefined);
assert.equal(reconcile({}, {kind:'课程标准',text:'总学时18。总学时20。'}).totalHours,undefined);
assert.equal(reconcile({}, {kind:'课程标准',text:'第一章：变量，6学时。'}).totalHours,undefined);
assert.deepEqual(reconcile({chapters:[{title:'其他章',hours:3}]},material).chapters,[{title:'其他章',hours:3}]);
console.log('Explicit source reconciliation: omissions, contradictions, unknowns, no inference passed');
(async()=>{
  const {extract}=require('../src/main/services/course-context.service');
  for(const field of ['chapters','competencies','unresolved']) {
    const result=await extract({aiClient:{chatJson:async()=>JSON.stringify({[field]:[{}]})},materials:[material]});
    assert.equal(result.success,false,field+' empty entries rejected');
  }
  const missing=await extract({aiClient:{chatJson:async()=>JSON.stringify({chapters:[],competencies:[],unresolved:[]})},materials:[{kind:'其他',text:'无可核对的课程信息'}]});
  assert.equal(missing.success,true,'empty lists remain legal unknowns');
  console.log('Empty extraction entries rejected without inventing missing facts');
})().catch(error=>{console.error(error);process.exitCode=1;});
