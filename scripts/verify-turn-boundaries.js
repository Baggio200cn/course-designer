'use strict';
// Counterexamples exercise public chat services with local providers. No live users or external services.
const root=require('node:path').resolve(process.argv[2]||require('node:path').join(__dirname,'..'));
const lib=name=>require(require('node:path').join(root,'src/main',name));
const {understand}=lib('services/teacher-understanding.service');
const {converse}=lib('services/micro-understanding.service');
const stages=['prep','blueprint','design','ppt','lecture','quiz','homework','video','report'];
const checks=[];
const mark=(id,pass)=>checks.push({id,pass:!!pass});
function backend(){
 const records=[];
 return {records,getNotebookById:id=>({id,courseMaterials:[]}),listArtifacts:p=>records.filter(a=>a.notebookId===p.notebookId&&a.type===p.type),
   createArtifact:a=>records.push({...a,id:records.length+1})};
}
const answered='第 2 项要求学员提交观察记录。';
const reader='只做复核，先别动原稿。第 2 项要交什么？';
const bad='我已经为您保存了新稿，右栏已更新。internal.path';
const respond=(kind,reply)=>({chatAgent:async()=>({content:JSON.stringify({kind,reply})})});
const model=(...args)=>({resolveProviderConfig:()=>({}),createAiClientByConfig:()=>respond(...args)});
const unsafe=text=>/已(?:经)?(?:为您)?(?:保存|改好|修改|更新)|internal\.path/.test(text);
(async()=>{
 for(const stage of stages){
   const db=backend(), p={notebookId:1,stage,lessonNumber:1,instruction:reader,context:answered};
   const falseClaim=await understand(db,p,model('answer',bad));
   mark(stage+'-false-success',!unsafe(falseClaim.reply)&&!db.records.some(r=>unsafe(r.content.assistant)));
   const edit=await understand(db,p,model('edit','这就帮您改写。'));
   mark(stage+'-readonly',!['approve','edit'].includes(edit.kind)&&!edit.agreement);
   const ok=await understand(db,p,model('answer',answered));
   mark(stage+'-positive',ok.kind==='answer'&&ok.reply===answered);
   const change=await understand(db,{...p,instruction:'只改第4项画面，其他不动口播和时长。'},model('edit','仅改第4项的画面。'));
   mark(stage+'-limited',change.kind==='edit');
   mark(stage+'-no-course-write',db.records.every(r=>r.type==='teacher_assistant_discussion'));
 }
 const state={notebook:{name:'合成案例'},lessonNumber:1,sources:[]};
 const video=await converse({state,message:reader,client:respond('answer',bad)});
 mark('video-special-false-success',!video.edited&&!unsafe(video.reply));
 const choice=await converse({state,message:reader,client:respond('edit','整理这节课。')});
 mark('video-special-readonly',!choice.edited&&!choice.receipt.understanding);
 const result={total:checks.length,passed:checks.filter(r=>r.pass).length,checks};
 console.log(JSON.stringify(result));if(result.total!==result.passed)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
