'use strict';
const assert=require('node:assert/strict');
const {crossLessonFindings}=require('../src/main/services/course-lesson-contrast');
const {reviewStage}=require('../src/main/services/batch-review.service');
const repeated='请根据客户访谈记录填写试点范围卡，逐一列出尚未确认的事实，并标明证据出处。';
for(const [stage,make] of Object.entries({
  design:s=>({inClass:{phases:[{phase:'实践',studentActions:s}]}}),
  lecture:s=>({finalScript:s}),quiz:s=>({questions:[{stem:s}]}),
  homework:s=>({tasks:[{description:s,evaluationCriteria:'共同评价维度'}]}),
  video:s=>({_introPackage:{shots:[{method:'teacher',seconds:12,narration:s}]}})
})){
 const entries=new Map([[1,{content:make(repeated)}],[2,{content:make(repeated)}],
  [3,{content:make('观察缓存读写的先后顺序，用复现实验定位跨会话读取过期数据的原因。')}]]);
 const hits=crossLessonFindings(stage,entries);
 assert.deepEqual([...hits.keys()],[1,2],stage);
 assert.match(hits.get(2)[0].detail,/第1节/);assert.equal(hits.get(1)[0].level,'info');
}
const q=(n,stem,t,status='draft')=>({id:t,type:'quiz_set',confirmed:n===1,status,metadata:{lessonNumber:n},
  updatedAt:new Date(t).toISOString(),content:{questions:[{type:'essay',stem,correctAnswer:'见素材',explanation:'课堂复习',sourcePageNumber:1}]}});
let r=reviewStage({stage:'quiz',includeCourseContrast:true,artifacts:[q(1,repeated,1),q(2,repeated,2),q(2,'本节不同问题',3),q(3,repeated,4,'deleted')]});
assert.equal(r.items.length,2);assert.equal(r.items.flatMap(i=>i.findings).filter(f=>f.code==='cross-lesson-content-match').length,0);
r=reviewStage({stage:'quiz',includeCourseContrast:true,artifacts:[q(1,repeated,1),q(2,repeated,2)]});
assert(r.items.every(i=>i.findings.some(f=>f.code==='cross-lesson-content-match')));assert.equal(r.items[0].confirmed,true);
const baseline=reviewStage({stage:'quiz',artifacts:[q(1,repeated,1)]}).items[0];
assert.equal(r.items[0].status,baseline.status);assert.equal(r.items[0].warnCount,baseline.warnCount);
console.log('Cross-lesson review: five stages, current revisions only, quoted evidence and intentional reuse preserved.');
