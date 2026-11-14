#!/usr/bin/env node
/*
 * verify-delivery-gate.js — 统一"交付前质量门禁"（2026-06 老师反馈系统性收口）
 *
 * 一次性拦截"坏件"，让老师永远拿不到：
 *   ① 英文 schema key 泄漏（信息图/任何产物文本：knowledge/skill/phaseN/pre/in…）
 *   ② keyContent 列表枚举符污染（"1." "2、" 双重编号）
 *   ③ 5 段教学法用时合计 ≠ 总时长
 *   ④ 学时 / 考核口径 跨产物不一致（design/ppt/lecture/video/report）
 *   ⑤ 配图乱码（Vision 真读图——可选，需 --vision + API）
 *
 * 用法：
 *   node scripts/verify-delivery-gate.js <交付目录>            # 确定性检查(①②③④)
 *   node scripts/verify-delivery-gate.js <交付目录> --vision   # 额外做配图乱码检查
 *
 * 也可被生产代码 require：const { checkBundle } = require('./verify-delivery-gate');
 */
const fs = require('fs');
const path = require('path');

const asArray = (x) => (Array.isArray(x) ? x : []);

// 复用信息图服务的 schema key 表
let SCHEMA_KEYS = ['knowledge', 'skill', 'emotion', 'quality', 'phase1', 'phase2', 'phase3', 'phase4', 'phase5',
  'pre', 'post', 'homework', 'case', 'instruction', 'task', 'dialogue', 'intent', 'teacheractivity',
  'studentactivity', 'duration', 'keypoints', 'difficulties', 'preclass', 'postclass', 'ideologicalelements'];
try {
  const ig = require('../src/main/services/infographic-card.service.js');
  if (ig.SCHEMA_KEY_ZH) SCHEMA_KEYS = Object.keys(ig.SCHEMA_KEY_ZH);
} catch { /* 用内置表 */ }

// ── 单项检查（纯函数，可单测 / 生产复用）────────────────────────────────
/** ① 英文 schema key 当可见标签泄漏 */
function checkEnglishKeyLeak(text, where) {
  const s = String(text || '');
  // 仅当 key 作为"标签文本"出现（>key< 或 key 紧贴中文/冒号），排除代码/类名
  const re = new RegExp('(>\\s*(' + SCHEMA_KEYS.join('|') + ')\\s*<)|((' + SCHEMA_KEYS.join('|') + ')\\s*[：:]\\s*[一-鿿])', 'i');
  const m = s.match(re);
  return m ? [{ level: 'block', code: 'english-key-leak', where, detail: `泄漏英文字段名标签：${m[0].slice(0, 40)}` }] : [];
}

/** ② keyContent 列表枚举符污染 */
function checkListPollution(keyContent, where) {
  const arr = Array.isArray(keyContent) ? keyContent : [];
  const bad = arr.filter((k) => /^\s*(?:[•·▸◦]\s*)?\d{1,2}[.、)）]/.test(String(k)));
  return bad.length ? [{ level: 'block', code: 'list-pollution', where, detail: `${bad.length} 条带枚举符前缀：${bad[0]}` }] : [];
}

/** ③ 5 段教学法用时合计 = 总时长 */
function parseMin(d) { const m = String(d || '').match(/(\d+)/); return m ? Number(m[1]) : 0; }
function checkPhaseSum(design, where, { minutesPerHour } = {}) {
  const phases = design?.inClass?.phases || [];
  if (phases.length === 0) return [];
  const sum = phases.reduce((s, p) => s + parseMin(p.duration), 0);
  const totalHours = Number(design?.lessonMeta?.totalHours) || 0;
  if (!totalHours) return [];
  // 2026-09-29 老师反馈（FDE 课 1 学时 = 60 分钟，120 分钟被误报「与 2节×40/45 不符」）：
  //   H14——每学时分钟数是老师在课程基本信息里填的学校标准，调用方有 notebook 时必须传进来按它核对。
  //   只有拿不到课程配置的旧调用方才回落到历史口径 40/45（广纺织 40 分钟，行为不变）。
  const per = Number(minutesPerHour) || 0;
  if (per > 0) {
    const expect = totalHours * per;
    return Math.abs(sum - expect) <= 2 ? [] : [{ level: 'block', code: 'phase-sum-mismatch', where,
      detail: `教学环节用时合计 ${sum} 分钟，与本节总时长不符（${totalHours} 学时 × ${per} 分钟 = ${expect} 分钟）` }];
  }
  const ok = [40, 45].some((p) => Math.abs(sum - totalHours * p) <= 2);
  return ok ? [] : [{ level: 'block', code: 'phase-sum-mismatch', where, detail: `5段用时合计 ${sum} 分钟，与总时长(${totalHours}节×40/45)不符` }];
}

