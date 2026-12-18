const lab=require('./lab.cjs'),{workspace}=require('./blueprint.cjs'),{delivery}=require('./delivery.cjs');
function pilot(stats=false){
 const h=lab();
 if(stats){
  const s=h.source;
  s.version='ratio-v1';s.course='ratios';h.resource.course=s.course;h.principal.grants[0].course=s.course;
  h.binding=Object.freeze({...h.binding,course:s.course,version:s.version});
  s.knowledge[0].title='人数与比率的反证';s.knowledge[0].source='合成统计表第1行';
  Object.assign(s.work,{goal:'用反例解释人数和比率为何不同',context:'甲班 5 人中 4 人通过，乙班 20 人中 9 人通过。核实人数较多就一定通过率更高的说法。',
    kind:'knowledge',operation:'辨析',object:'通过率',artifact:'两组算式、判断和反例说明',criterion:'分别以各班总人数为分母，算对两组比例并反驳错误推论。'});
  Object.assign(s.assessment,s.work);
 }
 return h;
}
function setup(db,h){
 const api=workspace(db,h),flow=delivery(db,h);
 const {offer}=api('turn',{seq:0,text:'请直接起草先试蓝图'});
 const request={id:offer.id,hash:offer.hash,accept:true};
 api('confirmCandidate',request);
 flow.confirmBlueprint(request);return flow;
}
function accept(flow,p){
 const c=flow.save({id:p.id,hash:p.hash,accept:true});
 return flow.adopt({id:p.id,hash:p.hash,confirmationId:c.confirmationId,accept:true});
}
module.exports={pilot,setup,accept};
