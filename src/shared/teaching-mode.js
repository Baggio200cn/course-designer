/**
 * teaching-mode.js — 「五段法课程」判定门面（2026-09-28 老师反馈缺陷修复；2026-09-30 C1 起判定数据迁入学校规范包）
 *
 * 老师原话：「除了广纺织模块外，在教学设计中不采用五段法，包括后面的教学板块内容逻辑，
 *            请删除这个教学手段。」
 * 现象：非广纺织课程（中国移动 AI 研究室 FDE 培训课）的教学设计被强制重排成
 *       导入新课 / 知识讲授 / 实操练习 / 互查反馈 / 总结升华（启授创展拓）五段。
 *
 * 规则（拍板，勿改方向）：满足任一即为五段法课程——
 *   ① school 或 courseName 命中广纺织学校正则（原文见 src/main/norm-packs/gztextile.json · match.schoolPattern）
 *      （「广州纺校」是拍板规则之外补的别名：本机存量数据里 4 门广纺织课程 school 就写的「广州纺校」，
 *        不补则它们只能靠课程名撞 course-profile 关键词——撞不上就会从五段法掉出去，触碰回归红线）
 *   ② **school 为空时**，course-profile 识别出 domain === 'gztextile_fashion'（调用方可显式传 domain；
 *      不传时按 courseName 自行识别，保证各消费点口径一致）。填了非广纺学校 → 一律非五段。
 * 其余课程一律不用五段法：教学设计由 AI 按本节内容与老师指定的授课方式自拟 3-6 个环节。
 *
 * 2026-09-30 课程会话重构 C1：本文件改为**学校规范包的门面**——判定数据（学校正则 / 领域 / 教学模式 / 课件默认版式 /
 *   信息图本节版式）住在 src/main/norm-packs/*.json，解析在 shared/norm-pack.resolveNormPack（课程快照优先 → 内置包兼容判定）。
 *   本文件所有导出函数签名不变，14 个消费文件零改动；新旧判定由 verify-norm-pack（≥200 组语料 × 冻结的旧实现）逐一比对，
 *   广纺织全链 prompt / 产物由 verify-norm-golden 逐字比对。
 *
 * 纪律：所有消费点只调这里，**禁止各处自写正则**（同名副本多处定义 = Phase-9 经验 1；全局铁律 6）。
 *   渲染端不直接 import 本文件（Vite 不转译 src/ 下的 CJS），由后端经
 *   v2:getInfographicOptions 把判定结果带给前端；课件版式模式由 buildPptStageBundle（pptData.styleMode /
 *   styleModeDefault）与 v2:pptReferenceGate 带给前端。
 */
'use strict';

const normPack = require('./norm-pack');

const TEACHING_MODE = Object.freeze({
  FIVE_PHASE: 'five_phase',   // 广纺织：五段法（启授创展拓）
  FLEXIBLE: 'flexible',       // 其它课程：AI 按本节内容自拟教学环节
});

// 兼容旧 _internal 出口（判定数据以规范包为准，这里只是从包里读出来）
const _gzPack = normPack.packForMode(TEACHING_MODE.FIVE_PHASE);
const GZTEXTILE_RE = normPack._internal.schoolRegexOf(_gzPack);
const GZTEXTILE_DOMAIN = _gzPack.match.courseProfileDomain;
const detectDomain = normPack._internal.detectDomain;

/**
 * @param {Object} ctx
 * @param {string} [ctx.school]
 * @param {string} [ctx.courseName]   也接受 ctx.name（notebook 对象可直接传入）
 * @param {string} [ctx.domain]       course-profile 识别出的 domain（不传则按 courseName 识别）
 * @param {Object} [ctx.normPack]     课程的规范包快照（老师显式选包后才有；优先于内置判定）
 * @returns {boolean} true = 五段法课程（广纺织）
 */
function isFivePhaseCourse(ctx = {}) {
  // 2026-09-28 收紧（老师拍板）：填了学校且不是广纺 → 一律非五段（domain 识别只在 school 为空时作补充判断）——
  //   这条现在是 gztextile.json 的 match.domainOnlyWhenSchoolEmpty，解析在 norm-pack.resolveNormPack。
  return normPack.resolveNormPack(ctx).teachingMode === TEACHING_MODE.FIVE_PHASE;
}

/**
 * 2026-10-02 老师「这个课程的内容为什么会出现儿童的形象」：配图人物规则写的是「中国学生/教师/职业人员」，
 *   出图模型把「学生 + 课程」理解成中小学生——中国移动 FDE（成年工程师）的封面画出了两个小学生。
 * 规则（唯一判定入口，铁律 6）：五段法课程（广纺织，学员是中职学生）→ 返回 null，配图提示词原件一字不动；
 *   其余课程 → 人物一律是成年人，并明确禁止儿童 / 中小学生 / 校服形象。
 */
