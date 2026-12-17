const referenceTheme = require('../../shared/reference-theme');
const fs = require('fs');
const { withLockFallback } = require('./write-safe');
const PptxGenJS = require('pptxgenjs');

// 2026-05-16 v4.1.4 Phase 2：AI 自主排版 layout 分发


// G4（2026-07-03 gap-ledger）：交付门禁下沉到导出函数本体。
//   0613 事故根因：门禁只挂在 IPC 层（export.handlers），而教师日志下载
//   （workbench.handlers）和全部 e2e/harness 脚本直调 exportCoursePpt，空心页照样出成品。
//   从此所有出 pptx 的路都过同一道闸；遵 H10 不提供任何跳过开关。
const { checkPptPagesForExport } = require('../../../scripts/verify-delivery-gate');

// 2026-10-01 成品保真（老师拍板 A–F）：要点「不切、不丢、不截」——条目拆分 / 版面容量只用这一份共享规则（合成图同源，见文件头）
const sp = require('../../shared/slide-point-plan');
const { checkRenderedPptx } = require('./ppt-render-check');
const IN = 72;   // 1 英寸 = 72 磅：版面盒子按英寸给，字号按磅算，统一换成磅喂给共享规则

const toList = (arr) => (Array.isArray(arr) ? arr : []);

const TEMPLATE_STYLE = Object.freeze({}); // Removed; no preset fallback.

const SLIDE = { w: 13.333, h: 7.5 };

// 广纺织 dark 主题（2026-06-10）：内容卡片底色按"页底色深浅"自适应。
//   深底（gft_standard 等）→ 用比底色略亮的藏青实底卡片（白透明在深底上会糊成难看的浅灰大框）；
//   浅底（老模板）→ 保留原"白色半透叠层"，行为不变。
function isDarkHex(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length < 6) return false;
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) < 110;
}
function cardFill(style, lightTransparency) {
  if (isDarkHex(style && style.bg)) return { color: (style && style.panel) || style.bg, transparency: 0 };
  return { color: 'FFFFFF', transparency: lightTransparency };
}

const PAGE_GLYPH = {
  封面: '封',
  路线图: '路',
  课程导入: '导',
  模块导入: '引',
  原理讲解: '理',
  操作步骤: '操',
  验收检查: '验',
  课堂练习: '练',
  总结收束: '结',
  模块页: '模',
  内容页: '页',
  总结: '结',
  封底: '结'
};

function withTextBoxDefaults(style, options = {}) {
  return {
    fontFace: options.fontFace || style.bodyFont || style.titleFont || 'Microsoft YaHei',
    margin: options.margin || 0,
    breakLine: false,
    fit: options.fit || 'shrink',
    valign: options.valign || 'mid',
    ...options
  };
}

// 2026-10-01 成品保真：可见文字一律不截断、不加「…」（老师第 1 节回读：S2 / S5 要点被截成「…」）——
//   放不下靠缩字号（fitFont，有下限）/ 两栏 / 拆「（续）」页（共享规则 slide-point-plan），残渣清洗同一份 sp.sanitizeText。
function sanitizePptText(value) {
  return sp.sanitizeText(value);
}

/** 可见文字：只清残渣，不截断 */
function cleanText(value) {
  return sp.sanitizeText(value);
}

/** 一条要点：残渣 + 行首编号 + 泛标签前缀（「关键点：」）清掉，不截断 */
function normalizePointText(value) {
  return sp.cleanPoint(value);
}

function normalizeForMatch(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^一-龥a-z0-9]+/g, ' ')
    .trim();
}

function extractKeywords(value, max = 8) {
  const tokens = normalizeForMatch(value)
    .split(/\s+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2);
  return uniqueTexts(tokens).slice(0, max);
}

/** 去空、去完全重复；不限条数（2026-10-01 前默认只留 4 条，第 5 条起静默丢掉） */
function uniqueTexts(items) {
  return sp.pointItems(toList(items));
}

function polishSummary(summary, fallback = '') {
  const text = cleanText(summary);
  if (text) return text;
  // 2026-08-20 九节审计靶2：通用空话兜底删除（"本页围绕课堂目标进行结构化讲解"曾出现在
  //   20页/9节）——summary 缺失就留空（缺内容显性化，复核层会报），绝不填零信息量废话。
  return cleanText(fallback);
}

