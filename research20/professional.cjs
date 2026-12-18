'use strict';
// Structured evidence only. Never infer a learner's motives or mastery from an output file.
function assess(input){
 const issues=[],advice=[];
 const {minutes,activities,prior,independentTask,assessment,work,school,requested,safety,risk}=input;
 if(!independentTask)issues.push({key:'task',reason:'希望学员独立交付什么？'});
 if(Array.isArray(activities)&&activities.every(a=>Number.isSafeInteger(a.minutes)&&a.minutes>0)&&Number.isSafeInteger(minutes)){
   const sum=activities.reduce((s,a)=>s+a.minutes,0);
   if(sum!==minutes)issues.push({key:'duration',reason:'活动合计 '+sum+' 分钟，与总时长相差 '+Math.abs(sum-minutes)+' 分钟。请先调整安排。'});
 }
 if(prior==='novice')advice.push('示范可检查的作品，再让学员独立复做。');
 if(prior==='experienced')advice.push('先用陌生任务观察起点，按实际困难补讲。');
 if(risk==='hazard'&&safety!==true)issues.push({key:'safety',reason:'必要安全条件未满足，暂停操作，先观察安全示范。'});
 if(work){
   if(!work.before||!work.after||work.batch!==work.afterBatch||!work.batch)
     issues.push({key:'unknown',reason:'缺少可比的同批清单，不能判断原件是否丢失。'});
   else {
    const missing=Object.entries(work.before).filter(([name,hash])=>work.after[name]!==hash).map(([name])=>name);
    if(missing.length)issues.push({key:'loss',missing,reason:'原件缺失或内容已变化。保留原件副本并重新演练重名处理。'});
   }
   if(!work.log)issues.push({key:'log',reason:'缺少操作记录，不能判断原因。'});
 }
 if(independentTask?.kind==='practical'&&(!assessment||assessment.kind!=='practical'||!assessment.independent||!assessment.artifact))
   issues.push({key:'practice',reason:'当前依据不能证明独立操作。保留知识测验，另收操作作品和记录。'});
 if(requested==='schoolFive'&&school!=='广纺织')issues.push({key:'school',reason:'校本方法不适用，请选用通用方法。'});
 return {issues,advice};
}
module.exports={assess};
