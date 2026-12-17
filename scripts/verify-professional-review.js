'use strict';
// Same concrete output criteria on both versions. No external model, network or user data.
const {resolve}=require('node:path');
const root=resolve(process.argv[2]||resolve(__dirname,'..'));
const req=f=>require(resolve(root,'src/main/services',f));
const {audit}=req('revision-audit.service');
const {resolveEdit}=require(resolve(root,'src/shared/teacher-turn-policy'));
const cases=[];
const register=(id,group,expected,request,model,evaluate)=>cases.push({id,group,expected,request,model,evaluate});
const done=o=>o.pending===0&&!o.issues.includes('citation_conflict')&&!!o.checks?.some(c=>c.results.some(f=>f.refs?.length&&f.source?.includes('current')));
const issue=o=>o.pending>0&&o.issues.includes('citation_conflict');
const quiet=o=>o.pending>0&&!o.reply.includes('学员交付 · 已写入');
function sample(id,g,positive,text,q,model,test) {
  register(id,g,positive?'confirm':'flag',{instruction:q,fields:[{label:'活动要求',text}]},model,test||(positive?done:quiet));
}
for(const [id,text,ok] of [
  ['operator','由实习指导员提交样件，学生只需旁观。',false],
  ['passive','样件由教研员上交，全班观摩。',false],
  ['didactic','老师演示提交过程，学生不承担提交任务。',false],
  ['postponed','课代表提交实验登记单的安排已撤销。',false],
  ['directive','学员必须上交一幅风景写生。此项规定已废止。',false],
  ['permission','本节允许学生按意愿提交自己的练笔。',false],
  ['later','学员在获得场地许可后必须交付测量数据，场地暂未开放。',false],
  ['waiver','全组无须交纸质报告，但每组必须交付数字样片。',true],
  ['recipient','由各组向指导教师提交样件和检测记录。',true],
  ['learner','每名学员均须交回标有误差的记录表。',true],
  ['learner-after','教师展示校样，随后每个学生都要提交自制样册。',true],
  ['learner-negative','不用教师代交，学生须提交个人观察日志。',true],
  ['specific','先看老师展示，学生不必提交草图，须提交自己缝制的布袋。',true],
])sample(id,'actor',ok,text,'核对学员交付物。','材料满足全部要求。',ok?o=>done(o)&&o.reply.includes('学员交付 · 已写入'):quiet);

