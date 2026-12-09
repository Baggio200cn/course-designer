#!/usr/bin/env node
/**
 * verify-diagram-render.js — diagram 页代码渲染接通（2026-10-01 老师拍板 A：接通第二道断点）
 *
 * 缺陷：createV2Runtime（src/main/v2/runtime.js）头注释写「index.js 注入 renderHtmlToPngBuffer」，实际从没传 →
 *   步骤页 / 路线图 / 验收标准等带 diagram 的页出图时 renderDiagram 一调就抛「未注入」→ 回落文生图。
 *   这条代码渲染分支自 2026-05 加上后在生产上从没跑通过。
 *
 *   ① 静态：index.js 创建 v2Runtime 时传了 renderHtmlToPngBuffer（定义在调用之前）；runtime 从 deps 取它并交给 renderDiagram；
 *      出图入口只问唯一判定 diagramRenderDecision（runtime 里不再自写 isContentDiagram 判断）；API / Worker 两个入口都经 boot 加载同一份 index.js
 *   ② 纯规则 diagramRenderDecision：合法 diagram + 非 image-bleed → 渲染；image-bleed / 坏类型 / 空数据 / 没 diagram → 不渲染（有 diagram 的说原因）；
 *      规范包给的版式：广纺织包操作步骤 = diagram-center → 渲染；通用 / FDE 包操作步骤 = image-bleed → 不渲染
 *   ③ 真 boot（pglite + 真 handler + 真 renderDiagram + 真无头 Chrome，文生图打桩）：启动时没有「未注入」告警；
 *      广纺织真 AI 课件页（2026-06 c1 实测输出：操作步骤 4 步 flowchart / 路线图 timeline / 验收标准 compare）→ 出图 = 代码渲染 PNG：
 *      文件在、1280 宽、高度合理、非全白（sharp 像素抽样）、画出了流程图主色；文生图 0 次
 *   ④ 回落（不静默）：本机找不到 chromium → 报「未找到 chromium」并回落文生图、日志带原因；diagram 坏类型 / 空数据 → 文生图 + 日志原因；
 *      没 diagram → 文生图、无多余日志；FDE（通用包）image-bleed 操作步骤页即使 AI 多写了 diagram → 文生图 + 日志原因
 *   ⑤ Worker 路径：进程内跑 runWorkerLoop（worker.js / server 进程内 Worker 同一个函数、同一批 HANDLERS）→ v2:imageBatchRun 配图运行单 →
 *      代码渲染 PNG 写回该节课件；合成器在无头 Chrome 里能把它合成为 1920×1080；
 *      2026-10-01 改口（老师拍板 F）：getDeps 补了 app → 运行单合成落盘（合成图只给预览；导出仍是底图 + 可编辑文字）
 *   ⑥ 2026-10-01 改口（老师拍板 D）：真 AI 课件的 diagram 步骤页 needImage=false → 出图入口（normalizePptPage → applyDiagramNeedImage）自动认需要配图、
 *      出代码流程图；验收标准表格页（table）不变，仍「不需要配图」
 *   ⑦ 变异自证：子进程里把 index.js 的注入那一行去掉 → 启动告警「未注入」、步骤页回落文生图、③ 的核心断言必挂；静态断言对去掉注入的源码必挂
 *
 * 本机没有 chrome / chromium 时 ③⑤⑦ 的真渲染项跳过并提示（服务器部署后必须补跑）。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const CHILD = process.env.VERIFY_DIAGRAM_CHILD || '';

let pass = 0; let fail = 0; let skip = 0;
const ok = (c, m) => { if (c) { pass += 1; console.log(`  ✓ ${m}`); } else { fail += 1; console.log(`  ✗ ${m}`); } };
const skipped = (m) => { skip += 1; console.log(`  ○ 跳过：${m}`); };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

// ── 广纺织真 AI 课件页（.vid-analysis/c1-ppt-b2.json，2026-06 广纺织《服装产品传播》第 1 节真机输出；只留出图用得到的字段）──
//   needImage 原样是 false（见 ⑥）；③⑤ 里按「老师 / AI 标了需要配图」的页来出图
const GZ_STEP = () => ({
  id: 'ppt-page-9', pageNumber: 9, pageType: '操作步骤', title: '实操步骤指引', subtitle: '32分钟实操练习，4步完成服装传播方案初稿', layoutType: 'diagram-center', themeMode: 'light',
  keyContent: ['梳理目标服装产品核心卖点', '匹配3个适配的传播场景', '撰写150字以内传播话术', '搭建传播物料初稿框架'],
  imagePrompt: '', imageCaption: '', needImage: false, sourceSection: 'phases.创-实操', sourceDesignSection: 'phases.创-实操',
  diagram: { diagramType: 'flowchart', title: '服装传播实操四步流程', center: '', branches: [], steps: [
    { title: '1. 梳理服装产品核心卖点', desc: '提取面料、设计、定位3类核心卖点' },
    { title: '2. 匹配适配传播场景', desc: '结合产品受众选择线上/线下场景' },
    { title: '3. 撰写短平快传播话术', desc: '控制在150字以内，突出记忆点' },
    { title: '4. 搭建传播物料初稿框架', desc: '包含主视觉、文案、投放渠道三部分' },
  ], columns: [], cards: [], items: [] },
});
const GZ_ROUTE = () => ({
  id: 'ppt-page-2', pageNumber: 2, pageType: '路线图', title: '内容总览速览', subtitle: '8分钟导入梳理本次课程4大核心学习模块', layoutType: 'diagram-center', themeMode: 'dark',
  keyContent: ['服装产品传播核心定义', '三类主流传播渠道拆解', '爆款传播实战案例复盘', '随堂实操任务说明'], imagePrompt: '', needImage: false, sourceSection: 'phases.启-导入',
  diagram: { diagramType: 'timeline', title: '本次课学习路线', center: '', branches: [], steps: [
    { title: '模块1：核心定义', desc: '明确服装产品传播基本逻辑' }, { title: '模块2：渠道拆解', desc: '梳理3类主流传播渠道玩法' },
    { title: '模块3：案例复盘', desc: '拆解爆款服装传播实战案例' }, { title: '模块4：实操练习', desc: '完成传播方案随堂小任务' },
  ], columns: [], cards: [], items: [] },
});
const GZ_TABLE = () => ({
  id: 'ppt-page-10', pageNumber: 10, pageType: '验收标准', title: '实操验收规则', subtitle: '3项考核维度，总权重100%，综合评定课程成绩', layoutType: 'table', themeMode: 'light',
  keyContent: ['日常表现占考核权重30%', '项目作品占考核权重40%', '考试评价占考核权重30%'], imagePrompt: '', needImage: false, sourceSection: 'assessment',
  diagram: { diagramType: 'compare', title: '服装产品传播课程考核标准', center: '', branches: [], steps: [], columns: [
    { header: '考核维度', points: ['日常表现', '项目作品', '考试评价'] }, { header: '权重占比', points: ['30%', '40%', '30%'] }, { header: '考核内容', points: ['考勤+课堂参与', '实训作品质量', '期末考试'] },
  ], cards: [], items: [] },
});
const GZ_SCHOOL = '广州市纺织服装职业学校';
const FDE_SCHOOL = '某职业技术学院';
const need = (p) => ({ ...p, needImage: true });

// ── 去掉注入（变异用）：index.js 里 createV2Runtime({ … helpers: 之间那一行 renderHtmlToPngBuffer, ──
function stripInjection(src) {
  const a = src.indexOf('v2Runtime = createV2Runtime({'); const b = src.indexOf('helpers: {', a);
  if (a < 0 || b < 0) return src;
  return src.slice(0, a) + src.slice(a, b).replace(/^[ \t]*renderHtmlToPngBuffer,[ \t]*\r?\n/m, '') + src.slice(b);
}

// ════════════════════ ① 静态 ════════════════════
function staticInjection(idx) {
  const a = idx.indexOf('\nv2Runtime = createV2Runtime({'); const b = idx.indexOf('helpers: {', a);
  const block = a >= 0 && b > a ? idx.slice(a, b) : '';
  const def = idx.indexOf('const renderHtmlToPngBuffer = async');
  return { injected: /^[ \t]*renderHtmlToPngBuffer,[ \t]*$/m.test(block), definedBefore: def > 0 && a > def };
}
function partStatic() {
  console.log('\n① 静态：注入在、判定唯一、两个进程同一份 index.js');
  const idx = read('src/main/index.js');
  const st = staticInjection(idx);
  ok(st.injected, 'index.js 创建 v2Runtime 时传入 renderHtmlToPngBuffer（createV2Runtime({ … }) 里有这一键）');
  ok(st.definedBefore, 'renderHtmlToPngBuffer 定义在 createV2Runtime 调用之前（模块顶层同步执行，不会是 TDZ / undefined）');
  ok(/if \(typeof BrowserWindow !== 'function'\) \{\s*throw new Error\('离屏渲染不可用/.test(idx), '没装宿主时 renderHtmlToPngBuffer 抛「离屏渲染不可用」说明，不是看不懂的 TypeError');
  const rt = read('src/main/v2/runtime.js');
  const depsBlock = (rt.match(/function createV2Runtime\(deps = \{\}\) \{\s*const \{([\s\S]*?)\} = deps;/) || [])[1] || '';
  ok(/^\s*renderHtmlToPngBuffer,\s*$/m.test(depsBlock), 'runtime 从 deps 取 renderHtmlToPngBuffer');
  ok(/renderDiagram\(\{\s*diagram: page\.diagram, courseTheme, renderHtmlToPngBuffer,/.test(rt), 'runtime 把主题和渲染器交给 imageGeneratorService.renderDiagram');
  ok(/diagramRenderDecision\(page\)/.test(rt) && !/isContentDiagram\(/.test(rt), '出图入口只问唯一判定 diagramRenderDecision（runtime 里不再自写 isContentDiagram 判断）');
  ok(/console\.warn\(`\[image-gen\] \$\{pTag\} 内容图代码渲染失败，回落文生图：/.test(rt), '渲染失败回落文生图时 console.warn 写明原因（不静默）');
  ok(/未注入 renderHtmlToPngBuffer：带 diagram 的课件页/.test(rt), 'runtime 创建时没拿到渲染函数 → 启动日志告警');
  const srcFiles = ['src/main/v2/runtime.js', 'src/main/ipc/v2/ppt.handlers.js', 'src/main/ipc/v2/image-batch-run.handlers.js', 'src/main/services/image-generator.service.js'];
  const rogue = srcFiles.filter((f) => /isContentDiagram\([^)]*\)\s*&&[^\n]*renderDiagram/.test(read(f)));
  ok(rogue.length === 0, `出图相关源码里没有第二套「有 diagram 就 renderDiagram」判断${rogue.length ? '：' + rogue.join('、') : ''}`);
  const sv = read('src/server/server.js'); const wk = read('src/server/worker.js'); const bt = read('src/server/boot.js');
  ok(/require\('\.\/boot'\)\.install\(/.test(wk) && /require\(['"]\.\/boot['"]\)|boot\.install\(|require\(path\.join\(__dirname, 'boot'\)\)/.test(sv) && /src\/main\/index\.js/.test(bt),
    'Worker（worker.js）与 API（server.js）都经 boot.install 加载同一份 src/main/index.js → 两边拿到同一个注入');
  const mut = staticInjection(stripInjection(idx));
  ok(!mut.injected, '变异：去掉注入那一行 → 静态断言必挂');
}

// ════════════════════ ② 纯规则 ════════════════════
function partRules() {
  console.log('\n② 纯规则：diagramRenderDecision');
  const { diagramRenderDecision } = require(path.join(ROOT, 'src/main/services/diagram-renderer.service.js'));
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  ok(diagramRenderDecision(GZ_STEP()).render === true, '广纺织操作步骤页（diagram-center + 4 步 flowchart）→ 代码渲染');
  ok(diagramRenderDecision(GZ_ROUTE()).render === true && diagramRenderDecision(GZ_TABLE()).render === true, '路线图（timeline）/ 验收标准（table + compare）→ 代码渲染');
  const bleed = diagramRenderDecision({ ...GZ_STEP(), layoutType: 'image-bleed' });
  ok(bleed.render === false && /image-bleed/.test(bleed.reason), 'image-bleed 全幅实景版式 + diagram → 不渲染，原因写明版式');
  const bad = diagramRenderDecision({ ...GZ_STEP(), diagram: { diagramType: 'pie', steps: [{ title: 'a' }] } });
  ok(bad.render === false && /pie/.test(bad.reason), '坏类型 diagram（pie）→ 不渲染，原因带类型');
  const empty = diagramRenderDecision({ ...GZ_STEP(), diagram: { diagramType: 'flowchart', steps: [] } });
  ok(empty.render === false && /没有结构化数据/.test(empty.reason), '空数据 diagram（flowchart 0 步）→ 不渲染，原因写明');
  const none = diagramRenderDecision({ ...GZ_STEP(), diagram: null });
  ok(none.render === false && none.reason === '', '没 diagram → 不渲染、无原因（普通配图页不刷日志）');
  ok(diagramRenderDecision({ ...GZ_STEP(), layoutType: undefined }).render === true, '老数据没有 layoutType → 按 diagram 判（2026-05 设计）');
  const gzLayout = tm.pptLayoutByPageType({ school: GZ_SCHOOL })['操作步骤'];
  const fdeLayout = tm.pptLayoutByPageType({ school: FDE_SCHOOL })['操作步骤'];
  ok(gzLayout === 'diagram-center' && diagramRenderDecision({ ...GZ_STEP(), layoutType: gzLayout }).render === true, `广纺织包：操作步骤默认版式 ${gzLayout} → 代码渲染`);
  ok(fdeLayout === 'image-bleed' && diagramRenderDecision({ ...GZ_STEP(), layoutType: fdeLayout }).render === false, `通用 / FDE 包：操作步骤默认版式 ${fdeLayout} → 即使带 diagram 也不走代码渲染（不误伤 FDE 课）`);
}

// ════════════════════ 真 boot ════════════════════
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-diagram-render-'));
process.env.YUKE_DATA_ROOT = DATA;
process.env.YUKE_VECTOR_RETRIEVAL = '0';
process.env.YUKE_PG_URL = 'pglite://memory';
delete process.env.YUKE_DEV_ACCOUNTING; delete process.env.YUKE_CREDIT_METER;
const orig = { log: console.log, warn: console.warn, info: console.info, error: console.error };
let logs = [];
const capture = () => { logs = []; const f = (lvl) => (...a) => logs.push(`${lvl} ${a.map(String).join(' ')}`); console.log = f('log'); console.warn = f('warn'); console.info = f('info'); console.error = f('error'); };
const release = () => Object.assign(console, orig);

let shim; let ctx; const t2i = { n: 0 };
let bootLogs = [];
function bootServer() {
  if (CHILD === 'no-inject') {
    const Module = require('module');
    const target = path.join(ROOT, 'src/main/index.js');
    const origCompile = Module.prototype._compile;
    Module.prototype._compile = function compile(content, filename) {
      return origCompile.call(this, path.resolve(filename) === target ? stripInjection(content) : content, filename);
    };
  }
  const { ImageGeneratorService } = require(path.join(ROOT, 'src/main/services/image-generator.service.js'));
  // 文生图打桩（不调真 AI）：写一张 64×36 灰图，路径带 t2i 标记
  const GRAY = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  ImageGeneratorService.prototype.generateImage = async function fakeT2i({ taskId }) {
    t2i.n += 1; const p = path.join(DATA, `t2i-${t2i.n}.png`); fs.writeFileSync(p, GRAY);
    return { taskId, promptFinal: 't2i', model: 'seedream', sceneType: 'generic', imagePath: p, imageUrl: '', resourceId: null };
  };
  global.fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => 'blocked' });
  const boot = require(path.join(ROOT, 'src/server/boot.js'));
  shim = require(path.join(ROOT, 'src/server/electron-shim.js'));
  ctx = require(path.join(ROOT, 'src/server/context.js'));
  capture();
  try { boot.install({ adminCodes: new Set(['YK-DIAGRAM-ADMIN']) }); } finally { bootLogs = logs.slice(); release(); }
}
const T = 'YK-DIAGRAM-T';
const call = (ch, ...args) => ctx.runAs({ userId: T }, async () => {
  const h = shim.handlers.get(ch);
  if (!h) return { success: false, error: `通道不存在 ${ch}` };
  capture();
  try { return await h({ sender: {} }, ...args); } catch (e) { return { success: false, error: `throw: ${e && e.message}` }; } finally { release(); }
});
const dbq = (fn) => ctx.runAs({ userId: T }, () => fn(shim.dbFor(T)));
const LC = { lessonNumber: 1, topic: '服装产品传播', totalHours: 2 };
async function newCourse(name, school, pages) {
  const nb = Number((await dbq((db) => db.createNotebook({ name, school, totalHours: 4, minutesPerHour: 45 }))).id);
  await dbq(db => db.upsertWorkflowState(nb, { pptExternalReferences: require('./deploy/fixtures/nightly-ppt-references.json') }));
  const r = await call('v2:savePptStage', { notebookId: nb, pptPages: pages, lessonContext: LC, templateKey: 'pro_minimalist' });
  if (!r.success) throw new Error('savePptStage 失败：' + r.error);
  return nb;
}
async function genImage(nb, page, extra = {}) {
  const before = t2i.n;
  const r = await call('v2:generatePptPageCandidates', { notebookId: nb, templateKey: 'pro_minimalist', courseName: '服装产品传播', page, ...extra });
  return { r, page: (r.data && r.data.page) || {}, failed: ((r.data && r.data.failed) || []).join(' '), t2iCalls: t2i.n - before, logs: logs.slice() };
}

/** PNG 体检：文件在、尺寸、非全白比例、是否画出了主色（sharp 解码像素抽样） */
async function pngCheck(file, accentRgb = null) {
  if (!file || !fs.existsSync(file)) return { exists: false };
  const sharp = require('sharp');
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let nonWhite = 0; let accent = 0; let n = 0;
  for (let y = 0; y < info.height; y += 4) {
    for (let x = 0; x < info.width; x += 4) {
      const i = (y * info.width + x) * info.channels; const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
      n += 1; if (r < 235 || g < 235 || b < 235) nonWhite += 1;
      if (accentRgb && Math.abs(r - accentRgb[0]) < 24 && Math.abs(g - accentRgb[1]) < 24 && Math.abs(b - accentRgb[2]) < 24) accent += 1;
    }
  }
  return { exists: true, width: info.width, height: info.height, bytes: fs.statSync(file).size, nonWhite: nonWhite / n, accent: accent / n };
}
const FLOW_ACCENT = [0x46, 0x55, 0x66];   // 合成参考主题的强调色；不再验证旧默认配色
const isRenderPng = (p) => /diagram-render/.test(path.basename(String(p || '')));
/** ③ 的核心判据（⑦ 变异时同一函数必须判挂） */
const renderedOk = (g, chk) => g.r.success && isRenderPng(g.page.imagePath) && g.t2iCalls === 0 && chk.exists && chk.width === 1280 && chk.height >= 240 && chk.height < 840 && chk.nonWhite > 0.03 && chk.nonWhite < 0.9;

