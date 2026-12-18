const {workspace}=require('./blueprint.cjs'),lab=require('./lab.cjs'),{open}=require('./memory.cjs');
const store=open(':memory:'),h=lab(),api=workspace(store,h);
const {offer}=api('turn',{text:'请直接起草示范方案',seq:0});
const {last}=api('confirmCandidate',{id:offer.id,hash:offer.hash,accept:true});
let flow;
try{flow=require('./delivery.cjs').delivery(store,h)}catch(e){if(e.code!=='MODULE_NOT_FOUND'||!e.message.startsWith("Cannot find module './delivery.cjs'"))throw e}
const results={};
if(flow){
 const b=flow.confirmBlueprint({id:last.id,hash:last.hash,accept:true});
 for(const stage of ['design','homework','lecture']){
  try{results[stage]=flow.prepare(stage,{followSlides:stage==='lecture'}).inputRefs.map(r=>r.stage)}
  catch(e){results[stage]=e.code}
 }
}
console.log(JSON.stringify({hash:last.hash,adapter:!!flow,results}));store.close();
