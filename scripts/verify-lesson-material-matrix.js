'use strict';

const assert=require('node:assert/strict');
const {overview,select,run,recoverChildCheckpoints}=require('../src/main/services/lesson-material-batch.service');
const {wrapIpcMain}=require('../src/main/ipc/_invoke');
const rows=[1,2,3].map(session=>({session,content:'课次 '+session}));
const art=(id,type,stage,lessonNumber,confirmed=true)=>({id,type,stage,confirmed,status:confirmed?'confirmed':'draft',metadata:{lessonNumber},content:{}});
const schedule=art(1,'schedule_table','schedule',null);
schedule.content={schedule:rows,teachingPlan:{points:[{id:'p',sourceKind:'teacher-design'}],lessons:rows.map(r=>({...r,minutes:45,activities:[{minutes:45,pointIds:['p']}]}))}};
const artifacts=[schedule,art(2,'design_doc','design',1),art(3,'design_doc','design',2),art(4,'design_doc','design',3),art(5,'ppt_outline','ppt',3)];
const db={listArtifacts:async()=>artifacts,getNotebookById:async()=>({name:'测试课',courseMaterials:[]})};
async function main(){
  const all=await overview(db,1);
  assert.equal(all.length,3);
  const cell=(ln,st)=>all[ln-1].cells.find(c=>c.stage===st);
  assert.equal(cell(1,'ppt').state,'ready');
  assert.equal(cell(3,'ppt').state,'confirmed');
  assert.equal(cell(1,'video').state,'waiting');
  assert.equal(cell(1,'lecture').state,'waiting');
  assert.throws(()=>select(all,[cell(3,'ppt')]),/已确认/);
  assert.throws(()=>select(all,[{...cell(1,'ppt'),sourceVersion:'stale'}]),/已变化/);
  assert.throws(()=>select(all,[cell(1,'ppt'),cell(1,'ppt')]),/重复/);
  const p={notebookId:1,items:select(all,[cell(1,'ppt'),cell(2,'ppt')])};
  const oldJob={payload:{...p,flowId:9},checkpoint:{cells:{'1:ppt':{state:'failed'}},child:{'1:ppt':{pptBatchCandidate:{pages:[1]}}}}};
  assert.deepEqual(recoverChildCheckpoints(oldJob,[cell(1,'ppt')],9),oldJob.checkpoint.child);
  assert.deepEqual(recoverChildCheckpoints(oldJob,[{...cell(1,'ppt'),sourceVersion:'other'}],9),{});
  assert.deepEqual(recoverChildCheckpoints(oldJob,[cell(1,'ppt')],8),{});
  const calls=[];let fail=true;
  wrapIpcMain({handle(){}}).handle('v2:pptLessonBatchStep',async (_e,req)=>{
    assert.equal(req.autoConfirm,false);calls.push(req.lessonNumber);
    if(req.lessonNumber===1 && fail)return {success:false,error:'试验超时'};
    artifacts.push(art(20+req.lessonNumber,'ppt_outline','ppt',req.lessonNumber,false));
    return {success:true,data:{ok:true,awaitingConfirm:true}};
  });
  const job=()=>({checkpoint:{},async setCheckpoint(o){this.checkpoint=structuredClone(o);},async setProgress(o){this.progress=structuredClone(o);}});
  const event={__job:job()};
  assert.equal((await run(db,event,p,async()=>{})).success,true);
  assert.deepEqual(calls,[1,2]);
  assert.equal(event.__job.progress.cells['1:ppt'].state,'failed');
  assert.equal(event.__job.progress.cells['2:ppt'].state,'draft');
  await run(db,event,p,async()=>{});
  assert.deepEqual(calls,[1,2]);
  const refreshed=await overview(db,1);
  assert.throws(()=>select(refreshed,[cell(2,'ppt')]),/已有草稿/);
  fail=false;
  await run(db,{__job:job()},{notebookId:1,items:select(refreshed,[refreshed[0].cells[0]])},async()=>{});
  assert.deepEqual(calls,[1,2,1]);
  assert.equal(artifacts.filter(a=>a.type==='ppt_outline').length,3);
  assert.equal(artifacts.find(a=>a.id===5).confirmed,true);
  console.log('PASS 3课次×5类、依赖、确认保护、过期版本、单项故障、服务器续跑与定向重试');
}
main().catch(e=>{console.error(e);process.exitCode=1;});