let CHROME = null;
async function partNoChromium(nb) {
  console.log('\n④a 回落：本机找不到 chromium');
  const bs = require(path.join(ROOT, 'src/server/browser-shim.js'));
  CHROME = bs.findChromium();
  const realExists = fs.existsSync;
  const savedEnv = process.env.YUKE_CHROMIUM_PATH; delete process.env.YUKE_CHROMIUM_PATH;
  fs.existsSync = (p) => (/chrome|chromium|msedge|ms-playwright/i.test(String(p)) ? false : realExists(p));
  let g;
  try { g = await genImage(nb, need(GZ_STEP())); } finally { fs.existsSync = realExists; if (savedEnv !== undefined) process.env.YUKE_CHROMIUM_PATH = savedEnv; }
  ok(g.r.success && g.t2iCalls >= 1 && /t2i-/.test(String(g.page.imagePath)), `找不到 chromium → 回落文生图，步骤页照样有图（不出空页）${g.r.success ? '' : '：' + g.r.error}`);
  ok(/内容图渲染失败（已回落文生图）：[\s\S]*未找到 chromium/.test(g.failed), '回传 failed 写明「未找到 chromium」');
  ok(g.logs.some((l) => /^warn \[image-gen\] P9「实操步骤指引」 内容图代码渲染失败，回落文生图：[\s\S]*未找到 chromium/.test(l)), '日志 warn 带页号 + 原因（不静默）');
}

