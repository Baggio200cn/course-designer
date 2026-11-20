/**
 * material-library.service.js — 教师备课空间 · 素材用途标签（2026-08-07 新增）
 *
 * ── 立项原因（老师原话）────────────────────────────────────────────────
 *   「第01环节可否参考 workbuddy 的思路，把课程资料准备环节改成"教师备课空间"，
 *     老师可以把自己电脑桌面的相关素材文件全部放进来，不限于教学进度环节的需求……
 *     其实就在我们的真实工作流开始前，素材库已经建立起来」
 *   「每个环节除了调用上一个环节确认的内容外，还可以去自动调用老师们准备的素材库资料，
 *     不至于说在讲课稿阶段，你没有上传历史教材，它审计你的相关性为 0%」
 *
 * ── 诊断：坏的不是存储，是消费 ────────────────────────────────────────────
 *   `notebook.courseMaterials` 本来就挂在课程上（不是挂在阶段上）。真正的问题是
 *   各阶段用得七零八落，而且分类是**面向进度表**设计的：
 *     ① 进度表  读全部素材                          ✅
 *     ② 教学设计 只读语境档案 + 进度表行             ❌ 从没读过原始素材
 *     ③ 教学课件 自成一套 referenceContext 通道      ⚠ 与素材库不通
 *     ④ 课堂讲稿 只读 kind='教材原文'                ⚠ 分类太窄，老师传了别的就 0%
 *     ⑤ 测验/作业 不读                               ❌
 *     ⑥ 教学报告 不读 → 只能合并前面或自己猜         ❌
 *
 * ── 设计：按用途打标签，不按阶段隔离 ──────────────────────────────────────
 *   一份教材原文，讲稿用它讲深、课件用它找案例、报告用它写依据。
 *   所以标签是**多选**的，决定"哪个阶段优先检索它"，但不禁止其他阶段用。
 *
 * ── 不变的纪律（老师 2026-08-07 强调）──────────────────────────────────
 *   「从教学设计开始，优先考虑的就是批量生产问题，成品文件的可溯源性、真实性、质量问题」
 *   → 素材库变大后**分心风险上升**：36 节课每节都从几十份素材里检索，检索不准就会
 *     把隔壁章节的内容注进来。所以纪律一条不放：
 *       · 确定性检索（关键词打分，不用 AI 筛）
 *       · 每次显示命中了哪份素材的第几段
 *       · 没命中就说没命中，绝不硬凑
 */

/** 用途标签。老师勾选，可多选。key 用于程序判定，label 给老师看。 */
const PURPOSE_TAGS = [
  { key: 'boundary', label: '定边界', hint: '课标 / 人培方案 / 专业教学标准 / 课程结构表 —— 决定讲什么、几节、多少学时' },
  { key: 'content', label: '讲内容', hint: '教材原文 / 参考书 / 实训指导书 —— 讲稿"讲深"的依据' },
  { key: 'example', label: '举例子', hint: '行业案例 / 数据报告 / 优秀作品 —— 课件和讲稿里的真实案例来源' },
  { key: 'style', label: '学样式', hint: '优秀课件 / 往期教案 —— **只取形式不取内容**，避免把别人的课搬进来' },
  { key: 'outcome', label: '报成效', hint: '实施数据 / 学生作品 / 评价记录 —— 教学实施报告的成效依据' },
];
const TAG_KEYS = PURPOSE_TAGS.map((t) => t.key);

/** 各阶段默认优先检索哪些标签（不禁止其他，只是排序靠前） */
const STAGE_PURPOSE = {
  material: ['boundary'],
  schedule: ['boundary'],
  design: ['boundary', 'content', 'example'],
  ppt: ['content', 'example', 'style'],
  lecture: ['content', 'example'],
  quiz: ['content'],
  homework: ['content', 'example'],
  video: ['example', 'style'],
  report: ['outcome', 'boundary', 'example'],
};

/** 旧 kind → 标签。老数据没有 tags，靠这张表推导，不让老师重新标一遍。 */
const KIND_TO_TAGS = {
  课程标准: ['boundary'],
  人才培养方案: ['boundary'],
  专业教学进程表: ['boundary'],
  国家专业教学标准: ['boundary'],
  教材目录: ['boundary', 'content'],
  教材原文: ['content'],
  '网络素材·已确认': ['content', 'example'],
  其他: [],
};

/** 文件名兜底推断（老数据 kind='其他' 时用）。宁可少标，不乱标。 */
const NAME_HINTS = [
  { re: /课标|课程标准/, tags: ['boundary'] },
  { re: /人才培养|培养方案/, tags: ['boundary'] },
  { re: /进程表|教学进程/, tags: ['boundary'] },
  { re: /专业教学标准|国标/, tags: ['boundary'] },
  { re: /教材|课本|讲义|参考书/, tags: ['content'] },
  { re: /实训|指导书|操作手册|规范/, tags: ['content'] },
  { re: /案例|白皮书|报告|数据/, tags: ['example'] },
  { re: /课件|ppt|教案/i, tags: ['style'] },
  { re: /成绩|出勤|评价|作品集/, tags: ['outcome'] },
];

