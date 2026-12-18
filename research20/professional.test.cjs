const {assess}=require('./professional.cjs'),{decide}=require('./decision.cjs'),a=require('node:assert/strict'),t=require('node:test');
const issues=x=>assess(x).issues.map(i=>i.key);
const task={kind:'practical'},ok={kind:'practical',independent:true,artifact:'记录表'};
t('P01 incomplete vs known',()=>{
 a.match(decide('想教归档').reason,/交付/);
 a.doesNotMatch(decide('想教归档',{task:{status:'confirmed'}}).reason,/交付/);
});
t('P02 mismatch vs balanced',()=>{
 const x={minutes:45,activities:[{minutes:25},{minutes:25}]};
 a.match(assess(x).issues.at(-1).reason,/相差 5 分钟/);a.ok(!issues({...x,minutes:50}).includes('duration'));
});
t('P03 prior skill',()=>{
 a.match(assess({prior:'novice'}).advice[0],/示范/);a.doesNotMatch(assess({prior:'experienced'}).advice[0],/示范/);
});
t('P04 safety',()=>{a.ok(issues({risk:'hazard'}).includes('safety'));a.ok(!issues({risk:'low'}).includes('safety'))});
t('P05 changed original vs no logs',()=>{
 const work={before:{a:'1'},after:{a:'2'},batch:'a',afterBatch:'a'};
 a.deepEqual(assess({work}).issues.find(i=>i.key==='loss').missing,['a']);
 a.ok(issues({work}).includes('log'));a.ok(!issues({work:{...work,afterBatch:'b'}}).includes('loss'));
});
t('P06 MCQ does not count',()=>{
 a.deepEqual(issues({independentTask:task,assessment:ok}),[]);
 a.deepEqual(issues({independentTask:task,assessment:{...ok,kind:'choice'}}),['practice']);
});
t('P07 method scope',()=>{a.ok(issues({requested:'schoolFive'}).includes('school'));a.ok(!issues({requested:'schoolFive',school:'广纺织'}).includes('school'))});
