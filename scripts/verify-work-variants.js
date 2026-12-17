'use strict';
// Open development checks for content swaps, partial work and false negatives.
const path=require('node:path'),root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {align}=require(path.join(root,'src/main/services/lesson-evidence-graph.service'));
const paper={title:'纸桥承重',objective:'学生独立完成纸桥承重测试',evidence:'提交纸桥承重实测曲线和记录表',rubric:'逐次记录载荷与变形量'};
const bridge='学生独立完成纸桥承重测试，提交实测曲线和记录表。';
const sew={title:'缝制衬衫',objective:'学生按图纸独立裁剪并缝制一件衬衫',evidence:'提交自己缝好的衬衫和制作过程的录像',rubric:'接缝平整，针距均匀。'};
const build={title:'安装光照传感器',objective:'每组亲手安装光照传感器并调试',evidence:'提交安装过程照片和调试记录',rubric:'传感器安装牢固，读数稳定。'};
const kilo={title:'土壤含水率',objective:'学员分组测量土壤含水率',evidence:'提交含水率实测数据和测量记录',rubric:'记录样本质量和含水率，写明单位。'};
const results=[];
const lineage=(n=1,version='v1')=>({lessonNumber:n,references:[{part:{kind:'blueprint-lesson',lessonNumber:n,version}}]});
function probe(id,def,task,want,opts={}){
 const {title,objective,evidence,rubric}=def;
 const p={id:'p',title,objective,disposition:'required',sourceNote:'合成'};
 const l={session:1,minutes:45,activities:[{kind:'practice',minutes:45,pointIds:['p'],evidence,rubric}]};
 const plan={points:[p],lessons:[l]};
 const unit={pointIds:['p'],instruction:task,rubric:opts.rubric??rubric,...opts.unit};
 if(opts.lineage)unit.generationLineage=opts.lineage;
 const n=opts.n||1,doc={id:999,stage:'homework',type:'homework_set',metadata:{lessonNumber:n},confirmed:true,content:{tasks:[unit]}};
 if(opts.quiz)Object.assign(doc,{stage:'quiz',type:'quiz_set',content:{questions:[{...unit,type:'single'}]}});
 const input=[plan,l,opts.noDoc?[]:[doc],'v1'];
 const snapshot=JSON.stringify(input);
 const g=align(...input);
 const row=g.fulfilment?.find(r=>r.goal==='goal/p');
 const assertions={
    one:g.fulfilment?.length===1&&!!row,unchanged:snapshot===JSON.stringify(input),
    content:want==='not-linked'?!!row&&['missing','unverified'].includes(row.state):row?.state===want,
    standard:opts.standard===undefined||!!row&&!!row.withCriteria?.length===opts.standard,
    target:!!row&&(want==='linked'?row.units?.length===1:!row.units?.length),
    structural:opts.noDoc||n!==1||g.targets.some(t=>t.id.startsWith('999/')),
    warning:opts.standard!==false||!!row&&!!(row.reason||row.criteriaReason||g.unknown.length||g.issues.length)
 };
 results.push({id,source:'development',
   expected:want,expectedStandard:opts.standard,state:row?.state||'no-row',row,assertions,pass:Object.values(assertions).every(Boolean)});
}
probe('same-property-wrong-object',paper,'学生独立完成木桥承重测试，提交实测曲线和记录表。','not-linked');
probe('teacher-led',paper,'学生观察教师完成纸桥承重测试。学生提交观察记录和教师的实测曲线。','not-linked');
probe('staff-member',paper,'实验员测量纸桥承重，学生提交抄写的实测数据。','not-linked');
probe('condition',paper,'获准后方可测量纸桥承重。学员提交实测曲线。当前未获准。','not-linked');
probe('copied-work',paper,'学生抄录纸桥承重测试示例，提交教师的实测曲线。','not-linked');
probe('goal-inside-choice',paper,'学生根据纸桥承重测试结果选择合适答案，提交实测曲线名称。','not-linked');
probe('other-output-same-format',paper,'学生独立完成纸桥承重测试，提交温度计校准实测数据。','not-linked');
probe('conflicting-noun',sew,'学生在衬衫上缝制抱枕并提交抱枕成品。','not-linked');
probe('negated-criteria',paper,bridge,'linked',{standard:false,rubric:'本次不评价载荷与变形量，只看字迹。'});
probe('inherited-other-criteria',paper,bridge,'linked',{standard:false,rubric:'考查发音完整度，逐次记录词句朗读的情况。'});
probe('replaced-criteria',paper,bridge,'linked',{standard:false,rubric:'上次按载荷与变形量评分。本次只检查字迹工整。'});
probe('teacher-criteria',paper,bridge,'linked',{standard:false,rubric:'教师提交载荷与变形量。'});
probe('typed-text',paper,bridge,'linked',{standard:true,rubric:{dimensions:[{criterion:'载荷与对应变形量准确。'}]}});
probe('proper-label',paper,'各组进行纸桥承重试验，提交实测数据和加载记录。','linked',{standard:true});
probe('whitespace',paper,'学员 亲自 完成 纸桥承重测试，提交 实测曲线 和记录表。','linked',{standard:true});
probe('subject-plus-foil',paper,'讲师示范记录方法，学生完成纸桥承重试验，提交实测数据。','linked',{standard:true});
probe('word-order',paper,'完成纸桥的承重测试并上交实测记录。','linked',{standard:true});
probe('one-task-two-subjects',paper,'本次只测土壤含水率，之前的纸桥承重测试已取消。提交实测数据。','not-linked');
probe('shared-prefix',build,'学员独立安装光照计，交回安装过程照片和调试记录。','not-linked');
probe('just-a-photo',build,'成员只看安装光照传感器步骤，交回安装过程照片。','not-linked');
probe('no-evidence',kilo,'学生测定土壤含水率。','not-linked');
probe('unrelated-photo',kilo,'各组测定土壤含水率，提交模型成品照。','not-linked');
probe('hard-negative-substitution',kilo,'各组研究土壤保水性，并测量教室温度，提交实测数据。','not-linked');
probe('alternative-data',kilo,'每位学生独立测量土壤含水率。提交测量结果。','linked',{standard:true});
const wood={title:'制作折椅',objective:'学生独立制作一把折椅',evidence:'提交折椅成品',rubric:'榫接牢固，折叠顺畅。'};
probe('wood-positive',wood,'每组制作折椅，提交折椅实物。','linked',{standard:true});
probe('wood-negative',wood,'每组制作风筝，提交风筝实物。','not-linked');
const mount={title:'安装开关',objective:'学生独立完成开关安装',evidence:'展示开关安装过程录像',rubric:'开关位置正确，接触稳定。'};
probe('install',mount,'学员独立装好开关，展示安装过程视频。','linked',{standard:true});
probe('install-alt',mount,'学生安装窗帘，提交安装过程录像。','not-linked');
probe('multi-targets',mount,'完成开关安装测试题。提交教师演示视频。','not-linked');
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
