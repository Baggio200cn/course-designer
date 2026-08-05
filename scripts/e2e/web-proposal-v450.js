/* 驭课 Agent · Web 运营版 —— 面向职业院校的商用合作提案 PPT（v4.5.0 改版）
 * 定位转向（用户 4 诉求）：
 *   1 用 v4.5.0 内容 + 新缰绳环标识渲染
 *   2 封面嵌 10s 开场视频（自动播放）
 *   3 去本地化部署 → 强调与「国内电信运营商」合作：Token 超级入口 + 算力底座；
 *     强调与职业院校的「长期运营合作」——建设期(开发) + 运营期(算力/token 长期成本控制)
 *   4 去掉所有费用预估
 * 采购口径：弱化招投标 → 「长期运营服务协议」
 * 品牌色：navy 0F2A44 + cyan 3BB4E5（与桌面 v4.5.0 一致）
 * 用法：node scripts/e2e/web-proposal-v450.js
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
const OUT = path.join(OUT_DIR, '驭课 Agent · Web 运营版 — 学校商用合作方案.pptx');
const VIDEO = path.join(OUT_DIR, '驭课-开场-10s.mp4');
const POSTER = path.join(OUT_DIR, '驭课-开场-poster.png');
const MARK = path.join(OUT_DIR, '.mark-cyan.png');   // 临时：青色缰绳环（透明底）

const W = 13.333, H = 7.5;
const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE';
pptx.theme = { headFontFace: F.title, bodyFontFace: F.body, lang: 'zh-CN' };
pptx.author = '驭课 Agent';
pptx.company = '驭课 Agent';
pptx.title = '驭课 Agent Web 运营版 学校商用合作方案';

// ── 生成青色缰绳环 mark（透明底，用于深色页）──
async function makeMark() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 1024 1024">
    <g fill="none" stroke="#5BC5EE" stroke-width="74" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="430" cy="560" r="228"/>
      <path d="M610 730 L838 372"/>
      <path d="M838 372 L720 392 M838 372 L820 512"/>
    </g>
    <circle cx="430" cy="560" r="52" fill="#5BC5EE"/>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(MARK);
}

// ── 版式 helper ──
function fill(s, color) { s.background = { color }; }
function darkHeader(s, kicker, title, idx) {
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  if (kicker) s.addText(kicker, { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText(title, { x: 0.82, y: 0.86, w: 11, h: 0.7, fontFace: F.title, fontSize: 27, color: C.white, bold: true });
  if (idx) s.addText(String(idx).padStart(2, '0'), { x: W - 1.7, y: 0.5, w: 1.3, h: 0.9, align: 'right', fontFace: F.body, fontSize: 40, color: C.navy2, bold: true });
}
function lightHeader(s, kicker, title) {
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  s.addText(kicker, { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText(title, { x: 0.82, y: 0.86, w: 11.9, h: 0.7, fontFace: F.title, fontSize: 25, color: C.ink, bold: true });
}
function footer(s, dark) {
  s.addText('驭课 Agent · Web 运营版  ·  面向职业院校的商用合作方案', { x: 0.6, y: H - 0.42, w: 10, h: 0.3, fontFace: F.body, fontSize: 9, color: dark ? C.sub : '8AA0B5' });
}
// 深色页卡片
function darkCard(s, x, y, w, h, title, body, opt = {}) {
  s.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.1, fill: { color: opt.bg || C.navy2 }, line: { color: opt.line || '24486E', width: 1 } });
  s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h, fill: { color: C.cyan } });
  s.addText(title, { x: x + 0.3, y: y + 0.24, w: w - 0.55, h: 0.5, fontFace: F.title, fontSize: opt.tSize || 17, color: C.white, bold: true });
  s.addText(body, { x: x + 0.3, y: y + 0.82, w: w - 0.55, h: h - 1.0, fontFace: F.body, fontSize: opt.bSize || 12.5, color: C.sub, lineSpacingMultiple: 1.2 });
}
// 浅色页卡片（带 icon）
function lightIconCard(s, x, y, w, h, icon, title, body) {
  s.addShape(pptx.ShapeType.roundRect, { x, y, w, h, rectRadius: 0.1, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 } });
  s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h, fill: { color: C.cyan } });
  s.addText(icon, { x: x + 0.25, y: y + 0.22, w: 0.9, h: 0.7, fontSize: 28 });
  s.addText(title, { x: x + 1.15, y: y + 0.24, w: w - 1.35, h: 0.5, fontFace: F.title, fontSize: 16.5, color: C.navy, bold: true });
  s.addText(body, { x: x + 1.15, y: y + 0.8, w: w - 1.4, h: h - 0.95, fontFace: F.body, fontSize: 12, color: '46586A', lineSpacingMultiple: 1.12 });
}

async function build() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  await makeMark();

  // ════════ 1 封面（嵌 10s 开场视频，自动播放）════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    s.addShape(pptx.ShapeType.ellipse, { x: 9.6, y: -2.4, w: 6.8, h: 6.8, fill: { color: C.navy2 } });
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.22, h: H, fill: { color: C.cyan } });
    // 开场视频（16:9，居中偏上）——自动播放（后置 XML 处理）
    const posterB64 = 'data:image/png;base64,' + fs.readFileSync(POSTER).toString('base64');
    s.addMedia({ type: 'video', path: VIDEO, cover: posterB64, x: 2.17, y: 0.62, w: 9.0, h: 5.06 });
    s.addShape(pptx.ShapeType.rect, { x: 2.17, y: 0.62, w: 9.0, h: 0.03, fill: { color: C.cyan } });
    s.addText('▶  开场动画 · 打开首页自动播放（10 秒）', { x: 2.17, y: 5.72, w: 9.0, h: 0.34, align: 'center', fontFace: F.body, fontSize: 11.5, color: C.sub });
    s.addText('驭课 Agent · Web 运营版 · v4.5.0', { x: 0, y: 6.25, w: W, h: 0.5, align: 'center', fontFace: F.title, fontSize: 24, color: C.white, bold: true });
    s.addText('面向职业院校的 AI 课程开发平台 —— 从工具到运营级算力合作', { x: 0, y: 6.78, w: W, h: 0.4, align: 'center', fontFace: F.body, fontSize: 14, color: C.cyanL });
  })();

  // ════════ 2 为什么要升级 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '为什么要升级', '单机版好用，但从「试点」走向「全校 / 多校规模化运营」时撞到 4 个天花板');
    const pains = [
      ['📦', '逐台安装', '每位老师电脑单独下载 setup.exe、各自配 API，上百人规模化铺开成本高、进度慢'],
      ['🔁', '升级 = 全员重装', '改一个功能就要重打安装包、让上百位老师挨个卸载重装，几乎推不动'],
      ['🐞', 'Bug 修复滞后', '发现问题→改码→重打包→重分发，老师等一轮才用上修复，体验割裂'],
      ['💸', '规模化后算力成本不可控', '用得越多、token / 出图消耗越大；分散直连零售价，学校对长期成本看不清、压不住'],
    ];
    pains.forEach((p, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      lightIconCard(s, 0.82 + col * 6.0, 1.95 + row * 2.3, 5.7, 2.05, p[0], p[1], p[2]);
    });
    footer(s, false);
  })();

  // ════════ 3 解决思路：单机→Web ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '解决思路', '把单机工具升级为 Web 服务端平台（B/S 架构）', 1);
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

  // ════════ 4 【改】部署形态：云端 + 运营商算力底座 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '部署形态', '统一云端部署 —— 算力由「国内电信运营商」一体化算力网络承载');
    s.addText('学校不买服务器、不买 GPU、不直连零售价：算力从运营商算力底座弹性调用，就近、稳定、可扩。', { x: 0.82, y: 1.75, w: 11.8, h: 0.45, fontFace: F.body, fontSize: 14, color: '33485B' });
    const cards = [
      ['☁️', '统一云端 · 免运维', '我方 / 运营商托管，学校零硬件投入；开箱即用，外网浏览器登录即可'],
      ['🏗', '运营商算力底座', '依托国内电信运营商一体化算力网络（东数西算），弹性扩容、就近调度、稳定合规'],
      ['🔐', '数据与合规', '密钥不落前端、鉴权 + 上传校验；数据存合规云 / 运营商合规通道，满足等保要求'],
      ['🔄', '实时升级 · 远程修复', '后台统一推送、全员刷新生效——相比单机版的根本改变，风险可控、问题可追'],
    ];
    cards.forEach((c, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      lightIconCard(s, 0.82 + col * 6.0, 2.35 + row * 2.05, 5.7, 1.85, c[0], c[1], c[2]);
    });
    s.addText('※ 不再提供「逐校本地化服务器」形态——规模化运营下，云端 + 运营商算力底座才能把长期成本压住。', { x: 0.82, y: 6.5, w: 11.8, h: 0.4, fontFace: F.body, fontSize: 12, color: '6C7E90', italic: true });
  })();

  // ════════ 5 【新·灵魂】Token 超级入口 · 与电信运营商战略合作 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '算力合作 · 核心', 'Token 超级入口 —— 与国内电信运营商的战略合作', 2);
    // 三层通道流程
    const flow = [
      ['职业院校 / 教师', 'React Web\n浏览器登录即用'],
      ['驭课平台', '8 阶段引擎\n+ AI 代理层'],
      ['电信运营商', 'Token 超级入口\n算力底座'],
      ['多模型算力池', '主流大模型\n弹性 · 就近'],
    ];
    const bw = 2.72, gap = 0.42, x0 = 0.82, y0 = 2.05, bh = 1.5;
    flow.forEach((L, i) => {
      const x = x0 + i * (bw + gap);
      const hot = i === 2;
      s.addShape(pptx.ShapeType.roundRect, { x, y: y0, w: bw, h: bh, rectRadius: 0.1, fill: { color: hot ? C.panel : C.navy2 }, line: { color: hot ? C.cyan : '2A4E72', width: hot ? 2 : 1 } });
      s.addText(L[0], { x, y: y0 + 0.2, w: bw, h: 0.5, align: 'center', fontFace: F.title, fontSize: 15, color: hot ? C.cyanL : C.white, bold: true });
      s.addText(L[1], { x, y: y0 + 0.72, w: bw, h: 0.7, align: 'center', fontFace: F.body, fontSize: 11, color: C.sub, lineSpacingMultiple: 1.05 });
      if (i < flow.length - 1) s.addText('▶', { x: x + bw + 0.04, y: y0 + bh / 2 - 0.22, w: gap - 0.06, h: 0.44, align: 'center', valign: 'middle', fontSize: 15, color: C.cyan });
    });
    // 价值四点
    const vals = [
      ['规模聚合 · 降本', '海量院校 token 需求聚合走运营商通道，单位成本远低于各校零售直连'],
      ['国资通道 · 合规', '电信运营商国资背景，通道稳定、合规可审计，适配政府 / 学校采购'],
      ['弹性就近 · 稳定', '一体化算力网络就近调度、弹性扩容，教学高峰不掉链'],
      ['长期可预期', 'token / 算力成本随规模谈定、长期可预期，学校不被单一云厂商零售价绑架'],
    ];
    vals.forEach((v, i) => {
      const x = 0.82 + i * 3.03;
      s.addShape(pptx.ShapeType.roundRect, { x, y: 3.95, w: 2.85, h: 2.75, rectRadius: 0.09, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 3.95, w: 2.85, h: 0.09, fill: { color: C.cyan } });
      s.addText(v[0], { x: x + 0.22, y: 4.2, w: 2.45, h: 0.75, fontFace: F.title, fontSize: 14.5, color: C.cyanL, bold: true });
      s.addText(v[1], { x: x + 0.22, y: 4.98, w: 2.45, h: 1.6, fontFace: F.body, fontSize: 11.5, color: C.sub, lineSpacingMultiple: 1.2 });
    });
    footer(s, true);
  })();

  // ════════ 6 技术架构 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '技术架构', '复用现有 8 阶段引擎，外面包一层 Web 服务端', 3);
    const layers = [
      ['浏览器 (React)', '教师 / 管理员\n登录即用', C.navy2],
      ['Nginx 网关', 'HTTPS / 负载\n静态分发', C.navy2],
      ['后端 API 服务', '复用 8 阶段\nservices(~70%)', C.panel],
      ['AI 代理层', '经运营商\nToken 超级入口', C.panel],
      ['算力与存储', '运营商算力底座\nPostgreSQL·对象存储', C.navy2],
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
    s.addText('AI 代理层不再各自直连零售端点，而是统一经运营商 Token 超级入口出量——降本、限流、可审计。', { x: 0.82, y: 5.6, w: 11.7, h: 0.5, fontFace: F.body, fontSize: 12.5, color: C.sub, italic: true });
    footer(s, true);
  })();

  // ════════ 7 规模化 100+ 教师 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '规模化 · 100+ 教师', '多用户 Web 端怎么撑住一整所学校');
    const feats = [
      ['👥', '账号与权限', '管理员统一建教师账号、分配课程 / 角色；教师浏览器登录即用，无需各自配置'],
      ['🚦', 'AI 代理队列', '所有出图 / 生成请求经服务端队列削峰、限流重试，根治"多人并发踩限流"'],
      ['⚡', '实时进度推送', 'WebSocket 实时回传生成 / 出图进度，百人同时跑也能看到各自任务状态'],
      ['📊', '算力用量看板', '课数 / 教师数 / 出图数 / token 用量统一统计，学校一屏掌握使用与长期成本'],
      ['🗂', '集中产物管理', '所有课程产物（Word / PPT / PDF / HTML）存服务端，可检索、复用、沉淀为校本资源'],
      ['🔐', '数据与安全', '密钥不落前端、上传校验、鉴权中间件；走运营商合规通道，数据全程可控'],
    ];
    feats.forEach((f, i) => {
      const col = i % 2, row = Math.floor(i / 3);  // 3 行 2 列
      const x = 0.82 + col * 6.0, y = 1.9 + (i % 3) * 1.6;
      lightIconCard(s, x, y, 5.7, 1.42, f[0], f[1], f[2]);
    });
    footer(s, false);
  })();

  // ════════ 8 核心价值 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '核心价值', '后台实时升级 + 远程修复：单机版痛点的根本解法', 4);
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 2.1, w: 5.6, h: 4.2, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '3A4F66', width: 1 } });
    s.addText('单机版', { x: 0.82, y: 2.3, w: 5.6, h: 0.5, align: 'center', fontFace: F.title, fontSize: 18, color: C.sub, bold: true });
    s.addText('· 改一行代码\n· 重新打包 setup.exe\n· 通知上百位老师\n· 逐台卸载 + 重装\n· 老师等一轮才用上', { x: 1.2, y: 2.95, w: 5.0, h: 3.0, fontFace: F.body, fontSize: 15, color: C.white, lineSpacingMultiple: 1.5 });
    s.addShape(pptx.ShapeType.roundRect, { x: 6.9, y: 2.1, w: 5.6, h: 4.2, rectRadius: 0.1, fill: { color: C.panel }, line: { color: C.cyan, width: 1.5 } });
    s.addText('Web 运营版', { x: 6.9, y: 2.3, w: 5.6, h: 0.5, align: 'center', fontFace: F.title, fontSize: 18, color: C.cyanL, bold: true });
    s.addText('✓ 改一行代码\n✓ 后台一次部署\n✓ 老师刷新浏览器\n✓ 立即全员生效\n✓ bug 当天修当天上', { x: 7.3, y: 2.95, w: 5.0, h: 3.0, fontFace: F.body, fontSize: 15, color: C.white, lineSpacingMultiple: 1.5 });
    s.addText('附带：灰度发布 / 一键回滚 / Sentry 错误实时上报 —— 升级风险可控、问题可追。', { x: 0.82, y: 6.55, w: 11.7, h: 0.4, fontFace: F.body, fontSize: 12.5, color: C.sub, italic: true });
    footer(s, true);
  })();

  // ════════ 9 【改】不只是开发，是长期运营合作 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '合作定位', '不只是"开发一个 Agent"，而是"长期运营合作"');
    const stages = [
      ['① 建设期', '把 Agent 开发出来', ['Web 化 + 业务需求定制', '对接学校专业 / 教学口径', '登录、账号、8 阶段联调', '部署上线 + 教师试用'], C.navy],
      ['② 运营期（重点）', '算力 / token 长期成本控制', ['接入运营商 Token 超级入口', '用量看板 + 成本可视', '随规模谈定长期单位成本', '持续升级 + 稳定保障'], C.cyan],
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
    s.addText('运营期才是长期价值所在：用课越多、token 消耗越大——靠运营商底座把长期单位成本压住、可预期。', { x: 0.82, y: 6.75, w: 11.8, h: 0.4, fontFace: F.body, fontSize: 12.5, color: '4C5E70', italic: true });
  })();

  // ════════ 10 【新】三方共赢模式 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '合作模式', '三方共赢 —— 我方 × 电信运营商 × 职业院校', 5);
    const parties = [
      ['🧩 我方', '产品 + 集成方', ['驭课平台研发与 Web 化', '业务定制与部署运维', '对接运营商算力 / token 通道']],
      ['📡 电信运营商', '算力底座 + Token 入口', ['一体化算力网络承载', 'Token 超级入口聚合降本', '国资通道 · 合规稳定']],
      ['🏫 职业院校', '场景 + 规模', ['真实教学 / 专业场景', '规模化用量沉淀', '成本长期可控可预期']],
    ];
    parties.forEach((p, i) => {
      const x = 0.82 + i * 3.96;
      s.addShape(pptx.ShapeType.roundRect, { x, y: 2.1, w: 3.72, h: 3.9, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
      s.addShape(pptx.ShapeType.rect, { x, y: 2.1, w: 3.72, h: 0.1, fill: { color: C.cyan } });
      s.addText(p[0], { x: x + 0.3, y: 2.35, w: 3.2, h: 0.5, fontFace: F.title, fontSize: 18, color: C.white, bold: true });
      s.addText(p[1], { x: x + 0.3, y: 2.9, w: 3.2, h: 0.4, fontFace: F.body, fontSize: 12.5, color: C.cyanL, bold: true });
      p[2].forEach((li, j) => {
        s.addText('·', { x: x + 0.32, y: 3.5 + j * 0.66, w: 0.25, h: 0.5, fontSize: 14, color: C.cyan, bold: true });
        s.addText(li, { x: x + 0.58, y: 3.5 + j * 0.66, w: 2.95, h: 0.6, fontFace: F.body, fontSize: 12, color: C.sub, lineSpacingMultiple: 1.05 });
      });
    });
    s.addText('不是一锤子买卖：随办学规模与用量共同成长的长期运营合作，三方各取所长、利益一致。', { x: 0.82, y: 6.3, w: 11.7, h: 0.4, fontFace: F.body, fontSize: 13, color: C.cyanL, italic: true });
    footer(s, true);
  })();

  // ════════ 11 保障与交付 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.paper);
    lightHeader(s, '保障与交付', '不止交一套代码，交可持续运行的服务');
    const items = [
      ['🕔', '7×24 响应', '维护期内 7×24 响应机制，紧急故障优先处理，保障期末 / 评估高峰稳定'],
      ['🔄', '持续升级', '维护周期内持续迭代功能、修复缺陷，后台统一推送、全员即时生效'],
      ['🔐', '数据与合规', '走运营商合规通道；密钥不外泄、鉴权 + 上传校验，配合学校等保要求'],
      ['📦', '完整交付', '源码 + 部署文档 + 运维手册 + 管理员 / 教师培训 + 验收报告，学校自主可控'],
    ];
    items.forEach((it, i) => {
      const col = i % 2, row = Math.floor(i / 2);
      lightIconCard(s, 0.82 + col * 6.0, 2.1 + row * 2.15, 5.7, 1.9, it[0], it[1], it[2]);
    });
    footer(s, false);
  })();

  // ════════ 12 实施路线 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    darkHeader(s, '实施路线', '从方案沟通到长期运营合作的完整路径', 6);
    const steps = [
      ['1', '方案沟通', '需求对齐\n合作意向'],
      ['2', '长期运营\n服务协议', '确定范围\n服务条款'],
      ['3', 'Web 开发', '业务定制\n+ Web 化'],
      ['4', '算力接入', '运营商 Token\n超级入口'],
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

  // ════════ 13 收尾 ════════
  (() => {
    const s = pptx.addSlide(); fill(s, C.navy);
    s.addShape(pptx.ShapeType.ellipse, { x: -2.5, y: 3.4, w: 6.5, h: 6.5, fill: { color: C.navy2 } });
    s.addShape(pptx.ShapeType.ellipse, { x: 10.2, y: -2.6, w: 6.2, h: 6.2, fill: { color: C.navy3 } });
    if (fs.existsSync(MARK)) s.addImage({ path: MARK, x: 6.0, y: 1.05, w: 1.35, h: 1.35 });
    s.addText('一次部署，全校共用，长期低成本运营', { x: 0.8, y: 2.75, w: 11.7, h: 0.8, align: 'center', fontFace: F.title, fontSize: 34, color: C.white, bold: true });
    s.addText('驭课 Agent · Web 运营版 —— 让职教 AI 课程开发能力规模化落地、长期用得起', { x: 0.8, y: 3.7, w: 11.7, h: 0.5, align: 'center', fontFace: F.body, fontSize: 16, color: C.cyanL });
    s.addText('期待与贵校共建「职教 AI 算力运营」新模式', { x: 0.8, y: 4.35, w: 11.7, h: 0.5, align: 'center', fontFace: F.body, fontSize: 15, color: C.sub });
    const tags = ['运营商算力底座', 'Token 超级入口', '长期运营服务协议', '7×24 保障'];
    tags.forEach((t, i) => {
      const tw = 2.75, x = (W - (tags.length * tw + (tags.length - 1) * 0.25)) / 2 + i * (tw + 0.25);
      s.addShape(pptx.ShapeType.roundRect, { x, y: 5.3, w: tw, h: 0.6, rectRadius: 0.3, fill: { color: C.navy2 }, line: { color: C.cyan, width: 1 } });
      s.addText(t, { x, y: 5.3, w: tw, h: 0.6, align: 'center', valign: 'middle', fontFace: F.body, fontSize: 12.5, color: C.cyanL, bold: true });
    });
  })();

  await pptx.writeFile({ fileName: OUT });
  console.log('[deck] 写出：', OUT);
  console.log('[deck] slides:', 13);
}
build().catch((e) => { console.error(e); process.exit(1); });
