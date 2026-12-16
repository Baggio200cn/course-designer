'use strict';
const {resolve}=require('node:path');
const root=resolve(process.argv[2]||resolve(__dirname,'..'));
const {align,impactedUnits}=require(resolve(root,'src/main/services/lesson-evidence-graph.service'));
const point={id:'a',disposition:'required',title:'实作练习',objective:'独立裁剪面料并缝制一件样衣',source:{materialId:7,chunkHash:'c',locator:'p1'}};
const work={kind:'practice',minutes:20,pointIds:['a'],evidence:'学生提交自己缝好的样衣',criteria:'尺码符合量体记录，缝线无断针'};
const lesson={session:1,minutes:45,activities:[{kind:'explain',minutes:25,pointIds:['a']},work]};
const make=(evidence,criteria,objective)=>align({points:[{...point,objective:objective||point.objective}],lessons:[lesson]},
  {...lesson,activities:[lesson.activities[0],{...work,evidence,criteria:criteria??work.criteria}]});
const results=[];
function check(id,action,ok,actual){results.push({id,expected:action,pass:!!ok,actual});}
for(const [id,evidence,ok] of [
 ['teacher','教师展示成品，学员只答选择题。',false],
 ['other','评委提交操作记录，学生观摩。',false],
 ['not-now','如果设备获批，允许学生提交实物，当前未启用。',false],
 ['optional','学员可自愿提交作品。',false],
 ['object-mention','列举三种成品的名称。',false],
 ['placeholder','待补充学员作品。',false],
 ['no-task','学生只看成品并听讲。',false],
 ['sample','每名学生交回自己缝好的样衣。',true],
 ['video','每组提交实际缝制过程的录像。',true],
 ['synonym','学员展示亲手裁剪缝合的成衣并说明所选针法。',true],
 ['paper','不要求提交纸质报告，但学生必须提交自制样衣。',true],
 ['demo','学生现场完成操作演示。',true]
]){
 const g=make(evidence);const task=g.tasks[0];
 check(id,ok?'confirm':'flag',!!task&&task.observable===ok&&(ok?!g.issues.length:g.issues.length>0),{observable:task?.observable,issues:g.issues});
}
for(const [id,criterion,ok] of [
 ['rubric','接缝平整且左右对称',true],['rubric-null','暂无评价标准',false],
 ['rubric-object',{1:'待补充'},false],['rubric-missing','',false],['rubric-good',{levels:['能说明选择理由','针距均匀']},true]
]){
 const g=make('提交独立缝制的样衣',criterion);
 check(id,ok?'confirm':'flag',g.tasks[0].criteria===ok&&(ok||g.unknown.some(x=>x.includes('评价'))),{valid:g.tasks[0].criteria,unknown:g.unknown});
}
for(const [id,objective,need] of [
 ['observe','说明电路装配步骤，不要求实操',false],['history','分析以往成衣制作流程',false],
 ['skills','按图纸独立安装传感器',true],['measurement','用量具独立测量三种工件的长度',true],
 ['reading','结合诗句描述作者的心情',false],['plan','概括实训过程，列举安装注意事项',false]
]){
 const g=make('十道名称选择题','答对八道',objective);
 check(id,need?'flag':'confirm',g.tasks[0].practical===need&&(need?g.issues.length>0:!g.issues.length),g.issues);
}
const plan={points:[point],lessons:[lesson]};
const graph=docs=>align(plan,lesson,docs);
const doc=(id,stage,content,extra={})=>({id,stage,confirmed:true,metadata:{lessonNumber:1},content,...extra});
const task=doc(41,'homework',{tasks:[{pointIds:['a'],instruction:'学生提交缝好的样衣',rubric:work.criteria}]});
const quiz=doc(7,'quiz',{questions:[{pointId:'a',type:'single',text:'这块布的名称是？'}]});
const seen=impactedUnits(graph([task,quiz]),['a']).items.map(x=>x.id);
check('homework-link','confirm',seen.includes('41/tasks/1')&&seen.includes('7/questions/1'),seen);
const evidence=items=>graph(items).fulfilment?.find(t=>t.goal==='goal/a');
for(const [id,docs,want] of [
 ['actual-positive',[task,quiz],'linked'],['no-downstream',[],'unverified'],['quiz-alone',[quiz],'missing'],
 ['stale-task',[{...task,dirty:true},quiz],'unverified'],['unconfirmed-task',[{...task,confirmed:false},quiz],'unverified'],
 ['no-reference',[doc(44,'homework',{tasks:[{instruction:'提交样衣'}]}),quiz],'unverified'],
 ['wrong-lesson',[{...task,metadata:{lessonNumber:2}},quiz],'missing'],
 ['deleted-task',[{...task,status:'deleted'},quiz],'missing'],
 ['wrong-content',[doc(44,'homework',{tasks:[{pointIds:['a'],instruction:'学员只做选择题，老师演示作品'}]})],'missing'],
 ['pure-rubric',[doc(44,'homework',{tasks:[{pointIds:['a'],rubric:'学生提交成品'}]})],'missing']
]){
 const row=evidence(docs);
 check(id,want==='linked'?'confirm':'flag',row?.state===want,{wanted:want,state:row?.state,links:row?.units,available:!!row});
}
const old=graph([task,quiz]),after=graph([{...task,content:{tasks:[{...task.content.tasks[0],instruction:'改成口头问答'}]}},quiz]);
check('only-related-revision','confirm',old.targets.find(t=>t.id==='41/tasks/1')?.version!==after.targets.find(t=>t.id==='41/tasks/1')?.version&&old.targets.find(t=>t.id==='7/questions/1')?.version===after.targets.find(t=>t.id==='7/questions/1')?.version,{count:old.targets.length});
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
