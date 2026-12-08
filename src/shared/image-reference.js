'use strict';
function flowStyle(value = {}) {
  return { direction: value?.direction === 'horizontal' ? 'horizontal' : 'vertical',
    nodeShape: value?.nodeShape === 'square' ? 'square' : 'rounded',
    arrow: value?.arrow === 'dashed' ? 'dashed' : 'solid' };
}
function describeFlow(value) {
  const s = flowStyle(value);
  return [s.direction === 'horizontal' ? '横向排列' : '纵向排列', s.nodeShape === 'square' ? '直角节点' : '圆角节点', s.arrow === 'dashed' ? '虚线箭头' : '实线箭头'].join('、');
}
const strengthLabels = { light:'轻度借鉴', standard:'标准借鉴', close:'紧贴画风' };
const instructions = { light:'仅借鉴整体色调，构图与笔触按本页教学关系安排。', standard:'借鉴参考图的色调、笔触与留白，构图服从本页教学关系。', close:'尽量保持色彩、笔触、留白与构图节奏，主体和文字只取本页教学依据。' };
function weightedStyle(text, strength) {
  const base = String(text || '').split('\n画风借鉴要求：')[0].trim();
  return base && Object.hasOwn(instructions,strength) ? base+'\n画风借鉴要求：'+instructions[strength] : base;
}
module.exports = { flowStyle, describeFlow, strengthLabels, weightedStyle };