async function partRealRender() {
  console.log('\n③ 真渲染：广纺织步骤 / 路线图 / 验收标准页 → 代码渲染 PNG');
  ok(!bootLogs.some((l) => /未注入 renderHtmlToPngBuffer/.test(l)), '启动时没有「未注入 renderHtmlToPngBuffer」告警（运行时注入存在）');
  const nb = await newCourse('服装产品传播', GZ_SCHOOL, [need(GZ_ROUTE()), need(GZ_STEP()), need(GZ_TABLE())]);
  if (CHILD) return { nb };
  await partNoChromium(nb);
  if (!CHROME) { skipped('本机没有 chrome / chromium——真渲染未验（服务器部署后必须补跑本门禁）'); return { nb }; }
  console.log(`  （chromium = ${CHROME}）`);
  const g = await genImage(nb, need(GZ_STEP()));
  const chk = await pngCheck(g.page.imagePath, FLOW_ACCENT);
  ok(g.r.success && isRenderPng(g.page.imagePath) && g.t2iCalls === 0, `操作步骤页 → 代码渲染（文件名带 diagram-render）、文生图 0 次${g.r.success ? '' : '：' + g.r.error + ' ' + g.failed}`);
  // 2026-10-01 改口（老师拍板 E）：课件页流程图按内容高度渲染（原固定 1280×840、4 步只占上 60%），不画自带标题
  ok(chk.exists && chk.width === 1280 && chk.height >= 240 && chk.height < 840, `PNG 落盘、按内容高度裁掉下方空白（${chk.width}×${chk.height}，${chk.bytes} 字节；原固定 840 高）`);
  ok(chk.nonWhite > 0.03 && chk.nonWhite < 0.9, `非全白：抽样非白像素 ${(chk.nonWhite * 100).toFixed(1)}%`);
  ok(chk.accent > 0.002, `画出了老师参考的流程图主色（#465566 占 ${(chk.accent * 100).toFixed(2)}%）`);
  ok(renderedOk(g, chk), '③ 核心判据成立（⑦ 变异时同一判据必须挂）');
  ok(g.page.compositeImagePath === '' && g.page.diagram && g.page.diagram.steps.length === 4, '回传页：旧合成图置空、diagram 仍在（与 PR #16 出图入口约定一致）');
  ok(!g.failed, `没有失败记录${g.failed ? '：' + g.failed : ''}`);
  const gr = await genImage(nb, need(GZ_ROUTE()));
  const cr = await pngCheck(gr.page.imagePath);
  ok(gr.r.success && isRenderPng(gr.page.imagePath) && gr.t2iCalls === 0 && cr.width === 1280 && cr.nonWhite > 0.03, `路线图（timeline）→ 代码渲染 PNG（${cr.width}×${cr.height}，非白 ${((cr.nonWhite || 0) * 100).toFixed(1)}%）`);
  const gt = await genImage(nb, need(GZ_TABLE()));
  const ct = await pngCheck(gt.page.imagePath);
  ok(gt.r.success && isRenderPng(gt.page.imagePath) && gt.t2iCalls === 0 && ct.width === 1280 && ct.nonWhite > 0.03, `验收标准（table + compare）→ 代码渲染 PNG（${ct.width}×${ct.height}，非白 ${((ct.nonWhite || 0) * 100).toFixed(1)}%）`);
  const sourcePage=need(GZ_STEP());
  const scopedNotebook=await newCourse('跨课次同页号', GZ_SCHOOL, [sourcePage]);
  const first=(await dbq(db=>db.listArtifacts({notebookId:scopedNotebook,type:'ppt_outline'})))[0];
  for(const ln of [2,3,4]){
    const other=await dbq(db=>db.createArtifact({notebookId:scopedNotebook,type:'ppt_outline',stage:'ppt',metadata:{lessonNumber:ln},content:{pptPages:[sourcePage]}}));
    await dbq(db=>db.upsertWorkflowState(scopedNotebook,{currentArtifactRefs:{pptOutlineId:first.id}}));
    const generated=await genImage(scopedNotebook,sourcePage,{lessonNumber:ln});
    ok(generated.r.success,'同页号按指定课次生成 '+ln+' '+(generated.r.error||''));
    const images=await dbq(db=>db.listArtifacts({notebookId:scopedNotebook,type:'ppt_page_image'}));
    const matches=images.filter(a=>Number(a.content?.lessonNumber)===ln);
    ok(matches.length===1 && Number(matches[0].parentArtifactId)===Number(other.id),'图片唯一且归属本节 '+ln);
  }
  return { nb, stepPng: g.page.imagePath, routePng: gr.page.imagePath, tablePng: gt.page.imagePath };
}

