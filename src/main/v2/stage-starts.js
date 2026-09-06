/**
 * stage-starts.js — "永远解锁"的起点阶段集合（F100 · 2026-09-06）
 *
 * 为什么单独一个文件：
 *   contracts.js 受 H1 保护不许改；而"起点 = material + schedule"这条事实此前被抄了五份
 *   （index.js normalize 基集 / db-simple 三处默认值 / 前端 fallback），慢网络下分叉 → 备课空间锁死。
 *   这里不再"抄"契约，而是**从契约行为推导**：零产物时 computeUnlockedStages([]) 返回的
 *   恰好就是"无需任何前置即解锁"的阶段——契约改了，这里自动跟着变，没有第二份真相。
 */
const { computeUnlockedStages } = require('./contracts');

const START_STAGES = Object.freeze(computeUnlockedStages([]).slice());

if (!START_STAGES.includes('schedule')) {
  // 契约若被改到连 schedule 都不是起点，宁可启动就炸，不要哑
  throw new Error('[stage-starts] 契约起点集合不含 schedule：' + JSON.stringify(START_STAGES));
}

module.exports = { START_STAGES };
