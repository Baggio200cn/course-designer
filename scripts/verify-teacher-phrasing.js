'use strict';
// A direction can mention both an editing target and supporting text. Exercise
// selection, suggestion, a matching signed offer and the saved record separately.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const load=ref=>require(path.join(root,'src',ref));
delete process.env.YUKE_PG_URL;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-direction-'));
load('main/host/electron').__setHost({app:{getPath:()=>tmp,isPackaged:false}});
const p=load('shared/teacher-turn-policy'),provider=load('main/api/provider-config');
const {version,TYPES}=load('main/services/artifact-revision.service');
const sign=load('main/services/review-agreement.service');
const db=new (load('main/database/db-simple'))(),ipc=new Map(),results=[];
const q={questions:[1,2].map(i=>({stem:'问题'+i,correctAnswer:'选项甲',options:[{text:'甲'}],explanation:'原因'}))};
const ppt={pptPages:[1,2].map(n=>({pageNumber:n,title:'页标题'+n,keyContent:['例子']}))};
const d={body:'步骤',title:'课程',inClass:{phases:[{studentActions:'绘画',teacherActions:'示范',duration:'时间'}]}};
const qs1='questions.0.stem',qs2='questions.1.stem',qa='questions.0.correctAnswer',opt='questions.1.options.0.text';
const p1='pptPages.0.title',p2='pptPages.1.title',sa='inClass.phases.0.studentActions',ta='inClass.phases.0.teacherActions';
const tests=[
 ['compact','只改题干不改答案。',q,[qs1,qs2,'!'+qa]],
 ['compact-protect','答案不改只改题干。',q,[qs1,'!'+qa]],
 ['hold-options','请修改题干但不要动选项。',q,[qs2,'!'+opt]],
 ['keep-after','请只调整学生活动保留教师活动。',d,[sa,'!'+ta]],
 ['keep-before','教师活动保留只调整学生活动。',d,[sa,'!'+ta]],
 ['ask','请先用两句话谈谈学生活动有何不足。',d,['!'+sa],true],
 ['ask-alt','说说这部分活动还有哪些不足。',d,['!'+sa],true],
 ['question','学生的活动是否需要调整？',d,['!'+sa],true],
 ['ask-advice','怎样把第二题改得更合适？',q,['!'+qs2],true],
 ['ref-after','把第二题题干改成第一题的说法，答案保持不变。',q,[qs2,'!'+qs1,'!'+qa]],
 ['ref-swap','将第1页标题换成第2页标题。',ppt,[p1,'!'+p2]],
 ['ref-before','参照第2页标题，修改第1页标题。',ppt,[p1,'!'+p2]],
 ['ref-quoted','把第2题题干改成“比较第1题的结论”。',q,[qs2,'!'+qs1]],
 ['protect-source','参考第1题的答案，只改第2题的题干。',q,[qs2,'!'+qa]],
 ['ref-inline','按第2题的答案修改第1题的题干。',q,[qs1,'!'+qa,'!questions.1.correctAnswer']],
 ['mixed','只改第1题题干，第2题只改选项。',q,[qs1,opt,'!'+qs2,'!questions.0.options.0.text']],
 ['multi','第1页和第2页的标题都要修改。',ppt,[p1,p2,'!pptPages.0.keyContent.0']],
 ['page-letter','只改P2的标题。',ppt,[p2,'!'+p1]],
 ['page-letter-source','参照P1，只改P2标题。',ppt,[p2,'!'+p1]],
 ['body-supplement','保留25分钟实操和45分钟总课时，请补充案例计算过程和教师参考答案。',d,['body','!inClass.phases.0.duration'],false,'步骤。教师参考答案：每次计算为30元÷3次=10元/次。'],
 ['design-both','仅调整教师活动和学生活动，时长保持不变。',d,[sa,ta,'!inClass.phases.0.duration']],
 ['no-op','不改标题和正文，只讨论。',d,['!title','!body'],true],
 ['improve','请直接调整学生活动。',d,[sa]],
 ['defer','方案获批后再改，今天先评估。',d,['!body'],true],
 ['reconfirm','等我确认后再改，先说理由。',d,['!title'],true]
];
let calls=0,replacement;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({chatJson:async()=>{calls++;return {text:replacement};}});
load('main/ipc/v2/revision.handlers').register({handle:(name,run)=>ipc.set(name,run)},()=>({db}));
const api=(name,data)=>ipc.get('v2:revision'+name)(null,data);
async function run(){
 const {id:notebookId}=await db.createNotebook({name:'复合指令边界'});
 let lessonNumber=0;
 for(const [id,instruction,base,paths,readOnly=false,value='调整了示例。'] of tests){
  const stage=base===q?'quiz':base===ppt?'ppt':'design';
  for(const item of paths){
   const expected=!item.startsWith('!'),where=item.replace(/^!/,''),scope={notebookId,stage,lessonNumber:++lessonNumber};
   const a=await db.createArtifact({...scope,type:TYPES[stage],metadata:{lessonNumber},content:structuredClone(base)});
   const r=await api('Read',scope),field=r.data?.fields.find(f=>f.path.join('.')===where);
   if(!field||a.id!==r.data.artifactId)throw Error('invalid fixture '+id+' '+where);
   const policy=p.resolveEdit(instruction),allow=p.fieldAllowed(policy,field.path,field);
   calls=0;replacement=value;
   const req={...scope,artifactId:a.id,version:r.data.version,basis:r.data.basis,path:field.path,instruction};
   const proposal=await api('Suggest',req);
   const before=version(await db.getArtifactById(a.id))===r.data.version;
   const offer=proposal.data?.offer||sign.offer(req,[{path:req.path,text:value}]);
   const saved=await api('Apply',{...req,offer,text:value,accepted:true,generated:true,operationId:'scope-test-'+lessonNumber});
   const after=await db.getArtifactById(a.id),want=structuredClone(base);
   if(expected)req.path.slice(0,-1).reduce((a,k)=>a[k],want)[req.path.at(-1)]=value;
   const equal=JSON.stringify(after.content)===JSON.stringify(want);
   const proposed=!!proposal.success,applied=!!saved.data?.receipt?.verified;
   const pass=readOnly===policy.readOnly&&allow===expected&&before&&calls===Number(expected)&&proposed===expected&&
    applied===expected&&equal&&(expected||!saved.success&&version(after)===r.data.version);
   results.push({id:id+':'+where,expected,allow,readOnly:policy.readOnly,before,proposed,saved:applied,calls,equal,pass,
     ...(!pass?{reason:proposal.error||saved.error}:{} )});
  }
 }
 const passed=results.filter(x=>x.pass).length;
 console.log(JSON.stringify({passed,total:results.length,directions:tests.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
}
run().catch(e=>{console.error(e);process.exitCode=2;}).finally(()=>{
 if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('yuke-direction-'))fs.rmSync(tmp,{recursive:true,force:true});
});
