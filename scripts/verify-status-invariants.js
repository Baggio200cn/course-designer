'use strict';
// Metamorphic tests: substitute the measured quantity and move a
// decision between it and its neighbor. These are transformations of a
// few templates, not additional independent teacher instructions.
const path=require('node:path'),root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {align}=require(path.join(root,'src/main/services/lesson-evidence-graph.service'));
const rows=[
 ['板材长度误差','3毫米','板材厚度误差','1毫米','石材厚度误差'],
 ['纸桥挠度','5毫米','纸桥承重误差','2克','木桥承重误差'],
 ['取样耗时','80秒','处理耗时','2分钟','装袋耗时'],
 ['接缝偏差','0.2厘米','针距误差','1毫米','布料偏差'],
 ['样品含水率','10%','读数误差','0.2','样品颜色']
];
const changes=[
 ['off-postfix',false,(a,b)=>b+'无需参加考核'],
 ['off-prefix',false,(a,b)=>'本节不将'+b+'算入总成绩'],
 ['advice',false,(a,b)=>b+'仅供练习时参考'],
 ['manual',false,(a,b)=>b+'本阶段只反馈给学生'],
 ['pending',false,(a,b)=>'待教师确认后再计入'+b+'的得分'],
 ['unknown',false,(a,b)=>b+'的适用性留待讨论'],
 ['other-scope',true,(a,b,c)=>c+'不参与评分'],
 ['removed-neighbor',false,(a,b)=>a+'仅作参考。'+b+'继续按原标准计分'],
 ['reactivate-one',false,(a,b)=>'上述两项均暂停。重新开始对'+a+'评分'],
 ['reactivate-both',true,(a,b)=>'上述两项均暂停。'+b+'恢复计分。'+a+'恢复计分'],
 ['resume-different',false,(a,b,c)=>b+'免评。'+c+'现已恢复考核'],
 ['resume-partial',false,(a,b)=>b+'不计分。待审批通过后'+b+'可恢复'],
 ['conditional',false,(a,b)=>b+'本次只作参考。若课程组同意，则恢复'+b+'考核'],
 ['other-unit',false,(a,b)=>b+'不计入最终成绩。下节课将恢复'+b+'计分'],
 ['affirmative',true,(a,b)=>'本次仍将'+b+'计入成绩'],
 ['negative-limit',true,(a,b)=>b+'的要求不作调整'],
 ['unchanged',true,(a,b)=>'无需改变'+b+'的评分标准'],
 ['no-reversal',false,(a,b)=>b+'本次不评。继续记录'+b],
 ['score-only',false,(a,b)=>'本学期仅考查'+a],
 ['section-exemption',false,(a,b)=>'不计分的项目为'+b],
 ['score-restore',true,(a,b)=>'暂缓'+b+'计分。现已正式恢复'+b+'的评分。'],
 ['retry-order',false,(a,b)=>'暂缓'+b+'计分。现已正式恢复'+b+'的评分。'+b+'现改为仅供参考。']
];
const results=[];
for(const [first,x,second,y,other] of rows)for(const [key,expected,make] of changes){
 const planRule=first+'不超过'+x+'，'+second+'不超过'+y,post=make(first,second,other);
 const point={id:'p',title:'测量实验',objective:'学生测量样品参数',disposition:'required',sourceNote:'合成'};
 const lesson={session:1,activities:[{kind:'practice',pointIds:['p'],evidence:'提交样品参数实测数据和实验记录',rubric:planRule}]};
 const doc={id:7,stage:'homework',type:'homework_set',metadata:{lessonNumber:1},confirmed:true,content:{tasks:[
   {pointIds:['p'],instruction:'学生测量样品参数，提交样品参数实测数据和实验记录。',rubric:planRule+'。'+post+'。'}
 ]}};
 const args=[{points:[point],lessons:[lesson]},lesson,[doc],'v1'],before=JSON.stringify(args);
 const g=align(...args),row=g.fulfilment[0];
 const linked=g.fulfilment.length===1&&row?.state==='linked'&&row.units.length===1;
 const scored=!!row?.withCriteria.length;
 const reason=row?.criteriaReason||'';
 const pass=before===JSON.stringify(args)&&linked&&scored===expected&&(!expected?!!reason&&g.unknown.length>0:!reason);
 results.push({id:first+'/'+key,key,planRule,post,expected,linked,scored,reason,pass});
}
const passed=results.filter(t=>t.pass).length;
console.log(JSON.stringify({passed,total:results.length,templates:changes.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
