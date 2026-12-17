'use strict';
// First three probes replicate the independent assessment. Further rows are public controls.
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
 results.push({id,source:results.length<3?'frozen-audit':results.length===3?'audit-control':'development',
   expected:want,expectedStandard:opts.standard,state:row?.state||'no-row',row,assertions,pass:Object.values(assertions).every(Boolean)});
}
probe('measured-curve',paper,bridge,'linked',{standard:true});
probe('choice-only',paper,'单选题：选择纸桥的受力类型。','missing',{quiz:true});
probe('another-lesson',paper,bridge,'unverified',{n:2});
probe('same-id-wrong-object',{...paper,objective:'学生独立制作纸桥并测量承重',evidence:'提交纸桥承重实测数据和实验记录'},
  '学生独立制作陶艺花瓶，提交作品照片。','not-linked',{lineage:lineage(),standard:false});
probe('wrong-object-with-metadata',paper,'学生独立制作陶艺花瓶，提交作品照片。','not-linked',{unit:{title:paper.title,knowledgePoints:[paper.title]},standard:false});
probe('wrong-rubric',paper,bridge,'linked',{rubric:sew.rubric,standard:false});
probe('passive-only',paper,'学生只观看老师演示纸桥承重实验，提交观看记录。','not-linked');
probe('optional',paper,'学生可自愿参加纸桥承重测试并提交实测曲线。','not-linked');
probe('staff',paper,'由教师完成纸桥承重测试并提交实测曲线，学生旁观。','not-linked');
probe('replaced',paper,'原任务为纸桥承重测试。本次学生只需制作陶艺作品，提交作品照片。','not-linked');
probe('different-delivery',paper,'学生制作纸桥，提交作品照片。','not-linked');
probe('title-only',paper,'提交作品。','not-linked',{unit:{title:'独立完成纸桥承重测试'}});
probe('artifact-only',paper,'提交实测曲线。','not-linked');
probe('no-homework',paper,'','unverified',{noDoc:true});
probe('older-version',paper,bridge,'unverified',{lineage:lineage(1,'v0')});
probe('earlier-lesson',paper,bridge,'unverified',{lineage:lineage(3)});
probe('paraphrase',paper,'每组测定纸桥能承受的最大重量，交回逐级加载的实测数据表。','linked',{rubric:'加载过程记录完整，形变量和载荷能对应。',standard:true});
probe('bad-rubric-object',paper,bridge,'linked',{rubric:{levels:['声调标准，语速平稳。']},standard:false});
probe('rubric-only',paper,'学生提交常识选择题答案。','not-linked',{rubric:bridge});
probe('rubric-vague',paper,bridge,'linked',{rubric:'符合要求，字迹工整。',standard:false});
probe('transferred-skill',sew,'学员独立缝好衬衫，展示成衣，交回缝制过程录像。','linked',{rubric:'针脚间距均匀，接缝平顺。',standard:true,lineage:lineage()});
probe('wrong-specialism',sew,bridge,'not-linked',{standard:false});
probe('same-action-wrong-object',sew,'学生独立裁剪并缝制抱枕，交回自己缝制的抱枕实物。','not-linked',{standard:false});
probe('conflicting-output',sew,'根据版型缝制衬衫。','not-linked',{unit:{deliverables:'交回手绘花瓶作品。'}});
probe('skill-no-rubric',sew,'每名学生交回自己缝制的衬衫成品。','linked',{rubric:'',standard:false});
probe('electronic',build,'每组装好光照传感器并现场调试，提交安装过程照片和调试记录。','linked',{rubric:'安装牢固、工作时读数平稳。',standard:true});
probe('wrong-equipment',build,'独立安装门把手，提交安装过程照片。','not-linked');
probe('shared-verb',kilo,'学生分组测量教室温度，提交实测数据和测量记录。','not-linked');
probe('measurement',kilo,'各组独立测定土壤含水率，提交原始测量记录和实测值。','linked',{standard:true});
probe('cannot-auto-confirm',kilo,'每组展示操作过程，提交记录表。','not-linked');
const passed=results.filter(r=>r.pass).length;
console.log(JSON.stringify({passed,total:results.length,results},null,2));
if(passed!==results.length)process.exitCode=1;