/** ④ 学时跨产物一致 */
function checkHoursConsistency(bundle) {
  const hours = [];
  if (bundle.design?.lessonMeta?.totalHours) hours.push(['design', Number(bundle.design.lessonMeta.totalHours)]);
  if (bundle.pptMeta?.totalHours) hours.push(['ppt', Number(bundle.pptMeta.totalHours)]);
  if (bundle.video?.totalHours) hours.push(['video', Number(bundle.video.totalHours)]);
  const distinct = [...new Set(hours.map((h) => h[1]).filter((n) => n > 0))];
  return distinct.length > 1
    ? [{ level: 'block', code: 'hours-inconsistent', where: 'cross-artifact', detail: `学时跨产物不一致：${hours.map((h) => h[0] + '=' + h[1]).join(', ')}` }]
    : [];
}

// ── ⑤ 占位话术页（Codex 第2轮审计：第2节"本页围绕课堂目标进行结构化讲解"泛化页）────
//   根因：ppt-pipeline 缺 sourceDesignSection 时 prompt 字面"自由发挥" → AI 吐占位句。
//   这些是"看起来像 PPT、实则空"的坏件，必须硬拦不让导出。
const PLACEHOLDER_RE = new RegExp([
  '本页围绕课堂目标',
  '围绕课堂目标(进行|组织)?(结构化讲解|内容讲解|展开讲解)?',
  '结构化讲解',
  '组织内容讲解',
  '围绕(本节|课堂)?(主题|目标)(进行|展开)?讲解',
  '本页(内容|围绕).{0,8}(讲解|展开|组织)',
  // 2026-06-26 生产实锤（0613第2节P8 keyContent=["遵守反占位铁律",…]）：prompt 指令原文泄漏进正文
  '反占位铁律',
].join('|'));
/** 取一页所有可见文本（标题 + 概要 + keyContent 列表），用于占位检测 */
function pageVisibleText(p) {
  const parts = [p?.title, p?.summary];
  const kc = Array.isArray(p?.keyContent) ? p.keyContent : [];
  return [...parts, ...kc].map((x) => String(x || '')).join(' ');
}
/** ⑤a 单页占位话术 */
function checkPlaceholderPages(pages, where = '') {
  const out = [];
  asArray(pages).forEach((p, i) => {
    const no = Number(p?.pageNumber) || i + 1;
    if (PLACEHOLDER_RE.test(pageVisibleText(p))) {
      out.push({ level: 'block', code: 'placeholder-page', where: `${where} P${no}`,
        detail: `占位/泛化话术页（如"围绕课堂目标进行结构化讲解"），内容空洞不可交付` });
    }
  });
  return out;
}
// ⑤a' 空内容页（真机验证 2026-06-07 发现的真根因）：
//   占位话术"本页围绕课堂目标进行结构化讲解"并不在页 JSON 里，而是 src/main/export/ppt.js
//   在 keyContent/summary 为空时硬编码兜底注入（L126/L183/L481）。所以"占位"= 渲染期产物，
//   文本正则扫 JSON 扫不到。真正要拦的是**空内容页**——它导出时必然渲染成占位。
//   （课2 第2节限流兜底的 6 页 P1/2/3/5/7/9 即此类，旧门禁全部漏放。）
/** 页上是否已有真实渲染产物（配图/内容图阶段回贴的 imagePath/imageUrl——导出层只认这两个字段）*/
function pageHasRenderedImage(p) {
  return Boolean(String((p && p.imagePath) || '').trim() || String((p && p.imageUrl) || '').trim());
}
/** 页上是否声明了内容图（diagram JSON）*/
function pageDeclaresDiagram(p) {
  return !!(p?.diagram && (p.diagram.diagramType || p.diagram.type));
}
function pageIsEmptyContent(p) {
  const kc = Array.isArray(p?.keyContent) ? p.keyContent.filter((x) => String(x || '').trim()) : [];
  const sm = String(p?.summary || '').trim();
  // G3（2026-07-03）：diagram 豁免收紧为「已渲染的 diagram」——
  //   0613 a1 P7：diagram=flowchart 但配图阶段没跑到它，导出退化成空心文字页，旧豁免直接放行。
  //   JSON 里的 diagram 只是"内容计划"；导出时只有渲成了 imagePath 才真承载内容。
  const hasUsableDiagram = pageDeclaresDiagram(p) && pageHasRenderedImage(p);
  return kc.length === 0 && !sm && !hasUsableDiagram;
}
function checkEmptyContentPages(pages, where = '') {
  const out = [];
  asArray(pages).forEach((p, i) => {
    const no = Number(p?.pageNumber) || i + 1;
    const isStructural = ANCHOR_EXEMPT_RE.test(String(p?.pageType || '') + String(p?.title || ''));
    if (isStructural) return;
    if (pageIsEmptyContent(p)) {
      // G3：区分"真空页"和"声明了内容图但没渲染"——后者的修复动作是跑配图，不是重写文字
      const dgUnrendered = pageDeclaresDiagram(p) && !pageHasRenderedImage(p);
      out.push(dgUnrendered
        ? { level: 'block', code: 'diagram-not-rendered', where: `${where} P${no}`,
            detail: `内容图（${p.diagram.diagramType || p.diagram.type}）未渲染且正文为空 → 导出将退化成空心文字页，请先执行"一键生成配图"再导出` }
        : { level: 'block', code: 'empty-content-page', where: `${where} P${no}`,
            detail: `空内容页（keyContent+summary 皆空）→ 导出会被渲染成"围绕课堂目标组织内容讲解"占位文案，须重生成本页` });
    }
  });
  return out;
}

