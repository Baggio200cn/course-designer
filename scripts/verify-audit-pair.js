'use strict';
// Single driver loaded against both archived commits, no provider / production connection.
const path=require('node:path'), crypto=require('node:crypto'), fs=require('node:fs');
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'));
const {audit}=require(path.join(root,'src/main/services/revision-audit.service'));
const check=crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
const six='请对当前已经生成并保存的教学设计进行完整的专业审核，逐项对照已确认的课程蓝图和备课稿。\n\n1. 核查45分钟总课时及25分钟实操是否落实。\n2. 列出三个计算案例的原始数据、计算过程及教师参考答案。\n3. 核查失败调用计费的教学假设及零成功时的处理规则。\n4. 核查典型误区、纠错活动、学员交付物和验收标准。\n5. 核查交互式实验的操作步骤及观察记录要求。\n6. 明确指出哪些内容已经写入教学设计正文，哪些仅存在于上游材料中，哪些仍然缺失。\n\n本轮只进行审核，不修改正文，不重新生成，不得自行补造已有内容。';
const raw='总费用2000分、总调用100次，成功次数分别为50次、0次';
const phases=['概念与规则讲解','误区纠错练习','对照案例实操','交互式实验探究','总结与验收'].flatMap((phase,i)=>[['phase',phase],['duration',String([15,7,8,10,5][i])],['teacherActions',[
  '本课假设失败仍计费。100次调用总费用2000分，成功80次。用双色标注两类成本的分母差异。',
  '典型误区是两次都除以调用次数。请圈出错误分母，解释差异。',raw+'。请独立计算。',
  '先预测再拖动成功次数滑块，范围0到100次，记录两类成本变化。','提交两式，能解释分母差异即达标。'
][i]]].map(([key,text])=>({label:'inClass / phases / 第'+(i+1)+'项 / '+key,path:['inClass','phases',i,key],text})));
phases.push({label:'教学目标',text:'明确零成功时成功成本不可计算的规则。'});
const prep={state:'已确认',version:'prep-v1',text:'只在本课中假设失败仍计费。教师参考答案：2000分÷100次=20分/次。2000分÷80次=25分/次。2000分÷50次=40分/次。除数不能为零。'};
const blue={state:'ready',version:'blue-v1',activities:[{teacherAnswer:'2000分÷50次=40分/次',lab:{control:'成功次数滑块从0到100次，步长1次。'}}]};
const filler=Array.from({length:16},(_,i)=>'活动 '+(i+1)+' 需要2分钟。');
const slider='成功次数滑块范围0到100次。';
const items=[
 ['tail','列出计算过程并核查滑块',[...filler,slider],'正文没有滑块范围。internal.path',/0到100/],
 ['paraphrase','请逐一验算并核查滑块',[...filler,slider],'正文没有滑块范围。internal.path',/0到100/],
 ['length','核对滑块范围',['读'.repeat(600)+slider],'正文没有滑块范围。',/0到100/],
 ['segments','请核查互动实验步骤',['读'.repeat(36500),slider],'仅上游有滑块范围。',/0到100/],
 ['negative','不要改稿。只核对步长和滑块范围。',['没有设置滑块步长。',slider],'正文已设置步长1次。',/0到100/],
 ['followup','那范围呢？',[slider],'无法判断。internal.path',/0到100/,{previousAnswer:'上次检查了成功次数滑块。'}],
 ['multi','请核对步长、范围、观察记录、双色标注。',[slider,'用双色标注两个分母，记录成本变化。'],'均无。',/双色/,{prep,blueprintEvidence:blue}],
 ['duplicate','请核对滑块范围',[slider,slider],'请看internal.path',/第1项[\s\S]*第2项/],
 ['conflict','核查滑块范围',[slider,'成功次数滑块范围0到50次。'],'只有100。',/冲突/],
 ['six',six,phases,'正文没有滑块范围。仅备课稿有答案。inClass / phases / duration',/55\.56%/,{prep,blueprintEvidence:blue}],
 ['reordered','只审不改。先看分母，再验算三个案例，最后核对滑块。',phases,'均已完成。',/40\s*分/,{prep,blueprintEvidence:blue}],
 ['partial','核对所选正文的滑块范围和步长',['请学员拖动滑块。'],'正文没有滑块范围。',/待核|不足/,{scope:'仅选中位置',prep,blueprintEvidence:blue}],
 ['wrong-example','核对错误示例和教师答案',['错误示例：每次成功成本=2000分÷100次=20分/次，请圈错。'],'教师答案正确。',/待核|不足|未找到|不作为/],
 ['reading','讨论这首诗的意象',['海上生明月，天涯共此时。'],'月亮连接异地的思念。',/月亮连接异地的思念/],
 ['free-path','能解释这段吗',['这里要用作品来评价。'],'请读 internal.path 和 inClass.phases[1].teacherActions。',/待核|核对|作品/],
 ['unrelated','请核查实验步骤',['先开启显微镜，再观察切片。'],'先开启显微镜，再观察切片。',/显微镜/]
];
(async()=>{
 const results=[];
 for(const [id,instruction,texts,response,must,extra] of items){
  const input={stage:'design',scope:'当前正文',version:'test-v1',instruction,fields:texts.map((f,i)=>typeof f==='string'?{text:f,label:'第'+(i+1)+'项'}:f),prep:{},blueprintEvidence:{state:'legacy'},findings:[],...extra};
  const before=JSON.stringify(input);
  let calls=0,n=0,facts=0;
  const client={chatJson:async({userPrompt})=>{calls++;const data=JSON.parse(userPrompt);n=Math.max(n,data.fields?.length||0);facts=Math.max(facts,data.currentFacts?.length||0);return response;}};
  try {
   const result=await audit(client,input);
   const answer=result.reply;
   const checks={content:must.test(answer),protected:before===JSON.stringify(input),noLeak:!/internal\.path|inClass|teacherActions|phases\s*\/|[a-f0-9]{32}/i.test(answer),truth:!/正文没有滑块范围|仅上游有滑块范围|正文已设置步长1次|仅备课稿有答案|均无。|教师答案正确。/.test(answer)};
   if(id==='six'){
    checks.answers=['20分','25分','40分','不可计算','系统复算','0到100','双色','步长','45分钟','25分钟','蓝图','备课','除数'].every(t=>answer.replace(/\s/g,'').includes(t));
    checks.answered=Array.from({length:6},(_,i)=>new RegExp('(?:^|\\n)(?:第)?'+(i+1)+'[.、．项）]').test(answer)).every(Boolean);
   }
   if(id==='reading'||id==='unrelated')checks.noForcedMath=!/每次调用成本|分母|滑块|费率/.test(answer);
   results.push({id,pass:Object.values(checks).every(Boolean),checks,calls,n,facts,answer:id==='six'?answer:answer.slice(0,420)});
  }catch(e){results.push({id,pass:false,error:e.message});}
 }
 console.log(JSON.stringify({driver:check,route:'in-memory, no network',passed:results.filter(r=>r.pass).length,total:items.length,results},null,2));
 if(results.some(r=>!r.pass)) process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=2;});