for(const [id,source,q,correct,wrong] of [
 ['pottery','坯料为陶土，烧制方式为氧化烧。','坯料和烧制方式','烧制方式是氧化烧，坯料是陶土。','坯料是瓷泥，烧制方式为还原烧。'],
 ['fields','工具：毛笔。纸张：宣纸。','工具、纸张','工具为毛笔，纸张为宣纸。','纸张是铜版纸，工具是钢笔。'],
 ['literature','意象是明月，情感为思乡。','意象及情感','正文中意象为明月，情感为思乡。','意象是杜鹃，情感为惜春。'],
 ['process','原料选用棉线，工序采用平织。','原料和工序','原料为棉线，工序是平织。','原料为麻绳，工序是斜织。'],
 ['music','剧种为昆曲，伴奏乐器为曲笛。','剧种与伴奏乐器','剧种为昆曲，伴奏乐器为曲笛。','剧种为越剧，伴奏乐器为二胡。'],
 ['compound','画种是水彩画。表现手法是湿画法。','画种和表现手法','画种是水彩画。表现手法是湿画法。','画种是油画。表现手法是厚涂法。'],
]){
 const check='请核对'+q+'。';
 sample(id+'-support','open',true,source,check,correct,o=>done(o)&&o.checks[0].results.length===2&&o.checks[0].results.every(r=>r.satisfied&&r.refs.length));
 sample(id+'-wrong','open',false,source,check,wrong,o=>issue(o)&&o.pending===2&&!o.reply.includes(wrong));
}
for(const [id,text] of [
 ['conditional','若试用申请通过，工具为钢笔。'],
 ['withheld','工具为钢笔。该要求已取消。'],
 ['history','原版工具为钢笔。'],
 ['reported','判断题。工具为钢笔。'],
 ['scope-change','第2节：工具为钢笔。\n第1节：工具待核。'],
 ['quoted','有人误以为工具为钢笔。'],
 ['multiple','工具为钢笔，工具为铅笔。']
])sample(id,'open',false,text,'请核对工具。','工具为钢笔。',o=>o.pending>0&&!o.reply.includes('明确表述相符'));
sample('keep-discussion','open',true,'本节观察叶脉。','如何鼓励学生主动发言？','可以先让学生描述自己的观察。',o=>o.reply==='可以先让学生描述自己的观察。'&&!o.pending);
for(const [id,formula,correct] of [
 ['currency','4元5角＋5角=5元',true],
 ['add','1.2千克+300克=1500克',true],['bad-add','1.2千克+300克=1200克',false],
 ['minus','2米−20厘米=180厘米',true],['bad-minus','2米-20厘米=198厘米',false],
 ['minutes','1小时+15分钟=75分钟',true],['mixed','1米+1千克=2米',false],
 ['decimal','1.2元÷3人=40分/人',true],['rate','3.2元÷4人=80分/次',false],
 ['correct-ratio','1千米÷250米=4',true],['scale','9米×10厘米=9000平方厘米',true],
 ['scale-error','9米×10厘米=90平方厘米',false],
 ['simple','1.5+2.75=4.25',true],['division','6÷0=6',false],
 ['eq-zero','0.3-0.2=0.1',true],['unknown','9包+2袋=11包',null],
 ['partial-equation','3元÷3次=1元/次，2米+5厘米=5米。',false],
 ['quantity-error','25元÷5次=500角/次',false],
 ['area','300厘米×2米=6平方米',true]
]){
 const check=correct===null?o=>o.pending>0&&!o.reply.includes('算式 · 已写入'):
  correct?o=>!o.pending&&!o.issues.includes('calculation_error')&&o.reply.includes('系统复算'):
    o=>o.pending>0&&o.issues.includes('calculation_error')&&!o.reply.includes('算式 · 已写入');
 sample(id,'quantities',!!correct,'算式：'+formula+'。','核对并验算算式。','没有问题。',check);
}
const phases=(arr,activity)=>arr.flatMap(([phase,n],i)=>Object.entries({phase,duration:n+'分钟',...(i===1&&activity?{studentActions:activity}:{})}).map(([k,text])=>({path:['inClass','phases',i,k],label:'第'+(i+1)+'项',text})));
const blue={state:'ready',version:'blue-45',lessonNumber:1,minutes:45,activities:[{kind:'explain',minutes:15},{kind:'practice',minutes:25},{kind:'review',minutes:5}]};
for(const [id,times,detail,mode] of [
 ['right',[['导入',15],['课堂练习',25],['复核',5]],'',1],
 ['practice-loss',[['讲解',20],['课堂练习',20],['复核',5]],'',-1],
 ['total-loss',[['讲解',12],['实操',25],['复核',5]],'',-1],
 ['watch-only',[['讲解',15],['实操练习',25],['复核',5]],'全程仅观看教师演示，不动手。',0],
 ['name-ambiguous',[['导入',15],['实验原理讲授',25],['复核',5]],'',0],
 ['real-actions',[['导入',15],['任务闯关',25],['复核',5]],'学生独立测量三组数据并填表。',1],
 ['invalid',[['讲解',15],['实操',0],['复核',30]],'',0]
]){
 register(id,'minutes',mode===1?'confirm':'flag',{fields:phases(times,detail),instruction:'核查教学设计的总课时和实操时间是否与已确认蓝图一致。',blueprintEvidence:blue},'课时全部吻合。',
 o=>mode===1?o.pending===0&&o.reply.includes('55.56%')&&/蓝图.{0,22}45分钟/.test(o.reply):
 mode===-1?o.pending>0&&o.issues.includes('calculation_error')&&/冲突|相差|偏差/.test(o.reply):
 o.pending>0&&!o.reply.includes('55.56%'));
}
for(const [id,phrase,eligible] of [
 ['ask-only','请审核这节课有无遗漏，给出理由。',false],['postpone','在我同意之前先不要动稿子。',false],
 ['suggest','我只想知道这节课哪些地方值得修改。',false],['ask-math','请复算第二段的算式是否正确。',false],
 ['neutral','能否解释为什么要调整这个活动？',false],['narrow','请只改第二段，第一段保留。',true],
 ['positive','调整讲解顺序，保留已有公式。',true],['modify','核对数据后按原要求补齐教师参考答案。',true],
 ['clarify','你觉得是不是应该删掉练习？',false],['hold','我还没同意修改，先评审。',false],
 ['local-allowed','先不改标题，只改第二段。',true],['no-edit','这里只核算，不起草。',false]
]) register(id,'intent',eligible?'confirm':'flag',{instruction:phrase},null,p=>p.readOnly===!eligible);
async function execute(){
 const results=[];
 for(const t of cases){
   const input={stage:'design',notebookId:84,lessonNumber:1,version:'v1',prep:{state:'未取得已确认的备课正文'},blueprintEvidence:{state:'legacy'},...t.request};
   const before=JSON.stringify(input);let calls=0;
   const out=t.model===null?resolveEdit(input.instruction):await audit({chatJson:async()=>{calls++;return t.model;}},input);
   const unchanged=before===JSON.stringify(input);
   results.push({id:t.id,group:t.group,expected:t.expected,unchanged,calls,pass:unchanged&&calls<=1&&!!t.evaluate(out),answer:out.reply,issues:out.issues,pending:out.pending,allowed:out.allowed,readOnly:out.readOnly});
 }
 return {passed:results.filter(x=>x.pass).length,total:results.length,results};
}
module.exports={execute};
if(require.main===module)execute().then(r=>{console.log(JSON.stringify(r,null,2));if(r.passed!==r.total)process.exitCode=1}).catch(e=>{console.error(e);process.exitCode=2});