async function partFallback(nb) {
  console.log('\n④b 回落：diagram 缺失 / 坏类型 / FDE image-bleed');
  let g = await genImage(nb, need({ ...GZ_STEP(), diagram: { diagramType: 'pie', steps: [{ title: '甲' }] } }));
  ok(g.r.success && g.t2iCalls >= 1 && !isRenderPng(g.page.imagePath), '坏类型 diagram（pie）→ 文生图');
  ok(g.logs.some((l) => /\[image-gen\] P9「实操步骤指引」 diagram 不可渲染（类型「pie」/.test(l)), '日志写明「diagram 不可渲染（类型 pie）」');
  g = await genImage(nb, need({ ...GZ_STEP(), diagram: { diagramType: 'flowchart', steps: [] } }));
  ok(g.r.success && g.t2iCalls >= 1 && g.logs.some((l) => /diagram 不可渲染[\s\S]*没有结构化数据/.test(l)), '空数据 diagram → 文生图 + 日志原因');
  g = await genImage(nb, need({ ...GZ_STEP(), diagram: null }));
  ok(g.r.success && g.t2iCalls >= 1 && !g.logs.some((l) => /diagram|内容图/.test(l)), '没有 diagram → 文生图，不刷 diagram 日志');
  const tm = require(path.join(ROOT, 'src/shared/teaching-mode.js'));
  const fdeLayout = tm.pptLayoutByPageType({ school: FDE_SCHOOL })['操作步骤'];
  const fdePage = need({ ...GZ_STEP(), layoutType: fdeLayout, imagePrompt: '实训台前学生双手整理面料样卡，旁边是笔记本电脑' });
  const nbFde = await newCourse('FDE 实训课', FDE_SCHOOL, [fdePage]);
  g = await genImage(nbFde, fdePage);
  ok(g.r.success && g.t2iCalls >= 1 && !isRenderPng(g.page.imagePath), `FDE（通用包）操作步骤页 ${fdeLayout} + AI 多写的 diagram → 仍走文生图（不误伤 FDE 课）`);
  ok(g.logs.some((l) => /版式 image-bleed 是全幅实景配图，diagram 不走代码渲染 → 文生图/.test(l)), '日志写明为什么没走代码渲染');
}

