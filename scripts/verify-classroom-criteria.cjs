'use strict';
// Browser -> registered revisionRead IPC -> PGlite. This synthetic course has
// no remote provider, application session, teacher or production database.
process.env.YUKE_PG_URL='pglite://memory';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-criterion-check-'));
require('../src/main/host/electron').__setHost({app:{getPath:()=>dir,isPackaged:false}});
const pg=require('../src/main/database/pg/client');
const db=require('../src/main/database/db-pg').fromTenant('teaching-bounds-probe');
const {fingerprint}=require('../src/main/services/course-material-write.service');
const {workspace}=require('./isolated-review-browser.cjs');
const {chromium}=require('playwright-core');
const {findChromium}=require('../src/server/browser-shim');
const ipc=new Map();
require('../src/main/ipc/v2/revision.handlers').register({handle:(k,v)=>ipc.set(k,v)},()=>({db}));
const checks=[],unexpected=[],calls=[];
let browser,page;
const isBoard=process.argv.includes('--status');
const prefix='逐份记录土样编号和酸碱度读数，';
const rubric=isBoard?'木板长度误差不超过3毫米，木板宽度误差不超过1毫米':prefix+'读数误差不超过0.2';
const subject=isBoard?'木板尺寸':'土壤酸碱度';
const evidence='提交'+subject+'实测数据和实验记录';
const action='学生独立测量'+subject+'，'+evidence+'。';
const alt='学生用酸度计测定各份土样的pH值，上交带样本编号的实验记录。';
const point={id:'p',title:subject,objective:'学生独立测量'+subject,sourceKind:'teacher-design',
  sourceNote:'课堂合成任务',difficulty:2,estimateMinutes:30,disposition:'required',prerequisiteIds:[]};
const lesson={session:1,minutes:45,activities:[{kind:'explain',minutes:15,pointIds:['p']},
  {kind:'practice',minutes:25,pointIds:['p'],evidence,rubric},
  {kind:'review',minutes:5,pointIds:['p'],evidence:'展示实验记录',rubric}]};
