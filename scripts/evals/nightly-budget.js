'use strict';
// 只对夜跑子进程启用。生成与评判顺序执行，共享调用次数上限；单进程内在 await 前计数。
const fs = require('fs');
const { writeJson } = require('../deploy/nightly-ops');
function install({ file, deadline, limit, phase, phaseLimit }, original = global.fetch) {
  if (!file || !Number.isFinite(deadline) || !(limit > 0)) throw new Error('夜跑预算配置无效');
  if (phase && (!['generation', 'judgement'].includes(phase) || !(phaseLimit > 0))) throw new Error('夜跑阶段预算配置无效');
  const wrapped = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url || String(input);
    if (/\/chat\/completions(?:\?|$)/.test(url)) {
      const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { calls: 0 };
      if (Date.now() >= deadline || state.calls >= limit) throw new Error('夜跑基础设施预算已用完，停止调用；本项不得计为产品失败');
      if (phase) {
        state.phases ||= {};
        const usage = state.phases[phase] || { calls: 0 };
        if (usage.calls >= phaseLimit) throw new Error(`夜跑基础设施预算已用完（${phase}），停止调用；本项不得计为产品失败`);
        state.phases[phase] = { calls: usage.calls + 1, limit: phaseLimit };
      }
      state.calls++; state.limit = limit; state.deadline = deadline;
      writeJson(file, state);
    }
    return original(input, init);
  };
  global.fetch = wrapped;
  return () => { global.fetch = original; };
}
module.exports = { install };
if (process.env.EVAL_NIGHTLY_BUDGET_FILE) install({ file: process.env.EVAL_NIGHTLY_BUDGET_FILE,
  deadline: Number(process.env.EVAL_NIGHTLY_DEADLINE), limit: Number(process.env.EVAL_NIGHTLY_MAX_CALLS),
  phase: process.env.EVAL_NIGHTLY_PHASE, phaseLimit: Number(process.env.EVAL_NIGHTLY_PHASE_LIMIT) });