// ⑤a'' 回声空心页（L3 评分卡 rubric-ppt P2"双空心"· 2026-06-26 校准发现）：
//   0613 真测第1节 P7：subtitle="36 分钟实操练习排查隐患"，keyContent=[同一句] →
//   keyContent 非空（⑤a' 不触发）、也不含已知占位句式（⑤a 不触发）→ 双检漏放，
//   导出渲染成"同一句话重复 3 遍 + 大片空白"。同理全图版：正文仅一句图注、
//   被"有图不算空"豁免放行（图替代内容）。两种空心 = 同一缺陷：零信息增量。
//   规则：非结构页，剥掉「标题/副标题回声 + <6字碎片 + 自我重复」后实质要点 <2 条 = 空心。
//   AI 生图不豁免（装饰不是内容）；代码渲染 diagram 豁免（结构化数据本身就是内容）。
function _normEcho(s) {
  return String(s || '').toLowerCase().replace(/[\s，。、：:;；.·•\-—()（）「」『』*％%？?！!]/g, '');
}
/** 一页 keyContent 的回声剖析：strong=≥4字实质要点数，distinct=任意长度互异非回声条数 */
function _echoProfile(p) {
  const t = _normEcho(p?.title);
  const st = _normEcho(p?.subtitle);
  const seen = new Set();
  let strong = 0, distinct = 0;
  for (const raw of (Array.isArray(p?.keyContent) ? p.keyContent : [])) {
    const k = _normEcho(raw);
    if (k.length < 2) continue;                               // 空/单字噪声
    if (t && (k.includes(t) || t.includes(k))) continue;      // 标题回声
    if (st && (k.includes(st) || st.includes(k))) continue;   // 副标题回声
    if (seen.has(k)) continue;                                // 自我重复
    seen.add(k);
    distinct++;
    if (k.length >= 4) strong++;
  }
  return { strong, distinct };
}
/** 一页的"实质要点"数（≥4字、非回声、去重）*/
function substantivePointCount(p) {
  return _echoProfile(p).strong;
}
/** 空心判定（rubric-ppt P2）：实质要点<2 且 互异关键词<3。
 *  「消防/交通/食品」3 条互异关键词 = cards 版式有效信号（不拦）；
 *  「开启互查反馈交流」1 条改写副标题 = 零增量（拦）。 */
