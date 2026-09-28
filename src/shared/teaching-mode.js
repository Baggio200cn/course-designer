/**
 * teaching-mode.js — 「五段法课程」单一权威判定（2026-09-28 老师反馈缺陷修复）
 *
 * 老师原话：「除了广纺织模块外，在教学设计中不采用五段法，包括后面的教学板块内容逻辑，
 *            请删除这个教学手段。」
 * 现象：非广纺织课程（中国移动 AI 研究室 FDE 培训课）的教学设计被强制重排成
 *       导入新课 / 知识讲授 / 实操练习 / 互查反馈 / 总结升华（启授创展拓）五段。
 *
 * 规则（拍板，勿改方向）：满足任一即为五段法课程——
 *   ① school 或 courseName 命中 /广州市纺织服装职业学校|广纺织|广纺校|广州纺校/
 *      （「广州纺校」是拍板规则之外补的别名：本机存量数据里 4 门广纺织课程 school 就写的「广州纺校」，
 *        不补则它们只能靠课程名撞 course-profile 关键词——撞不上就会从五段法掉出去，触碰回归红线）
 *   ② **school 为空时**，course-profile 识别出 domain === 'gztextile_fashion'（调用方可显式传 domain；
 *      不传时本函数按 courseName 自行识别，保证各消费点口径一致）。填了非广纺学校 → 一律非五段。
 * 其余课程一律不用五段法：教学设计由 AI 按本节内容与老师指定的授课方式自拟 3-6 个环节。
 *
 * 纪律：所有消费点只调这里，**禁止各处自写正则**（同名副本多处定义 = Phase-9 经验 1）。
 *   渲染端不直接 import 本文件（Vite 不转译 src/ 下的 CJS），由后端经
 *   v2:getInfographicOptions 把判定结果带给前端。
 */
'use strict';

const GZTEXTILE_RE = /广州市纺织服装职业学校|广纺织|广纺校|广州纺校/;
const GZTEXTILE_DOMAIN = 'gztextile_fashion';

const TEACHING_MODE = Object.freeze({
  FIVE_PHASE: 'five_phase',   // 广纺织：五段法（启授创展拓）
  FLEXIBLE: 'flexible',       // 其它课程：AI 按本节内容自拟教学环节
});

function detectDomain(courseName) {
  try {
    // 懒加载：course-profile 只在主进程可用；拿不到就只按正则判
    const cp = require('../main/script/course-profile');
    const profile = cp.detectCourseProfile({ courseName: String(courseName || '') });
    return cp.getCourseProfileLexicon(profile)?.domain || '';
  } catch (_) {
    return '';
  }
}

/**
 * @param {Object} ctx
 * @param {string} [ctx.school]
 * @param {string} [ctx.courseName]   也接受 ctx.name（notebook 对象可直接传入）
 * @param {string} [ctx.domain]       course-profile 识别出的 domain（不传则按 courseName 识别）
 * @returns {boolean} true = 五段法课程（广纺织）
 */
function isFivePhaseCourse(ctx = {}) {
  const c = ctx || {};
  const school = String(c.school || '').trim();
  const courseName = String(c.courseName || c.name || '').trim();
  if (GZTEXTILE_RE.test(school) || GZTEXTILE_RE.test(courseName)) return true;
  // 2026-09-28 收紧（老师拍板）：填了学校且不是广纺 → 一律非五段。
  //   course-profile 的广纺织关键词很宽（品牌/直播/营销/新媒体/摄影…），实测「某职校 · 直播营销」被误判五段；
  //   所以 domain 识别只在 school 为空时作补充判断。
  if (school) return false;
  const domain = c.domain !== undefined && c.domain !== null && c.domain !== ''
    ? String(c.domain)
    : (courseName ? detectDomain(courseName) : '');
  return domain === GZTEXTILE_DOMAIN;
}

function teachingModeOf(ctx = {}) {
  return isFivePhaseCourse(ctx) ? TEACHING_MODE.FIVE_PHASE : TEACHING_MODE.FLEXIBLE;
}

/**
 * 产物级标记：非五段课程生成/导入的设计在 inClass.phaseMode 写 'flexible'。
 * 五段课程**不写**该字段（保证广纺织产物与改动前逐字一致）；
 * 存量设计没有该字段 → 视为五段（改动前所有设计都被强制成 5 段，这是事实而非猜测）。
 * 供拿不到课程上下文的下游（课件管线 / 讲稿 / 结构图）选文案用。
 */
function designUsesFivePhase(design) {
  return design?.inClass?.phaseMode !== TEACHING_MODE.FLEXIBLE;
}

/** 报告产物级标记：同上，非五段课程的报告在 preInClassPostFlow.phaseMode 写 'flexible' */
function reportUsesFivePhase(report) {
  return report?.preInClassPostFlow?.phaseMode !== TEACHING_MODE.FLEXIBLE;
}

/** 文案口径：五段课程沿用原词（广纺织逐字不变），其它课程用中性词 */
function phaseTerm(fivePhase) {
  return fivePhase ? '5 段法' : '教学环节';
}

/** 本节信息图版式：五段课程 = 五段法标准版；其它课程 = 通用本节版 */
const LESSON_LAYOUT = Object.freeze({ FIVE_PHASE: 'design_lesson_v5', FLEXIBLE: 'design_lesson_flex' });
function lessonInfographicLayout(fivePhase) {
  return fivePhase ? LESSON_LAYOUT.FIVE_PHASE : LESSON_LAYOUT.FLEXIBLE;
}

module.exports = {
  TEACHING_MODE,
  LESSON_LAYOUT,
  isFivePhaseCourse,
  teachingModeOf,
  designUsesFivePhase,
  reportUsesFivePhase,
  phaseTerm,
  lessonInfographicLayout,
  _internal: { GZTEXTILE_RE, GZTEXTILE_DOMAIN, detectDomain },
};
