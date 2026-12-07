#!/usr/bin/env node
/**
 * verify-ui-seeded-v49.js — 带数据页面的真实浏览器点击门禁（2026-09-06 · 老师拍板）
 *
 * 老师原话：「需要真测试进入带数据的页面中去。」verify-ui-shell-v48 只走到进度表（空课），
 * 课件精修、讲稿这些页面它进不去——精修预览被压扁、贴链接读错形状，都是这一类"门禁绿、老师一点就露馅"。
 *
 * 做法：先用**不调 AI 的保存/确认接口**（同一批 IPC，经 HTTP）种一门课：
 *   进度表（2 次课，确认）→ 第 1 节教学设计（确认）→ 第 1 节课件 8 页（确认）→ 第 1 节讲稿（确认）
 * 再真开浏览器点进去：首页进度环 → 左栏状态 → 课件总览/精修（量预览宽高比 ≈ 16:9）→ 讲稿页 →
 * 目标弹窗（上游全已有 → "直接去"）→ 重新确认进度表 → 下游"需重看"横幅 → 报告锁定文案。
 * 每页截图 + 检查中栏无横向溢出。
 * 2026-09-30 追加：课程 → 课件参考种三份池素材（学样式 / 未标 / 学样式+举例子；解读走路由桩）→ 风格页签选用确认 →
 *   参考列表「改为：内容素材」→ 两页签计数与服务器闸门计数随之变；内容页签列未标用途；同一素材两页签各选一次；横幅显示文件名。
 *
 * 前置：npm run build:web；缺 dist/浏览器 → skipped 并 exit 0（不算过）。
 */
