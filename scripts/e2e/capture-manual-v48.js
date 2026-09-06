#!/usr/bin/env node
/**
 * capture-manual-v48.js — 给安装手册 / 讲解稿重拍界面截图（v4.8.0 三栏归位 · 2026-09-07）
 *
 * 不是门禁，是拍照机：与 verify-ui-seeded-v48 同一套"不调 AI 种课 → 真开浏览器"，
 * 课程名 / 学校 / 邀请码全是合成的（能源化学 · 示范职业学院 · YK-DEMO01），不含任何真实账号与服务器路径（F95 纪律）。
 *
 * 用法：node scripts/e2e/capture-manual-v48.js [--out dist/anzhuang/img]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const OUT = (() => { const i = process.argv.indexOf('--out'); return path.resolve(ROOT, i > 0 ? process.argv[i + 1] : 'dist/anzhuang/img'); })();
const PORT = 9700 + Math.floor(Math.random() * 200);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-manual-shots-'));
const BASE = '/yuke';
const CODE = 'YK-DEMO01';

function req(method, p, { body, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: BASE + p, method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let buf = ''; res.on('data', (d) => { buf += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(buf.replace(/^\s+/, '')); } catch (_) { /* */ } resolve({ status: res.statusCode, headers: res.headers, json, text: buf }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const cookieOf = (res) => (res.headers['set-cookie'] || []).map((s) => s.split(';')[0]).join('; ');
async function ipc(channel, arg, cookie) {
  const r = await req('POST', `/api/ipc/${encodeURIComponent(channel)}`, { body: { args: [arg] }, cookie });
  const res = r.json && r.json.__result;
  if (!res || !res.success) throw new Error(`${channel} 失败：${(res && res.error) || ('HTTP ' + r.status)}`);
  return res.data;
}
const LONG = (s, n) => Array.from({ length: n }, (_, i) => `${s}（第 ${i + 1} 段）`).join('。') + '。';

async function seed(cookie) {
  const nb = await ipc('notebook:create', { name: '能源化学', totalHours: 8, hoursPerSession: 2, minutesPerHour: 45, theoryHours: 4, practiceHours: 4, school: '示范职业学院', className: '25级应用化工1班', grade: '25级应用化工', courseCode: 'NYHX-2026', textbook: '《能源化学基础》' }, cookie);
  const notebookId = Number(nb.id);
  const rows = [
    { week: 1, session: 1, content: '课程导学与电厂化学岗位认知', hours: 2, chapter: '1', chapterTitle: '第一章 课程导学' },
    { week: 2, session: 2, content: '电厂水处理基础与水质指标', hours: 2, chapter: '2', chapterTitle: '第二章 电厂水处理' },
    { week: 3, session: 3, content: '锅炉水汽监督与化学清洗', hours: 2, chapter: '2', chapterTitle: '第二章 电厂水处理' },
    { week: 4, session: 4, content: '烟气脱硫脱硝与化验岗位实务', hours: 2, chapter: '3', chapterTitle: '第三章 环保与化验' },
  ];
  const sch = await ipc('v2:saveSchedule', { notebookId, schedule: { header: { totalHours: 8, hoursPerSession: 2, courseName: '能源化学' }, schedule: rows } }, cookie);
  await ipc('v2:confirmSchedule', { notebookId, artifactId: Number(sch.artifactId) }, cookie);
  const TOPIC = rows[0].content;
  const lessonMeta = { lessonNumber: 1, topic: TOPIC, chapter: '第一章 课程导学', theoryHours: 1, practiceHours: 1, weekRange: '第 1 周' };
  const design = {
    lessonMeta,
    objective: { knowledge: ['掌握能源化学课程的学习目标与考核要求', '了解电厂化学运行/化验岗的核心岗位职责', '熟悉课程对接的电力行业相关标准要求'], skill: ['能梳理自身学习基础与岗位需求的匹配点', '能制定个人本课程初步学习规划'], literacy: ['树立对电厂化学岗位的职业认同感', '养成电力行业严谨规范的职业意识'] },
    keyPoints: ['课程学习要求与电厂化学岗位核心职责', '课程内容与岗位能力的对接逻辑'],
    difficulties: ['理解电厂化学岗位在电力生产中的核心价值', '结合岗位需求制定可落地的个人学习规划'],
    methods: [{ name: '讲授法', brief: '系统讲解课程体系与岗位职责', stage: '导入/讲解' }, { name: '案例教学', brief: '以某电厂化验岗一日为例', stage: '讲解' }, { name: '任务驱动', brief: '填写个人学习规划表', stage: '实践' }],
    inClass: { phases: [
      { phase: '启·导入新课', duration: '10 分钟', teacherActions: LONG('展示电厂化学岗位的一日工作影像，提问学生对岗位的认知', 3), studentActions: LONG('观看影像，分组说出印象最深的一个岗位动作', 3), designIntent: '用真实场景建立岗位认知的锚点' },
      { phase: '承·讲授新知', duration: '30 分钟', teacherActions: LONG('讲解课程体系、考核要求与岗位职责对接表', 3), studentActions: LONG('对照岗位职责表标注自己已具备与欠缺的能力', 3), designIntent: '把课程要求落到岗位能力' },
      { phase: '转·实践演练', duration: '30 分钟', teacherActions: LONG('组织学生填写个人学习规划表并巡回指导', 3), studentActions: LONG('完成个人本课程初步学习规划', 3), designIntent: '技能目标落地' },
      { phase: '合·总结提升', duration: '10 分钟', teacherActions: LONG('点评规划表并布置课后阅读', 2), studentActions: LONG('修订规划表', 2), designIntent: '收束与迁移' },
    ] },
    assessment: { weights: { process: 50, result: 30, attitude: 20 } },
  };
  const d = await ipc('v2:saveDesign', { notebookId, design }, cookie);
  await ipc('v2:confirmDesign', { notebookId, artifactId: Number(d.artifactId) }, cookie);
  const titles = ['能源化学 · 课程导学', '明确学习目标', '导入岗位认知', '电厂化学岗位职责', '课程体系与岗位对接', '化验岗一日案例', '个人学习规划', '本节小结'];
  const pptPages = titles.map((t, i) => ({ pageNumber: i + 1, pageType: i === 0 ? '封面页' : (i === titles.length - 1 ? '总结页' : '内容页'), title: t, keyContent: [`化验岗每日取水样并做水质分析（${i + 1}）`, `运行岗按 GB/T 12145 监督水汽指标（${i + 1}）`, `质检员核对报表并签字归档（${i + 1}）`], summary: `${t}的一段说明文字`, imagePrompt: `${t}：教学插画，无文字`, needImage: false, _lessonNumber: 1 }));
  await ipc('v2:confirmPptStage', { notebookId, pptPages, templateKey: 'magazine_editorial', lessonContext: { lessonNumber: 1, topic: TOPIC, totalHours: 2 }, userForceAccept: true }, cookie);
  const finalScript = LONG('教师讲述：同学们，今天我们从电厂化学岗位说起。化验岗每天要做的第一件事是取水样，第二件事是做水质分析', 12);
  const sv = await ipc('v2:lessonSave', { notebookId, lessonMeta, content: { draftScript: finalScript, finalScript, drafts: { a: finalScript, b: '', c: '' }, selectedDraft: 'a', referenceMaterials: [], qualityMeta: { reviewSkipped: false, reviewScore: 8 } } }, cookie);
  await ipc('v2:lessonConfirm', { notebookId, lessonId: Number(sv.lessonId) }, cookie);
  return notebookId;
}

async function main() {
  const exe = require(path.join(ROOT, 'src/server/browser-shim.js')).findChromium();
  const { chromium } = require('playwright-core');
  if (!exe) throw new Error('本机没有 chrome/edge');
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({ [CODE]: { name: '示范老师', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false } }, null, 2));
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], { env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  const deadline = Date.now() + 60000; let up = false;
  while (Date.now() < deadline) { try { const r = await req('GET', '/healthz'); if (r.status === 200) { up = true; break; } } catch (_) { /* */ } await new Promise((r) => setTimeout(r, 400)); }
  if (!up) { child.kill(); throw new Error('服务器没起来'); }
  const login = await req('POST', '/api/login', { body: { code: CODE } });
  const cookie = cookieOf(login);
  await seed(cookie);
  console.log('种课完成');

  const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const shot = async (name) => { await page.waitForTimeout(350); await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: false }); console.log('  📷 ' + name); };
  const header = async (stage) => { await page.click(`[data-testid="v48-st-${stage}"]`); await page.waitForFunction((s) => document.querySelector('[data-testid="v48-stage-header"]')?.getAttribute('data-stage') === s, stage, { timeout: 15000 }); await page.waitForTimeout(500); };
  const splashGone = () => page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});

  try {
    // 登录页（不含邀请码 / 已填示范邀请码）
    await page.goto(`http://127.0.0.1:${PORT}${BASE}/login.html`, { waitUntil: 'domcontentloaded' });
    await shot('01-login');
    await page.fill('#code', CODE);
    await shot('02-login-filled');
    await page.click('#go');
    await page.waitForURL((u) => !/login\.html/.test(String(u)), { timeout: 15000 }).catch(() => {});
    await page.goto(`http://127.0.0.1:${PORT}${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.yk-home-hero, [data-testid="v48-rail"]', { timeout: 30000 });
    await splashGone();
    if (await page.locator('[data-testid="v48-rail"]').count()) await page.click('.yk-back');
    await page.waitForSelector('.yk-wall', { timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll('.yk-card:not(.yk-card-new)').length > 0, null, { timeout: 15000 });
    await shot('03-home');
    await page.locator('.yk-card:not(.yk-card-new)').first().click();
    await page.waitForSelector('[data-testid="v48-rail"]', { timeout: 30000 });
    await splashGone();

    await header('schedule'); await shot('04-course-loaded');
    await header('material'); await shot('05-material');
    // 目标弹窗
    await page.click('[data-testid="v48-rail-goal"]');
    await page.waitForSelector('[data-testid="v48-goal"]', { timeout: 10000 });
    await page.waitForFunction(() => /教学进度表/.test(document.querySelector('[data-testid="v48-goal-path"]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
    await shot('16-goal');
    await page.click('[data-testid="v48-goal"] .v2-btn-xs');
    await page.waitForSelector('[data-testid="v48-goal"]', { state: 'detached', timeout: 5000 });

    await header('schedule');
    await page.locator('.v2-main').evaluate((m) => { m.scrollTop = 260; });
    await shot('06-schedule');
    await header('design'); await shot('07-design');
    await header('ppt'); await shot('08-ppt');
    await page.locator('.v2-main').evaluate((m) => { m.scrollTop = 620; });
    await shot('14-batch-panel');
    { const hd = page.locator('div[role="button"]', { hasText: '批量复核' }).first(); if (await hd.count()) { await hd.scrollIntoViewIfNeeded(); if (/展开/.test(await hd.textContent())) await hd.click(); await page.waitForTimeout(400); await hd.scrollIntoViewIfNeeded(); } }
    await shot('15-review-panel');
    { const hd = page.locator('div[role="button"]', { hasText: '单节精修' }).first(); if (await hd.count()) { await hd.scrollIntoViewIfNeeded(); if (/展开/.test(await hd.textContent())) await hd.click(); } }
    { const vb = page.locator('button, [role="button"], span', { hasText: '视觉预览' }).first(); if (await vb.count()) await vb.click(); }
    await page.waitForSelector('.ppt-thumb-card', { timeout: 20000 }).catch(() => {});
    await page.locator('.ppt-grid').scrollIntoViewIfNeeded().catch(() => {});
    await shot('19-ppt-grid');
    if (await page.locator('.ppt-thumb-card').count()) {
      await page.locator('.ppt-thumb-card').first().click();
      await page.waitForSelector('.ppt-editor-preview > div:first-child', { timeout: 15000 });
      await page.locator('.ppt-editor-preview').scrollIntoViewIfNeeded();
      await shot('20-ppt-editor');
    }
    // 导入替代生成
    await page.locator('[data-testid="v48-import-btn"]').scrollIntoViewIfNeeded();
    await page.click('[data-testid="v48-import-btn"]');
    await page.waitForSelector('[data-testid="v48-import"]', { timeout: 10000 });
    await shot('18-import');
    await page.click('[data-testid="v48-import"] .v2-btn-xs');
    await page.waitForSelector('[data-testid="v48-import"]', { state: 'detached', timeout: 5000 });

    await header('lecture'); await shot('09-lecture');
    await header('quiz'); await shot('10-quiz');
    await header('homework'); await shot('11-homework');
    await header('video'); await shot('12-video');
    // 右栏抽屉
    await header('schedule');
    await page.click('[data-testid="v48-expert-switch"]');
    await page.waitForSelector('[data-testid="v48-drawer"].open', { timeout: 5000 });
    await page.waitForTimeout(450);
    await shot('17-drawer');
    console.log('全部截图写入 ' + OUT);
  } finally {
    await browser.close().catch(() => {});
    child.kill();
  }
}
main().catch((e) => { console.error('capture failed:', e); process.exit(1); });