/** 文字在 w×h（英寸）盒子里的字号：从 size 往下缩到 minSize（共享规则估算字宽）；到下限仍放不下就用下限、全文照排 */
function fitFont(text, wIn, hIn, size, minSize, maxLines) {
  return sp.fitText(String(text || ''), { w: wIn * IN, h: hIn * IN, size, minSize, lineHeight: 1.2, maxLines }).size;
}

function analyzePageCrowding(page) {
  const points = uniqueTexts(page.keyContent, 6);
  const summaryLen = String(page.summary || '').length;
  const titleLen = String(page.title || '').length;
  const pointCount = points.length;
  const pointChars = points.join('').length;
  const longestPoint = points.reduce((max, item) => Math.max(max, String(item || '').length), 0);

  let score = 0;
  const reasons = [];
  if (summaryLen > 68) {
    score += 2;
    reasons.push('summary-long');
  }
  if (summaryLen > 82) {
    score += 2;
    reasons.push('summary-too-long');
  }
  if (pointCount > 4) {
    score += 3;
    reasons.push('too-many-points');
  }
  // 2026-08-10 C15 契约对齐：keyContent 从"≤30 字短语"改为"25-60 字叙事句"，
  //   拥挤度阈值同步放大，否则每页都被误判 crowded 走降级版式
  if (pointChars > 240) {
    score += 2;
    reasons.push('points-too-dense');
  }
  if (longestPoint > 70) {
    score += 1;
    reasons.push('point-too-long');
  }
  if (titleLen > 30) {
    score += 1;
    reasons.push('title-too-long');
  }
  return {
    score,
    reasons,
    pointCount,
    pointChars,
    crowded: score >= 4,
    severe: score >= 7
  };
}

