/* 驭课 Agent v4.3.3 —— 学校推广产品介绍 PPT
 * 内容全部取自 README.md / 安装指南真实功能点（不编造）
 * 品牌色：navy 0F2A44 + cyan 3BB4E5（产品自带 gft_standard 标准色）
 * 用法：node scripts/e2e/promo-deck-v433.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = 'C:/Users/Zhaol/Desktop/course-designer';
const PptxGenJS = require(path.join(ROOT, 'node_modules/pptxgenjs'));

// ── 品牌色板 ──
const C = {
  navy: '0F2A44',     // 主底
  navy2: '173A5C',    // 卡片底
  navy3: '0B2036',    // 更深
  cyan: '3BB4E5',     // 主 accent
  cyanL: '5BC5EE',    // 亮青装饰
  white: 'FFFFFF',
  sub: 'B8CBE0',      // 次级文字
  ink: '1A2B3C',
  paper: 'F4F8FC',    // 浅底页
  gold: 'E5B53B',
};
const F = { title: 'Microsoft YaHei', body: 'Microsoft YaHei' };
const LOGO = path.join(ROOT, 'src/renderer/src/assets/logo.png');
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课-学校推广PPT-0623';
const OUT = path.join(OUT_DIR, '驭课 Agent v4.3.3 — 学校推广介绍.pptx');

const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
pptx.theme = { headFontFace: F.title, bodyFontFace: F.body, lang: 'zh-CN' };
pptx.author = '驭课 Agent';
pptx.company = '驭课 Agent';
pptx.title = '驭课 Agent v4.3.3 学校推广介绍';
const W = 13.333, H = 7.5;

// ── 复用工具 ──
function fill(slide, color) { slide.background = { color }; }
// 页眉装饰条（深底页）
function darkHeader(slide, kicker, title, idx) {
  slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  slide.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  if (kicker) slide.addText(kicker, { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  slide.addText(title, { x: 0.82, y: 0.86, w: 11, h: 0.7, fontFace: F.title, fontSize: 30, color: C.white, bold: true });
  if (idx) slide.addText(String(idx).padStart(2, '0'), { x: W - 1.7, y: 0.5, w: 1.3, h: 0.9, align: 'right', fontFace: F.body, fontSize: 40, color: C.navy2, bold: true });
}
function footer(slide, dark) {
  slide.addText('驭课 Agent v4.3.3  ·  职业教育 8 阶段课程开发 AI 助手', { x: 0.6, y: H - 0.42, w: 8, h: 0.3, fontFace: F.body, fontSize: 9, color: dark ? C.sub : '8AA0B5' });
}

// ════════ 1 封面 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  // 背景几何装饰
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: H, fill: { color: C.navy } });
  s.addShape(pptx.ShapeType.ellipse, { x: 9.4, y: -2.2, w: 6.5, h: 6.5, fill: { color: C.navy2 } });
  s.addShape(pptx.ShapeType.ellipse, { x: 11.2, y: 3.4, w: 4.6, h: 4.6, fill: { color: C.navy3 } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.22, h: H, fill: { color: C.cyan } });
  if (fs.existsSync(LOGO)) s.addImage({ path: LOGO, x: 0.9, y: 1.0, w: 1.5, h: 1.5 });
  s.addText('驭课 Agent', { x: 0.9, y: 2.75, w: 11, h: 1.1, fontFace: F.title, fontSize: 58, color: C.white, bold: true });
  s.addText('v4.3.3 · 学校推广版', { x: 0.95, y: 3.9, w: 11, h: 0.5, fontFace: F.body, fontSize: 20, color: C.cyanL, bold: true, charSpacing: 1 });
  s.addText('职业教育 8 阶段课程开发 Workflow Agent', { x: 0.95, y: 4.55, w: 11, h: 0.5, fontFace: F.body, fontSize: 22, color: C.white });
  s.addText('一位老师，一套工具，把「进度表 → 教学设计 → 课件 → 讲稿 → 测验 → 作业 → 微课 → 实施报告」一气呵成', { x: 0.95, y: 5.25, w: 11.2, h: 0.5, fontFace: F.body, fontSize: 13.5, color: C.sub });
  // 底部标签
  const tags = ['AI 自动配图', '4 套 317 条质量门禁', '本地数据·隐私可控', '一键导出 Word/PPT/PDF'];
  tags.forEach((t, i) => {
    s.addShape(pptx.ShapeType.roundRect, { x: 0.95 + i * 2.85, y: 6.15, w: 2.65, h: 0.55, rectRadius: 0.27, fill: { color: C.navy2 }, line: { color: C.cyan, width: 1 } });
    s.addText(t, { x: 0.95 + i * 2.85, y: 6.15, w: 2.65, h: 0.55, align: 'center', valign: 'middle', fontFace: F.body, fontSize: 11.5, color: C.cyanL, bold: true });
  });
})();

// ════════ 2 痛点：为什么需要 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  s.addText('为什么需要驭课', { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText('老师备一门课，真正的成本不在「写」，而在「凑齐一整套、且不跑偏」', { x: 0.82, y: 0.86, w: 11.8, h: 0.7, fontFace: F.title, fontSize: 26, color: C.ink, bold: true });
  const pains = [
    ['⏳', '工作量大', '一门课要进度表、教案、课件、讲稿、测验、作业、微课、报告——逐个手做，一轮下来几十个小时'],
    ['🎲', '质量不稳', '直接让通用 AI 生成，常出现「编造数据、套话连篇、各产物对不上」，老师还得逐页返工'],
    ['🧩', '格式割裂', '课件、Word、PDF 各做各的，风格不统一，学校层面难以形成规范化教学资源'],
    ['📦', '难以沉淀', '做完散落各处，找不回、不能复用，换个学期又从零开始'],
  ];
  pains.forEach((p, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 1.95 + row * 2.3;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 2.05, rectRadius: 0.1, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 }, shadow: { type: 'outer', color: 'C9D6E2', blur: 6, offset: 2, angle: 90, opacity: 0.5 } });
    s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h: 2.05, fill: { color: C.cyan } });
    s.addText(p[0], { x: x + 0.25, y: y + 0.22, w: 0.9, h: 0.7, fontSize: 30 });
    s.addText(p[1], { x: x + 1.2, y: y + 0.26, w: 4.3, h: 0.5, fontFace: F.title, fontSize: 18, color: C.navy, bold: true });
    s.addText(p[2], { x: x + 1.2, y: y + 0.85, w: 4.35, h: 1.05, fontFace: F.body, fontSize: 12.5, color: '46586A', lineSpacingMultiple: 1.1 });
  });
  footer(s, false);
})();

// ════════ 3 核心理念 Harness Engineering ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '产品理念', 'Harness Engineering：用框架约束 AI，而不是指望它自律', 3);
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.9, w: 11.7, h: 1.4, rectRadius: 0.1, fill: { color: C.navy2 } });
  s.addText([
    { text: '「模型是不稳定组件，框架来约束它。」', options: { fontFace: F.title, fontSize: 22, color: C.cyanL, bold: true, breakLine: true } },
    { text: '不依赖 AI 一次写对，而用工程化手段——分阶段、可追溯、强校验——保证每一步的输出质量。', options: { fontFace: F.body, fontSize: 14, color: C.white } },
  ], { x: 1.2, y: 2.0, w: 11, h: 1.2, valign: 'middle', lineSpacingMultiple: 1.15 });
  const cols = [
    ['🧱 分阶段约束', '8 个阶段各有明确「输入依据 + 产物 schema」，下一步只能基于上一步真实产物，杜绝凭空发挥'],
    ['🔗 全程可追溯', '每个产物记录来源血缘（sourceArtifactIds），报告自动汇总上游 7 阶段，对得上、查得到'],
    ['🛡 强校验门禁', '4 套 317 条自动断言 + 导出物级正文校验，低质量内容在「交付前」被拦下，不靠老师肉眼'],
  ];
  cols.forEach((c, i) => {
    const x = 0.82 + i * 3.96;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 3.65, w: 3.72, h: 3.1, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x, y: 3.65, w: 3.72, h: 0.1, fill: { color: C.cyan } });
    s.addText(c[0], { x: x + 0.3, y: 4.0, w: 3.2, h: 0.6, fontFace: F.title, fontSize: 18, color: C.white, bold: true });
    s.addText(c[1], { x: x + 0.3, y: 4.75, w: 3.15, h: 1.9, fontFace: F.body, fontSize: 13, color: C.sub, lineSpacingMultiple: 1.2 });
  });
  footer(s, true);
})();

// ════════ 4 8 阶段工作流（流程图） ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '核心工作流', '一条龙 8 阶段：从空白课程到全套教学资源', 4);
  const steps = [
    ['①', '教学进度表', 'schedule'], ['②', '教学设计', 'design'], ['③', '教学课件', 'ppt'], ['④', '课堂讲稿', 'lecture'],
    ['⑤', '在线测验', 'quiz'], ['⑥', '课后作业', 'homework'], ['⑦', '微课视频', 'video'], ['⑧', '实施报告', 'report'],
  ];
  const bw = 2.7, bh = 1.35, gapX = 0.34, startX = 0.82;
  steps.forEach((st, i) => {
    const col = i % 4, row = Math.floor(i / 4);
    const x = startX + col * (bw + gapX), y = 2.2 + row * 2.2;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: bw, h: bh, rectRadius: 0.09, fill: { color: C.navy2 }, line: { color: C.cyan, width: 1.25 } });
    s.addText(st[0], { x: x + 0.18, y: y + 0.16, w: 0.7, h: 0.7, fontFace: F.title, fontSize: 26, color: C.cyanL, bold: true });
    s.addText(st[1], { x: x + 0.85, y: y + 0.22, w: bw - 1.0, h: 0.55, fontFace: F.title, fontSize: 17, color: C.white, bold: true });
    s.addText(st[2], { x: x + 0.85, y: y + 0.78, w: bw - 1.0, h: 0.4, fontFace: F.body, fontSize: 11, color: C.cyan });
    // 箭头
    if (col < 3) s.addText('▶', { x: x + bw + 0.02, y: y + 0.42, w: 0.32, h: 0.5, align: 'center', fontSize: 14, color: C.cyan });
    if (col === 3 && row === 0) s.addText('▼', { x: x + bw / 2 - 0.16, y: y + bh + 0.18, w: 0.32, h: 0.5, align: 'center', fontSize: 14, color: C.cyan });
  });
  s.addText('每一步都基于上一步的真实产物自动推进，老师随时可改、可停、可续做。', { x: 0.82, y: 6.55, w: 11.5, h: 0.5, fontFace: F.body, fontSize: 14, color: C.cyanL, italic: true });
  footer(s, true);
})();

// ════════ 5 8 阶段产物表 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  s.addText('产物与格式', { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText('每个阶段产出什么、依据什么、导出什么', { x: 0.82, y: 0.86, w: 11.8, h: 0.7, fontFace: F.title, fontSize: 26, color: C.ink, bold: true });
  const head = ['阶段', '关键产物', 'AI 输入依据', '输出格式'];
  const rows = [
    ['① 教学进度表', '进度表', '老师上传 Word + 课程信息', 'JSON + Word'],
    ['② 教学设计', '教学设计文档', '进度表 + 教学要求', '5 段法 + 信息图 + 思政 + Word'],
    ['③ 教学课件', 'PPT 大纲 + 配图', '教学设计 + 目标', '页级框架 + AI 配图 + .pptx'],
    ['④ 课堂讲稿', '逐页讲稿', 'PPT 骨架 + 素材', '教师口播稿'],
    ['⑤ 在线测验', '测验题集', 'PPT 每页 + 讲稿', '5 题型 + HTML 翻卡'],
    ['⑥ 课后作业', '作业集', '讲稿 + PPT', '4-6 题 + 评分标准 + Word'],
    ['⑦ 微课视频', '微课脚本', '讲稿 + PPT', '旁白 + 分镜 + 提示词 + Word'],
    ['⑧ 实施报告', '实施报告', '上游 7 阶段产物', 'Word / MD / HTML / PDF'],
  ];
  const colW = [2.5, 2.7, 3.6, 3.05];
  const tableRows = [head.map((h) => ({ text: h, options: { fill: { color: C.navy }, color: C.white, bold: true, fontSize: 13, align: 'left', valign: 'middle' } }))];
  rows.forEach((r, ri) => {
    tableRows.push(r.map((cell, ci) => ({
      text: cell,
      options: { fill: { color: ri % 2 ? 'E9F1F8' : C.white }, color: ci === 0 ? C.navy : '33485B', bold: ci === 0, fontSize: 11.5, align: 'left', valign: 'middle' },
    })));
  });
  s.addTable(tableRows, { x: 0.82, y: 1.78, w: 11.85, colW, rowH: 0.55, border: { type: 'solid', color: 'D2E0EC', pt: 1 }, fontFace: F.body, margin: [3, 6, 3, 6] });
})();

// ════════ 6 六月新功能亮点 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, 'v4.3.3 六月增量', '本学期新增的 8 项关键能力', 5);
  const feats = [
    ['🏭', '广纺织课件标准', '全校统一 navy+cyan 视觉、全幅图优先、页数收敛，开箱即标准'],
    ['📚', '多节批量·5 阶段', '课件/讲稿/测验/作业/微课「先做完所有节」+ 秒停 + 断点续做'],
    ['🔍', '参考借鉴', '上传参考课件/图 → AI 解读风格 → 整课配图借鉴，不破坏统一版式'],
    ['📥', '导入已有教学设计', 'docx 上传/粘贴 → 忠实结构化，不编造、缺字段标注'],
    ['📖', '按节视图', 'PPT 阶段逐节浏览/编辑，编辑器翻页锁定本节'],
    ['🗂', '教师日志枢纽', '成品筛选、一键下载（自动带配图）、点击跳回对应阶段'],
    ['⏱', '每学时分钟数自选', '40/45/50 老师自定，全流程按配置换算（无硬编码兜底）'],
    ['📝', '报告红字代填', 'AI 假设填写的内容整段红字标注，老师一眼分清'],
  ];
  feats.forEach((f, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 1.95 + row * 1.22;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.75, h: 1.08, rectRadius: 0.08, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addText(f[0], { x: x + 0.18, y: y + 0.18, w: 0.8, h: 0.72, fontSize: 24, align: 'center' });
    s.addText(f[1], { x: x + 1.0, y: y + 0.13, w: 4.6, h: 0.42, fontFace: F.title, fontSize: 15, color: C.white, bold: true });
    s.addText(f[2], { x: x + 1.0, y: y + 0.55, w: 4.65, h: 0.5, fontFace: F.body, fontSize: 11, color: C.sub, lineSpacingMultiple: 1.0 });
  });
  footer(s, true);
})();

// ════════ 7 质量保障 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  s.addText('为什么敢交付', { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText('质量不是「相信 AI」，而是被工程门禁逐条挡住的', { x: 0.82, y: 0.86, w: 11.8, h: 0.7, fontFace: F.title, fontSize: 26, color: C.ink, bold: true });
  const stats = [['317', '条自动验证断言'], ['4', '套质量门禁'], ['19', '轮 Codex 代码审计'], ['8', '阶段真机跑通']];
  stats.forEach((st, i) => {
    const x = 0.82 + i * 3.0;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.95, w: 2.75, h: 1.65, rectRadius: 0.1, fill: { color: C.navy }, });
    s.addText(st[0], { x, y: 2.1, w: 2.75, h: 0.9, align: 'center', fontFace: F.title, fontSize: 46, color: C.cyanL, bold: true });
    s.addText(st[1], { x, y: 3.0, w: 2.75, h: 0.5, align: 'center', fontFace: F.body, fontSize: 13, color: C.white });
  });
  const gates = [
    ['合约门禁 (35)', '8 阶段链 / 解锁逻辑不被破坏'],
    ['集成门禁 (231)', 'IPC / 主进程 / 前端集成不回归'],
    ['迁移门禁 (19)', '跨版本升级老师数据不丢'],
    ['导出物门禁 (32)', '导出的 docx 正文真含老师填的字段'],
  ];
  gates.forEach((g, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 4.0 + row * 1.35;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 1.18, rectRadius: 0.08, fill: { color: C.white }, line: { color: 'D2E0EC', width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h: 1.18, fill: { color: C.cyan } });
    s.addText('✓', { x: x + 0.25, y: y + 0.32, w: 0.6, h: 0.55, fontSize: 24, color: '2E9E5B', bold: true });
    s.addText(g[0], { x: x + 0.9, y: y + 0.2, w: 4.6, h: 0.45, fontFace: F.title, fontSize: 15, color: C.navy, bold: true });
    s.addText(g[1], { x: x + 0.9, y: y + 0.64, w: 4.65, h: 0.45, fontFace: F.body, fontSize: 12, color: '46586A' });
  });
  footer(s, false);
})();

// ════════ 8 真机验收 + 配图能力 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '真实交付', '不是 Demo：真老师、真课程、真 API、真文件', 6);
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.95, w: 11.7, h: 1.5, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: C.cyan, width: 1 } });
  s.addText([
    { text: '广纺织吕老师 2 节教学设计 docx 导入  →  8 阶段全流程真 API 跑通\n', options: { fontFace: F.title, fontSize: 17, color: C.white, bold: true } },
    { text: '教学设计 + 信息图、每页带图 PPT、逐页讲稿、互动测验 HTML、课后作业、微课脚本、红字完整版合并报告 —— 桌面交付 20+ 真实文件', options: { fontFace: F.body, fontSize: 13, color: C.sub } },
  ], { x: 1.15, y: 2.05, w: 11.1, h: 1.3, valign: 'middle', lineSpacingMultiple: 1.2 });
  const caps = [
    ['🖼 AI 自动配图', '每页课件智能配图：真数据页代码精排、场景页 AI 生图，含中文图注条（零乱码）'],
    ['🎨 多种视觉风格', '广纺织标准 / 杂志编排风 / 国潮 / 极简等，导出原生可编辑 .pptx'],
    ['🔊 讲稿朗读 + 声音复刻', '周老师卡通形象 + 可调语速，支持火山真声合成试听'],
    ['📤 一键多格式导出', 'Word / PPT / PDF / HTML / Markdown，进教师日志统一管理'],
  ];
  caps.forEach((c, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 3.75 + row * 1.45;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 1.28, rectRadius: 0.08, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addText(c[0], { x: x + 0.28, y: y + 0.18, w: 5.2, h: 0.45, fontFace: F.title, fontSize: 15.5, color: C.cyanL, bold: true });
    s.addText(c[1], { x: x + 0.28, y: y + 0.64, w: 5.2, h: 0.6, fontFace: F.body, fontSize: 12, color: C.sub, lineSpacingMultiple: 1.05 });
  });
  footer(s, true);
})();

// ════════ 9 数据安全 + 本地化 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  s.addText('放心使用', { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText('数据在本机，部署很轻，学校无需建服务器', { x: 0.82, y: 0.86, w: 11.8, h: 0.7, fontFace: F.title, fontSize: 26, color: C.ink, bold: true });
  const items = [
    ['💻', '桌面端独立安装', 'Windows 一键 setup.exe，老师电脑双击即用，无需 IT 配置后台'],
    ['🔒', '数据本地存储', '所有课程数据存在本机 JSON 库 + 文档工作区，不上传第三方服务器'],
    ['🔑', 'API 自主可控', '接入学校/老师自有的火山引擎（豆包）密钥，用量与成本完全自管'],
    ['♻️', '跨版本不丢数据', '内置数据迁移机制，升级新版本自动平滑迁移历史课程'],
  ];
  items.forEach((it, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 1.95 + row * 2.3;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 2.05, rectRadius: 0.1, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h: 2.05, fill: { color: C.cyan } });
    s.addText(it[0], { x: x + 0.28, y: y + 0.25, w: 1.0, h: 0.8, fontSize: 34 });
    s.addText(it[1], { x: x + 1.35, y: y + 0.3, w: 4.2, h: 0.5, fontFace: F.title, fontSize: 18, color: C.navy, bold: true });
    s.addText(it[2], { x: x + 1.35, y: y + 0.92, w: 4.25, h: 1.0, fontFace: F.body, fontSize: 12.5, color: '46586A', lineSpacingMultiple: 1.15 });
  });
  footer(s, false);
})();

// ════════ 10 三步上手 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '快速上手', '三步，老师当天就能产出第一套教学资源', 7);
  const steps = [
    ['1', '下载安装', '下载 驭课Agent-v4.3.3-setup.exe，双击安装，桌面出现「驭课 Agent」图标'],
    ['2', '配置 API', '顶栏「API 配置」填入火山引擎 Key（doubao-pro / seedream / doubao-vision 三类端点）'],
    ['3', '走 8 阶段', '新建教学进度表 → 上传课程进度表 Word → 跟随向导逐阶段生成、随时编辑导出'],
  ];
  steps.forEach((st, i) => {
    const x = 0.82 + i * 3.96;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 2.1, w: 3.72, h: 3.7, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addShape(pptx.ShapeType.ellipse, { x: x + 1.36, y: 2.45, w: 1.0, h: 1.0, fill: { color: C.cyan } });
    s.addText(st[0], { x: x + 1.36, y: 2.5, w: 1.0, h: 0.9, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 40, color: C.navy, bold: true });
    s.addText(st[1], { x: x + 0.3, y: 3.65, w: 3.12, h: 0.5, align: 'center', fontFace: F.title, fontSize: 20, color: C.white, bold: true });
    s.addText(st[2], { x: x + 0.4, y: 4.3, w: 2.92, h: 1.4, align: 'center', fontFace: F.body, fontSize: 13, color: C.sub, lineSpacingMultiple: 1.2 });
    if (i < 2) s.addText('▶', { x: x + 3.74, y: 3.65, w: 0.22, h: 0.5, align: 'center', fontSize: 16, color: C.cyan });
  });
  s.addText('配套《驭课 Agent v4.3.3 安装指南》随安装包同发，含图文步骤与常见问题。', { x: 0.82, y: 6.1, w: 11.5, h: 0.5, fontFace: F.body, fontSize: 14, color: C.cyanL, italic: true });
  footer(s, true);
})();

// ════════ 11 收尾页 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  s.addShape(pptx.ShapeType.ellipse, { x: -2.2, y: 3.6, w: 6.5, h: 6.5, fill: { color: C.navy2 } });
  s.addShape(pptx.ShapeType.ellipse, { x: 10.5, y: -2.5, w: 5.5, h: 5.5, fill: { color: C.navy3 } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  if (fs.existsSync(LOGO)) s.addImage({ path: LOGO, x: W / 2 - 0.75, y: 1.5, w: 1.5, h: 1.5 });
  s.addText('让每位老师，都能交付一整套标准化教学资源', { x: 1, y: 3.2, w: 11.33, h: 0.9, align: 'center', fontFace: F.title, fontSize: 34, color: C.white, bold: true });
  s.addText('驭课 Agent v4.3.3 · 职业教育 8 阶段课程开发 AI 助手', { x: 1, y: 4.25, w: 11.33, h: 0.5, align: 'center', fontFace: F.body, fontSize: 18, color: C.cyanL });
  s.addShape(pptx.ShapeType.roundRect, { x: W / 2 - 3.0, y: 5.1, w: 6.0, h: 0.7, rectRadius: 0.35, fill: { color: C.cyan } });
  s.addText('欢迎学校试用与推广合作', { x: W / 2 - 3.0, y: 5.1, w: 6.0, h: 0.7, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 18, color: C.navy, bold: true });
  s.addText('项目方：Baggio　·　技术实现：Claude Code　·　AI 模型：火山引擎（豆包）系列', { x: 1, y: 6.3, w: 11.33, h: 0.4, align: 'center', fontFace: F.body, fontSize: 12, color: C.sub });
})();

fs.mkdirSync(OUT_DIR, { recursive: true });
pptx.writeFile({ fileName: OUT }).then(() => {
  const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
  console.log(`✓ 生成 ${pptx.slides.length} 页推广 PPT（${kb}KB）→ ${OUT}`);
}).catch((e) => { console.error('FAIL', e.message, e.stack); process.exit(1); });
