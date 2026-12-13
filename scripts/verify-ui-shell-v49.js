#!/usr/bin/env node
/**
 * verify-ui-shell-v49.js — v4.8 三栏归位 · 真实浏览器点击门禁（2026-09-06 · 第①批）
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
const OUT = (() => { const i = process.argv.indexOf('--out'); return i > 0 ? path.resolve(process.argv[i + 1]) : fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-v49-')); })();
const PORT = 8900 + Math.floor(Math.random() * 400);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-v49-data-'));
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
  console.log('═══ verify-ui-shell-v49 · 三栏归位真点门禁 ═══');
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
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({ 'YK-UI-V49': { name: '真点', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false } }, null, 2));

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
  const spp = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/SchoolPresetPicker.jsx'), 'utf8');
  ok(spp.includes('data-testid="school-preset-delete"') && spp.includes('api.deleteSchoolPresetV2({ id: p.id })') && spp.includes('window.confirm('), '学校预设卡有「删除」按钮：走已有 deleteSchoolPresetV2，先确认再删');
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
    await page.fill('#code', 'YK-UI-V49');
    await page.click('#go');
    await page.waitForURL((u) => !/\/login/.test(String(u)), { timeout: 15000 }).catch(() => {});
    await page.goto(`${ORIGIN}${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.yk-home-hero', { timeout: 30000 });
    ok(true, '登录后落到「我的课程」首页');

    await page.locator('summary').filter({hasText: '更多'}).first().click();
    await page.getByRole('button', { name: '模型配置', exact: true }).click();
    await page.getByRole('tab', { name: '火山引擎', exact: true }).click();
    ok(await page.locator('.v2-modal input').first().getAttribute('type') === 'password', '火山密钥默认隐藏');
    await page.getByRole('tab', { name: 'MoMA', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('moma_model_text')?.value === 'deepseek-v4-pro-fy');
    ok(await page.inputValue('#moma_model_judge') === 'DoubaoSeed20Lite-auto-c', 'MoMA 生成与独立评测预填不同模型');
    ok(await page.getAttribute('#moma_judge_key', 'type') === 'password', '评测密钥独立并默认隐藏');
    ok(await page.inputValue('#moma_model_image') === 'seedream-5.0-lite', '预填文档指定的图片生成模型');
    ok(await page.inputValue('#moma_model_video') === '', '未核实的 Seedance 2.0 Model ID 留空，不预填旧2.5型号');
    ok((await page.locator('label[for="moma_model_video"]').innerText()).includes('视频生成'), '视频配置明确标注用途');
    ok(await page.inputValue('#moma_model_micro_planner') === 'kimi-k3', '微课助手独立配置 Kimi K3 模型');
    await page.fill('#moma_model_judge', 'deepseek-v4-pro-fy');
    await page.getByRole('checkbox',{name:/授权保存或回退/}).check();
    await page.getByRole('button', { name: '保存 MoMA 配置', exact: true }).click();
    await page.getByRole('alert').filter({hasText:'评测模型必须与教学文字生成模型不同'}).waitFor();
    ok(true, '拒绝将生成模型设置为独立评测模型');
    await page.fill('#moma_model_judge', 'DoubaoSeed20Lite-auto-c');
    await page.getByRole('checkbox',{name:/授权保存或回退/}).check();
    await page.getByRole('button', { name: '保存 MoMA 配置', exact: true }).click();
    await page.getByRole('status').filter({hasText:'当前账号尚未启用 MoMA'}).waitFor();
    await page.getByRole('tab', { name: '火山引擎', exact: true }).click();
    await page.getByRole('tab', { name: 'MoMA', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('moma_model_judge')?.value === 'DoubaoSeed20Lite-auto-c');
    ok(true, 'MoMA 配置保存后重新读取正确');
    await page.selectOption('#active-ai-provider', 'moma');
    await page.getByRole('button', { name: '启用所选服务商', exact: true }).click();
    await page.getByText('请先保存所选平台的API密钥和文字模型，再启用', { exact: true }).waitFor();
    ok(true, '没有MoMA密钥时拒绝启用，不静默回退火山');
    await page.fill('#moma', 'test-moma-key-not-real');
    await page.getByRole('checkbox',{name:/授权保存或回退/}).check();
    await page.getByRole('button', { name: '保存 MoMA 配置', exact: true }).click();
    await page.getByRole('status').filter({hasText:'当前账号尚未启用 MoMA'}).waitFor();
    await page.getByRole('button', { name: '启用所选服务商', exact: true }).click();
    await page.getByText('当前生成服务商：MoMA', { exact: true }).waitFor();
    ok(true, '页面启用MoMA，后端持久化实际生成服务商');
    await page.screenshot({ path: path.join(OUT, 'moma-settings.png'), fullPage: false });
    await page.getByRole('button', { name: '← 返回', exact: true }).click();

    // 2. 建课 → 按节工作台
    // The conversation workspace is tested separately. Exercise the older workbench with its corresponding bridge.
    await page.route('**/api-bridge.js*', async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/^\s*getTeacherConversationV2:\s*[^\n]+,\s*$/m, '');
      await route.fulfill({response, body});
    });
    await page.reload();
    await page.locator('.yk-card-new').first().click();
    await page.waitForSelector('.v2-modal input', { timeout: 10000 });
    await page.fill('.v2-modal input', '真点课程');
    await page.locator('.v2-modal button.v2-btn-primary').click();
    await page.waitForSelector('[data-testid="wb-root"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});
    ok(true, '建课后进入按节工作台（wb-root 已渲染）');
    ok(await page.locator('[data-testid="v48-rail"], .v2-pipeline, .v2-sidebar, .v2-stage-nav, [data-testid="v48-stage-header"], [data-testid="v48-steps"]').count() === 0, '旧三栏外壳（阶段轨 / 环节头 / 四段式横条）不再渲染');
    ok(await page.locator('[data-testid="wb-tab-course"][aria-selected="true"]').count() === 1, 'F100：新课落在「课程」标签（备课资料）');
    const pillDisp = async () => page.evaluate(() => { let e = document.getElementById('yuke-job-pill'); if (!e) { e = document.createElement('div'); e.id = 'yuke-job-pill'; document.body.appendChild(e); } e.style.display = 'block'; return getComputedStyle(e).display; });
    ok((await pillDisp()) === 'none', '按节工作台里批 2 的任务浮标藏起（任务台已接管，不再报两个时间）');
    ok(await page.locator('[data-testid="wb-course-material"][aria-current="true"]').count() === 1, '课程标签左栏当前项 = 备课资料');
    ok(await page.locator('[data-testid="wb-course-pptRefs"][data-locked="false"]').count() === 1, '课程栏新增「课件参考」（整门课共用）；课件未解锁时也可编辑');
    ok(await page.locator('[data-testid="wb-course-pptRefs"] .wb-dot[data-state="done"]').count() === 0, '2026-09-26 B7：新课课件参考不是绿点（未确认时显示待选）');
    const pptSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/PptStage.jsx'), 'utf8');
    ok(/async function shrinkImageForRef\(file\)/.test(pptSrc) && /REF_IMAGE_MAX_EDGE = 1600/.test(pptSrc) && /const shr = await shrinkImageForRef\(file\);/.test(pptSrc) && (pptSrc.match(/shrinkImageForRef\(file\)/g) || []).length >= 2, '参考图浏览器端先缩到 1600px 再传（课程级 + 页级两处上传都走）');
    ok(pptSrc.includes('可返回课程制作文字稿，配图时再核对画面与风格') && pptSrc.includes('学校版式参考可选。可直接返回课程'), '已确认和待选参考均能返回课程制作文字稿');
    ok((pptSrc.match(/analyzeReferenceV2\(\{\s*notebookId: selectedNotebookId \|\| pptState\.notebookId/g) || []).length === 2 && /const \[refsTick, setRefsTick\]/.test(pptSrc) && /解读中…\$\{r\._t0/.test(pptSrc), '参考解读：单带课程号（进任务台）+ 条目显示已用秒数');
    const lm = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/workbench/lesson-matrix.js'), 'utf8');
    ok(/'v2:analyzeReference': '参考解读'/.test(lm) && /'v2:buildMaterialIndex': '素材向量索引'/.test(lm), '任务台：参考解读 / 素材向量索引 有中文标签');
    const bsrc = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/workbench/batch-step.js'), 'utf8');
    const blp = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/BatchLessonPanel.jsx'), 'utf8');
    ok(/export async function pptBatchPreflight\(pptState, lessons, api\)/.test(bsrc) && /api\.pptReferenceGateV2\(/.test(bsrc) && /onBatchPreflight=\{\(lessons\) => pptBatchPreflight\(pptStateRef\.current, lessons, api\)\}/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/V2App.jsx'), 'utf8')) && /preflight=\{onBatchPreflight\}/.test(pptSrc) && /data-testid="batch-preflight-error"/.test(blp) && /if \(r\.noRetry\) break;/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/batch-runner.js'), 'utf8')), '课件批量开跑前一次性校验（参考模式门槛 / 缺设计）直接说原因；确定性失败不进重试');
    ok(/r\.tags\.includes\('AI生成'\)/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/ContextDrawer.jsx'), 'utf8')) && /item\.name \|\| item\.originalName \|\| '未命名素材'/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/ContextDrawer.jsx'), 'utf8')), '素材池不列 AI 生成的图片（配图 / 信息图是成品），名字兜底到 name（2026-09-09 老师「一串未命名素材」）');
  ok(/data-testid="zip-ppt-only"/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/ContextDrawer.jsx'), 'utf8')) && /onDownloadZip\('03-教学课件'\)/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/ContextDrawer.jsx'), 'utf8')) && /const downloadCourseZip = async \(sub = ''\)/.test(fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/V2App.jsx'), 'utf8')), '课程库抽屉：「只下载课件 zip」只打 03-教学课件（2026-09-09 老师「6 个课件为什么 166 个文件」）');
  ok(/refsMode = 'all'/.test(pptSrc) && /if \(refsMode === 'only'\) return <div data-testid="ppt-refs-only">\{renderExternalReferences\(\)\}<VisualWorldPanel /.test(pptSrc) && /\{refsMode === 'hide' \? null : <>\{renderExternalReferences\(\)\}<VisualWorldPanel /.test(pptSrc), 'PptStage 三种参考显示模式：旧壳 all / 课程项 only / 节级 hide');
    ok(/备课资料/.test(await page.textContent('[data-testid="wb-title"]')), '中栏标题 = 备课资料');
    ok(await page.locator('[data-testid="wb-generate"]').count() === 1 && await page.locator('.wb-btn.primary').count() >= 1, '一屏只有一个橙色主按钮「生成 ▾」在顶行');
    ok(await page.locator('[data-testid="wb-console"]').count() === 1 && /过程/.test(await page.textContent('[data-testid="wb-console"]')) && /问题/.test(await page.textContent('[data-testid="wb-console"]')), '底部任务台：过程 / 问题 两个标签');
    ok(await page.locator('[data-testid="wb-chat"] input').count() === 0, '备课资料没有 AI 改稿通道 → 不显示「让 AI 改」栏（讲稿页有，见 seeded 门禁）');
    const uwb = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/workbench/useWorkbench.js'), 'utf8');
    ok(/wbLiveRef/.test(uwb) && /if \(finished && selectedNotebookId[^\n]*loadNotebookContext\(selectedNotebookId\)/.test(uwb), '账本里的单从在跑变终态 → 自动重载课程上下文（铺路/批量跑完页面不再显示旧状态）');
    const shelf = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/CourseLibraryShelf.jsx'), 'utf8');
    ok(/\/files\?p=' \+ encodeURIComponent\(f\.path\) \+ '&dl=1'/.test(shelf) && /\{web \? null : <button className="yk-mini-btn" title="在文件管理器打开"/.test(shelf), '备课空间：Web 端「打开」= 下载（/files 带租户校验），📂 藏起');
    await page.screenshot({ path: path.join(OUT, 'v49-A-material.png'), fullPage: false });

    // 3. 课次标签：还没有节次 → 提示先做进度表
    await page.click('[data-testid="wb-tab-lesson"]');
    await page.waitForTimeout(400);
    const lessonsText = await page.textContent('[data-testid="wb-lessons"]');
    ok(/进度表/.test(lessonsText || ''), '课次标签：没有节次时提示先去进度表');
    ok(await page.locator('[data-testid="wb-ptabs"] [role="tab"]').count() === 6, '产物页签 6 个（教学设计/课件/讲稿/测验/作业/微课）');
    ok(await page.locator('[data-testid="wb-product-ppt"][data-locked="true"]').count() === 1, '课件页签锁定（契约未动：上游未确认）');

    // 4. 课程标签 → 进度表：标题切换、底部有「确认进度表」
    await page.click('[data-testid="wb-tab-course"]');
    await page.click('[data-testid="wb-course-schedule"]');
    await page.waitForFunction(() => /教学进度表/.test(document.querySelector('[data-testid="wb-title"]')?.textContent || ''), null, { timeout: 15000 });
    ok(true, '点课程 → 教学进度表：中栏标题切换');
    ok(await page.locator('[data-testid="wb-confirm"]').count() === 1 && await page.locator('[data-testid="wb-confirm"]').isDisabled(), '底部「确认进度表」在没有进度表时是灰的');
    ok(await page.locator('[data-testid="wb-host"] [data-step="1"], [data-testid="wb-host"] [data-wb="batch"]').count() === 0 || !(await page.locator('[data-testid="wb-host"] [data-wb="batch"]').first().isVisible().catch(() => false)), '批量/复核分区默认藏起');
    await page.screenshot({ path: path.join(OUT, 'v49-B-schedule.png'), fullPage: false });

    // 5. 「生成 ▾」菜单：含目标直达 → 老弹窗照旧（缺学时阻塞、全流程可开始）
    await page.click('[data-testid="wb-generate"]');
    await page.waitForSelector('[data-testid="wb-gen-goal"]', { timeout: 5000 });
    ok(/生成教学进度表/.test(await page.textContent('.wb-menu')), '生成菜单第一项 = 生成教学进度表（当前环节）');
    await page.click('[data-testid="wb-gen-goal"]');
    await page.waitForSelector('[data-testid="v48-goal"]', { timeout: 10000 });
    ok(await page.locator('.v48-goal-card').count() === 5, '目标直达弹窗 5 个目标');
    const gp = fs.readFileSync(path.join(ROOT, 'src/renderer/src/v2/shell/GoalPicker.jsx'), 'utf8');
    ok(/const okN = Math\.max\(Number\(s\.have\) \|\| 0, stepsOf\.filter\(\(x\) => x\.ok\)\.length\)/.test(gp), '铺路计数把已有的节算进去（开跑瞬间不再显示 0/N）');
    ok(gp.includes('data-testid="v48-goal-close"') && !gp.includes('{!running ? <button') && gp.includes("running ? '关闭（后台继续）'"), '铺路进行中弹窗也有「关闭（后台继续）」（脚注说能关就得真能关）');
    await page.waitForFunction(() => /教学进度表/.test(document.querySelector('[data-testid="v48-goal-path"]')?.textContent || ''), null, { timeout: 15000 });
    ok(await page.locator('[data-testid="v48-goal-blockers"]').count() === 1 && /每次课学时/.test(await page.textContent('[data-testid="v48-goal-blockers"]')), '新课没填学时 → 阻塞提示"缺每次课学时"');
    ok(await page.locator('[data-testid="v48-goal-go"]').isDisabled(), '有阻塞时「就这样开始」不可点');
    await page.screenshot({ path: path.join(OUT, 'v49-C-goal.png'), fullPage: false });
    await page.click('.v48-goal-card[data-goal="all"]');
    await page.click('[data-testid="v48-goal-go"]');
    await page.waitForSelector('[data-testid="v48-goal"]', { state: 'detached', timeout: 5000 });
    await page.waitForFunction(() => /教学进度表/.test(document.querySelector('[data-testid="wb-title"]')?.textContent || ''), null, { timeout: 15000 });
    ok(true, '全流程 → 回到进度表');

    // 6. 任务台可折叠；安全：不出现服务器路径
    await page.click('[data-testid="wb-console-toggle"]');
    ok(await page.locator('[data-testid="wb-console"].collapsed').count() === 1, '任务台可收起');
    const body = await page.textContent('body');
    const dataNorm = DATA.replace(/\\/g, '/');
    ok(!(body || '').includes('/opt/yuke') && !(body || '').replace(/\\/g, '/').includes(dataNorm), '工作区页面不出现服务器数据根路径');

    // 7. 经典外壳仍可用（安全阀）：?shell=classic
    await page.goto(`${ORIGIN}${BASE}/?shell=classic`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="v48-rail"], .yk-home-hero', { timeout: 30000 });
    if (await page.locator('.yk-home-hero').count()) { await page.locator('.yk-card:not(.yk-card-new)').first().click(); await page.waitForSelector('[data-testid="v48-rail"]', { timeout: 30000 }); }
    // A single course may auto-open between the home snapshot and this branch.
    // Wait for its restored context before asserting the classic shell.
    await page.waitForSelector('[data-testid="v48-rail"]', { timeout: 30000 });
    ok(await page.locator('[data-testid="v48-rail"]').count() === 1, '?shell=classic 回到 v4.8 三栏外壳（安全阀）');
    ok((await pillDisp()) === 'block', '旧壳没有任务台，任务浮标仍显示');
    const srv = fs.readFileSync(path.join(ROOT, 'src/server/server.js'), 'utf8');
    ok(srv.includes("if(/未启用/.test(String(x.__error)))stopped=true;else{clearTimeout(timer);timer=setTimeout(tick,10000);}"), '浮标碰到服务器报错 10 秒后再试，不再永久停（只有 401 / 未启用才停）');
    await page.goto(`${ORIGIN}${BASE}/?shell=lesson`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="wb-root"], .yk-home-hero', { timeout: 30000 });
    ok(true, '?shell=lesson 切回按节工作台');

    // 8. 返回首页
    if (await page.locator('.yk-back').count()) await page.click('.yk-back');
    await page.waitForSelector('.yk-wall', { timeout: 10000 });
    ok(await page.locator('.yk-card-del').count() >= 1, '首页课程卡片有「删除」入口');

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
  console.log(`\n[verify-ui-shell-v49] ${pass} 过 / ${fail} 败 · 截图：${OUT}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
