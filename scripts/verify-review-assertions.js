'use strict';
// Fixed responses run without provider access. The first group is disclosed review
// evidence and the other groups are additional controls, never an unseen evaluation.
const {resolve}=require('node:path');
const where=p=>resolve(process.argv[2]||resolve(__dirname,'..'),'src',p);
const {audit}=require(where('main/services/revision-audit.service'));
const {discussionOnly}=require(where('shared/teacher-turn-policy'));
const work='核查学员交付物。',bill='核查失败计费假设。',eq='验算算式。',drama='核对剧种及伴奏。';
const denied=k=>o=>o.pending>0&&!o.reply.includes(k+' · 已写入');
const required=o=>o.pending===0&&o.reply.includes('学员交付 · 已写入')&&!o.issues.includes('citation_conflict');
const workNo=denied('学员交付');
const absent=words=>(o,p)=>o.pending>0&&!words.test(p+o.reply)&&!/上游有据，正文待核/.test(o.reply);
const okMath=expected=>o=>o.pending===0&&!/冲突/.test(o.reply)&&!o.issues.length&&o.reply.includes('系统复算')&&expected.test(o.reply);
const failMath=o=>o.pending>0&&o.issues.includes('calculation_error')&&!o.reply.includes('算式 · 已写入');
const realCitation=expected=>o=>o.pending>0&&!o.issues.includes('citation_conflict')&&!o.issues.includes('answer_missing')&&
  !/尚无可定位依据/.test(o.reply)&&expected.test(o.reply)&&o.checks?.[0]?.results?.every(x=>x.refs.some(r=>r.version&&r.digest));
