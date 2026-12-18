'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'verify-h20-teacher-'));
const root=process.argv[2]?fs.mkdtempSync(path.join(path.resolve(process.argv[2]),'teach-')):dir;
console.log('evidence',root);
Object.assign(process.env,{YUKE_PG_URL:'pglite://memory',YUKE_ROOM_FILE:path.join(dir,'rooms.json'),YUKE_PORT:'0',YUKE_BASE:'/yuke',YUKE_DATA_ROOT:dir,YUKE_FEEDBACK_AUTOIMPORT:'0',YUKE_ADMIN_CODES:'',YUKE_SESSION_SECRET:randomBytes(48).toString('hex'),YUKE_WORKER_POLL_MS:'80'});
const provider=require('../src/main/api/provider-config');
provider.resolveProviderConfig=async()=>({provider:'moma',endpointId:'kimi-k3',apiKey:'synthetic'});
provider.createAiClientByConfig=()=>({
 chatAgent:async()=>({content:JSON.stringify({kind:'edit',reply:'我理解您希望按确认稿安排两节课，各45分钟，每节保留25分钟实操。'})}),
 chatJson:async({userPrompt,systemPrompt})=>{
  if(systemPrompt?.includes('evaluationCriteria')&&systemPrompt.includes('deliverables')){
    assert.ok(userPrompt.includes('补发通知')||systemPrompt.includes('补发通知'));
    return {tasks:['春季公告3月1日发布，4月1日生效。','秋季公告10月1日起生效，9月2日发布。'].map((description,i)=>({title:'核对公告'+i,type:'practice',description,deliverables:'独立标出发布日期和生效日期。',evaluationCriteria:['标明发布日期','标明生效日期','列出出处'],knowledgePoints:['判断适用日期'],estimatedMinutes:12}))};
  }
  let input;try{input=JSON.parse(userPrompt)}catch{}
  if(input?.teacher)return {reply:'已整理目标。',materialDraft:'对照原文与转载，实操练习25分钟。',
    draft:{teachingSkill:{profile:'humanities',level:'初中',misconception:'以转载时间为准',correction:'对照首发',assessment:'提交核对单'},audience:'初中一年级',goal:'能定位原文并填写核对单',boundaries:'仅使用公告样例',totalHours:2,minutesPerHour:45,hoursPerSession:1},
    points:[{title:'定位原文',materialId:'original',locator:input.evidence[0].passages[0].locator}],
    exercise:{title:'公告练习单',text:'找出适用日期，标注原句。',materialId:'original',locator:input.evidence[0].passages[0].locator}};
  if(input?.evidence)return {reason:'两节各45分钟',visualDirection:'对照公告原文',points:['定位原文','判断适用日期'].map((title,i)=>({id:'p'+i,title,objective:'能'+title,difficulty:2,estimateMinutes:12,prerequisiteIds:[],sourceNumber:i+1})),
    lessons:['核对公告出处','判断公告适用日期'].map((title,i)=>({title,minutes:45,activities:[{kind:'explain',minutes:20,pointIds:['p'+i]},{kind:'practice',minutes:25,pointIds:['p'+i],evidence:'独立提交核对单'+(i+1),rubric:'标明日期与依据'}]}))};
  console.log('design call',String(userPrompt).slice(0,35));
  return JSON.stringify({teachingObjectives:{knowledge:['区分发布日期与生效日期'],skills:['独立制作核对单'],literacy:['尊重原文']},inClass:{phases:[20,25].map((duration,i)=>({duration,name:['讲解','实操'][i],teacherActivity:'核对公告生效日期',studentActivity:'独立完成核对单',designIntent:'区分两种日期'}))}});
 }
});
const {server}=require('../src/server/server');
const db=require('../src/main/database/db-pg').fromTenant('TEST-A');
const boundary=require('../src/main/services/teacher-conversation.service');
let page,browser;
async function run(){
 fs.writeFileSync(path.join(dir,'invites.json'),JSON.stringify({'TEST-A':{name:'合成教师',quotaCNY:0,disabled:false}}));
 const nb=await db.createNotebook({name:'合成公告核验课',minutesPerHour:45,hoursPerSession:1,totalHours:2,courseMaterials:[{id:'original',fileName:'公告原文.md',tags:['content'],text:'原始公告三月一日发布，四月一日起实施。请定位原文。'},{id:'other',fileName:'日期核对.md',tags:['content'],text:'第二份公告九月一日发布，十月一日生效。请判断适用日期。'},{id:'new',fileName:'勘误.md',tags:['content'],text:'补发通知明确九月二日发布，十月一日生效。'}]});
 await require('../src/main/services/workspace-dir.service').setRoot(db,dir);
 const base={notebookId:nb.id,phase:'prep'};
 const state=await boundary.read(db,base);
 const ready=await boundary.turn(db,{...base,key:'release-prep-001',message:'请整理初中备课，2 学时，每学时45分钟',expectedRevision:state.revision,expectedStamp:state.stamp},{},provider);
 assert.equal(ready.turns.at(-1).status,'ready',ready.turns.at(-1).error);
 await boundary.confirm(db,{...base,turnId:ready.revision,expectedStamp:ready.stamp,adoptExercise:true});
 const url='http://127.0.0.1:'+server.address().port+'/yuke';
 browser=await require('playwright-core').chromium.launch({executablePath:require('../src/server/browser-shim').findChromium(),headless:true});
 page=await browser.newPage({viewport:{width:1440,height:900}});
 page.setDefaultTimeout(6500);
 page.on('pageerror',e=>console.error('DOM',e.message));
 page.on('request',r=>{if(r.url().endsWith('/api/ipc'))console.log('ipc',r.postDataJSON().channel)});
 await page.goto(url+'/login.html');
 await page.locator('#code').fill('TEST-A');await page.locator('#go').click();
 const click=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first().click();
 const back=page.getByRole('button',{name:/我的课程/});
 await back.or(page.getByRole('button',{name:/合成公告核验课/})).first().waitFor();
 if(await back.isVisible())await back.click();
 await click(/合成公告核验课/);
 await page.getByText('课程蓝图',{exact:true}).first().click();
 await page.getByText(/请告诉我课次安排/).first().waitFor();
 await page.getByLabel('给助手的消息').fill('请按确认稿起草两节课程蓝图，保留每节25分钟实操。');
 await click('发送');await click('理解正确，更新草稿');
 await page.locator('.lesson-maps').first().waitFor();
 await page.locator('summary').filter({hasText:'第 2 节 · 判断公告适用日期'}).click();
 for(const b of await page.locator('.lesson-maps > summary').all())await b.click();
 assert.equal(await page.locator('.lesson-maps').count(),2);
 await page.screenshot({path:path.join(root,'maps.png')});
 await click('确认蓝图');
 await page.getByRole('button',{name:/生成所选/}).waitFor();
 const basis=async n=>require('../src/main/services/teaching-plan-contract.service').readLessonBlueprint(await db.listArtifacts({notebookId:nb.id}),(await db.getNotebookById(nb.id)).courseMaterials,n);
 const pre=[(await basis(1)).version,(await basis(2)).version];
 await page.getByTestId('design-choice-2').getByText('核对变更').click();
 await page.getByPlaceholder('按资料名称或正文查找').fill('补发通知');
 await click('查找可用正文');
 await page.locator('label').filter({hasText:'补发通知'}).locator('input').check();
 await click('确认本节依据');
 await page.getByText('确认整门课蓝图，进入教学设计',{exact:true}).waitFor();
 const post=[(await basis(1)).version,(await basis(2)).version];
 assert.equal(pre[0],post[0]);assert.notEqual(pre[1],post[1]);
 assert.equal((await basis(2)).lesson.points[0].source.materialId,'new');
 await click('确认整门课蓝图，进入教学设计');
 await page.getByLabel('选择第 1 节').uncheck();
 await page.getByLabel('选择第 2 节').check();
 await click('生成所选 1 节的教学设计');
 await page.getByTestId('design-choice-2').getByText('设计待确认').waitFor({timeout:12000});
 await click('查看第 2 节教学设计');
 await page.getByText('查看本环节使用的蓝图依据',{exact:true}).click();
 await page.locator('.lesson-maps > summary').first().click();
 assert.match(await page.locator('.lesson-maps').first().innerText(),/独立提交核对单2/);
 await click('确认本节教学设计');
 await page.getByTestId('design-choice-2').getByText('设计已确认').waitFor();
 const beforeExport=(await db.listArtifacts({notebookId:nb.id})).find(a=>a.type==='design_doc');
 const stale=await page.evaluate(p=>window.electronAPI.exportDesignWordV2(p),{notebookId:nb.id,artifactId:beforeExport.id,lessonNumber:2,requireConfirmed:true,expectedUpdatedAt:'stale',expectedContent:beforeExport.content});
 assert.equal(stale.success,false);assert.match(stale.error,/刷新/);
 const waiting=page.waitForEvent('download',{timeout:9000});
 await click('下载本节教学设计');
 const out=path.join(root,'lesson.docx');
 await (await waiting).saveAs(out);
 const bytes=fs.readFileSync(out),sha256=createHash('sha256').update(bytes).digest('hex');
 const xml=await (await require('jszip').loadAsync(bytes)).file('word/document.xml').async('string');
 for(const phrase of ['独立制作核对单','区分发布日期与生效日期','尊重原文','核对公告生效日期','独立完成核对单','第 2 节'])assert.ok(xml.includes(phrase),phrase);
 const items=await db.listArtifacts({notebookId:nb.id});
 const d=items.find(a=>a.type==='design_doc'),word=items.find(a=>a.type==='design_export_word'&&a.content.sha256===sha256);
 assert.ok(word);assert.equal(word.content.lessonNumber,2);assert.ok(word.sourceArtifactIds.includes(d.id));
 console.log('download',sha256,d.id,word.content.sourceVersion);
 const bp=items.find(a=>a.type==='schedule_table'&&a.confirmed);
 const checkReopen=async label=>{
   await page.getByTestId('design-choice-2').getByText('设计已确认').waitFor();
   await click('查看第 2 节教学设计');
   await page.getByText('查看本环节使用的蓝图依据',{exact:true}).click();
   await page.locator('.lesson-maps > summary').first().click();
   const map=await page.locator('.lesson-maps').first().innerText();
   assert.match(map,/独立提交核对单2/);
   assert.equal(await page.getByTestId('flow-bp-obj-skill-2').inputValue(),'独立制作核对单');
   await page.screenshot({path:path.join(root,label+'.png')});
   const fresh=await db.getArtifactById(d.id);
   assert.equal(require('../src/main/services/artifact-revision.service').version(fresh),word.content.sourceVersion);
   return map;
 };
 await page.reload();
 const desktop=await checkReopen('desktop');
 page=await browser.newPage({viewport:{width:390,height:844}});
 page.setDefaultTimeout(8500);
 await page.goto(url+'/login.html');
 await page.locator('#code').fill('TEST-A');await page.locator('#go').click();
 await page.getByRole('button',{name:/我的课程|合成公告核验课/}).first().waitFor();
 if(await page.getByRole('button',{name:/我的课程/}).isVisible())await click(/我的课程/);
 await click(/合成公告核验课/);
 const phone=await checkReopen('mobile');
 assert.equal(phone,desktop);
 fs.writeFileSync(path.join(root,'chain.json'),JSON.stringify({pre,post,course:nb.id,blueprint:bp.id,design:d.id,export:word.id,sha256,version:word.content.sourceVersion,desktop,phone},null,2));
 // Only the lecture is seeded. Generate, save and confirm through the actual Web bridge.
 const lecture=await db.createArtifact({notebookId:nb.id,stage:'lecture',type:'lecture_final',metadata:{lessonNumber:2,topic:'核对公告日期'},sourceArtifactIds:[d.id],confirmed:true,status:'confirmed',content:{finalScript:d.content.teachingObjectives.skill.join('。')+'。对照公告原文，写出发布日期与生效日期。先找落款，再核对正文里关于开始执行的句子。补发通知在九月二日发布，十月一日生效。把这两个日期分别填入核对单，附上原句和出处。遇到转载日期时，应回到最初的公告，不要把转发时间当成执行时间。'}});
 const ipc=async (name,payload)=>{
   const r=await page.evaluate(([k,p])=>window.electronAPI[k](p),[name,{notebookId:nb.id,lessonNumber:2,...payload}]);
   assert.ok(r?.success,name+' '+r?.error);
   return r.data;
 };
 const {homeworkSet}=await ipc('homeworkGenerateV2',{options:{taskCount:2}});
 assert.equal(homeworkSet.tasks.length,2);
 const {homeworkId}=await ipc('homeworkSaveV2',{metadata:{lessonNumber:2},content:homeworkSet});
 const draft=await db.getArtifactById(homeworkId);
 assert.equal(draft.confirmed,false);
 await ipc('homeworkConfirmV2',{homeworkId,expectedRevision:require('../src/main/services/artifact-revision.service').version(draft)});
 const created=await db.getArtifactById(homeworkId);
 assert.ok(created.confirmed);
 console.log('lecture fixture',lecture.id,'approved homework',created.id);
 await browser.close();
 await require('./verify-learning-room.cjs')({created,nb:await db.getNotebookById(nb.id),bp,lessonNumber:2,dir,root,teacherId:'TEST-A'});
}
require('../src/server/context').runAs({userId:'TEST-A',name:'合成教师',code:'TEST-A'},run).then(()=>process.exit(0),async e=>{console.error(e);if(page&&!page.isClosed())console.log('BODY', (await page.locator('body').innerText()).slice(-1200));process.exit(1)});
