'use strict';
// Browser -> registered revisionRead IPC -> PGlite. This synthetic course has
// no remote provider, application session, teacher or production database.
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-learner-work-'));
require('../src/main/host/electron').__setHost({app:{getPath:()=>dir,isPackaged:false}});
const pg=require('../src/main/database/pg/client');
const db=require('../src/main/database/db-pg').fromTenant('teaching-fit-probe');
const {fingerprint}=require('../src/main/services/course-material-write.service');
const {workspace}=require('./isolated-review-browser.cjs');
const {chromium}=require('playwright-core');
const {findChromium}=require('../src/server/browser-shim');
const ipc=new Map();
require('../src/main/ipc/v2/revision.handlers').register({handle:(k,v)=>ipc.set(k,v)},()=>({db}));
const checks=[],unexpected=[],calls=[];
let browser,page;
const rubric='逐次记录载荷与变形量';
const action='学生独立完成纸桥承重测试，提交实测曲线和记录表。';
const point={id:'p',title:'纸桥承重',objective:'学生独立完成纸桥承重测试',sourceKind:'teacher-design',
  sourceNote:'课堂合成任务',difficulty:2,estimateMinutes:30,disposition:'required',prerequisiteIds:[]};
const lesson={session:1,minutes:45,activities:[{kind:'explain',minutes:15,pointIds:['p']},
  {kind:'practice',minutes:25,pointIds:['p'],evidence:'提交纸桥承重实测曲线和记录表',rubric},
  {kind:'review',minutes:5,pointIds:['p'],evidence:'展示实测曲线',rubric}]};
const plan={sourceFingerprint:fingerprint([]),totalMinutes:45,boundaries:'学生独立操作。',points:[point],lessons:[lesson]};
const schedule={header:{minutesPerHour:45},teachingPlan:plan,schedule:[{session:1,content:point.title,hours:1,durationMinutes:45}]};
const good='已确认的测验或作业中有实作任务及评价依据';
const absent='未找到对应实作任务';
const uncertain='版本、内容或知识点归属待核';
const weak='评价依据待核';
async function test(){
  await require('../src/main/services/workspace-dir.service').setRoot(db,dir);
  const {id:notebookId}=await db.createNotebook({name:'实验实作证据核验',minutesPerHour:45});
  const scope={notebookId,stage:'design',lessonNumber:1};
  const saved=(stage,type,content,lessonNumber)=>db.createArtifact({notebookId,stage,type,content,
    status:'confirmed',confirmed:true,metadata:lessonNumber?{lessonNumber}:{}});
  await saved('material','course_context',{preparationHandoff:{fingerprint:fingerprint([]),
    planMode:'course',totalHours:1,hoursPerSession:1,minutesPerHour:45,materialDraft:point.objective}});
  await saved('schedule','schedule_table',schedule);
  const design=await saved('design','design_doc',{title:point.title,lessonMeta:{lessonNumber:1},
    inClass:{phases:[{phase:'测试',duration:45,studentActions:action}]}},1);
  const before=await db.getArtifactById(design.id);
  const ui=await workspace();
  browser=await chromium.launch({executablePath:findChromium(),headless:true});
  page=await browser.newPage({viewport:{width:1100,height:750}});
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>unexpected.push(e.message));
  await page.route('**/*',r=>{unexpected.push(r.request().resourceType());return r.abort();});
  await page.setContent('<div id="root"></div>');
  await page.evaluate(scope=>{window.testScope=scope;},scope);
  await page.exposeFunction('invokeFixture',async(name,p)=>{
    if(name!=='revisionRead'){unexpected.push(name);throw Error('Read only');}
    const r=await ipc.get('v2:'+name)(null,p);
    assert(r.success,r.error);
    assert.equal(r.data.alignment.fulfilment.length,1);
    calls.push(r.data.alignment.fulfilment[0]);
    return r;
  });
  const item=page.locator('[data-goal="goal/p"]');
  const task=(instruction=action,change={})=>({pointIds:['p'],instruction,rubric,...change});
  async function view(id,state,want,valid=false){
    const offset=calls.length;
    if(!offset)await page.addScriptTag({content:ui,type:'module'});
    else await page.getByRole('button',{name:'重新检查已保存正文'}).click();
    await page.waitForFunction(({want,state})=>{
      const row=document.querySelector('[data-goal="goal/p"]');
      return row?.dataset.fit===state&&row.innerText.includes(want)&&
        !Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='重新检查已保存正文')?.disabled;
    },{state,want});
    assert.equal(calls.length,offset+1);assert.equal(await item.count(),1);
    const label=await item.innerText(),record=calls.at(-1);
    assert.equal(record.goal,'goal/p');assert.equal(record.state,state);
    assert.equal(!!record.units.length,state==='linked');
    assert.equal(!!record.withCriteria.length,valid);
    assert.equal(label.includes(good),valid);
    assert(!label.includes('goal/'));
    assert.deepEqual(await db.getArtifactById(design.id),before);
    checks.push({id,label,record});
  }
  await saved('homework','homework_set',{tasks:[task()]},2);
  await view('wrong-lesson','unverified',uncertain);
  await saved('quiz','quiz_set',{questions:[task('请选择纸桥的受力类型。',{type:'single'})]},1);
  await view('choices','missing',absent);
  const hw=await saved('homework','homework_set',{tasks:[task()]},1);
  await view('same-lesson','linked',good,true);
  const replace=async(unit,extra={})=>db.updateArtifact(hw.id,{content:{tasks:[unit]},...extra});
  await replace(task('学生独立制作陶艺花瓶，提交作品照片。',{title:point.title,knowledgePoints:[point.title]}));
  await view('different-work-same-id','unverified','操作或对象');
  await replace(task(action,{rubric:'接缝平整、针距均匀。'}));
  await view('only-criteria-replaced','linked',weak);
  await replace(task('每组测定纸桥能承受的最大重量，交回逐级加载的实测数据表。',
    {rubric:'加载过程记录完整，形变量和载荷能对应。'}));
  await view('compatible-phrasing','linked',good,true);
  await replace(task(action,{generationLineage:{lessonNumber:1,references:[
    {part:{kind:'blueprint-lesson',lessonNumber:1,version:'earlier'}}]}}));
  await view('old-blueprint','unverified',uncertain);
  await replace(task());
  await view('corrected','linked',good,true);
  assert.deepEqual(unexpected,[]);
  console.log(JSON.stringify({checks,readOnly:true,reads:calls.length,network:0,mode:'isolated-browser-ipc'},null,2));
}
test().catch(async e=>{
  console.error(e,JSON.stringify({checks,unexpected,calls}));
  if(page)console.error((await page.locator('body').innerText()).slice(0,800));
  process.exitCode=1;
}).finally(async()=>{
  if(browser)await browser.close();
  await pg.closeAll();
  if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-learner-work-'))fs.rmSync(dir,{recursive:true,force:true});
});
