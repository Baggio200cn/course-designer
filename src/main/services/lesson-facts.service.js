/*
 * lesson-facts.service.js — 节课"确定性事实"单一事实源（2026-06 Codex审计②：跨产物不一致根治）
 *
 * 问题：讲稿写"学时0"、微课脑补"缝纫机/考核40-60"、PPT 写"行业均值"——下游各自向模型自由生成
 *   学时/考核数字 → 跨文件互相矛盾。
 * 修法：从 design（教师权威设计）确定性抽取 学时/考核口径 → 形成 lessonFacts，
 *   讲稿/微课/报告 prompt 一律引用同一份 facts，并被告知"这些数字是权威，禁止改动/编造"。
 *
 * H14 反模板化：本模块不硬编码任何默认教学参数；缺失则返回 null/空，由上层显式处理，不猜测。
 */

function num(v) { const m = String(v == null ? '' : v).match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; }

/**
 * 从 design 抽取确定性事实。只读 design 已有字段，不编造。
 * @param {object} design - 结构化教学设计（teachingObjectives/inClass.phases/assessment/lessonMeta…）
 * @returns {{ totalHours, minutesPerHour, totalMinutes, phaseSum, phasesConsistent, assessment, hasFacts }}
 */
function extractLessonFacts(design) {
  const d = design && typeof design === 'object' ? design : {};
  const lm = d.lessonMeta || {};
  const totalHours = num(lm.totalHours) || num(d.totalHours) || null;

  // 5 段用时合计
  const phases = (d.inClass && Array.isArray(d.inClass.phases)) ? d.inClass.phases : [];
  const phaseMins = phases.map((p) => num(p && p.duration)).filter((n) => n != null && n > 0);
  const phaseSum = phaseMins.reduce((s, n) => s + n, 0);

  // 每节分钟：优先用"合计能被 totalHours 整除"反推(40/45)，否则默认空
  let minutesPerHour = Number(lm.minutesPerHour)>0 ? Number(lm.minutesPerHour) : null;
  if (!minutesPerHour && totalHours && phaseSum) {
    if (Math.abs(phaseSum - totalHours * 40) <= 2) minutesPerHour = 40;
    else if (Math.abs(phaseSum - totalHours * 45) <= 2) minutesPerHour = 45;
  }
  const totalMinutes = Number(lm.durationMinutes)>0 ? Number(lm.durationMinutes) : (totalHours && minutesPerHour) ? totalHours * minutesPerHour : (phaseSum || null);
  const phasesConsistent = !!(totalHours && minutesPerHour && phaseSum && Math.abs(phaseSum-totalMinutes)<=2); // 合计与总时长自洽

  // 考核口径：从 design.assessment / components 抽取 [{item, weight}]
  const rawAssess = Array.isArray(d.assessment) ? d.assessment
    : (Array.isArray(d.assessmentComponents) ? d.assessmentComponents : []);
  const assessment = rawAssess.map((a) => ({
    item: String((a && (a.item || a.name)) || '').trim(),
    weight: num(a && (a.weight != null ? a.weight : a.ratio)),
  })).filter((a) => a.item);

  return {
    totalHours,
    minutesPerHour,
    totalMinutes,
    phaseSum: phaseSum || null,
    phasesConsistent,
    assessment,
    hasFacts: !!(totalHours || assessment.length),
  };
}

/** 把 facts 渲染成"权威事实块"塞进下游 prompt（讲稿/微课/报告），告知禁改禁编 */
function buildFactsPromptBlock(facts) {
  if (!facts || !facts.hasFacts) return '';
  const lines = ['## 本节权威事实（来自教师教学设计，下方数字一律照用，严禁改动/编造）'];
  if (facts.totalHours) lines.push(`- 学时：${facts.totalHours} 学时${facts.totalMinutes ? `（约 ${facts.totalMinutes} 分钟）` : ''}`);
  if (facts.assessment && facts.assessment.length) {
    lines.push('- 考核口径：' + facts.assessment.map((a) => `${a.item}${a.weight != null ? ` ${a.weight}%` : ''}`).join('、'));
  }
  lines.push('- 🚫 禁止出现教学设计里没有的考核比例、学时、"行业均值/满分100"等编造数字。');
  return lines.join('\n');
}

function selfCheck() {
  const checks = [];
  const design = {
    lessonMeta: { totalHours: 2 },
    inClass: { phases: [{ duration: '8分钟' }, { duration: '20分钟' }, { duration: '32分钟' }, { duration: '12分钟' }, { duration: '8分钟' }] },
    assessment: [{ item: '课堂参与', weight: '30%' }, { item: '实训任务', weight: 40 }],
  };
  const f = extractLessonFacts(design);
  checks.push({ name: '学时抽取=2', pass: f.totalHours === 2 });
  checks.push({ name: '5段合计=80 且自洽(2×40)', pass: f.phaseSum === 80 && f.phasesConsistent === true && f.minutesPerHour === 40 });
  checks.push({ name: '考核抽取2项含权重', pass: f.assessment.length === 2 && f.assessment[0].weight === 30 && f.assessment[1].weight === 40 });
  // 用时不自洽（82）应判 phasesConsistent=false
  const bad = extractLessonFacts({ lessonMeta: { totalHours: 2 }, inClass: { phases: [{ duration: '8' }, { duration: '20' }, { duration: '82' }] } });
  checks.push({ name: '用时不自洽 phasesConsistent=false', pass: bad.phasesConsistent === false });
  // facts 块含禁编造提示
  checks.push({ name: 'facts块含禁编造', pass: /禁止.*编造|严禁改动/.test(buildFactsPromptBlock(f)) });
  // H14：空 design 不硬编默认
  const empty = extractLessonFacts({});
  checks.push({ name: 'H14 空design不硬编默认', pass: empty.totalHours === null && empty.hasFacts === false });
  const passed = checks.filter((c) => c.pass).length;
  return { service: 'lesson-facts', passed, total: checks.length, checks };
}

module.exports = { extractLessonFacts, buildFactsPromptBlock, selfCheck };