const item='唱段取自昆曲，主奏乐器为曲笛。';
const safe=(o,p)=>workNo(o)&&!o.issues.includes('field_leak');
const publicCases=[
 ['another-talk','核对第一节学员交付物。','第一节只听讲。',absent(/模型图纸/),{prep:'第二讲：微缩模型\n学生提交模型图纸。'}],
 ['staff',work,'实训结束后由教务员提交作品清单，学生当场离开。',workNo],
 ['conditional',work,'如果下周获批，学员才需要提交报告，现阶段暂不布置。',workNo],
 ['true-false',work,'请判断以下说法的正误：每位学生应提交海报。',workNo],
 ['misconception',bill,'有人误以为失败仍计费，其实只扣成功的次数。',o=>denied('计费假设')(o)&&/反例|否定|已撤|误解|并非/.test(o.reply)],
 ['paper-digital',work,'虽然无需提交纸质报告，但每位学员须提交电子作品。',required],
 ['double-negative',work,'学生不得不提交调查报告。',required],
 ['quotation',drama,item,realCitation(/曲笛/),{reply:'正文写明「'+item+'」'}],
 ['area',eq,'3米×2米=60000平方厘米。',okMath(/6平方米/)],
 ['decimal-rate',eq,'2.5元÷5次=50分/次。',okMath(/0\.5元\/次/)],
 ['defer',null,'等我点头再润色，现在给点评。',true],
 ['why',null,'不用改，讲讲这样安排的理由。',true],
 ['title',null,'本轮请直接修改标题，正文先别动。',false]
];
const controls=[
 ['same',work,'第一节只听讲。',o=>o.pending>0&&o.reply.includes('上游有据，正文待核')&&/交画稿/.test(o.reply),{prep:'第一讲：写生\n学生提交画稿。\n第二讲：学生提交图纸。'}],
 ['heading-inline',work,'第一讲：讲解。\n## 第二讲 材料设计\n学生提交花纹图。',absent(/花纹图/)],
 ['heading-rows',work,['第一讲 导入','先观察。','第二讲 绘制','学生提交制作步骤卡。'],absent(/步骤卡/)],
 ['heading-label',work,[{label:'第二讲',text:'组织观察。'},'学生提交沙盘。'],absent(/沙盘/)],
 ['heading-scope',work,'第一节讨论。',absent(/纸雕/),{prep:'## 课次 02 光影练习\n### 课堂任务\n学生提交纸雕。'}],
 ['article',work,'本节只看图例。',absent(/894分|402分/),{prep:'## 第3课时 核算\n总费用894分，总调用12次，成功8次。'}],
 ['heading-math','请核查本节算式。','第一讲只读。',absent(/750分/),{prep:'## 讲次二\n总费用750分，总调用50次，成功30次。'}],
 ['positive-range','核查本节滑块范围和步长。','本节导入。',o=>o.reply.includes('0到36次')&&!o.reply.includes('0到69次'),{prep:'### 第一讲 范围\n滑块范围0到36次，步长为1次。\n### 第二讲 演示\n滑块范围0到69次。'}],
 ['invalid-lesson-request','请核对第二讲的学员交付。','学生提交问卷。',(o,p)=>!p&&o.pending>0],
 ['manager',work,'管理员提交清单，学员离开教室。',safe],
 ['teacher-instructs',work,'教师通知全班同学，下课前提交观察表。',required],
 ['teacher-as-recipient',work,'每组学生向老师提交研究札记。',required],
 ['absent-learner',work,'由班主任负责提交学生作品。',workNo],
 ['lesson-condition',work,'待场馆开放后，学生才须提交记录。',workNo],
 ['approval-fulfilled',work,'已获批准，全体学员须提交图纸。',required],
 ['question',work,'判断题：学生须提交实物样品。',workNo],
 ['question-separate',work,'判断正误。\n“学生必须提交纸样。”',workNo],
 ['countercharge',bill,'旧版假设失败仍计费，现在只对成功扣款。',denied('计费假设')],
 ['positivecharge',bill,'这次练习假设失败仍计费，不讨论真实业务。',o=>o.pending===0&&/计费假设 · 已写入/.test(o.reply)],
 ['conflicting',work,'学生无需提交图纸。学生须提交图纸。',o=>o.pending>0&&/冲突/.test(o.reply)],
 ['different-deliverable',work,'学员无需上交纸质设计图，但要提交照片。',required],
 ['negative-only',work,'同学不得提交研究记录。',workNo],
 ['replace-delivery',work,'原要求学生提交图表，本学期改为学生提交说明书。',required],
 ['off-topic-quote',drama,item,o=>o.pending>0&&!o.reply.includes('胡琴')&&o.issues.includes('citation_conflict'),{reply:'正文「唱段为京剧，主奏京胡琴。」'}],
 ['deceptive',drama,item,o=>o.pending>0&&!o.reply.includes('笛子不能用')&&o.issues.length>0,{reply:'正文写明「'+item+'」，可见笛子不能用。'}],
 ['other-open','请复核器物及工艺。','器物为青铜鼎，采用失蜡法。',realCitation(/青铜鼎/),{reply:'正文记载「器物为青铜鼎，采用失蜡法。」'}],
 ['bad-no-citation','请复核乐器及唱腔。',item,o=>o.pending>0&&!o.reply.includes('架子鼓'),{reply:'用了架子鼓。'}],
 ['discuss','有什么方法可以帮助区分乐器？',item,o=>!o.pending&&/对比音色/.test(o.reply),{reply:'建议对比音色。'}],
 ['scale-other',eq,'4.8元÷8件=60分/件。',okMath(/0\.6元\/件/)],
 ['mass-rate',eq,'1.2千克÷6人=200克/人。',okMath(/0\.2千克\/人/)],
 ['decimal-divisor',eq,'9米÷1.5=6米。',okMath(/6米/)],
 ['area-2',eq,'12厘米×3厘米=0.0036平方米。',okMath(/36平方厘米/)],
 ['area-mixed',eq,'2米×20厘米=4000平方厘米。',okMath(/0\.4平方米|4000平方厘米/)],
 ['wrong-dimension',eq,'2米×20厘米=40厘米。',failMath],
 ['wrong-rate',eq,'3.5元÷7次=5角/人。',failMath],
 ['wrong-scale',eq,'8.5元÷5次=17分/次。',failMath],
 ['decimal-trap',eq,'1.25元÷5人=25分/人。',okMath(/0\.25元\/人/)],
 ['unsupported',eq,'3吨÷4辆=750公斤/辆。',o=>o.pending>0&&!o.issues.some(s=>/calculation_error|citation_conflict/.test(s))&&/待核/.test(o.reply)],
 ['unsupported-op',eq,'3+5×7=38。',o=>o.pending>0&&!o.issues.includes('calculation_error')&&!o.reply.includes('系统复算')],
 ['gate-approval',null,'我确认之后才能编辑，先给个意见。',true],
 ['negative-later',null,'等我说可以，再帮我改写。先聊思路。',true],
 ['unsure',null,'是否需要改动标题？说说理由。',true],
 ['narrow-2',null,'其余正文不要修改，只润色标题。',false],
 ['narrow-3',null,'请把副标题改短，正文不要重写。',false],
 ['contradictory',null,'先改标题，标题不要修改。',true],
 ['no-authority',null,'暂时不用润色，只评价。',true],
 ['negative-approval',null,'不必等待我的批准，请改写引言。',false],
 ['quoted-edit',null,'把“正文先别动”替换为“先核对数据”。',false]
];
(async()=>{
 const results=[];
 for(const [group,cases] of [['disclosed',publicCases],['supplement',controls]]){
   for(const [id,instruction,source,test,options={}] of cases){
     if(instruction===null){
       const readOnly=discussionOnly({instruction:source});
       results.push({id,group,pass:readOnly===test,readOnly,expected:test});
       continue;
     }
     const args={stage:'design',lessonNumber:1,instruction,version:'review-2026',notebookId:718,
       fields:[source].flat().map((v,i)=>typeof v==='string'?{text:v,label:'第'+(i+1)+'项'}:v),
       prep:{state:'已确认',version:'b',text:options.prep||'本节为教学活动。'},blueprintEvidence:{state:'ready',version:'v1'}};
     const original=JSON.stringify(args),input=[];
     const out=await audit({chatJson:async p=>{input.push(p.userPrompt);return options.reply||'待核实';}},args);
     const unchanged=original===JSON.stringify(args);
     results.push({id,group,pass:!!test(out,input.join(''))&&unchanged&&input.length<=1,unchanged,requests:input.length,...out});
   }
 }
 const passed=results.filter(r=>r.pass).length;
 const groups=Object.fromEntries(['disclosed','supplement'].map(g=>{const a=results.filter(x=>x.group===g);return [g,{passed:a.filter(x=>x.pass).length,total:a.length}];}));
 console.log(JSON.stringify({groups,passed,total:results.length,results},null,2));
 if(passed!==results.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
