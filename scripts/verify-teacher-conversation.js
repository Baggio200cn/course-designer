'use strict';
process.env.YUKE_PG_URL = 'pglite://memory';
const assert = require('node:assert/strict');
const dbModule = require('../src/main/database/db-pg');
const pg = require('../src/main/database/pg/client');
const { wrapIpcMain } = require('../src/main/ipc/_invoke');
const providers = require('../src/main/api/provider-config');
require('../src/main/services/auto-archive.service').archiveConfirmedArtifact = async () => ({ ok: true });

async function main() {
  const db = dbModule.fromTenant('assistant-conversation-fixture');
  const other = dbModule.fromTenant('different-teacher');
  const deps = () => ({ db });
  const registry = new Map();
  const ipc = wrapIpcMain({ handle: (name, callback) => registry.set(name, callback) });
  const send = (channel, payload) => registry.get('v2:' + channel)({}, payload);
  const notebook = await db.createNotebook({ name: '核验证据', courseMaterials: [{
    id: 'original', fileName: '证据核对.md', tags: ['content'], text: '定位原文，使用适用日期区分公告和转载，并提交可复核的结论。',
  }] });
  let failNext = false;
  let labModel;
  let calls = 0;
  providers.resolveProviderConfig = async ({ purpose }) => {
    assert(['course_context','schedule','teaching_text'].includes(purpose));
    return { provider: 'moma', endpointId: 'kimi-k3', apiKey: 'synthetic' };
  };
  providers.createAiClientByConfig = () => ({ chatJson: async ({ userPrompt }) => {
    if(labModel)return labModel().chatJson({userPrompt});
    calls++;
    if (failNext) { failNext = false; throw Error('模拟服务超时'); }
    const value = JSON.parse(userPrompt);
    if (value.teacher) return {
      reply: '已整理对象与学时。', materialDraft:'对照原文与转载，实操练习25分钟。',
      draft: { teachingSkill:{profile:'humanities',level:'初中',misconception:'以转载时间为准',correction:'对照首发',assessment:'提交核对单'}, audience: '初中一年级', goal: '能定位原文并填写核对单', boundaries: '课堂仅使用公告样例',
        totalHours: 2, minutesPerHour: 45, hoursPerSession: 1 },
      points: [{ title: '定位原文', materialId: 'original', locator: value.evidence[0].passages[0].locator }],
      exercise: { title: '公告练习单', text: '找出适用日期，标注原句。', materialId: 'original', locator: value.evidence[0].passages[0].locator },
    };
    assert.match(value.confirmedPreparation,/实操练习25分钟/);
    assert.equal(value.totalMinutes, 90);
    assert.equal(value.requiredPoints[0].title, '定位原文');
    assert.equal(value.requiredPoints[0].sourceNumber, 1);
    assert.equal(value.teacherExercise.title, '公告练习单');
    const revised = value.teacherRequest.includes('20 分钟');
    if (revised) assert.match(value.previousUnapprovedOutline, /review 10 分钟/);
    return { reason: revised ? '已调整复核时间。' : '两节各 45 分钟。', visualDirection: '用两份公告对照与时间轴。',
      points: [{ id: 'p', title: '定位原文', objective: '能标记出处', difficulty: 2, estimateMinutes: 12, prerequisiteIds: [], sourceNumber: 1 }],
      lessons: [0, 1].map((_, i) => ({ title: i ? '提交结论' : '读懂公告', minutes: 45, activities: [
        { kind: 'explain', minutes: revised ? 25 : 35, pointIds: ['p'] },
        { kind: 'review', minutes: revised ? 20 : 10, pointIds: ['p'], evidence: '核对单' },
      ] })) };
  } });
  require('../src/main/ipc/v2/material.handlers').register(ipc, deps);
  require('../src/main/ipc/v2/schedule.handlers').register(ipc, deps);
  require('../src/main/ipc/v2/design.handlers').register(ipc,deps);
  require('../src/main/ipc/v2/revision.handlers').register(ipc,deps);
  const basis = phase => ({ notebookId: notebook.id, phase });
  const read = async phase => (await send('getTeacherConversation', basis(phase))).data;
  const submit = async (phase, key, message, previous, extra = {}) => {
    const result = await send('sendTeacherConversation', { ...basis(phase), key, message, expectedRevision: previous.revision, expectedStamp: previous.stamp, ...extra });
    assert(result.success, result.error);
    return result.data;
  };
  const confirm = async (phase, state) => send('confirmTeacherConversation', {
    ...basis(phase), turnId: state.revision, expectedStamp: state.stamp, adoptExercise: phase === 'prep',
  });
  const blocked = await submit('blueprint', 'no-prep-01', '请排课', await read('blueprint'));
  assert.equal(blocked.turns[0].status, 'failed');
  assert.equal(calls, 0);
  const prep = await submit('prep', 'prep-first-01', '请整理初中备课，2 学时，每学时 45 分钟', await read('prep'));
  assert.equal(prep.turns[0].result.points[0].title, '定位原文');
  assert((await confirm('prep', prep)).success);
  let blueprint = await submit('blueprint', 'blue-start-01', '请按备课稿安排两节课', await read('blueprint'));
  assert.equal(blueprint.turns.at(-1).result.schedule.teachingPlan.totalMinutes, 90);
  failNext = true;
  blueprint = await submit('blueprint', 'blue-revise-01', '复核留 20 分钟', blueprint);
  assert.equal(blueprint.turns.at(-1).status, 'failed');
  assert.equal((await read('blueprint')).turns.at(-2).result.schedule.teachingPlan.totalMinutes, 90);
  blueprint = await submit('blueprint', 'blue-revise-01', '复核留 20 分钟', blueprint);
  assert.equal(blueprint.turns.at(-1).status, 'ready');
  assert.equal(blueprint.turns.at(-1).result.schedule.teachingPlan.lessons[0].activities[1].minutes, 20);
  const duplicate = await submit('blueprint', 'blue-revise-01', '复核留 20 分钟', blueprint);
  assert.equal(duplicate.turns.length, 3);
  assert.equal(calls, 4);
  const signed = await confirm('blueprint', blueprint);
  assert(signed.success, signed.error);
  assert.equal(signed.data.confirmed.content.teachingPlan.visualDirection, '用两份公告对照与时间轴。');
  const source = require('../src/main/services/teaching-plan-contract.service').readLessonBlueprint(
    await db.getArtifactsByNotebook(notebook.id), (await db.getNotebookById(notebook.id)).courseMaterials, 1);
  const skill=source.lesson.teachingSkill;
  assert.equal(skill.misconception,'以转载时间为准');
  const skillRegistry=require('../src/main/services/teaching-skill.service');
  assert.throws(()=>skillRegistry.bind({...skill,depth:'未确认的修改'}));
  assert.equal(skillRegistry.resolve({correction:'换案例'},skill).assessment,'提交核对单');
  assert.notEqual(skillRegistry.resolve({correction:'换案例'},skill).revision,skill.revision);
  for(const stage of require('../src/main/services/teacher-dialogue-policy').stages){
    const {records}=await require('../src/main/services/confirmed-handoff.service').readHandoff(db,await db.getNotebookById(notebook.id),{notebookId:notebook.id,lessonNumber:1,stage},'教学要求','');
    assert.equal(records.find(x=>x.type==='course_context')?.teachingSkill?.revision,skill.revision,stage);
  }
  assert.equal(source.lesson.visualDirection, '用两份公告对照与时间轴。');
  assert.equal(source.lesson.points[0].title, '定位原文');
  const fresh = await submit('blueprint', 'blue-revise-02', '保留两节课', await read('blueprint'));
  const beforeQuestion = calls;
  const reply = await submit('blueprint', 'blue-evidence-01',
    '你这个是什么意思，素材文本内容就是这些吗？知识点在哪里？', fresh, { screenshotText: '图中有课次、活动和所引用的片段。' });
  assert.equal(calls, beforeQuestion, 'checking sources does not regenerate the schedule');
  const answer = reply.turns.at(-1);
  assert.equal(answer.status, 'ready');
  assert.equal(answer.result.evidenceQuestion, true);
  assert.match(answer.result.reply, /知识点与依据/);
  assert.equal(answer.result.schedule.teachingPlan.totalMinutes, 90);
  assert.equal(answer.screenshotText, '图中有课次、活动和所引用的片段。');
  const evidence = require('../src/shared/blueprint-evidence');
  const footer = '国家应急广播 >科普动画 遇雷电天气时的应急避险技巧 国家应急广播网版权所有，未经书面授权禁止使用';
  assert.equal(evidence.evidenceKind({excerpt:footer}), 'video-page');
  assert.equal(evidence.evidenceKind({excerpt:'编号：F03；课程名称：试点课；小学：✓'}), 'catalog');
  assert.equal(evidence.evidenceKind({excerpt:'原文给出具体教学要点。版权所有。'}), 'excerpt');
  await require('../src/main/services/course-material-write.service').append(db, notebook.id, {
    id: 'new', fileName: '补充资料.md', tags: ['content'], text: '课后需填一份独立核对单。',
  });
  assert.equal((await confirm('blueprint', reply)).code, 'CONVERSATION_CHANGED');
  const boundary = require('../src/main/services/teacher-conversation.service');
  await assert.rejects(boundary.read(other, basis('prep')), { code: 'NOT_FOUND' });
  const book = await db.createNotebook({name: '多来源勾选', courseMaterials: [{id: 'toc', fileName: '目录', text: '测试课目录'}]});
  const course = {materialId: 'toc', code: 'T01', title: '公告核对', locator: '第一行', excerpt: '公告核对测试课', levels: ['初中']};
  await db.createArtifact({notebookId: book.id, type: require('../src/main/services/preparation-source-reading.service').TYPE,
    stage: 'material', title: '读取目录', content: {state: 'ready', catalog: [course], materialId: 'toc'}});
  const supplements = Array.from({length: 15}, (_, index) => ({id: 'source-' + index, title: '练习资料 ' + index,
    excerpt: '核对通知的发布主体与日期，并将判断依据逐条写入课堂记录。', url: 'https://example.org/source/' + index}));
  const payload = {notebookId: book.id, phase: 'prep'};
  const {stamp} = await boundary.read(db, payload);
  const savedTurn = await db.createArtifact({notebookId: book.id, type: 'teacher_conversation_turn', stage: 'material', title: '教师选用素材',
    content: {phase: 'prep', status: 'ready', stamp, startedAt: new Date().toISOString(), result: {
      draft: {audience: '初中', goal: '核对公告', boundaries: '仅用于模拟', totalHours: 1, minutesPerHour: 45, hoursPerSession: 1},
      work: {course, directoryUse: true, levels: course.levels, goals: [{level: '初中', goal: '核对原文'}], deliverables: {schedule: 1}, supplements}
    }}});
  const selected = supplements.slice(1).map(row => row.id);
  const receipt = await boundary.confirm(db, {...payload, turnId: savedTurn.id, expectedStamp: stamp, supplementIds: selected});
  assert.deepEqual(receipt.confirmed.content.preparationHandoff.plan.supplements.map(row => row.id), selected);
  let attempts=0;
  providers.createAiClientByConfig=()=>({chatJson:async()=>{
    attempts++;
    if(attempts===1) return {reply:'已完成'};
    return {cards:['规格','任务','复验','交付'].map(title=>({title,purpose:'填写并核对'+title,fields:[
      {label:'任务',guide:'记录要完成的工作'},{label:'证据',guide:'填写实际观察结果'}]})),supplements:[{kind:'建议',title:'核对时间',text:'用活动起止时间核对本节课的总分钟数。'}]};
  }});
  const packet=await submit('prep','create-cards-01','生成4张卡片模板并添加建议',await read('prep'));
  assert.equal(attempts,2);
  assert.equal(packet.turns.at(-1).result.resources.length,5);
  const saved=await confirm('prep',packet);
  assert(saved.success,saved.error);
  const stored=(await db.getNotebookById(notebook.id)).courseMaterials;
  assert.equal(stored.filter(m=>m.generatedPrepKind==='模板' && m.text.includes('填写提示')).length,4);
  assert(stored.find(m=>m.id==='original').text.includes('定位原文'));
  assert.equal((await read('prep')).turns.at(-1).result.resources[4].title,'核对时间');
  const oldState=await read('prep');
  const legacy=await db.createArtifact({notebookId:notebook.id,stage:'material',type:'teacher_conversation_turn',title:'缺失交付',status:'draft',
    content:{key:'legacy-empty',phase:'prep',stamp:oldState.stamp,status:'ready',startedAt:new Date().toISOString(),
      message:'请完善教学要求和计算示例。',result:{reply:'我将更新',draft:{},materialDraft:''}}});
  const legacyView=await read('prep');
  assert(legacyView.turns.find(t=>t.id===legacy.id).missingDelivery.length>=2);
  assert.equal((await confirm('prep',legacyView)).code,'INCOMPLETE_DELIVERY');
  const request='完善备课稿，列出典型误区、纠错活动、验收标准、计算示例及本课教学要求。\n已确认的理解：用记录中的算例。';
  let n=0;
  const body='每次调用 2000÷100=20 分，单位成功 2000÷80=25 分；50 次为 40 分，零成功无法计算。';
  const full={reply:'请核对',materialDraft:body,draft:{teachingSkill:{
    misconception:'分母相同',correction:'圈出分母',assessment:'独立列式'}}};
  providers.createAiClientByConfig=()=>({chatJson:async()=>++n===2?full:{reply:'已完成'}});
  const repaired=await submit('prep','repair-lesson-1',request,await read('prep'));
  assert.equal(n,2);
  assert.equal(repaired.turns.at(-1).result?.materialDraft,body,repaired.turns.at(-1).error);
  assert.equal((await read('prep')).turns.at(-1).result.draft.teachingSkill.correction,'圈出分母');
  await submit('prep','repair-lesson-1',request,repaired);
  assert.equal(n,2);
  const failed=await submit('prep','repair-lesson-2',request,repaired);
  assert.equal(n,5);assert.equal(failed.turns.at(-1).status,'failed');
  assert.equal(failed.turns.at(-2).result.materialDraft,body);
  assert(!(await confirm('prep',failed)).success);
  const guard=require('../src/shared/teaching-preservation');
  assert.deepEqual(guard.lost('2000分 ÷ 50次 = 40分/次','2000/50=40'),[]);
  assert.throws(()=>guard.protect('2000÷50=40','2000÷50=20','只改时长'),/遗漏/);
  guard.protect('2000÷50=40','','删除算式2000÷50=40');
  let revisions=0;
  providers.createAiClientByConfig=()=>({chatJson:async()=>++revisions===1?{...full,materialDraft:'仅有练习，2000÷80=25'}:full});
  const revised=await submit('prep','preserve-lesson-3','只调整实操时间，其他内容保留。\n已确认的理解：调整为25分钟',failed);
  assert.equal(revisions,2);
  assert.equal(revised.turns.at(-1).result?.materialDraft,body);
  {
  const add='请补全之前遗漏的50次成功案例的计算过程和教师参考答案，保留25分钟实操、45分钟总课时、零成功案例和失败调用计费的假设条件，其他内容保持不变。\n已确认的理解：补充教师参考答案';
  const problem=body+'\n45分钟，实操25分钟。失败调用计费是案例假设。成功50次，请独立计算。';
  const answer=problem+'\n教师参考答案：2000分÷100次=20分/次，2000分÷50次=40分/次。';
  assert(guard.prepIssues(add,problem+'\n教师参考答案：2000÷100=20').length);
  const history=['2000分÷50次=40分/次'];
  assert(guard.prepIssues(add,problem+'\n教师参考答案：2000÷100=20',history).length);
  assert.deepEqual(guard.prepIssues(add,answer,history),[]);
  assert.throws(()=>guard.checkRequest('请新增算例 72÷9=8','请自行计算'),/新增|缺少/);
  let count=0;
  providers.createAiClientByConfig=()=>({chatJson:async()=>({...full,materialDraft:++count===3?answer:problem})});
  const added=await submit('prep','add-answer-4',add,revised);
  assert.equal(count,3);
  assert.equal((await read('prep')).turns.at(-1).result?.materialDraft,answer,added.turns.at(-1).error);
  const bad=await submit('prep','add-answer-5',add,added);
  assert.equal(count,6);
  assert.equal(bad.turns.at(-1).status,'failed');
  assert.equal(bad.turns.at(-2).result.materialDraft,answer);
  assert(!(await confirm('prep',bad)).success);
  console.log('PASS requested teacher answer, two repairs, saved readback and blocked incomplete confirmation');
  }
  console.log('PASS empty delivery repair, saved body and skill, replay, bounded failure and previous draft protection');
  {
    assert.throws(()=>guard.checkRequest('请写入教师参考答案','作答需匹配教师参考答案'),/缺少/);
    assert.throws(()=>guard.checkRequest('补全算式和教师参考答案',{teacherAnswer:'2000÷50=20'}),/复算不符/);
    guard.checkRequest('补全算式和教师参考答案',{teacherAnswer:'2000÷50=40'});
    const service=require('../src/main/services/preparation-purpose.service');
    const writes=require('../src/main/services/course-material-write.service');
    const record={id:'original',fileName:'驭课测试-课堂调用记录.txt',kind:'其他',tags:[],text:'教师工作坊（课堂合成数据）\n\n本节45分钟，零编程基础教师，比较两类成本。\n\n同一批100次调用共计2000分，成功80次，失败也计费。每次调用成本为20分，每次成功成本为25分。\n\n典型误区是两次都除以调用次数，圈出分母并解释原因。\n\n对照练习中总费用和调用次数不变，成功改为50次，然后改为0次。没有成功结果时不能计算单位成功成本。'};
    const draft={audience:'零编程基础教师',goal:'区分两类成本',boundaries:'不讲编程',totalHours:1,minutesPerHour:45,hoursPerSession:1};
    const materialDraft='两类成本定义：每次调用成本指平均每次请求的费用，用于核算流量，每次成功成本为每次有效结果的平均费用，用于核算有效产出。\n导入5分钟，讲解10分钟，实操25分钟，验收5分钟。2000分÷80次=25分/次，2000分÷50次=40分/次，零成功不可计算。';
    const result={draft,materialDraft,points:[],reply:'教学安排',purposeSuggestions:[{id:'original',purposes:['content','example'],reason:'有课堂合成数据供学员复算'}]};
    for(const old of [false,true]){
      const nb=await db.createNotebook({name:'对话确认资料用途',courseMaterials:[record]});
      const req={phase:'prep',notebookId:nb.id};
      const {stamp}=await boundary.read(db,req);
      const ctx=old && await db.createArtifact({...req,type:'course_context',stage:'material',title:'已确认历史稿',status:'confirmed',
        content:{preparationHandoff:{...draft,sources:[{id:'original',tags:[]}],fingerprint:writes.fingerprint([record])}}});
      if(old) await db.updateArtifact(ctx.id,{confirmed:true});
      const turn=await db.createArtifact({...req,type:'teacher_conversation_turn',stage:'material',title:'助手起稿',status:'draft',
        content:{phase:'prep',key:'usage',message:'安排实操',status:'ready',startedAt:new Date().toISOString(),stamp,result,confirmedId:old?ctx.id:null},
        metadata:old?{confirmation:{handoff:{targetVersion:require('../src/main/services/artifact-revision.service').version(await db.getArtifactById(ctx.id))}}}:{}});
      if(old) await writes.replace(db,nb.id,[{...record,tags:['content']}],writes.fingerprint([record]));
      const view=await boundary.read(db,req);
      const review=view.purposeReview;
      assert.equal(review.renew,old);
      assert.equal(review.rows[0].canTeach,true);
      const approve={...req,turnId:turn.id,expectedStamp:view.stamp};
      if(!old) await assert.rejects(boundary.confirm(db,approve),{code:'PURPOSE_REQUIRED'});
      const decision={basis:review.basis,scheduleFingerprint:review.scheduleFingerprint,rows:review.rows};
      await assert.rejects(boundary.confirm(db,{...approve,purposeDecision:{...decision,basis:'stale'}}),/资料已更新/);
      await assert.rejects(boundary.confirm(db,{...approve,purposeDecision:{...decision,rows:[{id:'original',purposes:['style']}]}}),/文字资料/);
      const saved=await boundary.confirm(db,{...approve,purposeDecision:decision});
      assert(saved.prepReady);
      assert.equal(saved.confirmed.content.preparationHandoff.materialDraft,materialDraft);
      if(old) assert.notEqual(saved.confirmed.id,ctx.id);
      assert.equal((await boundary.read(db,req)).purposeReview.renew,false);
      assert.equal((await boundary.read(db,{...req,phase:'blueprint'})).prepReady,true);
      const m=(await db.getNotebookById(nb.id)).courseMaterials[0];
      assert(service.usable(m));
      for(const stage of ['blueprint','design','ppt','lecture','quiz','homework','video','report']){
        const {records}=await require('../src/main/services/confirmed-handoff.service').readHandoff(db,await db.getNotebookById(nb.id),{notebookId:nb.id,lessonNumber:1,stage},'用途和实操','');
        assert.match(records[0].excerpt,/课堂调用记录/,stage);
        assert.match(records[0].excerpt,/讲内容/,stage);
        assert.match(records[0].excerpt,/40分/,stage);
      }
      if(old){
        const bp={...req,phase:'blueprint'};
        const start=await boundary.read(db,bp);
        const titles=['AI调用两类成本的定义与适用场景','每次调用成本的计算逻辑','每次成功成本的计算逻辑与特殊规则','典型误区与纠错方法'];
        labModel=()=>({chatJson:async()=>({reason:'调整活动',points:titles.map((title,i)=>({
          title,id:'p'+(i+1),objective:title,sourceNumber:[2,3,5,4][i],difficulty:2,estimateMinutes:5,prerequisiteIds:[]})),
          lessons:[{title:'成本课',minutes:45,activities:[5,5,5,7,8,10,5].map((minutes,i)=>({
            kind:i<3?'explain':i===6?'review':'practice',minutes,pointIds:[[1],[2,3],[4],[4],[2,3],[2,3],[1,2,3,4]][i].map(n=>'p'+n),
            evidence:i===5?'提交实验观察记录':'核对计算式'}))}]})});
        const before=await submit('blueprint','lab-start-01','生成蓝图',start,{notebookId:nb.id});
        assert.equal(before.turns.at(-1).status,'ready',before.turns.at(-1).error);
        labModel=providers.createAiClientByConfig=()=>{throw Error('already signed evidence must not be regenerated')};
        const edit='补足p1的教学依据，p4同时关联原始资料第3段和第5段，形成完整证据链。将三个计算案例的完整计算过程及教师参考答案写入蓝图对应教学环节。保留原有45分钟教学安排和25分钟实操练习。在实操环节增加一个交互式教学实验设计。保持总调用次数和总费用不变。暂不生成图片、视频或交互式实验成品。';
        const after=await submit('blueprint','lab-patch-01',edit,before,{notebookId:nb.id});
        assert.equal(after.turns.at(-1).status,'ready',after.turns.at(-1).error);
        const plan=after.turns.at(-1).result.schedule.teachingPlan;
        assert.deepEqual(plan.points.map(p=>p.title),titles);
        assert(plan.points[0].preparationCitation.quote.includes('平均'));
        assert.equal(plan.points[2].additionalSources[0].locator,'paragraph:3');
        assert.equal(plan.points[2].source.locator,'paragraph:5');
        const acts=plan.lessons[0].activities;
        assert.equal(acts.filter(a=>a.kind==='practice').reduce((n,a)=>n+a.minutes,0),25);
        assert.deepEqual(acts[5].cases.map(c=>c.perSuccess),[25,40,null]);
        assert.match(acts[5].teacherAnswer,/40分/);
        assert.deepEqual(after.labs,[]);
        await boundary.confirm(db,{...bp,turnId:after.revision,expectedStamp:after.stamp});
        const final=await boundary.read(db,bp);
        assert.deepEqual(final.confirmed.content.teachingPlan,plan);
        const timing=require('../src/main/services/confirmed-timing.service').timing;
        const signed={stage:'schedule',type:'schedule_table',confirmed:true,status:'confirmed',content:final.confirmed.content};
        assert.equal(timing([signed],1,{minutesPerHour:60},{minutesPerHour:40}).minutesPerHour,45);
        assert.equal(timing([{...signed,dirty:true}],1).minutesPerHour,0);
        assert.equal(timing([{...signed,confirmed:false}],1).minutesPerHour,0);
        assert.equal(timing([{...signed,content:{schedule:[{session:1,hours:2,durationMinutes:120}]}}],1).minutesPerHour,60);
        assert.equal(timing([],1,{minutesPerHour:50}).minutesPerHour,50);
        let prompt='';
        labModel=()=>({chatJson:async ({userPrompt})=>{
          prompt=userPrompt;
          return JSON.stringify({teachingObjectives:{knowledge:['区分两类成本']},inClass:{phases:[5,10,25,5].map((duration,i)=>({
            duration,name:['导入','讲解','实操','复核'][i],teacherActivity:'核对分母',studentActivity:'独立计算'}))}});
        }});
        const row=final.confirmed.content.schedule[0];
        const generation=await send('generateDesign',{notebookId:nb.id,
          lessonMeta:require('../src/main/ipc/v2/autopath.handlers').lessonFormFromRow(row)});
        assert(generation.success,generation.error);
        assert.match(prompt,/1 学时 = 45 分钟/);
        assert.match(prompt,/学员实操 25 分钟/);
        assert.doesNotMatch(prompt,/理论 0.5 \+ 实践 0.5/);
        assert.match(prompt,/40分/);
        assert.match(prompt,/不可计算/);
        const savedDesign=(await db.listArtifacts({notebookId:nb.id,type:'design_doc'}))[0];
        assert(savedDesign && !savedDesign.confirmed);
        assert.equal(savedDesign.content.inClass.phases.length,4);
        assert.equal(savedDesign.content.lessonMeta.practiceMinutes,25);
        assert.equal(require('../src/main/services/lesson-facts.service').extractLessonFacts(savedDesign.content).totalMinutes,45);
        const revision = require('../src/main/services/artifact-revision.service');
        const question = {stage:'design',lessonNumber:1,notebookId:nb.id,mode:'question',instruction:'逐项审核，不修改正文',
          artifactId:savedDesign.id,version:revision.version(savedDesign)};
        const beforeProvider=providers.createAiClientByConfig;
        const seen=[];
        providers.createAiClientByConfig=()=>({chatJson:async ({userPrompt})=>{
          const input=JSON.parse(userPrompt);
          seen.push(...(input.fields||[]));
          return '正文未提供教师答案，上游已列出。';
        }});
        const response=await send('revisionSuggest',question);
        providers.createAiClientByConfig=beforeProvider;
        assert(response.success,response.error);
        assert(seen.some(r=>r.source==='上游备课稿' && r.text===materialDraft));
        assert(seen.some(r=>r.source==='上游蓝图' && r.text.includes('teacherAnswer') && r.text.includes('40分')));
        assert(seen.some(r=>r.source==='当前正文' && r.text.includes('核对分母')));
        assert.equal(revision.version(await db.getArtifactById(savedDesign.id)),question.version);
        console.log('PASS read-only audit of confirmed preparation and blueprint activities vs saved design');
        console.log('PASS confirmed 45-min blueprint to design draft without PPT references, timing and answers');

        assert.deepEqual(final.labs[0].checks.map(r=>r.expectedFen),[25,20,null,40]);
        const zip=new (require('jszip'))();
        zip.file('manifest.json',JSON.stringify(final.labs[0]));
        const archive=await require('jszip').loadAsync(await zip.generateAsync({type:'nodebuffer'}));
        assert.deepEqual(Object.keys(archive.files),['manifest.json']);
        const manifest=JSON.parse(await archive.file('manifest.json').async('string'));
        assert.deepEqual(manifest,final.labs[0]);
        const engine=require('../src/main/services/learning-lab.service');
        assert.throws(()=>engine.costs(2000,100,101));
        assert.equal(engine.costs(450,30,5).perSuccess,90);
        const tampered=structuredClone(acts[5]);tampered.cases[1].perSuccess=20;
        assert.throws(()=>require('../src/main/services/blueprint-delivery.service').normalize(tampered),/复算/);
        const service=require('../src/main/services/blueprint-delivery.service');
        let tries=0;
        const generic=await service.revise({notebook:await db.getNotebookById(nb.id),prep:await db.getArtifactById(saved.confirmed.id)},
          before.turns.at(-1).result.schedule,'请补充计算过程和教师参考答案',{
            db,resolveProviderConfig:providers.resolveProviderConfig,createAiClientByConfig:()=>({chatJson:async()=>({answers:[
              {activity:2,text:++tries===1?'2000÷50=20':'2000÷50=40'}]})})});
        assert.equal(tries,2);
        assert.equal(generic.schedule.teachingPlan.lessons[0].activities[1].teacherAnswer,'2000÷50=40');
        console.log('PASS lesson 45/25, paragraph 3+5, signed lesson quote, answer replay, confirmed JOJO ZIP manifest');
      }
      assert(!service.usable({...m,materialIntakeReview:{excluded:true}}));
      assert(!service.usable({...m,webProvenance:{classification:'industry-context'}}));
    }
    console.log('PASS teacher-approved uses, stale and background rejection, renewal retains signed lesson and equations');
  }
  console.log('PASS absent template repair, confirm and reload four cards, advice and original');
  console.log('PASS teacher conversation: confirmed prerequisites, source-backed prep, whole-course teaching plan, multi-turn retry, replay, revision conflict, tenant isolation and downstream read.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pg.closeAll());