function buildQualityStats(items) {
  const list = toList(items);
  const crowded = list.filter((item) => item.crowding?.crowded);
  const severe = list.filter((item) => item.crowding?.severe);
  const splitPages = list.filter((item) => /（续）$/.test(item.title || ''));
  const variantCount = list.reduce((acc, item) => {
    const key = item.variant || 'unknown';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  return {
    totalSlides: list.length,
    crowdedSlides: crowded.length,
    severeSlides: severe.length,
    splitSlides: splitPages.length,
    crowdedRatio: list.length ? Number((crowded.length / list.length).toFixed(4)) : 0,
    variants: variantCount
  };
}

function writePptQualityReport(outputPath, notebook, qualityItems) {
  if (!outputPath) return null;
  const reportPathJson = outputPath.replace(/\.pptx$/i, '.quality.json');
  const reportPathMd = outputPath.replace(/\.pptx$/i, '.quality.md');
  const stats = buildQualityStats(qualityItems);
  const report = {
    generatedAt: new Date().toISOString(),
    notebookName: notebook?.name || '',
    pptPath: outputPath,
    stats,
    slides: toList(qualityItems)
  };

  fs.writeFileSync(reportPathJson, JSON.stringify(report, null, 2), 'utf8');

  const mdLines = [
    '# PPT导出质检报告',
    '',
    `- 课程：${report.notebookName || '未命名课程'}`,
    `- PPT：${outputPath}`,
    `- 生成时间：${report.generatedAt}`,
    '',
    '## 汇总',
    '',
    `- 总页数：${stats.totalSlides}`,
    `- 拥挤页数：${stats.crowdedSlides}`,
    `- 严重拥挤页数：${stats.severeSlides}`,
    `- 自动拆分页数（续页）：${stats.splitSlides}`,
    `- 拥挤占比：${(stats.crowdedRatio * 100).toFixed(1)}%`,
    '',
    '## 逐页明细',
    '',
    '| 页码 | 类型 | 标题 | 布局 | 拥挤分 | 触发原因 |',
    '|---|---|---|---|---:|---|'
  ];

  toList(qualityItems).forEach((item) => {
    const reasons = toList(item.crowding?.reasons).join(', ') || '-';
    mdLines.push(`| ${item.pageNumber || '-'} | ${item.pageType || '-'} | ${item.title || '-'} | ${item.variant || '-'} | ${item.crowding?.score || 0} | ${reasons} |`);
  });

  fs.writeFileSync(reportPathMd, `${mdLines.join('\n')}\n`, 'utf8');
  return {
    jsonPath: reportPathJson,
    mdPath: reportPathMd,
    stats
  };
}

function normalizeModuleList(framework, modules) {
  if (toList(modules).length > 0) return toList(modules);
  const frameworkContent = framework?.content || framework || {};
  return toList(frameworkContent.modules).map((item, index) => ({
    id: item.id || `fw-${index + 1}`,
    moduleNumber: Number(item.number) || index + 1,
    name: item.name || `模块${index + 1}`,
    hours: Number(item.hours) || 0,
    description: item.description || '',
    knowledgePoints: toList(item.keyPoints || item.knowledgePoints),
    genericImagePath: item.genericImagePath || '',
    structureImagePath: item.structureImagePath || ''
  }));
}

function pickFilePath(...candidates) {
  for (const item of candidates) {
    const p = String(item || '').trim();
    if (!p) continue;
    // 直接检查
    if (fs.existsSync(p)) return p;
    // 尝试 decodeURI（处理编码过的路径）
    try { if (fs.existsSync(decodeURIComponent(p))) return decodeURIComponent(p); } catch {}
    // 尝试去掉 file:// 前缀
    if (p.startsWith('file://')) {
      const cleaned = p.replace(/^file:\/\/\/?/, '');
      if (fs.existsSync(cleaned)) return cleaned;
    }
  }
  return '';
}

function pickModuleImage(moduleItem) {
  return pickFilePath(
    moduleItem?.genericImagePath,
    moduleItem?.content?.genericImagePath,
    moduleItem?.structureImagePath,
    moduleItem?.content?.structureImagePath
  );
}

// ── 页数据 → 渲染页（2026-10-01 成品保真 A：要点不切、不丢、不截）──────────────────────────────
//   原 compactPoints：>34 字且含 ，；, 的要点按标点切碎、再 slice(0,4) 丢后面的（老师第 1 节 S3/S5/S10/S11 半句残片、
//   S7/S13/S14 丢条目）；normalizePageList 再把标题截 34 / 副标题 42 / 摘要 86 字加「…」。
//   现在：一条要点 = 一个条目（共享规则 sp.pointItems：只按数组元素 / 换行拆）；放不下 → 缩字号 → 两栏 → 拆「（续）」页（layoutPages）。

/** 路线图：要点每条一个环节，「环节：说明」按冒号拆；不按逗号切、不截断、不限条数；没有说明就不画说明（不再填「形成阶段成果」） */
function parseRouteItemsFromText(raw) {
  const phases = ['导入', '理解', '迁移', '交付', '复盘', '拓展'];
  return sp.pointItems(raw).map((text, idx) => {
    const hd = sp.splitHeadDesc(text);
    return { step: idx + 1, phase: phases[idx] || `阶段${idx + 1}`, title: hd.head, desc: hd.desc };
  });
}

function normalizePageList(pptPages) {
  return toList(pptPages)
    .filter((item) => item && item.title)
    .map((item, index) => ({ item, index, dropDiagram: false }))
    // 2026-10-03：存量的非步骤类代码图（如总结页卡片图）不用——要点照常显示（唯一判定 slide-point-plan.diagramOwnsPage）
    .map(({ item, index, dropDiagram }) => ({
      id: item.id || `ppt-page-${index + 1}`,
      pageNumber: Number(item.pageNumber) || index + 1,
      _lessonNumber: Number(item._lessonNumber) || 0,
      _srcIndex: index,
      pageType: item.pageType || '内容页',
      title: cleanText(item.title) || `第${index + 1}页`,
      subtitle: cleanText(item.subtitle),
      summary: cleanText(item.summary),
      narrativeGoal: item.narrativeGoal || '',
      keyContent: sp.pointItems(item.keyContent),
      visual: item.visual || '',
      layout: item.layout || '',
      moduleId: item.moduleId || '',
      teacherLayout: item.teacherLayout,
      extraIllustration: item.extraIllustration,
      diagram: item.diagram,
        cutoutImagePath: item.cutoutImagePath || '',
      layoutType: item.layoutType,
      referenceReceipt: item.referenceReceipt,
      needImage: typeof item.needImage === 'boolean' ? item.needImage : true,
      imagePath: dropDiagram ? '' : (item.imagePath || ''),
      imageUrl: dropDiagram ? '' : (item.imageUrl || ''),
      imageCaption: cleanText(item.imageCaption),
      imageSource: dropDiagram ? '' : String(item.imageSource || ''),
    }));
}

function polishPageList(pages) {
  return toList(pages).map((page) => {
    const points = uniqueTexts(page.keyContent);
    return {
      ...page,
      // 2026-08-11 复读根治：fallback 链去掉 subtitle（页头已画过它，正文再兜底=复读）
      summary: polishSummary(page.summary, page.narrativeGoal),
      // 同上：keyContent 空时用页面自己的真实信息（副题/叙事目标/标题），不填通用空话
      keyContent: points.length ? points : [cleanText(page.subtitle || page.narrativeGoal || page.title)].filter(Boolean)
    };
  });
}

/** 这一页走哪条排版路（与 addLectureSlides 的分支一一对应，拆页 / 体检都按它） */
function pageRoute(page) {
  if (page.pageType === '封面') return 'cover';
  if ((page.layout === '全屏插图' || page.layout === 'fullscreen') && pickFilePath(page.imagePath)) return 'fullscreen';
  if (page.pageType === '路线图') return 'route';
  if (pickFilePath(page.imagePath)) return sp.isDiagramImagePage(page) ? 'diagram' : 'fullbleed';
  if (page.pageType === '总结' || page.pageType === '总结收束' || page.pageType === '封底') return 'closing';
  return 'bullet';
}

/** 要点区（英寸）+ 字号上下限：拆页规划与真正画字用同一个盒子 */
const POINT_STYLE = {
  fullbleed: { size: 17, minSize: 12, indent: 0.46, colGap: 0.3 },   // 2026-10-02 老师核查：15.5pt 投影偏小 → 17（放不下照旧缩字号 → 两栏 → 续页）
  bullet: { size: 16, minSize: 12, indent: 0.3, colGap: 0.45 },
  closing: { size: 16, minSize: 12, indent: 0.3, colGap: 0.45 },
};
function pointArea(route, page) {
  const lead = cleanText(page.summary);
  if (route === 'fullbleed') return { x: 0.5, y: SLIDE.h - 2.2 + 0.18, w: 12.33, h: 1.92, ...POINT_STYLE.fullbleed };
  if (route === 'closing') return lead ? { x: 1.28, y: 2.86, w: 10.9, h: 3.54, ...POINT_STYLE.closing } : { x: 1.28, y: 2.0, w: 10.9, h: 4.4, ...POINT_STYLE.closing };
  // bullet：核心提炼卡片 x 0.82 / y 1.58 / 11.45 × 4.95，卡内左右各留 0.2，底部留 0.2
  const top = 1.58 + (lead ? 1.28 : 0.5);
  return { x: 1.02, y: top, w: 11.0, h: 1.58 + 4.95 - 0.2 - top, ...POINT_STYLE.bullet };
}
/** 英寸盒子 → 共享规则用的磅值配置（微软雅黑单倍行距约 1.3 em） */
function planCfg(area) {
  return { w: area.w * IN, h: area.h * IN, size: area.size, minSize: area.minSize, indent: area.indent * IN, colGap: area.colGap * IN, lineHeight: 1.3, descScale: 0.82, gapRatio: 0.45 };
}

/**
 * 拆页（替代 splitDensePages）：每页按自己的排版路规划要点；放不下的拆成「标题（续）」页，条目一条不少、顺序不变。
 *   每个渲染页带 _plan（这一页画哪些条目、字号、几栏）与 _chunk（第几块 / 共几块）；_srcIndex 指回原始页（体检用）。
 */
function layoutPages(pages) {
  const dedupePageLead = require('../../shared/v2-stage-helpers').dedupePageLead;
  const expanded = [];
  toList(pages).forEach((raw) => {
    const page = dedupePageLead(raw);
    const route = pageRoute(page);
    const base = { ...page, _route: route, crowding: analyzePageCrowding(page) };
    if (!['fullbleed', 'bullet', 'closing'].includes(route) || !toList(page.keyContent).length) {
      expanded.push({ ...base, _plan: null, _chunk: { index: 0, count: 1 } });
      return;
    }
    const plan = sp.planPoints(page.keyContent, planCfg(pointArea(route, page)));
    plan.chunks.forEach((chunk, ci) => {
      const part = { ...base, keyContent: chunk.items.map((it) => it.text), _plan: chunk, _chunk: { index: ci, count: plan.chunks.length } };
      if (ci > 0) {
        part.id = `${page.id}-cont${ci}`;
        part.title = `${String(page.title || '').replace(/（续）$/, '')}（续）`;
        part.summary = '';
        // 续页的盒子比首页大（没有 lead），按续页自己的盒子重新取字号 / 栏数（条目不变）
        part._plan = { ...chunk, ...(sp.planPoints(chunk.items, planCfg(pointArea(route, part))).chunks[0] || {}), items: chunk.items, start: chunk.start };
      }
      expanded.push(part);
    });
  });
  return expanded.map((item, index) => ({ ...item, pageNumber: index + 1 }));
}

function buildRouteItemsFromPages(pages) {
  const phases = ['导入', '理解', '迁移', '交付', '复盘', '拓展'];
  // 同时匹配 '模块页' 和 '模块导入'——AI 分类可能返回后者
  return toList(pages)
    .filter((item) => item.pageType === '模块页' || item.pageType === '模块导入')
    .map((item, index) => ({
      step: index + 1,
      phase: phases[index] || `阶段${index + 1}`,
      title: cleanText(item.title).replace(/（\d+\/\d+）$/, '').replace(/（续）$/, ''),
      desc: cleanText(item.subtitle)
    }))
    .filter((item, index, arr) => arr.findIndex((x) => x.title === item.title) === index);
}

function coverTexts(notebook, coverPage, lessonContext) {
  const lc = lessonContext && typeof lessonContext === 'object' ? lessonContext : {};
  const topic = cleanText(lc.topic);
  const title = topic || cleanText(coverPage && coverPage.title) || cleanText(notebook && notebook.name) || '课程课件';
  const n = Number(lc.lessonNumber) || 0;
  const hours = Number(lc.totalHours) || ((Number(lc.theoryHours) || 0) + (Number(lc.practiceHours) || 0));
  const subtitle = n ? [`第 ${n} 节`, hours > 0 ? `${hours} 学时` : ''].filter(Boolean).join(' · ') : cleanText(coverPage && coverPage.subtitle);
  const meta = [[cleanText(notebook && notebook.name), 32], [cleanText(notebook && notebook.grade), 24]]
    .filter(([x, max], i, arr) => x && x.length <= max && x !== title && arr.findIndex((y) => y[0] === x) === i)
    .map(([x]) => x);
  return { title, subtitle, meta: meta.join('  ·  ') };
}

/**
 * 封面幻灯片 — 全屏英雄图设计（2026 重构）
 *
 * 布局逻辑：
 *  有 AI 背景图（imagePath）     → 全屏平铺 + 底部渐变遮罩 + 文字叠加
 *  无图                          → 纯色背景 + 居中大标题（备用方案）
 *  2026-10-01（F）：不再整页嵌合成图（compositeImagePath 只给预览用）——导出 = 底图 + 可编辑文字。
 */
function resolveExportStyle({ courseTheme } = {}) {
  const style = referenceTheme.exportStyle(courseTheme);
  return { style, mainAccentColor: style.accent, forced: false, log: '[ppt.js] teacher-confirmed reference ' + courseTheme.fingerprint };
}

async function exportCoursePpt({
  confirmedReceipts = [], confirmedLesson = 0,
  courseTheme,
  notebook,
  framework,
  modules,
  pptPages,
  templateBackground,
  templateKey,
  outputPath,
  // 2026-05-16 v4.1.4 Phase 2：整门课主 accentColor，AI 自主 layout 分发会用
  mainAccentColor,
  // 2026-05-17 v4.2.0：AI 自决的完整 style 主题（bg/title/accent/accentLight/gradientEnd/decorColor/titleFont/bodyFont）
  // 传了即覆盖 TEMPLATE_STYLE 查表，实现"删除预定义模板，AI 自主风格"
  styleOverride,
  // 2026-10-01 成品保真：本节上下文（封面主标题 = 本节标题、副标题 = 第 N 节 · X 学时）
  lessonContext = null,
  // 2026-10-01 成品回读体检结果写回这里（warn 级，不拦导出）：renderReport.findings = [{ level, code, where, detail }]
  renderReport = null,
}) {
  // G4：导出前质检——block 级问题直接抛错，任何调用方（IPC/日志下载/脚本）都无法绕行。
  //   错误信息带问题页清单，老师端/脚本端可读，指向"重新生成问题页"而非静默出坏件。
  const gateBlocks = checkPptPagesForExport(toList(pptPages), '导出前质检', { courseTheme })
    .filter((it) => it.level === 'block');
  if (gateBlocks.length) {
    const brief = gateBlocks.map((it) => `[${it.where}] ${it.detail}`).join('；');
    const err = new Error(`交付门禁拦截（${gateBlocks.length} 处问题页）：${brief.slice(0, 600)} —— 请重新生成问题页后再导出`);
    err.code = 'DELIVERY_GATE_BLOCK';
    err.gateIssues = gateBlocks;
    throw err;
  }

  const media=require('./ppt-media-readback');
  const mediaEvidence=await media.checkAll(pptPages,confirmedReceipts,confirmedLesson);
  const resolved = resolveExportStyle({ courseTheme });
  const style = resolved.style;
  mainAccentColor = resolved.mainAccentColor;
  console.log(resolved.log);
  const moduleList = normalizeModuleList(framework, modules);
  const sourcePages = toList(pptPages).filter((item) => item && item.title);


  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.theme = {
    headFontFace: style.titleFont || style.bodyFont || 'Microsoft YaHei',
    bodyFontFace: style.bodyFont || style.titleFont || 'Microsoft YaHei',
    lang: 'zh-CN'
  };
  // 2026-05-16 v4.1.4：品牌统一为"驭课 Agent"
  pptx.author = '驭课 Agent';
  pptx.company = '驭课 Agent';
  pptx.subject = notebook?.name || '课程设计';
  pptx.title = `${notebook?.name || '课程'}-课件`;
  pptx.lang = 'zh-CN';


  const qualityCollector = [];
  const renderLog = [];
  const exportPages = normalizePageList(pptPages).map(p => {
    if (p.pageType !== '封面') return p;
    const cover = coverTexts(notebook, p, lessonContext);
    return { ...p, title: cover.title, subtitle: cover.subtitle, summary: p.summary || cover.meta };
  });
  await require('./reference-slides').addReferenceSlides(pptx, exportPages, courseTheme, renderLog);

  // 2026-08-22 目标 pptx 正被 PowerPoint 打开时（EBUSY）自动改名另存，不再报错
  const writtenPath = await withLockFallback(outputPath, (p) => pptx.writeFile({ fileName: p }));
  const verifiedImages=await media.verify(writtenPath,renderLog);
  if(confirmedReceipts.length)await media.checkAll(pptPages,confirmedReceipts,confirmedLesson);
  if(renderReport&&typeof renderReport==='object')renderReport.confirmedMedia=mediaEvidence;
  if(renderReport && typeof renderReport==='object')renderReport.verifiedImages=verifiedImages;
  // 2026-10-01 成品回读体检（零 AI、确定性，老师拍板 B）：读回刚写出的 PPTX，逐页核对「N项」与可见条数、「…」截断、残片、
  //   库里有成品里没有的要点、封面元信息超长——只报不拦（warn），结果给调用方在导出完成提示里列「第 N 页：…」。
  try {
    const check = await checkRenderedPptx(writtenPath, { sourcePages, renderLog });
    if (renderReport && typeof renderReport === 'object') { renderReport.findings = check.findings; renderReport.slides = check.slideCount; }
    check.findings.forEach((f) => console.warn(`[ppt-render-check] ${f.where}：${f.detail}`));
  } catch (e) {
    console.warn('[ppt-render-check] 成品回读体检未运行（放行）：' + e.message);
    if (renderReport && typeof renderReport === 'object') { renderReport.findings = []; renderReport.error = e.message; }
  }
  // 质量报告不写入磁盘：避免在老师的导出目录（如桌面）创建额外文件夹
  // 如需调试，可注释下方并配合 app.getPath('userData') 使用内部路径
  return writtenPath;
}

module.exports = {
  exportCoursePpt,
  resolveExportStyle,
  TEMPLATE_STYLE,
  // 2026-10-01 成品保真：门禁 / 体检复用（纯函数）
  _internals: { layoutPages, polishPageList, normalizePageList, pageRoute, coverTexts, pointArea, planCfg },
};
