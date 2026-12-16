'use strict';
// Public controls: the work and its identifiers stay fixed. Only descriptors,
// direction, coverage and the presence of a criterion change.
const path=require('node:path'),root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {align}=require(path.join(root,'src/main/services/lesson-evidence-graph.service'));
const results=[];
const profiles={
 tailoring:['缝制衬衫','缝制衬衫','提交衬衫成品'],
 assembly:['安装光照传感器','安装光照传感器','提交安装过程照片和调试记录'],
 measure:['零件尺寸','测量零件尺寸','提交零件尺寸实测数据和实验记录']
};
function sample(id,profile,planned,actual,expected){
 const [title,act,evidence]=profiles[profile];
 const p={id:'t',title,objective:'学生独立'+act,disposition:'required',sourceNote:'合成'};
 const l={session:1,minutes:45,activities:[{kind:'practice',minutes:45,pointIds:['t'],evidence,rubric:planned}]};
 const unit={pointIds:['t'],instruction:'学生独立'+act+'，'+evidence+'。',evaluationCriteria:[actual]};
 const doc={id:7,stage:'homework',type:'homework_set',metadata:{lessonNumber:1},confirmed:true,content:{tasks:[unit]}};
 const args=[{points:[p],lessons:[l]},l,[doc],'v1'],before=JSON.stringify(args);
 const g=align(...args),r=g.fulfilment?.[0];
 const state=r?.state,matched=r?.withCriteria?.length===1;
 const pass=before===JSON.stringify(args)&&g.fulfilment.length===1&&state==='linked'&&r.units.length===1&&
   matched===expected&&(expected?!r.criteriaReason:!!r.criteriaReason&&g.unknown.length>0);
 results.push({id,planned,actual,expected,state,matched,reason:r?.criteriaReason,pass});
}
for(const [id,plan,criteria,ok] of [
 ['even','针距均匀','针脚间距均匀',true],
 ['negative','针距均匀','针距不均匀',false],
 ['indifferent','针距均匀','针距随意即可',false],
 ['missing','针距均匀','说明针距的定义',false],
 ['dotted','针距均匀','针距参差不齐',false],
 ['relaxed','针距均匀','针距不均匀也算合格',false],
 ['phrase','针距均匀','针距应当均匀',true],
 ['wrong-subject','针距均匀','文字行距均匀',false],
 ['multi','接缝平整，针距均匀','针脚间距均匀，接缝平顺',true],
 ['mixed','接缝平整，针距均匀','接缝平整，针距不均匀',false],
 ['part-missing','接缝平整，针距均匀','接缝平整',false],
 ['incorrect-object','接缝平整，针距均匀','接缝平整，衣服颜色均匀',false],
 ['unrelated','接缝平整','只讲解接缝工艺',false],
 ['no-longer','接缝平整，针距均匀','接缝平整。针距均匀不计分。',false],
 ['compound-reversal','针距均匀','针距均匀。针距不均匀也通过。',false],
 ['omit','接缝平整且针距均匀','针距均匀',false],
 ['both','接缝平整且针距均匀','针距均匀且接缝平顺',true],
 ['trace','接缝平整','接缝平整，没有明显褶皱。',true],
 ['numeric-and-text','针距均匀，接缝偏差≤2毫米','针距不均匀，接缝偏差≤2毫米',false],
 ['numeric-and-text-ok','针距均匀，接缝偏差≤2毫米','接缝偏差不超过0.2厘米，针脚间距均匀',true]
])sample(id,'tailoring',plan,criteria,ok);
for(const [id,plan,criteria,ok] of [
 ['secure','传感器安装牢固','传感器固定稳固',true],
 ['loose','传感器安装牢固','传感器安装松动',false],
 ['unstable','读数稳定','读数不稳定',false],
 ['stable','读数稳定','读数平稳',true],
 ['aspects','传感器安装牢固，读数稳定','读数平稳，传感器安装牢固',true],
 ['one-absent','传感器安装牢固，读数稳定','传感器安装牢固',false],
 ['wrong-direction','读数稳定','读数波动明显',false],
 ['opposite','读数稳定','读数应当持续波动',false]
])sample(id,'assembly',plan,criteria,ok);
for(const [id,plan,criteria,ok] of [
 ['accuracy','读数准确','读数准确',true],
 ['inaccuracy','读数准确','读数错误',false],
 ['attribute','读数准确','读数书写整齐',false],
 ['no-missing','标明测量单位，读数准确','读数准确，标明测量单位',true],
 ['no-unit','标明测量单位，读数准确','读数准确，允许漏写测量单位',false],
 ['missing-unit','标明测量单位，读数准确','读数准确',false]
])sample(id,'measure',plan,criteria,ok);
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
