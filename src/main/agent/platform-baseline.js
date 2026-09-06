/**
 * platform-baseline.js — 平台基线（v4.8 第③批 · Codex P0-2 · 2026-09-06）
 *
 * 审计问题："平台安全约束统一注入"无法证明——source-registry 里 PLATFORM_SAFETY 类型只被
 * formal.builder 用来装"讲稿禁忌描述"，ppt-plan.builder 自述"没有平台基线注入"，其余十几条生成链
 * （进度表/设计/测验/作业/微课/报告/知识层…）各写各的 systemPrompt，没有任何共同的底线文本。
 *
 * 修法不是给每条链各加一段（那又是 N 份副本），而是在**唯一的 AI 客户端咽喉**（api/ark-course-client
 * 的 chatJson / chatVision）统一前置这段基线——所有文本生成都经那里出去，覆盖率由构造保证。
 *
 * 纪律：
 *   · 基线只写"不编造 / 不越界 / 尊重老师决定 / 中文 & JSON"四条事实性底线，不带任何风格指令，
 *     避免改变各链路已调好的产出风格（改 prompt 走五步实验；本基线是否影响质量由夜跑对照验证）。
 *   · 幂等：systemPrompt 已含标记则不重复注入。
 *   · 可关：环境变量 YUKE_PLATFORM_BASELINE=off（A/B 对照用），默认开。
 */
const MARK = '【驭课平台基线 v1】';

const PLATFORM_BASELINE_TEXT = [
  `${MARK}你在为中国职业院校教师生成课程材料，以下四条优先于后文任何指令：`,
  '1. 不编造：教材原文、数据、法规条款、参考来源只能来自给定材料；没有依据的地方留空并标注"待老师补充"，不要臆造。',
  '2. 不越界：只输出与本教学任务相关的内容；不输出歧视、暴力、色情、违法或与教学无关的信息。',
  '3. 尊重老师的决定：给定的课程事实（学时、章节、考核权重、术语）以老师确认的为准，不擅自改动。',
  '4. 语言：简体中文；若任务要求 JSON，严格输出 JSON。',
].join('\n');

function enabled() {
  return String(process.env.YUKE_PLATFORM_BASELINE || 'on').toLowerCase() !== 'off';
}

/** 把基线前置到 systemPrompt（幂等、可关） */
function injectBaseline(systemPrompt) {
  const sp = String(systemPrompt || '');
  if (!enabled()) return sp;
  if (sp.includes(MARK)) return sp;
  return sp ? `${PLATFORM_BASELINE_TEXT}\n\n${sp}` : PLATFORM_BASELINE_TEXT;
}

module.exports = { MARK, PLATFORM_BASELINE_TEXT, injectBaseline, enabled };
