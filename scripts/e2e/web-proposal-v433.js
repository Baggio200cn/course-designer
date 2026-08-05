/* 驭课 Agent · Web 服务端版 —— 面向学校的商用部署提案 PPT
 * 口径来自用户 6 条诉求：本地化/云端部署·实时升级修复 / 100+教师web落地 / 2个月双线开发 /
 *   16万起(含前期测试token,交付后学校自付token) / 招投标·年维护15%·7×24·3年维护
 * 品牌色：navy 0F2A44 + cyan 3BB4E5（与推广PPT一致）
 * 用法：node scripts/e2e/web-proposal-v433.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const ROOT = 'C:/Users/Zhaol/Desktop/course-designer';
const PptxGenJS = require(path.join(ROOT, 'node_modules/pptxgenjs'));

const C = {
  navy: '0F2A44', navy2: '173A5C', navy3: '0B2036',
  cyan: '3BB4E5', cyanL: '5BC5EE', white: 'FFFFFF',
  sub: 'B8CBE0', ink: '1A2B3C', paper: 'F4F8FC', gold: 'E5B53B', green: '2E9E5B',
};
const F = { title: 'Microsoft YaHei', body: 'Microsoft YaHei' };
const LOGO = path.join(ROOT, 'src/renderer/src/assets/logo.png');
const OUT_DIR = 'C:/Users/Zhaol/Desktop/驭课-Web版商用提案-0623';
const OUT = path.join(OUT_DIR, '驭课 Agent · Web 服务端版 — 学校商用部署方案.pptx');

const pptx = new PptxGenJS();
pptx.layout = 'LAYOUT_WIDE';
pptx.theme = { headFontFace: F.title, bodyFontFace: F.body, lang: 'zh-CN' };
pptx.author = '驭课 Agent';
pptx.company = '驭课 Agent';
pptx.title = '驭课 Agent Web 服务端版 学校商用部署方案';
const W = 13.333, H = 7.5;

function fill(s, color) { s.background = { color }; }
function darkHeader(s, kicker, title, idx) {
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  if (kicker) s.addText(kicker, { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText(title, { x: 0.82, y: 0.86, w: 11, h: 0.7, fontFace: F.title, fontSize: 28, color: C.white, bold: true });
  if (idx) s.addText(String(idx).padStart(2, '0'), { x: W - 1.7, y: 0.5, w: 1.3, h: 0.9, align: 'right', fontFace: F.body, fontSize: 40, color: C.navy2, bold: true });
}
function lightHeader(s, kicker, title) {
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  s.addShape(pptx.ShapeType.rect, { x: 0.6, y: 0.62, w: 0.12, h: 0.86, fill: { color: C.cyan } });
  s.addText(kicker, { x: 0.85, y: 0.55, w: 9, h: 0.34, fontFace: F.body, fontSize: 13, color: C.cyan, bold: true, charSpacing: 2 });
  s.addText(title, { x: 0.82, y: 0.86, w: 11.8, h: 0.7, fontFace: F.title, fontSize: 26, color: C.ink, bold: true });
}
function footer(s, dark) {
  s.addText('驭课 Agent · Web 服务端版  ·  学校商用部署方案', { x: 0.6, y: H - 0.42, w: 9, h: 0.3, fontFace: F.body, fontSize: 9, color: dark ? C.sub : '8AA0B5' });
}

// ════════ 1 封面 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  s.addShape(pptx.ShapeType.ellipse, { x: 9.4, y: -2.2, w: 6.5, h: 6.5, fill: { color: C.navy2 } });
  s.addShape(pptx.ShapeType.ellipse, { x: 11.2, y: 3.4, w: 4.6, h: 4.6, fill: { color: C.navy3 } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.22, h: H, fill: { color: C.cyan } });
  if (fs.existsSync(LOGO)) s.addImage({ path: LOGO, x: 0.9, y: 0.95, w: 1.4, h: 1.4 });
  s.addText('驭课 Agent', { x: 0.9, y: 2.55, w: 11, h: 0.9, fontFace: F.title, fontSize: 46, color: C.white, bold: true });
  s.addText('Web 服务端版', { x: 0.92, y: 3.45, w: 11, h: 0.7, fontFace: F.title, fontSize: 34, color: C.cyanL, bold: true });
  s.addText('面向学校的本地化 / 云端部署 · 商用合作方案', { x: 0.95, y: 4.35, w: 11.5, h: 0.5, fontFace: F.body, fontSize: 20, color: C.white });
  s.addText('从单机工具 → 多用户 Web 平台：一次部署，全员浏览器使用，后台实时升级与修复', { x: 0.95, y: 5.0, w: 11.5, h: 0.5, fontFace: F.body, fontSize: 13.5, color: C.sub });
  const tags = ['100+ 教师并发', '本地化 / 云端部署', '实时升级·秒级修复', '招投标 · 3 年维护'];
  tags.forEach((t, i) => {
    s.addShape(pptx.ShapeType.roundRect, { x: 0.95 + i * 2.85, y: 6.0, w: 2.65, h: 0.55, rectRadius: 0.27, fill: { color: C.navy2 }, line: { color: C.cyan, width: 1 } });
    s.addText(t, { x: 0.95 + i * 2.85, y: 6.0, w: 2.65, h: 0.55, align: 'center', valign: 'middle', fontFace: F.body, fontSize: 11.5, color: C.cyanL, bold: true });
  });
})();

// ════════ 2 现状痛点 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  lightHeader(s, '为什么要升级', '单机版好用，但 100+ 教师规模下撞到 4 个天花板');
  const pains = [
    ['📦', '逐台安装', '每位老师电脑都要单独下载 setup.exe 安装、各自配 API，规模化铺开成本高'],
    ['🔁', '升级 = 全员重装', '改一个功能就要重新打包安装包，再让上百位老师挨个卸载重装，几乎推不动'],
    ['🐞', 'Bug 修复滞后', '发现问题→改代码→重打包→重新分发，老师等一轮才能用上修复，体验割裂'],
    ['🗂', '难以统一管理', '账号、用量、产物、权限分散在每台电脑，学校层面看不到全局，无法统一治理'],
  ];
  pains.forEach((p, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 1.95 + row * 2.3;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 2.05, rectRadius: 0.1, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h: 2.05, fill: { color: C.cyan } });
    s.addText(p[0], { x: x + 0.25, y: y + 0.22, w: 0.9, h: 0.7, fontSize: 30 });
    s.addText(p[1], { x: x + 1.2, y: y + 0.26, w: 4.3, h: 0.5, fontFace: F.title, fontSize: 18, color: C.navy, bold: true });
    s.addText(p[2], { x: x + 1.2, y: y + 0.85, w: 4.35, h: 1.05, fontFace: F.body, fontSize: 12.5, color: '46586A', lineSpacingMultiple: 1.1 });
  });
  footer(s, false);
})();

// ════════ 3 方案总览 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '解决思路', '把单机工具升级为 Web 服务端平台（B/S 架构）', 1);
  // 转变示意
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.95, w: 5.4, h: 1.35, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '3A4F66', width: 1 } });
  s.addText('现在 · 单机 C/S', { x: 0.82, y: 2.1, w: 5.4, h: 0.4, align: 'center', fontFace: F.body, fontSize: 13, color: C.sub, bold: true });
  s.addText('每台装 exe · 各自升级 · 数据分散', { x: 0.82, y: 2.5, w: 5.4, h: 0.7, align: 'center', fontFace: F.body, fontSize: 15, color: C.white });
  s.addText('➜', { x: 6.3, y: 2.15, w: 0.8, h: 0.9, align: 'center', valign: 'middle', fontSize: 30, color: C.cyan, bold: true });
  s.addShape(pptx.ShapeType.roundRect, { x: 7.1, y: 1.95, w: 5.4, h: 1.35, rectRadius: 0.1, fill: { color: '15466E' }, line: { color: C.cyan, width: 1.5 } });
  s.addText('升级后 · Web B/S', { x: 7.1, y: 2.1, w: 5.4, h: 0.4, align: 'center', fontFace: F.body, fontSize: 13, color: C.cyanL, bold: true });
  s.addText('一次部署 · 浏览器登录即用 · 数据集中', { x: 7.1, y: 2.5, w: 5.4, h: 0.7, align: 'center', fontFace: F.body, fontSize: 15, color: C.white });
  const cols = [
    ['🔄 实时升级', '后台部署一次，全体老师刷新即生效——再没有"重新打包、全员重装"这回事，bug 当天修当天上'],
    ['🗄 集中管理', '账号、课程、产物、用量、权限统一在服务端，学校管理员一屏掌握全局，便于治理与评估'],
    ['📈 弹性并发', 'AI 请求统一经服务端代理 + 队列削峰，稳定支撑 100+ 教师同时使用，不再各自踩火山限流'],
  ];
  cols.forEach((c, i) => {
    const x = 0.82 + i * 3.96;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 3.7, w: 3.72, h: 3.05, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x, y: 3.7, w: 3.72, h: 0.1, fill: { color: C.cyan } });
    s.addText(c[0], { x: x + 0.3, y: 4.02, w: 3.2, h: 0.6, fontFace: F.title, fontSize: 18, color: C.white, bold: true });
    s.addText(c[1], { x: x + 0.3, y: 4.75, w: 3.15, h: 1.9, fontFace: F.body, fontSize: 12.5, color: C.sub, lineSpacingMultiple: 1.22 });
  });
  footer(s, true);
})();

// ════════ 4 两种部署方式 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  lightHeader(s, '部署方式 · 学校二选一', '本地化服务器 或 云端部署，按学校合规要求选');
  const head = ['对比维度', '① 本地化服务器部署', '② 云服务部署'];
  const rows = [
    ['数据存放', '全部数据存校内服务器，仅 AI 请求出校', '数据存云端对象存储（可选区域/加密）'],
    ['运维', '学校 IT 协同，掌控力强', '免运维，我方/云厂商托管'],
    ['初期投入', '需校内服务器（已有可复用，无需购 GPU）', '按量付费，零硬件投入'],
    ['升级方式', '后台统一推送，全员刷新生效', '后台统一推送，全员刷新生效'],
    ['适用', '对数据本地化 / 等保有要求的学校', '快速上线、轻运维、外网访问优先'],
  ];
  const colW = [2.6, 4.7, 4.55];
  const tr = [head.map((h) => ({ text: h, options: { fill: { color: C.navy }, color: C.white, bold: true, fontSize: 13.5, align: 'left', valign: 'middle' } }))];
  rows.forEach((r, ri) => tr.push(r.map((cell, ci) => ({
    text: cell, options: { fill: { color: ri % 2 ? 'E9F1F8' : C.white }, color: ci === 0 ? C.navy : '33485B', bold: ci === 0, fontSize: 12, align: 'left', valign: 'middle' },
  }))));
  s.addTable(tr, { x: 0.82, y: 1.85, w: 11.85, colW, rowH: 0.78, border: { type: 'solid', color: 'D2E0EC', pt: 1 }, fontFace: F.body, margin: [4, 8, 4, 8] });
  s.addText('两种方式均支持「后台实时升级 + 远程 bug 修复」——这是相比单机版的根本改变。', { x: 0.82, y: 6.55, w: 11.5, h: 0.4, fontFace: F.body, fontSize: 13, color: '46586A', italic: true });
})();

// ════════ 5 系统架构 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '技术架构', '复用现有 8 阶段引擎，外面包一层 Web 服务端', 2);
  const layers = [
    ['浏览器 (React)', '教师 / 管理员\n登录即用', C.navy2],
    ['Nginx 网关', 'HTTPS / 负载\n静态分发', C.navy2],
    ['后端 API 服务', '复用 8 阶段\nservices(~70%)', '15466E'],
    ['AI 代理层', '统一调火山\n队列削峰·限流', '15466E'],
    ['存储与模型', 'PostgreSQL\n对象存储·火山', C.navy2],
  ];
  const bw = 2.28, gap = 0.12, x0 = 0.82, y0 = 2.25, bh = 1.7;
  layers.forEach((L, i) => {
    const x = x0 + i * (bw + gap);
    s.addShape(pptx.ShapeType.roundRect, { x, y: y0, w: bw, h: bh, rectRadius: 0.09, fill: { color: L[2] }, line: { color: C.cyan, width: 1.25 } });
    s.addText(L[0], { x, y: y0 + 0.22, w: bw, h: 0.55, align: 'center', fontFace: F.title, fontSize: 14, color: C.white, bold: true });
    s.addText(L[1], { x: x + 0.1, y: y0 + 0.82, w: bw - 0.2, h: 0.78, align: 'center', fontFace: F.body, fontSize: 11, color: C.sub, lineSpacingMultiple: 1.05 });
    if (i < layers.length - 1) s.addText('▶', { x: x + bw - 0.02, y: y0 + bh / 2 - 0.22, w: 0.16, h: 0.44, align: 'center', valign: 'middle', fontSize: 12, color: C.cyan });
  });
  // 复用说明条
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 4.45, w: 11.7, h: 1.0, rectRadius: 0.08, fill: { color: C.navy2 } });
  s.addText([
    { text: '代码复用率　', options: { fontFace: F.title, fontSize: 14, color: C.cyanL, bold: true } },
    { text: '前端 React UI 60-70%　·　业务 services 70%　·　导出引擎 80%　·　AI Prompts 100%', options: { fontFace: F.body, fontSize: 13.5, color: C.white } },
  ], { x: 1.1, y: 4.45, w: 11.2, h: 1.0, valign: 'middle' });
  s.addText('监控告警（Sentry 错误上报 + 日志 + 用量看板）贯穿全链路，老师报错后台立即可见。', { x: 0.82, y: 5.65, w: 11.7, h: 0.5, fontFace: F.body, fontSize: 13, color: C.sub, italic: true });
  footer(s, true);
})();

// ════════ 6 100+ 教师如何落地 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  lightHeader(s, '规模化 · 100+ 教师', '多用户 Web 端怎么撑住一整所学校');
  const feats = [
    ['👥', '账号与权限', '管理员统一建教师账号、分配课程/角色；教师浏览器登录即用，无需各自配置'],
    ['🚦', 'AI 代理队列', '所有出图/生成请求经服务端队列削峰、限流重试，根治"多人并发踩火山限流"'],
    ['⚡', '实时进度推送', 'WebSocket 实时回传生成/出图进度，百人同时跑也能看到各自任务状态'],
    ['📊', '用量看板', '课数 / 教师数 / 出图数 / token 用量统一统计，学校一屏掌握使用与成本'],
    ['🗂', '集中产物管理', '所有课程产物（Word/PPT/PDF/HTML）存服务端，可检索、可复用、可沉淀为校本资源'],
    ['🔐', '数据与安全', '密钥不落前端、上传校验、鉴权中间件；本地化部署时数据全程留校'],
  ];
  feats.forEach((f, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 1.95 + row * 1.55;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 1.4, rectRadius: 0.08, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h: 1.4, fill: { color: C.cyan } });
    s.addText(f[0], { x: x + 0.22, y: y + 0.18, w: 0.85, h: 0.7, fontSize: 26, align: 'center' });
    s.addText(f[1], { x: x + 1.05, y: y + 0.16, w: 4.5, h: 0.42, fontFace: F.title, fontSize: 15.5, color: C.navy, bold: true });
    s.addText(f[2], { x: x + 1.05, y: y + 0.6, w: 4.55, h: 0.72, fontFace: F.body, fontSize: 11.5, color: '46586A', lineSpacingMultiple: 1.08 });
  });
})();

// ════════ 7 实时升级与修复（核心卖点）════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '核心价值', '后台实时升级 + 远程修复：单机版痛点的根本解法', 3);
  // 对比两栏
  const cards = [
    ['单机版', 'AB3A3A', ['改一行代码', '重新打包 setup.exe', '通知上百位老师', '逐台卸载 + 重装', '老师等一轮才用上']],
    ['Web 服务端版', '1E7A4A', ['改一行代码', '后台一次部署', '老师刷新浏览器', '立即全员生效', 'bug 当天修当天上']],
  ];
  cards.forEach((cd, i) => {
    const x = 0.82 + i * 6.0;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 2.0, w: 5.7, h: 4.4, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: i === 1 ? C.cyan : '3A4F66', width: i === 1 ? 1.75 : 1 } });
    s.addShape(pptx.ShapeType.rect, { x: x + 0.35, y: 2.3, w: 2.6, h: 0.5, fill: { color: cd[1] } });
    s.addText(cd[0], { x: x + 0.35, y: 2.3, w: 2.6, h: 0.5, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 15, color: C.white, bold: true });
    cd[2].forEach((step, j) => {
      s.addText((i === 1 ? '✓ ' : '· ') + step, { x: x + 0.5, y: 3.0 + j * 0.62, w: 5.0, h: 0.5, fontFace: F.body, fontSize: 14, color: i === 1 ? C.white : C.sub, bold: i === 1 && j >= 3 });
    });
  });
  s.addText('附带：灰度发布 / 一键回滚 / Sentry 错误实时上报 —— 升级风险可控、问题可追。', { x: 0.82, y: 6.6, w: 11.7, h: 0.4, fontFace: F.body, fontSize: 13, color: C.cyanL, italic: true });
})();

// ════════ 8 开发周期 2 个月双线 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  lightHeader(s, '交付周期 · 约 2 个月', '双线并行：业务需求定制化 + Web 端架构开发');
  // 两条线说明
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.8, w: 5.75, h: 1.0, rectRadius: 0.08, fill: { color: 'E9F1F8' }, line: { color: C.cyan, width: 1 } });
  s.addText([{ text: '线 A · 业务需求定制化\n', options: { fontFace: F.title, fontSize: 14, color: C.navy, bold: true } }, { text: '对接学校实际教学/专业要求，调整模板、流程与产物口径', options: { fontFace: F.body, fontSize: 11.5, color: '46586A' } }], { x: 1.05, y: 1.85, w: 5.4, h: 0.9, valign: 'middle' });
  s.addShape(pptx.ShapeType.roundRect, { x: 6.75, y: 1.8, w: 5.75, h: 1.0, rectRadius: 0.08, fill: { color: 'E9F1F8' }, line: { color: C.cyan, width: 1 } });
  s.addText([{ text: '线 B · Web 端架构开发\n', options: { fontFace: F.title, fontSize: 14, color: C.navy, bold: true } }, { text: '后端 API、AI 代理、数据库、登录、部署上线全链路', options: { fontFace: F.body, fontSize: 11.5, color: '46586A' } }], { x: 6.98, y: 1.85, w: 5.4, h: 0.9, valign: 'middle' });
  // 里程碑甘特（8 周）
  const ms = [
    ['第 1-2 周', '需求冻结 · 架构设计 · 云/服务器环境 · 数据库表结构 · 后端骨架'],
    ['第 3-4 周', '后端 8 阶段 API · AI 代理队列 · 用量记录 · 文件存储 · 鉴权'],
    ['第 5-6 周', '前端 Web 化（去 IPC 改 HTTP/WS）· 登录 · 8 阶段联调 · 用量看板'],
    ['第 7 周', '关键路径测试 · 并发压测 · 安全加固 · 业务定制收口'],
    ['第 8 周', '部署上线 · 教师试用 · 数据备份 · 验收交付（源码 + 文档 + 培训）'],
  ];
  ms.forEach((m, i) => {
    const y = 3.05 + i * 0.74;
    s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y, w: 2.0, h: 0.6, rectRadius: 0.06, fill: { color: C.navy } });
    s.addText(m[0], { x: 0.82, y, w: 2.0, h: 0.6, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 13, color: C.cyanL, bold: true });
    s.addShape(pptx.ShapeType.roundRect, { x: 3.0, y, w: 9.5, h: 0.6, rectRadius: 0.06, fill: { color: C.white }, line: { color: 'D7E3EE', width: 1 } });
    s.addText(m[1], { x: 3.25, y, w: 9.1, h: 0.6, valign: 'middle', fontFace: F.body, fontSize: 12.5, color: '33485B' });
  });
})();

// ════════ 9 开发内容与复用 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '为什么 2 个月可行', '七成代码可复用，主要工作量在"包一层服务端"', 4);
  // 复用四条
  const reuse = [['前端 React UI', '60-70%'], ['业务 services', '70%'], ['导出引擎', '80%'], ['AI Prompts', '100%']];
  reuse.forEach((r, i) => {
    const x = 0.82 + i * 3.0;
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.95, w: 2.75, h: 1.55, rectRadius: 0.1, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addText(r[1], { x, y: 2.08, w: 2.75, h: 0.8, align: 'center', fontFace: F.title, fontSize: 34, color: C.cyanL, bold: true });
    s.addText(r[0], { x, y: 2.92, w: 2.75, h: 0.45, align: 'center', fontFace: F.body, fontSize: 13, color: C.white });
  });
  s.addText('新增开发（约三成工作量）', { x: 0.82, y: 3.85, w: 8, h: 0.4, fontFace: F.title, fontSize: 15, color: C.cyan, bold: true });
  const news = [
    ['后端 API 服务', '把现有 8 阶段封装为多用户 HTTP 接口'],
    ['AI 代理与队列', '服务端统一调火山 + 削峰限流 + 用量记录'],
    ['账号与多租户', '登录鉴权、教师/管理员角色、数据隔离'],
    ['部署与运维', '容器化、CI/CD、HTTPS、备份、监控看板'],
  ];
  news.forEach((n, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 4.35 + row * 1.1;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 0.95, rectRadius: 0.08, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addShape(pptx.ShapeType.rect, { x, y, w: 0.1, h: 0.95, fill: { color: C.cyan } });
    s.addText(n[0], { x: x + 0.3, y: y + 0.13, w: 5.2, h: 0.4, fontFace: F.title, fontSize: 14.5, color: C.white, bold: true });
    s.addText(n[1], { x: x + 0.3, y: y + 0.52, w: 5.25, h: 0.38, fontFace: F.body, fontSize: 11.5, color: C.sub });
  });
  footer(s, true);
})();

// ════════ 10 费用与 token 说明 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  lightHeader(s, '费用构成', '开发费一次性，token 分阶段：前期我方含、交付后学校自付');
  // 开发费大卡
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 1.9, w: 5.7, h: 2.0, rectRadius: 0.1, fill: { color: C.navy } });
  s.addText('开发费（一次性）', { x: 0.82, y: 2.15, w: 5.7, h: 0.45, align: 'center', fontFace: F.body, fontSize: 15, color: C.cyanL });
  s.addText('¥16 万元 起', { x: 0.82, y: 2.6, w: 5.7, h: 0.85, align: 'center', fontFace: F.title, fontSize: 40, color: C.white, bold: true });
  s.addText('含 Web 化开发 + 业务定制 + 前期测试 token', { x: 0.82, y: 3.45, w: 5.7, h: 0.4, align: 'center', fontFace: F.body, fontSize: 12, color: C.sub });
  // token 卡
  s.addShape(pptx.ShapeType.roundRect, { x: 6.82, y: 1.9, w: 5.7, h: 2.0, rectRadius: 0.1, fill: { color: C.white }, line: { color: C.cyan, width: 1.25 } });
  s.addText('AI Token（用量计费）', { x: 6.82, y: 2.15, w: 5.7, h: 0.45, align: 'center', fontFace: F.body, fontSize: 15, color: C.navy, bold: true });
  s.addText('前期测试：我方承担', { x: 7.1, y: 2.65, w: 5.2, h: 0.4, fontFace: F.body, fontSize: 14, color: '33485B', bullet: { code: '2022' } });
  s.addText('交付正常使用后：学校自付', { x: 7.1, y: 3.1, w: 5.2, h: 0.4, fontFace: F.body, fontSize: 14, color: '33485B', bold: true, bullet: { code: '2022' } });
  s.addText('按火山引擎实时计费、用量看板可查', { x: 7.1, y: 3.5, w: 5.2, h: 0.35, fontFace: F.body, fontSize: 11.5, color: '7A8CA0', italic: true });
  // token 量级参考
  s.addShape(pptx.ShapeType.roundRect, { x: 0.82, y: 4.15, w: 11.7, h: 2.25, rectRadius: 0.1, fill: { color: 'E9F1F8' }, line: { color: 'C9DBEA', width: 1 } });
  s.addText('Token 成本量级参考（非报价，最终以火山引擎实时计费为准）', { x: 1.1, y: 4.3, w: 11, h: 0.45, fontFace: F.title, fontSize: 14, color: C.navy, bold: true });
  const refs = [
    ['约 85 张', '配图 / 门课', '一门课的课件配图 + 信息图量级'],
    ['几百元', '专业 / 学期', '一个专业一学期（约 18 门课）的图费量级'],
    ['¥1–4 万', '全校 / 年', '约 100 名教师全年使用的图费量级（参考）'],
  ];
  refs.forEach((r, i) => {
    const x = 1.1 + i * 3.8;
    s.addText(r[0], { x, y: 4.85, w: 3.5, h: 0.6, fontFace: F.title, fontSize: 26, color: C.cyan, bold: true });
    s.addText(r[1], { x, y: 5.45, w: 3.5, h: 0.35, fontFace: F.body, fontSize: 12.5, color: C.navy, bold: true });
    s.addText(r[2], { x, y: 5.8, w: 3.6, h: 0.5, fontFace: F.body, fontSize: 11, color: '46586A', lineSpacingMultiple: 1.05 });
  });
})();

// ════════ 11 商务合作模式 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '合作模式', '招投标采购 · 一次性开发 + 3 年维护升级', 5);
  const items = [
    ['🧾', '采购方式', '正常走政府/学校招投标流程，合规透明'],
    ['💰', '开发费用', '一次性 ¥16 万元起（含前期测试 token）'],
    ['🔧', '年维护升级费', '开发费的 15%／年（约 ¥2.4 万／年）'],
    ['🛡', '服务模式', '7×24 响应，保障教学高峰期稳定可用'],
    ['📅', '维护周期', '3 年维护升级周期，持续迭代与修复'],
    ['💳', 'Token 费用', '交付后由学校按火山实时计费自付'],
  ];
  items.forEach((it, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = 0.82 + col * 6.0, y = 1.95 + row * 1.5;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: 5.7, h: 1.35, rectRadius: 0.08, fill: { color: C.navy2 }, line: { color: '24486E', width: 1 } });
    s.addText(it[0], { x: x + 0.22, y: y + 0.32, w: 0.85, h: 0.7, fontSize: 26, align: 'center' });
    s.addText(it[1], { x: x + 1.05, y: y + 0.2, w: 4.5, h: 0.45, fontFace: F.title, fontSize: 15.5, color: C.cyanL, bold: true });
    s.addText(it[2], { x: x + 1.05, y: y + 0.66, w: 4.55, h: 0.6, fontFace: F.body, fontSize: 12.5, color: C.white, lineSpacingMultiple: 1.05 });
  });
  s.addText('3 年合计维护升级 ≈ ¥7.2 万（开发费 16 万 × 15%／年 × 3 年），可写入合同条款。', { x: 0.82, y: 6.55, w: 11.7, h: 0.4, fontFace: F.body, fontSize: 12.5, color: C.sub, italic: true });
})();

// ════════ 12 服务保障与交付 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.paper);
  lightHeader(s, '保障与交付', '不止交一套代码，交可持续运行的服务');
  const items = [
    ['🕔', '7×24 响应', '维护期内 7×24 响应机制，紧急故障优先处理，保障期末/评估高峰稳定'],
    ['🔄', '持续升级', '3 年维护周期内持续迭代功能、修复缺陷，后台统一推送、全员即时生效'],
    ['🔐', '数据与合规', '本地化部署数据全程留校；密钥不外泄、鉴权 + 上传校验，配合学校等保要求'],
    ['📦', '完整交付', '源码 + 部署文档 + 运维手册 + 管理员/教师培训 + 验收报告，学校可自主掌控'],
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
})();

// ════════ 13 实施路线图 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  darkHeader(s, '实施路线', '从招投标到 3 年维护的完整路径', 6);
  const steps = [
    ['招投标', '发布需求\n参与投标'],
    ['签约', '确定范围\n付款节点'],
    ['2 个月开发', '业务定制\n+ Web 开发'],
    ['上线试点', '部署 + 教师\n试用'],
    ['验收交付', '源码/文档\n培训'],
    ['3 年维护', '7×24\n升级修复'],
  ];
  const bw = 1.86, gap = 0.13, x0 = 0.82, y = 2.6, bh = 1.85;
  steps.forEach((st, i) => {
    const x = x0 + i * (bw + gap);
    const active = i === 2;
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: bw, h: bh, rectRadius: 0.1, fill: { color: active ? '15466E' : C.navy2 }, line: { color: C.cyan, width: active ? 1.75 : 1 } });
    s.addShape(pptx.ShapeType.ellipse, { x: x + bw / 2 - 0.32, y: y + 0.22, w: 0.64, h: 0.64, fill: { color: C.cyan } });
    s.addText(String(i + 1), { x: x + bw / 2 - 0.32, y: y + 0.22, w: 0.64, h: 0.64, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 22, color: C.navy, bold: true });
    s.addText(st[0], { x, y: y + 0.98, w: bw, h: 0.4, align: 'center', fontFace: F.title, fontSize: 14, color: C.white, bold: true });
    s.addText(st[1], { x: x + 0.1, y: y + 1.36, w: bw - 0.2, h: 0.45, align: 'center', fontFace: F.body, fontSize: 10.5, color: C.sub, lineSpacingMultiple: 0.95 });
    if (i < steps.length - 1) s.addText('▶', { x: x + bw - 0.04, y: y + bh / 2 - 0.2, w: 0.2, h: 0.4, align: 'center', valign: 'middle', fontSize: 12, color: C.cyan });
  });
  s.addText('当前阶段：方案沟通 → 进入招投标。开发周期约 2 个月，赶在使用旺季前上线试点。', { x: 0.82, y: 5.0, w: 11.7, h: 0.5, fontFace: F.body, fontSize: 14, color: C.cyanL, italic: true });
  footer(s, true);
})();

// ════════ 14 收尾 ════════
(() => {
  const s = pptx.addSlide(); fill(s, C.navy);
  s.addShape(pptx.ShapeType.ellipse, { x: -2.2, y: 3.6, w: 6.5, h: 6.5, fill: { color: C.navy2 } });
  s.addShape(pptx.ShapeType.ellipse, { x: 10.5, y: -2.5, w: 5.5, h: 5.5, fill: { color: C.navy3 } });
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.16, fill: { color: C.cyan } });
  if (fs.existsSync(LOGO)) s.addImage({ path: LOGO, x: W / 2 - 0.75, y: 1.45, w: 1.5, h: 1.5 });
  s.addText('一次部署，全校共用，持续升级', { x: 1, y: 3.15, w: 11.33, h: 0.9, align: 'center', fontFace: F.title, fontSize: 34, color: C.white, bold: true });
  s.addText('驭课 Agent · Web 服务端版 —— 让 AI 课程开发能力在学校规模化落地', { x: 1, y: 4.2, w: 11.33, h: 0.5, align: 'center', fontFace: F.body, fontSize: 17, color: C.cyanL });
  s.addShape(pptx.ShapeType.roundRect, { x: W / 2 - 3.2, y: 5.05, w: 6.4, h: 0.7, rectRadius: 0.35, fill: { color: C.cyan } });
  s.addText('期待与贵校通过招投标达成合作', { x: W / 2 - 3.2, y: 5.05, w: 6.4, h: 0.7, align: 'center', valign: 'middle', fontFace: F.title, fontSize: 18, color: C.navy, bold: true });
  s.addText('开发 ¥16 万起　·　年维护 15%　·　7×24 服务　·　3 年维护周期', { x: 1, y: 6.2, w: 11.33, h: 0.4, align: 'center', fontFace: F.body, fontSize: 13, color: C.sub });
})();

fs.mkdirSync(OUT_DIR, { recursive: true });
pptx.writeFile({ fileName: OUT }).then(() => {
  const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
  console.log(`✓ 生成 ${pptx.slides.length} 页 Web 商用提案 PPT（${kb}KB）→ ${OUT}`);
}).catch((e) => { console.error('FAIL', e.message, e.stack); process.exit(1); });
