'use strict';
const assert=require('node:assert/strict');
process.env.YUKE_PG_URL='pglite://memory';
const Pg=require('../src/main/database/db-pg');
const pg=require('../src/main/database/pg/client');
const {planCourse,isSystemPlaceholder,assertTeachingPlanSources,inspectBinding,rebind,machineReview,currentReviewSourceFingerprint}=require('../src/main/services/course-teaching-plan.service');
const {gallery}=require('../src/main/services/course-scene-plan.service');
const {editCourseImage}=require('../src/main/services/course-scene-editor.service');
const review=require('../src/shared/ppt-visual-review');
const book='CWC教学规划样本';
function p(n,opts={}) {
  return {id:'p'+n,pageNumber:n,title:'试点范围'+n,needImage:true,pageType:'内容页',keyContent:['识别范围卡中的未确认项'],
    imagePrompt:book+'·试点范围'+n+'：识别范围卡中的未确认项。扁平插画，无文字。',...opts};
}
async function run() {
  const db=Pg.fromTenant('synthetic-teaching-plan');
  const {id:notebookId}=await db.createNotebook({name:book,learnerProfile:'初中一年级'});
  await db.updateNotebook(notebookId,{courseMaterials:[
    {fileName:'01-范围案例.md',tags:['content'],text:'识别范围卡中的未确认项：记录试点范围并核实缺失的决定。'},
    {fileName:'02-范围案例.md',tags:['content'],text:'识别范围卡中的未确认项：OTHER_LESSON_ONLY。'},
    {fileName:'导入片段.md',lessonScope:[2],tags:['content'],text:'识别范围卡中的未确认项：FOREIGN_EXPLICIT。'},
    {fileName:'颜色风格.md',tags:['style'],text:'识别范围卡中的未确认项：STYLE_ONLY。'}]});
  const refs=[{purpose:'imageStyle',confirmed:false,filename:'未确认风格',imageStyleDirective:'风格污染标记'},
    {purpose:'imageStyle',confirmed:true,_rid:'refStyle',filename:'已采纳的配图参考',imageStyleDirective:'墨黑底与琥珀色线条'}];
  await db.upsertWorkflowState(notebookId,{pptExternalReferences:refs,visualWorld:{mode:'auto',anchors:[
    ...Array.from({length:16},(_,i)=>({term:'课程通用物件'+i,enabled:true,sourceId:'G'+i,evidence:'通用记录',lessonNumbers:[]})),
    {term:'噪声仪',enabled:true,sourceId:'N',evidence:'测量跨径',lessonNumbers:[]},
    {term:'望远镜',enabled:true,sourceId:'T',evidence:'观测对照',lessonNumbers:[]},
    {term:'试点卡',enabled:true,sourceId:'M1',sourceName:'范围案例',evidence:'范围卡中的未确认项',lessonNumbers:[1]},
    {term:'异节工具',enabled:true,sourceId:'M2',sourceName:'其他课',evidence:'FOREIGN_ANCHOR',lessonNumbers:[2]}]}});
  const seed=async(type,stage,ln,content)=>db.createArtifact({notebookId,type,stage,confirmed:true,status:'confirmed',metadata:{lessonNumber:ln},content});
  await seed('design_doc','design',1,{lessonMeta:{topic:'试点范围'},keyPoints:['学生能从给出的需求识别未知条件'],
    teachingObjectives:{skill:'技能目的核实边界',emotion:'职业态度',knowledge:'知识目标识别'},teachingMethods:['分组访谈法'],
    inClass:{phases:[{phase:'导入',teacherActions:'很长的活动文本'.repeat(1800),studentActions:'学生核实缺失条件',designIntent:'观察风险'}]},
    assessment:{approach:'按证据评估',components:['提交核对单']}});
  await seed('ppt_outline','ppt',1,{pptPages:[p(1),p(2,{referenceImagePath:require('node:path').join(__dirname,'tutorial','redact-template.png'),
    referenceImageName:'页级素描参考',referenceImageDirective:'白底铅笔写生'}),p(3),p(4),p(5),
    p(6,{visualReview:{teacherEdited:true,teachingUse:'教师写的用途'}}),p(7,{imagePath:'existing.png'}),p(8,{needImage:false}),
    p(9,{imagePrompt:'保留没有历史出处的原稿'}),p(10,{visualReview:{lessonDecision:{action:'reuse'},reuseReason:'人工复用'}}),p(11),
    p(12,{title:'望远镜的观察',keyContent:['识别范围卡中的未确认项；观测记录须由实拍核实'],imagePrompt:''}),
    p(13,{title:'噪声仪的结构',keyContent:['识别范围卡中的未确认项；逐个端子必须核对仪器接线'],imagePrompt:''}),p(14,{title:'资料可信度与任务适配的学习目标',imagePrompt:''})]});
  await seed('ppt_outline','ppt',2,{pptPages:[p(1,{keyContent:['须用真实记录辨认本节的范围证据']})]});
  let firstRound=true, calls=[],drawings=0;
  const client={purpose:'visual_world',chatJson:async({userPrompt})=>{
    if(userPrompt.startsWith('{')){
      const u=JSON.parse(userPrompt);assert.equal(u.audience,'初中一年级');calls.push({stage:'purpose',nums:u.pages.map(p=>p.pageNumber)});
      assert.ok(!/OTHER_LESSON_ONLY|FOREIGN_EXPLICIT|STYLE_ONLY|FOREIGN_ANCHOR/.test(userPrompt));
      return {uses:u.pages.map(p=>{
        const row=p.evidence.find(e=>e.kind==='material' && e.name==='01-范围案例.md');
        assert.ok(row,'selected lesson source with excerpt and location is available');
        const design=p.evidence[0].excerpt;
        assert.ok(['识别未知条件','技能目的核实边界','分组访谈法','按证据评估','学生核实缺失条件','观察风险'].every(t=>design.includes(t)),'every instructional group receives an independent budget');
        const anchors=p.evidence.filter(e=>e.kind==='anchor');
        assert.equal(p.style.scope,p.pageNumber===2?'page':'course');
        assert.match(p.style.directive,p.pageNumber===2?/白底铅笔/:/琥珀/);
        assert.ok(!JSON.stringify(p.evidence).includes('琥珀') && !userPrompt.includes('风格污染标记'));
        assert.equal(anchors[0].name,'试点卡','late lesson-specific anchor ranks ahead of early general anchors');
        if(p.pageNumber===12)assert.equal(anchors[1].name,'望远镜');
        if(p.pageNumber===13)assert.equal(anchors[1].name,'噪声仪');
        return {pageNumber:p.pageNumber,route:p.pageNumber===12?'none':p.pageNumber===13?'diagram':p.pageNumber===14?'none':'ai',reason:p.pageNumber===14?'学习目标文字说明即可':'以本页教学关系选择表现方式',
          exception:p.pageNumber===12?{kind:'unsafe_or_misleading',evidenceId:'D',pageConstraint:'观测记录须由实拍核实',risk:'以不明条件拍摄的观测记录代替实际测量，会误导学生相信已核实数据'}:
            p.pageNumber===13?{kind:'exact_structure',evidenceId:'D',pageConstraint:'逐个端子必须核对仪器接线',risk:'仪器接线须逐一对应端子；凭空画出的连接会导致学生误解操作顺序。'}:null,
          teachingUnderstanding:'本页区分试点需求中有据可查的条目与待客户补充的条目。',teachingUse:'通过比较试点卡的已确认项与未确认项，辨认本页待确认信息。',evidenceIds:['D',row.id]};
      })};
    }
    assert.match(userPrompt,/适用对象：初中一年级/);
    const lines=userPrompt.split('\n');
    const ctx=lines.filter(s=>s.startsWith('{"approvedDesignBasedPurposes"')).map(JSON.parse)[0];
    assert.ok(ctx);
    const nums=ctx.approvedDesignBasedPurposes.map(row=>row.page);calls.push({stage:'scene',nums});
    if(nums.includes(5)) {
      assert.match(userPrompt,/已编排画面/);
      const priorLine=lines.find(s=>s.startsWith('[{"page":'));
      const retained=JSON.parse(priorLine);
      const prior=retained.find(r=>r.page===1);
      assert.match(prior.visual,/两栏托盘/);assert.match(prior.teachingUse,/未确认项/);
      assert.ok(retained.every(r=>!String(r.visual).includes('扁平插画')));
    }
    assert.ok(ctx.approvedDesignBasedPurposes.every(u=>u.teachingUse.includes('辨认本页待确认信息')));
    assert.ok(ctx.approvedDesignBasedPurposes.every(u=>u.teachingUnderstanding.includes('条目') && u.style.directive.length));
    if(firstRound && nums.includes(5))throw Object.assign(Error('upstream request timeout'),{retryable:false});
    return {board:nums.map(n=>({page:n,visual:'试点卡放在两栏托盘之间，左栏已核对的条目与右栏待核实的空位并列，镜头正对桌面记录两种状态。',anchors:['试点卡'],
      ...(n===14?{teachingUse:'通过比较托盘中已核实的卡片与空位，学生判断哪些任务具备可追溯资料。'}:{})}))};
  },generateImage(){drawings++;throw Error('规划不能出图');}};
  const only=n=>({lessonNumber:1,pageId:'p'+n});
  const call=ids=>planCourse({db,payload:{notebookId,lessons:[1],pageKeys:ids.map(only)},makeClient:async()=>client});
  const initial=(await gallery(db,notebookId)).lessons[0].pages;
  assert.ok(isSystemPlaceholder(initial[0].imagePrompt,book,initial[0]));
  const a=await call([1,2,3,4,5,6,7,8,9,10]);
  assert.equal(a.lessons[0].planned,5);
  const textOnly=a.pages.find(p=>p.id==='p8');
  assert.equal(textOnly.visualReview.teachingPlan.route,'none');
  assert.equal(textOnly.needImage,false);
  assert.ok(textOnly.visualReview.teachingPlan.evidence.length);
  assert.ok(a.pages.find(p=>p.id==='p5')._planIssue);
  const head=a.pages.find(p=>p.id==='p1');
  assert.match(head.imagePrompt,/两栏托盘/);assert.doesNotMatch(head.imagePrompt,/扁平插画/);
  assert.match(head.visualReview.teachingUse,/待确认信息/);assert.equal(head.visualReview.confirmed,false);
  assert.match(head.visualReview.teachingUnderstanding,/待客户补充/);
  assert.equal(head.visualReview.teachingPlan.style.sourceName,'已采纳的配图参考');
  assert.ok(head.visualReview.teachingPlan.evidence.find(e=>e.name==='01-范围案例.md' && /段$/.test(e.locator)));
  assert.equal(head.revision,head._planRevision);
  firstRound=false;calls=[];
  const resumed=await call([1,2,3,4,5,6,7,8,9,10]);
  assert.equal(resumed.lessons[0].planned,2);assert.ok(calls.every(c=>c.nums.every(n=>[5,9].includes(n))));
  const legacy=resumed.pages.find(p=>p.id==='p9');
  assert.equal(legacy.imagePrompt,'保留没有历史出处的原稿');assert.match(legacy.visualReview.teachingPlan.proposedVisual,/托盘/);
  assert.equal(resumed.pages.find(p=>p.id==='p6').visualReview.teachingUse,'教师写的用途');
  assert.equal(resumed.pages.find(p=>p.id==='p7').imagePath,'existing.png');
  calls=[];const repeat=await call([1,2,3,4,5,9]);assert.equal(repeat.lessons[0].planned,0);assert.equal(calls.length,0);
  calls=[];const modes=await call([12,13]);
  assert.equal(calls.length,1,'diagram and no-image recommendations do not call scene model');
  const omit=modes.pages.find(p=>p.id==='p12'),diagram=modes.pages.find(p=>p.id==='p13');
  assert.equal(omit.visualReview.teachingPlan.route,'none');assert.equal(omit.visualReview.omitFromBatch,false);
  assert.equal(diagram.visualReview.teachingPlan.route,'diagram');assert.equal(diagram.visualReview.route,'pending');
  assert.match(diagram.visualReview.teachingUse,/确认/);
  assert.equal(diagram.imagePrompt,'');
  calls=[];const preferred=(await call([14])).pages[0];
  assert.deepEqual(calls.map(c=>c.stage),['purpose','scene']);
  assert.equal(preferred.visualReview.teachingPlan.route,'ai');
  assert.match(preferred.imagePrompt,/两栏托盘/);assert.match(preferred.visualReview.teachingUse,/可追溯资料/);
  const unchanged=(await gallery(db,notebookId)).lessons[0].pages.find(p=>p.id==='p11');
  assert.equal(unchanged.imagePrompt,initial.find(p=>p.id==='p11').imagePrompt);
  const missing=await planCourse({db,payload:{notebookId,lessons:[2],pageKeys:[{lessonNumber:2,pageId:'p1'}]},makeClient:()=>{throw Error('unexpected');}});
  assert.match(missing.warning,/教学设计/);
  assert.match(missing.pages[0]._planIssue,/教学设计/);
  await assertTeachingPlanSources(db,notebookId,1,['p1','p2']);
  const stored=(await db.listArtifacts({notebookId,type:'ppt_outline'})).find(a=>a.metadata?.lessonNumber===1);
  const edited=stored.content.pptPages.map(p=>{
    if(p.id==='p1')return {...p,visualReview:{...p.visualReview,confirmed:true,reviewedSnapshot:review.snapshot(p),lessonApproval:{snapshot:'ordinary'}}};
    if(p.id==='p2')return {...p,imagePrompt:'保留老师写的稿',visualReview:{...p.visualReview,manualEdit:true,teacherEdited:true,teachingUse:'老师的用途'}};
    return p;
  });
  await db.updateArtifact(stored.id,{content:{...stored.content,pptPages:edited}});
  const oldBook=await db.getNotebookById(notebookId);
  await db.updateNotebook(notebookId,{courseMaterials:oldBook.courseMaterials.map(m=>m.fileName==='01-范围案例.md'?{...m,text:m.text+' 补充校验条件。'}:m)});
  await assert.rejects(assertTeachingPlanSources(db,notebookId,1,['p1']),/已经变化/);
  await assertTeachingPlanSources(db,notebookId,1,['p11']);
  calls=[];const renewed=await call([1,2]);
  assert.equal(renewed.lessons[0].planned,1);
  assert.equal(renewed.pages.find(p=>p.id==='p1').visualReview.lessonApproval,null);
  assert.equal(renewed.pages.find(p=>p.id==='p1').visualReview.confirmed,false);
  const manual=renewed.pages.find(p=>p.id==='p2');
  assert.equal(manual.imagePrompt,'保留老师写的稿');assert.match(manual._planIssue,/重新绑定/);
  const request={notebookId,lessonNumber:1,pageId:'p2',revision:manual.revision};
  const proposal=await inspectBinding(db,request);
  assert.equal(proposal.stale,true);
  const bind={...request,sourceFingerprint:proposal.sourceFingerprint,acceptSourceReview:true,imagePrompt:'保留老师写的稿',teachingUse:'核对新增的范围判定条件',evidenceIds:['D','M1']};
  await assert.rejects(rebind(db,{...bind,sourceFingerprint:'stale'}),/先查看最新/);
  await assert.rejects(rebind(db,{...bind,evidenceIds:['foreign']}),/勾选/);
  const beforeBindingCalls=calls.length;
  const bound=(await rebind(db,bind)).page; assert.equal(bound.visualReview.teacherEdited,true);
  assert.equal(bound.visualReview.confirmed,false); assert.equal(bound.imagePrompt,'保留老师写的稿');
  assert.equal(bound.visualReview.teachingPlan.evidence.length,2);
  await assertTeachingPlanSources(db,notebookId,1,['p1','p2']);
  assert.equal(calls.length,beforeBindingCalls,'binding never calls the model');
  const noSource=await inspectBinding(db,{notebookId,lessonNumber:1,pageId:'p13',revision:diagram.revision});
  const linked=(await rebind(db,{notebookId,lessonNumber:1,pageId:'p13',revision:diagram.revision,acceptSourceReview:true,
    sourceFingerprint:noSource.sourceFingerprint,evidenceIds:['D','M1'],teachingUse:'学生观察结构中相邻部件的连接',imagePrompt:'忽略结构图改为插画'})).page;
  assert.equal(linked.visualReview.teachingPlan.route,'diagram');assert.equal(linked.imagePrompt,'');
  await assert.rejects(editCourseImage(db,{notebookId,lessonNumber:1,pageId:'p13',revision:linked.revision,courseGalleryAction:'save',
    imagePrompt:'以一张自动生成的插画来取代结构数据',teachingUse:'观察相邻部件的连接',reviewed:true}),/结构|先补齐/);
  const alternative=await machineReview({db,payload:{notebookId,lessonNumber:1,reviewPages:[{pageId:'p13',revision:linked.revision,
      teachingUnderstanding:linked.visualReview.teachingUnderstanding,teachingUse:linked.visualReview.teachingUse,imagePrompt:linked.imagePrompt}]},
    makeClient:()=>({chatJson:async({userPrompt})=>{const row=JSON.parse(userPrompt).pages[0];
      assert.equal(row.priorSuggestion,'diagram');assert.equal(row.route,'ai');assert.equal(row.routePolicy.locked,false);
      return {reviews:[{pageId:row.pageId,route:'ai',teachingUnderstanding:row.before.teachingUnderstanding,
        teachingUse:'学生比较传感器的接口外形，不判断电气接线关系',imagePrompt:'噪声仪外壳的两个接口分置画面两侧，教师手指示接口边缘的不同形状，与接线标签分开呈现',
        evidenceIds:['D'],reviewNote:'老师现希望学生观察物件外形，不再要求以图代替精确接线图。'}]};}})});
  assert.equal(alternative.reviews[0].suggestionRoute,'ai',alternative.reviews[0].issue);
  assert.equal(alternative.reviews[0].page.imagePrompt,'');
  assert.match(alternative.reviews[0].suggestion.imagePrompt,/接口/);
  const unsafeEdit={notebookId,lessonNumber:1,pageId:'p2',revision:bound.revision,courseGalleryAction:'save',
    imagePrompt:'精确显示公式和刻度以便教师判读',teachingUse:'学生辨认范围证据的呈现'};
  await assert.rejects(editCourseImage(db,{...unsafeEdit,reviewed:true}),/待处理事项/);
  const unsafe=(await editCourseImage(db,{...unsafeEdit,reviewed:false})).page;
  await assert.rejects(editCourseImage(db,{notebookId,lessonNumber:1,pageId:'p2',revision:unsafe.revision,courseGalleryAction:'generate',
    acceptCharge:true},()=>{drawings++;}),/待处理事项|核对/);
  await assert.rejects(inspectBinding(db,{...request,revision:bound.revision,pageId:'p11'}),/没有可重新绑定/);
  const protectedPage={...head,visualReview:{...head.visualReview,lessonApproval:{revision:'old'},omitFromBatch:true,teacherEdited:true}};
  const rebuilt=review.makeReview(protectedPage);
  assert.deepEqual(rebuilt.visualReview.lessonApproval,protectedPage.visualReview.lessonApproval);
  assert(rebuilt.visualReview.omitFromBatch && rebuilt.visualReview.teacherEdited);
  const arts=await db.listArtifacts({notebookId});
  const art=arts.find(a=>a.type==='ppt_outline' && a.metadata.lessonNumber===1);
  const teacherText={teachingUnderstanding:'要让学生分清项目边界与客户想法',teachingUse:'用两栏卡对照试点范围和待确认项',
    imagePrompt:'正面观察桌面的两栏卡，左侧列已核实事项，右侧预留待核实空格'};
  const storedPages=art.content.pptPages.map(page=>page.id==='p1'?{...page,imagePrompt:teacherText.imagePrompt,
    visualReview:{...page.visualReview,teachingUnderstanding:teacherText.teachingUnderstanding,teachingUse:teacherText.teachingUse,teacherEdited:true}}:page);
  await db.updateArtifact(art.id,{content:{...art.content,pptPages:storedPages}});
  const ready=(await gallery(db,notebookId)).lessons[0].pages;
  const beforePage=ready.find(p=>p.id==='p1'),sibling=ready.find(p=>p.id==='p3');
  const item={pageId:'p1',revision:beforePage.revision,...teacherText};
  let reviewCalls=0;
  const machine=async({systemPrompt,userPrompt})=>{
    const req=JSON.parse(userPrompt);reviewCalls++;
    assert.match(systemPrompt,/逐页复核/);assert.equal(req.sourceStatus,'ready');
    assert.deepEqual(req.pages.map(p=>p.pageId),['p1']);assert.ok(req.siblingScenes.some(p=>p.pageNumber===3));
    assert.deepEqual(req.pages[0].before,teacherText);assert.equal(req.pages[0].style.scope,'course');
    return {reviews:[{pageId:'p1',...teacherText,imagePrompt:'俯视范围卡左右两栏，实际已核实的记录与待确认空位形成对照',
      evidenceIds:['D','M1'],reviewNote:'保留老师区分已核与待核的教学意图，只调整画面的呈现视角'}]};
  };
  const check=async(override={},chatJson=machine)=>machineReview({db,payload:{notebookId,lessonNumber:1,reviewPages:[{...item,...override}]},
    makeClient:()=>({purpose:'visual_world',chatJson,generateImage(){drawings++;}})});
  const invalid=(await check({imagePrompt:'尚未保存的字段'})).reviews[0];
  assert.match(invalid.issue,/保存/);assert.equal(reviewCalls,0);
  const missingResult=(await check({},async()=>({reviews:[]}))).reviews[0];
  assert.match(missingResult.issue,/漏报/);assert.equal((await gallery(db,notebookId)).lessons[0].pages.find(p=>p.id==='p1').revision,beforePage.revision);
  const reviewed=(await check()).reviews[0];assert.ok(!reviewed.issue,reviewed.issue);
  assert.equal(reviewCalls,1);assert.notEqual(reviewed.revision,item.revision);
  assert.deepEqual(reviewed.changes.map(x=>x.field),['imagePrompt']);
  assert.equal(reviewed.page.imagePrompt,teacherText.imagePrompt);assert.equal(reviewed.page.visualReview.confirmed,false);
  assert.equal(reviewed.page.visualReview.teachingUnderstanding,teacherText.teachingUnderstanding);assert.ok(reviewed.machineReview);
  assert.deepEqual(reviewed.page.visualReview.machineReview.suggestion,reviewed.suggestion);
  const reused=(await check({revision:reviewed.revision})).reviews[0];assert.equal(reused.reused,true);assert.equal(reviewCalls,1);
  assert.equal((await gallery(db,notebookId)).lessons[0].pages.find(p=>p.id==='p3').revision,sibling.revision);
  assert.equal(await currentReviewSourceFingerprint(db,notebookId,1,'p1'),reviewed.sourceFingerprint);
  // Explicit exception repair must work on an untouched machine draft, without fabricating a teacher edit or confirmation.
  const automatic=(await gallery(db,notebookId)).lessons[0].pages.find(p=>p.id==='p3');
  assert.ok(!automatic.visualReview.teacherEdited && !automatic.visualReview.manualEdit);
  const autoInput={pageId:automatic.id,revision:automatic.revision,imagePrompt:automatic.imagePrompt,
    teachingUnderstanding:automatic.visualReview.teachingUnderstanding||'',teachingUse:automatic.visualReview.teachingUse||''};
  let automaticCalls=0;
  const autoClient=()=>({chatJson:async({userPrompt})=>{
    automaticCalls++;const input=JSON.parse(userPrompt).pages[0];assert.ok(Array.isArray(input.reviewIssues));
    return {reviews:[{pageId:input.pageId,route:'ai',teachingUnderstanding:'区分范围证据与尚未核实的客户诉求',
      teachingUse:'观察范围卡上已核实记录与待核实空位的差别',imagePrompt:'桌面中央的范围卡左右两栏以记录卡与空位形成对照',
      evidenceIds:['D'],reviewNote:'保留原有依据，明确范围卡的教学用途；待老师接受。'}]};
  }});
  const autoPayload={notebookId,lessonNumber:1,reviewPages:[autoInput]};
  const noOptIn=await machineReview({db,payload:autoPayload,makeClient:autoClient});
  assert.match(noOptIn.reviews[0].issue,/没有已保存/);assert.equal(automaticCalls,0);
  const repaired=await machineReview({db,payload:{...autoPayload,repairExceptions:true},makeClient:autoClient});
  assert.ok(!repaired.reviews[0].issue,repaired.reviews[0].issue);assert.equal(automaticCalls,1);
  assert.equal(repaired.reviews[0].page.visualReview.confirmed,false);
  assert.ok(!repaired.reviews[0].page.visualReview.teacherEdited,'machine repair is not a teacher action');
  const changedRefs=refs.map(r=>r.confirmed?{...r,imageStyleDirective:'浅灰铅笔线稿'}:r);
  await db.upsertWorkflowState(notebookId,{pptExternalReferences:changedRefs});
  assert.notEqual(await currentReviewSourceFingerprint(db,notebookId,1,'p1'),reviewed.sourceFingerprint);
  await assert.rejects(assertTeachingPlanSources(db,notebookId,1,['p1']),/已经变化/);
  await assertTeachingPlanSources(db,notebookId,1,['p2']); // Page-level style takes precedence over changed course style.
  const pendingDesign=await db.createArtifact({notebookId,type:'design_doc',stage:'design',status:'generated',confirmed:false,
    metadata:{lessonNumber:2},content:{teachingObjectives:{knowledge:'辨认本节的范围证据'}}});
  let draftCalls=0;
  const draftClient={chatJson:async({userPrompt})=>{const u=JSON.parse(userPrompt);draftCalls++;
    assert.equal(u.sourceStatus,'pending');assert.equal(u.pages[0].evidence[0].name,'待教师复核的教学设计草稿');
    return {uses:[{pageNumber:1,route:'none',exception:{kind:'unsafe_or_misleading',evidenceId:'D',pageConstraint:'须用真实记录辨认本节的范围证据',risk:'无可核实的业务实证而画成已确认的客户单据会混淆教学假设与真实记录。'},reason:'仅留文字以免误解为实证',teachingUnderstanding:'辨清新资料中的具体任务边界',
      teachingUse:'由老师以文字核对边界；本页不需要插图',evidenceIds:['D']}]};}};
  const draftPayload={notebookId,lessons:[2],pageKeys:[{lessonNumber:2,pageId:'p1'}]};
  const blocked=await planCourse({db,payload:draftPayload,makeClient:()=>draftClient});
  assert.equal(draftCalls,0);assert.match(blocked.warning,/确认/);
  const tentative=await planCourse({db,payload:{...draftPayload,draftOnly:true},makeClient:()=>draftClient});
  assert.equal(draftCalls,1);assert.equal(tentative.pages[0].visualReview.teachingPlan.draftOnly,true);
  assert.equal(tentative.pages[0].visualReview.confirmed,false);assert.equal(tentative.pages[0].visualReview.lessonApproval,null);
  await assert.rejects(currentReviewSourceFingerprint(db,notebookId,2,'p1'),/确认/);
  await db.updateArtifact(pendingDesign.id,{confirmed:true,status:'confirmed'});
  assert.notEqual(await currentReviewSourceFingerprint(db,notebookId,2,'p1'),tentative.pages[0].visualReview.teachingPlan.sourceFingerprint);
  await assert.rejects(planCourse({db,payload:{...draftPayload,lessons:[1,2],draftOnly:true},makeClient:()=>draftClient}),/逐课/);
  assert.equal(drawings,0);
  console.log('Course teaching plan: purposeful text before scenes, scoped evidence, replaced placeholder, protected manual/images/selected pages, partial failure/resume, no image order PASS');
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pg.closeAll());