const fs = require('fs');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const http = require('http');
// 批 1（2026-09-07）：账本目标后端是 Postgres——没显式指定时用进程内 pglite 起服务，让门禁验的是新数据层
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = (() => { const i = process.argv.indexOf('--out'); return i > 0 ? path.resolve(process.argv[i + 1]) : fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-seeded-v49-')); })();
const PORT = 9300 + Math.floor(Math.random() * 400);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-seeded-v49-data-'));
const BASE = '/yuke';
const ORIGIN = `http://127.0.0.1:${PORT}`;
const CODE = 'YK-UI-SEED';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✓ ' + m); } else { fail++; console.log('  ✗ ' + m); } };

function req(method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: BASE + p, method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let buf = ''; res.on('data', (d) => { buf += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(buf.replace(/^\s+/, '')); } catch (_) { /* 非 JSON */ } resolve({ status: res.statusCode, headers: res.headers, json, text: buf }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const cookieOf = (res) => (res.headers['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');
async function ipc(channel, arg, cookie) {
  const r = await req('POST', `/api/ipc/${encodeURIComponent(channel)}`, { body: { args: [arg] }, cookie });
  const res = r.json && r.json.__result;
  if (!res) throw new Error(`${channel} 无 __result（HTTP ${r.status}）：${String(r.text).slice(0, 200)}`);
  if (!res.success) throw new Error(`${channel} 失败：${res.error}`);
  return res.data;
}

const TOPIC = '课程导学与电厂化学岗位认知';
const LONG = (s, n) => Array.from({ length: n }, (_, i) => `${s}（第 ${i + 1} 段）`).join('。') + '。';

async function seed(cookie) {
  const nb = await ipc('notebook:create', { name: '种子课程·真点', totalHours: 4, hoursPerSession: 2, minutesPerHour: 45, theoryHours: 2, practiceHours: 2, school: '真点测试校', className: '合成班', grade: '25级测试' }, cookie);
  const notebookId = Number(nb.id);
  await ipc('v2:savePptReferences', { notebookId, externalReferences: require('./deploy/fixtures/nightly-ppt-references.json') }, cookie);
  // ① 进度表
  const sch = await ipc('v2:saveSchedule', { notebookId, schedule: { header: { totalHours: 4, hoursPerSession: 2, courseName: '种子课程·真点' }, schedule: [
    { week: 1, session: 1, content: TOPIC, hours: 2, chapter: '1', chapterTitle: '第一章 课程导学' },
    { week: 2, session: 2, content: '电厂水处理基础', hours: 2, chapter: '1', chapterTitle: '第一章 课程导学' },
  ] } }, cookie);
  const scheduleArtifactId = Number((sch && (sch.artifactId || (sch.artifact && sch.artifact.id))) || 0);
  if (!scheduleArtifactId) throw new Error('saveSchedule 没回 artifactId：' + JSON.stringify(sch).slice(0, 200));
  await ipc('v2:confirmSchedule', { notebookId, artifactId: scheduleArtifactId }, cookie);
  // ② 第 1 节教学设计
  const lessonMeta = { lessonNumber: 1, topic: TOPIC, chapter: '第一章 课程导学', theoryHours: 1, practiceHours: 1, weekRange: '第 1 周' };
  const design = {
    lessonMeta,
    objective: { knowledge: ['掌握能源化学课程的学习目标与考核要求', '了解电厂化学运行/化验岗的核心岗位职责'], skill: ['能梳理自身学习基础与岗位需求的匹配点'], literacy: ['树立对电厂化学岗位的职业认同感'] },
    keyPoints: ['课程学习要求与电厂化学岗位核心职责', '课程内容与岗位能力的对接逻辑'],
    difficulties: ['理解电厂化学岗位在电力生产中的核心价值'],
    methods: [{ name: '讲授法', brief: '系统讲解课程体系与岗位职责', stage: '导入/讲解' }, { name: '案例教学', brief: '以某电厂化验岗一日为例', stage: '讲解' }],
    inClass: { phases: [
      { phase: '启·导入新课', duration: '10 分钟', teacherActions: LONG('展示电厂化学岗位的一日工作影像，提问学生对岗位的认知', 3), studentActions: LONG('观看影像，分组说出印象最深的一个岗位动作', 3), designIntent: '用真实场景建立岗位认知的锚点' },
      { phase: '承·讲授新知', duration: '30 分钟', teacherActions: LONG('讲解课程体系、考核要求与岗位职责对接表', 3), studentActions: LONG('对照岗位职责表标注自己已具备与欠缺的能力', 3), designIntent: '把课程要求落到岗位能力' },
      { phase: '转·实践演练', duration: '30 分钟', teacherActions: LONG('组织学生填写个人学习规划表并巡回指导', 3), studentActions: LONG('完成个人本课程初步学习规划', 3), designIntent: '技能目标落地' },
      { phase: '合·总结提升', duration: '10 分钟', teacherActions: LONG('点评规划表并布置课后阅读', 2), studentActions: LONG('修订规划表', 2), designIntent: '收束与迁移' },
    ] },
    assessment: { weights: { process: 50, result: 30, attitude: 20 } },
  };
  process.env.YUKE_DATA_ROOT = DATA;
  const lineage = require('../src/main/services/product-lineage.service');
  const schedule = { id: scheduleArtifactId, type: 'schedule_table', content: sch.schedule || {} };
  const part = { kind: 'design-schedule', lessonNumber: 1 };
  design.generationLineage = lineage.capture({
    db: { kind: 'pg', tenant: CODE }, notebookId, lessonNumber: 1, stage: 'design', unit: design,
    references: [lineage.artifactRef(schedule, lineage.projectedInput(schedule, part), part)],
    rule: { ref: { version: 2 }, snapshot: null }, incomplete: true,
  });
  const d = await ipc('v2:saveDesign', { notebookId, design }, cookie);
  const designArtifactId = Number((d && (d.artifactId || (d.artifact && d.artifact.id))) || 0);
  if (!designArtifactId) throw new Error('saveDesign 没回 artifactId：' + JSON.stringify(d).slice(0, 200));
  await ipc('v2:confirmDesign', { notebookId, artifactId: designArtifactId }, cookie);
  // ③ 第 1 节课件 8 页（不配图）
  const titles = ['能源化学 · 课程导学', '明确学习目标', '导入岗位认知', '电厂化学岗位职责', '课程体系与岗位对接', '化验岗一日案例', '个人学习规划', '本节小结'];
  const pptPages = titles.map((t, i) => ({ pageNumber: i + 1, pageType: i === 0 ? '封面页' : (i === titles.length - 1 ? '总结页' : '内容页'), title: t, keyContent: [`化验岗每日取水样并做水质分析（${i + 1}）`, `运行岗按 GB/T 12145 监督水汽指标（${i + 1}）`, `质检员核对报表并签字归档（${i + 1}）`], summary: `${t}的一段说明文字`, imagePrompt: `${t}：教学插画，无文字`, needImage: false, _lessonNumber: 1 }));
  await ipc('v2:confirmPptStage', { notebookId, pptPages, templateKey: 'magazine_editorial', lessonContext: { lessonNumber: 1, topic: TOPIC, totalHours: 2 }, userForceAccept: true }, cookie);
  // 2026-10-01 合成图随文字作废：第 2 页先带一张合成图确认，再改标题确认（页面内存还拿着旧合成图）→ 服务器清合成图、打作废标记
  const withComp = pptPages.map((p, i) => (i === 1 ? { ...p, compositeImagePath: '/seed/comp-p2.png' } : p));
  await ipc('v2:confirmPptStage', { notebookId, pptPages: withComp, templateKey: 'magazine_editorial', lessonContext: { lessonNumber: 1, topic: TOPIC, totalHours: 2 }, userForceAccept: true }, cookie);
  await ipc('v2:confirmPptStage', { notebookId, pptPages: withComp.map((p, i) => (i === 1 ? { ...p, title: '明确本节学习目标' } : p)), templateKey: 'magazine_editorial', lessonContext: { lessonNumber: 1, topic: TOPIC, totalHours: 2 }, userForceAccept: true }, cookie);
  // ④ 第 1 节讲稿
  const finalScript = LONG('教师讲述：同学们，今天我们从电厂化学岗位说起。化验岗每天要做的第一件事是取水样，第二件事是做水质分析', 12);
  const sv = await ipc('v2:lessonSave', { notebookId, lessonMeta, content: { draftScript: finalScript, finalScript, drafts: { a: finalScript, b: '', c: '' }, selectedDraft: 'a', referenceMaterials: [], qualityMeta: { reviewSkipped: false, reviewScore: 8 } } }, cookie);
  const lessonId = Number(sv && sv.lessonId);
  if (!lessonId) throw new Error('lessonSave 没回 lessonId：' + JSON.stringify(sv).slice(0, 200));
  await ipc('v2:lessonConfirm', { notebookId, lessonId }, cookie);
  const lectureBundle = await ipc('v2:getLectureStageData', notebookId, cookie);
  if (!lectureBundle.lectureData?.artifacts?.some(a => a.id === lessonId && a.confirmed)) throw Error('工作台未读回已确认讲稿');
  return { notebookId, scheduleArtifactId, designArtifactId, lessonId };
}

async function main() {
  console.log('═══ verify-ui-seeded-v49 · 带数据页面真点门禁 ═══');
  if (!fs.existsSync(path.join(ROOT, 'dist/web/index.html'))) { console.log('  ⚠ skipped：dist/web 不存在（先 npm run build:web）。本门禁没有真跑，不算通过。'); process.exit(0); }
  let chromium, exe;
  try { exe = require(path.join(ROOT, 'src/server/browser-shim.js')).findChromium(); chromium = require('playwright-core').chromium; } catch (e) { exe = null; }
  if (!exe || !chromium) { console.log('  ⚠ skipped：本机没有 chrome/edge 或 playwright-core。本门禁没有真跑，不算通过。'); process.exit(0); }
  console.log(`  data=${DATA} port=${PORT} out=${OUT}`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({ [CODE]: { name: '种子', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false } }, null, 2));
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], { env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT), YUKE_WORKER: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = ''; child.stdout.on('data', (d) => { logs += d; }); child.stderr.on('data', (d) => { logs += d; });
  const deadline = Date.now() + 60000; let up = false;
  while (Date.now() < deadline) { try { const r = await req('GET', '/healthz'); if (r.status === 200) { up = true; break; } } catch (_) { /* wait */ } await new Promise((r) => setTimeout(r, 400)); }
  ok(up, '服务器起来了');
  if (!up) { console.log(logs.slice(-1500)); child.kill(); process.exit(1); }

  let browser;
  try {
    // ── 种课（不调 AI）──
    const login = await req('POST', '/api/login', { body: { code: CODE } });
    const cookie = cookieOf(login);
    ok(login.status === 200 && cookie, '合成老师登录');
    let seedInfo = null;
    try { seedInfo = await seed(cookie); ok(true, `种课完成：进度表 2 次课 + 第 1 节设计/课件(8 页)/讲稿 各已确认（notebook #${seedInfo.notebookId}）`); }
    catch (e) { ok(false, '种课失败：' + e.message); }
    if (!seedInfo) { child.kill(); console.log(`\n[verify-ui-seeded-v49] ${pass} 过 / ${fail} 败`); process.exit(1); }
    const nbId = seedInfo.notebookId;
    // [debug] 种子课件在库里长什么样、阶段数据包怎么看它
    try {
      const arts = await ipc('artifact:list', { notebookId: nbId }, cookie);
      const ppts = (arts || []).filter((x) => x.type === 'ppt_outline');
      console.log('    [debug] ppt_outline 数=' + ppts.length + ' meta=' + JSON.stringify((ppts[0] || {}).metadata || {}).slice(0, 220) + ' pages=' + ((ppts[0] && ppts[0].content && ((ppts[0].content.pages || ppts[0].content.pptPages) || []).length) || 0) + ' status=' + (ppts[0] && ppts[0].status) + ' confirmed=' + (ppts[0] && ppts[0].confirmed));
      const bundle = await ipc('v2:getPptStageData', nbId, cookie);
      console.log('    [debug] getPptStageData: perLessonMode=' + (bundle && bundle.pptData && bundle.pptData.perLessonMode) + ' pptPages=' + ((bundle && bundle.pptData && bundle.pptData.pptPages) || []).length + ' confirmedLessons=' + JSON.stringify(bundle && bundle.confirmedPptLessonNumbers));
    } catch (e) { console.log('    [debug] 读库失败：' + e.message); }

    // ── 真开浏览器 ──
    browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' });
    const page = await ctx.newPage();
    // Install before the first upload, not only the later text-reference tests.
    // This is a UI persistence test; it must never spend a real model request.
    await page.route(u => /\/api\/ipc\/v2(%3A|:)analyzeReference/.test(String(u)), route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ __result: { success: true, data: { digest: '合成图片风格说明（界面测试，不代表模型识别）' } } }) }));
    const errors = []; page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
    const noHScroll = async (label) => {
      const r = await page.evaluate(() => { const m = document.querySelector('[data-testid="wb-host"]'); return m ? { sw: m.scrollWidth, cw: m.clientWidth } : null; });
      ok(r && r.sw <= r.cw + 2, `${label}：结果区无横向溢出（scrollWidth ${r && r.sw} ≤ clientWidth ${r && r.cw}）`);
    };
    const shot = (name) => page.screenshot({ path: path.join(OUT, name), fullPage: false });
    const title = async () => String(await page.textContent('[data-testid="wb-title"]') || '');

    await page.goto(`${ORIGIN}${BASE}/login.html`, { waitUntil: 'domcontentloaded' });
    await page.fill('#code', CODE); await page.click('#go');
    await page.waitForURL((u) => !/login\.html/.test(String(u)), { timeout: 15000 }).catch(() => {});
    await page.goto(`${ORIGIN}${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.yk-home-hero, [data-testid="wb-root"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});
    await page.waitForSelector('.yk-wall, [data-testid="wb-root"]', { timeout: 15000 });
    if (await page.locator('[data-testid="wb-root"]').count()) { ok(true, '启动时自动进入唯一的一门课——回首页验卡片'); await page.click('.yk-back'); }
    await page.waitForSelector('.yk-wall', { timeout: 15000 });
    const cards = page.locator('.yk-card:not(.yk-card-new)');
    await page.waitForFunction(() => document.querySelectorAll('.yk-card:not(.yk-card-new)').length > 0, null, { timeout: 15000 }).catch(() => {});
    ok(await cards.count() === 1, `首页有 1 张种子课程卡片（实际 ${await cards.count()}）`);
    await cards.first().click();
    await page.waitForSelector('[data-testid="wb-root"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});

    // 左栏：按节 + 六个圆点
    await page.click('[data-testid="wb-tab-lesson"]');
    await page.waitForSelector('[data-testid="wb-lesson-1"]', { timeout: 15000 });
    ok(await page.locator('[data-testid="wb-lessons"] .wb-lesson').count() === 2, '左栏一节一行：进度表 2 次课 → 2 行');
    const dots1 = await page.locator('[data-testid="wb-lesson-1"] .wb-dot').evaluateAll((els) => els.map((e) => e.getAttribute('data-state')));
    ok(dots1.length === 6 && dots1[0] === 'done' && dots1[1] === 'done' && dots1[2] === 'done' && dots1[3] === 'none', `第 1 节六个圆点：设计/课件/讲稿已确认、测验还没有（${dots1.join(',')}）`);
    const dots2 = await page.locator('[data-testid="wb-lesson-2"] .wb-dot').evaluateAll((els) => els.map((e) => e.getAttribute('data-state')));
    ok(dots2.every((d) => d === 'none'), `第 2 节六个圆点全空（${dots2.join(',')}）`);
    ok(/第 1 节/.test(await title()), `中栏标题带节次（${(await title()).slice(0, 30)}）`);

    // 课件页签 → 总览 8 页 + 精修 16:9
    await page.click('[data-testid="wb-product-ppt"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-ppt"]')?.getAttribute('aria-selected') === 'true', null, { timeout: 15000 });
    await page.waitForTimeout(800);
    ok(await page.locator('[data-testid="wb-host"] [data-wb="batch"]:visible').count() === 0, '课件页：批量与复核面板默认藏起');
    // 批 4b：③④分区在按节工作台里强制展开、标题藏起——标题不可见就不点（可见时才是旧壳）
    { const hd = page.locator('[data-testid="wb-host"] div[role="button"]', { hasText: '单节精修' }).first(); if (await hd.count() && await hd.isVisible().catch(() => false)) { await hd.scrollIntoViewIfNeeded(); if (/展开/.test(await hd.textContent())) await hd.click(); } }
    ok(await page.locator('[data-testid="wb-host"] [data-kind="section"][data-step="4"] > [role="button"]:visible, [data-testid="wb-host"] [data-kind="divider"][data-step="3"]:visible').count() === 0, '4b：③④分区标题在按节工作台里藏起（整个结果区就是单节精修）');
    ok(await page.locator('[data-testid="wb-host"] [data-wb="lesson-picker"]:visible').count() === 0 && await page.locator('[data-testid="wb-host"] .v2-status-box:visible').count() === 0, '4b：环节自己的节次选择条与助手状态框藏起（外壳统一）');
    { const vb = page.locator('[data-testid="wb-host"] button:visible, [data-testid="wb-host"] [role="button"]:visible, [data-testid="wb-host"] span:visible', { hasText: '视觉预览' }).first(); if (await vb.count()) await vb.click({ timeout: 10000 }); }
    await page.waitForSelector('.ppt-thumb-card', { timeout: 20000 }).catch(() => {});
    const thumbs = await page.locator('.ppt-thumb-card').count();
    ok(thumbs === 8, `课件总览显示种子课件 8 页缩略图（实际 ${thumbs}）`);
    const thumbBounds = await page.locator('.ppt-thumb-card').evaluateAll(cards => cards.every(card => {
      const preview = card.querySelector('.ppt-thumb-preview'); const slide = card.querySelector('[data-testid="reference-slide"]'); const label = card.querySelector('.ppt-thumb-label');
      return preview && slide && label && slide.getBoundingClientRect().bottom <= label.getBoundingClientRect().top + 1 && !card.querySelector('details');
    }));
    ok(thumbs > 0 && thumbBounds, '缩略画面不侵入页码标题，交互式参考依据不嵌套在卡片按钮内');
    if (thumbs) {
      // 2026-10-01 合成图随文字作废：种子第 2 页改过标题、旧合成图已被服务器作废 → 缩略图显示提示条、按新文字实时排版（不铺旧合成图）
      const card2 = page.locator('.ppt-thumb-card').nth(1);
      const staleTag = card2.locator('[data-testid="ppt-composite-stale"]');
      const tagOk = (await staleTag.count()) === 1 && await staleTag.isVisible() && /文字已改，合成图将按新文字重画/.test(await staleTag.textContent());
      const oldComp = await card2.locator('img[src*="comp-p2"]').count();
      const otherTags = await page.locator('.ppt-thumb-card [data-testid="ppt-composite-stale"]').count();
      ok(tagOk && oldComp === 0 && otherTags === 1 && /明确本节学习目标/.test(await card2.textContent()), `改了标题的第 2 页缩略图显示「文字已改，合成图将按新文字重画」、不再铺旧合成图、只这一页有（提示 ${otherTags} 处 / 旧合成图 ${oldComp} 张）`);
    }
    await noHScroll('课件总览');
    if (thumbs) await page.locator('.ppt-grid').scrollIntoViewIfNeeded();
    await shot('seeded-D-ppt-overview.png');
    if (thumbs) {
      const firstThumb = page.locator('.ppt-thumb-card').first();
      const firstTitle = (await firstThumb.getAttribute('aria-label')).replace(/^放大 P\d+\s*/, '');
      await firstThumb.click();
      const gallery = page.getByRole('dialog', {name:'本页配图'});
      await gallery.waitFor({timeout:15000});
      await gallery.getByLabel('整页预览').getByRole('heading',{name:firstTitle,exact:true}).waitFor();
      // This seeded cover explicitly has needImage:false; its detail must show evidence without offering paid generation.
      ok(await gallery.getByText('查看本页依据与画面描述',{exact:true}).isVisible() && await gallery.getByRole('button',{name:'为本页加图',exact:true}).isVisible() &&
        await gallery.getByRole('button',{name:'仅生成这张配图'}).count()===0,
        '视觉预览缩略图直接打开选定页和取材依据，无需配图的页不会出现付费生图');
      await gallery.getByRole('button',{name:'关闭',exact:true}).click();
      // Page text editing remains reachable from cards/list; visual thumbnails now open image detail.
      await page.getByRole('button',{name:/信息卡片（推荐）/}).click();
      await page.getByTestId('wb-host').getByRole('button').filter({has:page.getByText(firstTitle,{exact:true})}).first().click();
      await page.waitForSelector('.ppt-editor-preview > div:first-child', { timeout: 15000 });
      await page.waitForTimeout(300);
      const box = await page.locator('.ppt-editor-preview > div:first-child').boundingBox();
      const ratio = box ? box.width / box.height : 0;
      ok(box && ratio > 1.70 && ratio < 1.86, `精修预览卡片宽高比 ≈ 16:9（实际 ${ratio.toFixed(2)}）——F106 真行为`);
      ok(await page.locator('.ppt-editor-preview [data-testid="page-reference-receipt"]').count() === 1, '逐页参考依据在单页审阅区可展开');
      await noHScroll('课件精修');
      await shot('seeded-E-ppt-editor.png');
    }
    ok(await page.locator('[data-testid="wb-confirm"]').count() === 1 && /确认/.test(await page.textContent('[data-testid="wb-confirm"]')), '底部有「确认」按钮');
    ok(await page.locator('[data-testid="wb-export"]').count() === 1, '底部有「输出 ▾」');

    // Embedded JOJO workspace uses the real app/HTTP session; no paid model call.
    {
      await page.getByTestId('wb-product-video').click();
      await page.getByTestId('micro-planner-workspace').waitFor();
      await page.locator('.mp-source-menu > summary').waitFor();
      ok((await page.locator('.mp-sources').textContent()).includes('讲稿'), 'JOJO工作台嵌入课次页面，经真实HTTP读取本节来源');
      await page.getByLabel('这次想怎么做').fill('用本节实际问题开场');
      const sendButton = page.getByRole('button', { name: '发送', exact: true });
      ok(await sendButton.isEnabled(), '老师只需发送对话即可继续（未调用AI）');
      const sendBox = await sendButton.boundingBox(), footerBox = await page.locator('.mp-footer').boundingBox();
      ok(sendBox && footerBox && sendBox.y + sendBox.height <= footerBox.y, '输入及发送位于底栏上方，底栏不遮挡对话');
      ok(await sendButton.evaluate(el => { const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===el||el.contains(hit); }), '真实工作台初始视口可直接点击发送，不需要滚到底部');
      await page.getByLabel('这次想怎么做').fill('');
      ok(await page.getByTestId('wb-chat').count() === 0 && await page.getByTestId('wb-foot').count() === 0, '微课只保留一套对话和底部操作，不再出现旧表单与确认栏');
      await page.locator('.mp-source-menu > summary').click();
      await page.locator('.mp-sources summary').last().click();
      const consoleToggle=page.getByRole('button',{name:'查看任务',exact:true});
      ok(await consoleToggle.isVisible() && !await page.getByTestId('wb-console').count(),'进入微课不占用底部任务区');
      await consoleToggle.click();
      ok(await page.getByRole('button',{name:'收起任务',exact:true}).getAttribute('aria-expanded')==='true','微课可以手动查任务');
      const taskPanel=page.getByTestId('wb-console'), bottomBefore=await taskPanel.boundingBox();
      const outer=page.getByRole('separator',{name:'课次或课程目录宽度'}), inner=page.getByRole('separator',{name:'微课助手对话宽度'});
      const drag=async (handle,dx)=>{
        const b=await handle.boundingBox(),x=b.x+b.width/2,y=b.y+b.height*0.7;
        await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y,{steps:8});await page.mouse.up();
      };
      const position=async el=>Number(await el.getAttribute('aria-valuenow'));
      const startOuter=await position(outer);
      await drag(outer,56);
      ok(Math.abs(await position(outer)-startOuter-56)<=1,'拖动课次目录可以改变其实际宽度');
      // Outer drag also resizes the nested grid. Measure only once its observer has
      // applied the initial 50% preference; geometry and ARIA then share one layout.
      await page.waitForFunction(()=>{const g=document.querySelector('.mp-columns'),h=g?.querySelector('[role="separator"]');
        return h && Number(h.getAttribute('aria-valuenow'))===Math.round((g.clientWidth-h.offsetWidth)/2);});
      const paneWidths=()=>page.evaluate(()=>['.mp-dialogue','.mp-result'].map(q=>document.querySelector(q).getBoundingClientRect().width));
      const [c1,r1]=await paneWidths();await drag(inner,-64);
      const settled=await page.waitForFunction(([a,b])=>Math.abs(document.querySelector('.mp-dialogue').getBoundingClientRect().width-a+64)<=1 && Math.abs(document.querySelector('.mp-result').getBoundingClientRect().width-b-64)<=1,[c1,r1],{timeout:3000}).then(()=>true,()=>false);
      const [c2,r2]=await paneWidths(), bottomAfter=await taskPanel.boundingBox();
      ok(settled,'拖动第二条线可缩窄对话，同时拓宽制作结果（'+[c1,r1].join('/')+' → '+[c2,r2].join('/')+'）');
      ok(['width','height','x','y'].every(k=>Math.abs(bottomAfter[k]-bottomBefore[k])<=1),'拖动两条线均不移动底部任务区，也不改变其尺寸');
      ok(await page.evaluate(()=>['navigation','dialogue'].every(k=>Number(localStorage.getItem('yuke:reading-split:v1:'+k))>0)),'浏览器记住两条分栏线的位置');
      await outer.press('Home');ok(await position(outer)===180,'键盘调整不会越过目录最小宽度');
      await outer.press('Enter');await inner.press('Enter');
      ok(await position(outer)===startOuter,'回车恢复默认阅读布局');
      await page.getByRole('button',{name:'收起任务',exact:true}).click();
      ok(/教师讲述/.test(await page.locator('.mp-sources pre').last().textContent()), '来源展开显示真实讲稿内容');
      await page.locator('.mp-source-menu > summary').click();
      await shot('seeded-JOJO-dialogue.png');
      await page.getByRole('button', { name: '批量制作与下载', exact: true }).click();
      await page.getByLabel('制作第2节候选').waitFor();
      ok(!(await page.getByLabel('制作第2节候选').isEnabled()), '缺少本节课件讲稿的课次不能入批量清单');
      await noHScroll('微课片头工作台');
      await shot('seeded-JOJO-workspace.png');
      await page.setViewportSize({ width: 768, height: 820 });
      await page.locator('.mp-columns[data-adjustable="false"]').waitFor();
      await noHScroll('窄屏微课片头工作台');
      const narrowPanes = await page.evaluate(() => {
        const dialog = document.querySelector('.mp-dialogue').getBoundingClientRect();
        const result = document.querySelector('.mp-result').getBoundingClientRect();
        return result.y >= dialog.bottom;
      });
      ok(narrowPanes, '窄屏微课对话和制作结果纵向排列');
      const narrowExport = page.getByRole('button', { name: '批量制作与下载', exact: true });
      await narrowExport.scrollIntoViewIfNeeded();
      ok(await narrowExport.evaluate(el => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }), '窄屏可达批量制作与下载');
      await shot('seeded-JOJO-narrow.png');
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    // 讲稿页签：跟着第 1 节
    await page.click('[data-testid="wb-product-lecture"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-lecture"]')?.getAttribute('aria-selected') === 'true', null, { timeout: 15000 });
    await page.waitForTimeout(1000);
    const lecText = await page.textContent('[data-testid="wb-host"]');
    ok(new RegExp(TOPIC).test(lecText || ''), '讲稿页能看到种子讲稿的节次主题');
    ok(!(await page.locator('[data-testid="wb-chat"] input').isDisabled()), '讲稿页「让 AI 改」可用');
    await noHScroll('讲稿');
    await shot('seeded-F-lecture.png');

    // 真实 HTTP + UI：重复保存/导出不能撤销确认；实质编辑必须重新确认。
    {
      const readLecture = async () => (await ipc('v2:lessonGet', { lessonId: seedInfo.lessonId }, cookie)).lesson;
      const before = await readLecture();
      await page.getByRole('button', { name: '保存修改', exact: true }).click();
      await page.getByTestId('lecture-save-status').filter({ hasText: '内容未变化' }).waitFor();
      const saved = await readLecture();
      ok(saved.confirmed === true && saved.status === 'confirmed' && saved.confirmedAt === before.confirmedAt
        && saved.updatedAt === before.updatedAt, '已确认讲稿重复保存：确认、状态、正文版本均保持不变');
      await ipc('v2:lessonExportWord', { lessonId: seedInfo.lessonId }, cookie);
      await page.click('[data-testid="wb-product-quiz"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-quiz"]')?.getAttribute('aria-selected') === 'true');
      ok(true, '保存并导出后真点测验页签：已确认讲稿仍可作为前置');
      await page.click('[data-testid="wb-product-lecture"]');
      const editor = page.getByRole('textbox', { name: '讲稿正文', exact: true });
      await editor.waitFor();
      await editor.fill(before.content.finalScript + '\n老师补充了一条课堂说明。');
      await editor.press('Tab');
      await page.getByTestId('lecture-save-status').filter({ hasText: '请审阅后确认' }).waitFor();
      const edited = await readLecture();
      ok(edited.confirmed === false && edited.status === 'draft' && !edited.confirmedAt && !edited.lockedByUser,
        '实质编辑保存：撤销确认并清理确认时间、锁定标记');
      const blocked = await req('POST', '/api/ipc/workflow%3AsetStage', { body: { args: [{ notebookId: nbId, stage: 'quiz' }] }, cookie });
      ok(blocked.json?.__result?.success === false && /lecture_final/.test(blocked.json?.__result?.error || ''), '编辑后的未确认讲稿仍被测验门禁拦截');
      const originalMeta = before.metadata;
      ok(edited.metadata.lessonNumber === originalMeta.lessonNumber && edited.content.qualityMeta.reviewScore === before.content.qualityMeta.reviewScore,
        '保存保留节次与审核来源，不抹掉旧字段');
      // 仅确认隔离测试的合成内容；不涉及任何生产课程。
      const reviewDialog = page.waitForEvent('dialog', { timeout: 10000 }).then(async (dialog) => {
        const expected = dialog.type() === 'confirm' && /未经 AI 审核/.test(dialog.message());
        if (expected) await dialog.accept();
        else await dialog.dismiss();
        return expected;
      });
      await page.getByRole('button', { name: '✓ 确认本节讲稿', exact: true }).click();
      ok(await reviewDialog, '编辑后重确认须明确接受旧审核已失效的提示');
      await page.getByRole('button', { name: '✓ 已确认本节讲稿', exact: true }).waitFor();
      const reconfirmed = await readLecture();
      ok(reconfirmed.confirmed === true && reconfirmed.status === 'confirmed', '老师重新确认后两种状态同步');
      await editor.focus(); await editor.press('Tab');
      await page.getByRole('button', { name: '保存修改', exact: true }).click();
      await page.getByTestId('lecture-save-status').filter({ hasText: '内容未变化' }).waitFor();
      await page.click('[data-testid="wb-product-quiz"]');
      await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-quiz"]')?.getAttribute('aria-selected') === 'true');
      ok((await readLecture()).confirmed === true, '重新确认→无改动失焦/保存→测验：确认不再被保存打回');
      await page.click('[data-testid="wb-product-lecture"]');
      await editor.waitFor();
    }

    // 展开批量面板（生成 ▾ → 生成全部节）
    // 2026-10-04 老师「生成全部教学设计没有反应」：当时滚在正文里，面板开在屏幕上方 3000+ 像素——先滚到底再开，面板必须进视野
    await page.evaluate(() => { const h = document.querySelector('[data-testid="wb-host"]'); if (h) h.scrollTop = h.scrollHeight; });
    await page.click('[data-testid="wb-generate"]');
    await page.waitForSelector('[data-testid="wb-gen-batch"]', { timeout: 5000 });
    ok(/生成第 1 节的.{0,4}讲稿/.test(await page.textContent('.wb-menu')), '生成菜单第一项 = 生成第 1 节的讲稿');
    await page.click('[data-testid="wb-gen-batch"]');
    await page.waitForTimeout(300);
    { const dbg = await page.evaluate(() => { const h = document.querySelector('[data-testid="wb-host"]'); return { cls: h && h.className, steps: Array.from(h ? h.querySelectorAll('[data-step]') : []).map((e) => e.getAttribute('data-step') + ':' + getComputedStyle(e).display), batch: Array.from(h ? h.querySelectorAll('[data-wb]') : []).map((e) => getComputedStyle(e).display) }; }); console.log('    [debug] 批量展开：' + JSON.stringify(dbg)); }
    await page.waitForTimeout(600);
    { const r = await page.evaluate(() => { const el = document.querySelector('[data-testid="wb-host"] [data-wb="batch"]') || document.querySelector('[data-testid="wb-host"] [data-step="1"]'); if (!el) return null; const b = el.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), vh: window.innerHeight }; });
      ok(r && r.bottom > 0 && r.top < r.vh, `「生成全部节」打开批量面板后自动滚进视野（滚在正文底部时也一样；面板 top=${r && r.top}，屏高 ${r && r.vh}）`); }
    ok(await page.locator('[data-testid="wb-host"] [data-step="1"]:visible').count() >= 1 && await page.locator('[data-testid="wb-batch-off"]').count() === 1, '选「生成全部节」→ 批量分区展开（全确认的课分区头可见、内容可折叠）');
    await page.click('[data-testid="wb-batch-off"]');
    await page.waitForTimeout(200);
    ok(await page.locator('[data-testid="wb-host"] [data-step="1"]:visible').count() === 0, '「收起批量面板」→ 又藏起来');


    // 切到第 2 节：讲稿页跟着切（新建态，节次预填 2）
    await page.click('[data-testid="wb-lesson-2"]');
    await page.waitForFunction(() => /第 2 节/.test(document.querySelector('[data-testid="wb-title"]')?.textContent || ''), null, { timeout: 10000 });
    ok(true, '点左栏第 2 节 → 中栏标题切到第 2 节');
    await page.waitForTimeout(600);
    ok(await page.locator('[data-testid="wb-host"] .v2-stage-layout[data-lesson="2"]').count() === 1, '讲稿页跟着切到第 2 节（表单节次 = 2，新建态）');
    await page.click('[data-testid="wb-lesson-1"]');
    await page.waitForFunction(() => /第 1 节/.test(document.querySelector('[data-testid="wb-title"]')?.textContent || ''), null, { timeout: 10000 });

    // 目标直达（生成 ▾ → 只要…）：上游全已有
    await page.click('[data-testid="wb-generate"]');
    await page.click('[data-testid="wb-gen-goal"]');
    await page.waitForSelector('[data-testid="v48-goal"]', { timeout: 10000 });
    await page.click('.v48-goal-card[data-goal="lecture"]');
    await page.waitForFunction(() => /课堂讲稿/.test(document.querySelector('[data-testid="v48-goal-go"]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
    const pathText = await page.textContent('[data-testid="v48-goal-path"]');
    ok(/✓ 教学进度表/.test(pathText) && /教学设计（缺 1 节）/.test(pathText), `目标=讲稿：计划按节数得对（${pathText.replace(/\s+/g, ' ').slice(0, 80)}）`);
    await shot('seeded-G-goal.png');
    await page.click('[data-testid="v48-goal"] .v2-btn-xs');
    await page.waitForSelector('[data-testid="v48-goal"]', { state: 'detached', timeout: 5000 });

    // 2026-09-30 桌面版删除第 2 批：**不刷新页面**验 SSE 推送——从页面外（同账号 HTTP，等同另一个标签页 / Worker）确认第 2 节课件，
    //   浏览器要经 /api/events 收到本课 v2:invalidate，并在不 reload 的情况下自己把左栏第 2 节课件圆点刷成「已确认」。
    //   这条链靠 index.js 的隐藏广播窗口（shim 只向带 preload 的窗口广播）；删了它，下面两条会挂（变异自测过）。
    //   注：这里验"确认课件"（走 artifactTracker）；"重新确认进度表"的实时推送在下面单独验（2026-09-30 存量缺陷已修）。
    await page.evaluate(() => {
      window.__ykInv = [];
      if (window.electronAPI && typeof window.electronAPI.onInvalidate === 'function') window.electronAPI.onInvalidate((e) => window.__ykInv.push(e));
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();   // 输入框聚焦时刷新会顺延，排除干扰
    });
    await page.click('[data-testid="wb-tab-lesson"]').catch(() => {});
    await page.waitForSelector('[data-testid="wb-lesson-2"]', { timeout: 15000 });
    const dot2 = () => page.locator('[data-testid="wb-lesson-2"] .wb-dot').evaluateAll((els) => els.map((e) => e.getAttribute('data-state')));
    const dotsLiveBefore = await dot2();
    const pages2 = ['电厂水处理基础', '水质指标', '本节小结'].map((t, i) => ({ pageNumber: i + 1, pageType: i === 0 ? '封面页' : (i === 2 ? '总结页' : '内容页'), title: t, keyContent: [`取水样与水质分析（${i + 1}）`, `按 GB/T 12145 监督水汽指标（${i + 1}）`], summary: `${t}的一段说明文字`, imagePrompt: `${t}：教学插画，无文字`, needImage: false, _lessonNumber: 2 }));
    await ipc('v2:confirmPptStage', { notebookId: nbId, pptPages: pages2, templateKey: 'magazine_editorial', lessonContext: { lessonNumber: 2, topic: '电厂水处理基础', totalHours: 2 }, userForceAccept: true }, cookie);
    const gotInv = await page.waitForFunction((id) => (window.__ykInv || []).some((e) => Number(e && e.notebookId) === Number(id)), nbId, { timeout: 10000 }).then(() => true, () => false);
    const invTypes = await page.evaluate(() => Array.from(new Set((window.__ykInv || []).map((e) => e && e.type))).join(','));
    ok(gotInv, `页面外确认第 2 节课件 → 浏览器经 SSE 收到本课 v2:invalidate（${invTypes || '无'}）`);
    const liveDone = await page.waitForFunction(() => document.querySelectorAll('[data-testid="wb-lesson-2"] .wb-dot')[1]?.getAttribute('data-state') === 'done', null, { timeout: 15000 }).then(() => true, () => false);
    const dotsLive = await dot2();
    ok(dotsLiveBefore[1] === 'none' && liveDone, `不刷新页面，下游面板自己刷新：左栏第 2 节课件圆点 ${dotsLiveBefore[1]} → ${dotsLive[1]}（期望 none → done）`);

    // 失效传播：重新确认进度表 → 第 1 节设计圆点变黄 + 问题清单出现
    // 2026-09-30 存量缺陷修复：重新确认进度表（无新解锁环节）以前不发 v2:invalidate，别的标签页里「需重看」要手动刷新才出现。
    //   现在确认类 handler 落库后恰好发一次 stage.confirmed。真点：页面外（同账号 HTTP = 另一个标签页）重新确认进度表，
    //   **不刷新页面**，左栏第 1 节教学设计圆点自己变成「需重看」。修复前这条会超时挂（变异自测：去掉 confirmSchedule 里那一行即挂）。
    await page.evaluate(() => { window.__ykInv = []; if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); });
    const dot1 = () => page.locator('[data-testid="wb-lesson-1"] .wb-dot').evaluateAll((els) => els.map((e) => e.getAttribute('data-state')));
    const dots1Before = await dot1();
    await ipc('v2:confirmSchedule', { notebookId: nbId, artifactId: seedInfo.scheduleArtifactId }, cookie);
    const gotConf = await page.waitForFunction((id) => (window.__ykInv || []).some((e) => e && Number(e.notebookId) === Number(id) && e.type === 'stage.confirmed'), nbId, { timeout: 10000 }).then(() => true, () => false);
    const invTypes2 = await page.evaluate(() => Array.from(new Set((window.__ykInv || []).map((e) => e && e.type))).join(','));
    ok(gotConf && !/stage\.unlocked/.test(invTypes2), `页面外重新确认进度表（无新解锁）→ 浏览器经 SSE 收到本课 stage.confirmed 失效事件（${invTypes2 || '无'}）`);
    const liveDirty = await page.waitForFunction(() => document.querySelectorAll('[data-testid="wb-lesson-1"] .wb-dot')[0]?.getAttribute('data-state') === 'dirty', null, { timeout: 15000 }).then(() => true, () => false);
    const dots1Live = await dot1();
    ok(dots1Before[0] !== 'dirty' && liveDirty, `不刷新页面，「需重看」自动出现：左栏第 1 节教学设计圆点 ${dots1Before[0]} → ${dots1Live[0]}（期望 → dirty）`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="wb-root"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});
    await page.click('[data-testid="wb-tab-lesson"]');
    await page.waitForSelector('[data-testid="wb-lesson-1"]', { timeout: 15000 });
    await page.waitForTimeout(600);
    const dotsAfter = await page.locator('[data-testid="wb-lesson-1"] .wb-dot').evaluateAll((els) => els.map((e) => e.getAttribute('data-state')));
    ok(dotsAfter[0] === 'dirty', `重新确认进度表后，第 1 节教学设计圆点 = 需重看（${dotsAfter.join(',')}）`);
    await page.click('[data-testid="wb-console-issues"]');
    await page.waitForTimeout(200);
    const issues = await page.locator('[data-testid="wb-issue"]').count();
    ok(issues >= 1 && /需重看|进度表/.test(await page.textContent('[data-testid="wb-console"]')), `任务台「问题」里列出需重看（${issues} 条）`);
    await page.locator('[data-testid="wb-issue"] button').first().click();
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-design"]')?.getAttribute('aria-selected') === 'true', null, { timeout: 15000 });
    ok(true, '问题条目「打开」→ 跳到该节的教学设计');
    await noHScroll('教学设计');
    await shot('seeded-H-design-dirty.png');

    // 测验页签（解锁但空）
    await page.click('[data-testid="wb-product-quiz"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-quiz"]')?.getAttribute('aria-selected') === 'true', null, { timeout: 15000 });
    await noHScroll('在线测验');
    await shot('seeded-I-quiz.png');

    // 课程标签：实施报告锁定并写明还缺几个环节；进度表可进
    await ipc('v2:confirmDesign', { notebookId: nbId, artifactId: seedInfo.designArtifactId }, cookie);
    const firstDesign = (await ipc('artifact:list', { notebookId: nbId }, cookie))
      .find(item => Number(item.id) === seedInfo.designArtifactId);
    const secondDesign = await ipc('v2:saveDesign', { notebookId: nbId, design: {
      ...firstDesign.content,
      lessonMeta: { ...firstDesign.content.lessonMeta, lessonNumber: 2, topic: '电厂水处理基础' },
    } }, cookie);
    const secondDesignId = Number(secondDesign.artifactId || secondDesign.artifact?.id);
    await ipc('v2:confirmDesign', { notebookId: nbId, artifactId: secondDesignId }, cookie);
    const beforeTiming = (await ipc('artifact:list', { notebookId: nbId }, cookie))
      .filter(item => [seedInfo.designArtifactId, secondDesignId].includes(Number(item.id)))
      .map(({id, confirmed, dirty, dirtyReason}) => ({id, confirmed, dirty, dirtyReason}));
    await page.reload();
    await page.click('[data-testid="wb-tab-course"]');
    await page.waitForSelector('[data-testid="wb-course-report"]', { timeout: 10000 });
    ok(await page.locator('[data-testid="wb-course-report"][data-locked="true"]').count() === 1 && /还缺|还没解锁/.test(await page.textContent('[data-testid="wb-course-report"]')), '课程标签：实施报告锁定并写明原因');
    await page.waitForFunction(() => /备课资料/.test(document.querySelector('[data-testid="wb-title"]')?.textContent || ''));
    await ipc('workflow:setStage', { notebookId: nbId, stage: 'design' }, cookie);
    const refreshedWorkflow = page.waitForResponse(response => /getState/i.test(response.url()) && response.request().method() === 'POST');
    await page.evaluate(() => window.dispatchEvent(new Event('yuke:confirm-rolled-back')));
    await (await refreshedWorkflow).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    ok(await page.getByTestId('wb-tab-course').getAttribute('aria-selected') === 'true', '后台刷新返回教学设计时，当前标签仍留在备课空间');
    await page.click('[data-testid="wb-course-schedule"]');
    await page.waitForFunction(() => /教学进度表/.test(document.querySelector('[data-testid="wb-title"]')?.textContent || ''), null, { timeout: 15000 });
    ok(true, '课程 → 教学进度表可进');
    await page.getByRole('button', { name: '✏ 编辑', exact: true }).click();
    const minutesInput = page.getByRole('textbox', { name: '第 2 节实际分钟数', exact: true });
    await minutesInput.click();
    await minutesInput.pressSequentially('120');
    await minutesInput.blur();
    await page.waitForFunction(() => document.querySelector('input[aria-label="第 2 节实际分钟数"]')?.value === '120');
    const confirmation = page.waitForResponse(r => /confirmSchedule/i.test(r.url()) && r.request().method() === 'POST');
    const savedDurationResponse = page.waitForResponse(r => /saveSchedule/i.test(r.url()) && r.request().method() === 'POST');
    await page.locator('.v2-panel-head').getByRole('button', { name: '💾 保存并确认', exact: true }).click();
    await page.getByText(/进度表已保存/).first().waitFor();
    const durationResponse = await savedDurationResponse;
    console.log('duration request:', JSON.stringify(durationResponse.request().postDataJSON()?.args?.[0]?.schedule?.schedule?.map(r => [r.session, r.durationMinutes])));
    const savedDuration = await durationResponse.json();
    await (await confirmation).finished();
    const afterTiming = await ipc('artifact:list', { notebookId: nbId }, cookie);
    const firstAfter = afterTiming.find(item => Number(item.id) === seedInfo.designArtifactId);
    const secondAfter = afterTiming.find(item => Number(item.id) === secondDesignId);
    if (!(firstAfter?.confirmed === true && !firstAfter.dirty && secondAfter?.dirty === true)) {
      console.log('duration invalidation:', JSON.stringify({ beforeTiming,
        afterTiming: [firstAfter, secondAfter].filter(Boolean).map(({id, confirmed, dirty, dirtyReason}) => ({id, confirmed, dirty, dirtyReason})) }));
    }
    ok(firstAfter?.confirmed === true && !firstAfter.dirty && secondAfter?.dirty === true,
      '只改第 2 节实际分钟数，保留第 1 节设计确认并标记第 2 节设计待复核');
    console.log('duration save readback:', JSON.stringify(savedDuration.__result?.data?.schedule?.schedule?.map(r => [r.session, r.durationMinutes])));
    await page.reload();
    await page.getByTestId('wb-tab-course').click();
    await page.getByTestId('wb-course-schedule').click();
    await page.getByRole('button', { name: '✏ 编辑', exact: true }).click();
    const duration = await page.getByRole('textbox', { name: '第 2 节实际分钟数', exact: true }).inputValue();
    const otherDuration = await page.getByRole('textbox', { name: '第 1 节实际分钟数', exact: true }).inputValue();
    console.log('duration reload:', JSON.stringify([duration, otherDuration]));
    ok(duration === '120' && otherDuration === '', '进度表实际分钟数保存后重载，仅第 2 节采用 120 分钟');
    await shot('seeded-J-schedule-duration.png');
    // The previous section deliberately invalidated upstream designs. Restore
    // this synthetic prerequisite before testing reference editing after reload.
    await ipc('v2:confirmDesign', { notebookId: nbId, artifactId: seedInfo.designArtifactId }, cookie);
    await page.click('[data-testid="wb-course-material"]');
    await page.getByRole('button', { name: '4 查看变化', exact: true }).click();
    const archivedLibrary = await ipc('v2:listCourseLibrary', { notebookId: nbId }, cookie);
    const archivedWord = archivedLibrary.stages.flatMap(stage => stage.files)
      .find(file => file.archived && /\.docx$/i.test(file.name));
    assert(archivedWord, '种子课程应有真实归档的 Word 文件，不能用上传素材替代下载验收');
    // Select the actual archived Word by its displayed filename, not shelf order:
    // uploaded Markdown sources can legitimately precede the exported document.
    const escapedWordName = archivedWord.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const archiveRow = page.locator('span[title]').filter({ hasText: new RegExp(`^${escapedWordName}$`) }).locator('..');
    const archiveDownload = archiveRow.getByTestId('lib-open');
    await archiveDownload.waitFor({ state: 'visible' });
    const [archive] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      archiveDownload.click(),
    ]);
    const downloaded = fs.readFileSync(await archive.path());
    ok(archive.suggestedFilename() === archivedWord.name && downloaded.subarray(0, 2).toString() === 'PK',
      '教师从课程库真实下载 Word，返回完整文件容器');
    const receiptDeadline = Date.now() + 5000;
    let receipt;
    while (!receipt && Date.now() < receiptDeadline) {
      const library = await ipc('v2:listCourseLibrary', { notebookId: nbId }, cookie);
      receipt = library.stages.flatMap(stage => stage.files)
        .find(file => file.name === archive.suggestedFilename())?.lastSentAt;
      if (!receipt) await new Promise(resolve => setTimeout(resolve, 150));
    }
    ok(Number.isFinite(Date.parse(receipt)), '同一次浏览器下载在课程库接口回读发送回执');
    // 2026-09-08 老师选①：课件参考是课程级 → 课程栏「课件参考」只显示参考借鉴区；节级课件页签不再显示它
    await page.click('[data-testid="wb-course-pptRefs"]');
    await page.waitForFunction(() => /课件参考/.test(document.querySelector('[data-testid="wb-title"]')?.textContent || ''), null, { timeout: 15000 });
    await page.waitForSelector('[data-testid="ppt-refs-only"]', { timeout: 15000 });
    ok(/参考借鉴/.test(await page.textContent('[data-testid="ppt-refs-only"]')) && await page.locator('[data-wb="batch"]').count() === 0, '课程 → 课件参考：只显示参考借鉴区（整门课共用），没有批量面板');
    ok(/整门课共用/.test(await page.textContent('[data-testid="wb-foot"]')), '底部说明：参考整门课共用，生成每一节课件时自动注入');
    await shot('seeded-K-pptrefs.png');
    // 2026-09-08 老师「上传配图没有反应」：配图风格页签真传一张图 → 条目立刻出现（解读在后台，失败也要看得见）
    await page.click('[data-testid="ppt-reftab-imageStyle"]');
    await page.waitForSelector('[data-testid="ppt-imageref-input"]', { state: 'attached', timeout: 10000 });   // 隐藏的 file input：只等挂上
    const png1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await page.setInputFiles('[data-testid="ppt-imageref-input"]', { name: 'tiny-ref.png', mimeType: 'image/png', buffer: png1x1 });
    await page.waitForFunction(() => /tiny-ref\.png/.test(document.querySelector('[data-testid="ppt-refs-only"]')?.textContent || ''), null, { timeout: 15000 });
    ok(true, '配图风格：选完图条目立刻出现在列表里（不再"没反应"）');
    await shot('seeded-K2-imageref.png');
    // 2026-09-08 参考一变就落库：刷新后课件参考还在（此前只确认参考不生成课件 → 刷新即丢）
    await page.waitForTimeout(800);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="wb-root"]', { timeout: 30000 });
    await page.click('[data-testid="wb-tab-course"]');
    await page.click('[data-testid="wb-course-pptRefs"]');
    await page.waitForSelector('[data-testid="ppt-refs-only"]', { timeout: 15000 });
    await page.click('[data-testid="ppt-reftab-imageStyle"]');
    await page.waitForFunction(() => /tiny-ref\.png/.test(document.querySelector('[data-testid="ppt-refs-only"]')?.textContent || ''), null, { timeout: 15000 });
    ok(true, '刷新后课件参考还在（参考清单一变就单独落库，不再依赖课件保存）');
    // ── 2026-09-30 老师线上反馈：池内素材想当内容素材却成了风格参考、没法改用途、两页签只能选一次、横幅「未命名」 ──
    //   种三份池素材（打「学样式」/ 未打标签 / 学样式+举例子），解读用路由桩（不调 AI），全程真点 + elementFromPoint 命中
    {
      const mat = (id, fileName, tags) => { const text = LONG(`${fileName} 的课程正文：Agent 拆解与评测驱动开发`, 6); return { id, fileName, relPath: '', kind: '其他', tags, autoTagged: false, text, chars: text.length, uploadedAt: new Date().toISOString() }; };
      await ipc('v2:savePptReferences', { notebookId: nbId, externalReferences: [] }, cookie);
      await ipc('v2:saveCourseMaterials', { notebookId: nbId, materials: [mat('m_ui_style', '样式范例.md', ['style']), mat('m_ui_plain', '01-how-we-claude-code.md', []), mat('m_ui_both', '双用途.md', ['style', 'example'])] }, cookie);
      const analyzeMatch = (u) => /\/api\/ipc\/v2(%3A|:)analyzeReference/.test(String(u));
      await page.route(analyzeMatch, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ __result: { success: true, data: { digest: '（门禁桩解读）这份素材可引用的要点：Agent 拆解、评测驱动。', structured: { courseTheme: require('./deploy/fixtures/nightly-ppt-references.json')[0].courseTheme } } } }) }));
      const realClick = async (loc, label) => {
        await loc.scrollIntoViewIfNeeded();
        const b = await loc.boundingBox();
        const x = b.x + b.width / 2; const y = b.y + b.height / 2;
        const hit = await loc.evaluate((el, p) => { const h = document.elementFromPoint(p.x, p.y); return !!h && (h === el || el.contains(h)); }, { x, y });
        ok(hit, `${label}：elementFromPoint 命中按钮本身（没被遮挡）`);
        await page.mouse.click(x, y);
      };
      const tabText = async (t) => String(await page.textContent(`[data-testid="ppt-reftab-${t}"]`) || '');
      const waitTab = (t, re) => page.waitForFunction(([tt, src]) => new RegExp(src).test(document.querySelector(`[data-testid="ppt-reftab-${tt}"]`)?.textContent || ''), [t, re.source], { timeout: 15000 });
      const poolRow = (name) => page.locator('[data-testid="ppt-pool-row"]').filter({ hasText: name });
      const confirmBtn = page.getByRole('button', { name: '✓ 确认为正式参考' });
      const useAndConfirm = async (name, label) => {
        await realClick(poolRow(name).locator('[data-testid="ppt-pool-use"]'), `${label}「选用」`);
        await confirmBtn.waitFor({ state: 'visible', timeout: 15000 });
        if (label.startsWith('风格页签')) {
          const editor = page.locator('[data-testid="reference-theme-editor"]');
          await editor.getByLabel('强调色 #RRGGBB', { exact: true }).fill('#B87939');
          await editor.getByLabel('图文排列方式', { exact: true }).selectOption('stacked');
          await page.getByText('记录原文依据', { exact: true }).click();
          await page.getByLabel('原文件及页码或段落').fill('第 2 页');
          await page.getByLabel('原文摘录或图像特征').fill('深底与暖色标题');
          ok(/尚无页面视觉分析/.test(await editor.textContent()), '文字参考明确提示未看页面，允许老师手动核对主题');
        }
        await realClick(confirmBtn, `${label}「确认为正式参考」`);
      };
      const gateCounts = async (want) => {
        let last = null;
        for (let k = 0; k < 20; k += 1) { last = await ipc('v2:pptReferenceGate', { notebookId: nbId }, cookie); if (last && last.counts && Object.keys(want).every((key) => last.counts[key] === want[key])) return last; await page.waitForTimeout(300); }
        return last;
      };
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="wb-root"]', { timeout: 30000 });
      await page.click('[data-testid="wb-tab-course"]');
      await page.click('[data-testid="wb-course-pptRefs"]');
      await page.waitForSelector('[data-testid="ppt-refs-only"]', { timeout: 15000 });
      await page.click('[data-testid="ppt-reftab-style"]');
      await page.waitForSelector('[data-testid="ppt-pool-candidates"]', { timeout: 15000 });
      const styleRows = await page.locator('[data-testid="ppt-pool-row"]').allTextContents();
      ok(styleRows.length === 2 && styleRows.some((t) => /样式范例\.md/.test(t) && /用途：学样式/.test(t)) && styleRows.some((t) => /双用途\.md/.test(t)) && !styleRows.some((t) => /01-how-we-claude-code/.test(t)),
        `风格页签候选只列标了「学样式」的（2 份，行内显示当前用途），未打标签的不列（实际：${styleRows.map((t) => t.split(' ')[1] || t).join('、')}）`);
      // ① 风格页签选用 → 确认 → 改为内容素材
      await useAndConfirm('样式范例.md', '风格页签·样式范例.md');
      await waitTab('style', /已确认 1/);
      ok(/已确认 1/.test(await tabText('style')) && /已确认 0/.test(await tabText('content')), '风格页签选用并确认：风格参考 已确认 1、内容素材 已确认 0');
      const g0 = await gateCounts({ style: 1, content: 0 });
      ok(g0 && g0.counts.style === 1 && g0.counts.content === 0, '服务器闸门计数：风格 1 / 内容 0');
      const savedThemeBundle = await ipc('v2:getPptStageData', nbId, cookie);
      const savedThemeRef = savedThemeBundle?.pptData?.externalReferences?.find(r => r.purpose === 'style' && r.confirmed);
      ok(savedThemeRef?.courseTheme?.accentColor === '#B87939' && savedThemeRef?.courseTheme?.contentLayout === 'stacked', '老师手动改金色和上下排列，确认后服务器回读一致');
      const card = page.locator('[data-testid="ppt-ref-card"]').filter({ hasText: '样式范例.md' });
      await realClick(card.locator('[data-testid="ppt-ref-purpose-to-content"]'), '参考列表「改为：内容素材」');
      await waitTab('content', /已确认 1/);
      ok(/已确认 0/.test(await tabText('style')) && /已确认 1/.test(await tabText('content')), '改为内容素材后：风格参考 已确认 0（-1）、内容素材 已确认 1（+1）——已确认的改用途仍是已确认');
      ok(/改为内容素材（仍是已确认/.test(await page.textContent('[data-testid="ppt-ref-purpose-note"]')), '状态行提示改了用途且仍是已确认');
      const g1 = await gateCounts({ style: 0, content: 1 });
      ok(g1 && g1.counts.style === 0 && g1.counts.content === 1 && g1.ok === false && (g1.missing || []).includes('style'), '服务器闸门随之更新：计数 风格 0 / 内容 1，结论改为缺风格参考');
      await shot('seeded-L-ref-purpose.png');
      // ② 内容页签：未打标签的素材可见（排后面、标「未标用途」）；选用时待确认横幅显示文件名
      await page.click('[data-testid="ppt-reftab-content"]');
      await page.waitForSelector('[data-testid="ppt-pool-candidates"]', { timeout: 15000 });
      const contentRows = await page.locator('[data-testid="ppt-pool-row"]').allTextContents();
      const untaggedRow = poolRow('01-how-we-claude-code.md');
      ok(await untaggedRow.count() === 1 && await untaggedRow.getAttribute('data-untagged') === 'true' && /未标用途/.test(await untaggedRow.textContent()) && /01-how-we-claude-code/.test(contentRows[contentRows.length - 1] || ''),
        '内容页签候选里未打标签的素材可见，排在最后并标「未标用途」');
      ok(!contentRows.some((t) => /样式范例\.md/.test(t)) && contentRows.some((t) => /双用途\.md/.test(t) && /用途：学样式 \/ 举例子/.test(t)), '内容页签：只标「学样式」的不列；学样式+举例子的列出并显示两个标签');
      await realClick(untaggedRow.locator('[data-testid="ppt-pool-use"]'), '内容页签·未标用途素材「选用」');
      await page.waitForFunction(() => /01-how-we-claude-code\.md/.test(document.querySelector('[data-testid="ppt-refs-pending"]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
      const pend = String(await page.locator('[data-testid="ppt-refs-pending"]').textContent().catch(() => '') || '');
      ok(/待确认：.*01-how-we-claude-code\.md/.test(pend) && !/未命名/.test(pend), `待确认横幅显示文件名，不再是「未命名」（实际：${pend.slice(pend.indexOf('待确认：'), pend.indexOf('待确认：') + 40)}）`);
      await confirmBtn.waitFor({ state: 'visible', timeout: 15000 });
      await realClick(confirmBtn, '内容页签·未标用途素材「确认为正式参考」');
      await waitTab('content', /已确认 2/);
      ok(/已确认 2/.test(await tabText('content')), '未标用途素材作内容素材选用并确认：内容素材 已确认 2');
      // ③ 同一份素材两页签各选一次都生效（已选用按用途判）
      await page.click('[data-testid="ppt-reftab-style"]');
      await page.waitForSelector('[data-testid="ppt-pool-candidates"]', { timeout: 15000 });
      await useAndConfirm('双用途.md', '风格页签·双用途.md');
      await waitTab('style', /已确认 1/);
      await page.click('[data-testid="ppt-reftab-content"]');
      await page.waitForSelector('[data-testid="ppt-pool-candidates"]', { timeout: 15000 });
      const bothRow = poolRow('双用途.md');
      ok(await bothRow.locator('[data-testid="ppt-pool-use"]').count() === 1 && /已作风格参考/.test(await bothRow.textContent()), '风格页签选过的「双用途.md」在内容页签仍可选用（标注已作风格参考，不再一律「✓ 已选用」）');
      await useAndConfirm('双用途.md', '内容页签·双用途.md');
      await waitTab('content', /已确认 3/);
      ok(/✓ 已选用/.test(await poolRow('双用途.md').textContent()), '内容页签选用后该行变「✓ 已选用」');
      await page.click('[data-testid="ppt-reftab-style"]');
      await page.waitForSelector('[data-testid="ppt-pool-candidates"]', { timeout: 15000 });
      ok(/✓ 已选用/.test(await poolRow('双用途.md').textContent()) && /已确认 1/.test(await tabText('style')), '风格页签那一次仍在（✓ 已选用、风格参考 已确认 1）——同一份素材两个用途各一条');
      const g2 = await gateCounts({ style: 1, content: 3 });
      ok(g2 && g2.counts.style === 1 && g2.counts.content === 3, '服务器闸门计数：风格 1 / 内容 3（刷新前已落库）');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="wb-root"]', { timeout: 30000 });
      await page.click('[data-testid="wb-tab-course"]');
      await page.click('[data-testid="wb-course-pptRefs"]');
      await page.waitForSelector('[data-testid="ppt-refs-only"]', { timeout: 15000 });
      await waitTab('content', /已确认 3/).catch(() => {});
      ok(/已确认 3/.test(await tabText('content')) && /已确认 1/.test(await tabText('style')), '刷新后用途与计数照旧（改用途经参考清单同一条保存路径落库）');
      await page.click('[data-testid="ppt-reftab-style"]');
      const editConfirmed = page.getByRole('button', { name: '✎ 重新编辑' });
      await editConfirmed.click();
      const evidenceLocator = page.getByLabel('原文件及页码或段落');
      const evidenceExcerpt = page.getByLabel('原文摘录或图像特征');
      if (!(await evidenceLocator.isVisible())) await page.getByText('记录原文依据', { exact: true }).click();
      ok(await evidenceLocator.inputValue() === '第 2 页' && await evidenceExcerpt.inputValue() === '深底与暖色标题',
        '正式参考的原文依据在刷新后完整回读');
      await evidenceLocator.fill('未保存的页码');
      await page.getByRole('button', { name: '✕ 放弃编辑' }).click();
      await waitTab('style', /已确认 1/);
      await editConfirmed.click();
      if (!(await evidenceLocator.isVisible())) await page.getByText('记录原文依据', { exact: true }).click();
      ok(await evidenceLocator.inputValue() === '第 2 页' && /已确认 1/.test(await tabText('style')),
        '放弃编辑保留原始原文依据及确认状态');
      await page.getByRole('button', { name: '✕ 放弃编辑' }).click();
      await page.unroute(analyzeMatch).catch(() => {});
    }
    // ── 2026-10-01 老师线上缺陷（封面画出「驭课」「cwc workshops」）之锚点保存校验：真点「锚点编辑区粘贴含品牌词条目 → 保存 → 显示被拒原因」 ──
    //   存量：先存一条合格锚点「示范工位」，再把学校改名成「示范工位」——它就成了"库里已有、含学校名"的存量条目（不静默删，标黄）
    {
      const vwClick = async (loc, label) => {
        await loc.scrollIntoViewIfNeeded();
        const b = await loc.boundingBox();
        const x = b.x + Math.min(b.width / 2, 120); const y = b.y + Math.min(b.height / 2, 20);
        const hit = await loc.evaluate((el, p) => { const h = document.elementFromPoint(p.x, p.y); return !!h && (h === el || el.contains(h)); }, { x, y });
        ok(hit, `${label}：elementFromPoint 命中目标本身（没被遮挡）`);
        await page.mouse.click(x, y);
      };
      await ipc('v2:saveVisualWorld', { notebookId: nbId, anchors: [{ term: '示范工位', kind: '场景' }], mode: 'auto' }, cookie);
      await ipc('notebook:update', { id: nbId, data: { school: '示范工位' } }, cookie);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="wb-root"]', { timeout: 30000 });
      await page.click('[data-testid="wb-tab-course"]');
      await page.click('[data-testid="wb-course-pptRefs"]');
      await page.waitForSelector('[data-testid="visual-world-panel"]', { timeout: 15000 });
      await page.waitForSelector('[data-testid="visual-world-flagged"]', { timeout: 15000 }).catch(() => {});
      const flag0 = String(await page.locator('[data-testid="visual-world-flagged"]').textContent().catch(() => '') || '');
      ok(/示范工位/.test(flag0) && /名字\/文字不要写进去/.test(flag0), `锚点编辑区：库里已有的含学校名条目「示范工位」标黄提示改名（没被删）（实际：${flag0.slice(0, 60)}）`);
      const ta = page.locator('[data-testid="visual-world-text"]');
      await vwClick(ta, '锚点编辑区文本框');
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\n驭课方块吉祥物｜实物\ncwc 工作台｜工具\n深蓝方块小机器人｜实物');
      await vwClick(page.locator('[data-testid="visual-world-save"]'), '「💾 保存锚点库」');
      await page.waitForSelector('[data-testid="visual-world-rejected"]', { timeout: 15000 }).catch(() => {});
      const rej = String(await page.locator('[data-testid="visual-world-rejected"]').textContent().catch(() => '') || '');
      const rejItems = await page.locator('[data-testid="visual-world-rejected-item"]').allTextContents();
      ok(/锚点只写画面里的东西，名字\/文字不要写进去/.test(rej) && rejItems.length === 2 && /^✗ 「驭课方块吉祥物」含名字「驭课」/.test(rejItems[0]) && /^✗ 「cwc 工作台」含英文「cwc」/.test(rejItems[1]), `保存后被拒条目与原因显示在锚点编辑区（${rejItems.map((t) => t.replace(/^✗ /, '').slice(0, 24)).join(' / ')}）`);
      ok(/保存失败|原库保留/.test(String(await page.textContent('[data-testid="visual-world-tip"]') || '')), '状态行说明校验失败，本次未保存');
      const wfNow = await ipc('workflow:getState', nbId, cookie);
      const termsNow = ((wfNow && wfNow.visualWorld && wfNow.visualWorld.anchors) || []).map((a) => a.term);
      ok(!termsNow.includes('深蓝方块小机器人') && termsNow.includes('示范工位') && !termsNow.includes('驭课方块吉祥物') && !termsNow.includes('cwc 工作台'), `服务器库：整次拒绝、原库保持不变（${termsNow.join('、')}）`);
      const taText = await ta.inputValue();
      ok(/深蓝方块小机器人/.test(taText) && /驭课方块吉祥物/.test(taText) && /示范工位/.test(String(await page.locator('[data-testid="visual-world-flagged"]').textContent().catch(() => '') || '')), '保存失败保留完整编辑草稿和错误项，供老师修正');
      await shot('seeded-M-anchor-reject.png');
      await ipc('notebook:update', { id: nbId, data: { school: '真点测试校' } }, cookie);
    }
    await page.click('[data-testid="wb-tab-lesson"]');
    await page.click('[data-testid="wb-product-ppt"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="wb-product-ppt"]')?.getAttribute('aria-selected') === 'true', null, { timeout: 15000 });
    await page.waitForTimeout(300);
    ok(await page.locator('[data-testid="ppt-refs-only"]').count() === 0 && !/参考借鉴（推荐先用/.test(await page.textContent('[data-testid="wb-host"]')), '课次 → 课件：节级页签里不再出现课程级的参考借鉴区');

    await require('./ui-revision-check')({ page, ipc, cookie, notebookId: nbId, ok, shot });
    await page.getByTestId('wb-course-review').click();
    const sourceDialog = page.getByRole('dialog', { name: '变更与验收', exact: true });
    const designDetails = sourceDialog.locator('summary').filter({ hasText: '教学设计依据' }).first();
    await designDetails.click();
    const designBasis = await designDetails.locator('..').innerText();
    ok(designBasis.includes('教学进度表') && designBasis.includes('校本规则 · v2'),
      '教师可在教学设计依据中看到进度表与规则版本');
    await shot('seed-design-lineage.png');
    const sourceDetails = sourceDialog.locator('summary').filter({ hasText: '页面与题目依据' }).first();
    await sourceDetails.click();
    const expanded = sourceDetails.locator('..');
    const firstPage = expanded.getByRole('listitem').filter({ hasText: /第1页\s*·/ });
    ok(await expanded.getAttribute('open') !== null && (await firstPage.allTextContents()).some(text => /第1页\s*·\s*缺少完整来源记录/.test(text)),
      '教师工作台展开旧课件逐页依据，明确提示缺少可核验记录');
    await shot('seed-product-lineage-legacy.png');
    await page.keyboard.press('Escape');
    ok(errors.length === 0, `全程无未捕获 JS 错误${errors.length ? '（' + errors.slice(0, 3).join(' | ') + '）' : ''}`);
    await ctx.close();
  } catch (e) {
    fail++;
    console.log('  ✗ 门禁自身异常：' + (e && e.message || e));
    const failedPage = browser?.contexts()[0]?.pages()[0];
    if (failedPage) {
      await failedPage.screenshot({ path: path.join(OUT, 'failure.png'), fullPage: true }).catch(() => {});
      console.log('[failure UI]', await failedPage.locator('[data-testid="wb-title"], [data-testid="wb-course-pptRefs"], .yk-splash').allTextContents().catch(() => []));
    }
    console.log(logs.slice(-1500));
  } finally {
    if (browser) await browser.close().catch(() => {});
    child.kill();
  }
  console.log(`\n[verify-ui-seeded-v49] ${pass} 过 / ${fail} 败 · 截图：${OUT}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
