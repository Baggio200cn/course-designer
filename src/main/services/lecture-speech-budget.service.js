'use strict';
// A planning recommendation is distinct from an explicit design allocation or teacher confirmation.
const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
function minutes(v) {
  if (positive(v)) return v;
  const m = typeof v === 'string' && v.trim().match(/^(\d+(?:\.\d+)?)\s*(?:分钟|min)$/i);
  return m && Number(m[1]) > 0 ? Number(m[1]) : null;
}
function actionText(value) { return Array.isArray(value) ? value.map(actionText).join('；') : typeof value === 'string' ? value : ''; }
function suggestPhase(p, duration) {
  const teacher = actionText(p.teacherActions || p.teacherActivity);
  const student = actionText(p.studentActions || p.studentActivity);
  if (!duration || !teacher || !student) return null;
  const rules = [
    {match:/指导|巡视|答疑/.test(teacher) && /运行|实操|操作|制作|练习/.test(student),ratio:.15,reason:'学生独立实操为主，教师讲解用于任务交代与必要反馈'},
    {match:/抽查|点评|评价|审计/.test(teacher) && /展示|汇报|互评|修订/.test(student),ratio:.45,reason:'成果展示与修订占主要时间，保留教师点评说明'},
    {match:/演示|示范/.test(teacher),ratio:.6,reason:'教师演示伴随解释，同时为学生观察、核查和操作留时'},
    {match:/讲清|讲解|讲授|解释/.test(teacher),ratio:.75,reason:'教师解释为主，留出学生计算、回答与理解停顿'},
    {match:/归纳|总结|回顾|引出/.test(teacher),ratio:.8,reason:'回顾或总结以教师讲述为主，仍保留学生回应与提交时间'},
  ];
  const rule = rules.find(r=>r.match);
  if (!rule) return null;
  const speakingMinutes = Math.min(duration, Math.max(.5, Math.floor(duration * rule.ratio)));
  return {speakingMinutes,planningSource:'machine_suggestion',rationale:`机器规划建议：${rule.reason}；暂按本环节约${Math.round(rule.ratio*100)}%安排讲述并向下取整。这是可编辑的编稿分配，不是已实测或已确认的讲授时长。`};
}
function build(design = {}, options = {}) {
  const phases = design.inClass?.phases || [];
  const allocation = phases.map((p, i) => {
    const supplied = options.speakingByPhase?.[i];
    const duration=minutes(p.durationMinutes ?? p.duration);
    const explicit = supplied === '' || supplied == null ? p.speakingMinutes : supplied;
    const suggestion = explicit == null ? suggestPhase(p,duration) : null;
    const speakingMinutes = explicit ?? suggestion?.speakingMinutes;
    return {name: String(p.phase || p.name || `环节${i + 1}`), minutes:duration,
      speakingMinutes: typeof speakingMinutes === 'number' && Number.isFinite(speakingMinutes) && speakingMinutes >= 0 ? speakingMinutes : null,
      planningSource:suggestion?.planningSource || (explicit == null ? 'unresolved' : supplied == null || supplied === '' ? 'design_explicit' : options.planningSource || 'teacher_adjusted'),
      rationale:suggestion?.rationale || (explicit == null ? '设计未提供足够师生活动依据，尚不能自动分配。' : options.planningSource === 'machine_suggestion' ? suggestPhase(p,duration)?.rationale || '沿用机器建议，尚未教师确认。' : '采用明确填写的讲述分钟；内容质量仍需审阅。'),
      teacherActions:actionText(p.teacherActions || p.teacherActivity),studentActions:actionText(p.studentActions || p.studentActivity)};
  });
  const gaps = [];
  const phaseTotal = allocation.length && allocation.every(p => p.minutes != null) ? allocation.reduce((n,p) => n + p.minutes, 0) : null;
  const statedTotal = minutes(design._stats?.durationMinutes ?? design.durationMinutes);
  const totalMinutes = statedTotal || phaseTotal;
  if (!allocation.length || phaseTotal == null) gaps.push('教学设计缺少可核对的环节分钟数。');
  if (statedTotal && phaseTotal && Math.abs(statedTotal - phaseTotal) > 0.01) gaps.push('教学设计的总时长与环节时长之和不一致。');
  allocation.forEach(p => {
    if (p.speakingMinutes == null) gaps.push(`${p.name}：尚未区分讲授与活动时间。`);
    else if (p.minutes != null && p.speakingMinutes > p.minutes) gaps.push(`${p.name}：讲授时间不能超过环节时长。`);
  });
  // 200 is an explicit user-approved planning assumption, not a measured speech rate.
  const rateCharsPerMinute = options.rateCharsPerMinute == null ? 200 : options.rateCharsPerMinute;
  if (!positive(rateCharsPerMinute)) gaps.push('试讲语速必须为正数。');
  const speakingMinutes = allocation.length && allocation.every(p => p.speakingMinutes != null) ? allocation.reduce((n,p) => n + p.speakingMinutes, 0) : null;
  if (speakingMinutes === 0) gaps.push('本节没有分配讲授时间，请核对是否仅包含活动。');
  return {status:gaps.length ? 'missing' : 'ready', totalMinutes, speakingMinutes,
    planningSource:!allocation.length || allocation.some(p=>p.planningSource==='unresolved') ? 'unresolved' : allocation.some(p=>p.planningSource==='machine_suggestion') ? 'machine_suggestion' : allocation.some(p=>p.planningSource==='teacher_adjusted') ? 'teacher_adjusted' : 'design_explicit',teacherConfirmed:false,
    rateCharsPerMinute, targetChars:gaps.length ? null : Math.round(speakingMinutes * rateCharsPerMinute), allocation, gaps,
    assumptions:['机器按师生活动拟定的比例只是可编辑规划建议，不是素材明示时间、实际测量或教师确认。','语速是编稿测算假设，需用实际试讲校准；专业概念密集时应放慢。','活动时间不计为连续口播；字数不代表知识解释质量，不应为了达标凑字数。']};
}
function assess(script, budget) {
  // Estimate body only; Markdown headings, teacher cues and source appendix are not spoken.
  const body = require('../../shared/lecture-format').stripTeacherNotes(script).split(/^#{1,6}\s*(?:出处|参考与出处|参考资料|来源|附录|备课核对)/m)[0]
    .split('\n').filter(l => !/^\s*#/.test(l) && !/^\s*[【\[](?:教师提示|换页|停顿|演示|练习|讨论)/.test(l)).join('\n');
  const chars = (body.match(/[\p{L}\p{N}]/gu) || []).length;
  const rate = budget?.rateCharsPerMinute;
  return {status:budget?.status === 'ready' ? 'estimated' : 'unallocated', bodyChars:chars,
    estimatedSpeakingMinutes:positive(rate) ? Math.round(chars / rate * 10) / 10 : null,
    plannedSpeakingMinutes:budget?.status === 'ready' ? budget.speakingMinutes : null,
    targetChars:budget?.status === 'ready' ? budget.targetChars : null,
    note:'按正文字符粗估，不是实际录音时长；数字、英文术语、停顿需试讲核对。'};
}
module.exports = {build, assess};
