const assert = require('assert/strict');
const {build,assess} = require('../src/main/services/lecture-speech-budget.service');
const design={_stats:{durationMinutes:120},inClass:{phases:[{phase:'讲解及讨论',duration:'80 分钟'},{phase:'实操',duration:'40 分钟'}]}};
assert.equal(build(design).status,'missing');
assert.equal(build(design).targetChars,null); // no 120 * rate fallback
const ready=build(design,{speakingByPhase:[60,10],rateCharsPerMinute:180});
assert.equal(ready.status,'ready');assert.equal(ready.speakingMinutes,70);assert.equal(ready.targetChars,12600);
assert.equal(build(design,{speakingByPhase:[81,0]}).status,'missing');
assert.equal(build(design,{speakingByPhase:[60]}).status,'missing');
assert.equal(build(design,{speakingByPhase:[0,0]}).status,'missing');
assert.equal(build(design,{speakingByPhase:[60,10],rateCharsPerMinute:-200}).status,'missing');
assert.equal(build({...design,_stats:{durationMinutes:100}},{speakingByPhase:[60,10]}).status,'missing');
assert.equal(build({inClass:{phases:[{phase:'环节',duration:'2学时'}]}}).totalMinutes,null);
const timing=assess('# 标题\n你好世界\n【练习】自行练习\n## 参考资料\n不朗读此处',ready);
assert.equal(timing.bodyChars,4);assert.equal(timing.plannedSpeakingMinutes,70);
assert.equal(assess('# 标题\n你好世界\n## 参考与出处\n这些出处文字不应计入口播',ready).bodyChars,4);
assert.equal(assess('正文',build(design)).status,'unallocated');
// Local QA fixture for the six activity types. Never treat it as production CWC evidence.
const mixedDesign={inClass:{phases:[
  {phase:'导入',duration:10,teacherActions:'回顾上节任务',studentActions:'回答提问'},
  {phase:'讲解',duration:30,teacherActions:'讲解计算口径',studentActions:'比较结果'},
  {phase:'演示',duration:20,teacherActions:'演示操作过程',studentActions:'观察并核查'},
  {phase:'实训',duration:35,teacherActions:'巡视与指导',studentActions:'独立运行练习'},
  {phase:'复核',duration:20,teacherActions:'点评结果',studentActions:'展示并修订'},
  {phase:'小结',duration:5,teacherActions:'总结关键要求',studentActions:'提交记录'},
]}};
const suggested=build(mixedDesign);
assert.equal(suggested.status,'ready');assert.equal(suggested.totalMinutes,120);
assert.deepEqual(suggested.allocation.map(p=>p.speakingMinutes),[8,22,12,5,9,4]);
assert.equal(suggested.speakingMinutes,60);assert.equal(suggested.targetChars,12000);
assert.equal(suggested.planningSource,'machine_suggestion');assert.equal(suggested.teacherConfirmed,false);
assert(suggested.allocation.every(p=>p.teacherActions&&p.studentActions&&p.rationale.includes('机器规划建议')&&p.speakingMinutes<p.minutes));
const kept=build(mixedDesign,{speakingByPhase:suggested.allocation.map(p=>p.speakingMinutes),planningSource:'machine_suggestion'});
assert.equal(kept.planningSource,'machine_suggestion');assert.equal(kept.teacherConfirmed,false);
const edited=build(mixedDesign,{speakingByPhase:[7,20,10,5,8,3],planningSource:'teacher_adjusted'});
assert.equal(edited.speakingMinutes,53);assert.equal(edited.planningSource,'teacher_adjusted');assert.equal(edited.teacherConfirmed,false);
const noActions=structuredClone(mixedDesign);delete noActions.inClass.phases[0].teacherActions;
assert.equal(build(noActions).status,'missing');assert.equal(build(noActions).allocation[0].speakingMinutes,null);
assert.equal(build(noActions).planningSource,'unresolved');
const explicit=structuredClone(mixedDesign);explicit.inClass.phases.forEach(p=>p.speakingMinutes=1);
assert.equal(build(explicit).speakingMinutes,6);assert.equal(build(explicit).planningSource,'design_explicit');
console.log('Lecture timing: explicit allocation, mixed activities, invalid/missing minutes, conflicts, body-only estimate PASS');