const plan={sourceFingerprint:fingerprint([]),totalMinutes:45,boundaries:'学生独立操作。',points:[point],lessons:[lesson]};
const schedule={header:{minutesPerHour:45},teachingPlan:plan,schedule:[{session:1,content:point.title,hours:1,durationMinutes:45}]};
const good='已确认的测验或作业中有实作任务及评价依据';
const pending='评价依据待核';
async function test(){
  await require('../src/main/services/workspace-dir.service').setRoot(db,dir);
  const {id:notebookId}=await db.createNotebook({name:'评分要求独立核对',minutesPerHour:45});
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
  const hw=await saved('homework','homework_set',{assignments:[task(action)]},1);
  async function view(id,tasks,valid,state,markers){
    const offset=calls.length;
    if(!offset)await page.addScriptTag({content:ui,type:'module'});
    else {
      await db.updateArtifact(hw.id,{content:{assignments:tasks}});
      await page.getByRole('button',{name:'重新检查已保存正文'}).click();
    }
    await page.waitForFunction(({state,markers})=>{
      const row=document.querySelector('[data-goal="goal/p"]');
      return row?.dataset.fit===state&&markers.every(t=>row.innerText.includes(t))&&
        !Array.from(document.querySelectorAll('button')).find(e=>e.textContent==='重新检查已保存正文')?.disabled;
    },{state,markers});
    assert.equal(calls.length,offset+1);assert.equal(await item.count(),1);
    const label=await item.innerText(),record=calls.at(-1);
    assert.equal(record.goal,'goal/p');assert.equal(record.state,state);
    assert.equal(!!record.units.length,state==='linked');
    assert.deepEqual(record.withCriteria,valid.map(i=>hw.id+'/assignments/'+i));
    assert.equal(label.includes(good),valid.length===tasks.length);
    assert(!/goal\/|assignments\/|pointIds|internal\.|undefined|null/.test(label));
    assert.deepEqual(await db.getArtifactById(design.id),before);
    assert.deepEqual((await db.getArtifactById(hw.id)).content.assignments,tasks);
    checks.push({id,label,state,criteria:record.withCriteria.length});
  }
  if(isBoard){
    const wide='木板宽度误差',long='木板长度误差';
    const withdrawn='本次木板宽度误差不纳入评分。';
    const amend=note=>task(action,{rubric:rubric+'。'+note});
    await view('board-before',[task(action)],[1],'linked',[good]);
    await view('excluded',[amend(withdrawn)],[],'linked',[pending,wide,'不计分']);
    await view('reference',[amend(wide+'只作参考。')],[],'linked',[pending,wide,'仅供参考']);
    await view('outside',[amend('本次只评木板长度误差。')],[],'linked',[pending,wide,'不在本次']);
    await view('defer',[amend(wide+'暂缓计分。')],[],'linked',[pending,wide,'暂缓']);
    await view('resume-neighbor',[amend(withdrawn+long+'恢复计分。')],[],'linked',[pending,wide]);
    await view('conditional-resume',[amend(withdrawn+'若教师同意，则恢复木板宽度误差评分。')],[],'linked',[pending,wide,'暂缓']);
    await view('only-one',[amend('上述两项不计分。木板宽度误差恢复评分。')],[],'linked',[pending,long]);
    await view('resumed',[amend(withdrawn+wide+'恢复计分。')],[1],'linked',[good]);
    await view('outside-score',[amend('木板厚度误差不参与评分。')],[1],'linked',[good]);
    await view('separate',[amend(wide+'不参与评分。'),task(action)],[2],'linked',[pending,wide,'第1项']);
    await view('board-after',[task(action)],[1],'linked',[good]);
  }else if(process.argv.includes('--compound')){
    const member=t=>task(alt,{rubric:t});
    const basis='读数误差≤0.20';
    await view('compound-before',[task(action)],[1],'linked',[good]);
    await view('field-lost',[member('记录土样编号，'+basis)],[],'linked',[pending,'酸碱度读数']);
    await view('record-reordered',[member('逐份记录pH值读数与土样编号，'+basis)],[1],'linked',[good]);
    await view('changed-record',[member('记录土样编号和含水量读数，'+basis)],[],'linked',[pending,'酸碱度读数']);
    await view('withdrawal',[member(rubric+'。本轮取消误差限制。')],[],'linked',[pending,'撤销']);
    await view('unrelated-rule',[member(rubric+'。封面颜色不计分。')],[1],'linked',[good]);
    await view('conditional',[member(rubric+'。此项标准尚待确认。')],[],'linked',[pending,'暂缓']);
    await view('compound-after',[task(action)],[1],'linked',[good]);
  }else{
    const changed=s=>task(action,{rubric:prefix+s});
    await view('as-written',[task(action)],[1],'linked',[good]);
    await view('relaxed',[changed('读数误差不超过2.0')],[],'linked',[pending,'0.2','2.0']);
    await view('reversed',[changed('读数误差必须超过0.2')],[],'linked',[pending,'不超过','超过','0.2']);
    await view('equivalent',[changed('读数误差≤0.20')],[1],'linked',[good]);
    await view('mixed',[changed('读数误差必须超过0.2'),task(action)],[2],'linked',[pending,'第1项','0.2']);
    await view('alternate',[task(alt)],[1],'linked',[good]);
    await view('water',[task(alt.replace('土样','池水'))],[],'unverified',['尚未对应']);
    await view('unrecognized',[changed('读数误差不超过0.2格')],[],'linked',[pending]);
    await view('restored',[task(action)],[1],'linked',[good]);
  }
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
  if(path.dirname(dir)===os.tmpdir()&&path.basename(dir).startsWith('yuke-criterion-check-'))fs.rmSync(dir,{recursive:true,force:true});
});
