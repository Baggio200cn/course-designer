'use strict';
// Additional public development probes.
// This is a read-only advisory alignment, never a student grade.
const path=require('node:path');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {align}=require(path.join(root,'src/main/services/lesson-evidence-graph.service.js'));
const start='木板长度误差不超过3毫米',limit='木板宽度误差不超过1毫米',blueprint=start+'，'+limit;
const topic='木板宽度误差',drop='本次木板宽度误差不纳入评分。';
const results=[];
function test(id,actual,expected,marker='',planned=blueprint){
 const p={id:'p',title:'木板尺寸测量',objective:'学生独立测量木板尺寸',disposition:'required',sourceNote:'合成'};
 const lesson={session:1,minutes:10,activities:[{kind:'practice',minutes:10,pointIds:['p'],evidence:'提交木板尺寸实测数据和实验记录',rubric:planned}]};
 const item={type:'practice',instruction:'学生独立测量木板尺寸，提交木板尺寸实测数据和实验记录。',rubric:actual,
   pointIds:['p'],generationLineage:{lessonNumber:1,references:[{part:{kind:'blueprint-lesson',lessonNumber:1,version:'v1'}}]}};
 const doc={id:19,stage:'homework',type:'homework_set',metadata:{lessonNumber:1},confirmed:true,content:{assignments:[item]}};
 const args=[{points:[p],lessons:[lesson]},lesson,[doc],'v1'],old=JSON.stringify(args);
 const graph=align(...args),row=graph.fulfilment[0],reason=row?.criteriaReason||'';
 const linked=graph.fulfilment.length===1&&row.goal==='goal/p'&&row.state==='linked'&&
   row.units.length===1&&row.units[0]==='19/assignments/1';
 const scored=row?.withCriteria?.length===1&&row.withCriteria[0]===row.units[0];
 const unchanged=JSON.stringify(args)===old;
 const message=expected?!reason:!!reason&&reason.includes(marker)&&graph.unknown.length>0&&
   !/undefined|null|pointIds|assignments|[a-z]{3,}\.|goal\//.test(reason);
 const pass=linked&&scored===expected&&unchanged&&message;
 const source='additional';
 results.push({id,source,planned,actual,expected,marker,linked,scored,reason,message,unchanged,pass});
}
for(const [id,clause,want] of [
 ['preserve-but-exclude','木板宽度误差照常记录但不计分',false],
 ['output-not-grade','木板宽度误差保留记录但不作为评分依据',false],
 ['future-only','木板宽度误差不计分。木板宽度误差将在下次恢复评分',false],
 ['not-effective','木板宽度误差不计分。木板宽度误差的评分尚未恢复',false],
 ['restoration-denied','木板宽度误差暂停计分。恢复木板宽度误差计分的申请未获通过',false],
 ['scope-split','木板长度误差继续计分但木板宽度误差仅供参考',false],
 ['discontinue','木板宽度误差从考核项目中移除',false],
 ['remove-field','本轮把木板宽度误差移出考核清单',false],
 ['point-value','木板宽度误差不算在总评里',false],
 ['discretion','木板宽度误差是否给分由带班老师决定',false],
 ['unclear-effect','木板宽度误差对总评的影响另议',false],
 ['not-scored','木板宽度误差不设分值',false],
 ['allow-no-points','本次允许不考查木板宽度误差',false],
 ['narrow-measure','考核项目限于木板长度误差',false],
 ['omit-one','本次考核把宽度误差排除在外',false],
 ['not-part-of','木板宽度误差不是本次评价的组成部分',false],
 ['unrelated-new','上述木板颜色不计分',true],
 ['valid-negative','木板宽度误差没有取消，继续按原标准评分',true],
 ['protected','木板宽度误差不得移出评分范围',true],
 ['reminder','提醒学员复测木板宽度误差',true],
 ['no-exemption','木板宽度误差仍是必评项目',true],
 ['no-ref','木板宽度误差按原标准评分，不能只作参考',true],
 ['removal-negative','木板宽度误差不予取消',true],
 ['changed-other','木板宽度误差不变，木板重量只作参考',true],
 ['not-current','下节课木板宽度误差将不计分',true]
])test(id,blueprint+'。'+clause,want);
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
