'use strict';
// The first six inputs reproduce the disclosed review and its immediate
// controls. All other inputs are public development cases, not a blind set.
const path=require('node:path'),root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {align}=require(path.join(root,'src/main/services/lesson-evidence-graph.service'));
const results=[];
const soil={title:'土壤酸碱度测量',objective:'学生独立测量土壤酸碱度',evidence:'提交土壤酸碱度实测数据和实验记录'};
const task='学生独立测量土壤酸碱度，提交土壤酸碱度实测数据和实验记录。';
const ph='学生用酸度计测定各份土样的pH值，上交带样本编号的实验记录。';
const notes='逐份记录土样编号和酸碱度读数，';
const standard=notes+'读数误差不超过0.2';
function check(id,expected,rubric,opts={}){
 const {title,objective,evidence}=opts.subject||soil;
 const p={id:'p',title,objective,disposition:'required',sourceNote:'合成'};
 const l={session:1,minutes:45,activities:[{kind:'practice',minutes:45,pointIds:['p'],evidence,rubric:opts.standard??standard}]};
 const plan={points:[p],lessons:[l]};
 const unit={type:'practice',pointIds:['p'],instruction:opts.instruction||task,rubric,
    generationLineage:{lessonNumber:1,references:[{part:{kind:'blueprint-lesson',lessonNumber:1,version:'v1'}}]}};
 const doc={id:17,stage:'homework',type:'homework_set',metadata:{lessonNumber:1},confirmed:true,content:{
    assignments:opts.also?[unit,{...unit,rubric:opts.also}]:[unit]}};
 const args=[plan,l,[doc],'v1'],snapshot=JSON.stringify(args);
 const g=align(...args),row=g.fulfilment?.[0];
 const linked=expected!=='other',matched=expected==='same',mixed=expected==='mixed';
 const gradeIds=row?.withCriteria||[];
 const assertions={
  defined:g.fulfilment?.length===1&&row?.goal==='goal/p',stable:snapshot===JSON.stringify(args),
  target:linked?row?.state==='linked'&&row.units.length===(mixed?2:1):!!row&&row.state!=='linked'&&!row.units.length,
  standard:matched?gradeIds.length===1&&gradeIds[0]==='17/assignments/1':mixed?
   gradeIds.length===1&&gradeIds[0]==='17/assignments/2':!gradeIds.length,
  warning:expected==='same'||expected==='other'||!!row?.criteriaReason&&(g.issues.length>0||g.unknown.length>0),
  difference:!opts.diff||opts.diff.every(t=>row?.criteriaReason?.includes(t)),
  privacy:!/(?:undefined|null|goal\/p|assignments\/|internal\.|pointIds|generationLineage)/.test(row?.criteriaReason||'')
 };
 results.push({id,source:opts.source||'public',expected,state:row?.state??'none',gradeIds,
  reason:row?.criteriaReason||row?.reason||'',assertions,pass:Object.values(assertions).every(Boolean)});
}
check('source','same',standard,{source:'reported-control'});
check('relaxed','different',notes+'读数误差不超过2.0',{source:'reported',diff:['0.2','2.0']});
check('reversed','different',notes+'读数误差必须超过0.2',{source:'reported',diff:['不超过','超过','0.2']});
check('instrument','same',standard,{source:'reported',instruction:ph});
check('water','other',standard,{source:'reported-control',instruction:ph.replace('土样','池水')});
check('other-property','other',standard,{source:'reported-control',instruction:task.replaceAll('酸碱度','含水量')});
check('soil-near-miss','other',standard,{instruction:ph.replace('pH值','含水率')});
check('sample-ambiguous','other',standard,{instruction:ph.replace('土样','样本')});
check('other-matrix','other',standard,{instruction:ph.replace('土样','水样')});
check('matching-notation','same',standard,{instruction:ph.replace('pH值','PH').replace('各份土样','土壤样品')});
check('water-deliverable','other',standard,{instruction:'学生独立测量土壤酸碱度，上交池水的pH实测数据。'});
check('equivalent-deliverable','same',standard,{instruction:'学员独立测定土样pH值，提交土样pH实测数据。'});
check('different-activity','other',standard,{instruction:'观看教师测定土样pH值，提交教师的实验记录。'});
check('no-action','other',standard,{instruction:'学员不测定土壤酸碱度，只需提交现成的测定数据。'});
check('mixed-tasks','mixed',notes+'读数误差允许超过0.2',{also:standard});
for(const [id,after,ok] of [
 ['zeroes','读数误差不超过0.2000',true],['symbol','读数误差≤0.20',true],
 ['alt-phrase','读数误差应不大于0.2',true],['equiv-phrase','读数误差至多0.2',true],
 ['equality-boundary','读数误差小于0.2',false],['higher','读数误差至少0.2',false],
 ['lower','读数误差≤0.02',false],['percent','读数误差≤0.2%',false],
 ['assumed','读数误差约为0.2',false],['wrong-measure','温度误差不超过0.2',false],
 ['other-unit','读数误差不超过0.2厘米',false],['changed-metric','标准差不超过0.2',false],
 ['no-threshold','读数误差可接受',false],['missing-value','读数误差不超过',false],
 ['retracted','原要求读数误差不超过0.2，本次取消误差限制',false],
 ['added-other','读数误差不超过0.2，记录次数至少3次',false],
 ['duplicate','读数误差不超过0.2，读数误差≤0.20',true],
 ['contradiction','读数误差不超过0.2，读数误差要求大于0.2',false],
 ['under-negation','无需满足读数误差不超过0.2',false],
 ['exponential','读数误差不超过0.2e3',false],
 ['garbage','读数误差不超过0.2秒/次',false],
 ['unsupported','读数误差不超过0.2格',false],['draft','读数误差暂定为0.2，未采用',false]
])check(id,ok?'same':'different',notes+after);
const measure={title:'零件尺寸',objective:'学习者独立测量零件尺寸',evidence:'提交零件尺寸实测数据和实验记录'};
const work='学生独立测量零件尺寸，提交零件尺寸实测数据和实验记录。';
function dimension(id,limit,given,same){
 check(id,same?'same':'different',given,{subject:measure,standard:limit,instruction:work});
}
for(const [id,original,after,ok] of [
 ['mm','长度误差不超过2毫米','长度误差≤0.2厘米',true],
 ['millimetre','长度误差≤0.2厘米','长度误差不得超过2 mm',true],
 ['unit-direction','长度误差≤0.2厘米','长度误差大于2mm',false],
 ['unit-factor','长度误差≤0.2厘米','长度误差≤2厘米',false],
 ['dimension','长度误差≤0.2厘米','长度误差≤2克',false],
 ['blank-unit','长度误差不超过2毫米','长度误差≤2',false],
 ['time','耗时不超过2分钟','耗时≤120秒',true],
 ['time-short','耗时不超过2分钟','耗时≤2秒',false],
 ['mass','质量误差小于0.02千克','质量误差<20克',true],
 ['percentage','正确率不低于90%','正确率≥90.0％',true],
 ['percentage-missing','正确率不低于90%','正确率≥90',false],
 ['count','测量次数至少3次','测量次数不少于3次',true],
 ['count-lowered','测量次数至少3次','测量次数不少于2次',false],
 ['two-good','长度误差≤1毫米，耗时不超过2分钟','耗时最多120秒，长度误差不超过0.10厘米',true],
 ['two-bad','长度误差≤1毫米，耗时不超过2分钟','耗时最多120秒，长度误差不超过10毫米',false],
 ['one-lost','长度误差≤1毫米，耗时不超过2分钟','长度误差≤1毫米',false],
 ['swap','长度误差≤1毫米，宽度误差≤2毫米','宽度误差≤1毫米，长度误差≤2毫米',false],
 ['different-measure','长度误差≤1毫米','宽度误差≤1毫米',false],
 ['interval','直径在2至4厘米之间','直径为20至40毫米',true],
 ['interval-bound','直径在2至4厘米之间','直径在2至5厘米之间',false],
 ['bounds','直径≥2厘米且≤4厘米','直径在20至40毫米之间',true],
 ['open-bound','直径>2厘米且≤4厘米','直径在20至40毫米之间',false],
 ['flipped','直径为2至4厘米','直径为4至2厘米',false],
 ['closed','直径在[2,4]厘米','直径在20~40毫米之间',true],
 ['bracket','直径在[2,4)厘米','直径在20~40毫米之间',false],
 ['plus-minus','直径为20±1毫米','直径为19至21毫米',true],
 ['tolerance','直径为20±1毫米','直径为20±2毫米',false],
 ['nested','长度误差≤1毫米',{levels:['长度误差不超过0.1厘米']},true],
 ['nested-alt',{levels:['长度误差不超过1毫米','宽度误差不超过2毫米']},{dimensions:[{criterion:'长度误差≤1毫米'},{criterion:'宽度误差≤3毫米'}]},false],
 ['conflicting-duplicate','长度误差不超过1毫米','长度误差不超过1毫米。长度误差不超过2毫米。',false],
 ['opaque','精度达到2档','精度达到2档',false],
 ['negative','温度范围为-5至5℃','温度范围为-5到5摄氏度',true],
 ['non-number','长度误差不超过1毫米','长度误差约一毫米',false]
])dimension(id,original,after,ok);
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