const ADULT_PERSON_RULE = '【人物构图规则】①画面以环境/物品/场景为主体，人物面积不超过画面总面积的20%；②人物如出现，必须是东亚面孔的成年人（企业员工/工程师/讲师/成年学员），严禁欧美白人；③严禁儿童、中小学生、校服、少年形象；④严禁正面人物头像特写、半身证件照式构图；⑤人物须以远景或侧身背景配角形式出现。';
function imagePersonRuleOf(ctx = {}) {
  return isFivePhaseCourse(ctx) ? null : ADULT_PERSON_RULE;
}

/**
 * 2026-10-04 老师验收「讲者备注称『同学们』」：学员是不是成年在职人员（唯一判定入口）。
 *   五段法（广纺织中职生）→ 否；填了单位且不是学校（如「中国移动人工智能研究室」）→ 是；没填单位 → 否（按学校学生处理，保守）。
 */
const SCHOOL_NAME_RE = /学校|学院|大学|中学|小学|职校|技校|中专|高职|技师|学堂/;
// 2026-10-04 第三轮验收：FDE 课进度表学校填的是「移动智能体培训学校」——带「学校」被判成在校生，讲者备注 6 节称「同学们」。
//   补两条：单位是培训 / 进修 / 研修机构 → 成人；学情写在职 / 员工 / 工程师 / 从业人员（且没写学生）→ 成人。
const TRAINING_ORG_RE = /培训|进修|研修|继续教育/;
const ADULT_PROFILE_RE = /在职|员工|职工|从业人员|工程师|企业学员/;
const STUDENT_PROFILE_RE = /学生|中职|高职|本科|专科|大一|大二|大三|大四|高一|高二|高三/;
function isAdultLearners(ctx = {}) {
  if (isFivePhaseCourse(ctx)) return false;
  const school = String((ctx && ctx.school) || '').trim();
  if (school && (!SCHOOL_NAME_RE.test(school) || TRAINING_ORG_RE.test(school))) return true;
  const profile = String((ctx && ctx.learnerProfile) || '');
  return ADULT_PROFILE_RE.test(profile) && !STUDENT_PROFILE_RE.test(profile);
}

