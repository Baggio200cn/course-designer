/**
 * norm-pack.js — 学校规范包解析（2026-09-30 课程会话重构 C1 · 方案 §2.4）
 *
 * 规范包 = 一所学校（一个租户）的教学规范**数据**：教学模式（五段法 / 自拟环节）、课件默认版式、导出主题、
 *   信息图本节版式、开课参考要求、学时换算（units）、追加规则（extraRules）。
 *   内置包：src/main/norm-packs/gztextile.json（广纺织 · 五段法）、generic-flexible.json（通用 · 兜底）；
 *   cmri-fde.json（C3，只供老师显式选用，match=null 不参与兼容判定）。新学校包存平台表 norm_packs（services/norm-pack-store）。
 *
 * resolveNormPack(ctx)（同步、零 AI、零 IO 以外的副作用）：
 *   ① ctx.normPack 是合法快照（老师显式选包时写进课程，C3 起）→ 用快照；
 *   ② 否则按内置包 match 兼容判定——**与 2026-09-28 拍板的判定逐字等价**（verify-norm-pack 用 ≥200 组语料 + 冻结的旧实现逐一比对）：
 *        school 或课程名命中 match.schoolPattern → 该包；
 *        填了学校却没命中 → 不看 course-profile（domainOnlyWhenSchoolEmpty；实测「某职校·直播营销」曾被宽关键词误判）；
 *        school 为空 → course-profile 识别出 match.courseProfileDomain（调用方可显式传 ctx.domain）→ 该包；
 *        都不中 → generic-flexible。
 *
 * 纪律（全局铁律 6：单租户行为只许一个判定入口）：
 *   · 学校正则只存在于 gztextile.json 的 match.schoolPattern；代码里不许再写一份（门禁扫描 src/）。
 *   · 消费方不直接调本文件——经 shared/teaching-mode 的门面函数（isFivePhaseCourse / defaultPptStyleMode / lessonInfographicLayout…）。
 *   · units 只在老师显式选包时写入课程（H14）；本文件只返回包，不把 units 填进任何课程或 prompt。
 *   · 渲染端不 import 本文件（Vite 不转译 src/ 下的 CJS），结论由后端带给前端（同 teaching-mode 头注释）。
 */
'use strict';

const TEACHING_MODES = Object.freeze(['five_phase', 'flexible']);
const STYLE_MODES = Object.freeze(['gnfz', 'reference']);
const DEFAULT_PACK_ID = 'generic-flexible';

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.values(o).forEach(deepFreeze);
  }
  return o;
}
const clone = (o) => JSON.parse(JSON.stringify(o));

// 内置包：顺序即判定优先级（有 match 的在前，兜底包 match=null）
const BUILTIN_PACKS = deepFreeze([
  clone(require('../main/norm-packs/gztextile.json')),
  clone(require('../main/norm-packs/generic-flexible.json')),
]);
// 只供老师显式选用的内置包（C3 · 2026-09-30）：match=null，**不参与**兼容判定——
//   没选包的课程判定结论与 C1 逐字相同；选了才经课程快照（notebook.normPack）生效。
const EXPLICIT_PACKS = deepFreeze([
  clone(require('../main/norm-packs/cmri-fde.json')),
]);

const _reCache = new Map();
function schoolRegexOf(pack) {
  const src = pack && pack.match && pack.match.schoolPattern;
  if (!src) return null;
  if (!_reCache.has(src)) _reCache.set(src, new RegExp(src));
  return _reCache.get(src);
}

function packById(id) { return BUILTIN_PACKS.find((p) => p.id === id) || null; }
/** 某教学模式的内置代表包（信息图版式等只拿到布尔值的门面用） */
function packForMode(mode) { return BUILTIN_PACKS.find((p) => p.teachingMode === mode) || packById(DEFAULT_PACK_ID); }

/** course-profile 识别 domain（懒加载：course-profile 只在主进程可用；拿不到就只按正则判）——原 teaching-mode.detectDomain 原样搬来 */
function detectDomain(courseName) {
  try {
    const cp = require('../main/script/course-profile');
    const profile = cp.detectCourseProfile({ courseName: String(courseName || '') });
    return cp.getCourseProfileLexicon(profile)?.domain || '';
  } catch (_) {
    return '';
  }
}

/**
 * 课程快照（notebook.normPack）规整：teachingMode 不是现有变体族 → 视为无效快照（回落内置判定）；
 *   缺的分节从同 id 内置包（没有则同教学模式的内置包）补齐；非法的版式模式用底包的。
 */
