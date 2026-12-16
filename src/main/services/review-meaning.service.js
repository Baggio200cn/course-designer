'use strict';
// Deterministic checks for the applicability of an assertion. Evidence retrieval is
// intentionally separate. A mention only becomes support after all gates agree.
const teaching=/教师|老师|讲师|助教|辅导员|任课人|教研组/;
const learning=/学生|学员|学习者|同学|考生|小组|全班|组员|参与者|每人|每位|组长/;
const actors=new RegExp(teaching.source+'|'+learning.source,'g');
const cancellation=/(?:取消|作废|撤回|废止|撤销|不再(?:沿用|保留|采用|要求|使用)|删除|改为|替换为|变更为|无效|停止使用)/;
const historic=/原(?:来|本|先|稿|有方案|方案|计划|设计|版本|要求)|旧(?:版|稿|要求|方案)|上(?:次|一版|学期|一稿|个版本|一轮)|过去|以往|早先|此前|曾经|修订前|调整前/;
const current=/现(?:在|已|行|改|在改|方案)|本(?:次|轮|学期|稿|版)|新(?:版|稿|课|要求|方案)|修订后|调整后|最终|改[为成]|替换为|变更为|保留|继续沿用|仍然沿用|恢复/;
const counter=/错误(?:示例|说法|答案|算式|理解|计算示例|写法|结论)|不正确|说法有误|反例|错例|错解|误将|(?:表述|观点|做法|结论|说法)(?:不成立|已过时|是错的)|不可作为依据/;
const negative=/(?:尚未|还未|未(?:曾|能|明确|写入|使用|标注|给出|安排|设置|包含|列出|提供|要求|体现|规定|确定|提交|填写|实施|记录|执行|展示|发现|覆盖|落实|完成|采用)|没有(?!成功)|并非|不是|取消|作废|撤销|撤回|删除|删去|不再|勿|禁止|免于|无需|无须|不(?:应|可要求|要|必|用|需|能(?!(?:为|作|计算|核算))|得|允许|安排|采用|认可|提供|要求|设置|使用|作要求|给出|填写|计费|做|提交|上交|交付|记录|包含|作为|属于|用作|建议|标注|展示|适用|执行|开设))/;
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
  // A teacher may assign work to students. Only subjects before the verb count.
  const last=[...text.matchAll(actors)].at(-1);
  if(last)return teaching.test(last[0])?'teacher':'student';
  if(/学员活动|学员交付|评分标准|课堂评价|验收要求|评价要求/.test(location))return 'student';
  if(/教师活动/.test(location))return 'teacher';
  return 'unknown';
}
function validity(text) {
  if(counter.test(text))return 'counterexample';
  if(timeState(text)==='past'||cancellation.test(text)&&!/(?:改为|替换为|变更为).+\d/.test(text))return 'superseded';
  if(tentative.test(text))return 'tentative';
  return 'active';
}
function classify(f,topic,match) {
  const text=f.quote,at=match.index,end=at+match[0].length;
  const clauses=chunks(text);
  const i=clauses.findIndex(x=>x.index<=at&&x.index+x[0].length>at);
  if(i<0)return 'unknown';
  const clause=clauses[i][0];
  const since=clauses[i].index;
  const prefix=text.slice(0,at);
  const local=prefix.slice(since);
  const next=clauses[i+1]?.[0]||'';
  const tail=text.slice(end,Math.max(end,since+clause.length));
  const wide=text.slice(since,Math.max(end,since+clause.length));
  const wrong=counter.test(clause)||counter.test(next)&&/^(?:这|该|上|原|属|是|为|并|此)/.test(next);
  if(wrong&&!['纠错活动','典型误区'].includes(topic))return 'counterexample';
  if(f.role==='错误示例'&&!['纠错活动','典型误区'].includes(topic))return 'counterexample';
  if(timeState(prefix)==='past'||/已经?取消|作废|不再沿用|已废止/.test(tail))return 'superseded';
  if(cancellation.test(next)&&!/(?:另外|其他|另一个|同时)(?:取消|删除)/.test(next)&&
     (current.test(next)||/^(?:已|改为|取消|作废|删除|撤销|不再)/.test(next)))return 'superseded';
  const actor=roleSensitive.has(topic)?actorOf(prefix,f.location):undefined;
  if(actor==='teacher'&&!/(?:要求|让|请|指导|组织|督促|安排)(?:其|大家)?$/.test(local))return 'teacher';
  if(negative.test(local)||/(?:不|未|无|别|不会|免|免于|不予|不再|不能|不须)$/.test(local)||/^(?:[”’」"'）)]*)(?:已)?(?:为错误|有误|属于错|是错|被否定|不正确|无需|不予|不作为|不再|不成立|未落实)/.test(tail))return 'negative';
  if(tentative.test(wide)||/不作(?:硬性)?要求|可选|自愿/.test(next))return 'tentative';
  if(/^(?:[“「‘"'《]|引述|举例)/.test(clause)&&!/(?:采用|规定|本课|明确|假设|约定)/.test(text))return 'quoted';
  if(roleSensitive.has(topic)){
    if(actor==='unknown'&&!/达标|验收|通过标准|交付物|学员|学生|请|须|必须|应当|任务要求|任务单|要求|每组/.test(text+f.location))return 'unknown';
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
  if(topic==='滑块范围'&&(!/(?:滑块|滑杆|成功次数|范围|区间)/.test(clause)&&!/可调变量/.test(f.location)||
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
    const next=index.fragments[i+1];
    for(const match of mentions){
      let status=classify(f,topic,match);
      if(status==='other')continue;
      if(status==='active'&&next?.key===f.key&&/^(?:现已|本次|这项|此项|此要求|该项|以上要求)(?:已经?|现已)?(?:取消|撤销|作废|不再采用)/.test(next.quote))status='superseded';
      out.push({f,status,mention:match[0],at:match.index});
    }
  }
  return out;
}
module.exports={assess,validity,timeState,actorOf};
