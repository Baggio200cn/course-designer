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
module.exports = { flowStyle, describeFlow };