function normalizeSnapshot(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  if (!TEACHING_MODES.includes(s.teachingMode)) return null;
  const base = packById(s.id) || packForMode(s.teachingMode);
  const ppt = { ...base.ppt, ...(s.ppt && typeof s.ppt === 'object' ? s.ppt : {}) };
  if (!STYLE_MODES.includes(ppt.defaultStyleMode)) ppt.defaultStyleMode = base.ppt.defaultStyleMode;
  const infographic = { ...base.infographic, ...(s.infographic && typeof s.infographic === 'object' ? s.infographic : {}) };
  const intake = { ...base.intake, ...(s.intake && typeof s.intake === 'object' ? s.intake : {}) };
  return deepFreeze(clone({
    ...base, ...s, ppt, infographic, intake,
    extraRules: Array.isArray(s.extraRules) ? s.extraRules : [],
  }));
}

/**
 * @param {Object} ctx  notebook 对象可直接传入（school + name）；也接受 { school, courseName, domain, normPack }
 * @returns {Object} 冻结的规范包
 */
function resolveNormPack(ctx = {}) {
  const c = ctx || {};
  const snap = normalizeSnapshot(c.normPack);
  if (snap) return snap;
  const school = String(c.school || '').trim();
  const courseName = String(c.courseName || c.name || '').trim();
  // ① 学校 / 课程名命中包的学校正则
  for (const pack of BUILTIN_PACKS) {
    const re = schoolRegexOf(pack);
    if (re && (re.test(school) || (pack.match.matchCourseName === true && re.test(courseName)))) return pack;
  }
  // ② course-profile 领域兜底（填了学校的不看——domainOnlyWhenSchoolEmpty）
  let domain;
  const domainOf = () => {
    if (domain === undefined) {
      domain = c.domain !== undefined && c.domain !== null && c.domain !== ''
        ? String(c.domain)
        : (courseName ? detectDomain(courseName) : '');
    }
    return domain;
  };
  for (const pack of BUILTIN_PACKS) {
    const m = pack.match;
    if (!m || !m.courseProfileDomain) continue;
    if (m.domainOnlyWhenSchoolEmpty !== false && school) continue;
    if (domainOf() === m.courseProfileDomain) return pack;
  }
  return packById(DEFAULT_PACK_ID);
}

/**
 * 规范包可见性（2026-09-30 D 前拍板②）：老师侧选包列表只列「看得到」的包——唯一判定入口（全局铁律 6），
 *   消费方经 shared/teaching-mode.normPackVisibility 调（norm-pack-store.listVisibleFor / applyToNotebook）。
 *   pack.visibleTo：学校名或租户 id 列表；'*' = 所有人（内置通用包）；空 = 仅平台管理员可见（管理接口看得到，老师看不到）。
 *   判定顺序：本课程已选用（selectedId）→ 一律可见（便于升级）；visibleTo 含 '*'；学校名在 visibleTo 里，
 *     或学校命中本包 match.schoolPattern（内置广纺织：含存量别名「广州纺校」等；只看学校，不看课程名）；租户 id 在 visibleTo 里。
 * @param {Object} pack
 * @param {{ school?: string, tenant?: string, selectedId?: string }} viewer
 * @returns {'selected'|'public'|'school'|'tenant'|null}
 */
function packVisibility(pack, viewer = {}) {
  if (!pack || !pack.id) return null;
  const v = viewer || {};
  if (v.selectedId && String(v.selectedId) === String(pack.id)) return 'selected';
  const list = Array.isArray(pack.visibleTo) ? pack.visibleTo.map((x) => String(x == null ? '' : x).trim()).filter(Boolean) : [];
  if (list.includes('*')) return 'public';
  const school = String(v.school || '').trim();
  if (school) {
    if (list.includes(school)) return 'school';
    const re = schoolRegexOf(pack);
    if (re && re.test(school)) return 'school';
  }
  const tenant = String(v.tenant || '').trim();
  if (tenant && list.includes(tenant)) return 'tenant';
  return null;
}

function listBuiltinPacks() { return BUILTIN_PACKS.slice(); }
/** 老师可选的全部内置包（兼容判定包 + 只供显式选用的包），开课选包列表用 */
function listSelectablePacks() { return BUILTIN_PACKS.concat(EXPLICIT_PACKS); }

module.exports = {
  resolveNormPack,
  listBuiltinPacks,
  listSelectablePacks,
  packById,
  packForMode,
  packVisibility,
  DEFAULT_PACK_ID,
  TEACHING_MODES,
  _internal: { detectDomain, schoolRegexOf, normalizeSnapshot, BUILTIN_PACKS },
};