function pageIsHollow(p) {
  const c = _echoProfile(p);
  return c.strong < 2 && c.distinct < 3;
}
function checkEchoPages(pages, where = '') {
  const out = [];
  asArray(pages).forEach((p, i) => {
    const no = Number(p?.pageNumber) || i + 1;
    const isStructural = ANCHOR_EXEMPT_RE.test(String(p?.pageType || '') + String(p?.title || ''));
    if (isStructural) return;
    // G3（2026-07-03）：diagram 豁免收紧——只有「已渲染」的内容图才算内容在图里；
    //   0613 a1 P2：diagram=timeline 但没渲染、kc 只有 1 条回声，旧豁免直接放行成空心成品。
    const hasDiagram = pageDeclaresDiagram(p);
    if (hasDiagram && pageHasRenderedImage(p)) return;        // 已渲染的代码结构图：内容在图里
    if (pageIsEmptyContent(p)) return;                        // 全空页已由 ⑤a' 拦，不重复报
    if (pageIsHollow(p)) {
      out.push(hasDiagram
        ? { level: 'block', code: 'diagram-not-rendered', where: `${where} P${no}`,
            detail: `内容图（${p.diagram.diagramType || p.diagram.type}）未渲染且正文空心（实质要点<2条）→ 请先执行"一键生成配图"再导出` }
        : { level: 'block', code: 'hollow-echo-page', where: `${where} P${no}`,
            detail: `空心页（keyContent 剥掉标题回声/重复后实质要点<2条）→ 导出即"一句话重复+大片空白"或"图替代内容"，须重生成本页` });
    }
  });
  return out;
}

// ⑤a''' 页数量纲（G5 · rubric-ppt P10"重要"级 → warn 不 block）
//   区间来自 prompts/ppt-outline.md 广纺织标准表（1学时8-10 / 2学时10-14 / 4学时16-18）；
//   不知道学时时用宽松全局界 [8,22]（<8 任何学时都没讲透；>22 prompt 明令"严禁拆成 22+ 页"）。
//   0613 校准实测：2 学时只出 13 页时环节铺不满（P10 挂）——prompt 已双向约束，这里是检查兜底。
//   2 学时下界 12→10（rubric-ppt v0.3 · 2026-07-28）：MOOC 36 份定稿 29 份为 10 页精讲档
//   （约 2 学时/主题，fixtures/mooc-ref/facts.json），老师认可格式不能被门禁误伤。
//   2026-08-08 反模板化实验采纳后同步（同源三处：ppt-outline.md 结果区间 / quality.js /
//   本表）：页数由内容预算得出，同学时允许分化（实测轮1=16、轮2=14，三数不劣化）。
const PAGE_COUNT_BRACKETS = { 1: [7, 10], 2: [9, 16], 4: [15, 20] };
function checkPageCountSanity(pages, where = '', lessonHours = 0) {
  const n = asArray(pages).length;
  if (!n) return [];
  const bracket = PAGE_COUNT_BRACKETS[Number(lessonHours)] || null;
  const [lo, hi] = bracket || [8, 22];
  if (n >= lo && n <= hi) return [];
  const label = bracket ? `${lessonHours} 学时应 ${lo}-${hi} 页` : `任何学时都应在 ${lo}-${hi} 页内`;
  return [{ level: 'warn', code: 'page-count-out-of-range', where,
    detail: `总页数 ${n} 越界（${label}）：${n < lo ? '偏少=环节没铺满/没讲透' : '偏多=注水拆页'}，建议重生成大纲` }];
}

/** ⑤b "核心提炼"白框版式占比过高（版式单调，教学结构薄）*/
function checkLayoutMonotony(pages, where = '') {
  const arr = asArray(pages);
  if (arr.length < 5) return [];
  const distill = arr.filter((p) => /核心提炼/.test(String(p?.pageType || '')) || /核心提炼/.test(String(p?.title || ''))).length;
  const ratio = distill / arr.length;
  return ratio > 0.5
    ? [{ level: 'block', code: 'layout-monotony', where, detail: `${distill}/${arr.length} 页为"核心提炼"白框（占比 ${(ratio * 100).toFixed(0)}%>50%），版式单调，教学结构薄` }]
    : [];
}

