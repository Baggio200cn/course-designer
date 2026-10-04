const fs = require('fs');
const { withLockFallback } = require('./write-safe');
const PptxGenJS = require('pptxgenjs');

// 2026-05-16 v4.1.4 Phase 2：AI 自主排版 layout 分发
const { dispatchLayout: dispatchAiLayout } = require('./ppt-layouts');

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

const TEMPLATE_STYLE = {
  // ── 广纺织课件标准（2026-06-10 默认）─────────────────────────────────────────
  //   依据《理想课件风格规格书》实测：4 个合格课件跨课统一 navy+cyan 冷色 chrome，
  //   靠全幅实景图承载主题。这里只固化"视觉风格"（配色/字体），不含任何教学参数（遵 H14）。
  //   纯文本页深藏青底 + 亮青 accent + 白字；全幅图页文字白底叠深色遮罩。
  gft_standard:     { bg: '0F2A44', title: 'FFFFFF', accent: '3BB4E5', accentLight: '15466E', gradientEnd: '1A1A2E', decorColor: '5BC5EE', titleFont: 'Microsoft YaHei', bodyFont: 'Microsoft YaHei', panel: '173A5C', sub: 'B8CBE0' },
  // ── 杂志编排风（2026-06 老师需求：米底+红黑撞色+粗衬线，原生可编辑 pptx）──
  magazine_editorial: { bg: 'F2ECE1', title: '1A1A1A', accent: 'C0392B', accentLight: 'EDE5D8', gradientEnd: 'EFE7DA', decorColor: 'C0392B', titleFont: 'SimSun', bodyFont: 'Microsoft YaHei' },
  // ── 5 套新模板（默认）──────────────────────────────────────────────────────
  fashion_magazine: { bg: 'FAFAF8', title: '1A1A1A', accent: 'E91E8C', accentLight: 'FCE4EC', gradientEnd: 'FFF0F5', decorColor: 'F48FB1', titleFont: 'PingFang SC', bodyFont: 'PingFang SC' },
  display_window:   { bg: '1C1C2E', title: 'F5F5F0', accent: 'D4AF37', accentLight: '4A3F1E', gradientEnd: '2A2A3E', decorColor: 'C9A227', titleFont: 'Microsoft YaHei', bodyFont: 'Microsoft YaHei' },
  pastel_energy:    { bg: 'FEF0F7', title: '2D1B4E', accent: 'FF85A2', accentLight: 'FFD6E4', gradientEnd: 'FFF0FA', decorColor: 'FFB3C6', titleFont: 'Microsoft YaHei', bodyFont: 'Microsoft YaHei' },
  guochao_modern:   { bg: 'FFFCF7', title: '1A0A00', accent: 'C8102E', accentLight: 'FDDDD8', gradientEnd: 'FFF5EE', decorColor: 'F4A261', titleFont: 'Microsoft YaHei', bodyFont: 'Microsoft YaHei' },
  pro_minimalist:   { bg: 'EAF4FB', title: '1B3A6B', accent: '2E86DE', accentLight: 'C0D8EE', gradientEnd: 'F0F8FF', decorColor: '90CAF9', titleFont: 'Microsoft YaHei', bodyFont: 'Microsoft YaHei' },
  // ── 旧模板（向后兼容，保留但不作为默认）──────────────────────────────────
  modern:    { bg: 'F8FAFC', title: '1F2937', accent: '2563EB', accentLight: 'DBEAFE', gradientEnd: 'EFF6FF', decorColor: 'BFDBFE', titleFont: 'Source Han Sans SC', bodyFont: 'Source Han Sans SC' },
  national:  { bg: 'F5F1E8', title: '2C1F1A', accent: 'B91C1C', accentLight: 'FEE2E2', gradientEnd: 'FEF3C7', decorColor: 'FBBF24', titleFont: 'Microsoft YaHei', bodyFont: 'Source Han Serif SC' },
  playful:   { bg: 'FFFDF7', title: '1E293B', accent: 'F97316', accentLight: 'FFEDD5', gradientEnd: 'FFF7ED', decorColor: 'FDBA74', titleFont: 'Microsoft YaHei', bodyFont: 'Microsoft YaHei' },
  blueprint: { bg: 'F8F7F5', title: '2F3542', accent: '007AFF', accentLight: 'DBEAFE', gradientEnd: 'F0F9FF', decorColor: '93C5FD', titleFont: 'DIN Alternate', bodyFont: 'Source Han Sans SC' }
};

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
  if (isDarkHex(style && style.bg)) return { color: (style && style.panel) || '173A5C', transparency: 0 };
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

