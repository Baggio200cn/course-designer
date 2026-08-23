/**
 * deliverable-manifest.service.js — 产出清单（2026-08-07 新增）
 *
 * ── 立项（老师实测发现）────────────────────────────────────────────────
 *   老师原话：「课后作业是实际上是 2 个（请看截图）」。
 *   他是从自己的《课程结构明细表》「作业次数」列数出来的：第 1–9 次课里只有 2 次有作业。
 *   而我们的批量是**每节产一份**——跑 9 节会产 9 份作业，其中 **7 份是废的**。
 *   微课同理（「数字人微课」列也不是每节都有）。
 *
 * ── 结论：产出数量由老师的表决定，不由节次数决定 ────────────────────────
 *   「每节一份」是我们的假设，不是老师的教学安排。凡是表里写了数量的阶段，
 *   一律以表为准；表里没写的（如教学设计、课件、讲稿）才按每节一份。
 *
 * ── 为什么要在点批量**之前**就显示 ──────────────────────────────────────
 *   老师要的是"点下去之前就知道会拿到什么"。事后才发现 7 份废文件，
 *   他还得花时间分辨哪些该留——这比不生成更糟。
 */

/** 阶段产出规则。basis 决定数量从哪来，写清楚是为了让老师能核对。 */
const STAGE_RULES = [
  { stage: 'design', label: '教学设计', per: 'lesson', basis: '每节一份' },
  { stage: 'ppt', label: '教学课件', per: 'lesson', basis: '每节一份' },
  { stage: 'lecture', label: '课堂讲稿', per: 'lesson', basis: '每节一份' },
  { stage: 'quiz', label: '在线测验', per: 'lesson', basis: '每节一份' },
  { stage: 'homework', label: '课后作业', per: 'column', column: 'homework', basis: '按结构表「作业次数」列' },
  { stage: 'video', label: '微课脚本', per: 'column', column: 'microVideo', basis: '按结构表「数字人微课」列' },
];

/** 课程级产出（不按节算） */
const COURSE_LEVEL = [
  { stage: 'schedule', label: '教学进度表', count: 1, basis: '整门课一份' },
  { stage: 'report', label: '教学实施报告', count: 1, basis: '整门课一份' },
];

const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

/**
 * build — 算出选中节次将产出什么。
 *
 * @param {Array}  scheduleRows  进度表行（须已带 homework / microVideo 等产出列）
 * @param {Array}  lessonNumbers 老师勾选的节次
 * @returns {{ lessons:number, items:Array, courseItems:Array, warnings:Array }}
 */
function build(scheduleRows, lessonNumbers = []) {
  const rows = Array.isArray(scheduleRows) ? scheduleRows : [];
  const want = new Set((Array.isArray(lessonNumbers) ? lessonNumbers : []).map(Number).filter(Boolean));
  const picked = want.size ? rows.filter((r) => want.has(Number(r.session))) : rows;
  const warnings = [];

  // 勾了但进度表里没有的节次——如实说出来，不要静默按 0 处理
  const missing = [...want].filter((n) => !rows.some((r) => Number(r.session) === n));
  if (missing.length) {
    warnings.push(`第 ${missing.join('/')} 次课在进度表里找不到，其产出数量无法核算`);
  }

  const items = STAGE_RULES.map((rule) => {
    if (rule.per === 'lesson') {
      return { ...rule, count: picked.length, detail: '' };
    }
    const hits = picked.filter((r) => num(r[rule.column]) > 0);
    const count = picked.reduce((a, r) => a + num(r[rule.column]), 0);
    // 列在表里完全缺失（不是值为 0）→ 说明这张表没有这一列，别让老师以为"确实是 0 份"
    const columnPresent = rows.some((r) => r[rule.column] !== undefined);
    if (!columnPresent) {
      return {
        ...rule,
        count: picked.length,
        detail: '⚠ 结构表里没有这一列，暂按每节一份估算',
        estimated: true,
      };
    }
    return {
      ...rule,
      count,
      detail: hits.length ? `第 ${hits.map((r) => r.session).join('/')} 次课` : '选中的节次里没有安排',
    };
  });

  return { lessons: picked.length, items, courseItems: COURSE_LEVEL.slice(), warnings };
}

/** 渲染成一行摘要，给按钮旁边用 */
function summarize(manifest) {
  if (!manifest || !manifest.items) return '';
  return manifest.items
    .filter((x) => x.count > 0)
    .map((x) => `${x.label} ${x.count}`)
    .join(' · ');
}

module.exports = { build, summarize, STAGE_RULES, COURSE_LEVEL };