async function partWorker() {
  console.log('\n⑤ Worker 路径：runWorkerLoop → v2:imageBatchRun → 代码渲染 + 写回 + 服务器合成');
  if (!CHROME) { skipped('本机没有 chrome / chromium——Worker 真渲染未验'); return null; }
  const { runWorkerLoop } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
  const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
  ok(Boolean(global.__yukeJobs && global.__yukeJobs.enabled), 'boot 装好任务台（pglite 账本 = 生产 Postgres 同一套 job-store）');
  const step = need(GZ_STEP());
  const nb = await newCourse('服装产品传播·Worker', GZ_SCHOOL, [step]);
  const loop = runWorkerLoop({ handlers: HANDLERS, ctx }, { name: 'verify-diagram-worker', pollMs: 100, concurrency: 1, healthCheckMs: 600000, log: () => {} });
  let st = null; let last = null;
  try {
    const s = await call('v2:imageBatchRunStart', { notebookId: nb, pages: [{ ...step, _lessonNumber: 1 }], templateKey: 'pro_minimalist', template: { variant: 'magazine', accentColor: '#C0392B', background: '#F2ECE1' }, courseName: '服装产品传播' });
    ok(s.success && s.data && s.data.runId, `登记配图运行单${s.success ? ' #' + s.data.runId : '：' + s.error}`);
    const t0 = Date.now();
    while (Date.now() - t0 < 120000) {
      // eslint-disable-next-line no-await-in-loop
      st = await call('v2:imageBatchRunStatus', { notebookId: nb });
      last = st && st.data;
      if (last && /^(done|done_with_notes|failed|cancelled)$/.test(String(last.status))) break;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 300));
    }
  } finally { loop.stop(); }
  ok(last && last.status === 'done', `Worker 跑完运行单（status=${last && last.status}${last && last.error ? '，' + last.error : ''}）`);
  const wb = require(path.join(ROOT, 'src/main/services/ppt-page-writeback.service.js'));
  const stored = await dbq(async (db) => { const a = await wb.outlineFor(db, nb, 1); const c = a && a.content; return ((c && (c.pptPages || c.pages)) || [])[0] || {}; });
  const chk = await pngCheck(stored.imagePath, FLOW_ACCENT);
  ok(isRenderPng(stored.imagePath) && chk.width === 1280 && chk.nonWhite > 0.03 && chk.accent > 0.002, `写回课件的 imagePath = 代码渲染 PNG（${chk.width}×${chk.height}，非白 ${((chk.nonWhite || 0) * 100).toFixed(1)}%）`);
  // 合成：合成器本身能在无头 Chrome 里把流程图 PNG 合成为 1920×1080（与运行单同一个 compositeOnServer）
  const sc = require(path.join(ROOT, 'src/main/services/slide-composite.service.js'));
  const bs = require(path.join(ROOT, 'src/server/browser-shim.js'));
  const compDir = path.join(DATA, 'composite-probe');
  const compPath = await sc.compositeOnServer({ page: { ...stored, needImage: true }, template: require('../src/shared/reference-theme').templateFromRefs(require('./deploy/fixtures/nightly-ppt-references.json')), imagePath: stored.imagePath, outDir: compDir, BrowserWindow: bs.PwBrowserWindow });
  const cc = await pngCheck(compPath, FLOW_ACCENT);
  ok(cc.exists && cc.width === 1920 && cc.height === 1080 && cc.nonWhite > 0.02 && cc.accent > 0.0005, `参考白底合成 ${cc.width}×${cc.height}，正文/图形非白 ${(cc.nonWhite * 100).toFixed(2)}%，主题色 ${(cc.accent * 100).toFixed(2)}%（不再要求旧模板大面积有色背景）`);
  // 2026-10-01 改口（老师拍板 F）：index.js 的 getDeps 补了 app → v2:imageBatchRun 取得到输出目录 → 运行单合成落盘（合成图只给预览用）
  const idx = read('src/main/index.js');
  const depsSrc = (idx.match(/\nconst getDeps = \(\) => \(\{([\s\S]*?)\n\}\);/) || [])[1] || '';
  ok(/^\s*app,/m.test(depsSrc) && /const \{ db, app \} = getDeps\(\);/.test(read('src/main/ipc/v2/image-batch-run.handlers.js')),
    'getDeps 带 app（运行单 / 页面端 v2:saveCompositeSlide 取 app.getPath 落合成图）');
  const sc2 = await pngCheck(stored.compositeImagePath);
  ok(Boolean(stored.compositeImagePath) && sc2.exists && sc2.width === 1920 && sc2.height === 1080, `运行单写回的 compositeImagePath 已落盘（${sc2.width}×${sc2.height}）——供预览；导出不读它`);
  ok(stored.imageSource === 'diagram', '运行单写回配图来源 imageSource=diagram（导出 / 合成图按流程图页单独排版）');
  return { stepPng: stored.imagePath, compositePng: compPath };
}

