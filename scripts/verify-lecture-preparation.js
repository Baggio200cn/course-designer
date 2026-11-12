const assert=require('assert/strict'), fs=require('fs'),path=require('path'),os=require('os');
const prep=require('../src/main/services/lecture-preparation.service');
const context=require('../src/main/services/lecture-context.service');
const nb={id:1,name:'测试课程',minutesPerHour:60,courseMaterials:[
 {fileName:'第2课-评测教材.md',tags:['content'],text:'模型选型需要固定测试输入。质量、成本和时间必须按同一口径比较。\n\n误差分析要区分偶然波动与系统偏差。'},
 {fileName:'第2课-风格.md',tags:['style'],text:'模型选型STYLE_ONLY'},
 {fileName:'第3课-其他.md',tags:['content'],text:'模型选型OTHER_LESSON'}]};
const arts=[{id:21,type:'ppt_outline',stage:'ppt',status:'confirmed',confirmed:true,metadata:{lessonNumber:2},content:{pptPages:[{pageNumber:1,title:'模型选型',keyContent:['固定测试输入']},{pageNumber:2,title:'误差分析',keyContent:['偶然波动']},{pageNumber:3,title:'量子隧穿',keyContent:['量子隧穿']}]}},{id:22,type:'design_doc',stage:'design',status:'confirmed',confirmed:true,metadata:{lessonNumber:2},content:{keyPoints:['模型选型'],inClass:{phases:[{phase:'讲解与讨论',duration:'120 分钟'}]}}}];
assert.equal(prep.latest([...arts,{...arts[0],id:20,updatedAt:'2099-01-01'}],'ppt_outline',2).id,21);
assert.equal(prep.prepare({notebook:nb,artifacts:arts.map(a=>a.type==='ppt_outline'?{...a,content:{pptPages:[{title:'模型选型',keyContent:'固定测试输入'}]}}:a),lessonNumber:2}).outline[0].content[0],'固定测试输入');
const p=prep.prepare({notebook:nb,artifacts:arts,lessonNumber:2});
assert.equal(p.blocking.length,0);assert.equal(p.materialCount,1);assert.deepEqual(p.outline.map(x=>x.pageNumber),[1,2,3]);assert.equal(p.gaps.length,1);assert.equal(p.gaps[0].title,'量子隧穿');assert(!/STYLE_ONLY|OTHER_LESSON/.test(prep.render(p)));assert(prep.render(p).includes('待补素材'));
assert(prep.prepare({notebook:{...nb,courseMaterials:[]},artifacts:arts,lessonNumber:2}).blocking.some(x=>x.includes('讲内容')));
assert(prep.prepare({notebook:nb,artifacts:arts.map(a=>({...a,dirty:true})),lessonNumber:2}).blocking.length>=2);
assert.notEqual(prep.prepare({notebook:nb,artifacts:arts.map(a=>({...a,content:{...a.content,test:'changed'}})),lessonNumber:2}).sourceFingerprint,p.sourceFingerprint);
assert.notEqual(prep.prepare({notebook:{...nb,courseFacts:{assessment:'new confirmed course rule'}},artifacts:arts,lessonNumber:2}).sourceFingerprint,p.sourceFingerprint,'course facts used in generation must be in the source fingerprint');
const handlers={}, ipc={handle:(name,fn)=>handlers[name]=fn};let writes=0, saved;
const db={getNotebookById:async()=>nb,listArtifacts:async()=>arts,updateNotebook:async(id,v)=>{writes++;saved=v},createArtifact:async a=>{saved=a;return{id:99}}};
require('../src/main/ipc/v2/lecture-preparation.handlers').register(ipc,()=>({db}));
const wx=require('../src/main/services/web-extractor.service'),oldExtract=wx.extractPublicFromUrl;wx.extractPublicFromUrl=async()=>({success:true,data:{title:'官方资料',text:'模型选型正文'}});
(async()=>{
 const preview=await handlers['v2:lectureAddSource']({}, {notebookId:1,lessonNumber:2,action:'parse',url:'https://example.com/doc'});assert(preview.success);assert.equal(writes,0);
 assert.equal((await handlers['v2:lectureAddSource']({}, {notebookId:1,lessonNumber:2,action:'save',text:'资料'})).success,false);
 assert((await handlers['v2:lectureAddSource']({}, {notebookId:1,lessonNumber:2,action:'save',text:'补充素材',name:'教材',teacherReviewed:true})).success);assert.equal(saved.courseMaterials.at(-1).fileName,'第2课-教材');assert.deepEqual(saved.courseMaterials.at(-1).tags,['content']);wx.extractPublicFromUrl=oldExtract;
 // Exercise the actual generation handler, without network or payment.
 const pc=require('../src/main/api/provider-config'),sel=require('../src/main/api/provider-selection');let calls=[],duringCall=null;
 pc.resolveProviderConfig=async()=>({});pc.createAiClientByConfig=()=>({chatJson:async args=>{calls.push(args);if(duringCall)duringCall();return '# 测试课程 · 第 2 节 · 模型选型 · 课堂讲稿\n## 一、模型选型\n'+ '我去年参与过某公司项目。'+'先固定输入再比较结果。'.repeat(40)+'\n## 二、误差分析\n偶然波动与系统偏差需要区分。\n## 三、量子隧穿\n【待补素材】请补充相关教材。\n## 小结\n比较前先核对输入。\n## 思考题\n为何固定输入？';}});sel.selectedProvider=async()=> 'moma';
 require('../src/main/ipc/v2/lesson.handlers').register(ipc,()=>({db}));
 const speechOptions={rateCharsPerMinute:200,speakingByPhase:[60]};
 const frameworkNotes='先结合来源中的项目解释，再给出生活类比及局限。';
 const result=await handlers['v2:lessonGenerateDraft']({}, {notebookId:1,lessonMeta:{lessonNumber:2,theoryHours:1,practiceHours:1,topic:'模型选型'},preparationFingerprint:p.sourceFingerprint,speechOptions,frameworkNotes});
 assert(result.success,result.error);assert(calls[0].userPrompt.includes('对照P3：量子隧穿'));assert(!calls[0].userPrompt.includes('STYLE_ONLY'));assert.equal(saved.confirmed,false);assert.equal(saved.status,'draft');assert.equal(saved.content.qualityMeta.reviewSkipped,true);assert.equal(saved.metadata.lecturePreparation.pageOrder.length,3);
 assert.equal(calls.length,1,'suspects must not trigger an implicit second model call');assert.equal(result.data.qualityMeta.reviewRequired,true);assert(result.data.qualityMeta.reviewReason.includes('未自动二次改写'));assert(result.data.sourceReceipt.summary.includes('未自动改写'));
 const generated={...saved,id:99};arts.push(generated);db.getArtifactById=async()=>generated;db.updateArtifact=async(id,patch)=>{Object.assign(generated,patch);return generated};
 const patch=await handlers['v2:lessonChatPatch']({}, {notebookId:1,lessonMeta:{lessonNumber:2},sourceBinding:context.bindingFor(generated),currentScript:result.data.finalScript,instruction:'只把首段讲得通俗些'});assert(patch.success,patch.error);assert.equal(patch.data.qualityMeta.reviewSkipped,true);
 const policy=fs.readFileSync(path.join(__dirname,'../prompts/lecture-policy.md'),'utf8');
 assert(calls[0].systemPrompt.includes(policy),'generation must load the complete shared policy');
 assert(calls[1].systemPrompt.includes(policy),'teacher dialogue must load the same complete policy');
 assert(calls[1].userPrompt.includes(frameworkNotes),'dialogue must preserve the teacher framework preference');
 assert(calls[1].userPrompt.includes('对照P3：量子隧穿'),'dialogue must retain the full PPT order and gaps');
 assert.deepEqual(patch.data.qualityMeta.speechBudget,saved.content.qualityMeta.speechBudget);
 assert.equal(patch.data.qualityMeta.speechBudget.targetChars,12000);
 assert.equal(patch.data.qualityMeta.speechTiming.plannedSpeakingMinutes,60);
 assert.equal(generated.confirmed,false,'AI dialogue cannot confirm a draft');
 // Execute the actual workbench patch callback, including autosave and response metadata.
 const ui=fs.readFileSync(path.join(__dirname,'../src/renderer/src/v2/LectureStage.jsx'),'utf8');
 const callback=ui.match(/const wbChatPatch = (async \(instruction\) => \{[\s\S]*?\n  \});/)[1];
 let uiSaved,uiForm;
 const wbPatch=new Function('lessonForm','currentLessonId','selectedNotebookId','api','setLessonForm','setFormStamp','autoSaveDraft',`return (${callback});`)({finalScript:result.data.finalScript,lessonNumber:2},99,1,{lessonChatPatchV2:async()=>patch},v=>{uiForm=v},()=>{},async v=>{uiSaved=v;return {success:true}});
 await wbPatch('只改首段');assert.equal(uiForm.finalScript,patch.data.newScript);assert.deepEqual(uiSaved.qualityMeta,patch.data.qualityMeta,'workbench patch must save returned quality metadata');
 const save=await handlers['v2:lessonSave']({}, {notebookId:1,lessonId:99,lessonMeta:{lessonNumber:2},sourceBinding:patch.data.sourceBinding,content:{finalScript:patch.data.newScript+'\n老师修订',qualityMeta:patch.data.qualityMeta}});assert(save.success,save.error);assert.equal(generated.confirmed,false);assert.equal(generated.metadata.lecturePreparation.sourceFingerprint,p.sourceFingerprint);
 // Actual handlers must bind the exact original artifact, not borrow latest provenance.
 const validBinding=context.bindingFor(generated), baseText=generated.content.finalScript;
 const chatArgs={notebookId:1,lessonMeta:{lessonNumber:2},currentScript:baseText,instruction:'只改开头'};
 const formalArgs={notebookId:1,lessonMeta:{lessonNumber:2},priorDraft:baseText};
 const beforeBindingCalls=calls.length;
 for(const binding of [undefined,{...validBinding,revision:'obsolete'},{...validBinding,artifactId:21}]) {
   assert.equal((await handlers['v2:lessonChatPatch']({}, {...chatArgs,sourceBinding:binding})).code,'LECTURE_SOURCE_CHANGED');
   assert.equal((await handlers['v2:lessonGenerateFormal']({}, {...formalArgs,sourceBinding:binding})).code,'LECTURE_SOURCE_CHANGED');
 }
 const older={...generated,id:98,content:{...generated.content,qualityMeta:{sourceFingerprint:'old-source'}},metadata:{...generated.metadata,lecturePreparation:{sourceFingerprint:'old-source'}}};arts.push(older);
 assert.equal((await handlers['v2:lessonChatPatch']({}, {...chatArgs,sourceBinding:context.bindingFor(older)})).code,'LECTURE_SOURCE_CHANGED');
 assert.equal((await handlers['v2:lessonGenerateFormal']({}, {...formalArgs,sourceBinding:context.bindingFor(older)})).code,'LECTURE_SOURCE_CHANGED');
 assert.equal(calls.length,beforeBindingCalls,'invalid bindings must stop before paid calls');
 assert((await handlers['v2:lessonGenerateFormal']({}, {...formalArgs,sourceBinding:validBinding})).success,'valid formal base must work');
 const staleSave=await handlers['v2:lessonSave']({}, {notebookId:1,lessonId:99,lessonMeta:{lessonNumber:2},sourceBinding:patch.data.sourceBinding,content:{finalScript:'STALE_OVERWRITE'}});
 assert.equal(staleSave.code,'LECTURE_SOURCE_CHANGED');assert.equal(generated.content.finalScript,baseText);
 duringCall=()=>{generated.content.finalScript=baseText+'\n另一处编辑';};
 const concurrent=await handlers['v2:lessonChatPatch']({}, {...chatArgs,sourceBinding:validBinding});
 assert.equal(concurrent.code,'LECTURE_SOURCE_CHANGED','in-flight response must not overwrite a newer document');
 duringCall=null;generated.content.finalScript=baseText;
 const oldPptTitle=arts[0].content.pptPages[0].title;
 duringCall=()=>{arts[0].content.pptPages[0].title='生成期间上游改变';};
 assert.equal((await handlers['v2:lessonChatPatch']({}, {...chatArgs,sourceBinding:validBinding})).code,'LECTURE_SOURCE_CHANGED');
 duringCall=null;arts[0].content.pptPages[0].title=oldPptTitle;
 const confirm=await handlers['v2:lessonConfirm']({}, {notebookId:1,lessonId:99});assert.equal(confirm.code,'REVIEW_SKIPPED');assert.equal(generated.confirmed,false);
 const oldTitle=arts[0].content.pptPages[0].title;arts[0].content.pptPages[0].title='上游新版本';
 const staleConfirm=await handlers['v2:lessonConfirm']({}, {notebookId:1,lessonId:99,acknowledgeSkippedReview:true});assert.equal(staleConfirm.code,'LECTURE_SOURCE_CHANGED');assert.equal(generated.confirmed,false);
 const beforeStaleCalls=calls.length,oldFingerprint=generated.content.qualityMeta.sourceFingerprint;
 const stalePatch=await handlers['v2:lessonChatPatch']({}, {notebookId:1,lessonMeta:{lessonNumber:2},sourceBinding:context.bindingFor(generated),currentScript:generated.content.finalScript,instruction:'只改开头'});assert.equal(stalePatch.code,'LECTURE_SOURCE_CHANGED');assert.equal(calls.length,beforeStaleCalls,'stale patch must stop before paid model call');assert.equal(generated.content.qualityMeta.sourceFingerprint,oldFingerprint,'stale patch must not refresh source evidence');
 arts[0].content.pptPages[0].title=oldTitle;
 nb.courseFacts={assessment:'new confirmed course rule'};
 const factsPatch=await handlers['v2:lessonChatPatch']({}, {notebookId:1,lessonMeta:{lessonNumber:2},sourceBinding:context.bindingFor(generated),currentScript:generated.content.finalScript,instruction:'只改开头'});assert.equal(factsPatch.code,'LECTURE_SOURCE_CHANGED');assert.equal(calls.length,beforeStaleCalls);
 const factsConfirm=await handlers['v2:lessonConfirm']({}, {notebookId:1,lessonId:99,acknowledgeSkippedReview:true});assert.equal(factsConfirm.code,'LECTURE_SOURCE_CHANGED');delete nb.courseFacts;
 const savedMetaFingerprint=generated.metadata.lecturePreparation.sourceFingerprint;delete generated.content.qualityMeta.sourceFingerprint;delete generated.metadata.lecturePreparation.sourceFingerprint;
 const legacyPatch=await handlers['v2:lessonChatPatch']({}, {notebookId:1,lessonMeta:{lessonNumber:2},sourceBinding:context.bindingFor(generated),currentScript:generated.content.finalScript,instruction:'只改开头'});assert.equal(legacyPatch.code,'LECTURE_SOURCE_CHANGED');assert.equal(calls.length,beforeStaleCalls);
 generated.content.qualityMeta.sourceFingerprint=oldFingerprint;generated.metadata.lecturePreparation.sourceFingerprint=savedMetaFingerprint;
 const count=calls.length;const stale=await handlers['v2:lessonGenerateDraft']({}, {notebookId:1,lessonMeta:{lessonNumber:2,theoryHours:1,practiceHours:1},preparationFingerprint:'stale'});assert.equal(stale.success,false);assert.equal(calls.length,count);
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'yuke-lecture-')), img=path.join(temp,'cover.png'),out=path.join(temp,'speech.docx');
 try{await require('sharp')({create:{width:800,height:400,channels:3,background:'#eeeeee'}}).png().toFile(img);
 arts[0].content.pptPages[0].imagePath=img;const cover=require('../src/main/services/lecture-cover.service');assert.equal(await cover.resolve(db,1,2),img);assert.equal(await cover.resolve(db,1,3),'');
 await require('../src/main/export/word').exportLectureWord({notebook:nb,lectureTitle:'模型选型演讲稿',lectureScript:result.data.finalScript,coverImagePath:img,outputPath:out});
 const zip=await require('jszip').loadAsync(fs.readFileSync(out));const xml=await zip.file('word/document.xml').async('string');assert(xml.includes('讲稿正文'));assert(xml.includes('pageBreakBefore'));assert(Object.keys(zip.files).some(n=>n.startsWith('word/media/')&&n.endsWith('.png')));const match=xml.match(/<wp:extent cx="(\d+)" cy="(\d+)"/);assert(match);assert.equal(Number(match[1])/Number(match[2]),2);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
 console.log('Lecture preparation: source tags, lesson isolation, ordered framework, actual gaps, stale fingerprint, preview/consent, real generation path, human gate, DOCX cover aspect PASS.');
})().catch(e=>{console.error(e);process.exitCode=1});
