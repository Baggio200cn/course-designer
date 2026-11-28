'use strict';
const assert = require('assert/strict');
const { createTools, planSections } = require('../src/main/services/micro-agent-tools');
const { run } = require('../src/main/services/micro-agent.service');
const { validatePlan } = require('../src/main/services/micro-planner.service');

module.exports = async function testMicroAgent() {
  const state = {notebook:{name:'测试课'}, lessonNumber:1, sourceVersion:'s1', targetVersion:null,
    sources:[{id:11,usable:true,label:'课件',type:'ppt_outline',content:{title:'学生依据客户反馈核对范围卡。'}},
      {id:12,usable:true,label:'讲稿',type:'lecture_final',content:{finalScript:'先区分猜测、证据和已经确认的事实。'}},
      {id:13,usable:false,label:'设计',type:'design_doc',content:null}]};
  const work = {sections:{narration:'大家好。接下来一起看证据。'},revision:1};
  const kit = (draft,message) => createTools({state,durationSec:60,draft,preferences:{},teacherMessages:[message],validatePlan});
  const partial = kit(work,'只把口播第一句改成一个提问。');
  await assert.rejects(partial.execute('read_source',{id:'13'}),/不能读取/);
  await assert.rejects(partial.execute('read_source',{id:'99'}),/不能读取/);
  await assert.rejects(partial.execute('write_section',{section:'narration',text:'全部替换'}),/只允许/);
  await partial.execute('patch_section',{section:'narration',oldText:'大家好。',text:'你的依据是什么？'});
  assert.equal(partial.finalize().sections.narration,'你的依据是什么？接下来一起看证据。');
  const plan = {title:'保留原题',goal:'理解证据',shots:[1,2].map(i=>({seconds:30,method:'teacher',visual:'老师展示范围卡',narration:'镜头'+i+'口播',review:'核对原文',sources:['11','12']})),teacherTasks:[]};
  const full = kit(work,'现在整理完整包');
  const empty={sections:{},revision:0};
  const options=kit(empty,'从课件第4页给我两个开场方向，先别改稿。');
  await options.execute('present_directions',{options:['风险先说','先问四问'].map(title=>({title,opening:title,why:'引出任务'}))});
  assert.equal(options.edited,false);assert.equal(options.directions.options[1].number,2);
  const first=kit(empty,'采用第二种，只改第一镜口播');
  const metricState={...state,sources:[{id:51,type:'ppt_outline',label:'课件',usable:true,content:{text:'7/13、54%仅为演示输出，不能作为客户现状。'}}]};
  const metricKit=createTools({state:metricState,durationSec:60,draft:{sections:{}},preferences:{},teacherMessages:['采用第二种，只改第一镜口播'],validatePlan});
  await metricKit.execute('read_source',{id:'51'});
  await assert.rejects(metricKit.execute('write_shot',{text:'演示了7个专业、54%达标率。'}),/指标含义/);
  await first.execute('write_shot',{text:'你的依据是什么？'});first.finalize();assert(!empty.plan);assert.equal(empty.shotDrafts[1].narration,'你的依据是什么？');
  const accepted=await run({state:{...state,session:{content:{draft:empty,messages:[{role:'assistant',result:{id:empty.id}}]}}},message:'确认',durationSec:60,mode:'agent',validatePlan,client:{chatAgent(){throw Error('采用已有台词无需再调用模型')}}});
  assert.equal(accepted.draft.shotDrafts[1].adopted.narration,'你的依据是什么？');assert(!accepted.draft.plan);
  const bundle=kit(accepted.draft,'按照这个开头的建议，请生成完整的提示词，脚本，分镜头的教学包，然后我们再讨论，确认后再输出，可以吗');
  assert.equal(bundle.turn.route,'package');assert.equal(kit(empty,'好的，我了解了，请你帮助我生成正式版的交付包，可以让我逐一进行浏览；').turn.route,'package');
  assert.equal(kit(empty,'请直接起草完整的60秒教师口播片头制作包，安排分镜和逐镜口播。').turn.route,'package');
  assert.equal(kit(empty,'先别起草完整制作包，只讨论分镜。').turn.writable,false);
  const evidence = [{sourceId:'11',quote:'学生依据客户反馈核对范围卡'},{sourceId:'12',quote:'先区分猜测、证据和已经确认的事实'}];
  await assert.rejects(full.execute('set_plan',{plan,evidence}),/先读取/);
  await full.execute('read_source',{id:'11'});await full.execute('read_source',{id:'12'});
  await assert.rejects(full.execute('set_plan',{plan,evidence:[{sourceId:'11',quote:'不是来自材料的这段文字'}]}),/逐字/);
  const optionsBySource = await Promise.all(['11','12'].map(id => full.execute('read_source',{id})));
  const byId = optionsBySource.map(({id,excerpt,evidenceOptions}) => {
    assert(evidenceOptions.length && evidenceOptions.every(option => excerpt.includes(option.quote)));
    return {sourceId:String(id),evidenceId:evidenceOptions[0].evidenceId};
  });
  const failure = {sourceId:'12',evidenceId:byId[0].evidenceId};
  await assert.rejects(full.execute('set_plan',{plan,evidence:[byId[0],failure]}),error =>
    error.recovery?.sourceId === '12' && error.recovery.evidenceOptions.every(e=>optionsBySource[1].excerpt.includes(e.quote)));
  await assert.rejects(full.execute('set_plan',{plan,evidence:[byId[0],{...byId[1],quote:'模型改写的假引文'}]}),/逐字/);
  await full.execute('set_plan',{plan,evidence:byId});
  assert.deepEqual(work.evidence.map(e=>e.quote),optionsBySource.map(r=>r.evidenceOptions[0].quote));
  const scoped=kit({sections:{}},'起草本节完整制作包');
  await scoped.execute('read_source',{id:'11',offset:optionsBySource[0].totalChars-3});
  await scoped.execute('read_source',{id:'12'});
  await assert.rejects(scoped.execute('set_plan',{plan,evidence:byId}),/逐字/);
  await full.execute('set_plan',{plan,evidence});full.finalize();
  const old = structuredClone(work.plan), edit = kit(work,'只把第一个镜头的口播改成一个问题');
  for (const question of ['你觉得第一镜改成提问怎么样？','从课件给我两个开场方向，先别改。','如果用订餐举例讲如何问清需求，你觉得合适吗？','好的','不要生成制作包，只讨论。']) {
    const consult=kit(work,question);
    assert(!consult.turn.writable,question);
    for (const name of ['set_plan','write_section','patch_section','patch_plan']) assert.equal(consult.canUse(name),false,question);
    await assert.rejects(consult.execute('patch_plan',{shotId:1,field:'narration',oldText:old.shots[0].narration,text:'误改'}),/只允许/);
  }
  const picked=kit(work,'采用第二种，只改第一镜口播。');
  assert.deepEqual(picked.scope,{tool:'patch_plan',shotId:1,field:'narration'});
  await assert.rejects(picked.execute('patch_plan',{shotId:2,field:'narration',oldText:old.shots[1].narration,text:'错镜头'}),/只允许/);
  assert.equal((await picked.execute('load_skill',{name:'facts'})).name,'facts');
  await assert.rejects(edit.execute('patch_plan',{field:'title',oldText:old.title,text:'越界改名'}),/只允许/);
  await edit.execute('patch_plan',{field:'narration',shotId:1,oldText:old.shots[0].narration,text:'为什么？'});
  old.shots[0].narration='为什么？';assert.deepEqual(edit.finalize().plan,old);
  state.session={content:{draft:work,preferences:{},messages:[]}};
  const fn=(name,args)=>({id:name,type:'function',function:{name,arguments:JSON.stringify(args)}});
  let attempts=0;
  const recovered = await run({state:{...state,session:null},message:'请起草完整的60秒片头制作包。',durationSec:60,mode:'plan',validatePlan,client:{
    endpointId:'fixture',lastMeta:{tokensOut:3},chatAgent:async ({messages})=>{
      const reads=JSON.parse(messages[1].content).packageSourceReads;
      const items=reads.map(r=>({sourceId:String(r.id),evidenceId:r.evidenceOptions[0].evidenceId}));
      if (++attempts===1) {
        items[1].evidenceId=items[0].evidenceId;
        return {role:'assistant',tool_calls:[fn('set_plan',{plan,evidence:items})]};
      }
      if (attempts===2) {
        const feedback=JSON.parse(messages.at(-1).content).recovery;
        assert.equal(feedback.sourceId,items[1].sourceId);
        items[1].evidenceId=feedback.evidenceOptions[0].evidenceId;
        return {role:'assistant',tool_calls:[fn('set_plan',{plan,evidence:items})]};
      }
      return {role:'assistant',content:'请审阅。'};
    }
  }});
  assert.equal(attempts,3);
  assert.equal(recovered.draft.evidence.length,2);
  assert(recovered.draft.evidence.every(e=>state.sources.some(s=>String(s.id)===e.sourceId && JSON.stringify(s.content).includes(e.quote))));
  const fake = async calls => run({state,message:'订午餐',durationSec:60,currentPlan:work.plan,mode:'agent',validatePlan,client:{endpointId:'fixture',lastMeta:{tokensOut:10},chatAgent:async()=>calls.shift()}});
  const redirected=await fake([{role:'assistant',tool_calls:[fn('remember_preference',{key:'午餐',quote:'订午餐'}),fn('redirect_to_lesson',{})]}]);
  assert.equal(redirected.receipt.outcome,'off_topic');assert(!redirected.edited);assert.deepEqual(redirected.preferences,{});assert.deepEqual(redirected.draft,work);
  await assert.rejects(()=>run({state,message:'停止',durationSec:60,mode:'agent',validatePlan,runtime:{cancelled:async()=>true},client:{chatAgent:()=>{throw Error('不应调用模型');}}}),e=>/取消|cancel/i.test(e.message+e.code));
  assert.deepEqual(planSections(work.plan),work.sections);
  const updates=[], turns=[{role:'assistant',tool_calls:[fn('read_source',{id:'12'}),fn('read_source',{id:'12',query:'不存在的搜索词'})]}, {role:'assistant',content:'可以从讲稿开始。'}];
  await run({state,message:'讲稿有哪些资料',durationSec:60,mode:'agent',validatePlan,runtime:{progress:p=>updates.push(p)},client:{endpointId:'kimi-k3',lastMeta:{tokensOut:3},chatAgent:async()=>turns.shift()}});
  const waiting=updates.filter(x=>x.phase==='model').at(-1);
  assert.equal(waiting.text,'正在等待 Kimi 回复'); assert(waiting.events.some(e=>e.phase==='action' && e.text==='已查阅本节讲稿原文片段')); assert(waiting.events.some(e=>e.text==='本节讲稿中未找到检索词'));
  assert(!JSON.stringify(updates).includes('先区分猜测、证据')); assert.equal(updates.at(-1).phase,'saving');
  const shotEvidence = '图中展示两张卡：课堂题和提交物。';
  await run({state,message:'这张图能用作开场吗？',screenshotText:shotEvidence,durationSec:60,mode:'agent',validatePlan,client:{
    lastMeta:{tokensOut:3},chatAgent:async ({messages})=>{
      assert.match(messages[0].content,/截图识别为待核对/);
      assert.equal(JSON.parse(messages[1].content).screenshotObservation,shotEvidence);
      assert.equal(messages.at(-1).content,'这张图能用作开场吗？');
      return {role:'assistant',content:'可以给老师一个开场参考。'};
    }
  }});
  console.log('Native agent: scoped sources, evidence, exact edits, role redirect with no writes and pre-call cancellation PASS');
};