async function partNeedImageStatus(nb) {
  console.log('\n⑥ 2026-10-01 改口（老师拍板 D）：真 AI 课件的 diagram 步骤页 needImage=false → 自动需要配图');
  const g = await genImage(nb, GZ_STEP());
  ok(g.r.success && (!CHROME || isRenderPng(g.page.imagePath)) && g.page.needImage === true && g.page._needImageAuto === 'diagram', `原样的真 AI 步骤页（needImage=false）→ 出图入口自动认需要配图（_needImageAuto=diagram）${CHROME ? '、出代码流程图' : ''}${g.r.success ? '' : '：' + g.r.error}`);
  const gt = await genImage(nb, GZ_TABLE());
  ok(!gt.r.success && /does not require image/.test(String(gt.r.error)), '验收标准表格页（table）不变：原样 needImage=false → 仍「不需要配图」');
  const v2 = read('src/renderer/src/v2/V2App.jsx');
  const {isBatchImageTarget}=require('../src/shared/ppt-visual-review');
  ok(v2.includes("(opts.approvedPages || allPages).filter((p) => visualReview.isBatchImageTarget(p)") && isBatchImageTarget(GZ_STEP()) && !isBatchImageTarget(GZ_TABLE()) && !isBatchImageTarget({...GZ_STEP(),_needImageAuto:'diagram',needImage:false}), '页面批量配图按 needImage 选页——存量 diagram 页读回时已经 normalizePptPage 认了需要配图，会被选上');
}

