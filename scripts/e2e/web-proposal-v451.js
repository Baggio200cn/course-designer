/* 驭课 Agent · Web 运营版 —— 面向职业院校的商用合作提案（v4.5.1 返修·产品力前置版）
 * 返修主旨（用户反馈）：面向学校领导，主角必须是「驭课产品力 + v4.5.0 技术框架 + 8 阶段工作流 + 开发能力」；
 *   运营商 / Token 从"灵魂"降为"支撑"（我们替学校算的长期成本账，非替运营商站台）。
 * 结构 17 页：A 产品与实力(2-6) → B 从工具到平台(7-11) → C 算力与长期成本(12-14) → D 收尾(15-17)
 * 每页右上角加驭课缰绳环标识（深色页青环 / 浅色页藏青环）。
 * 品牌色：navy 0F2A44 + cyan 3BB4E5。用法：node scripts/e2e/web-proposal-v451.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const ROOT = 'C:/Users/Zhaol/Desktop/course-designer';
const PptxGenJS = require(path.join(ROOT, 'node_modules/pptxgenjs'));

const C = {
  navy: '0F2A44', navy2: '173A5C', navy3: '0B2036', panel: '15466E',
  cyan: '3BB4E5', cyanL: '5BC5EE', white: 'FFFFFF',
  sub: 'B8CBE0', ink: '1A2B3C', paper: 'F4F8FC', gold: 'E5B53B', green: '2E9E5B',
};
const F = { title: 'Microsoft YaHei', body: 'Microsoft YaHei' };
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课-Web版商用提案-0623';
const OUT = path.join(OUT_DIR, '.build-合作方案.pptx');  // 先写临时名，处理+校验后再换到正式名
const VIDEO = path.join(OUT_DIR, '驭课-开场-10s.mp4');
const POSTER = path.join(OUT_DIR, '驭课-开场-poster.png');
const MARK_CYAN = path.join(OUT_DIR, '.mark-cyan.png');
const MARK_NAVY = path.join(OUT_DIR, '.mark-navy.png');

const W = 13.333, H = 7.5;
const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE';
pptx.theme = { headFontFace: F.title, bodyFontFace: F.body, lang: 'zh-CN' };
pptx.author = '驭课 Agent'; pptx.company = '驭课 Agent';
pptx.title = '驭课 Agent Web 运营版 学校商用合作方案';

function markSVG(stroke) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 1024 1024">
    <g fill="none" stroke="${stroke}" stroke-width="74" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="430" cy="560" r="228"/><path d="M610 730 L838 372"/><path d="M838 372 L720 392 M838 372 L820 512"/>
    </g><circle cx="430" cy="560" r="52" fill="${stroke}"/></svg>`;
}

// ── helper ──
function fill(s, color) { s.background = { color }; }
function brandMark(s, dark) {
  const p = dark ? MARK_CYAN : MARK_NAVY;
  if (fs.existsSync(p)) s.addImage({ path: p, x: 12.52, y: 0.42, w: 0.52, h: 0.52 });
}
function darkHeader(s, kicker, title) {
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  if (kicker) s.addText(kicker, { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText(title, { x: 0.82, y: 0.86, w: 11.2, h: 0.7, fontFace: F.title, fontSize: 26, color: C.white, bold: true });
  brandMark(s, true);
}
function lightHeader(s, kicker, title) {
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  s.addText(kicker, { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText(title, { x: 0.82, y: 0.86, w: 11.4, h: 0.7, fontFace: F.title, fontSize: 24, color: C.ink, bold: true });
  brandMark(s, false);
}
function footer(s, dark) {
  s.addText('驭课 Agent · Web 运营版  ·  面向职业院校的商用合作方案', { x: 0.6, y: H - 0.42, w: 10, h: 0.3, fontFace: F.body, fontSize: 9, color: dark ? C.sub : '8AA0B5' });
}
function darkCard(s, x, y, w, h, title, body, opt = {}) {
  s.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.1, fill: { color: opt.bg || C.navy2 }, line: { color: opt.line || '24486E', width: 1 } });
  s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h, fill: { color: C.cyan } });
  s.addText(title, { x: x + 0.3, y: y + 0.22, w: w - 0.55, h: 0.5, fontFace: F.title, fontSize: opt.tSize || 16.5, color: C.white, bold: true });
  s.addText(body, { x: x + 0.3, y: y + 0.78, w: w - 0.55, h: h - 0.95, fontFace: F.body, fontSize: opt.bSize || 12, color: C.sub, lineSpacingMultiple: 1.2 });
}
function lightIconCard(s, x, y, w, h, icon, title, body) {
  s.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.1, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 } });
  s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h, fill: { color: C.cyan } });
  s.addText(icon, { x: x + 0.25, y: y + 0.2, w: 0.9, h: 0.7, fontSize: 26 });
  s.addText(title, { x: x + 1.1, y: y + 0.22, w: w - 1.3, h: 0.5, fontFace: F.title, fontSize: 16, color: C.navy, bold: true });
  s.addText(body, { x: x + 1.1, y: y + 0.76, w: w - 1.35, h: h - 0.9, fontFace: F.body, fontSize: 11.5, color: '46586A', lineSpacingMultiple: 1.12 });
}

async function build() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await sharp(Buffer.from(markSVG('#5BC5EE'))).png().toFile(MARK_CYAN);
  await sharp(Buffer.from(markSVG('#0F2A44'))).png().toFile(MARK_NAVY);

  // ══ 1 封面（视频自动播放）══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    s.addShape(pptx.ShapeType.ellipse, { x: 9.6, y: -2.4, w: 6.8, h: 6.8, fill: { color: C.navy2 } });
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.22, h: H, fill: { color: C.cyan } });
    if (fs.existsSync(MARK_CYAN)) s.addImage({ path: MARK_CYAN, x: 0.55, y: 0.42, w: 0.6, h: 0.6 });
    const posterB64 = 'data:image/png;base64,' + fs.readFileSync(POSTER).toString('base64');
    s.addMedia({ type: 'video', path: VIDEO, cover: posterB64, x: 2.17, y: 0.72, w: 9.0, h: 5.06 });
    s.addShape(pptx.ShapeType.rect, { x: 2.17, y: 0.72, w: 9.0, h: 0.03, fill: { color: C.cyan } });
    s.addText('▶  开场动画 · 打开首页自动播放（10 秒）', { x: 2.17, y: 5.82, w: 9.0, h: 0.32, align: 'center', fontFace: F.body, fontSize: 11.5, color: C.sub });
    s.addText('驭课 Agent · Web 运营版 · v4.5.0', { x: 0, y: 6.28, w: W, h: 0.5, align: 'center', fontFace: F.title, fontSize: 23, color: C.white, bold: true });
    s.addText('面向职业院校的 8 阶段课程开发平台 —— 从桌面工具到 Web 运营', { x: 0, y: 6.8, w: W, h: 0.4, align: 'center', fontFace: F.body, fontSize: 14, color: C.cyanL });
  })();

  // ══ 2 8 阶段工作流全景（产品主角）══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '产品 · 核心', '驭课 Agent —— 职业教育 8 阶段课程开发 workflow');
    s.addText('一位老师，一套工具：把「进度表 → 教学设计 → 课件 → 讲稿 → 测验 → 作业 → 微课 → 实施报告」一气呵成。', { x: 0.82, y: 1.65, w: 11.9, h: 0.4, fontFace: F.body, fontSize: 13.5, color: C.sub });
    const stages = [
      ['①', '教学进度表', 'schedule'], ['②', '教学设计', 'design'], ['③', '教学课件', 'ppt'], ['④', '课堂讲稿', 'lecture'],
      ['⑤', '在线测验', 'quiz'], ['⑥', '课后作业', 'homework'], ['⑦', '微课视频', 'video'], ['⑧', '实施报告', 'report'],
    ];
    const bw = 2.72, gap = 0.42, x0 = 0.82, bh = 1.62;
    stages.forEach((st, i) => {
      const col = i % 4, row = Math.floor(i / 4);
      const x = x0 + col * (bw + gap), y = 2.25 + row * 2.05;
      s.addShape(pptx.ShapeType.roundRect, { x, y, w: bw, h: bh, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: C.cyan, width: 1.25 } });
      s.addShape(pptx.ShapeType.ellipse, { x: x + 0.24, y: y + 0.28, w: 0.7, h: 0.7, fill: { color: C.cyan } });
      s.addText(st[0], { x: x + 0.24, y: y + 0.28, w: 0.7, h: 0.7, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 22, color: C.navy, bold: true });
      s.addText(st[1], { x: x + 1.05, y: y + 0.3, w: bw - 1.2, h: 0.5, fontFace: F.title, fontSize: 16, color: C.white, bold: true });
      s.addText(st[2], { x: x + 1.05, y: y + 0.82, w: bw - 1.2, h: 0.4, fontFace: F.body, fontSize: 11, color: C.cyanL });
      if (col < 3) s.addText('▶', { x: x + bw + 0.04, y: y + bh / 2 - 0.22, w: gap - 0.06, h: 0.44, align: 'center', valign: 'middle', fontSize: 15, color: C.cyan });
    });
    s.addText('▼', { x: x0 + 3 * (bw + gap) + bw / 2 - 0.15, y: 2.25 + bh + 0.02, w: 0.3, h: 0.42, align: 'center', valign: 'middle', fontSize: 15, color: C.cyan });
    s.addText('每一步都基于上一步的真实产物自动推进，老师随时可改、可停、可续做。', { x: 0.82, y: 6.5, w: 11.9, h: 0.4, fontFace: F.body, fontSize: 13, color: C.cyanL, italic: true });
    footer(s, true);
  })();

  // ══ 3 产品理念 Harness Engineering ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '产品理念', 'Harness Engineering：用框架约束 AI，而不是指望它自律');
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.85, w: 11.7, h: 1.35, rectRadius: 0.1, fill: { color: C.navy }, line: { color: C.cyan, width: 1 } });
    s.addText([
      { text: '「模型是不稳定组件，框架来约束它。」\n', options: { fontFace: F.title, fontSize: 18, color: C.cyanL, bold: true } },
      { text: '不依赖 AI 一次写对，而用工程化手段——分阶段、可追溯、强校验——保证每一步的输出质量。', options: { fontFace: F.body, fontSize: 13.5, color: C.white } },
    ], { x: 1.15, y: 1.85, w: 11.1, h: 1.35, valign: 'middle', lineSpacingMultiple: 1.15 });
    const cols = [
      ['🧱 分阶段约束', '8 个阶段各有明确「输入依据 + 产物 schema」，下一步只能基于上一步真实产物，杜绝凭空发挥'],
      ['🔗 全程可追溯', '每个产物记录来源血缘（sourceArtifactIds），报告自动汇总上游 7 阶段，对得上、查得到'],
      ['🛡 强校验门禁', '4 套 317 条自动断言 + 导出物级正文校验，低质量内容在「交付前」被拦下，不靠老师肉眼'],
    ];
    cols.forEach((c, i) => {
      const x = 0.82 + i * 3.96;
      s.addShape(pptx.ShapeType.roundRect, { x, y: 3.55, w: 3.72, h: 3.1, rectRadius: 0.1, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 3.55, w: 3.72, h: 0.1, fill: { color: C.cyan } });
      s.addText(c[0], { x: x + 0.3, y: 3.85, w: 3.15, h: 0.5, fontFace: F.title, fontSize: 16.5, color: C.navy, bold: true });
      s.addText(c[1], { x: x + 0.3, y: 4.5, w: 3.12, h: 2.0, fontFace: F.body, fontSize: 12.5, color: '46586A', lineSpacingMultiple: 1.25 });
    });
    footer(s, false);
  })();

  // ══ 4 产物与格式表 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '产物与格式', '每个阶段产出什么、依据什么、导出什么');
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
    const colW = [2.5, 2.5, 3.35, 3.5];
    const tr = [head.map((h) => ({ text: h, options: { fill: { color: C.navy }, color: C.white, bold: true, fontSize: 12.5, valign: 'middle' } }))];
    rows.forEach((r, ri) => tr.push(r.map((cell, ci) => ({
      text: cell, options: { fill: { color: ri % 2 ? 'E9F1F8' : C.white }, color: ci === 0 ? C.navy : '33485B', bold: ci === 0, fontSize: 11, valign: 'middle' },
    }))));
    s.addTable(tr, { x: 0.82, y: 1.75, w: 11.85, colW, rowH: 0.56, border: { type: 'solid', color: 'D2E0EC', pt: 1 }, fontFace: F.body, margin: [3, 7, 3, 7] });
    footer(s, false);
  })();

  // ══ 5 质量门禁 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '为什么敢交付', '质量不是"相信 AI"，而是被工程门禁逐条挡住的');
    const stats = [['317', '条自动验证断言'], ['4', '套质量门禁'], ['19', '轮 Codex 代码审计'], ['8', '阶段真机跑通']];
    stats.forEach((st, i) => {
      const x = 0.82 + i * 3.0;
      s.addText(st[0], { x, y: 1.85, w: 2.7, h: 0.95, align: 'center', fontFace: F.title, fontSize: 52, color: C.cyanL, bold: true });
      s.addText(st[1], { x, y: 2.85, w: 2.7, h: 0.4, align: 'center', fontFace: F.body, fontSize: 12.5, color: C.sub });
    });
    const gates = [
      ['✓ 合约门禁 (35)', '8 阶段链 / 解锁逻辑不被破坏'],
      ['✓ 集成门禁 (231)', 'IPC / 主进程 / 前端集成不回归'],
      ['✓ 迁移门禁 (19)', '跨版本升级老师数据不丢'],
      ['✓ 导出物门禁 (32)', '导出的 docx 正文真含老师填的字段'],
    ];
    gates.forEach((g, i) => {
      const x = 0.82 + i * 3.0;
      s.addShape(pptx.ShapeType.roundRect, { x, y: 3.65, w: 2.82, h: 2.5, rectRadius: 0.09, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 3.65, w: 2.82, h: 0.09, fill: { color: C.cyan } });
      s.addText(g[0], { x: x + 0.22, y: 3.9, w: 2.4, h: 0.75, fontFace: F.title, fontSize: 14.5, color: C.cyanL, bold: true });
      s.addText(g[1], { x: x + 0.22, y: 4.7, w: 2.42, h: 1.3, fontFace: F.body, fontSize: 12, color: C.sub, lineSpacingMultiple: 1.2 });
    });
    s.addText('317 = 35 + 231 + 19 + 32，每次改动都要全绿才能交付——这是我们的开发纪律，不是口号。', { x: 0.82, y: 6.4, w: 11.9, h: 0.4, fontFace: F.body, fontSize: 12.5, color: C.sub, italic: true });
    footer(s, true);
  })();

  // ══ 6 真实交付 + v4.5.0 能力 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '真实交付', '不是 Demo：真老师、真课程、真 API、真文件');
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.75, w: 11.85, h: 1.05, rectRadius: 0.1, fill: { color: 'E9F1F8' }, line: { color: 'C9DBEC', width: 1 } });
    s.addText([
      { text: '广纺织吕老师 2 节教学设计 docx 导入  →  8 阶段全流程真 API 跑通  →  桌面交付 20+ 真实文件\n', options: { fontFace: F.title, fontSize: 14.5, color: C.navy, bold: true } },
      { text: '教学设计 + 信息图、每页带图 PPT、逐页讲稿、互动测验 HTML、课后作业、微课脚本、红字完整版合并报告', options: { fontFace: F.body, fontSize: 12, color: '46586A' } },
    ], { x: 1.1, y: 1.75, w: 11.3, h: 1.05, valign: 'middle', lineSpacingMultiple: 1.1 });
    const cards = [
      ['🖼', 'AI 自动配图', '真数据页代码精排、场景页 AI 生图，含中文图注条（零乱码）'],
      ['🎨', '多种视觉风格', '广纺织标准 / 杂志编排风 / 国潮 / 极简，导出原生可编辑 .pptx'],
      ['🔊', '讲稿朗读 + 声音复刻', '周老师卡通形象 + 可调语速，支持火山真声合成试听'],
      ['📤', '一键多格式导出', 'Word / PPT / PDF / HTML / Markdown，进教师日志统一管理'],
    ];
    cards.forEach((c, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      lightIconCard(s, 0.82 + col * 6.0, 3.0 + row * 1.55, 5.7, 1.4, c[0], c[1], c[2]);
    });
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 6.15, w: 11.85, h: 0.72, rectRadius: 0.36, fill: { color: C.navy } });
    s.addText([
      { text: 'v4.5.0 运营版　', options: { fontFace: F.title, fontSize: 12.5, color: C.cyanL, bold: true } },
      { text: '正式运营版 UI · 开场动画 · 内置帮助中心 · 按节视图 · 参考借鉴 · 教师日志枢纽', options: { fontFace: F.body, fontSize: 12, color: C.white } },
    ], { x: 1.1, y: 6.15, w: 11.3, h: 0.72, valign: 'middle' });
    footer(s, false);
  })();

  // ══ 7 为什么要升级 Web ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '为什么升级 Web', '产品够硬，但从「试点」走向「全校 / 多校规模化」时撞到 4 个天花板');
    const pains = [
      ['📦', '逐台安装', '每位老师电脑单独装 setup.exe、各自配 API，上百人铺开成本高、进度慢'],
      ['🔁', '升级 = 全员重装', '改一个功能就要重打安装包、让上百位老师挨个卸载重装，几乎推不动'],
      ['🐞', 'Bug 修复滞后', '发现问题→改码→重打包→重分发，老师等一轮才用上修复，体验割裂'],
      ['💸', '规模化后成本不可控', '用得越多、token / 出图消耗越大；分散直连零售价，学校长期成本看不清'],
    ];
    pains.forEach((p, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      lightIconCard(s, 0.82 + col * 6.0, 1.95 + row * 2.3, 5.7, 2.05, p[0], p[1], p[2]);
    });
    footer(s, false);
  })();

  // ══ 8 解决思路 单机→Web ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '解决思路', '把单机工具升级为 Web 服务端平台（B/S 架构）');
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.95, w: 5.4, h: 1.35, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '3A4F66', width: 1 } });
    s.addText('现在 · 单机 C/S', { x: 0.82, y: 2.1, w: 5.4, h: 0.4, align: 'center', fontFace: F.body, fontSize: 13, color: C.sub, bold: true });
    s.addText('每台装 exe · 各自升级 · 数据分散 · 成本分散', { x: 0.82, y: 2.5, w: 5.4, h: 0.7, align: 'center', fontFace: F.body, fontSize: 14, color: C.white });
    s.addText('➜', { x: 6.3, y: 2.15, w: 0.8, h: 0.9, align: 'center', valign: 'middle', fontSize: 30, color: C.cyan, bold: true });
    s.addShape(pptx.ShapeType.roundRect, { x: 7.1, y: 1.95, w: 5.4, h: 1.35, rectRadius: 0.1, fill: { color: C.panel }, line: { color: C.cyan, width: 1.5 } });
    s.addText('升级后 · Web B/S', { x: 7.1, y: 2.1, w: 5.4, h: 0.4, align: 'center', fontFace: F.body, fontSize: 13, color: C.cyanL, bold: true });
    s.addText('一次部署 · 浏览器登录即用 · 数据与成本集中', { x: 7.1, y: 2.5, w: 5.4, h: 0.7, align: 'center', fontFace: F.body, fontSize: 14, color: C.white });
    const cols = [
      ['🔄 实时升级', '后台部署一次，全体老师刷新即生效——再没有"重新打包、全员重装"，bug 当天修当天上'],
      ['🗄 集中管理', '账号、课程、产物、用量、权限统一在服务端，学校管理员一屏掌握全局，便于治理评估'],
      ['📈 弹性并发', 'AI 请求统一经服务端代理 + 队列削峰，稳定支撑 100+ 教师同时用，不再各自踩限流'],
    ];
    cols.forEach((c, i) => darkCard(s, 0.82 + i * 3.96, 3.7, 3.72, 3.05, c[0], c[1]));
    footer(s, true);
  })();

  // ══ 9 技术架构 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '技术架构', '复用现有 8 阶段引擎，外面包一层 Web 服务端');
    const layers = [
      ['浏览器 (React)', '教师 / 管理员\n登录即用', C.navy2],
      ['Nginx 网关', 'HTTPS / 负载\n静态分发', C.navy2],
      ['后端 API 服务', '复用 8 阶段\nservices(~70%)', C.panel],
      ['AI 代理层', '统一出量\n队列削峰·限流', C.panel],
      ['算力与存储', '弹性算力\nPostgreSQL·对象存储', C.navy2],
    ];
    const bw = 2.28, gap = 0.12, x0 = 0.82, y0 = 2.2, bh = 1.7;
    layers.forEach((L, i) => {
      const x = x0 + i * (bw + gap);
      s.addShape(pptx.ShapeType.roundRect, { x, y: y0, w: bw, h: bh, rectRadius: 0.09, fill: { color: L[2] }, line: { color: C.cyan, width: 1.25 } });
      s.addText(L[0], { x, y: y0 + 0.22, w: bw, h: 0.55, align: 'center', fontFace: F.title, fontSize: 14, color: C.white, bold: true });
      s.addText(L[1], { x: x + 0.1, y: y0 + 0.82, w: bw - 0.2, h: 0.78, align: 'center', fontFace: F.body, fontSize: 10.5, color: C.sub, lineSpacingMultiple: 1.05 });
      if (i < layers.length - 1) s.addText('▶', { x: x + bw - 0.02, y: y0 + bh / 2 - 0.22, w: 0.16, h: 0.44, align: 'center', valign: 'middle', fontSize: 12, color: C.cyan });
    });
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 4.4, w: 11.7, h: 1.0, rectRadius: 0.08, fill: { color: C.navy2 } });
    s.addText([
      { text: '代码复用率　', options: { fontFace: F.title, fontSize: 14, color: C.cyanL, bold: true } },
      { text: '前端 React UI 60-70%　·　业务 services 70%　·　导出引擎 80%　·　AI Prompts 100%', options: { fontFace: F.body, fontSize: 13.5, color: C.white } },
    ], { x: 1.1, y: 4.4, w: 11.2, h: 1.0, valign: 'middle' });
    s.addText('七成代码可复用——不是从零重写，而是把打磨成熟的 8 阶段引擎"包一层服务端"，工期与风险都可控。', { x: 0.82, y: 5.6, w: 11.7, h: 0.5, fontFace: F.body, fontSize: 12.5, color: C.sub, italic: true });
    footer(s, true);
  })();

  // ══ 10 规模化 100+ 教师 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '规模化 · 100+ 教师', '多用户 Web 端怎么撑住一整所学校');
    const feats = [
      ['👥', '账号与权限', '管理员统一建教师账号、分配课程 / 角色；教师浏览器登录即用，无需各自配置'],
      ['🚦', 'AI 代理队列', '所有出图 / 生成请求经服务端队列削峰、限流重试，根治"多人并发踩限流"'],
      ['⚡', '实时进度推送', 'WebSocket 实时回传生成 / 出图进度，百人同时跑也能看到各自任务状态'],
      ['📊', '算力用量看板', '课数 / 教师数 / 出图数 / token 用量统一统计，学校一屏掌握使用与长期成本'],
      ['🗂', '集中产物管理', '所有课程产物（Word / PPT / PDF / HTML）存服务端，可检索、复用、沉淀校本资源'],
      ['🔐', '数据与安全', '密钥不落前端、上传校验、鉴权中间件；数据全程可控，满足等保要求'],
    ];
    feats.forEach((f, i) => {
      const col = i % 2;
      lightIconCard(s, 0.82 + col * 6.0, 1.9 + (i % 3) * 1.6, 5.7, 1.42, f[0], f[1], f[2]);
    });
    footer(s, false);
  })();

  // ══ 11 核心价值 实时升级 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '核心价值', '后台实时升级 + 远程修复：单机版痛点的根本解法');
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 2.1, w: 5.6, h: 4.2, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '3A4F66', width: 1 } });
    s.addText('单机版', { x: 0.82, y: 2.3, w: 5.6, h: 0.5, align: 'center', fontFace: F.title, fontSize: 18, color: C.sub, bold: true });
    s.addText('· 改一行代码\n· 重新打包 setup.exe\n· 通知上百位老师\n· 逐台卸载 + 重装\n· 老师等一轮才用上', { x: 1.2, y: 2.95, w: 5.0, h: 3.0, fontFace: F.body, fontSize: 15, color: C.white, lineSpacingMultiple: 1.5 });
    s.addShape(pptx.ShapeType.roundRect, { x: 6.9, y: 2.1, w: 5.6, h: 4.2, rectRadius: 0.1, fill: { color: C.panel }, line: { color: C.cyan, width: 1.5 } });
    s.addText('Web 运营版', { x: 6.9, y: 2.3, w: 5.6, h: 0.5, align: 'center', fontFace: F.title, fontSize: 18, color: C.cyanL, bold: true });
    s.addText('✓ 改一行代码\n✓ 后台一次部署\n✓ 老师刷新浏览器\n✓ 立即全员生效\n✓ bug 当天修当天上', { x: 7.3, y: 2.95, w: 5.0, h: 3.0, fontFace: F.body, fontSize: 15, color: C.white, lineSpacingMultiple: 1.5 });
    s.addText('附带：灰度发布 / 一键回滚 / Sentry 错误实时上报 —— 升级风险可控、问题可追。', { x: 0.82, y: 6.55, w: 11.7, h: 0.4, fontFace: F.body, fontSize: 12.5, color: C.sub, italic: true });
    footer(s, true);
  })();

  // ══ 12 算力与长期成本（云端底座 + 运营商 Token 超级入口 · 支撑）══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '算力与长期成本', '我们替学校算的长期账：云端底座 + 运营商 Token 超级入口');
    const panels = [
      ['☁️ 统一云端 · 运营商算力底座', C.navy2, [
        '学校不买服务器、不买 GPU、不直连零售价',
        '算力依托国内电信运营商一体化算力网络',
        '弹性扩容、就近调度、稳定合规（东数西算）',
      ]],
      ['🔑 Token 超级入口 · 长期成本优势', C.panel, [
        '海量院校 token 需求聚合走运营商通道',
        '单位成本远低于各校零售直连；国资通道合规',
        '成本随规模谈定、长期可预期、用量看板可视',
      ]],
    ];
    panels.forEach((p, i) => {
      const x = 0.82 + i * 6.05;
      const hot = i === 1;
      s.addShape(pptx.ShapeType.roundRect, { x, y: 2.05, w: 5.75, h: 3.9, rectRadius: 0.11, fill: { color: p[1] }, line: { color: hot ? C.cyan : '2A4E72', width: hot ? 2 : 1 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 2.05, w: 5.75, h: 0.1, fill: { color: C.cyan } });
      s.addText(p[0], { x: x + 0.35, y: 2.35, w: 5.1, h: 0.6, fontFace: F.title, fontSize: 17, color: hot ? C.cyanL : C.white, bold: true });
      p[2].forEach((li, j) => {
        s.addText('•', { x: x + 0.4, y: 3.15 + j * 0.8, w: 0.3, h: 0.5, fontSize: 15, color: C.cyan, bold: true });
        s.addText(li, { x: x + 0.72, y: 3.1 + j * 0.8, w: 4.75, h: 0.75, fontFace: F.body, fontSize: 13, color: hot ? C.white : C.sub, lineSpacingMultiple: 1.1 });
      });
    });
    s.addText('※ 运营商是我们为学校引入的"算力供给方"——目的是把长期 token 成本压住、可预期，不再逐校自建服务器。', { x: 0.82, y: 6.25, w: 11.9, h: 0.45, fontFace: F.body, fontSize: 12.5, color: C.cyanL, italic: true });
    footer(s, true);
  })();

  // ══ 13 长期运营合作 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '合作定位', '不只是"开发一个 Agent"，而是"长期运营合作"');
    const stages = [
      ['① 建设期', '把 Agent 开发交付', ['Web 化 + 业务需求定制', '对接学校专业 / 教学口径', '登录、账号、8 阶段联调', '部署上线 + 教师试用']],
      ['② 运营期（重点）', '算力 / token 长期成本控制', ['统一算力供给 + 成本可视', '用量看板 + 长期成本可预期', '随规模谈定长期单位成本', '持续升级 + 稳定保障']],
    ];
    stages.forEach((st, i) => {
      const x = 0.82 + i * 6.05;
      const hot = i === 1;
      s.addShape(pptx.ShapeType.roundRect, { x, y: 1.95, w: 5.75, h: 4.7, rectRadius: 0.12, fill: { color: C.white }, line: { color: hot ? C.cyan : 'D7E3EE', width: hot ? 2 : 1 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 1.95, w: 5.75, h: 0.12, fill: { color: hot ? C.cyan : C.navy } });
      s.addText(st[0], { x: x + 0.35, y: 2.25, w: 5.1, h: 0.5, fontFace: F.title, fontSize: 20, color: hot ? '11557A' : C.navy, bold: true });
      s.addText(st[1], { x: x + 0.35, y: 2.8, w: 5.1, h: 0.45, fontFace: F.body, fontSize: 14, color: hot ? '2E9E5B' : '5A6E80', bold: true });
      st[2].forEach((li, j) => {
        s.addText('•', { x: x + 0.4, y: 3.45 + j * 0.62, w: 0.3, h: 0.5, fontSize: 14, color: C.cyan, bold: true });
        s.addText(li, { x: x + 0.72, y: 3.45 + j * 0.62, w: 4.7, h: 0.5, fontFace: F.body, fontSize: 13.5, color: '33485B' });
      });
    });
    s.addText('运营期才是长期价值所在：用课越多、token 消耗越大——把长期单位成本压住、可预期，是我们对学校的核心承诺。', { x: 0.82, y: 6.75, w: 11.9, h: 0.4, fontFace: F.body, fontSize: 12.5, color: '4C5E70', italic: true });
    footer(s, false);
  })();

  // ══ 14 三方共赢（驭课主导）══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '合作模式', '驭课主导 · 三方共赢 —— 我们 × 电信运营商 × 职业院校');
    const parties = [
      ['🧩 驭课（主导）', '产品 + 集成 + 运营', ['8 阶段平台研发与 Web 化', '业务定制、部署、运维', '统筹算力接入与长期运营']],
      ['📡 电信运营商', '算力供给方', ['一体化算力网络承载', 'Token 超级入口聚合降本', '国资通道 · 合规稳定']],
      ['🏫 职业院校', '能力使用方', ['真实教学 / 专业场景', '规模化用量沉淀', '成本长期可控可预期']],
    ];
    parties.forEach((p, i) => {
      const x = 0.82 + i * 3.96;
      const hot = i === 0;
      s.addShape(pptx.ShapeType.roundRect, { x, y: 2.1, w: 3.72, h: 3.9, rectRadius: 0.1, fill: { color: hot ? C.panel : C.navy2 }, line: { color: hot ? C.cyan : '24486E', width: hot ? 2 : 1 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 2.1, w: 3.72, h: 0.1, fill: { color: C.cyan } });
      s.addText(p[0], { x: x + 0.3, y: 2.35, w: 3.2, h: 0.5, fontFace: F.title, fontSize: 17, color: hot ? C.cyanL : C.white, bold: true });
      s.addText(p[1], { x: x + 0.3, y: 2.9, w: 3.2, h: 0.4, fontFace: F.body, fontSize: 12.5, color: hot ? C.white : C.cyanL, bold: true });
      p[2].forEach((li, j) => {
        s.addText('·', { x: x + 0.32, y: 3.5 + j * 0.66, w: 0.25, h: 0.5, fontSize: 14, color: C.cyan, bold: true });
        s.addText(li, { x: x + 0.58, y: 3.5 + j * 0.66, w: 2.95, h: 0.6, fontFace: F.body, fontSize: 12, color: C.sub, lineSpacingMultiple: 1.05 });
      });
    });
    s.addText('驭课是合作的主体与接口人：学校只和我们谈——我们把产品、算力、运营一并交付并长期负责。', { x: 0.82, y: 6.3, w: 11.7, h: 0.4, fontFace: F.body, fontSize: 13, color: C.cyanL, italic: true });
    footer(s, true);
  })();

  // ══ 15 保障与交付 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '保障与交付', '不止交一套代码，交可持续运行的服务');
    const items = [
      ['🕔', '7×24 响应', '维护期内 7×24 响应机制，紧急故障优先处理，保障期末 / 评估高峰稳定'],
      ['🔄', '持续升级', '维护周期内持续迭代功能、修复缺陷，后台统一推送、全员即时生效'],
      ['🔐', '数据与合规', '密钥不外泄、鉴权 + 上传校验，配合学校等保要求；数据全程可控'],
      ['📦', '完整交付', '源码 + 部署文档 + 运维手册 + 管理员 / 教师培训 + 验收报告，学校自主可控'],
    ];
    items.forEach((it, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      lightIconCard(s, 0.82 + col * 6.0, 2.1 + row * 2.15, 5.7, 1.9, it[0], it[1], it[2]);
    });
    footer(s, false);
  })();

  // ══ 16 实施路线 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '实施路线', '从方案沟通到长期运营合作的完整路径');
    const steps = [
      ['1', '方案沟通', '需求对齐\n合作意向'],
      ['2', '长期运营\n服务协议', '确定范围\n服务条款'],
      ['3', 'Web 开发', '业务定制\n+ Web 化'],
      ['4', '算力接入', '统一算力\n供给对接'],
      ['5', '上线试点', '部署 + 教师\n试用验收'],
      ['6', '长期运营', '规模化 · 7×24\n升级 + 成本管控'],
    ];
    const bw = 1.86, gap = 0.13, x0 = 0.82, y0 = 2.35, bh = 2.4;
    steps.forEach((st, i) => {
      const x = x0 + i * (bw + gap);
      const hot = i >= 3;
      s.addShape(pptx.ShapeType.roundRect, { x, y: y0, w: bw, h: bh, rectRadius: 0.1, fill: { color: hot ? C.panel : C.navy2 }, line: { color: hot ? C.cyan : '2A4E72', width: hot ? 1.75 : 1 } });
      s.addShape(pptx.ShapeType.ellipse, { x: x + bw / 2 - 0.28, y: y0 + 0.25, w: 0.56, h: 0.56, fill: { color: C.cyan } });
      s.addText(st[0], { x: x + bw / 2 - 0.28, y: y0 + 0.25, w: 0.56, h: 0.56, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 18, color: C.navy, bold: true });
      s.addText(st[1], { x, y: y0 + 0.95, w: bw, h: 0.7, align: 'center', fontFace: F.title, fontSize: 13.5, color: C.white, bold: true, lineSpacingMultiple: 0.95 });
      s.addText(st[2], { x, y: y0 + 1.62, w: bw, h: 0.65, align: 'center', fontFace: F.body, fontSize: 10.5, color: C.sub, lineSpacingMultiple: 1.0 });
      if (i < steps.length - 1) s.addText('▶', { x: x + bw - 0.03, y: y0 + bh / 2 - 0.2, w: gap + 0.05, h: 0.4, align: 'center', valign: 'middle', fontSize: 11, color: C.cyan });
    });
    s.addText('采购走「长期运营服务协议」而非一次性买断——建设 + 运营打通，赶在使用旺季前上线试点。', { x: 0.82, y: 5.5, w: 11.7, h: 0.5, fontFace: F.body, fontSize: 13, color: C.cyanL, italic: true });
    footer(s, true);
  })();

  // ══ 17 收尾 ══
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    s.addShape(pptx.ShapeType.ellipse, { x: -2.5, y: 3.4, w: 6.5, h: 6.5, fill: { color: C.navy2 } });
    s.addShape(pptx.ShapeType.ellipse, { x: 10.2, y: -2.6, w: 6.2, h: 6.2, fill: { color: C.navy3 } });
    if (fs.existsSync(MARK_CYAN)) s.addImage({ path: MARK_CYAN, x: 6.0, y: 1.05, w: 1.35, h: 1.35 });
    s.addText('从一套好用的工具，到全校共用的运营平台', { x: 0.8, y: 2.75, w: 11.7, h: 0.8, align: 'center', fontFace: F.title, fontSize: 32, color: C.white, bold: true });
    s.addText('驭课 Agent · Web 运营版 —— 8 阶段课程开发能力规模化落地，长期用得起', { x: 0.8, y: 3.7, w: 11.7, h: 0.5, align: 'center', fontFace: F.body, fontSize: 16, color: C.cyanL });
    s.addText('期待与贵校达成长期运营合作', { x: 0.8, y: 4.35, w: 11.7, h: 0.5, align: 'center', fontFace: F.body, fontSize: 15, color: C.sub });
    const tags = ['8 阶段工作流', '317 条质量门禁', 'Web 规模化', '长期运营服务协议'];
    tags.forEach((t, i) => {
      const tw = 2.75, x = (W - (tags.length * tw + (tags.length - 1) * 0.25)) / 2 + i * (tw + 0.25);
      s.addShape(pptx.ShapeType.roundRect, { x, y: 5.3, w: tw, h: 0.6, rectRadius: 0.3, fill: { color: C.navy2 }, line: { color: C.cyan, width: 1 } });
      s.addText(t, { x, y: 5.3, w: tw, h: 0.6, align: 'center', valign: 'middle', fontFace: F.body, fontSize: 12.5, color: C.cyanL, bold: true });
    });
  })();

  await pptx.writeFile({ fileName: OUT });
  console.log('[deck] 写出：', OUT, '| slides: 17');
}
build().catch((e) => { console.error(e); process.exit(1); });
