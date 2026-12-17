'use strict';
const path=require('node:path'),base=path.resolve(process.argv[2]||'.');
const {align}=require(path.join(base,'src/main/services/lesson-evidence-graph.service'));
const tests=[],planGrade='针距均匀且针法适合面料',standard='逐份记录土样编号和酸碱度读数，读数误差不超过0.2';
function test(id,subject,score,want,output,blue) {
 const soil=subject==='soil';
 const p={id:'p',title:soil?'土壤酸碱度':'样衣',objective:soil?'学生独立测量土壤酸碱度':'学生独立缝制样衣',disposition:'required',sourceNote:'合成'};
 const evidence=soil?'提交土壤酸碱度实测数据和实验记录':'交回成衣和局部缝合录像';
 const l={session:1,minutes:45,activities:[{kind:'practice',pointIds:['p'],evidence,rubric:blue||(soil?standard:planGrade)}]};
 const unit={type:'practice',description:soil?'学生独立测量土壤酸碱度。':'学生根据面料选择针法并独立缝制样衣。',pointIds:['p'],
   deliverables:output||evidence,rubric:score,generationLineage:{lessonNumber:1,references:[{part:{kind:'blueprint-lesson',lessonNumber:1,version:'v1'}}]}};
 const doc={id:17,stage:'homework',type:'homework_set',metadata:{lessonNumber:1},confirmed:true,content:{assignments:[unit]}};
 const args=[{points:[p],lessons:[l]},l,[doc],'v1'],snapshot=JSON.stringify(args);
 const g=align(...args),r=g.fulfilment[0];
 const granted=!!r?.withCriteria?.length;
 const ok=g.fulfilment.length===1&&r?.state==='linked'&&granted===want&&(!want?!!(r.deliveryReason||r.criteriaReason):true)&&snapshot===JSON.stringify(args);
 tests.push({id,want,granted,ok,state:r?.state,reason:r?.criteriaReason||r?.deliveryReason||r?.reason});
}
for(const [id,rubric,want] of [
 ['stitch','针距均匀且针法适合面料',true],['switched-order','针法适合面料，针距均匀',true],
 ['adverse','针距均匀且针法不适合面料',false],['not-required','针距均匀且无需考虑针法与面料是否适合',false],
 ['partial','针距均匀且只检查针法',false],['irrelevant','针距均匀且只核对面料颜色',false],
 ['compatible','针距均匀且针法与面料匹配',true],['unmatched','针距均匀且针法与面料不匹配',false],
 ['waived','针距均匀且针法适合面料。以上要求本期取消。',false],
 ['narrowed','针距均匀且针法适合面料。针法不适合面料也算合格。',false]
])test(id,'sew',rubric,want);
for(const [id,rubric,want] of [
 ['original',standard,true],['omitted-number','逐份记录酸碱度读数，读数误差不超过0.2',false],
 ['omitted-value','逐份记录土样编号，读数误差不超过0.2',false],
 ['switched-sample','逐份记录水样编号和酸碱度读数，读数误差不超过0.2',false],
 ['replaced-measure','逐份记录土样编号和含水量读数，读数误差不超过0.2',false],
 ['reworded','逐份记录土样编号和pH值读数，读数误差≤0.20',true],
 ['cancelled',standard+'。本轮取消误差限制。',false],
 ['overridden',standard+'。本次不考核读数误差。',false],
 ['historical','逐份记录土样编号和酸碱度读数，原来读数误差不超过0.2，本次改为不超过2',false]
])test(id,'soil',rubric,want);
// Additional controls, fixed before correcting the projection. These
// cover more than one discipline and distinguish an exception to a
// different rule from withdrawing a rule used to certify this work.
for(const [id,plan,got,want] of [
 ['two-values','逐次记录载荷与形变量','逐次记录载荷和变形量',true],
 ['paired-values','逐次记录载荷与形变量','变形量与载荷一一对应',true],
 ['two-separate','逐次记录载荷与形变量','记录变形量，记录载荷',true],
 ['load-only','逐次记录载荷与形变量','逐次记录载荷',false],
 ['separate-denial','逐次记录载荷与形变量','记录载荷，不要求记录形变量',false],
 ['substituted-property','逐次记录载荷与形变量','记录载荷与桥面颜色',false],
 ['discussion','逐次记录载荷与形变量','仅说明载荷和形变量的含义',false],
 ['bound-effect','耗时不超过3分钟','耗时≤180秒。该项暂不计分。',false],
 ['unrelated-cancel','耗时不超过3分钟','耗时≤180秒。服装颜色不计分。',true],
 ['withdrawn','接缝平整','接缝平整。接缝不再考核。',false],
 ['unrelated-waiver','接缝平整','接缝平顺。颜色不计分。',true],
 ['draft-only','接缝平整','接缝平整。此项标准尚待确认。',false],
 ['concrete-attribute','接缝平整且缝线牢固','接缝平整且缝线牢固',true],
 ['content-swap','接缝平整且缝线牢固','缝线平整且接缝牢固',false],
 ['different-property','按顺序列出材料和工序','仅按顺序列出材料',false],
 ['attribute-phrase','针法适合面料','面料与所选针法相符',true],
 ['binding-object','针法适合面料','针法与花纹匹配',false],
 ['object-missing','针法适合面料','针法适宜',false],
 ['wrong-predicate','针法适合面料','能说出针法和面料的种类',false],
 ['polarised','针法适合面料','针法与面料不相符',false],
 ['disjunction','记录样本编号和质量','记录样本编号或质量',false],
 ['keep-terms','记录样本编号和质量','记录样本编号和质量',true],
 ['three-split','记录温度、湿度和时间','记录温度，记录时间，记录湿度',true],
 ['three-drop','记录温度、湿度和时间','记录时间，记录湿度',false],
 ['all-standard','写明单位，标注方向','写明单位，标注方向',true],
 ['drop-standard','写明单位，标注方向','写明单位，只列出方向的定义',false],
 ['cancel-limit','厚度不得超过5毫米','厚度≤0.5厘米。取消厚度限制。',false],
 ['only-with-approval','针距均匀','针距均匀。上述要求须经批准后才执行。',false]
])test(id,'soil',got,want,undefined,plan);
const result={total:tests.length,passed:tests.filter(x=>x.ok).length,tests};
console.log(JSON.stringify(result,null,2));
if(result.passed!==result.total)process.exitCode=1;