async function runChild() {
  // 变异子进程：去掉注入后跑 ③ 的同一份核心判据，结果交给父进程判
  bootServer();
  const { nb } = await partRealRender();
  const g = await genImage(nb, need(GZ_STEP()));
  const chk = await pngCheck(g.page.imagePath, FLOW_ACCENT);
  orig.log('@@RESULT ' + JSON.stringify({
    bootWarn: bootLogs.some((l) => /未注入 renderHtmlToPngBuffer/.test(l)),
    renderedOk: renderedOk(g, chk), success: g.r.success, t2iCalls: g.t2iCalls, imagePath: g.page.imagePath,
    failed: g.failed, warnLogged: g.logs.some((l) => /内容图代码渲染失败，回落文生图：[\s\S]*未注入 renderHtmlToPngBuffer/.test(l)),
  }));
}

function partMutation() {
  console.log('\n⑦ 变异自证：子进程去掉 index.js 的注入');
  if (!CHROME) { skipped('本机没有 chrome / chromium——变异对照无意义（真渲染本就跑不了）'); return; }
  const r = spawnSync(process.execPath, [__filename], { env: { ...process.env, VERIFY_DIAGRAM_CHILD: 'no-inject', YUKE_DATA_ROOT: '', YUKE_PG_URL: '' }, encoding: 'utf8', timeout: 180000, maxBuffer: 32 << 20 });
  const line = String(r.stdout || '').split(/\r?\n/).find((l) => l.startsWith('@@RESULT '));
  let res = null; try { res = line ? JSON.parse(line.slice(9)) : null; } catch (_) { res = null; }
  ok(Boolean(res), `子进程跑完并回报${res ? '' : '（stdout 尾：' + String(r.stdout || '').slice(-300) + ' stderr：' + String(r.stderr || '').slice(-300) + '）'}`);
  if (!res) return;
  ok(res.bootWarn, '去掉注入 → 启动日志告警「未注入 renderHtmlToPngBuffer」');
  ok(res.renderedOk === false, '去掉注入 → ③ 核心判据挂（步骤页拿不到代码渲染 PNG）');
  ok(res.success && res.t2iCalls >= 1 && /t2i-/.test(String(res.imagePath)) && /未注入 renderHtmlToPngBuffer/.test(res.failed) && res.warnLogged, '去掉注入 → 回落文生图（照样有图）+ failed / 日志写明「未注入」');
}

