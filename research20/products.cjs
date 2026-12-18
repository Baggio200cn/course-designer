'use strict';
const {check,digest}=require('./boundary.cjs');
const required={design:[],ppt:['design'],lecture:['design'],quiz:[],homework:[],video:['lecture'],report:['design']};
function dependencies(stage,{followSlides=false}={}){
 check(Object.hasOwn(required,stage),'UNSUPPORTED_STAGE');
 return followSlides&&stage==='lecture'?['design','ppt']:required[stage];
}
function editable(stage,path){
 const key=path.join('/');
 return (stage==='video'&&/^shots\/[0-5]\/(artDirection|visual|startFrame|endFrame)$/.test(key))||
   ({design:['teacherPrompt'],homework:['extension'],lecture:['pause'],ppt:['caption'],quiz:['rationale']})[stage]?.includes(key);
}
function spoken(parts){return parts.reduce((out,part)=>out+(out&&!/[。！？!?；;：:，,、…]$/.test(out)?'。':'')+part,'')}
const activities={diagnostic:'预测，不计分',demonstrate:'示范',explain:'讲解',practice:'独立完成',review:'复核'};
function render(stage,{blueprint,design,ppt,lecture}){
 const {map,plan}=blueprint,w=map.abilities[0],point=map.knowledge[0];
 const stats=w.kind==='knowledge';
 const example=stats?'甲组 3 人中 2 人通过，乙组 10 人中 4 人通过。':'两份同名来稿，其中一份缺日期。';
 const prompt=design?.teacherPrompt??(stats?'只看通过人数，能说明哪组通过率更高吗？':'直接覆盖会丢失什么？');
 const reason=stats?'2/3 大于 4/10，只看人数会得到相反结论。':'同名不等于同一文件。先保留两份，再给出重名和缺日期记录。';
 const reference=point.source+' · '+point.version;
 switch(stage){
 case 'design':return {goal:w.goal,context:w.context,teacherPrompt:prompt,example,reason,reference,
  steps:plan.lessons[0].activities.map(x=>({kind:x.kind,name:activities[x.kind],minutes:x.minutes,
    action:x.kind==='practice'?w.goal:x.kind==='review'?w.criterion:x.kind==='diagnostic'?prompt:example+reason})),
  fade:'独立任务开始前撤去示范与提示。',artifact:w.artifact,criterion:w.criterion};
 case 'ppt':return {caption:point.title,pages:[{title:point.title,role:'辨析',lines:[example,prompt,reason]},
    {title:w.goal,role:'独立任务',lines:[w.context,w.artifact,w.criterion]}].map((p,i)=>({...p,media:point.media?.[i]||null}))};
 case 'lecture':return {reference,pause:'停顿十秒，收集独立判断。',estimated:true,
   segments:(ppt?.pages||[{title:point.title},{title:w.goal}]).map((p,i)=>({page:i+1,title:p.title,voice:p.lines?spoken(p.lines):i?spoken([w.context,'请独立提交'+w.artifact]):spoken([example,prompt,reason])}))};
 case 'quiz':return {question:stats?example+'哪组通过率更高？':'两份同名来稿能否直接覆盖？',
    answer:stats?'甲组':'不能',rationale:reason,scope:point.title,
    ...(stats?{counts:[[2,3],[4,10]]}:{})};
 case 'homework':return {kind:w.kind,instruction:w.goal,unseen:w.context,artifact:w.artifact,criterion:w.criterion,
    independent:true,extension:'另交一条自我核对记录。'};
 case 'video':return {goal:w.goal,reference,shots:[point.title,example,prompt,reason,w.goal,w.artifact].map((visual,i)=>({
    id:i+1,visual,artDirection:'简明插图',startFrame:'展示'+visual,endFrame:'标注'+visual,
    narration:i===3?lecture.segments[0].voice:visual,seconds:10}))};
 case 'report':return {type:'仅教学设计说明',goal:w.goal,expected:w.artifact,actual:null,conclusion:'未采集学习证据，不能判断达成。'};
 default:throw Error('UNSUPPORTED_STAGE');
 }
}
// Materialize derived fields in the adopted body so all consumers see the same text.
function materialize(stage,body){
 if(stage==='ppt')body.pages[0].title=body.caption;
 if(stage==='design')for(const step of body.steps)if(step.kind==='diagnostic')step.action=body.teacherPrompt;
 return body;
}
function validate(stage,body,inputs){
 const expected=render(stage,inputs);
 if(stage==='ppt')expected.caption=body.caption;
 if(stage==='design')expected.teacherPrompt=body.teacherPrompt;
 materialize(stage,expected);
 if(stage==='homework')require('./homework-obligations.cjs').validateWork(body);
 // In this fixture only approved editorial fields can deviate from the verified exemplar.
 function visit(v,base,path){
   if(editable(stage,path)){check(typeof v==='string'&&v.trim(),'EMPTY_FIELD');return}
   if(base&&typeof base==='object'){
     check(v&&Array.isArray(v)===Array.isArray(base)&&digest(Object.keys(v))===digest(Object.keys(base)),'STRUCTURE');
     for(const key of Object.keys(base))visit(v[key],base[key],[...path,key]);return;
   }
   check(v===base,'REQUIRED_CONTENT');
 }
 visit(body,expected,[]);
 if(stage==='design')check(body.steps.reduce((sum,x)=>sum+x.minutes,0)===inputs.blueprint.plan.totalMinutes,'MINUTES');
 if(stage==='quiz'&&body.counts){
   const [[a,b],[c,d]]=body.counts;
   check(b>0&&d>0&&a*d!==c*b&&body.answer===(a*d>c*b?'甲组':'乙组'),'ANSWER');
 }
 if(stage==='video')check(body.shots.reduce((s,x)=>s+x.seconds,0)===60,'DURATION');
}
module.exports={spoken,materialize,required,render,dependencies,editable,validate};
