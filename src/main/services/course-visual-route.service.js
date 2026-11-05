'use strict';
const visual=require('../../shared/ppt-visual-review');

// Only an actual renderable diagram or a teacher's opt-out fixes the route.
// The previous model's idea is just a proposal when the teaching purpose changes.
function pageRoutePolicy(page) {
  const r=page.visualReview||{};
  if(r.omitFromBatch || r.lessonDecision?.action==='omit' || !visual.isBatchImageTarget(page))
    return {route:'none',locked:true,reason:'本页未选配图或老师已选择不配图'};
  if(visual.routePage(page)==='diagram')return {route:'diagram',locked:true,reason:'本页已有可渲染的结构数据'};
  return {route:'ai',locked:false,reason:'本页已选配图，请先找可观察的教学对象、动作或类比'};
}
const requirement={
  exact_structure:/精确|逐字|逐项|逐个|必须|刻度|公式|接线|端子|测量值|结构尺寸|技术参数|数值标签/,
  unsafe_or_misleading:/实拍|实测|实证|真实记录|原始记录|测量|安全|防护|风险|危险|带电|接线|真人|事故|授权|患者|药物|诊断|单位|刻度|合规/,
};
function supportedException(exception,route,evidence,pageText) {
  if(!exception || !(route==='diagram'?['exact_structure']:['exact_structure','unsafe_or_misleading']).includes(exception.kind))return false;
  const item=evidence.find(e=>e.id===exception.evidenceId && e.excerpt?.trim());
  const quote=typeof exception.pageConstraint==='string'?exception.pageConstraint.trim():'';
  return Boolean(item && quote.length>=4 && pageText.includes(quote) && requirement[exception.kind].test(quote) &&
    typeof exception.risk==='string' && exception.risk.trim().length>=12 && exception.risk.length<=500);
}
module.exports={pageRoutePolicy,supportedException};
