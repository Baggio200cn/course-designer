'use strict';
const assert=require('assert/strict');
const prep=require('../src/main/services/lecture-preparation.service');
const retrieval=require('../src/main/services/textbook-retrieval.service');
const arts=[{id:1,type:'ppt_outline',confirmed:true,status:'confirmed',metadata:{lessonNumber:2},content:{pptPages:[{pageNumber:1,title:'模型选型',keyContent:['固定输入与来源明确']},{pageNumber:2,title:'量子隧穿',keyContent:['量子隧穿实验']}] }},{id:2,type:'design_doc',confirmed:true,status:'confirmed',metadata:{lessonNumber:2},content:{keyPoints:['模型选型']}}];
const nb={courseMaterials:[
 {fileName:'02-知识正文.md',tags:['content'],text:'模型选型固定输入与来源明确。参考 `04-统一术语与证据状态.md` 和 `DEMO-CHEM-v1`。'},
 {fileName:'02-课堂案例.md',tags:['example'],text:'> 状态：课堂合成，不是真实学校测评。\n\n模型选型固定输入，案例共10题。量子隧穿实验仅为示例标题。'},
 {fileName:'04-统一术语与证据状态.md',tags:['boundary'],text:'# 统一术语与证据状态\n\n模型选型来源明确不等于内容完整或已确认。参考 `02-知识正文.md`。'},
 {fileName:'03-DEMO-CHEM-v1-课堂合成素材.md',tags:['style'],text:'# DEMO-CHEM-v1：课堂合成素材\n\n模型选型 STYLE_SECRET 不得进入事实。'},
 {fileName:'第3课-其他.md',tags:['content'],text:'# 第3课\n\n模型选型 OTHER_LESSON'},
]};
(async()=>{
 const p=prep.prepare({notebook:nb,artifacts:arts,lessonNumber:2});
 assert.deepEqual(p.materialRoles,{content:1,example:1,boundary:1});
 assert(p.dependencies.some(x=>x.source==='04-统一术语与证据状态.md'));
 assert(p.sourceWarnings.some(x=>x.source.includes('DEMO-CHEM')&&x.reason.includes('用途不匹配')));
 const rendered=prep.render(p);assert(!/STYLE_SECRET|OTHER_LESSON/.test(rendered));
 assert(rendered.includes('课堂合成，不是真实学校测评'));
 assert(rendered.includes('边界约束｜04-统一术语'));
 assert(p.outline[0].sources.some(s=>s.roles.includes('example')));
 assert(p.gaps.some(x=>x.pageNumber===2),'a case cannot close the missing knowledge gap');
 const coveredArts=structuredClone(arts);coveredArts[0].content.pptPages=coveredArts[0].content.pptPages.slice(0,1);
 const covered=prep.prepare({notebook:nb,artifacts:coveredArts,lessonNumber:2});
 assert.equal(covered.gaps.length,0,'regression requires every page to have a knowledge hit');
 const incomplete=prep.retrievalReceipt(covered);
 assert.equal(incomplete.ok,false,'excluded referenced attachments must prevent a complete retrieval receipt');
 assert.equal(incomplete.status,'needs_review');assert(incomplete.reason.includes('引用依赖待核对'));
 assert.deepEqual(incomplete.sourceWarnings,covered.sourceWarnings);assert.equal(incomplete.semanticVerified,false);
 const clean=structuredClone(nb);clean.courseMaterials[0].text='模型选型固定输入与来源明确。';
 const complete=prep.retrievalReceipt(prep.prepare({notebook:clean,artifacts:coveredArts,lessonNumber:2}));
 assert.equal(complete.ok,true);assert.equal(complete.status,'retrieved');assert.equal(complete.semanticVerified,false,'retrieval success never certifies factual correctness');
 assert.equal(prep.retrievalReceipt(prep.prepare({notebook:clean,artifacts:[],lessonNumber:2})).ok,false,'empty page set must not pass vacuously');
 assert(rendered.includes('【待补素材】请补充“量子隧穿”'),'case evidence must not hide the knowledge gap in the actual prompt');
 const unique=new Map(p.outline.flatMap(p=>p.sources).map(s=>[JSON.stringify([s.source,s.index,s.text]),s]));
 assert.equal((rendered.match(/\[E\d+\]【/g)||[]).length,unique.size,'each exact paragraph must appear once in the evidence dictionary');
 for(const s of unique.values())assert(rendered.includes(s.text),'deduplication must retain every complete selected paragraph');
 const repeated={...p,outline:[...p.outline,...p.outline.map(x=>({...x,pageNumber:x.pageNumber+2}))]};
 assert.equal((prep.render(repeated).match(/\[E\d+\]【/g)||[]).length,unique.size,'extra pages reuse evidence without duplicating its body');

 const before=JSON.stringify(nb);const asyncResult=await prep.prepareAsync({notebook:nb,artifacts:arts,lessonNumber:2});
 assert.equal(asyncResult.sourceFingerprint,p.sourceFingerprint);assert.equal(JSON.stringify(nb),before,'preflight must not retag or mutate teacher data');
 const changed=structuredClone(nb);changed.courseMaterials[1].tags=['boundary'];
 assert.notEqual(prep.prepare({notebook:changed,artifacts:arts,lessonNumber:2}).sourceFingerprint,p.sourceFingerprint);
 const authorized=structuredClone(nb);authorized.courseMaterials[3].tags=['example'];
 const a=prep.prepare({notebook:authorized,artifacts:arts,lessonNumber:2});assert(!a.sourceWarnings.some(w=>w.source.includes('DEMO-CHEM')));assert(prep.render(a).includes('STYLE_SECRET'),'only explicit teacher role change makes dependency eligible');
 const ambiguous=structuredClone(nb);ambiguous.courseMaterials.push({...ambiguous.courseMaterials[2],text:'模型选型 DUPLICATE'});
 const amb=prep.prepare({notebook:ambiguous,artifacts:arts,lessonNumber:2});assert(amb.sourceWarnings.some(w=>w.reason.includes('不唯一')));assert(!prep.render(amb).includes('DUPLICATE'));
 // Role partitions are passed through the real async retrieval seam, with a finite
 // source list prefiltered for this lesson plus explicitly recorded dependencies.
 const original=retrieval.retrieveForLessonAsync,calls=[];
 retrieval.retrieveForLessonAsync=async(m,q,o)=>{calls.push({m,q,o});return original(m,q,o)};
 try{await prep.prepareAsync({notebook:nb,artifacts:arts,lessonNumber:2});}finally{retrieval.retrieveForLessonAsync=original;}
 assert.deepEqual([...new Set(calls.map(c=>c.o.purposes[0]))].sort(),['boundary','content','example']);
 assert(calls.every(c=>!c.m.some(m=>m.fileName==='第3课-其他.md'||m.tags?.length===1&&m.tags[0]==='style')));
 console.log('Lecture roles: knowledge/case/boundary, declared synthetic nature, scoped dependencies, cycles, ambiguity, style exclusion, role fingerprints, async parity PASS.');
})().catch(e=>{console.error(e);process.exitCode=1});