// ── 讲者备注（2026-10-01 老师拍板 C：备注 = 讲稿里对应这一页的段落） ─────────────────────
//   讲稿按课件页序生成，段首「## 第 N 页 · 《页标题》」（lesson.handlers 生成约定；source-contract.splitLectureSections
//   是同一约定的唯一切分器，讲稿审计「页页对应 12/12」用的也是它）。按页认段：页标题相同（唯一）优先，其次按本节页号。
//   这一页没有讲稿段 → 页上已有的 speakerNotes → 最后才是模板文字（去掉「围绕本页核心点展开讲解」这类空话）。
//   备注不截断、不限行数（原来 900 / 1000 字截断 + 只留 12 行）。
function cleanLectureBody(body) {
  const lines = String(body || '').replace(/\r/g, '').replace(/\*\*/g, '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const out = [];
  lines.forEach((l) => { if (l.trim() || (out.length && out[out.length - 1].trim())) out.push(l); });
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join('\n').trim();
}

/** 老格式讲稿（没有「## 第 N 页」段首）：按标题 / 空行粗分，供关键词匹配兜底（不截断） */
function splitLectureScriptSections(lectureScript) {
  const raw = String(lectureScript || '').trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/);
  const sections = [];
  let current = null;

  const pushCurrent = () => {
    if (!current) return;
    const body = current.body.join('\n').trim();
    const title = String(current.title || '').trim();
    if (!title && !body) return;
    const text = `${title}\n${body}`.trim();
    sections.push({ title: title || `讲稿片段${sections.length + 1}`, body, text, keywords: extractKeywords(text, 10) });
  };

  lines.forEach((line) => {
    const trimmed = String(line || '').trim();
    const isHeading = /^(#{1,6}\s*)/.test(trimmed)
      || /^第.{0,10}[节课讲授设计]/.test(trimmed)
      || /^(模块|单元|课时|知识点|任务)\s*[:：]/.test(trimmed)
      || /^【.+】$/.test(trimmed);
    if (isHeading) {
      pushCurrent();
      const heading = trimmed.replace(/^#{1,6}\s*/, '').replace(/^【|】$/g, '');
      current = { title: heading, body: [] };
      return;
    }
    if (!current) {
      current = { title: '', body: [] };
    }
    current.body.push(trimmed);
  });
  pushCurrent();

  if (sections.length > 0) return sections;
  const chunks = raw.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  return chunks.map((chunk, idx) => ({ title: `讲稿片段${idx + 1}`, body: chunk, text: chunk, keywords: extractKeywords(chunk, 10) }));
}

function mapPageNoteFromSections(page, sections) {
  if (!sections.length) return '';
  const pageText = `${page.title || ''} ${page.subtitle || ''} ${page.summary || ''} ${(page.keyContent || []).join(' ')}`;
  const pageTokens = extractKeywords(pageText, 12);
  const pageNorm = normalizeForMatch(pageText);
  let best = null;

  sections.forEach((section) => {
    let score = 0;
    const titleNorm = normalizeForMatch(section.title);
    const sectionNorm = normalizeForMatch(section.text);
    if (titleNorm && pageNorm.includes(titleNorm)) score += 8;
    if (pageNorm && sectionNorm.includes(normalizeForMatch(page.title))) score += 6;
    const overlap = pageTokens.filter((token) => section.keywords.includes(token)).length;
    score += Math.min(6, overlap * 2);
    if (page.pageType === '课程导入' && /(导入|开场|情境|暖场)/.test(section.text)) score += 3;
    if ((page.pageType === '总结' || page.pageType === '封底') && /(总结|复盘|作业|收尾)/.test(section.text)) score += 3;
    if (!best || score > best.score) {
      best = { score, section };
    }
  });

  if (!best || best.score < 4) return '';
  return best.section.text;
}

/** 讲稿 → 按页索引：{ pages:[{ n, title, text }], loose:[老格式分段] } */
function buildLectureIndex(lectureScript) {
  const raw = String(lectureScript || '').trim();
  if (!raw) return null;
  // 2026-10-04 专题讲义不按页：导出课件时讲者备注用页上自己的 speakerNotes，不再把讲稿按关键词硬切塞进备注
  if (require('../../shared/lecture-format').isTopicLecture(raw)) return null;
  const { splitLectureSections } = require('../services/source-contract.service');
  const pages = splitLectureSections(raw).map((s) => ({ n: s.n, title: s.title || '', text: cleanLectureBody(s.body) })).filter((s) => s.text);
  return { pages, loose: pages.length ? [] : splitLectureScriptSections(raw) };
}

const titleKey = (t) => String(t || '').replace(/（续）$/, '').replace(/[\s·•\-—|，,。.:：;；()（）《》「」"'“”]/g, '').toLowerCase();

/** 这一页在讲稿里的段落：页标题唯一匹配 → 本节页号（_lecturePageNo）→ 老格式关键词匹配；都没有 → '' */
function lectureNoteForPage(index, page) {
  if (!index) return '';
  if (index.pages.length) {
    const key = titleKey(page.title);
    const byTitle = key ? index.pages.filter((s) => s.title && titleKey(s.title) === key) : [];
    if (byTitle.length === 1) return byTitle[0].text;
    const no = Number(page._lecturePageNo) || 0;
    const byNo = no ? index.pages.filter((s) => s.n === no) : [];
    if (byNo.length === 1) return byNo[0].text;
    return '';
  }
  return mapPageNoteFromSections(page, index.loose);
}

/** 讲稿段都没有时的模板备注：只写页上真有的内容，没有就不写那一行（不再出现「围绕本页核心点展开讲解」「突出概念与应用连接」） */
function buildFallbackNote(page) {
  const bullets = uniqueTexts(page.keyContent);
  const goal = cleanText(page.narrativeGoal || page.summary);
  const focus = cleanText(page.summary || page.subtitle);
  const lines = [];
  if (goal) lines.push(`【教学目标】${goal}`);
  if (focus && focus !== goal) lines.push(`【讲解重点】${focus}`);
  if (bullets.length) lines.push(`【课堂提示】${bullets.join('；')}`);
  return lines.join('\n');
}

/** 一页的讲者备注（唯一入口）：讲稿段 → 页上 speakerNotes → 模板 */
function resolveSpeakerNote(page, lectureIndexFor) {
  const index = typeof lectureIndexFor === 'function' ? lectureIndexFor(page) : lectureIndexFor;
  const fromLecture = lectureNoteForPage(index, page);
  if (fromLecture) return { text: fromLecture, source: 'lecture' };
  const own = String(page.speakerNotes || '').trim();
  if (own) return { text: own, source: 'page' };
  return { text: buildFallbackNote(page), source: 'template' };
}

function attachSpeakerNotes(slide, noteText) {
  if (!noteText || typeof slide.addNotes !== 'function') return;
  const note = String(noteText || '')
    .split(/\r?\n/)
    .map((line) => String(line || '').trim())
    .filter(Boolean)
    .join('\n');
  if (!note) return;
  slide.addNotes(note);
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
    .map((item, index) => ({ item, index, dropDiagram: String(item.imageSource || '') === 'diagram' && !sp.diagramOwnsPage(item) }))
    // 2026-10-03：存量的非步骤类代码图（如总结页卡片图）不用——要点照常显示（唯一判定 slide-point-plan.diagramOwnsPage）
    .map(({ item, index, dropDiagram }) => ({
      id: item.id || `ppt-page-${index + 1}`,
      pageNumber: Number(item.pageNumber) || index + 1,
      // 讲稿按「本节页号」分段：按节导出时调用方先把库里的本节页号记在 _lecturePageNo 再重排页码
      _lecturePageNo: Number(item._lecturePageNo) || Number(item.pageNumber) || index + 1,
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
      needImage: typeof item.needImage === 'boolean' ? item.needImage : true,
      imagePath: dropDiagram ? '' : (item.imagePath || ''),
      imageUrl: dropDiagram ? '' : (item.imageUrl || ''),
      // 2026-10-01：原白名单漏了 speakerNotes（导出备注永远是模板）；imageSource 供流程图页单独排版（E）。
      //   compositeImagePath / layoutType 仍故意不带：导出 = 底图 + 可编辑文字（F），AI 版式分发不在本批范围
      speakerNotes: String(item.speakerNotes || ''),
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

function applySlideBackground(slide, style) {
  slide.background = { color: style.bg };
}

function addTopAccent(slide, style) {
  slide.addShape('rect', {
    x: 0,
    y: 0,
    w: SLIDE.w,
    h: 0.1,
    line: { color: style.accent, pt: 0 },
    fill: { color: style.accent }
  });
}

function addGradientFooter(slide, style) {
  // 底部渐变色带 — 从强调色浅色到背景色的柔和过渡
  const footerColor = style.accentLight || style.accent;
  slide.addShape('rect', {
    x: 0,
    y: 6.9,
    w: SLIDE.w,
    h: 0.6,
    line: { pt: 0 },
    fill: { color: footerColor, transparency: 60 }
  });
  // 底部细线
  slide.addShape('rect', {
    x: 0,
    y: 6.88,
    w: SLIDE.w,
    h: 0.025,
    line: { pt: 0 },
    fill: { color: style.accent, transparency: 50 }
  });
}

function addDecorCircles(slide, style) {
  // 只保留右上角一个装饰圆环
  const decorColor = style.decorColor || style.accent;
  slide.addShape('ellipse', {
    x: 12.0, y: 0.3, w: 0.9, h: 0.9,
    line: { color: decorColor, transparency: 75, pt: 1.2 },
    fill: { type: 'none' }
  });
}

function addSlideDecorations(slide, style, pageType) {
  addGradientFooter(slide, style);
  if (pageType !== '封面' && pageType !== '路线图') {
    addDecorCircles(slide, style);
  }
}

function addHeaderBlock(slide, style, { title, subtitle, pageType }) {
  const titleText = String(title || '未命名页面');
  // 2026-10-01：标题 / 副标题不截断——按盒子缩字号（下限 16 / 10），仍放不下就折行全文照排
  const titleBase = titleText.length > 20 ? 20 : (titleText.length > 14 ? 22 : 24);
  const titleH = subtitle ? 0.42 : 0.56;
  slide.addText(titleText, withTextBoxDefaults(style, {
    x: 1.08,
    y: 0.5,
    w: 8.45,
    h: titleH,
    fontSize: fitFont(titleText, 8.45, titleH, titleBase, 16, 1),
    fontFace: style.titleFont,
    bold: true,
    color: style.title,
    valign: 'mid',
    objectName: 'yk-title'
  }));
  // 左侧装饰竖条（替代单字标签）
  slide.addShape('rect', {
    x: 0.72,
    y: 0.52,
    w: 0.06,
    h: subtitle ? 0.82 : 0.62,
    line: { pt: 0 },
    fill: { color: style.accent }
  });

  if (subtitle) {
    slide.addText(subtitle, withTextBoxDefaults(style, {
      x: 0.87,
      y: 0.92,
      w: 9.4,
      h: 0.3,
      fontSize: fitFont(subtitle, 9.4, 0.3, 12.5, 10, 1),
      fontFace: style.bodyFont,
      color: style.accent,
      bold: true,
      valign: 'mid',
      objectName: 'yk-subtitle'
    }));
  }

  // 右上角页型标签（纯文字，无框）
  if (pageType) {
    slide.addText(pageType, withTextBoxDefaults(style, {
      x: 10.5,
      y: 0.53,
      w: 2.0,
      h: 0.22,
      fontSize: 10,
      fontFace: style.bodyFont,
      color: style.accent,
      italic: true,
      align: 'right'
    }));
  }
}

/**
 * 画一块要点（2026-10-01 成品保真：唯一的要点画法，全幅覆层 / 核心提炼卡 / 总结页都调它）。
 *   chunk = layoutPages 里共享规则给的 { items:[{head,desc,text}], start, size, cols }；条目一条不少、不截断。
 *   「要点：说明」→ 同一文本框里主句（加粗）+ 换行小字说明；每条一个文本框，名字 yk-item-<序号>（体检按名字回读）。
 * @param opts.badge 'auto'（按页型：操作步骤 → 数字、验收 / 检查 → ✓、其它 → •）| 'dot'
 */
function drawPointItems(slide, style, chunk, area, opts = {}) {
  if (!chunk || !toList(chunk.items).length) return 0;
  const cfg = planCfg(area);
  const size = chunk.size || area.size;
  const cols = chunk.cols || 1;
  const descSize = Math.max(area.minSize * 0.85, Math.round(size * 0.82 * 2) / 2);
  const colW = (area.w - area.colGap * (cols - 1)) / cols;
  const isSteps = /操作步骤|步骤/.test(opts.pageType || '');
  const isCheck = /验收|检查/.test(opts.pageType || '');
  const textColor = opts.textColor || 'FFFFFF';
  const descColor = opts.descColor || textColor;
  const items = chunk.items;
  let y = area.y;
  for (let r = 0; r < items.length; r += cols) {
    const row = items.slice(r, r + cols);
    const hs = row.map((it) => sp.itemHeight(it, size, colW * IN, cfg) / IN);
    row.forEach((it, k) => {
      const idx = (chunk.start || 0) + r + k;
      const x = area.x + k * (colW + area.colGap);
      if (opts.badge === 'dot') {
        slide.addShape('ellipse', { x: x + 0.05, y: y + (size / IN) * 0.42, w: 0.11, h: 0.11, line: { pt: 0 }, fill: { color: style.accent } });
      } else {
        const badge = isCheck ? '✓' : (isSteps ? String(idx + 1) : '•');
        const badgeBg = isCheck ? '2E7D32' : style.accent;
        slide.addShape('ellipse', { x, y: y + 0.02, w: 0.36, h: 0.36, line: { pt: 0 }, fill: { color: badgeBg, transparency: isCheck ? 5 : 10 } });
        slide.addText(badge, withTextBoxDefaults(style, { x, y: y + 0.02, w: 0.36, h: 0.36, fontSize: 12, fontFace: style.titleFont, bold: true, color: 'FFFFFF', align: 'center', valign: 'mid' }));
      }
      const runs = [{ text: it.head || it.text, options: { bold: Boolean(it.desc), fontSize: size, color: textColor } }];
      if (it.desc) runs.push({ text: it.desc, options: { fontSize: descSize, color: descColor, softBreakBefore: true } });
      slide.addText(runs, withTextBoxDefaults(style, {
        x: x + area.indent, y, w: colW - area.indent, h: hs[k] + 0.12,
        fontSize: size, fontFace: style.bodyFont, color: textColor, valign: 'top', fit: 'none',
        objectName: `yk-item-${idx + 1}`
      }));
    });
    y += Math.max(...hs) + (0.45 * size) / IN;
  }
  return items.length;
}

// ─────────────────────────────────────────────────────────────────────────────
// 全幅背景图渲染系统（Full-Bleed Background + pptxgenjs Text Overlay）
//
// 架构：AI 图片作为全屏背景（cover 模式），pptxgenjs 在上方渲染
//   ① 顶部半透明覆层：标题 + 页型标签
//   ② 底部半透明覆层：要点列表（共享规则排：缩字号 → 两栏 → 续页）
//   ③ 中间约40%区域：纯图片露出，视觉主体区
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 将图片以全幅 cover 模式铺满整张幻灯片
 * @returns {boolean} 是否成功添加图片
 */
function addFullBleedBackground(slide, imagePath) {
  const localPath = pickFilePath(imagePath);
  if (!localPath) return false;
  slide.addImage({
    path: localPath,
    x: 0, y: 0, w: SLIDE.w, h: SLIDE.h,
    sizing: { type: 'cover', x: 0, y: 0, w: SLIDE.w, h: SLIDE.h }
  });
  return true;
}

/**
 * 全幅模式：顶部标题覆层（高度 1.3"，半透明深色）
 * 包含：左侧强调竖条 + 标题 + 副标题 + 右侧页型标签
 */
function addFullBleedHeader(slide, style, title, pageType, subtitle) {
  const PANEL_H = 1.3;
  // 半透明背景面板
  slide.addShape('rect', {
    x: 0, y: 0, w: SLIDE.w, h: PANEL_H,
    line: { pt: 0 },
    fill: { color: '050505', transparency: 35 }
  });
  // 左侧强调色竖条
  slide.addShape('rect', {
    x: 0, y: 0, w: 0.1, h: PANEL_H,
    line: { pt: 0 },
    fill: { color: style.accent }
  });
  // 标题（不截断：按盒子缩字号，下限 16）
  const titleText = String(title || '');
  const titleBase = titleText.length > 18 ? 22 : (titleText.length > 12 ? 24 : 26);
  slide.addText(titleText, withTextBoxDefaults(style, {
    x: 0.28, y: 0.18, w: 10.2, h: 0.68,
    fontSize: fitFont(titleText, 10.2, 0.68, titleBase, 16, 1), fontFace: style.titleFont, bold: true,
    color: 'FFFFFF', valign: 'mid', objectName: 'yk-title'
  }));
  // 副标题（如有；不截断，下限 9）
  if (subtitle) {
    slide.addText(String(subtitle), withTextBoxDefaults(style, {
      x: 0.3, y: 0.86, w: 10.3, h: 0.36,
      fontSize: fitFont(subtitle, 10.3, 0.36, 13, 10, 1), fontFace: style.bodyFont,
      color: 'E2E8F0', bold: false, valign: 'mid', objectName: 'yk-subtitle'   // 2026-10-02：10.5pt 强调色压深灰底看不清 → 13pt 浅灰白
    }));
  }
  // 右上角页型标签
  if (pageType) {
    slide.addText(String(pageType), withTextBoxDefaults(style, {
      x: 10.8, y: 0.4, w: 2.2, h: 0.3,
      fontSize: 12, fontFace: style.bodyFont,
      color: 'CBD5E1', italic: false, align: 'right'   // 2026-10-02：10pt 斜体强调色 → 12pt 浅灰
    }));
  }
}

/**
 * 全幅模式：底部要点覆层（高度 2.2"，半透明深色）
 * 要点由 layoutPages 按共享规则规划（缩字号 → 两栏 → 续页），这里只画；操作步骤用数字角标（续页接着编号），验收标准用 ✓ 角标
 */
function addFullBleedContent(slide, style, page) {
  const chunk = page._plan;
  if (!chunk || !toList(chunk.items).length) return;
  const PANEL_H = 2.2;
  const PANEL_Y = SLIDE.h - PANEL_H;

  // 底部半透明面板（2026-08-11 方案A：单块实底改三条阶梯透明度模拟渐变——
  //   pptxgenjs 不支持真渐变，阶梯带让配图从覆层顶部自然透出，不再"一刀切黑"）
  slide.addShape('rect', {
    x: 0, y: PANEL_Y, w: SLIDE.w, h: 0.5,
    line: { pt: 0 },
    fill: { color: '050505', transparency: 55 }   // 2026-10-02：72 → 55，第一行要点压在配图上看不清
  });
  slide.addShape('rect', {
    x: 0, y: PANEL_Y + 0.5, w: SLIDE.w, h: 0.5,
    line: { pt: 0 },
    fill: { color: '050505', transparency: 40 }
  });
  slide.addShape('rect', {
    x: 0, y: PANEL_Y + 1.0, w: SLIDE.w, h: PANEL_H - 1.0,
    line: { pt: 0 },
    fill: { color: '050505', transparency: 30 }
  });
  // 顶部强调分隔线
  slide.addShape('rect', {
    x: 0, y: PANEL_Y, w: SLIDE.w, h: 0.04,
    line: { pt: 0 },
    fill: { color: style.accent, transparency: 25 }
  });
  drawPointItems(slide, style, chunk, pointArea('fullbleed', page), { pageType: page.pageType, textColor: 'FFFFFF', descColor: 'D8E2EC' });
}

/**
 * 全幅模式完整渲染：背景图 + 顶部标题覆层 + 底部要点覆层
 * @returns {boolean} 是否成功（图片存在时为 true）
 */
function renderFullBleedSlide(slide, style, page, imagePath) {
  const hasImg = addFullBleedBackground(slide, imagePath);
  if (!hasImg) return false;
  addFullBleedHeader(slide, style, page.title, page.pageType, page.subtitle);
  addFullBleedContent(slide, style, page);
  return true;
}

/** PNG 像素尺寸（读 IHDR；不是 PNG / 读不到 → null） */
function pngSize(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    if (buf.readUInt32BE(0) !== 0x89504e47) return null;
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  } catch (_) { return null; }
}

/**
 * 流程图页（2026-10-01 老师拍板 E）：配图是 diagram 代码渲染的流程图 → 顶部标题条 + 下方整块放流程图，
 *   不叠底部要点面板（流程图里已含步骤，再叠一遍是重复，还会盖住图）。流程图自身不画标题（buildDiagramHtml showTitle:false），
 *   按内容高度渲染（无下方大片留白），这里按原始宽高比放进标题条下方的白底区（contain，顶对齐）。
 */
function renderDiagramSlide(slide, style, page, imagePath) {
  const file = pickFilePath(imagePath);
  if (!file) return false;
  applySlideBackground(slide, style);
  addFullBleedHeader(slide, style, page.title, page.pageType, page.subtitle);
  const box = { x: 0.45, y: 1.5, w: SLIDE.w - 0.9, h: SLIDE.h - 1.5 - 0.3 };
  const dim = pngSize(file);
  let w = box.w; let h = box.h;
  if (dim && dim.w > 0 && dim.h > 0) {
    const scale = Math.min(box.w / dim.w, box.h / dim.h);
    w = dim.w * scale; h = dim.h * scale;
  }
  // 白底卡只包住流程图本身（流程图按内容高度渲染，卡片跟着收，不留下方大片空白）
  slide.addShape('roundRect', { x: box.x + (box.w - w) / 2 - 0.08, y: box.y - 0.08, w: w + 0.16, h: h + 0.16, rectRadius: 0.06, line: { color: style.accent, transparency: 80, pt: 0.8 }, fill: { color: 'FFFFFF' } });
  slide.addImage({ path: file, x: box.x + (box.w - w) / 2, y: box.y, w, h, objectName: 'yk-diagram' });
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// 原有局部图片布局（左文右图 / 全文本 fallback）
// ─────────────────────────────────────────────────────────────────────────────

function addImageOrPlaceholder(slide, style, imagePath, x, y, w, h, fitMode = 'contain') {
  const localPath = pickFilePath(imagePath);
  if (localPath) {
    slide.addImage({
      path: localPath,
      x,
      y,
      w,
      h,
      sizing: { type: fitMode, x, y, w, h }
    });
    return true;
  }
  // 无图时不添加任何占位框，返回 false 让调用方决定布局
  return false;
}

/** 核心提炼卡（无图页）：lead（不截断、按盒子缩字号）+ 要点（共享规则排） */
function addBulletSection(slide, style, page, x, y, w, h) {
  slide.addShape('roundRect', {
    x,
    y,
    w,
    h,
    rectRadius: 0.08,
    line: { color: style.accent, transparency: 84, pt: 0.8 },
    fill: cardFill(style, 18)
  });
  slide.addText('核心提炼', withTextBoxDefaults(style, {
    x: x + 0.2,
    y: y + 0.16,
    w: 1.8,
    h: 0.18,
    fontSize: 12,
    fontFace: style.titleFont,
    bold: true,
    color: style.accent
  }));
  // 2026-10-01：summary 为空（常见：与副标题同句被 dedupePageLead 清掉）就不画 lead——不再填「本页展示核心内容提炼。」
  const lead = cleanText(page.summary);
  if (lead) {
    slide.addText(lead, withTextBoxDefaults(style, {
      x: x + 0.2,
      y: y + 0.46,
      w: w - 0.4,
      h: 0.7,
      fontSize: fitFont(lead, w - 0.4, 0.7, 16, 12, 2),
      fontFace: style.bodyFont,
      color: style.title,
      valign: 'top',
      objectName: 'yk-lead'
    }));
  }
  drawPointItems(slide, style, page._plan, pointArea('bullet', page), { badge: 'dot', textColor: style.title, descColor: style.sub || style.title });
}

/**
 * 封面三行文字（2026-10-01 老师拍板 C：封面换来源）
 *   主标题 = 本节标题（lessonContext.topic）；副标题 = 「第 N 节 · X 学时」（只用课件绑定的本节节次与学时，缺就不写，H14 不猜）；
 *   元信息 = 课程名（≤ 32 字）· 授课对象（≤ 24 字）——只放短字段，超长的不放——课程设置里的软件工具清单等长字段不再进封面
 *   （老师第 1 节封面主标题只是「Claude开发课」，元信息塞了整串工具清单）。
 *   没有本节上下文（整课合集 / 老脚本直调）→ 回落封面页自己的标题 / 副标题（与改动前同）。
 */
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
function addCoverSlide(pptx, notebook, style, coverPage, lessonContext) {
  const slide    = pptx.addSlide();
  const imgPath  = pickFilePath(coverPage?.imagePath);
  const cv = coverTexts(notebook, coverPage, lessonContext);

  // ── 有 AI 背景图：全屏英雄图 + 底部文字层 ──────────────────────────────
  if (imgPath) {
    // 背景图全幅
    slide.addImage({
      path: imgPath, x: 0, y: 0, w: SLIDE.w, h: SLIDE.h,
      sizing: { type: 'cover', x: 0, y: 0, w: SLIDE.w, h: SLIDE.h }
    });

    // 整体微暗蒙层（让文字更易读，不破坏图片氛围）
    slide.addShape('rect', {
      x: 0, y: 0, w: SLIDE.w, h: SLIDE.h,
      line: { color: '000000', transparency: 100 },
      fill: { color: '000000', transparency: 72 }
    });

    // 底部渐变遮罩（从 60% 处开始渐深）
    slide.addShape('rect', {
      x: 0, y: 4.15, w: SLIDE.w, h: 3.35,
      line: { color: '000000', transparency: 100 },
      fill: { color: '000000', transparency: 28 }
    });

    // 强调色底部横条（高 0.12 寸，全宽）
    slide.addShape('rect', {
      x: 0, y: SLIDE.h - 0.12, w: SLIDE.w, h: 0.12,
      line: { color: style.accent, transparency: 0 },
      fill: { color: style.accent, transparency: 0 }
    });

    // 强调色左侧竖条（全高 0.06 寸）
    slide.addShape('rect', {
      x: 0, y: 0, w: 0.06, h: SLIDE.h,
      line: { color: style.accent, transparency: 0 },
      fill: { color: style.accent, transparency: 0 }
    });

    // 本节标题（底部居中，大号粗体，文字阴影增强可读性；不截断，按盒子缩字号）
    slide.addText(cv.title, withTextBoxDefaults(style, {
      x: 0.5, y: 4.7, w: 12.35, h: 1.4,
      fontSize: fitFont(cv.title, 12.35, 1.4, 48, 26, 2), fontFace: style.titleFont, bold: true,
      color: 'FFFFFF', align: 'center', valign: 'mid',
      shadow: { type: 'outer', color: '000000', opacity: 0.65, blur: 10, offset: 3, angle: 270 },
      objectName: 'yk-cover-title'
    }));

    // 副标题（第 N 节 · X 学时）
    if (cv.subtitle) {
      slide.addText(cv.subtitle, withTextBoxDefaults(style, {
        x: 0.5, y: 5.95, w: 12.35, h: 0.45,
        fontSize: fitFont(cv.subtitle, 12.35, 0.45, 20, 12, 1), fontFace: style.bodyFont, bold: false,
        color: 'D0D0D0', align: 'center', valign: 'mid', objectName: 'yk-cover-subtitle'
      }));
    }

    // 元信息行（课程名 · 授课对象；软件工具等长字段不进封面）
    if (cv.meta) {
      slide.addText(cv.meta, withTextBoxDefaults(style, {
        x: 0.5, y: 6.65, w: 12.35, h: 0.32,
        fontSize: 13, fontFace: style.bodyFont,
        color: 'AAAAAA', align: 'center', valign: 'mid', objectName: 'yk-cover-meta'
      }));
    }
    return slide;
  }

  // ── 无图备用方案：纯色背景 + 居中大标题 ────────────────────────────────
  slide.background = { color: style.bg };

  // 顶部强调色横条
  slide.addShape('rect', {
    x: 0, y: 0, w: SLIDE.w, h: 0.1,
    line: { color: style.accent, transparency: 0 },
    fill: { color: style.accent, transparency: 0 }
  });
  // 底部强调色横条
  slide.addShape('rect', {
    x: 0, y: SLIDE.h - 0.1, w: SLIDE.w, h: 0.1,
    line: { color: style.accent, transparency: 0 },
    fill: { color: style.accent, transparency: 0 }
  });
  // 主标题
  slide.addText(cv.title, withTextBoxDefaults(style, {
    x: 0.8, y: 1.8, w: 11.75, h: 2.0,
    fontSize: fitFont(cv.title, 11.75, 2.0, 54, 28, 2), fontFace: style.titleFont, bold: true,
    color: style.title, align: 'center', valign: 'mid', objectName: 'yk-cover-title'
  }));
  // 副标题
  if (cv.subtitle) {
    slide.addText(cv.subtitle, withTextBoxDefaults(style, {
      x: 0.8, y: 3.9, w: 11.75, h: 0.55,
      fontSize: fitFont(cv.subtitle, 11.75, 0.55, 22, 12, 1), fontFace: style.bodyFont, bold: true,
      color: style.accent, align: 'center', objectName: 'yk-cover-subtitle'
    }));
  }
  // 元信息
  if (cv.meta) {
    slide.addText(cv.meta, withTextBoxDefaults(style, {
      x: 0.8, y: 4.6, w: 11.75, h: 0.4,
      fontSize: 14, fontFace: style.bodyFont,
      color: 'A8C4E8', align: 'center', valign: 'mid', objectName: 'yk-cover-meta'
    }));
  }
  return slide;
}

function addRouteSlide(slide, style, page, pages) {
  const fromKeyContent = parseRouteItemsFromText(page?.keyContent || '');
  const fromPages = buildRouteItemsFromPages(pages);
  // 优先使用模块页派生的路线（更完整，包含全部模块）
  // 只在没有模块页数据时，才降级使用 AI 返回的 keyContent
  const useKeyContent = fromPages.length < fromKeyContent.length;
  const items = useKeyContent ? fromKeyContent : fromPages;

  // 2026-08-11 复读根治（老师截图现场就是本行）：summary 曾被上游兜底灌成 subtitle →
  //   页头一遍、这里加粗再一遍。清洗后 summary 无增量为空——空就不画，也不画通用空话。
  const routeLead = cleanText(page.summary);
  if (routeLead) {
    slide.addText(routeLead, withTextBoxDefaults(style, {
      x: 0.92,
      y: 1.5,
      w: 11.2,
      h: 0.6,
      fontSize: fitFont(routeLead, 11.2, 0.6, 17, 12, 2),
      fontFace: style.titleFont,
      color: style.title,
      bold: true,
      valign: 'top',
      objectName: 'yk-lead'
    }));
  }

  // 2026-10-01：环节不限 6 个、不截断——行高按条数分（到底部 6.75 为止），文字按卡片缩字号
  const cols = 2;
  const rows = Math.max(1, Math.ceil(items.length / cols));
  const rowH = Math.min(1.12, (6.75 - 2.16) / rows);
  const cardH = Math.max(0.6, rowH - 0.2);
  items.forEach((item, index) => {
    const x = 1.0 + (index % cols) * 5.7;
    const y = 2.16 + Math.floor(index / cols) * rowH;
    slide.addShape('roundRect', {
      x,
      y,
      w: 5.2,
      h: cardH,
      rectRadius: 0.06,
      line: { color: style.accent, transparency: 82, pt: 0.8 },
      fill: cardFill(style, 10)
    });
    slide.addShape('ellipse', {
      x: x + 0.14,
      y: y + 0.18,
      w: 0.36,
      h: 0.36,
      line: { color: style.accent, pt: 0.2 },
      fill: { color: style.accent, transparency: 4 }
    });
    slide.addText(String(item.step || index + 1), withTextBoxDefaults(style, {
      x: x + 0.14,
      y: y + 0.2,
      w: 0.36,
      h: 0.26,
      fontSize: 11,
      color: 'FFFFFF',
      bold: true,
      align: 'center'
    }));
    const titleText = item.title || `阶段${index + 1}`;
    const descH = item.desc ? Math.max(0.24, cardH - 0.5) : 0;
    slide.addText(titleText, withTextBoxDefaults(style, {
      x: x + 0.58,
      y: y + 0.12,
      w: 3.1,
      h: 0.32,
      fontSize: fitFont(titleText, 3.1, 0.32, 13.5, 10, 1),
      fontFace: style.bodyFont,
      color: style.title,
      bold: true,
      valign: 'mid',
      objectName: `yk-item-${index + 1}`
    }));
    slide.addText(item.phase || `阶段${index + 1}`, withTextBoxDefaults(style, {
      x: x + 3.72,
      y: y + 0.15,
      w: 1.3,
      h: 0.2,
      fontSize: 10.5,
      fontFace: style.bodyFont,
      color: style.accent,
      align: 'right'
    }));
    if (item.desc) {
      slide.addText(item.desc, withTextBoxDefaults(style, {
        x: x + 0.58,
        y: y + 0.46,
        w: 4.45,
        h: descH,
        fontSize: fitFont(item.desc, 4.45, descH, 11.5, 9, 3),
        fontFace: style.bodyFont,
        color: style.accent,
        valign: 'top',
        objectName: `yk-item-${index + 1}-d`
      }));
    }
  });
  return { items, fromKeyContent: useKeyContent };
}

function addOutlineSlide(pptx, style, pages) {
  const slide = pptx.addSlide();
  applySlideBackground(slide, style);
  addTopAccent(slide, style);
  addHeaderBlock(slide, style, {
    title: '课程路线图',
    subtitle: '从导入到成果交付的课堂推进路径',
    pageType: '路线图'
  });
  addRouteSlide(slide, style, {}, pages);
}

/** 无图页（导入 / 知识讲解等）：全宽核心提炼卡（2026-10-01 前的 cards / compare 变体只在有图时用，而有图页一律走全幅模式——从未被调到，已删） */
function addModuleSlide(slide, style, page) {
  addBulletSection(slide, style, page, 0.82, 1.58, 11.45, 4.95);
}

function addClosingSlide(slide, style, page) {
  slide.addShape('rect', {
    x: 0.78,
    y: 1.58,
    w: 12.0,
    h: 4.98,
    line: { color: style.accent, transparency: 84, pt: 0.8 },
    fill: cardFill(style, 4)
  });
  slide.addShape('rect', {
    x: 0.78,
    y: 1.58,
    w: 0.16,
    h: 4.98,
    line: { color: style.accent, pt: 0 },
    fill: { color: style.accent }
  });
  // 2026-10-01：没有 summary 就不画这一行（原来填「回顾重点、提示作业、衔接下次课。」空话），要点也不再兜底「课堂总结 / 作业布置 / 下节预告」
  const lead = cleanText(page.summary);
  if (lead) {
    slide.addText(lead, withTextBoxDefaults(style, {
      x: 1.18,
      y: 1.96,
      w: 11.2,
      h: 0.68,
      fontSize: fitFont(lead, 11.2, 0.68, 21, 14, 2),
      fontFace: style.titleFont,
      bold: true,
      color: style.title,
      valign: 'top',
      objectName: 'yk-lead'
    }));
  }
  drawPointItems(slide, style, page._plan, pointArea('closing', page), { badge: 'dot', textColor: style.title, descColor: style.sub || style.title });
}

/**
 * 逐页出幻灯片。pages = layoutPages 的结果（已拆好「（续）」页、带 _route / _plan）。
 * @param lectureIndexFor (page) => 讲稿按页索引（讲者备注用，见 resolveSpeakerNote）
 * @param opts.renderLog 每张幻灯片记一条 { slideNo, srcIndex, route, chunk, noteSource }，供成品回读体检对账
 */
function addLectureSlides(pptx, pages, modules, style, lectureIndexFor = null, qualityCollector = [], opts = {}) {
  // 2026-05-16 v4.1.4 Phase 2：把整门课主色透传给 AI layout 分发
  //   mainAccent 优先 opts.mainAccentColor（pipeline 返回），其次 style.accent，最后兜底 #2E86DE
  const mainAccent = String(opts.mainAccentColor || style.accent || '2E86DE').replace(/^#/, '');
  const totalPages = pages.length;
  const renderLog = Array.isArray(opts.renderLog) ? opts.renderLog : [];
  let slideNo = Number(opts.slideOffset) || 0;

  pages.forEach((rawPage, idx) => {
    // 2026-08-11 复读根治（单一卡点）：summary 与 subtitle 同句/互为包含 → 清空 summary，
    //   页头画 subtitle、正文只画有增量的 lead，同一句话不再出现两次
    const page = require('../../shared/v2-stage-helpers').dedupePageLead(rawPage);
    if (page.pageType === '封面') return;
    const slide = pptx.addSlide();
    slideNo += 1;
    // 讲者备注（老师拍板 C）：讲稿里这一页的段落 → 页上 speakerNotes → 模板
    const note = resolveSpeakerNote(page, lectureIndexFor);
    attachSpeakerNotes(slide, note.text);
    const route = page._route || pageRoute(page);
    renderLog.push({ slideNo, srcIndex: page._srcIndex, route, chunk: page._chunk || { index: 0, count: 1 }, noteSource: note.source, title: page.title });
    const collect = (variant) => qualityCollector.push({
      pageNumber: page.pageNumber, pageType: page.pageType, title: page.title, variant,
      crowding: page.crowding || analyzePageCrowding(page), noteMapped: note.source === 'lecture'
    });

    // ── 2026-10-01（F）：不再整页嵌合成图——compositeImagePath 只给预览用，导出 = 底图 + 可编辑文字 ──

    // ── 2026-05-16 v4.1.4 Phase 2：AI 自主 layout 分发（页上有合法 layoutType 才走；normalizePageList 不带 layoutType，导出主链不经这里）──
    const aiLayoutType = String(page.layoutType || '').toLowerCase().trim();
    const VALID_AI_LAYOUTS = ['hero', 'two-column', 'image-bleed', 'diagram-center', 'quote', 'table', 'bullet-list'];
    if (VALID_AI_LAYOUTS.includes(aiLayoutType)) {
      const dispatchResult = dispatchAiLayout(slide, page, {
        mainAccent,
        pageNumber: page.pageNumber || (idx + 1),
        totalPages,
      });
      collect(`ai-${dispatchResult.used || aiLayoutType}`);
      return;
    }

    // 全屏插图模式：图片铺满 slide，不叠加任何元素
    if (route === 'fullscreen') {
      slide.addImage({
        path: pickFilePath(page.imagePath),
        x: 0, y: 0, w: SLIDE.w, h: SLIDE.h,
        sizing: { type: 'cover', x: 0, y: 0, w: SLIDE.w, h: SLIDE.h }
      });
      collect('fullscreen');
      return;
    }

    // 只使用页面自身选定的图片
    const imagePath = pickFilePath(page.imagePath);
    if (page.imagePath && !imagePath) {
      console.log(`[PPT] P${page.pageNumber} 图片路径无效: ${page.imagePath}`);
    }

    // ── 路线图：纯文字布局，无背景图，使用标准 header
    if (route === 'route') {
      applySlideBackground(slide, style);
      addTopAccent(slide, style);
      addSlideDecorations(slide, style, page.pageType);
      addHeaderBlock(slide, style, {
        title: page.title,
        subtitle: page.subtitle,
        pageType: page.pageType
      });
      const routeInfo = addRouteSlide(slide, style, page, pages);
      renderLog[renderLog.length - 1].routeFromKeyContent = Boolean(routeInfo && routeInfo.fromKeyContent);
      collect('route');
      return;
    }

    // ── 流程图页（E）：顶部标题条 + 整块流程图，不叠底部要点面板
    if (route === 'diagram' && renderDiagramSlide(slide, style, page, imagePath)) {
      collect('diagram');
      return;
    }

    // ── 有背景图：全幅模式（renderFullBleedSlide 自带 header/content，不再另加 addHeaderBlock 避免文字重叠）
    if (renderFullBleedSlide(slide, style, page, imagePath)) {
      collect(`fullbleed-${page.pageType || 'content'}`);
      return;
    }

    // ── 无图 fallback：标准布局（仅此路径调用 addHeaderBlock，避免与全幅 header 重叠）
    applySlideBackground(slide, style);
    addTopAccent(slide, style);
    addSlideDecorations(slide, style, page.pageType);
    addHeaderBlock(slide, style, {
      title: page.title,
      subtitle: page.subtitle,
      pageType: page.pageType
    });

    if (route === 'closing') {
      addClosingSlide(slide, style, page);
      collect('closing');
      return;
    }
    addModuleSlide(slide, style, page);
    collect(page.pageType === '课程导入' ? 'intro' : 'text-only');
  });
  return renderLog;
}

/**
 * 导出主题判定（纯函数 · 2026-09-29 老师拍板⑤ · 课程会话 B2；2026-09-30 C2 改读学校规范包）
 *   原来：templateKey 为空 / pro_minimalist / gft_standard 且没传 styleOverride → **所有学校**强制广纺织 gft_standard（navy+cyan）。
 *   现在：主题由课程的规范包 ppt.exportTheme 决定（shared/teaching-mode.exportThemeOf，单一权威；课程快照 notebook.normPack 优先）：
 *     · 包规定了导出主题（广纺织 = gft_standard）→ 照旧强制——广纺织逐字不变（门禁与改动前逻辑逐项比对 + 金样 export-style 链）；
 *     · 包没规定（通用 / 其它学校 = null）→ 按课程已选模板 / AI 给的 style：styleOverride → 用它；templateKey 在模板表里 → 用该模板（不强制主色）；
 *       没选模板（空）→ 应用默认模板 magazine_editorial（与课件生成默认一致，不再落到广纺织标准）。
 *   notebook 必须是库里的课程对象（带 school / name / normPack），不要拆成 { school, courseName }——拆了快照就丢了（C2 静态断言）。
 */
const LEGACY_DEFAULT_KEYS = new Set(['', 'pro_minimalist', 'gft_standard']);
const NON_GZ_DEFAULT_TEMPLATE = 'magazine_editorial';
function resolveExportStyle({ notebook, templateKey, styleOverride, mainAccentColor } = {}) {
  const { exportThemeOf } = require('../../shared/teaching-mode');
  const packTheme = exportThemeOf(notebook || {});
  const theme = packTheme && TEMPLATE_STYLE[packTheme] ? packTheme : null;
  const key = String(templateKey || '');
  if (theme) {
    // ── 包规定导出主题（广纺织 gft_standard）：与改动前逐字相同 ──
    const forceTheme = !styleOverride && LEGACY_DEFAULT_KEYS.has(key);
    if (forceTheme) {
      const style = TEMPLATE_STYLE[theme];
      const log = theme === 'gft_standard'
        ? '[ppt.js] 广纺织课件标准 gft_standard（统一 navy+cyan，强制不按节挑色）'
        : `[ppt.js] 学校规范包导出主题 ${theme}（强制，不按节挑色）`;
      return { style, mainAccentColor: style.accent, forced: true, log };
    }
    if (styleOverride && typeof styleOverride === 'object') {
      const style = { ...TEMPLATE_STYLE.gft_standard, ...styleOverride };
      return { style, mainAccentColor, forced: false, log: `[ppt.js] styleOverride · accent=${style.accent} bg=${style.bg}` };
    }
    return { style: TEMPLATE_STYLE[templateKey] || TEMPLATE_STYLE[theme], mainAccentColor, forced: false, log: `[ppt.js] 显式 templateKey=${templateKey}` };
  }
  // ── 包没规定导出主题（通用 / 其它学校）：不强制广纺织标准 ──
  const fallback = TEMPLATE_STYLE[NON_GZ_DEFAULT_TEMPLATE];
  if (styleOverride && typeof styleOverride === 'object') {
    const style = { ...TEMPLATE_STYLE.gft_standard, ...styleOverride };   // 只为补齐缺字段防渲染崩（与改动前同），主题由 AI 给的 style 决定
    return { style, mainAccentColor, forced: false, log: `[ppt.js] styleOverride · accent=${style.accent} bg=${style.bg}` };
  }
  const style = (key && TEMPLATE_STYLE[key]) || fallback;
  return { style, mainAccentColor, forced: false, log: `[ppt.js] 课程模板 templateKey=${key || '（未选 → ' + NON_GZ_DEFAULT_TEMPLATE + '）'}` };
}

async function exportCoursePpt({
  notebook,
  framework,
  modules,
  lectureScript,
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
  // 2026-10-01 讲者备注按页取讲稿：{ [节次]: 讲稿全文 }（整课合集时按页的 _lessonNumber 取各节讲稿；缺省用 lectureScript）
  lectureByLesson = null,
  // 2026-10-01 成品回读体检结果写回这里（warn 级，不拦导出）：renderReport.findings = [{ level, code, where, detail }]
  renderReport = null,
}) {
  // G4：导出前质检——block 级问题直接抛错，任何调用方（IPC/日志下载/脚本）都无法绕行。
  //   错误信息带问题页清单，老师端/脚本端可读，指向"重新生成问题页"而非静默出坏件。
  const gateBlocks = checkPptPagesForExport(toList(pptPages), '导出前质检')
    .filter((it) => it.level === 'block');
  if (gateBlocks.length) {
    const brief = gateBlocks.map((it) => `[${it.where}] ${it.detail}`).join('；');
    const err = new Error(`交付门禁拦截（${gateBlocks.length} 处问题页）：${brief.slice(0, 600)} —— 请重新生成问题页后再导出`);
    err.code = 'DELIVERY_GATE_BLOCK';
    err.gateIssues = gateBlocks;
    throw err;
  }

  const resolved = resolveExportStyle({ notebook, templateKey, styleOverride, mainAccentColor });
  const style = resolved.style;
  mainAccentColor = resolved.mainAccentColor;
  console.log(resolved.log);
  const moduleList = normalizeModuleList(framework, modules);
  const sourcePages = toList(pptPages).filter((item) => item && item.title);
  const pageList = layoutPages(polishPageList(normalizePageList(pptPages)));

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

  const coverPage = pageList.find((item) => item.pageType === '封面') || pageList[0] || null;
  // 讲者备注：讲稿按页索引（每份讲稿只切一次）
  const lectureCache = new Map();
  const indexOf = (script) => {
    const key = String(script || '');
    if (!lectureCache.has(key)) lectureCache.set(key, buildLectureIndex(key));
    return lectureCache.get(key);
  };
  const lectureIndexFor = (page) => {
    const ln = Number(page && page._lessonNumber) || 0;
    const own = ln && lectureByLesson && typeof lectureByLesson === 'object' ? lectureByLesson[ln] : '';
    return indexOf(own || lectureScript);
  };
  const qualityCollector = [];
  const renderLog = [{ slideNo: 1, srcIndex: coverPage ? coverPage._srcIndex : -1, route: 'cover', chunk: { index: 0, count: 1 } }];
  const coverSlide = addCoverSlide(pptx, notebook, style, coverPage, lessonContext);
  // 封面也挂讲者备注（讲稿第 1 页段落；原来封面没有备注）
  if (coverSlide && coverPage && coverPage.pageType === '封面') {
    const cn = resolveSpeakerNote(coverPage, lectureIndexFor);
    attachSpeakerNotes(coverSlide, cn.text);
    renderLog[0].noteSource = cn.source;
  }
  // 2026-05-16 v4.1.4 Phase 2：透传 mainAccentColor 到 layout dispatcher
  addLectureSlides(pptx, pageList, moduleList, style, lectureIndexFor, qualityCollector, { mainAccentColor, renderLog, slideOffset: 1 });

  // 2026-08-22 目标 pptx 正被 PowerPoint 打开时（EBUSY）自动改名另存，不再报错
  const writtenPath = await withLockFallback(outputPath, (p) => pptx.writeFile({ fileName: p }));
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
  _internals: { layoutPages, polishPageList, normalizePageList, pageRoute, coverTexts, resolveSpeakerNote, buildLectureIndex, lectureNoteForPage, pointArea, planCfg },
};
