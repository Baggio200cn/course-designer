'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const standalone=require.main===module;
const dir=standalone?fs.mkdtempSync(path.join(os.tmpdir(),'verify-h20-room-')):null;
const root=standalone&&process.argv[2]?fs.mkdtempSync(path.join(path.resolve(process.argv[2]),'room-')):dir;
if(standalone)Object.assign(process.env,{YUKE_PG_URL:'pglite://memory',YUKE_ROOM_FILE:path.join(dir,'rooms.json'),YUKE_PORT:'0',YUKE_BASE:'/yuke',YUKE_DATA_ROOT:dir,YUKE_FEEDBACK_AUTOIMPORT:'0',YUKE_ADMIN_CODES:'',YUKE_SESSION_SECRET:randomBytes(48).toString('hex')});

const {server}=require('../src/server/server');
const pg=require('../src/main/database/pg/client');
const contract=require('../src/main/services/teaching-plan-contract.service');
const run=async(integration={})=>{
 const {lessonNumber=1,dir:temp=dir,root:output=root,teacherId='ROOM-teacher'}=integration;
 const db=require('../src/main/database/db-pg').fromTenant(teacherId);
 const roles=['teacher','student','observer','reviewer','improvement','other'];
 const code=key=>key==='teacher'?teacherId:'ROOM-'+key;
 fs.writeFileSync(path.join(temp,'invites.json'),JSON.stringify(Object.fromEntries(roles.map(k=>[code(k),{name:k,roomOnly:k!=='teacher',disabled:false,quotaCNY:0}]))));
 const mats=integration.nb?.courseMaterials||[{id:'m1',fileName:'公告',tags:['content'],text:'请分别标注公告发布与生效日期。'}];
 const nb=integration.nb||await db.createNotebook({name:'合成课次',courseMaterials:mats,minutesPerHour:45});
 const g={course:nb.id,lesson:lessonNumber,batch:'trial-1',until:Date.now()+600000,publisher:code('teacher'),student:code('student'),reviewer:code('reviewer'),observer:code('observer'),improvement:code('improvement')};
 fs.writeFileSync(process.env.YUKE_ROOM_FILE,JSON.stringify([g]));
 const schedule=[{session:1,hours:1,durationMinutes:45,content:'公告'}];
 const point={id:'p',title:'日期',objective:'区分两种日期',sourceKind:'material',source:{...require('../src/main/services/material-understanding.service').chunksOf(mats[0]).chunks[0],materialRevision:require('../src/main/services/material-version.service').materialRevision(mats[0])},disposition:'required',difficulty:1,estimateMinutes:1,prerequisiteIds:[]};
 const plan={sourceFingerprint:require('../src/main/services/course-material-write.service').fingerprint(mats),points:[point],totalMinutes:45,lessons:[{session:1,minutes:45,activities:[{kind:'explain',minutes:20,pointIds:['p']},{kind:'practice',minutes:25,pointIds:['p'],evidence:'日期对照表',rubric:'分别标明两种日期'}]}]};
 const bp=integration.bp||await db.createArtifact({notebookId:nb.id,stage:'schedule',type:'schedule_table',confirmed:true,status:'confirmed',content:{schedule,teachingPlan:contract.bindToSchedule(mats,{schedule},plan)}});
 const {lesson,version}=contract.readLessonBlueprint(await db.getArtifactsByNotebook(nb.id),mats,lessonNumber);
 const assignments=['春季公告3月1日发布，4月1日生效。','秋季公告10月1日起生效，9月2日发布。'].map((description,i)=>({id:'h'+i,type:'practice',description,title:'公告核验',deliverables:'独立标出发布日期和生效日期。',evaluationCriteria:['标明发布日期','标明生效日期','列出出处'],teacherAnswer:'仅教师可见',knowledgePoints:[lesson.points[0].title]}));
 const lineage=require('../src/main/services/product-lineage.service');
 for(const unit of assignments)unit.generationLineage=lineage.capture({db,notebookId:nb.id,lessonNumber,stage:'homework',unit,references:[lineage.artifactRef(bp,lesson,{kind:'blueprint-lesson',lessonNumber,version})]});
 const created=integration.created||await db.createArtifact({notebookId:nb.id,stage:'homework',type:'homework_set',metadata:{lessonNumber},confirmed:true,status:'confirmed',content:{tasks:assignments}});
 const hw=await db.getArtifactById(created.id);
 const recover=require('./learning-room-restore.cjs');
 const previous=process.env.H20_OLD_APP?await recover.snapshot(pg,temp,'previous',recover.rev(process.env.H20_OLD_APP)):null;
 const url='http://127.0.0.1:'+server.address().port+'/yuke';
 const browser=await require('playwright-core').chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
 const trace=[];
 try{
 const api=(page,data)=>page.request.post(url+'/api/learning-room',{data,headers:{'X-Yuke-Room':'1'}});
 const login=async role=>{
   const page=await browser.newPage({viewport:role==='student'?{width:390,height:844}:{width:1280,height:800}});
   page.setDefaultTimeout(6000);
   const login=await page.request.post(url+'/api/login',{data:{code:code(role)}});assert((await login.json()).ok);
   if(role==='teacher'){
     await page.goto(url+'/');
     await page.getByRole('link',{name:'学习任务与复测'}).click();
     await page.locator('h1').filter({hasText:'发布独立任务'}).waitFor();
     return page;
   }
   const r=await page.goto(url+'/learning');
   if(role==='other'){assert.equal(r.status(),403);return page;}
   await page.locator('h1').waitFor();return page;
 };
 const [teacher,student,observer,reviewer,improvement,other]=await Promise.all(roles.map(login));
 const list=async page=>{const r=await api(page,{action:'list'});assert.equal(r.status(),200);return r.json()};
 const deny=async(page,data)=>{assert.equal((await api(page,data)).status(),403);trace.push('blocked '+data.action)};
 assert.equal((await student.request.get(url+'/api/me')).status(),403);
 await deny(other,{action:'list'});await deny(student,{action:'assign',role:'publisher'});await deny(improvement,{action:'review'});
 const hit=async(page,label,i=0)=>{
   const response=page.waitForResponse(r=>r.url().endsWith('/api/learning-room')&&r.request().postDataJSON().action!=='list');
   await page.getByRole('button',{name:label,exact:true}).nth(i).click();
   assert.equal((await response).status(),200,label);trace.push(label);
 };
 const refresh=async p=>{await p.reload();await p.locator('h1').waitFor()};
 const submit=async text=>{await refresh(student);await student.locator('textarea').last().fill(text);await hit(student,'提交作品')};
 await hit(teacher,'确认发布独立任务');
 await submit('作品甲，发布3月1日，生效4月1日');
 const t=(await list(student)).items[0];
 assert(!JSON.stringify(t).includes('仅教师可见'));
 await deny(student,{action:'review',id:t.id,seq:t.seq});
 await refresh(observer);await hit(observer,'观察到独立操作');
 await refresh(reviewer);const before=(await list(reviewer)).items[0];
 await reviewer.locator('textarea').fill('依据待补');await hit(reviewer,'评价未通过');
 await refresh(student);await student.locator('textarea').fill('请查看已交两项日期');await hit(student,'提交申诉');
 await deny(reviewer,{action:'review',id:t.id,seq:before.seq,text:'旧窗口',pass:true});
 await refresh(reviewer);await reviewer.locator('textarea').fill('已核实两列正确');await hit(reviewer,'裁决通过');
 await refresh(teacher);const first=(await list(teacher)).items[0];
 assert.equal(first.state,'passed');
 await deny(teacher,{action:'assign',confirm:true,i:0,revision:first.revision,after:first.id});
 await hit(teacher,'确认发布复测',1);
 await submit('作品乙，9月2日发布，10月1日生效');
 await refresh(observer);await hit(observer,'观察到受助操作');
 await refresh(reviewer);await reviewer.locator('textarea').fill('受助完成两项');await hit(reviewer,'评价通过');
 const reopened=await login('student');
 const rows=(await list(reopened)).items;assert.deepEqual(rows.map(x=>x.state),['passed','assisted']);
 await reopened.screenshot({path:path.join(output,'phone.png'),fullPage:true});
 await refresh(improvement);const signals=await list(improvement);
 assert.equal(signals.signals.length,1);
 assert.deepEqual(Object.keys(signals.signals[0]).sort(),['category','id','state']);
 await hit(improvement,'立项调查');
 assert.equal((await list(improvement)).signals[0].state,'investigate');
 await deny(improvement,{action:'triage',id:signals.signals[0].id,decision:'dismiss'});
 if(previous){
  const recent=await recover.snapshot(pg,temp,'recent',recover.rev(process.cwd()));
  await recover.verify(previous,recent,process.env.H20_OLD_APP,hw,require('../src/main/services/artifact-revision.service').version,output);
 }
 fs.writeFileSync(process.env.YUKE_ROOM_FILE,'[]');await deny(student,{action:'list'});
 const report={scope:integration.bp?'UI blueprint, seeded lecture, IPC homework':'seeded confirmed blueprint and homework',blueprint:bp.id,homework:hw.id,version,trace,states:rows.map(t=>t.state)};
 fs.writeFileSync(path.join(output,'receipt.json'),JSON.stringify(report,null,2));console.log('PASS',output,JSON.stringify(report));
 }finally{await browser.close()}
};
module.exports=run;
if(standalone)run().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
