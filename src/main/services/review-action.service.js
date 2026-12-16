'use strict';
const {actorOf,validity,assess}=require('./review-meaning.service');
const {makeIndex}=require('./review-index.service');
// Classify operations independently of the object being studied. An exam
// or a description of the procedure does not imply performing the procedure.
const families={
  measure:/实测|测量|测出|测得|测定|量取|量出|称量|称重|检验|检测|试验|测试(?!题|卷|成绩|分数|试卷|用例)/,
  assemble:/装配|组装|装好|安装|接线|连接电路|搭建|组建|拼装|拆装|加装/,
  adjust:/调试|调好|校准|标定|调校|排查|检修|修复|维修/,
  sew:/缝制|缝合|缝好|车缝|裁缝|缝出/,
  make:/制作|自制|做出|制成|制备|做成|成型|加工|建造|拼制|构建|制出/,
  draw:/绘制|绘出|画出|手绘|画好/,
  cut:/裁剪|裁好|裁切|切割/,
  operate:/实操|实作|操作仪器|使用量具|动手操作|完成样片|进行实验|开展实验|实施实验|动手实验|焊接|操作设备|操作演示|现场操作/
};
const skill=new RegExp([...Object.values(families).map(r=>r.source),'亲手'].join('|'));
const operations=text=>Object.keys(families).filter(key=>families[key].test(text));
const retired=/(?:不需要|不要求|无需|无须|不做|未安排|不再|不必|取消|不操作|不动手|不用|禁止|不参与|免交|暂不|无实操|不提交|未交|不承担|不包含|不作|待补|待定|待完善|待确认|尚未|不适用)/;
const discuss=/了解|说明|描述|说出|列举|辨认|识别|阐述|解释|认知|掌握原理|分析|概括|背诵|介绍|简述|认识|比较|复述|知道/;
const clauseParts=t=>String(t||'').split(/[。；;！？\n]/u).flatMap(s=>s.split(/[，,]|(?:但是|但|然后|随后|然而|而是)/u));
function practical(objective) {
  return clauseParts(objective).some(s=>{
    const act=s.search(skill);
    if(/在线测试|随堂测试|课堂测试|单元测试|知识测试|理论测试|笔试|观看|观摩|仅听|旁观|记住|选做/.test(s)||validity(s)!=='active')return false;
    if(act<0||retired.test(s)||['teacher','thirdParty'].includes(actorOf(s.slice(0,act))))return false;
    const lead=s.slice(0,act);
    if(discuss.test(lead)&&!/(?:并|且|同时|之后|接着)(?:能|可|独立|亲手|实际|完成|开展)*$/.test(lead))return false;
    if(/步骤|原理|要点|工艺|注意事项|方法|流程|发展史/.test(s)&&!/亲手|独立|实际完成/.test(s))return false;
    return true;
  });
}
const proof=/实测(?:曲线|数据表|图表|记录|报告|表|照片|清单)|(?:测量|检测|调试|试验|实验|测试|采样|观测|安装|调校)(?:结果|记录|数据|曲线|报告|表|单|读数|过程)|测量值|过程影像|样片|作品|实物|操作记录|成品|实作|现场演示|现场操作|操作演示|实操记录|样品|实测(?:值|结果|数据)|过程(?:的)?(?:记录|照片|视频|录像)|操作(?:照片|视频|录像)|实拍|制品|实训记录|接线图与实物|演示视频|装配视频|样布|试样|样衣|成衣|装配件|检测单|实验记录|缝好的布片/;
const purelyVerbal=/选择题|单选|多选|判断题|填空|选出|勾选|只答|笔试|名称|背诵|只需回答|仅?回答问题/;
function observable(evidence) {
  if(typeof evidence!=='string'||!evidence.trim()||!proof.test(evidence))return false;
  // The evidence slot may be a concise noun phrase. For a sentence, verify
  // the subject and actual obligation at the action, not at the noun.
  const index=makeIndex([{text:evidence,label:'学员交付'}]);
  const candidates=assess(index,'学员交付',/提交|上交|交付|交回|展示|演示|完成|交出|呈交|上传|递交|出示/,()=>true);
  if(!candidates.length){
    return !retired.test(evidence)&&!purelyVerbal.test(evidence)&&validity(evidence)==='active'&&
      !/观摩|只看|观看|听讲|列举|说出|描述|辨认|说明|自选|允许|选做|教师|老师|旁观|判断/.test(evidence)
      &&actorOf(evidence,'学员交付')==='student';
  }
  return candidates.some(e=>{
    if(e.status!=='active')return false;
    const part=e.f.quote.slice(e.at).split(/[，,；;。！？]/u)[0];
    const prior=e.f.quote.slice(0,e.at).split(/[，,；;]|但/u).at(-1);
    if(retired.test(prior+part)||purelyVerbal.test(prior+part)||/^(?:提交|上交)(?:有关|关于|涉及)/.test(part)&&/问答|题/.test(part))return false;
    return proof.test(part)||/现场操作|操作演示/.test(prior+part);
  });
}
function concrete(v,depth=0){
  if(depth>8||!v)return false;
  if(typeof v==='string'){
    const t=v.trim().replace(/[。…\s]+$/u,'');
    return !!t&&!/^(?:暂无|待(?:定|补|填|完善|确认|核实)|未(?:制作|提供|确定|填写|设置|明确)|无(?:$|评价|评分|要求)|空白|无须|略$|不适用|N\/?A$|TBD$|TODO$|请填写|见上|同上)/i.test(t);
  }
  if(typeof v!=='object')return false;
  return Object.entries(v).some(([k,x])=>!/^(?:id|key|version|label|name|status|score|type|title|pointIds?)$/i.test(k)&&concrete(x,depth+1));
}
function participation(name,what=''){
  const detail=String(what).trim();
  if(/(?:只|仅|单纯|全程)(?:需|是|仅)?(?:观看|观摩|听|旁观)|无需动手|不动手|不实操|不参与|仅教师|老师代做|全程演示/.test(detail))return 'unclear';
  if(/讲授|原理讲|演示|讲解|介绍|示范|非实操|讲评|说明|概述/.test(name))return 'other';
  if(/实操|动手|操作|练习|实验|实训|演练|探究|实践/.test(name))return retired.test(name)?'unclear':'practice';
  if(/验收|总结|复核|讲授|导入|小结|回顾|点评|复盘/.test(name))return 'other';
  if(detail&&validity(detail)==='active'&&clauseParts(detail).some(s=>practical(s)&&!retired.test(s)&&actorOf(s,'学员活动')==='student'))return 'practice';
  return 'unclear';
}
module.exports={operations,concrete,observable,practical,participation};
