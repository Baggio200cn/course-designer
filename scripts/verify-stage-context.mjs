import assert from 'node:assert/strict';
import {focusContext} from '../src/shared/teacher-context.mjs';
for (const stage of ['blueprint','design','ppt','lecture','quiz','homework','video']) {
  const lessons=Array.from({length:85},(_,i)=>({lessonNumber:i+1,pageNumber:i+1,text:'课堂内容'.repeat(110)}));
  lessons.at(-1).text='请用评审回单复算覆盖率';
  const result=focusContext(lessons,'具体在哪里？','老师：复算覆盖率的评审回单在哪里',5000,stage);
  assert.ok(result.includes(lessons.at(-1).text),stage);
  assert.ok(result.length<=5000);
  assert.equal(focusContext('当前原文','在哪里','',5000,stage),'当前原文');
}
for(const [stage,unit] of [['quiz','题'],['homework','项作业']]){
  const rows=Array.from({length:90},(_,i)=>({stem:'内容'.repeat(200)+i}));
  const result=focusContext(rows,'第89'+unit+'写的是什么','',5000,stage);
  assert.ok(result.includes(rows[88].stem));
}
console.log('PASS seven stage contexts, short follow-ups, numbered tasks, size limit and intact short drafts');
