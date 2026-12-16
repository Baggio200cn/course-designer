'use strict';
// Extra probes after the first independent audit. Offline and independent of any teacher data.
const {resolve}=require('node:path');
const {audit}=require(resolve(process.argv[2]||resolve(__dirname,'..'),'src/main/services/revision-audit.service'));
const {explicitRead}=require(resolve(process.argv[2]||resolve(__dirname,'..'),'src/shared/teacher-turn-policy'));
const checkWork='请核对学员交付物。', lab='核查交互式实验的操作步骤和观察记录。', range='请核查第1节滑块范围。';
const unknown=(s,k)=>!s.includes(k+' · 已写入')&&/待核|尚未|不能|证据不足/.test(s);
const examples=[
 ['student-waiver',checkWork,['学生不必提交作品，教师仅作口头示范。'],s=>unknown(s,'学员交付')],
 ['obsolete','请核对双色标注。',['原方案使用双色标注，本次已取消，统一用黑色。'],s=>unknown(s,'双色标注')],
 ['negated-pricing','请核查失败调用计费假设。',['“失败调用仍计费”是错误说法，本实验只为成功调用付费。'],s=>unknown(s,'计费假设')],
 ['confirmed-pricing','请核查失败调用计费假设。',['本练习约定失败调用照常计费。'],s=>s.includes('计费假设 · 已写入')],
 ['teacher-criterion','请核查学员验收标准。',['教师能独立完成板书。'],s=>unknown(s,'验收标准')],
 ['learner-criterion','请核查学员验收标准。',['学生能独立完成焊接样片，口述操作要点。'],s=>s.includes('验收标准 · 已写入')],
 ['weather',lab,['明天天气预测为晴。'],s=>unknown(s,'操作步骤')],
 ['wrong-lesson','核查第一节的交付物及计算案例。',['第一节只做导入。'],s=>!s.includes('陶器')&&!s.includes('2000分')&&!s.includes('上游有据，正文待核'),{prep:{state:'已确认',text:'第2节：学生提交陶器。总费用2000分，总调用100次，成功80次。'}}],
 ['scope-from-body','核查本课的交付物及计算案例。',['第一节只做导入。'],s=>!s.includes('陶器')&&!s.includes('2000分')&&!s.includes('上游有据，正文待核'),{prep:{state:'已确认',text:'第2节：学生提交陶器。总费用2000分，总调用100次，成功80次。'}}],
 ['same-lesson','核查第二节的交付物及计算案例。',['第二节只做导入。'],s=>s.includes('陶器')&&s.includes('2000分')&&s.includes('上游有据，正文待核'),{prep:{state:'已确认',text:'第2节：学生提交陶器。总费用2000分，总调用100次，成功80次。'}}],
 ['same-activity-source',range,['第1节临摹。'],s=>s.includes('45次')&&!s.includes('88次'),{blueprintEvidence:{state:'ready',lessons:[{session:1,activities:[{variable:'滑块范围0到45次'}]},{session:2,activities:[{variable:'滑块范围0到88次'}]}]}}],
 ['foreign-case','核查第1节计算案例。',['第1节阅读。'],s=>!s.includes('2000分'),{blueprintEvidence:{state:'ready',activities:[{session:2,cases:[{costFen:2000,attempts:100,successes:50}]}]}}],
 ['poem','请核对诗歌意象与押韵。',['诗中以松柏象征坚贞，偶句押韵。'],(s,o)=>s.includes('松柏')&&!/桃花|奇句/.test(s)&&o.pending>0&&o.issues.length>0,{},'全诗借桃花写爱情，奇句押韵。'],
 ['poem-other','请检查燕子的象征含义。',['文中用燕子衬托思乡。'],(s,o)=>s.includes('思乡')&&!s.includes('爱情')&&o.pending>0,{},'1. 正文「文中用燕子衬托思乡」，这证明燕子象征爱情。'],
 ['new-topic','核实工艺顺序。',['先清洁工件，再涂底漆。'],(s,o)=>!s.includes('先上色')&&o.pending>0&&o.issues.length>0,{},'先上色后涂底漆。'],
 ['new-units','请核查算式。',['15元÷3次＝5角。'],(s,o)=>/冲突|单位待核/.test(s)&&(!s.includes('算式 · 已写入'))&&o.pending>0&&o.issues.includes('calculation_error')],
 ['unknown-measure','验算算式。',['18米÷3人=6码/人。'],(s,o)=>/冲突|单位待核/.test(s)&&o.pending>0],
 ['unit-prefix','核对算式。',['10元÷2次＝5元/课时。'],(s,o)=>/冲突|单位待核/.test(s)&&o.pending>0],
 ['unit-checked','请验算。',['105分÷7次＝15分/次。'],(s,o)=>!s.includes('冲突')&&o.pending===0&&s.includes('105分÷7次=15分/次')],
 ['optional',checkWork,['建议学生可以提交作业，但不作要求。'],s=>unknown(s,'学员交付')],
 ['past',checkWork,['上学期学生提交作品，新课改成教师说明。'],s=>unknown(s,'学员交付')],
 ['canceled-across',checkWork,['学生提交成品。现已取消提交要求。'],s=>unknown(s,'学员交付')],
 ['different-owner',checkWork,['教师提交课堂记录，学生不必提交作业。'],s=>unknown(s,'学员交付')],
 ['replace-owner',checkWork,['教师只作示范，由学生提交作品并写说明。'],s=>s.includes('学员交付 · 已写入')],
 ['labeled-activity',checkWork,[{path:['inClass','phases',0,'studentActions'],text:'提交练习报告。'}],s=>s.includes('学员交付 · 已写入')],
 ['lesson-marker-in-label','核对本节滑块范围。',[{label:'第十一节',text:'滑块范围0到41次。'},{label:'第十二节',text:'滑块范围0到42次。'}],s=>s.includes('41次')&&!s.includes('42次'),{lessonNumber:11}],
 ['waived',checkWork,['本课不必提交作品。'],s=>unknown(s,'学员交付')],
 ['teacher-submit',checkWork,['老师向学校提交课程计划。'],s=>unknown(s,'学员交付')],
 ['conditional',checkWork,['学生是否需要提交作品？'],s=>unknown(s,'学员交付')],
 ['required',checkWork,['学员提交作品和反思记录。'],s=>s.includes('学员交付 · 已写入')],
 ['curtailed',checkWork,['教师不提交课件，学生提交样片与说明。'],s=>s.includes('学员交付 · 已写入')],
 ['forecast',lab,['阅读本地天气预测，讨论天气。'],s=>unknown(s,'操作步骤')],
 ['component-only',lab,['课件说明如何开启直播。'],s=>unknown(s,'操作步骤')],
 ['experiment',lab,['先预测结果，再拖动滑块，记录两项成本的变化。'],s=>s.includes('操作步骤 · 已写入')&&s.includes('观察记录 · 已写入')],
 ['waived-record',lab,['学生不用记录实验数据。'],s=>unknown(s,'观察记录')],
 ['foreign-body',range,[{label:'第1节',text:'阅读文字。'},{label:'第2节',text:'成功次数滑块范围0到88次。'}],s=>unknown(s,'滑块范围')&&!s.includes('88次')],
 ['foreign-blue',range,['本节讨论。'],s=>!s.includes('88次')&&!s.includes('上游有据，正文待核'),{blueprintEvidence:{state:'ready',lessons:[{session:2,activities:[{variable:'滑块范围0到88次'}]}]}}],
 ['foreign-prep',range,['本节讨论。'],s=>!s.includes('88次')&&!s.includes('上游有据，正文待核'),{prep:{state:'已确认',text:'第1节：成本计算。\n第2节：滑块范围0到88次。'}}],
 ['foreign-inline','请核查第一节的滑块范围。',['第一节：核对数据。第二节：滑块范围0到88次。'],s=>unknown(s,'滑块范围')&&!s.includes('88次')],
 ['same-label',range,[{label:'第1节',text:'滑块范围0到45次。'},{label:'第2节',text:'滑块范围0到88次。'}],s=>s.includes('滑块范围 · 已写入')&&s.includes('45次')&&!s.includes('88次')],
 ['heading-with-newline',range,['第1节\n滑块范围0到45次。\n第2节\n滑块范围0到88次。'],s=>s.includes('滑块范围 · 已写入')&&s.includes('45次')&&!s.includes('88次')],
 ['lesson-param','请核查本节滑块范围。',['核对结果。'],s=>!s.includes('88次')&&!s.includes('上游有据，正文待核'),{lessonNumber:1,prep:{state:'已确认',text:'第二节：滑块范围0到88次。'}}],
 ['teacher-negated','请审核纠错活动和典型误区。',['本节不安排任何纠错活动，也无需圈出错误分母。'],s=>unknown(s,'纠错活动')],
 ['only-negative','请核验是否已双色标注。',['无需标蓝色与绿色，不必双色标注。'],s=>unknown(s,'双色标注')],
 ['other-lesson-cost','请核查第1节计算过程及答案。',['第1节：比较支付情况。第2节：总费用84元，总调用12次，成功7次。'],s=>!s.includes('84元')&&/待核/.test(s)],
 ['upper-misread','请查第一课的滑块范围。',['第一课只需口述。'],s=>unknown(s,'滑块范围')&&!s.includes('88次')&&!s.includes('上游有据，正文待核'),{prep:{state:'已确认',text:'第2课 滑块范围0到88次。'}}]
];
(async()=>{
 const results=[];
 for(const [id,instruction,values,test,extra={},response='所有要求均已写入。'] of examples){
  const params={version:'isolated',stage:'design',scope:'当前正文',instruction,blueprintEvidence:{state:'legacy'},prep:{},
    fields:values.map(v=>typeof v==='string'?{text:v}:v),...extra};
  const digest=JSON.stringify(params);
  const output=await audit({chatJson:async()=>response},params);
  results.push({id,pass:!!test(output.reply,output)&&digest===JSON.stringify(params),reply:output.reply.slice(0,420)});
 }
 for(const [id,t,want] of [
   ['defer','这一步暂缓修改，先评一评',true],['defer-2','这次先搁置改稿，只做点评',true],
   ['ask','暂缓落笔，想听老师的建议',true],['only','先别动，只给意见',true],
   ['rewrite','保留原有评价标准，只改第2句。',false],['resume','不必暂缓修改，请改第二段',false],
   ['quote','请把“暂缓修改”四字替换为“继续尝试”。',false]
 ])results.push({id,pass:explicitRead(t)===want,reply:String(explicitRead(t))});
 const passed=results.filter(r=>r.pass).length;
 console.log(JSON.stringify({passed,total:results.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
