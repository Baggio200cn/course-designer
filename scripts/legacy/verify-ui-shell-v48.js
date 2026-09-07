#!/usr/bin/env node
/**
 * verify-ui-shell-v48.js — v4.8 三栏归位 · 真实浏览器点击门禁（2026-09-06 · 第①批）
 *
 * 不 mock：真 spawn src/server/server.js（临时数据根 + 临时端口 + 临时邀请码），
 * 用 playwright-core 驱动本机 chrome/edge 真点：登录 → 首页建课 → 落在备课空间 →
 * 左栏 9 个环节 → 点 ② 进度表 → 环节头切换 → 右栏抽屉开关记住 → 页面不出现服务器路径。
 *
 * 前置：npm run build:web（dist/web 必须存在）。缺 dist 或缺浏览器 → 明确 skipped 并 exit 0
 *      （与 verify-render-shim 同一策略：本机能跑就必须跑；服务器部署后必须补跑）。
 * 产物：截图写到 --out 指定目录（默认系统临时目录），供人眼对照效果图。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
// 批 1（2026-09-07）：账本目标后端是 Postgres——没显式指定时用进程内 pglite 起服务，让门禁验的是新数据层
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = (() => { const i = process.argv.indexOf('--out'); return i > 0 ? path.resolve(process.argv[i + 1]) : fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-v48-')); })();
const PORT = 8900 + Math.floor(Math.random() * 400);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-v48-data-'));
const BASE = '/yuke';
const ORIGIN = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

function get(p) {
  return new Promise((resolve, reject) => {
    http.get(ORIGIN + p, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, body: b })); }).on('error', reject);
  });
}

async function main() {
  console.log('═══ verify-ui-shell-v48 · 三栏归位真点门禁 ═══');
  if (!fs.existsSync(path.join(ROOT, 'dist/web/index.html'))) {
    console.log('  ⚠ skipped：dist/web 不存在（先 npm run build:web）。本门禁没有真跑，不算通过。');
    process.exit(0);
  }
  let chromium, exe;
  try {
    exe = require(path.join(ROOT, 'src/server/browser-shim.js')).findChromium();
    chromium = require('playwright-core').chromium;
  } catch (e) { exe = null; }
  if (!exe || !chromium) {
    console.log('  ⚠ skipped：本机没有 chrome/edge 或 playwright-core。本门禁没有真跑，不算通过。');
    process.exit(0);
  }
  console.log(`  data=${DATA} port=${PORT} chromium=${exe} out=${OUT}`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({ 'YK-UI-V48': { name: '真点', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false } }, null, 2));

  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], {
    env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  const deadline = Date.now() + 60000;
  let up = false;
  while (Date.now() < deadline) {
    try { const r = await get(BASE + '/healthz'); if (r.status === 200) { up = true; break; } } catch (_) { /* wait */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  ok(up, '服务器起来了（/healthz 200）');
  if (!up) { console.log(logs.slice(-2000)); child.kill(); process.exit(1); }

  let browser;
  try {
    browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message || e)));

    // 1. 登录（服务器自带登录页：#code + go()）
    await page.goto(`${ORIGIN}${BASE}/login.html`, { waitUntil: 'domcontentloaded' });
    await page.fill('#code', 'YK-UI-V48');
    await page.click('#go');
    await page.waitForURL((u) => !/\/login/.test(String(u)), { timeout: 15000 }).catch(() => {});
    await page.goto(`${ORIGIN}${BASE}/`, { waitUntil: 'domcontentloaded' });
    // 开场屏可跳过：等首页 hero 出现
    await page.waitForSelector('.yk-home-hero', { timeout: 30000 });
    ok(true, '登录后落到「我的课程」首页');
    const homeText = await page.textContent('body');
    ok(/从备课空间开始/.test(homeText || ''), 'F100：首页建课卡片文案已是"从备课空间开始"');

    // 2. 建课
    await page.click('.yk-card-new');
    await page.waitForSelector('.v2-modal input', { timeout: 10000 });
    await page.fill('.v2-modal input', '真点课程');
    const createBtn = page.locator('.v2-modal button.v2-btn-primary');
    await createBtn.click();
    await page.waitForSelector('[data-testid="v48-rail"]', { timeout: 30000 });
    ok(true, '建课后进入工作区，左栏阶段轨已渲染');
    // 开场屏（.yk-splash）1.8s 退场后再截图，否则截到半透明过场
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});

    // 3. 三栏归位：结构断言
    const railCount = await page.locator('[data-testid="v48-rail"] .v48-st').count();
    ok(railCount === 9, `左栏恰好 9 个环节（实际 ${railCount}）`);
    const curStage = await page.getAttribute('[data-testid="v48-stage-header"]', 'data-stage');
    ok(curStage === 'material', `F100 + 三栏：建课后中栏落在备课空间（header data-stage=${curStage}）`);
    ok(await page.locator('.v48-st.cur[data-stage="material"]').count() === 1, '左栏高亮项 = 备课空间');
    ok(await page.locator('.v2-pipeline, .v2-pipeline-wrap, .v2-sidebar, .v2-stage-nav').count() === 0, '九宫格 / 旧左栏 / 旧阶段导航在 DOM 里为 0（双导航合一）');
    ok(await page.locator('[data-testid="v48-footer"]').count() === 1, '中栏底部常驻操作栏存在');
    ok(await page.locator('[data-testid="v48-drawer"]:not(.open)').count() === 1, '右栏抽屉默认收起（新手模式）');
    const topbarBtns = await page.locator('[data-testid="v48-topbar"] .v2-topbar-actions button').allTextContents();
    ok(!topbarBtns.some((t) => /新建课程|API 配置/.test(t)), `顶栏不再有「新建课程 / API 配置」（实际：${topbarBtns.join(' | ')}）`);
    await page.screenshot({ path: path.join(OUT, 'v48-A-material.png'), fullPage: false });
    if (process.env.DEBUG_RECTS) console.log('  [rects] ' + JSON.stringify(await page.evaluate(() => { const r = (q) => { const e = document.querySelector(q); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.height), getComputedStyle(e).height, getComputedStyle(e).overflow]; }; return { inner: window.innerHeight, root: r('#root'), shell: r('.v2-shell'), layout: r('.v2-layout'), rail: r('.v48-rail'), main: r('.v2-main'), body: r('body'), html: r('html'), grid: (() => { const g = document.querySelector('.v2-layout'); const cs = getComputedStyle(g); return { rows: cs.gridTemplateRows, cols: cs.gridTemplateColumns, alignContent: cs.alignContent, alignItems: cs.alignItems, kids: g.children.length, kidTags: Array.from(g.children).map((k) => k.tagName + '.' + k.className) }; })() }; })));

    // 4. 点 ② 进度表：环节头随之切换，进度表面板出现
    await page.click('[data-testid="v48-st-schedule"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="v48-stage-header"]')?.getAttribute('data-stage') === 'schedule', null, { timeout: 15000 });
    ok(true, '点左栏 ② → 环节头切到教学进度表');
    const headText = await page.textContent('[data-testid="v48-stage-header"]');
    ok(/教学进度表/.test(headText || '') && /这一步/.test(headText || ''), '环节头有标题 + "这一步做什么"一句话');
    ok(await page.locator('[data-testid="v48-steps"] .v48-step').count() === 4, '四段式横条 4 段（生成 / 复核 / 修改 / 确认）');
    ok(await page.locator('[data-testid="v48-steps"] .v48-step.cur').count() === 1 && /生成/.test(await page.textContent('[data-testid="v48-steps"] .v48-step.cur')), '零产物时高亮在「生成」');
    const nextDisabled = await page.locator('[data-testid="v48-next"]').isDisabled();
    ok(nextDisabled, '进度表未确认时「进入下一环节」是灰的（不再"说已解锁、点了报错"）');
    ok(await page.locator('.v48-st.cur[data-stage="schedule"]').count() === 1, '左栏高亮跟着切到进度表');
    ok(await page.locator('.v48-st.lock[data-stage="design"]').count() === 1, '③ 教学设计仍锁定（契约未动）');
    ok(await page.locator('[data-testid="v48-import-btn"]').count() === 0, '进度表环节没有「导入替代生成」按钮（只在设计/课件/讲稿出现）');

    // 4b. 目标直达弹窗（第②批）：左栏入口 → 默认"只要课件" → 后端算路径 → 缺学时阻塞 → 全流程可直接开始
    await page.click('[data-testid="v48-rail-goal"]');
    await page.waitForSelector('[data-testid="v48-goal"]', { timeout: 10000 });
    ok(await page.locator('.v48-goal-card').count() === 5, '目标弹窗 5 个目标（全流程/课件/讲稿/测验作业/微课）');
    await page.waitForFunction(() => /教学进度表/.test(document.querySelector('[data-testid="v48-goal-path"]')?.textContent || ''), null, { timeout: 15000 });
    const pathText = await page.textContent('[data-testid="v48-goal-path"]');
    ok(/目标＝教学课件/.test(pathText) && /教学进度表/.test(pathText) && /教学设计/.test(pathText), '默认目标=课件：路径 进度表 → 设计 → 👩‍🏫 课件（后端按依赖图算）');
    ok(await page.locator('[data-testid="v48-goal-blockers"]').count() === 1 && /每次课学时/.test(await page.textContent('[data-testid="v48-goal-blockers"]')), '新课没填学时 → 阻塞提示"缺每次课学时"');
    ok(await page.locator('[data-testid="v48-goal-go"]').isDisabled(), '有阻塞时「就这样开始」不可点（不会烧钱空跑）');
    await page.screenshot({ path: path.join(OUT, 'v48-C-goal.png'), fullPage: false });
    await page.click('.v48-goal-card[data-goal="all"]');
    ok(!(await page.locator('[data-testid="v48-goal-go"]').isDisabled()), '选全流程 → 「从进度表开始」可点');
    await page.click('[data-testid="v48-goal-go"]');
    await page.waitForSelector('[data-testid="v48-goal"]', { state: 'detached', timeout: 5000 });
    ok(await page.getAttribute('[data-testid="v48-stage-header"]', 'data-stage') === 'schedule', '全流程 → 回到进度表环节');

    // 5. 右栏抽屉：开关 + 记住
    await page.click('[data-testid="v48-expert-switch"]');
    await page.waitForSelector('[data-testid="v48-drawer"].open', { timeout: 5000 });
    ok(true, '左栏底部「专家模式」开关能展开右栏');
    const drawerText = await page.textContent('[data-testid="v48-drawer"]');
    ok(/课程信息/.test(drawerText) && /素材池/.test(drawerText) && /课程库/.test(drawerText), '右栏含课程信息 / 素材池 / 课程库');
    ok(await page.evaluate(() => localStorage.getItem('yk:expertMode')) === '1', '专家模式选择写入 localStorage（下次记住）');
    await page.waitForTimeout(450);   // 抽屉 .22s 滑入动画结束再截图（否则截到半路）
    await page.screenshot({ path: path.join(OUT, 'v48-B-schedule-drawer.png'), fullPage: false });
    await page.click('[data-testid="v48-drawer-toggle"]');
    await page.waitForSelector('[data-testid="v48-drawer"]:not(.open)', { state: 'attached', timeout: 5000 });   // 收起 = visibility:hidden，等"存在"不是等"可见"
    ok(true, '顶栏「课程信息」按钮能收起右栏');

    // 6. 安全：老师面向页面不出现服务器路径
    const body = await page.textContent('body');
    const dataNorm = DATA.replace(/\\/g, '/');
    ok(!(body || '').includes('/opt/yuke') && !(body || '').replace(/\\/g, '/').includes(dataNorm), '工作区页面不出现服务器数据根路径（F95/F97 同线）');

    // 7. 返回首页：卡片有删除入口（F100）
    await page.click('.yk-back');
    await page.waitForSelector('.yk-wall', { timeout: 10000 });
    ok(await page.locator('.yk-card-del').count() >= 1, 'F100：首页课程卡片有「删除」入口');

    ok(errors.length === 0, `页面无未捕获 JS 错误${errors.length ? '（' + errors.slice(0, 3).join(' | ') + '）' : ''}`);
    await ctx.close();
  } catch (e) {
    fail++;
    console.log('  ✗ 门禁自身异常：' + (e && e.message || e));
    console.log(logs.slice(-1500));
  } finally {
    if (browser) await browser.close().catch(() => {});
    child.kill();
  }
  console.log(`\n[verify-ui-shell-v48] ${pass} 过 / ${fail} 败 · 截图：${OUT}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