// ── ⑥ 封面缺具体主题 ────────────────────────────────────────────────────
const GENERIC_TITLE_RE = /^(本节核心要点|课堂目标|课程封面|封面|标题页|未命名|课程标题|本课主题)?$/;
function pickCoverPage(pages) {
  const arr = asArray(pages);
  return arr.find((p) => /cover|封面|标题/.test(String(p?.pageType || ''))) || arr[0] || null;
}
/**
 * 2026-10-03 老师导出被拦「封面缺具体课程主题（当前="课程封面"）」：AI 偶尔把封面标题写成占位词；导出时封面本来就显示本节标题（成品保真 C），
 *   这里在门禁前用本节主题补上（判定与 checkCoverHasTopic 同一份规则）。返回 { changed, from, to }。
 */
function fillGenericCoverTitle(pages, topic) {
  const t = String(topic || '').trim();
  const cover = pickCoverPage(pages);
  if (!t || !cover || !checkCoverHasTopic(pages).length) return { changed: false };
  const from = String(cover.title || '');
  cover.title = t;
  return { changed: true, from, to: t };
}
function checkCoverHasTopic(pages, where = '') {
  const cover = pickCoverPage(pages);
  if (!cover) return [];
  const title = String(cover.title || '').trim();
  if (!title || GENERIC_TITLE_RE.test(title)) {
    return [{ level: 'block', code: 'cover-no-topic', where: `${where} 封面`, detail: `封面缺具体课程主题（当前="${title || '空'}"）` }];
  }
  return [];
}

// ── ⑦ 概览页教学环节 < 4 ────────────────────────────────────────────────
function checkOverviewSections(pages, where = '') {
  const overview = asArray(pages).find((p) => /overview|agenda|目录|概览|导航|纲要/.test(String(p?.pageType || '') + String(p?.title || '')));
  if (!overview) return [];   // 无概览页 → 不强求（有的设计不放概览）
  const n = Array.isArray(overview.keyContent) ? overview.keyContent.filter((x) => String(x || '').trim()).length : 0;
  // 2026-09-28：非五段课程（非广纺织）课件页锚到 phases.环节1..N——设计本身只有 3 个环节时，概览列 3 条是完整的，
  //   门槛取 min(4, 页面锚到的最大环节序号)。无 phases.环节N 锚点（广纺织 / 存量）→ 仍是 4（逐字不变）。
  const flexMaxPhase = asArray(pages).reduce((m, p) => {
    const mm = String(p?.sourceDesignSection || '').match(/^phases\.环节(\d+)$/);
    return mm ? Math.max(m, Number(mm[1])) : m;
  }, 0);
  const minSections = flexMaxPhase > 0 ? Math.min(4, flexMaxPhase) : 4;
  return n > 0 && n < minSections
    ? [{ level: 'block', code: 'overview-too-few', where: `${where} 概览`, detail: `概览页仅 ${n} 个教学环节（<${minSections}），结构过薄` }]
    : [];
}

// ── ⑧ 页面无素材锚点（sourceDesignSection）────────────────────────────────
//   H9 迁移安全：仅 design-first 笔记本（有任一页带锚点）才硬拦无锚点内容页；
//   纯 legacy（全无锚点）降级为 warning，避免旧笔记本无法导出。
const ANCHOR_EXEMPT_RE = /cover|封面|标题|ending|thanks|感谢|结束|目录|overview|agenda|概览|section|transition|过渡|章节封/;
function checkPageAnchors(pages, where = '') {
  const arr = asArray(pages);
  if (!arr.length) return [];
  const anyAnchored = arr.some((p) => String(p?.sourceDesignSection || p?.sourceSection || '').trim());
  const out = [];
  arr.forEach((p, i) => {
    const no = Number(p?.pageNumber) || i + 1;
    const isStructural = ANCHOR_EXEMPT_RE.test(String(p?.pageType || '') + String(p?.title || ''));
    if (isStructural) return;
    const hasAnchor = String(p?.sourceDesignSection || p?.sourceSection || '').trim();
    if (!hasAnchor) {
      out.push({
        level: anyAnchored ? 'block' : 'warn',
        code: 'page-no-anchor',
        where: `${where} P${no}`,
        detail: `内容页无教学设计锚点（sourceDesignSection），易自由编造` + (anyAnchored ? '' : '（legacy 笔记本，降级提醒）'),
      });
    }
  });
  return out;
}

