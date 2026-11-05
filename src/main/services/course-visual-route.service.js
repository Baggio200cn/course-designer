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
function supportedException(exception,route,evidence) {
  if(!exception || !(route==='diagram'?['exact_structure']:['exact_structure','unsafe_or_misleading']).includes(exception.kind))return false;
  const item=evidence.find(e=>e.id===exception.evidenceId && e.excerpt?.trim());
  return Boolean(item && typeof exception.risk==='string' && exception.risk.trim().length>=12 && exception.risk.length<=500);
}
module.exports={pageRoutePolicy,supportedException};