/**
 * deriveTags — 取一份素材的用途标签。
 * 优先老师手动标注的 tags；没有则由 kind 推导；再没有则看文件名；都推不出就返回空数组
 * （**空是合法值**——宁可让老师补标，也不要乱标把无关素材塞进检索）。
 */
function deriveTags(m) {
  if (!m || typeof m !== 'object') return [];
  if (m.materialIntakeReview?.excluded) return [];
  // Adopted industry context is still an example/style reference. A later AI
  // classification must not silently turn unverified statistics into curricula.
  if (m.webProvenance?.classification === 'industry-context') return (Array.isArray(m.tags) ? m.tags : ['example']).filter(tag => ['example', 'style'].includes(tag));
  const manual = Array.isArray(m.tags) ? m.tags.filter((t) => TAG_KEYS.includes(t)) : [];
  if (Array.isArray(m.tags)) return manual;
  const byKind = KIND_TO_TAGS[String(m.kind || '')] || [];
  if (byKind.length) return byKind.slice();
  const name = String(m.fileName || '');
  for (const h of NAME_HINTS) if (h.re.test(name)) return h.tags.slice();
  return [];
}

/**
 * selectForPurpose — 按用途挑素材。
 * @param {Array}  materials
 * @param {string|string[]} purposes  标签 key，或 stage 名（自动映射）
 * @param {object} [opts] { strict=false }  strict=true 时只要命中标签的；否则未打标的也附在后面
 * @returns {Array} 命中的排前面，未打标的排后面（都带 _tags 便于界面显示）
 */
function selectForPurpose(materials, purposes, opts = {}) {
  const list = (Array.isArray(materials) ? materials : []).filter((m) => m && !m.materialIntakeReview?.excluded && String(m.text || '').trim());
  const project = material => require('./material-use-projection.service').projectMaterialForUse(material, { lessonNumber: opts.lessonNumber });
  let want = [];
  if (typeof purposes === 'string') {
    want = STAGE_PURPOSE[purposes] || (TAG_KEYS.includes(purposes) ? [purposes] : []);
  } else if (Array.isArray(purposes)) {
    want = purposes;
  }
  if (!want.length) return list.map((m) => ({ ...project(m), _tags: deriveTags(m) }));

  const hit = [];
  const rest = [];
  for (const m of list) {
    const tags = deriveTags(m);
    const withTags = { ...m, _tags: tags };
    if (tags.some((t) => want.includes(t))) hit.push(withTags);
    // Only genuinely unclassified legacy materials may fall back. Explicit uses
    // (including an empty teacher selection) never authorize another use.
    else if (!tags.length && !Array.isArray(m.tags)) rest.push(withTags);
  }
  // 命中的按"标签匹配数"降序——匹配得越准越靠前
  hit.sort((a, b) => b._tags.filter((t) => want.includes(t)).length - a._tags.filter((t) => want.includes(t)).length);
  return (opts.strict ? hit : hit.concat(rest)).map(project);
}

/** 备课空间体检：告诉老师"你的素材库能撑起哪些阶段、哪些阶段还缺料"。零 AI 调用。 */
function auditLibrary(materials) {
  const list = (Array.isArray(materials) ? materials : []).filter((m) => m && !m.materialIntakeReview?.excluded && String(m.text || '').trim());
  const byTag = {};
  TAG_KEYS.forEach((k) => { byTag[k] = []; });
  const untagged = [];
  list.forEach((m) => {
    const tags = deriveTags(m);
    if (!tags.length) untagged.push(m.fileName || '(未命名)');
    tags.forEach((t) => { if (byTag[t]) byTag[t].push(m.fileName || '(未命名)'); });
  });
  const coverage = PURPOSE_TAGS.map((t) => ({
    key: t.key,
    label: t.label,
    hint: t.hint,
    count: byTag[t.key].length,
    files: byTag[t.key].slice(0, 5),
    ok: byTag[t.key].length > 0,
  }));
  const stages = Object.keys(STAGE_PURPOSE).map((s) => {
    const need = STAGE_PURPOSE[s];
    const missing = need.filter((k) => byTag[k].length === 0);
    return { stage: s, need, missing, ready: missing.length === 0 };
  });
  return {
    total: list.length,
    totalChars: list.reduce((a, m) => a + String(m.text || '').length, 0),
    coverage,
    untagged,
    stages,
  };
}

module.exports = {
  PURPOSE_TAGS,
  TAG_KEYS,
  STAGE_PURPOSE,
  deriveTags,
  selectForPurpose,
  auditLibrary,
  _internal: { KIND_TO_TAGS, NAME_HINTS },
};