// ── ⑨ 风格指纹（配图重平衡D·2026-06-08 理想课件对照）────────────────────────
//   理想课件是"实拍/实景图密集型"（8-19图/16-18页≈50%+视觉）。我们曾过度代码渲染→
//   一页一片白卡片(配图<7%)。本检查量化"配图丰富度"，过低则提醒（这正是本轮问题2的源头）。
function _isVisualPage(p) {
  return !!(String(p?.imagePath || p?.imageUrl || p?.cutoutImagePath || '').trim());
}
function checkStyleFingerprint(pages, where = '', courseTheme = null) {
  const arr = asArray(pages);
  // A confirmed reference supplies its own visual style and density.
  if (courseTheme?.confirmed === true || arr.some(p => p?.courseTheme?.confirmed === true)) return [];
  // 只看"内容页"（排除封面/目录/感谢/章节过渡这类天然少图的结构页）
  const contentPages = arr.filter((p) => !ANCHOR_EXEMPT_RE.test(String(p?.pageType || '') + String(p?.title || '')));
  if (contentPages.length < 5) return [];   // 页太少不评
  const visual = contentPages.filter(_isVisualPage).length;
  const ratio = visual / contentPages.length;
  const textOnly = contentPages.length - visual;
  const out = [];
  // 广纺织标准（2026-06-10，对齐理想课件实测：理想 ≥75% 页全幅实景图 + 16-18 页 + 纯文本 3-4 页）。
  //   门禁是"防回归地板"非"目标"——阈值设在能拦旧"一片代码卡片"问题(<20%图/11+文本/22+页)、
  //   又不烦正常课（含实训/规范这类天然多考核-数据页的课）的水平。目标 75% 写在 prompt 里引导。
  //   ① 全幅图占比 < 45% → 退回"代码卡片"观感（实训课天然多文本，放宽到 45%）
  if (ratio < 0.45) {
    out.push({ level: 'warn', code: 'low-image-richness', where: `${where} 整套`,
      detail: `配图过少：${contentPages.length} 个内容页仅 ${visual} 页有实景图（${(ratio * 100).toFixed(0)}% < 45%，广纺织目标≥75%）→ 退回纯代码卡片观感，把概念/场景页改 image-bleed 补无文字实景图` });
  }
  // ② 纯文本页过多（理想课件每节 3-4 页，实训课放宽到 7）
  if (textOnly > 7) {
    out.push({ level: 'warn', code: 'too-many-text-pages', where: `${where} 整套`,
      detail: `纯文本页 ${textOnly} 页 > 7（广纺织目标每节仅 3-4 页密集知识/数据用纯文本）→ 其余应转全幅实景图页` });
  }
  // ③ 页数注水（理想课件 4 学时 16-18 页；> 20 视为大纲拆太碎）
  if (arr.length > 20) {
    out.push({ level: 'warn', code: 'too-many-pages', where: `${where} 整套`,
      detail: `总页数 ${arr.length} > 20（页数应由内容预算决定；> 20 多半是大纲拆太碎）→ 合并偏空的文本页` });
  }
  return out;
}

/** 2026-10-01 标题 / 副标题里「3项核心能力」与本页要点条数不一致（warn，只报不改；规则唯一实现在 src/shared/ppt-count-consistency） */
function checkCountConsistency(pages, where = '') {
  return require('../src/shared/ppt-count-consistency').checkPagesCountMismatch(pages, where);
}

/**
 * 对一组 PPT 页做"导出前内容质检"（纯静态，不调 AI，符合 H3）。
 * 供生产 publication-contract 在导出前调用 → 把 block 项灌进 blockingIssues 硬拦截。
 * @returns {Array<{level,code,where,detail}>}
 */
function checkPptPagesForExport(pages, lessonLabel = '', opts = {}) {
  return [
    ...checkPlaceholderPages(pages, lessonLabel),
    ...checkEmptyContentPages(pages, lessonLabel),   // 真根因：空页→渲染期占位
    ...checkEchoPages(pages, lessonLabel),           // rubric-ppt P2 双空心：回声页/图替代内容
    ...checkPageCountSanity(pages, lessonLabel, Number(opts.lessonHours) || 0),  // G5：页数量纲（warn）
    ...checkLayoutMonotony(pages, lessonLabel),
    ...checkCoverHasTopic(pages, lessonLabel),
    ...checkOverviewSections(pages, lessonLabel),
    ...checkPageAnchors(pages, lessonLabel),
    ...checkStyleFingerprint(pages, lessonLabel, opts.courseTheme),   // 配图重平衡D：配图丰富度风格指纹
    ...checkCountConsistency(pages, lessonLabel),   // 2026-10-01 标题/副标题数字 ≠ 要点条数（warn，只报不改）
  ];
}

