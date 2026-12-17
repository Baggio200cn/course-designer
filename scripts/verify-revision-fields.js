'use strict';
// All writes are to a disposable notebook. Negative cases exercise both public
// IPC calls separately, including incoming offers created before a correction.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
delete process.env.YUKE_PG_URL;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-scope-local-'));
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const lib=file=>require(path.join(root,'src/main',file));
lib('host/electron').__setHost({app:{getPath:()=>tmp,isPackaged:false}});
const Database=lib('database/db-simple'),provider=lib('api/provider-config');
const {version,TYPES}=lib('services/artifact-revision.service'),agreement=lib('services/review-agreement.service');
const db=new Database(),ipc=new Map(),results=[];
let model,requests;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({chatJson:async opt=>{
  const p=JSON.parse(opt.userPrompt);requests.push(p);return model(p);
}});
lib('ipc/v2/revision.handlers').register({handle:(key,handler)=>ipc.set(key,handler)},()=>({db}));
const api=(k,p)=>ipc.get('v2:revision'+k)(null,p);
// A real, isolated revision service handles the same proposed text at both gates.
// In negative cases a matching offer is deliberately supplied independently.
const points=[
 ['video-scene','video','只调整画面，保留口播和时长。','storyboard.0.visual',true],
 ['video-voice','video','只调整画面，保留口播和时长。','storyboard.0.narration',false],
 ['video-clock','video','只调整画面，保留口播和时长。','storyboard.0.duration',false],
 ['video-other','video','只调整画面，保留口播和时长。','title',false],
 ['video-local','video','只改第2镜的画面，旁白不动。','storyboard.1.visual',true],
 ['video-other-unit','video','只改第2镜的画面，旁白不动。','storyboard.0.visual',false],
 ['video-voiceover','video','只修改旁白，画面不动。','storyboard.0.narration',true],
 ['video-graphic','video','只修改旁白，画面不动。','storyboard.0.visual',false],
 ['video-pronoun','video','画面先别动，润色口播。','storyboard.1.visual',false],
 ['video-refuse','video','先别改画面，能否说说口播需要怎么润色？','storyboard.1.narration',false],
 ['quiz-stem','quiz','只改题干，答案和分值不变。','questions.0.stem',true],
 ['quiz-answer','quiz','只改题干，答案和分值不变。','questions.0.correctAnswer',false],
 ['quiz-points','quiz','只改题干，答案和分值不变。','questions.0.score',false],
 ['quiz-choice','quiz','仅修改第1题的题干。','questions.0.options.0.text',false],
 ['quiz-local','quiz','仅修改第1题的题干。','questions.0.stem',true],
 ['quiz-different','quiz','仅修改第1题的题干。','questions.1.stem',false],
 ['quiz-positive','quiz','请修改答案，题干不要改。','questions.0.correctAnswer',true],
 ['quiz-hold','quiz','请修改答案，题干不要改。','questions.0.stem',false],
 ['quiz-board','quiz','请调整解析。保留参考答案。','questions.0.explanation',true],
 ['quiz-reference','quiz','请调整解析。保留参考答案。','questions.0.correctAnswer',false],
 ['criteria-subfield','homework','只润色评分标准，保留学员交付物。','tasks.0.evaluationCriteria.0',true],
 ['criteria-output','homework','只润色评分标准，保留学员交付物。','tasks.0.deliverables',false],
 ['criteria-preserve','homework','修改提交要求，评分标准保持不变。','tasks.0.evaluationCriteria.0',false],
 ['criteria-positive','homework','修改提交要求，评分标准保持不变。','tasks.0.deliverables',true],
 ['design-task','design','只修改学生活动，教师活动不动。','inClass.phases.0.studentActions',true],
 ['design-teacher','design','只修改学生活动，教师活动不动。','inClass.phases.0.teacherActions',false],
 ['design-time','design','只修改学生活动，教师活动不动。','inClass.phases.0.duration',false],
 ['design-retain','design','请润色教师活动，课时不要改。','inClass.phases.0.duration',false],
 ['ppt-caption','ppt','只修改第2页标题，正文不动。','pptPages.1.title',true],
 ['ppt-elsewhere','ppt','只修改第2页标题，正文不动。','pptPages.0.title',false],
 ['ppt-title','ppt','标题保持原样，润色正文。','pptPages.0.keyContent.0',true],
 ['ppt-retain','ppt','标题保持原样，润色正文。','pptPages.0.title',false],
 ['source-only','lecture','依据教材第2页润色讲稿。','finalScript',true],
 ['read-only','lecture','只核对题目与讲稿是否一致，不要改。','finalScript',false],
 ['unstructured','design','请在正文里补充教师参考答案。','body',true],
 ['missing-answer','design','请在正文里补充教师参考答案。','body',false],
 ['local-number','video','请只改第二个镜头的旁白。','storyboard.1.narration',true],
 ['wrong-number','video','请只改第二个镜头的旁白。','storyboard.0.narration',false],
 ['teacher-action','design','只修改教师活动。','inClass.phases.0.teacherActions',true],
 ['hold-teacher-action','design','只修改教师活动。','inClass.phases.0.studentActions',false],
 ['whole','video','统一各镜画面，保留口播和时长。','storyboard.1.visual',true],
 ['voice-time','video','统一各镜画面，保留口播和时长。','storyboard.1.narration',false],
 ['order-hold','quiz','评分标准和答案不变，只改解析。','questions.0.correctAnswer',false],
 ['order','quiz','评分标准和答案不变，只改解析。','questions.0.explanation',true],
 ['page-source','ppt','参考教材第2页，只修改第1页标题。','pptPages.1.title',false],
 ['page-destination','ppt','参考教材第2页，只修改第1页标题。','pptPages.0.title',true],
 ['page-quoted','quiz','请只把第2题题干改为“第1题是否正确”。','questions.1.stem',true],
 ['open-edit','design','请重新润色。','body',true],
 ['numbered-by-title','design','请把标题改成“第二段怎么讲”。','title',true]
];
const repeat=fn=>[fn(1),fn(2)];
const records={
  video:{title:'实验',storyboard:repeat(n=>({narration:'旁白文本',duration:'原有时长',visual:'原有画面',shotNumber:n}))},
  quiz:{questions:repeat(()=>({stem:'题目',options:[{text:'选项文字'}],correctAnswer:'原答案',score:'分值原文',explanation:'原理说明'}))},
  homework:{tasks:[{deliverables:'实验手册',evaluationCriteria:['书写整洁']}]},
  design:{title:'实验',body:'实验步骤',inClass:{phases:[{studentActions:'绘图',teacherActions:'讲解',duration:'本节时长'}]}},
  ppt:{pptPages:repeat(n=>({pageNumber:n,title:'章节标题',keyContent:['本页文字']}))},
  lecture:{finalScript:'原讲稿内容'}
};
async function run(){
 const {id:notebookId}=await db.createNotebook({name:'字段范围校验'});
 for(const [i,[id,stage,instruction,where,expected]] of points.entries()){
  const lessonNumber=i+1,scope={notebookId,stage,lessonNumber};
  const a=await db.createArtifact({...scope,type:TYPES[stage],metadata:{lessonNumber},content:structuredClone(records[stage])});
  const r=await api('Read',scope);
  if(!r.success||r.data.artifactId!==a.id)throw Error(id+': fixture read '+r.error);
  const path=where.split('.').map(x=>/^\d+$/.test(x)?+x:x);
  if(!r.data.fields.some(f=>f.path.join('.')===where))throw Error(id+': fixture field');
  const req={...scope,artifactId:a.id,version:r.data.version,basis:r.data.basis,path,instruction};
  const text=id==='unstructured'?'教师参考答案：这两项使用的分母不同。':'新的课堂示例。',read=async()=>db.getArtifactById(a.id);
  requests=[];model=()=>({text});
  const suggestion=await api('Suggest',req);
  const proposed=!!suggestion.success&&suggestion.data.text===text;
  const intact=version(await read())===r.data.version;
  const offer=suggestion.data?.offer||agreement.offer(req,[{path,text}]);
  const p={...req,offer,generated:true,accepted:true,text,operationId:'candidate-range-'+id};
  const applied=await api('Apply',p);
  const saved=!!applied.data?.receipt?.verified;
  const result=await read(),wanted=structuredClone(records[stage]);
  if(expected)path.slice(0,-1).reduce((a,k)=>a[k],wanted)[path.at(-1)]=text;
  const equal=JSON.stringify(wanted)===JSON.stringify(result.content);
  const pass=intact&&proposed===expected&&saved===expected&&equal&&
    (expected?requests.length===1:(id==='missing-answer'?requests.length>0:requests.length===0)&&!applied.success&&version(result)===r.data.version);
  results.push({id,expected,proposed,saved,intact,equal,calls:requests.length,pass,
    ...(pass?{}:{suggestion:suggestion.error,apply:applied.error})});
 }
 const passed=results.filter(r=>r.pass).length;
 console.log(JSON.stringify({passed,total:results.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
}
run().catch(e=>{console.error(e);process.exitCode=2;}).finally(()=>{
 if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('yuke-scope-local-'))fs.rmSync(tmp,{recursive:true,force:true});
});
