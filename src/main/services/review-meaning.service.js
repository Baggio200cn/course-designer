'use strict';
// Deterministic checks for the applicability of an assertion. Evidence retrieval is
// intentionally separate. A mention only becomes support after all gates agree.
const teaching=/教师|老师|讲师|助教|辅导员|任课人|教研组/;
const learning=/学生|学员|学习者|同学|考生|小组|全班|组员|参与者|每人|每组|组长|组内成员|各组|参训者|受训者/;
const external=/[\u4e00-\u9fff]{0,4}(?:主任|教练|评委|家长|[\u4e00-\u9fff]{0,6}(?:指导|组织|辅导|督导|教研|管理|后勤|审查|记录|技术|实验|培训)员|工作人员|负责人|技术员|教务员|校长|考官|志愿者|观察员|讲解员|协调员|家委会)|学校|教务处|教务部门|班主任/;
const actors=new RegExp(teaching.source+'|'+learning.source+'|'+external.source,'g');
const cancellation=/(?:取消|作废|撤回|废止|撤销|不再(?:沿用|保留|采用|要求|使用)|删除|改为|替换为|变更为|无效|停止使用)/;
const historic=/原(?:来|本|版|先|稿|有方案|方案|计划|设计|版本|要求)|旧(?:版|稿|要求|方案)|上(?:次|一版|学期|一稿|个版本|一轮)|过去|以往|早先|此前|曾经|修订前|调整前/;
const current=/现(?:在|已|行|改|在改|方案)|本(?:次|轮|学期|稿|版)|新(?:版|稿|课|要求|方案)|修订后|调整后|最终|改[为成]|替换为|变更为|保留|继续沿用|仍然沿用|恢复/;
const counter=/错误(?:示例|说法|答案|算式|理解|计算示例|写法|结论)|不正确|说法有误|反例|错例|错解|误将|误解为|误以为|误认为|错误地?认为|误读为|错把|谣传|常见误解|(?:表述|观点|做法|结论|说法)(?:不成立|已过时|是错的)|不可作为依据/;
const testFrame=/(?:正误|[对错]错[题项]|判断题|选择题|是非题|改错题|辨析题|假设下列|辨别下列|判断(?:下列|以下|这段|这句|说法|是否)|是否(?:为真|属实|正确)|(?:正确|错误)的(?:一项|选项|说法)|请(?:选择|辨析))|^\s*[(（]?[A-D][.、）)]/;
const unresolvedCondition=/(?:如果|假如|假使|倘若|一旦|待.{1,12}(?:批准|审核|启用|通过|同意|获批|开放|完成|确认)|(?:经|须经).{0,10}(?:同意|批准|通过|许可|获批)(?:后|方)|尚(?:未|待)|[若如].{1,14}(?:才|则|获批|允许)|(?:^|[，,；;])(?:若|如)(?!果然).{1,22}(?:批准|许可|同意|生效|通过|达标|开放|确定|成功|成立|获准|完成)[，,；;]|(?:条件|前提)(?:是|为)|仅在|只有|(?:获批|同意|批准|允许|许可|通过)(?:后|了)?(?:才|才能|方可))/;
const paused=/(?:暂(?:时)?不|暂缓|暂停|暂未|先不|尚未|现阶段不|目前不|还不)(?:布置|采用|要求|安排|实施|执行|生效|适用|提交)/;
// Model permissions separately from duties. A condition can occur on either
// side of the action, but cannot propagate into an unrelated next activity.
const gated=/(?:等待|待|须经|需经|经由|经).{0,16}(?:核准|审批|批准|同意|许可|授权|开放|通过|获批|获准)|(?:获准|获批|批准|许可|通过|授权|同意|批复)(?:之?后|才|方)/;
const inactive=/(?:尚?未|还没(?:有)?|没有|暂未|未能|并未)(?:正式|得到|获得|被|予以)?(?:核准|批准|授权|同意|许可|通过|获批|获准|生效|启动|启用|开放|满足|达成|落实)|(?:尚待|待定|有待|等待|仍待)(?:批准|批复|审批|确认|核准|授权|开放)|(?:条件|前提).{0,8}不(?:具备|成立|满足)/;
const referent=/^(?:本|该|此|上述|以上|这|其)(?:个|一|一项|项|条)?(?:要求|规定|安排|任务|义务|条件|前提|作业|申请|活动|提交|计划|方案|约定)/;
function deliveryFrame(left,right){
  // Bound both sides at another independent action, not merely a comma.
  const prior=left.split(/(?:提交|上交|交付|交回)[^，,；;]*(?:，|,|；|;)/).at(-1);
  const following=right.split(/[；;]|[，,](?=.{0,12}(?:须|必须|应当|可|要)?(?:提交|上交|交付|交回))/)[0];
  const before=normalModality(prior);
  if(inactive.test(before)||inactive.test(following)||/前提(?:是|为)|条件是|仅当|须经/.test(following)||
      gated.test(before)&&!/(?:已经?|现已)(?:正式)?(?:获准|获批|通过|批准|获得许可|获得批准)/.test(before))return 'conditional';
  const clause=before.split(/[，,；;]/).at(-1);
  const modality=[...clause.matchAll(/无须|无需|禁止|不得|不必|不许|不能|不准|不得不|必须|需要|应当|务必|须|方可|才可|可(?:以)?|允许|准许|有权|自愿|选做|自选|鼓励|建议|有机会/g)].at(-1);
  if(modality&&/方可|才可|^可|允许|准许|有权|自愿|选做|自选|鼓励|建议|有机会/.test(modality[0])&&
      !/(?:不可|不可不|不可以|不允许|不准许|不建议)$/.test(clause))return 'permission';
  if(/^(?:.{0,16})?(?:为选做|任选|完全自愿|自愿参加|是否.{0,6}由.{0,6}自定|可交可不交|可自行决定)/.test(following))return 'permission';
}
const normalModality=s=>s.replace(/不得不|不能不|不可不|非得|必须得/g,'必须');
const negative=/(?:尚未|还未|未(?:曾|能|明确|写入|使用|标注|给出|安排|设置|包含|列出|提供|要求|体现|规定|确定|提交|填写|实施|记录|执行|展示|发现|覆盖|落实|完成|采用)|没有(?!成功)|并非|不是|取消|作废|撤销|撤回|删除|删去|不再|勿|禁止|免于|无需|无须|不(?:承担|负责|参与|应|可要求|要|必|用|需|能(?!(?:为|作|计算|核算))|得|允许|安排|采用|认可|提供|要求|设置|使用|作要求|给出|填写|计费|做|提交|上交|交付|记录|包含|作为|属于|用作|建议|标注|展示|适用|执行|开设))/;
const tentative=/是否|要不要|可否|能否|假如|或许|可能|待(?:定|补|审|完善|确认|核|商议|决定)|[？?]|备选|酌情|可选|建议|如有需要|如果|自愿|可以自行|不作(?:硬性)?要求|视情况|打算|考虑|拟采用|尚待|供讨论|仅供参考/;
const roleSensitive=new Set(['学员交付','验收标准']);
const skill=/实验|探究|仿真|滑块|滑杆|控件|模拟|变量|试剂|仪器|测量|装置|样本|样品|切片|测定|显微镜|参数|传感器|对照组/;
const chunks=text=>[...text.matchAll(/[^，,；;。！？!?\n]+[，,；;。！？!?]?/g)];
function timeState(text) {
  let mode='active';
  for(const m of text.matchAll(new RegExp(historic.source+'|'+current.source,'g'))){
    mode=historic.test(m[0])?'past':'active';
  }
  return mode;
}
function actorOf(text,location) {
  // Resolve the agent of the action, not its addressee ('学生向老师提交').
  // Staff/parents etc. are not learners and a later clause cannot grant a role.
  const direct=text.replace(/(?:向|交给|给|面向|为|替|递给|发给|报给|代表)(?:(?:任课|带队|全体|本班|指导|班级))?(?:老师|教师|学生|学员|同学|家长|学校|教研组|班主任|评委)/gu,'');
  const last=[...direct.matchAll(actors)].at(-1);
  if(last)return teaching.test(last[0])?'teacher':external.test(last[0])?'thirdParty':'student';
  if(/学员活动|学生活动|学员交付|评分标准|课堂评价|验收要求|评价要求/.test(location))return 'student';
  if(/教师活动/.test(location))return 'teacher';
  return 'unknown';
}
function targetOf(f,match){
  // Scope a negative by what is being waived. A generic waiver can conflict with
  // any positive claim. Distinct formats/objects do not negate one another.
  const right=f.quote.slice(match.index+match[0].length).split(/[、，,。；;！？?!\n]|然后|并且|同时|必须|以及|而是|并|即可|供|提交|上交/)[0];
  const object=right.replace(/^(?:一份|每人一份|该份|本人|自己的|本组的|一件|各自的?|完整的|电子版的|纸质版的|[：:])+/,'').replace(/[“”「」‘’]/g,'').trim();
  if(!object||/^(?:全部)?(?:任何|所有|其他|各类|一切)?(?:材料|内容|东西|作业|物|任务|要求|交付物)?$/.test(object))return '';
  return object;
}
function sameSubject(a,b){
  if(!a.object||!b.object)return true;
  const normalize=t=>t.replace(/纸本|纸质版?|打印版/g,'纸质').replace(/线上|电子版?|数字版/g,'电子').replace(/的/g,'');
  const x=normalize(a.object),y=normalize(b.object);
  if(x.includes(y)||y.includes(x))return true;
  if(/^纸质/.test(x)&&/^电子/.test(y)||/^纸质/.test(y)&&/^电子/.test(x))return false;
  return x.slice(-2)===y.slice(-2);
}
function frameOf(text,at,topic){
  // Separate cited/quoted propositions, future gates, and effective instructions.
  // A contrast can start a fresh assertion. Never inherit a mistaken premise
  // into the correction following it.
  const left=text.slice(0,at);
  const reset=[...left.matchAll(/(?:但(?:是)?|然而|实际(?:上)?|事实上|其实|相反|现阶段|本次|改为|应为|而是|正确(?:的做法|答案|说法)?(?:是|为|[：:]))/g)].at(-1);
  const prefix=left.slice(reset?reset.index+reset[0].length:0);
  if(!['纠错活动','典型误区'].includes(topic)){
    if(testFrame.test(prefix)||testFrame.test(text.slice(at)))return 'question';
    if(counter.test(prefix))return 'counterexample';
  }
  if(topic==='学员交付'){
    const mode=deliveryFrame(prefix,text.slice(at));
    if(mode)return mode;
  }
  if(roleSensitive.has(topic)||topic==='计费假设'){
    if(unresolvedCondition.test(prefix)||paused.test(prefix)||paused.test(text.slice(at)))return 'tentative';
  }
}
function validity(text) {
  if(counter.test(text))return 'counterexample';
  if(testFrame.test(text))return 'question';
  if(unresolvedCondition.test(text)||paused.test(text))return 'tentative';
  if(timeState(text)==='past'||cancellation.test(text)&&!/(?:改为|替换为|变更为).+\d/.test(text))return 'superseded';
  if(tentative.test(text))return 'tentative';
  return 'active';
}
// Follow only an explicit reference within one verified field. Do not let
// classroom questions, cancellations or conditions cross field boundaries.
function applicability(index,f,i,topic=''){
  if(!index.verify(f))return {status:'unknown'};
  const at=i??index.fragments.indexOf(f);
  const sibling=other=>other&&other.key===f.key&&index.verify(other)?other:null;
  const prior=sibling(index.fragments[at-1]), next=sibling(index.fragments[at+1]);
  if(prior&&testFrame.test(prior.quote)&&!/(?:答案|现行要求|本次要求|任务要求)[：:]/.test(f.quote))
    return {status:'question',context:prior};
  if(next){
    const ref=next.quote.replace(/^\s+/u,'');
    if(referent.test(ref)){
      const predicate=ref.replace(referent,'').split(/[，,；;]/)[0];
      if(cancellation.test(predicate))return {status:'superseded',context:next};
      if(inactive.test(ref)||paused.test(ref))return {status:'conditional',context:next};
    }
    if(/^(?:(?:现已|本次|这项|此项|该项|以上要求)(?:已经?|现已)?)(?:取消|撤销|作废|不再采用|废止)/.test(ref))return {status:'superseded',context:next};
  }
  if(!topic)return {status:validity(f.quote)};
  return {status:'active'};
}
function classify(f,topic,match) {
  const text=f.quote,at=match.index,end=at+match[0].length;
  const clauses=chunks(text);
  const i=clauses.findIndex(x=>x.index<=at&&x.index+x[0].length>at);
  if(i<0)return 'unknown';
  const clause=clauses[i][0];
  const since=clauses[i].index;
  const prefix=text.slice(0,at);
  const local=normalModality(prefix.slice(since));
  const next=clauses[i+1]?.[0]||'';
  const tail=text.slice(end,Math.max(end,since+clause.length));
  const wide=text.slice(since,Math.max(end,since+clause.length));
  const frame=frameOf(text,at,topic);
  if(frame)return frame;
  if(f.role==='题干'&&roleSensitive.has(topic))return 'question';
  const wrong=counter.test(clause)||counter.test(next)&&/^(?:这|该|上|原|属|是|为|并|此)/.test(next);
  if(wrong&&!['纠错活动','典型误区'].includes(topic))return 'counterexample';
  if(f.role==='错误示例'&&!['纠错活动','典型误区'].includes(topic))return 'counterexample';
  if(timeState(prefix)==='past'||/(?:已(?:经)?|现已|予以|被)(?:取消|撤回|作废|撤销|废止|删除|终止)|作废|不再沿用/.test(tail))return 'superseded';
  if(cancellation.test(next)&&!/(?:另外|其他|另一个|同时)(?:取消|删除)/.test(next)&&
     (current.test(next)||/^(?:已|改为|取消|作废|删除|撤销|不再)/.test(next)))return 'superseded';
  const actor=roleSensitive.has(topic)?actorOf(prefix,f.location):undefined;
  if((actor==='teacher'||actor==='thirdParty')&&!/(?:要求|让|请|指导|组织|督促|安排)(?:其|大家)?$/.test(local))return actor;
  if(negative.test(local)||/(?:不|未|无|别|不会|免|免于|不予|不再|不能|不须)$/.test(local)||/^(?:[”’」"'）)]*)(?:已)?(?:为错误|有误|属于错|是错|被否定|不正确|无需|不予|不作为|不再|不成立|未落实)/.test(tail))return 'negative';
  if(tentative.test(wide)||/不作(?:硬性)?要求|可选|自愿/.test(next))return 'tentative';
  if(/^(?:[“「‘"'《]|引述|举例)/.test(clause)&&!/(?:采用|规定|本课|明确|假设|约定)/.test(text))return 'quoted';
  if(roleSensitive.has(topic)){
    if(actor==='unknown'&&!/达标|验收|通过标准|交付物|请|须|必须|应当|任务要求|任务单|要求/.test(prefix+f.location)&&!/达标|才算通过/.test(clause))return 'unknown';
    if(/(?:可以|可自行|可按需|可自由|自主选择|鼓励)/.test(local))return 'tentative';
    if(topic==='学员交付'&&/提交(?:给)?(?:按钮|资料审核|申请|课程计划|课件|审批|申请表)|点击.{0,6}提交/.test(clause))return 'other';
  }
  if(topic==='操作步骤'){
    const context=f.location+text;
    if(!skill.test(context)||!/拖动|调节|调整|操作|测量|按下|观察|旋转|改变|设置|移动|开启|记录|比较|实验/.test(text))return 'other';
    if(/^(?:预测|开启|操作步骤|操作流程)$/.test(match[0])&&!/先.{0,35}(?:再|然后|接着)|拖动|调节|旋转|调整|测量|按下|记录|观察/.test(text))return 'unknown';
  }
  if(topic==='观察记录'&&!/(?:实验|变化|观察|测量|测定|变量|数值|成本|结果|数据)/.test(text))return 'other';
  if(topic==='计费假设'&&/仅(?:为|对)?成功.{0,6}(?:计费|付费)|只(?:给|为|对)?成功.{0,6}(?:计费|付费)/.test(text))return 'negative';
  const rangeHead=clauses[i-1]?.[0]||'';
  if(topic==='滑块范围'&&(!/(?:滑块|滑杆|成功次数|范围|区间)/.test(clause)&&!/可调变量/.test(f.location)&&
       !(/滑块|滑杆/.test(rangeHead)&&/^(?:范围|从|由|可调|调节|设为|区间)/.test(clause))||
       /(?:时间|时长|分钟|学时|课时)/.test(clause)&&!/滑块|滑杆/.test(clause)))return 'other';
  return 'active';
}

// Inspect alternatives independently; the first mention can be a withdrawn example.
// Only the same original row may carry an implicit cancellation into the next sentence.
function assess(index,topic,needle,qualify) {
  const out=[];
  const global=new RegExp(needle.source,needle.flags.replace('g','')+'g');
  for(const [i,f] of index.fragments.entries()){
    if(!index.verify(f)||!qualify(f))continue;
    const mentions=Array.from(f.quote.matchAll(global));
    if(!mentions.length&&topic==='教师答案'&&f.role==='参考答案'&&/\d+\s*(?:分|元)?\s*÷/.test(f.quote)){
      mentions.push({index:0,0:f.quote});
    }
    const applicabilityOfField=applicability(index,f,i,topic);
    for(const match of mentions){
      let status=classify(f,topic,match);
      if(status==='other')continue;
      let context;
      if(status==='active'&&applicabilityOfField.status!=='active'){
        status=applicabilityOfField.status;context=applicabilityOfField.context;
      }
      out.push({f,status,context,mention:match[0],at:match.index,object:topic==='学员交付'?targetOf(f,match):undefined});
    }
  }
  return out;
}
module.exports={assess,validity,timeState,actorOf,sameSubject,applicability};
