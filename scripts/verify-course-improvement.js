'use strict';
const assert=require('node:assert/strict');
const {event,summarize,assess,fromJournal}=require('./deploy/course-improvement');
const isolated={kind:'teacher_correction',stage:'design',note:'学校、人名、教材、手机号、账号不得外传',notebookId:99};
const result=summarize(['lesson','teacher','school'].map(scope=>({...isolated,scope})));
assert.equal(result.length,3);
assert(!/学校|99|note/.test(JSON.stringify(result)));
assert.throws(()=>event({...isolated,scope:'system'}));
assert.equal(fromJournal('[course-check] private notes'),null);
const sample=fromJournal('node: [course-check] write_unverified video');
const good={before:'fail',after:'pass',holdout:'pass',control:'pass'};
assert.equal(assess(sample,good).status,'申报通过，待实际回放');
for(const [key,value,expect] of [['before','pass','未复现或缺基线'],['after','fail','回归失败'],['holdout','blocked','环境阻塞'],['control','fail','回归失败'],['invalid',true,'评审无效']])
  assert.equal(assess(sample,{...good,[key]:value}).status,expect);
assert.equal(assess(result[0],good).status,'仅原范围待核');
console.log('PASS offline incident projection, tenant data exclusion, correction scope, independent control and blocked baseline');