/**
 * 对一个"节课产物 bundle"做全部确定性检查。
 * bundle: { design, pptPages, pptMeta, video, infographicHtmls:[...], lessonLabel }
 */
function checkBundle(bundle) {
  const issues = [];
  const L = bundle.lessonLabel || '';
  if (bundle.design) {
    issues.push(...checkPhaseSum(bundle.design, `${L} design`, { minutesPerHour: bundle.minutesPerHour }));
  }
  (bundle.pptPages || []).forEach((p, i) => {
    issues.push(...checkListPollution(p.keyContent, `${L} PPT P${p.pageNumber || i + 1}`));
  });
  // 簇P0-2（Codex 第2轮）：占位/封面/概览/锚点 导出前质检
  issues.push(...checkPptPagesForExport(bundle.pptPages, `${L} PPT`));
  (bundle.infographicHtmls || []).forEach((h, i) => {
    issues.push(...checkEnglishKeyLeak(h, `${L} 信息图#${i + 1}`));
  });
  issues.push(...checkHoursConsistency(bundle));
  return { pass: issues.filter((x) => x.level === 'block').length === 0, issues };
}

// ── CLI：扫描交付目录 ────────────────────────────────────────────────
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function scanFolder(root) {
  const bundles = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const dir = path.join(root, d.name);
    const design = readJson(path.join(dir, '01-教学设计-结构化.json'));
    const ppt = readJson(path.join(dir, '02-PPT大纲.json'));
    const videoRaw = readJson(path.join(dir, '06-视频提示词.json'));
    const video = videoRaw?.product || videoRaw;
    // 信息图 HTML（设计阶段产物，可能在 docx 里——这里扫独立 html 若有）
    const infographicHtmls = [];
    if (!design && !ppt) continue;
    bundles.push({
      lessonLabel: d.name,
      design: design ? { ...design, lessonMeta: design.lessonMeta || { totalHours: 2 } } : null,
      pptPages: Array.isArray(ppt) ? ppt : [],
      pptMeta: { totalHours: design?.lessonMeta?.totalHours || 2 },
      video: video ? { totalHours: video.totalHours } : null,
      infographicHtmls,
    });
  }
  return bundles;
}

if (require.main === module) {
  const root = process.argv[2];
  if (!root || !fs.existsSync(root)) {
    console.error('用法: node scripts/verify-delivery-gate.js <交付目录> [--vision]');
    process.exit(2);
  }
  const bundles = scanFolder(root);
  let allIssues = [];
  for (const b of bundles) {
    const r = checkBundle(b);
    allIssues.push(...r.issues);
  }
  const blocks = allIssues.filter((x) => x.level === 'block');
  console.log(`\n═══ 交付前质量门禁：扫描 ${bundles.length} 个节课产物 ═══`);
  if (blocks.length === 0) {
    console.log('✅ 全部通过，可交付');
    process.exit(0);
  }
  console.log(`❌ ${blocks.length} 项阻断问题，不可交付：`);
  blocks.forEach((x) => console.log(`  [${x.code}] ${x.where}：${x.detail}`));
  process.exit(1);
}

module.exports = {
  checkBundle, checkEnglishKeyLeak, checkListPollution, checkPhaseSum, checkHoursConsistency, SCHEMA_KEYS,
  // 簇P0-2（Codex 第2轮）：导出前 PPT 页内容质检
  checkPptPagesForExport, checkPlaceholderPages, checkLayoutMonotony,
  checkCoverHasTopic, fillGenericCoverTitle, checkOverviewSections, checkPageAnchors, checkEmptyContentPages, checkStyleFingerprint, PLACEHOLDER_RE,
  // rubric-ppt P2 双空心（2026-06-26）：回声空心检测 + 空心谓词（pipeline 生成侧复用同一把尺）
  checkEchoPages, substantivePointCount, pageIsHollow, ANCHOR_EXEMPT_RE,
  // G3（2026-07-03）：diagram 渲染覆盖判据
  pageHasRenderedImage, pageDeclaresDiagram,
  // G5（2026-07-04）：页数量纲 warn
  checkPageCountSanity,
  // 2026-10-01：标题/副标题数字与要点条数一致（只报不改）
  checkCountConsistency,
};
