const {open}=require('./memory.cjs'),{pilot,setup,accept}=require('./pilot.cjs'),{learning}=require('./learning.cjs'),{digest}=require('./boundary.cjs');
const permissions={publisher:['assign'],student:['readTask','submitAttempt'],reviewer:['assess'],observer:['observe'],researcher:['report'],support:['incident']};
function files(n){
 return [1,2,3].map(i=>({id:'f'+i,name:i===3?'资料':'同名',hash:digest([i,n]),date:i===2?'':'2026-04-01'}));
}
function answer(v){
 return {selfCheck:"已核对异常和原件",run:v.id,input:v.input,manifest:v.files.map(({id,hash})=>({id,hash})),
 exceptions:[{id:'f1',type:'name',reason:'保留两个原件'},{id:'f2',type:'name',reason:'分开归档'},{id:'f2',type:'date',reason:'保留原件并向来稿人核实日期'}],
 log:v.files.map(x=>({id:x.id,run:v.id,action:'保留原件'}))};
}
function fixture(file=':memory:'){
 const db=open(':memory:'),h=pilot(),f=setup(db,h),r=accept(f,f.propose('homework'));
 let time=100;
 const l=learning(file,()=>time);
 const res={domain:'learning',space:'sandbox',course:'files',lesson:'1',purpose:'pilot',batch:'class-a'};
 const user=(role,id=role,resource=res)=>({id,role,grants:[{...resource,actions:permissions[role],until:1000000}]});
 const role=(name,id,resource=res)=>l.connect(user(name,id,resource),resource);
 const assign=(student,mode='independent',delta={})=>role('publisher').assign(f,{student,mode,hash:r.hash,accept:true,files:files(student),...delta});
 return {role,assign,user,res,l,db,h,f,r,advance:n=>time+=n,close(){l.close();db.close()}};
}
module.exports={fixture,files,answer};
