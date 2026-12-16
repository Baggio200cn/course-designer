'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-test-assessment-'));
delete process.env.YUKE_PG_URL;
require('../src/main/host/electron').__setHost({app:{getPath:()=>tmp,isPackaged:false}});
const Database=require('../src/main/database/db-simple'),{version}=require('../src/main/services/artifact-revision.service');
const provider=require('../src/main/api/provider-config');
let calls=0,response;
provider.resolveProviderConfig=async()=>({});
provider.createAiClientByConfig=()=>({chatJson:async()=>{calls++;return structuredClone(response);}});
let db=new Database();
const handlers=new Map();
for(const stage of ['quiz','homework']){
  require('../src/main/ipc/v2/'+stage+'.handlers').register({handle:(k,f)=>handlers.set(k,f)},()=>({db}));
}
(async()=>{
 for (const stage of ['quiz','homework']){
   const {id:notebookId}=await db.createNotebook({name:stage+'观察方法'});
   const target=stage==='quiz'?'questions':'tasks', field=stage==='quiz'?'stem':'description';
   const create=(stage,type,content)=>db.createArtifact({notebookId,stage,type,metadata:{lessonNumber:1},confirmed:true,status:'confirmed',content});
   await create('ppt','ppt_outline',{pages:[{pageNumber:1,title:'怎样观察一片叶子'}]});
   const lecture=await create('lecture','lecture_final',{finalScript:'观察记录要点。'.repeat(21)});
   const original=[{[field]:'原稿',type:'short_answer'},{[field]:'保留题',type:'short_answer'}];
   const artifact=await create(stage,stage+'_set',{[target]:original});
   const before=version(artifact),p={notebookId,[stage+'Id']:artifact.id,expectedRevision:before,lessonNumber:1,mode:'edit',instruction:'把第一项换成观察记录。'};
   const turn=changes=>handlers.get('v2:'+stage+'Conversation')(null,{...p,...changes});
   const read=()=>db.getArtifactById(artifact.id);
   response={reply:'我已经为您修改了正文。',changes:[{number:1,fields:{[field]:'观察叶色，填写记录。'}}]};
   const audit=await turn({instruction:'只审核，第一项有什么问题？'});
   assert(audit.success&&audit.data.readOnly,audit.error);assert.doesNotMatch(audit.data.reply,/已经为您修改/);
   assert.equal(version(await read()),before);
   const proposal=await turn({});assert(proposal.success,proposal.error);
   const stale={candidate:proposal.data.candidate,accepted:true};
   assert(stale.candidate?.id);assert.equal(version(await read()),before);
   for(const bad of [{accepted:false},{instruction:'改第二题'},{instruction:'只看不改'}, {candidate:{...stale.candidate,changes:[{number:2,fields:{[field]:'越界'}}]}}])
     assert.equal((await turn({...stale,...bad})).success,false);
   await db.updateArtifact(lecture.id,{content:{finalScript:'换教材后先观察再记录。'.repeat(12)},confirmed:true,status:'confirmed'});
   assert.equal((await turn(stale)).success,false);
   assert.equal(version(await read()),before);
   const latest=await turn({});assert(latest.success,latest.error);
   const accepted={candidate:latest.data.candidate,accepted:true},count=calls;
   const result=await Promise.all([turn(accepted),turn(accepted)]);
   assert.ok(result.every(r=>r.success),JSON.stringify(result));
   assert.equal(result.filter(r=>r.data.replayed).length,1);
   const saved=await read();
   assert(!saved.confirmed);
   assert.equal(saved.content[target][0][field],'观察叶色，填写记录。');
   assert.equal(saved.content[target][1][field],'保留题');
   db=new Database();
   assert.equal((await turn(accepted)).data.replayed,true);
   assert.equal(calls,count);
   await db.updateArtifact(artifact.id,{content:{[target]:original},status:'draft',confirmed:false});
   assert.equal((await turn(accepted)).success,false);
   assert.equal((await read()).content[target][0][field],'原稿');
   console.log('PASS',stage,'question vs edit, preview, no adoption, changed scope, changed source, double submit, restart replay, late candidate; no second model call');
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