(async () => {
  if (CHILD) { await runChild(); process.exit(0); }
  console.log('═══ verify-diagram-render · diagram 页代码渲染接通 ═══');
  partStatic();
  partRules();
  bootServer();
  const out = await partRealRender();
  const refs = await dbq(async db => (await db.getWorkflowState(out.nb)).pptExternalReferences);
  const creative = {purpose:'imageStyle',kind:'image',_rid:'creative',filename:'creative.png',confirmed:true,imageStyleDirective:'冷色留白'};
  const flow = {...creative,_rid:'flow',filename:'flow.png',imageUse:'flowchart',flowStyle:{direction:'horizontal',nodeShape:'square',arrow:'dashed'},imageStyleDirective:'横向直角虚线'};
  const saveRefs = await call('v2:savePptReferences',{notebookId:out.nb,externalReferences:[flow,creative,...refs.filter(r=>r.purpose!=='imageStyle')]});
  const restored = await dbq(async db=>(await db.getWorkflowState(out.nb)).pptExternalReferences);
  ok(saveRefs.success && restored.find(r=>r._rid==='creative')?.imageUse==='creative' && restored.find(r=>r._rid==='flow')?.flowStyle?.arrow==='dashed','两种用途独立保存、旧参考按创意图读回');
  const styled = await genImage(out.nb,need(GZ_STEP()));
  ok(styled.r.success && styled.r.data.referenceUsed?.name==='flow.png' && styled.t2iCalls===0 && fs.existsSync(styled.page.imagePath),'已确认流程参考只走结构渲染，返回本页流程参考名和 PNG');
  if (styled.r.success) {
    const deck = new (require('pptxgenjs'))();
    deck.layout = 'LAYOUT_WIDE';
    const theme = require('../src/shared/reference-theme').resolveReferenceTheme(restored);
    await require('../src/main/export/reference-slides').addReferenceSlides(deck,[styled.page],theme,[]);
    const zip = await require('jszip').loadAsync(await deck.write({outputType:'nodebuffer'}));
    const assets = await Promise.all(zip.file(/^ppt\/media\/.+\.png$/i).map(entry=>entry.async('nodebuffer')));
    ok(assets.some(bytes=>bytes.equals(fs.readFileSync(styled.page.imagePath))),'PPTX 内嵌的流程图与本页预览 PNG 逐字节一致');
  }
  const photo = await genImage(out.nb,need({...GZ_STEP(),layoutType:'image-bleed'}));
  ok(photo.r.success && photo.r.data.referenceUsed?.name==='creative.png' && photo.t2iCalls>0,'创意图使用已确认创意参考，跳过排在首位的流程图');
  await partFallback(out.nb);
  const w = await partWorker();
  await partNeedImageStatus(out.nb);
  partMutation();
  if (process.env.VERIFY_DIAGRAM_OUT && out.stepPng) {
    fs.mkdirSync(process.env.VERIFY_DIAGRAM_OUT, { recursive: true });
    const cp = (src, name) => { if (src && fs.existsSync(src)) fs.copyFileSync(src, path.join(process.env.VERIFY_DIAGRAM_OUT, name)); };
    cp(out.stepPng, 'gate-step-flowchart.png'); cp(out.routePng, 'gate-route-timeline.png'); cp(out.tablePng, 'gate-table-compare.png');
    if (w) { cp(w.stepPng, 'gate-worker-step.png'); cp(w.compositePng, 'gate-worker-composite.png'); }
  }
  console.log(`\n═══ 结果：${pass}/${pass + fail} 通过${skip ? `，跳过 ${skip}` : ''} ═══`);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) { /* 留给系统清 */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { release(); console.error('✗ 脚本异常：', (e && e.stack) || e); process.exit(1); });
