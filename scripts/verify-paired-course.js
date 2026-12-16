'use strict';
// Run the identical driver in two isolated source trees, without network or real course data.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),JSZip=require('jszip');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-paired-'));
delete process.env.YUKE_PG_URL;
require('../src/main/host/electron').__setHost({app:{getPath:()=>tmp,isPackaged:false}});
const Database=require('../src/main/database/db-simple');
const svc=require('../src/main/services/artifact-revision.service');
const video=require('../src/main/services/micro-planner.service');
const answers=[
  ['调用成本','区分两类成本，圈出分母并计算','提交三组计算过程和纠错记录','失败计费仅为案例假设。100次，2000分。调用成本2000÷100=20分。成功80次为2000÷80=25分，50次为2000÷50=40分，0次不可计算。','按总次数和成功次数分别计算，能解释零分母'],
  ['面料与针法','根据面料选择针法并制作样片','提交样片和针法选择理由','对比两种面料，指出弹性差异并展示完成样片。','样片针脚均匀，选择理由与面料匹配']
];
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const result={driver:hash(fs.readFileSync(__filename)),inputs:hash(JSON.stringify(answers)),model:'isolated-fixture',cases:[],calls:0};
const start=Date.now();
async function run() {
  const db=new Database(),nb=await db.createNotebook({name:'双课隔离回归'});
  const notebookId=nb.id, registry=new Map();
  require('../src/main/ipc/v2/revision.handlers').register({handle:(k,v)=>registry.set(k,v)},()=>({db}));
  const call=(ch,p)=>registry.get('v2:revision'+ch)({},p);
  const provider=require('../src/main/api/provider-config');
  provider.resolveProviderConfig=async()=>({});
  const requests=[];
  provider.createAiClientByConfig=()=>({chatJson:async input=>{requests.push(input.userPrompt);result.calls++;return '只读核查结果';}});
  const png=path.join(tmp,'reference.png');
  await require('sharp')({create:{width:240,height:160,channels:3,background:'#136969'}}).png().toFile(png);
  const title=answers.map(row=>row[0]);
  const shared=async(type,stage,content)=>db.createArtifact({notebookId,type,stage,status:'confirmed',confirmed:true,content});
  const fingerprint=require('../src/main/services/course-material-write.service').fingerprint([]);
  await shared('course_context','material',{preparationHandoff:{materialDraft:answers.map(a=>a.join(' ')).join('\n'),fingerprint}});
  await shared('schedule_table','schedule',{header:{minutesPerHour:45},schedule:title.map((topic,i)=>({session:i+1,topic,hours:1,durationMinutes:45}))});
  const sources=[];
  for(const [i,[topic,goal,work,body,criteria]] of answers.entries()){
    const n=i+1;
    const docs={};
    sources.push(docs);
    for(const [stage,content] of Object.entries({
      design:{lessonMeta:{lessonNumber:n},teachingObjectives:{knowledge:[goal]},inClass:{phases:[['导入',5],['讲解',10],['实操',25],['验收',5]].map(([phase,duration])=>({phase,duration,teacherActions:body,studentActions:work,designIntent:criteria}))},tail:'资料'.repeat(9500)+'末段核对'},
      ppt:{pptPages:[{title:topic+'操作步骤',pageType:'内容页',pageNumber:1,imagePath:png,keyContent:[goal,work,criteria]}]},
      lecture:{finalScript:[goal,body,work,criteria,'先示范，再独立练习。请同桌交换记录，根据验收标准逐条检查，并解释修改理由。保留第一版作为对照，完成后核对结果。'].join('。')},quiz:{questions:[{question:goal,answer:body,sourcePageNumber:1}]},
      homework:{assignments:[{title:work,description:criteria}]}
    })){
      docs[stage]=await db.createArtifact({notebookId,stage,type:svc.TYPES[stage],metadata:{lessonNumber:n},content,status:'confirmed',confirmed:true});
    }
    const checks={};result.cases.push({lesson:n,checks});
    const ctx={notebookId,lessonNumber:n};
    const vrequest=async(mode,message)=>{
      const s=video.publicState(await video.read(db,ctx));
      return {...ctx,sourceVersion:s.sourceVersion,sessionVersion:s.sessionVersion,mode,durationSec:60,message,dialogueVersion:2};
    };
    const shots=Array.from({length:6},(_,k)=>({seconds:10,method:'teacher',visual:'展示学习材料',narration:'第'+(k+1)+'镜，'+goal,review:criteria,sources:[String(docs.ppt.id),String(docs.lecture.id)]}));
    const plan={title:topic,goal,shots,teacherTasks:[work]};
    const client={endpointId:'fixture',chatJson:async()=>{result.calls++;return {reply:'候选稿',plan}}};
    await video.chat(db,await vrequest('plan','保留全部口播和总计60秒。'),client);
    const reply=value=>({chatAgent:async()=>{result.calls++;return {content:JSON.stringify(value)}}});
    for(let k=0;k<7;k++)await video.chat(db,await vrequest('agent','只核对第'+(k%6+1)+'镜，无需改稿'),reply({kind:'answer',reply:'保持原稿'}));
    const targets=shots.map((_,j)=>({id:j+1,field:'visual'}));
    const pending=await video.chat(db,await vrequest('agent','请统一六镜画风，特别调整第4镜首尾动作'),reply({kind:'edit',reply:'我理解您希望统一画面，第四镜补动作。',targets}));
    const approvalId=pending.receipt.understanding.id;
    const edits=targets.map(t=>({...t,value:'统一蓝白画风，'+(t.id===4?'开头拿起材料，结尾放回桌面':'展示课堂任务')}));
    const candidate=await video.chat(db,{...await vrequest('agent','可以'),approvalId},reply({edits}));
    const reread=video.publicState(await video.read(db,ctx));
    const actual=reread.proposal.plan.shots;
    checks.sixShots=actual.length===6 && actual.every((s,j)=>s.narration===shots[j].narration && s.seconds===10 && s.visual===edits[j].value);
    checks.pending=pending.proposal.plan.shots.every(s=>s.visual==='展示学习材料');
    checks.videoDraft=candidate.proposal.id===reread.proposal.id && !reread.target;
    const theme=require('../src/shared/reference-theme').resolveReferenceTheme(require('./deploy/fixtures/nightly-ppt-references.json'));
    const file=path.join(tmp,'lesson'+n+'.pptx'),report={};
    const exportDeck=(pages,outputPath)=>require('../src/main/export/ppt').exportCoursePpt({courseTheme:theme,notebook:nb,pptPages:pages,outputPath,renderReport:report});
    await exportDeck(docs.ppt.content.pptPages,file);
    const zip=await JSZip.loadAsync(fs.readFileSync(file));
    const media=Object.keys(zip.files).filter(p=>p.startsWith('ppt/media/')&&!zip.files[p].dir);
    checks.media=media.length>0 && (await Promise.all(media.map(async k=>hash(await zip.file(k).async('nodebuffer'))))).includes(hash(fs.readFileSync(png)));
    checks.mediaReceipt=report.verifiedImages===1;
    try{await exportDeck([{...docs.ppt.content.pptPages[0],imagePath:path.join(tmp,'missing.png')}],file+'.missing.pptx');checks.missingImage=false;}
    catch(e){checks.missingImage=/配图|图片|找不到/.test(e.message);}
    const pack=new JSZip();
    for(const [s,d] of Object.entries(docs))pack.file(s+'.json',JSON.stringify(d.content,(key,v)=>key==='imagePath'?'reference.png':v));
    pack.file('reference.png',fs.readFileSync(png));pack.file('slides.pptx',fs.readFileSync(file));pack.file('video-candidate.json',JSON.stringify(reread.proposal.plan));
    pack.file('report.json',JSON.stringify({goal,work,criteria,observed:false}));
    pack.file('preparation.txt',answers[i].join('\n'));pack.file('schedule.json',JSON.stringify({topic,minutes:45,practice:25}));
    fs.writeFileSync(path.join(tmp,'lesson-'+n+'.zip'),await pack.generateAsync({type:'nodebuffer'}));
  }
  for (const [i,docs] of sources.entries()) {
    const checks=result.cases[i].checks;
    const scope={stage:'design',notebookId,lessonNumber:i+1};
    const {data:base}=await call('Read',scope);
    const payload={...scope,artifactId:base.artifactId,version:base.version,basis:base.basis};
    requests.length=0;
    const answer=await call('Suggest',{...payload,mode:'question',instruction:'只审核，逐项核对，不修改正文。'});
    checks.audit=answer.data?.reply==='只读核查结果' && svc.version(await db.getArtifactById(base.artifactId))===base.version;
    checks.handoff=requests.some(s=>s.includes('上游备课稿') && s.includes(answers[i][3]));
    checks.clock=answer.success && requests.some(s=>s.includes('duration') && s.includes('"25"')) && docs.design.content.inClass.phases.reduce((v,p)=>v+p.duration,0)===45;
    checks.tail=requests.some(s=>s.includes('末段核对'));
    checks.numeric=requests.some(s=>s.includes('duration') && s.includes('"25"'));
    const edit={...payload,path:['inClass','phases',2,'studentActions'],text:answers[i][2]+'，提交修正说明',operationId:'paired-attempt-'+i};
    const first=await call('Apply',edit);
    const after=(await call('Read',scope)).data;
    checks.saved=first.success && after.fields.some(f=>f.text===edit.text) && after.version!==base.version;
    checks.receipt=first.data?.receipt?.version===after.version;
    checks.retry=(await call('Apply',edit)).data?.replayed===true;
    checks.late=!(await call('Apply',{...edit,operationId:'late-request',text:'旧任务'})).success;
    if(i===0)checks.local=!(await db.getArtifactById(sources[1].ppt.id)).dirty && !!(await db.getArtifactById(docs.ppt.id)).dirty;
    const stored=await db.getArtifactById(docs.design.id);
    checks.preserve=stored.content.inClass.phases[2].duration===25 && stored.content.inClass.phases[2].teacherActions===answers[i][3];
    const independent={...payload,version:after.version,basis:after.basis,path:['inClass','phases',1,'studentActions'],text:'备用修改'};
    const pretend=Object.create(db);
    pretend.updateArtifact=async()=>stored;
    const handlers=new Map();
    require('../src/main/ipc/v2/revision.handlers').register({handle:(k,v)=>handlers.set(k,v)},()=>({db:pretend}));
    const falseSave=await handlers.get('v2:revisionApply')(null,independent);
    checks.ghost=!falseSave.success;
    const held={...payload,version:after.version,basis:after.basis,path:['inClass','phases',0,'teacherActions'],text:'换教材前的结果'};
    await db.updateNotebook(notebookId,{courseMaterials:[{id:'book',fileName:'不同教材',text:'新版教材'+i}]});
    checks.replaced=!(await call('Apply',held)).success;
    await db.updateNotebook(notebookId,{courseMaterials:[]});
  }
  const lab=require('../src/main/services/learning-lab.service');
  const {normalize}=require('../src/main/services/blueprint-delivery.service');
  const cases=[80,50,0].map(n=>lab.costs(2000,100,n));
  const teacherAnswer=cases.map(lab.answer).join('\n');
  assert.deepEqual(cases.map(c=>c.perSuccess),[25,40,null]);
  assert.throws(()=>normalize({cases,teacherAnswer:lab.answer(cases[0])}));
  assert.equal(normalize({cases,teacherAnswer}).teacherAnswer,teacherAnswer);
  assert.equal(lab.costs(735,21,15).perSuccess,49);
  assert.equal(lab.costs(735,21,0).perSuccess,null);
  assert.doesNotThrow(()=>normalize({kind:'review',teacherAnswer:'用自己的话概括主旨，引用一处原文。'}));
  result.controls=['missing-answer','valid-answer','different-ratio','zero-divisor','reading'];
  result.durationMs=Date.now()-start;result.tmp=tmp;
  console.log('PAIRED '+JSON.stringify(result));
  if(process.argv.includes('--require-pass'))for(const item of result.cases)for(const [key,value] of Object.entries(item.checks))assert.equal(value,true,key);
}
run().catch(e=>{console.error(e);process.exitCode=1;});
