'use strict';
// Structural edges are used for impact analysis. They are not proof that
// an assignment contains the promised operation, product or assessment.
const {observable,operations,concrete}=require('./review-action.service');
const {assess,validity}=require('./review-meaning.service');
const {makeIndex}=require('./review-index.service');

const submit=/提交|上交|交付|交回|展示|演示|交出|呈交|上传|递交|出示|交验/;
const byChoice=/^(?:single|multi(?:ple)?|(?:true_?)?false|choice|judg(?:e|ment)?|选择|判断|单选|多选)$/i;
const excluded=/只(?:需)?(?:做题|答|看|需回答|听|观看)|仅(?:看|观看|回答)|选做|自愿|不要求(?:实际)?操作|只作口头|旁观|观摩|观看|作废|无需动手|只需知道/;
const general=new RegExp([
  '每名|每位|每人|各组|每组|分组|独立|自行|自己|学生|学员|实训|同学|小组|负责|动手|亲手|现场|按图纸|根据|一件|一份|一个|一把|一张|[两三]种|基本|实践|实用|课后|实际|原始|个人|逐次|分别',
  '完成|开展|操作|进行|包含|需用|交付|交回|提交|展示|上交|测量|实测|测试|检验|实验|检测|试验|调试|制作|制成|制备|做出|安装|装配|裁剪|缝制|测定|手绘|缝合|缝好|装好|写出|掌握|独自|能够',
  '方法|原理|过程|步骤|技能|实操|练习|评价|能力|成品|作品|实物|照片|数据|情况|证明|录像|视频|结果|任务|演示|曲线|观察|要求|记录表|记录|报告|样本|说明|表格|验收|标准|考核',
  '清楚|完整|达到|适宜|一致|齐全|清晰|准确|均匀|稳定|平稳|牢固|平整|正确|符合|合理|按时|规范|合格|良好|及格|工整|有效'
].join('|'),'g');
const {canonical:normalize,unannotated}=require('./learner-vocabulary.service');
const {compareCriteria}=require('./criterion-compatibility.service');
const {revokes}=require('./criterion-evidence.service');
// A match must include a content-bearing phrase. Common schoolwork,
// product-format, operation and grading words carry no object identity.
function terms(t){
  return normalize(t).replace(general,' ').split(/[且的和了与将把对须需能并或还由按用在为中等从做及其、，。；：,\s/()+\-0-9]+/u)
    .filter(s=>s.length>1);
}
function intersects(subject,other){
  const a=terms(subject),b=normalize(other),words=terms(other);
  // Never credit a common prefix of two otherwise different objects.
  // A shortened noun phrase is possible when a property is unpacked
  // by a clause in the other sentence.
  return a.some(term=>b.includes(term)||term.length>2&&words.some(t=>
    t.length>=2 && term.startsWith(t) && /的|能|可|受|有|由/.test(b.charAt(b.indexOf(t)+t.length))));
}
function content(v,depth=0){
  if(depth>6||!v)return [];
  if(typeof v==='string')return concrete(v)?[v]:[];
  if(typeof v!=='object')return [];
  return Object.entries(v).flatMap(([key,x])=>
    /^(id|key|name|title|label|score|status|type|version|pointIds?|source|knowledgePoints?)$/i.test(key)?[]:content(x,depth+1));
}
// Consider only active learner clauses. In particular a historical task
// name, a demonstration by staff, or the wording of the rubric cannot
// provide an object to a different task.
function clauses(value) {
  const rows=[];
  for(const text of content(value)){
    const evidence=makeIndex([{label:'学员交付',text:text.replace(/[\t ]+/g,'')}]);
    const checks=assess(evidence,'学员交付',/提交|上交|交付|交回|展示|演示|交出|呈交|上传|递交|出示|交验|完成|安装|测定|测试|检测|测量|实测|制作|缝制|操作|观察|实作|试验|裁剪|装配|调试|制备|绘制|缝好|装好|拍摄|实验|记录|练习|设计|搭建|接线|连接|量取|修复|焊接/,()=>true);
    const mentions=evidence.fragments.flatMap(f=>[...f.quote.matchAll(/[^，,。！？；;\s]+/gu)].map(m=>({f,mention:m[0],at:m.index})));
    for(const {f,mention,at} of mentions){
      const item=mention.trim();
      if(excluded.test(item)||validity(item)!=='active'||/禁止|无需|不提交|不得(?!不)|不必|无须|不需要|不做|不参与/.test(item))continue;
      const verbs=checks
        .filter(x=>x.f===f&&x.at>=at&&x.at<at+mention.length);
      if(verbs.length&&!verbs.every(x=>x.status==='active'))continue;
      if(!verbs.length&&validity(f.quote)!=='active')continue;
      rows.push(item);
    }
  }
  return rows;
}
const formats={
  data:/曲线|实测|测定值|测量(?:记录|值|结果|数据)|读数|数据(?:表|图)|实验记录|测试记录|观测记录|检测报告|检测单|实验报告|试验报告/,
  product:/作品|样片|实物|成品|样品|样布|试样|样衣|成衣|装配件|模型|制品|缝好的/,
  process:/过程(?:的)?(?:照片|录像|视频|记录)|现场(?:操作|演示)|操作(?:过程|记录|演示|视频)|调试记录|实训记录|安装记录|实操记录|演示视频/,
  media:/录像|视频|照片|实拍|图片|影像/
};
function profile(unit,key){
  if(key==='questions'&&byChoice.test(unit.type||unit.kind))return {absent:true};
  const text=clauses([unit.instruction,unit.prompt,unit.text,unit.requirement,unit.description,unit.task,unit.question,unit.stem]);
  const separate=content([unit.deliverable,unit.deliverables]);
  const supplied=clauses(separate);
  const action=[...text,...supplied];
  const explicit=text.filter(t=>submit.test(t));
  const delivery=separate.length?supplied:explicit.length?explicit:text.filter(observable);
  const rubric=activeCriteria([unit.rubric,unit.criteria,unit.evaluationCriteria]);
  return {action,delivery,rubric,absent:!delivery.some(observable)};
}
function activeCriteria(value){
  const raw=content(value).flatMap(t=>t.split(/[。；;！？\n]/)).map(t=>t.trim()).filter(Boolean);
  const active=raw.filter(t=>concrete(t)&&validity(t)==='active'&&!/无须|不作为|不评|不考核|不再要求|不用考查|不作要求|不计分|取消|未采用/.test(t));
  return {active,raw};
}
function supports(rubric,work,objective){
  const planned=activeCriteria(work.flatMap(a=>[a.rubric,a.criteria,a.experiment?.acceptance,a.lab?.acceptance]));
  function related(s,t){
    if(intersects(s,t)||intersects(t,s))return true;
    // An omitted subject can refer to the already verified work only if
    // the same operation is named, the whole predicate matches and the
    // reference explicitly names the object. Never ignore a different noun.
    return !terms(t).length&&normalize(s).endsWith(normalize(t))&&
      terms(s).some(noun=>normalize(objective).includes(noun))&&
      operations(t).some(op=>operations(s).includes(op)&&operations(objective).includes(op));
  }
  if(revokes([...planned.raw,...rubric.raw],planned.active))
    return {standard:false,reason:'后文有撤销、暂缓或不计分的说明，请核对当前生效的评价要求。'};
  const checks=compareCriteria(planned.active,rubric.active.filter(t=>!submit.test(t)),related);
  return checks||{standard:false,reason:'蓝图没有可逐项比对的评价要求。'};
}
function outcomeMatches(item,source,intended){
  // Bind the nouns in a named output separately. A preceding sentence or
  // another work product cannot turn unrelated evidence into a match.
  const noun=unannotated(item.split(submit).at(-1)).replace(/(?:分步|逐级|逐次|逐步|不同|各阶段)[^，。]{0,6}的/g,'');
  return noun.split(/和|以及|、/u).some(part=>{
    if(!Object.values(formats).some(r=>r.test(part)))return false;
    if(!terms(part).length||intersects(source,part))return true;
    if(/^(?:成衣|样品|样片|样布|制品)$/.test(part)&&formats.product.test(intended))return true;
    return intersects(intended,part);
  });
}
// A physical product and its photo/recording are different deliverables.
// Evaluate only AND clauses in the same planned activity. A different unit,
// a teacher demonstration or an optional attachment cannot supply them.
const mediaTypes=[['过程录像',/录像|视频|影像/],['照片',/照片|相片|图片/]];
function additionalMedia(work,delivery,source){
  const gaps=new Set();
  for(const a of work){
    const intended=a.evidence||'';
    const portions=intended.split(/和|与|以及|及|、|并|[,，；;]/u);
    if(portions.length<2||!portions.some(t=>formats.product.test(t)&&!formats.media.test(t)))continue;
    for(const portion of portions){
      if(/自选|选交|可选|无需|不必|不用|选做|任选/.test(portion))continue;
      const required=mediaTypes.filter(([,form])=>form.test(portion));
      const accepted=required.some(([,form])=>delivery.some(item=>
        item.split(/和|与|以及|及|、|并|[,，；;]/u).some(part=>{
          if(!form.test(part)||/选交|自愿|可选|无需|不必|不用|选做|教师|老师|讲师|他人|同学的|不要求|免交|不提交/.test(part))return false;
          const noun=part.split(submit).at(-1);
          if(operations(noun).some(op=>!operations(source+portion).includes(op)))return false;
          return !terms(noun).length||intersects(source,noun)||intersects(portion,noun);
        })));
      if(required.length&&!accepted)gaps.add(required.map(([label])=>label).join('或'));
    }
  }
  return gaps.size?'交付要求还需核对'+[...gaps].join('、')+'。':undefined;
}
function fit({objective,title},work,task){
  if(task.absent)return {state:'missing',reason:'尚未找到明确要求学生动手完成的作品或操作记录。'};
  const source=objective||title;
  const ops=operations(source);
  // The action and the object must occur together in the assignment.
  const performing=task.action.filter(s=>ops.some(op=>operations(s).includes(op))&&intersects(source,s));
  if(!performing.length)return {state:'unverified',reason:'任务中的学生操作或对象与本项目标尚未对应。'};
  const intended=work.map(a=>a.evidence||'').join('。');
  const result=task.delivery.filter(t=>observable(t)&&outcomeMatches(t,source,intended));
  const formatsMatch=result.some(s=>Object.values(formats).some(r=>r.test(s)&&r.test(intended)));
  // Taking a photograph alone is not evidence of measurement.
  const measured=ops.includes('measure')&&formats.data.test(intended);
  const required=measured?'data':formats.product.test(intended)?'product':undefined;
  if(!formatsMatch||required&&!result.some(s=>formats[required].test(s)))
    return {state:'unverified',reason:'作业要求提交的内容与蓝图中的作品或过程证据尚未对应。'};
  return {state:'linked',...supports(task.rubric,work,source),
    deliveryReason:additionalMedia(work,task.delivery,source)};
}
module.exports={profile,fit};
