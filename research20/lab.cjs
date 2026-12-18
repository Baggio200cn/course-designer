const fixture=require('./fixture.cjs');
module.exports=function lab(){
 const resource={space:'sandbox',domain:'course',course:'files',lesson:'1',purpose:'test'};
 const principal={id:'tester',grants:[{...resource,actions:['read','discuss','propose','saveCandidate','pause','confirmBlueprint','adoptDelivery','exportDelivery','releaseTask'],until:Date.now()+3600000}]};
 const source=fixture();
 return {resource,principal,source,version:'lab1',render:require('./products.cjs').render,editable:require('./products.cjs').editable,
 binding:Object.freeze({space:resource.space,course:resource.course,lesson:resource.lesson,version:source.version}),
 isLoaded:value=>value===source,
 flags:{space:'sandbox',version:'lab1',decisionShadow:true,memoryRead:true,routerTrial:true,proposalWrite:true,delivery:true},

 answer:(text,source)=>/诊断/.test(text)?'先诊断用来观察起点，不计入正式成绩。':
   /交付|作品/.test(text)?source.work.artifact:'本次固定样本只能核对诊断与交付要求，其他问题待核。',
 task:{scope:'sandbox',suite:'files',classification:'synthetic',needs:['json'],budget:0,latencyTarget:100,costTarget:1,approved:['fixed@1']},
 catalog:[{mode:'fixture',id:'fixed',version:'1',scope:'sandbox',suite:'files',privacy:'synthetic',skills:['json'],billingPending:false,
 ceiling:0,cost:0,ms:100,permitted:true,marks:{professional:0,dialogue:0,retention:0,reasoning:0,tools:0}}]};
};
