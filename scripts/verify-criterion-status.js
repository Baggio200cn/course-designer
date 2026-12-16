'use strict';
// First nine are the published wood-board review scenarios (reconstructed
// from its report). Then five follow-ups, then new public controls.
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
 const source=results.length<9?'review':results.length<14?'exploration':'control';
 results.push({id,source,planned,actual,expected,marker,linked,scored,reason,message,unchanged,pass});
}
test('original',blueprint,true);
test('converted','木板长度误差≤0.3厘米，木板宽度误差≤0.1厘米',true);
test('reordered',limit+'，'+start,true);
test('relaxed',blueprint.replace('1毫米','2毫米'),false,topic);
test('reversed',blueprint.replace('不超过1','超过1'),false,topic);
test('missing',start,false,topic);
test('swapped','木板长度误差不超过1毫米，木板宽度误差不超过3毫米',false);
test('or',start+'或'+limit,false);
test('not-included',blueprint+'。'+drop,false,topic);
for(const [id,statement,yes] of [
 ['color','木板颜色不计分',true],['no-points','本次木板宽度误差不计分',false],
 ['not-counted',drop,false],['reference','本次木板宽度误差只作参考',false],
 ['excluded','本次木板宽度误差不参与评分',false]
])test(id,limit+'。'+statement,yes,yes?'':topic,limit);
for(const [id,clause,expected,which=topic] of [
 ['only-feedback','木板宽度误差仅用于练习反馈',false],
 ['write-only','宽度误差只记录，不计入成绩',false],
 ['no-count','本轮不把木板宽度误差计入总分',false],
 ['not-basis','不再以木板宽度误差作为考核依据',false],
 ['excluded-scope','将木板宽度误差排除在考核范围之外',false],
 ['not-required','宽度这一项不作硬性要求',false],
 ['removed','暂时撤销木板宽度误差的评分要求',false],
 ['weight','木板宽度误差的评分权重为0%',false],
 ['length-only','本次只评木板长度误差',false],
 ['only-width','仅将木板宽度误差纳入评分',false,'木板长度误差'],
 ['keep-both','本次只考核木板长度误差和木板宽度误差',true],
 ['approval','木板宽度误差须经批准后方能执行',false],
 ['pending','木板宽度误差是否计入总分尚未确定',false],
 ['unconfirmed','木板宽度误差的考核暂缓',false],
 ['as-reference','木板宽度误差仅供课堂参考',false],
 ['not-a-mark','木板宽度误差本次不作评价',false],
 ['treat-as-note','木板宽度误差降为观察项',false],
 ['not-final','宽度误差暂列备选指标',false],
 ['ambiguous','上述两项中一项不计分',false,''],
 ['last','后一项仅供参考',false,topic],
 ['first','第一项暂停评分',false,'木板长度误差'],
 ['all','以上两项都只供参考',false,''],
 ['irrelevant','木板厚度误差本轮不参与评分',true],
 ['other-score','书写工整度只作反馈',true],
 ['different-sample','钢板宽度误差不计分',true],
 ['unrelated-in-sentence','木板颜色不计分，木板厚度只作参考',true],
 ['previously-exempt','上一轮木板宽度误差不计分，本轮仍按原标准计分',true],
 ['previously-out','上学期木板宽度误差仅供参考',true],
 ['historical-out-now','上次计分，本次木板宽度误差不计分',false],
 ['resume',drop+'现已恢复木板宽度误差评分',true],
 ['resume-conditional',drop+'拟恢复木板宽度误差评分',false],
 ['resume-needs-approval',drop+'待批准后恢复木板宽度误差评分',false],
 ['resume-another',drop+'木板长度误差恢复评分',false],
 ['resume-one','上述两项不计分。现已恢复木板宽度误差评分',false,'木板长度误差'],
 ['resume-all','上述两项不计分。上述两项均恢复按原标准评分',true],
 ['denied-restore',drop+'木板宽度误差不恢复计分',false],
 ['reinstate','木板宽度误差仅供参考。木板宽度误差已重新纳入考核',true],
 ['off-again',drop+'木板宽度误差现恢复计分。木板宽度误差本轮取消',false],
 ['implicit-uncertain','评分范围另行通知',false,''],
 ['unchanged','上述两项评分要求保持不变',true],
 ['protect','木板宽度误差仍按原要求计入总评',true],
 ['broader','此项要求暂停计分',false,''],
 ['non-evaluation','必须使用游标卡尺复测',true],
 ['removal-by-array',['本轮木板宽度误差不计分。'],false]
])test(id,Array.isArray(clause)?[blueprint,...clause]:blueprint+'。'+clause,expected,expected?'':which);
test('same-line',blueprint+'，本轮不对木板宽度误差评分',false,topic);
test('conditional-approval',blueprint+'，木板宽度误差经教研组确认后再纳入评分',false,topic);
test('blueprint-authority',blueprint+'。木板宽度误差现恢复计分',false,topic,blueprint+'。'+drop);
test('cannot-invent-original',start+'。木板宽度误差现恢复计分',false,topic);
test('copy-date',blueprint+'。本次木板宽度误差只作参考。'+limit,false,topic);
test('valid-other-rule','耗时≤2分钟。作业封面不参与评分',true,'','耗时不超过120秒');
test('date-off','耗时≤120秒。耗时只用于指导练习',false,'耗时','耗时不超过2分钟');
test('score-material','针距均匀，接缝平整。本轮只对接缝评分',false,'针距','针距均匀，接缝平整');
test('text-off','接缝平整。接缝仅供参考',false,'接缝','接缝平整');
test('text-restored','接缝平整。接缝不计分。接缝恢复评分',true,'','接缝平整');
test('fields-off','记录载荷与变形量。变形量仅作参考',false,'变形量','逐次记录载荷与变形量');
test('measure-off','读数误差≤0.20。误差本次不纳入评分',false,'读数误差','读数误差不超过0.2');
test('measure-on','读数误差≤0.20。误差本次应纳入评分',true,'','读数误差不超过0.2');
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
