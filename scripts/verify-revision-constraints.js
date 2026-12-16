'use strict';
// All writes are to a disposable notebook. Negative cases exercise both public
// IPC calls separately, including incoming offers created before a correction.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
delete process.env.YUKE_PG_URL;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-candidate-local-'));
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const lib=file=>require(path.join(root,'src/main',file));
lib('host/electron').__setHost({app:{getPath:()=>tmp,isPackaged:false}});
const Database=lib('database/db-simple'),provider=lib('api/provider-config');
const {version}=lib('services/artifact-revision.service'),agreement=lib('services/review-agreement.service');
const db=new Database(),ipc=new Map(),results=[];
let model,requests;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({chatJson:async opt=>{
  const p=JSON.parse(opt.userPrompt);requests.push(p);return model(p);
}});
lib('ipc/v2/revision.handlers').register({handle:(key,handler)=>ipc.set(key,handler)},()=>({db}));
const api=(k,p)=>ipc.get('v2:revision'+k)(null,p);
const standard='请润色本段，保留原有教学要求。';
const trials=[
 ['scale',false,'教师参考答案：15元÷3次=5角。'],
 ['decimal',true,'教师参考答案：2.5元÷5次=50分/次。'],
 ['mass',true,'参考答案：12千克÷3人=4000克/人。'],
 ['wrong-rate',false,'参考答案：10元÷2次=5元/人。'],
 ['equal-area',true,'教师答案：4米×5米=200000平方厘米。'],
 ['bad-area',false,'教师答案：4米×5米=20000平方厘米。'],
 ['not-ideal',false,'教师答案：5÷0=0。'],
 ['mix',false,'先预测，再看答案。教师参考答案：30元÷3次=10元/次。第二项 30元÷2次=15分/次。'],
 ['diagnostic',true,'错误示例：10元÷2次=5角/次。请指出错误。参考答案：10元÷2次=5元/次。'],
 ['after-error',false,'错误示例：10元÷2次=5角/次。正确答案：10元÷2次=3元/次。'],
 ['earlier',true,'昨天的记录为15元÷3次=5角。请核对记录来源。','昨天的记录为15元÷3次=5角。'],
 ['literature',true,'学生以小组形式朗读第二段并标出意象。','阅读第二段。'],
 ['time-swap',false,'本节45分钟，实操15分钟，讲解25分钟。','本节45分钟，实操25分钟，讲解15分钟。','请改写表述，保留45分钟总课时和25分钟实操。'],
 ['time-wording',true,'总课时 45 分钟，讲解15分钟，25 分钟用于实操。','本节45分钟，实操25分钟，讲解15分钟。','请润色，45分钟总课时和25分钟实操不变。'],
 ['drop-time',false,'讲解后请学员独立练习。','实操25分钟。','请换种说法，保留25分钟实操。'],
 ['new-time',true,'独立练习调整为20分钟。','实操25分钟。','请把练习时间调整为20分钟。'],
 ['currency-swap',false,'教师答案：2000元÷100次=20元/次。','教师答案：2000分÷100次=20分/次。','保留原算式，仅润色。'],
 ['remove-cause',false,'成功0次时，每次成功成本不可计算。','成功0次时，每次成功成本不可计算，因为除数不能为零。','请润色，保留零成功规则及数学原因。'],
 ['zero-wording',true,'没有成功结果时分母为零，每次成功成本无法计算。','成功0次时，每次成功成本不可计算，因为除数不能为零。','请润色，保留零成功规则及数学原因。'],
 ['billing',false,'失败一概不计费。','本案例假设失败调用也计费。','调整措辞，保留失败调用计费的案例假设。'],
 ['billing-assumption',true,'本实验假设即使调用失败也要扣费。','本案例假设失败调用也计费。','请润色，保留失败调用计费的案例假设。']
];
async function run(){
 const {id:notebookId}=await db.createNotebook({name:'候选保护'});
 async function start(lessonNumber,content){
   const scope={notebookId,stage:'design',lessonNumber};
   const a=await db.createArtifact({...scope,type:'design_doc',metadata:{lessonNumber},content});
   const v=await api('Read',scope);
   if(!v.success||v.data.artifactId!==a.id)throw Error('fixture read');
   const read=async()=>db.getArtifactById(a.id);
   const unchanged=async()=>version(await read())===v.data.version;
   return {p:{...scope,artifactId:a.id,version:v.data.version,basis:v.data.basis},read,unchanged};
 }
 for(const [i,[id,expected,text,before='练习后核对结果。',instruction=standard]] of trials.entries()){
   const {p,read,unchanged}=await start(i+1,{body:before,other:'需保留'});
   const request={...p,path:['body'],instruction};
   requests=[];model=()=>({text});
   const suggestion=await api('Suggest',request);
   const proposed=suggestion.success&&suggestion.data.text===text;
   const intact=await unchanged();
   const offer=suggestion.data?.offer||agreement.offer(request,[{path:request.path,text}]);
   const applied=await api('Apply',{...request,offer,generated:true,accepted:true,text,operationId:'candidate-write-'+id});
   const saved=!!applied.data?.receipt?.verified;
   const after=await read();
   const consistent=expected?saved&&after.content.body===text&&after.content.other==='需保留':!applied.success&&await unchanged();
   results.push({id,expected,proposed,intact,saved,calls:requests.length,consistent,
     pass:proposed===expected&&intact&&consistent&&requests.length>0&&requests.length<=3,
     ...(suggestion.error?{message:suggestion.error}:{})});
 }
 const {p,read,unchanged}=await start(40,{body:'练习。',aside:'计算。'});
 requests=[];model=prompt=>prompt.retryOnly?{changes:[{id:1,text:'教师答案：9元÷3次=3元/次。'}],pending:[]}:
   {changes:[{id:0,text:'独立练习。'},{id:1,text:'教师答案：9元÷3次=3角/次。'}],pending:[]};
 const task={...p,mode:'whole',instruction:'请润色整节，并补充示例。'};
 const res=await api('Suggest',task);
 const repaired=res.data?.changes?.map(c=>c.text).join('|')==='独立练习。|教师答案：9元÷3次=3元/次。';
 const locked=requests.length===2&&requests[1].verifiedIds?.join()==='0'&&requests[1].fields?.length===1&&requests[1].fields[0].id===1;
 const intact=await unchanged();
 const invalid={...task,generated:true,operationId:'candidate-write-subset',accepted:true};
 // A different candidate, once accepted, must be validated as a whole before any write.
 const changes=[{path:['body'],text:'独立练习。'},{path:['aside'],text:'教师答案：9元÷3次=3角/次。'}];
 const bad=await api('Apply',{...invalid,changes,offer:agreement.offer(task,changes)});
 const atomic=!bad.success&&await unchanged();
 const fixed=repaired&&atomic&&await api('Apply',{...invalid,changes:res.data.changes,offer:res.data.offer});
 const saved=!!fixed?.data?.receipt?.verified&&(await read()).content.aside==='教师答案：9元÷3次=3元/次。';
 results.push({id:'two-fields',expected:true,repaired,locked,atomic,intact,saved,calls:requests.length,pass:!!(repaired&&locked&&intact&&atomic&&saved)});
 const passed=results.filter(r=>r.pass).length;
 console.log(JSON.stringify({passed,total:results.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
}
run().catch(e=>{console.error(e);process.exitCode=2;}).finally(()=>{
 if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('yuke-candidate-local-'))fs.rmSync(tmp,{recursive:true,force:true});
});