function teachingModeOf(ctx = {}) {
  return normPack.resolveNormPack(ctx).teachingMode;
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

/** 本节信息图版式：五段课程 = 五段法标准版；其它课程 = 通用本节版（C1 起取自规范包 infographic.lessonLayout） */
const LESSON_LAYOUT = Object.freeze({
  FIVE_PHASE: normPack.packForMode(TEACHING_MODE.FIVE_PHASE).infographic.lessonLayout,   // design_lesson_v5
  FLEXIBLE: normPack.packForMode(TEACHING_MODE.FLEXIBLE).infographic.lessonLayout,       // design_lesson_flex
});
/**
 * @param {boolean|Object} arg  布尔（旧签名：是否五段课程）或课程上下文（notebook / { school, courseName, normPack }）。
 *   C2（2026-09-30）：传课程上下文时直接取规范包 infographic.lessonLayout——课程快照（normPack）可达；
 *   传布尔仍按内置包的代表版式（旧调用方零改动，结论不变）。
 */
function lessonInfographicLayout(arg) {
  if (arg && typeof arg === 'object') return normPack.resolveNormPack(arg).infographic.lessonLayout;
  return arg ? LESSON_LAYOUT.FIVE_PHASE : LESSON_LAYOUT.FLEXIBLE;
}

/**
 * 课件版式模式（2026-09-29 老师实测缺陷「课件参考没确认完，课件就开工了」）
 *   gnfz      = 广纺织标准版式（统一模板，不需要参考）
 *   reference = 其他学校参考（风格参考 / 内容素材 / 配图风格三类确认齐才能生成）
 * 根因与 2026-09-28 五段法同类：前后端十几处 `|| 'gnfz'` 兜底 → 所有学校默认都是广纺织模式，
 *   非广纺织课程不用传参考就能直接开工。现在默认值只在这里判定一次，其余地方只读结论。
 */
const PPT_STYLE_MODE = Object.freeze({ GNFZ: 'gnfz', REFERENCE: 'reference' });
function isPptStyleMode(m) { return m === PPT_STYLE_MODE.GNFZ || m === PPT_STYLE_MODE.REFERENCE; }

/** 默认版式模式：广纺织（同 isFivePhaseCourse 判定）→ gnfz；其它学校 → reference（C1 起取自规范包 ppt.defaultStyleMode） */
function defaultPptStyleMode(ctx = {}) { return PPT_STYLE_MODE.REFERENCE; }

/**
 * 生效的版式模式：老师显式选过（wf.pptStyleModeExplicit）优先，否则按判定。
 * 存量识别（F61 之后 savePptStage 会把前端默认值 'gnfz' 一并写进库，库里的 'gnfz' 分不清是选的还是默认写的）：
 *   · 没有 explicit 标记的 'gnfz' → 视为"默认写入"，按判定走（广纺织仍是 gnfz，逐字不变；非广纺织 → reference）；
 *   · 'reference' → 照旧生效（改动前默认是 gnfz，库里出现 reference 只可能是老师点过）。
 */
function resolvePptStyleMode(wf, ctx = {}) { return PPT_STYLE_MODE.REFERENCE; }

/**
 * 保存课件时要写进 workflowState 的版式字段（savePptStage / confirmPptStage / savePptReferences 共用）。
 *   · payload.styleModeExplicit === true（老师点了切换）→ 写模式 + explicit 标记；
 *   · 否则是随整页保存带上的当前值：库里已有老师显式选择 → 不覆盖；没有 → 照旧写（不带 explicit，仍按判定解读）。
 */
function pptStyleModePatch(payload = {}, wf = null) {
  const p = payload || {};
  if (!isPptStyleMode(p.styleMode)) return {};
  if (p.styleModeExplicit === true) return { pptStyleMode: p.styleMode, pptStyleModeExplicit: true };
  if (wf && wf.pptStyleModeExplicit === true) return {};
  return { pptStyleMode: p.styleMode };
}

/**
 * 导出主题（C2 · 2026-09-30 · 老师拍板⑤）：规范包 ppt.exportTheme。
 *   广纺织包 = 'gft_standard'（导出强制广纺织标准，与改动前逐字相同）；通用 / 其它包 = null（按老师所选模板，未选 magazine_editorial，主色不强制）。
 *   消费方：export/ppt.js · resolveExportStyle（只读这里，不自己判学校）。
 */
/**
 * 课件页型 → 默认版式（2026-10-01 老师拍板：步骤页版式迁进学校规范包 ppt.layoutByPageType）
 *   广纺织包 = 原「广纺织标准（2026-06-10）」：验收标准 → table、路线图 / 操作步骤 → diagram-center（逐字不变）；
 *   通用 / cmri-fde 包 = 老师选 B：操作步骤 → image-bleed（全幅配图 + 步骤文字叠在图上），路线图 / 验收标准不变。
 *   只在 AI 没给或给了非法 layoutType 时兜底（AI 的合法选择不覆盖）；未列出的页型由 ppt-pipeline 走 image-bleed / hero 通则。
 * @param {boolean|Object} arg  课程上下文（notebook / { school, courseName, normPack }）；或布尔（是否五段课程，只拿到设计标记的调用方用）
 * @returns {Object} 冻结的 { 页型: layoutType }
 */
function pptLayoutByPageType(arg) {
  const pack = (arg && typeof arg === 'object') ? normPack.resolveNormPack(arg) : normPack.packForMode(arg ? TEACHING_MODE.FIVE_PHASE : TEACHING_MODE.FLEXIBLE);
  const m = pack && pack.ppt && pack.ppt.layoutByPageType;
  return m && typeof m === 'object' && !Array.isArray(m) ? m : Object.freeze({});
}

function exportThemeOf(ctx = {}) {
  const t = normPack.resolveNormPack(ctx).ppt.exportTheme;
  return typeof t === 'string' && t.trim() ? t.trim() : null;
}

/**
 * 学校追加规则（C3 · 2026-09-30）：规范包 extraRules 里已经落成文字的条目（老师选包时快照解析好，见 services/norm-pack-store）。
 *   只认快照里的文字，不在这里读文件；内置广纺织 / 通用包为空 → []（广纺织 prompt 逐字不变）。
 *   消费方：knowledge-graph.service · contextInjectionText（六条生成链唯一上下文注入口）。
 */
function normExtraRulesOf(ctx = {}) {
  const rules = normPack.resolveNormPack(ctx).extraRules;
  return (Array.isArray(rules) ? rules : [])
    .map((r) => (typeof r === 'string' ? r : (r && typeof r.text === 'string' ? r.text : '')))
    .map((t) => String(t || '').trim())
    .filter(Boolean);
}

/** 老师可选的内置包目录（开课选包 / 管理接口列表用；只读、深冻结） */
function normPackCatalog() {
  return normPack.listSelectablePacks();
}

/** Identity of the resolved rules used by a generation run, for provenance. */
function normPackIdentityOf(ctx = {}) {
  const { id, name, version, teachingMode } = normPack.resolveNormPack(ctx);
  return { id, name, version, teachingMode };
}

module.exports = {
  TEACHING_MODE,
  LESSON_LAYOUT,
  PPT_STYLE_MODE,
  isPptStyleMode,
  defaultPptStyleMode,
  resolvePptStyleMode,
  pptStyleModePatch,
  isFivePhaseCourse,
  imagePersonRuleOf,
  ADULT_PERSON_RULE,
  isAdultLearners,
  teachingModeOf,
  designUsesFivePhase,
  reportUsesFivePhase,
  phaseTerm,
  lessonInfographicLayout,
  exportThemeOf,
  pptLayoutByPageType,
  normExtraRulesOf,
  normPackCatalog,
  normPackIdentityOf,
  normPackVisibility: normPack.packVisibility,   // 2026-09-30 D 前拍板②：规范包可见性（唯一判定在 shared/norm-pack.packVisibility）
  TEACHING_MODES: normPack.TEACHING_MODES,
  resolveNormPack: normPack.resolveNormPack,   // 方案 §2.4：teaching-mode.resolveNormPack(ctx)（实现在 shared/norm-pack）
  _internal: { GZTEXTILE_RE, GZTEXTILE_DOMAIN, detectDomain },
};
