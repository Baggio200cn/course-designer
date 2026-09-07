#!/usr/bin/env node
/**
 * verify-ui-seeded-v48.js — 带数据页面的真实浏览器点击门禁（2026-09-06 · 老师拍板）
 *
 * 老师原话：「需要真测试进入带数据的页面中去。」verify-ui-shell-v48 只走到进度表（空课），
 * 课件精修、讲稿这些页面它进不去——精修预览被压扁、贴链接读错形状，都是这一类"门禁绿、老师一点就露馅"。
 *
 * 做法：先用**不调 AI 的保存/确认接口**（同一批 IPC，经 HTTP）种一门课：
 *   进度表（2 次课，确认）→ 第 1 节教学设计（确认）→ 第 1 节课件 8 页（确认）→ 第 1 节讲稿（确认）
 * 再真开浏览器点进去：首页进度环 → 左栏状态 → 课件总览/精修（量预览宽高比 ≈ 16:9）→ 讲稿页 →
 * 目标弹窗（上游全已有 → "直接去"）→ 重新确认进度表 → 下游"需重看"横幅 → 报告锁定文案。
 * 每页截图 + 检查中栏无横向溢出。
 *
 * 前置：npm run build:web；缺 dist/浏览器 → skipped 并 exit 0（不算过）。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
// 批 1（2026-09-07）：账本目标后端是 Postgres——没显式指定时用进程内 pglite 起服务，让门禁验的是新数据层
if (!process.env.YUKE_PG_URL) process.env.YUKE_PG_URL = 'pglite://memory';
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = (() => { const i = process.argv.indexOf('--out'); return i > 0 ? path.resolve(process.argv[i + 1]) : fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-seeded-')); })();
const PORT = 9300 + Math.floor(Math.random() * 400);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'yuke-ui-seeded-data-'));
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
  const d = await ipc('v2:saveDesign', { notebookId, design }, cookie);
  const designArtifactId = Number((d && (d.artifactId || (d.artifact && d.artifact.id))) || 0);
  if (!designArtifactId) throw new Error('saveDesign 没回 artifactId：' + JSON.stringify(d).slice(0, 200));
  await ipc('v2:confirmDesign', { notebookId, artifactId: designArtifactId }, cookie);
  // ③ 第 1 节课件 8 页（不配图）
  const titles = ['能源化学 · 课程导学', '明确学习目标', '导入岗位认知', '电厂化学岗位职责', '课程体系与岗位对接', '化验岗一日案例', '个人学习规划', '本节小结'];
  const pptPages = titles.map((t, i) => ({ pageNumber: i + 1, pageType: i === 0 ? '封面页' : (i === titles.length - 1 ? '总结页' : '内容页'), title: t, keyContent: [`化验岗每日取水样并做水质分析（${i + 1}）`, `运行岗按 GB/T 12145 监督水汽指标（${i + 1}）`, `质检员核对报表并签字归档（${i + 1}）`], summary: `${t}的一段说明文字`, imagePrompt: `${t}：教学插画，无文字`, needImage: false, _lessonNumber: 1 }));
  await ipc('v2:confirmPptStage', { notebookId, pptPages, templateKey: 'magazine_editorial', lessonContext: { lessonNumber: 1, topic: TOPIC, totalHours: 2 }, userForceAccept: true }, cookie);
  // ④ 第 1 节讲稿
  const finalScript = LONG('教师讲述：同学们，今天我们从电厂化学岗位说起。化验岗每天要做的第一件事是取水样，第二件事是做水质分析', 12);
  const sv = await ipc('v2:lessonSave', { notebookId, lessonMeta, content: { draftScript: finalScript, finalScript, drafts: { a: finalScript, b: '', c: '' }, selectedDraft: 'a', referenceMaterials: [], qualityMeta: { reviewSkipped: false, reviewScore: 8 } } }, cookie);
  const lessonId = Number(sv && sv.lessonId);
  if (!lessonId) throw new Error('lessonSave 没回 lessonId：' + JSON.stringify(sv).slice(0, 200));
  await ipc('v2:lessonConfirm', { notebookId, lessonId }, cookie);
  return { notebookId, scheduleArtifactId, designArtifactId, lessonId };
}

async function main() {
  console.log('═══ verify-ui-seeded-v48 · 带数据页面真点门禁 ═══');
  if (!fs.existsSync(path.join(ROOT, 'dist/web/index.html'))) { console.log('  ⚠ skipped：dist/web 不存在（先 npm run build:web）。本门禁没有真跑，不算通过。'); process.exit(0); }
  let chromium, exe;
  try { exe = require(path.join(ROOT, 'src/server/browser-shim.js')).findChromium(); chromium = require('playwright-core').chromium; } catch (e) { exe = null; }
  if (!exe || !chromium) { console.log('  ⚠ skipped：本机没有 chrome/edge 或 playwright-core。本门禁没有真跑，不算通过。'); process.exit(0); }
  console.log(`  data=${DATA} port=${PORT} out=${OUT}`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'invites.json'), JSON.stringify({ [CODE]: { name: '种子', quotaCNY: 100, createdAt: new Date().toISOString(), disabled: false } }, null, 2));
  const child = spawn(process.execPath, [path.join(ROOT, 'src/server/server.js')], { env: { ...process.env, YUKE_DATA_ROOT: DATA, YUKE_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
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
    if (!seedInfo) { child.kill(); console.log(`\n[verify-ui-seeded-v48] ${pass} 过 / ${fail} 败`); process.exit(1); }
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
    const errors = []; page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
    const noHScroll = async (label) => {
      const r = await page.evaluate(() => { const m = document.querySelector('.v2-main'); return m ? { sw: m.scrollWidth, cw: m.clientWidth } : null; });
      ok(r && r.sw <= r.cw + 2, `${label}：中栏无横向溢出（scrollWidth ${r && r.sw} ≤ clientWidth ${r && r.cw}）`);
    };
    const shot = (name) => page.screenshot({ path: path.join(OUT, name), fullPage: false });

    await page.goto(`${ORIGIN}${BASE}/login.html`, { waitUntil: 'domcontentloaded' });
    await page.fill('#code', CODE); await page.click('#go');
    await page.waitForURL((u) => !/login\.html/.test(String(u)), { timeout: 15000 }).catch(() => {});
    await page.goto(`${ORIGIN}${BASE}/`, { waitUntil: 'domcontentloaded' });
    // 启动时只有一门课 → 应用会自动选中它直接进工作区（loadNotebookList 的 nextId=list[0]）；两种落点都接住
    await page.waitForSelector('.yk-home-hero, [data-testid="v48-rail"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});
    if (await page.locator('[data-testid="v48-rail"]').count()) {
      ok(true, '启动时自动进入唯一的一门课（工作区）——回首页验卡片');
      await page.click('.yk-back');
    }
    await page.waitForSelector('.yk-wall', { timeout: 15000 });
    const cards = page.locator('.yk-card:not(.yk-card-new)');
    await page.waitForFunction(() => document.querySelectorAll('.yk-card:not(.yk-card-new)').length > 0, null, { timeout: 15000 }).catch(() => {});
    const cardN = await cards.count();
    if (cardN !== 1) console.log('    [debug] 首页文本：' + String(await page.textContent('.yk-wall')).replace(/\s+/g, ' ').slice(0, 300));
    ok(cardN === 1, `首页有 1 张种子课程卡片（实际 ${cardN}）`);
    const ring = cardN ? await page.textContent('.yk-card:not(.yk-card-new) .yk-ring text') : '';
    ok(/^[4-9]\/9$/.test(String(ring || '').trim()), `首页进度环显示已确认环节数（${ring}，期望 ≥4/9）`);
    await cards.first().click();
    await page.waitForSelector('[data-testid="v48-rail"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});

    // 左栏状态
    for (const st of ['schedule', 'design', 'ppt', 'lecture']) {
      const cls = await page.getAttribute(`[data-testid="v48-st-${st}"]`, 'class');
      ok(/\bdone\b/.test(cls || '') || /\bcur\b/.test(cls || ''), `左栏 ${st} 显示已完成/当前（class=${cls}）`);
    }
    ok(await page.locator('.v48-st.lock[data-stage="report"]').count() === 1 && /还缺/.test(await page.textContent('[data-testid="v48-st-report"]')), '左栏 报告 锁定并写明"还缺 N 个环节"');
    ok(await page.locator('.v48-st:not(.lock)[data-stage="quiz"]').count() === 1, '左栏 测验 已解锁（讲稿+课件已确认）');

    // 课件总览 + 精修
    await page.click('[data-testid="v48-st-ppt"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="v48-stage-header"]')?.getAttribute('data-stage') === 'ppt', null, { timeout: 15000 });
    ok(await page.locator('[data-testid="v48-import-btn"]').count() === 1, '课件环节头有「已有文件？导入替代生成」按钮');
    // 总览网格在分区 ④「单节精修」里（StageSection 可折叠，记忆在 localStorage）：没展开就点标题展开
    {
      // 分区头是 div[role=button]，右侧文字"展开 ▼ / 收起 ▲"；页面底部的提示文字里也有"单节精修"四个字，不能按纯文本点
      const hd = page.locator('div[role="button"]', { hasText: '单节精修' }).first();
      if (await hd.count()) { await hd.scrollIntoViewIfNeeded(); if (/展开/.test(await hd.textContent())) await hd.click(); }
    }
    // 分区④默认是「📋 信息卡片」视图；缩略图网格在「🖼 视觉预览」视图里
    { const vb = page.locator('button, [role="button"], span', { hasText: '视觉预览' }).first(); if (await vb.count()) await vb.click(); }
    await page.waitForSelector('.ppt-thumb-card', { timeout: 20000 }).catch(() => {});
    const thumbs = await page.locator('.ppt-thumb-card').count();
    if (thumbs !== 8) {
      const dbg = await page.evaluate(() => { const hd = Array.from(document.querySelectorAll('div[role="button"]')).find((d) => /单节精修/.test(d.textContent || '')); const body = hd && hd.parentElement ? hd.parentElement.textContent : ''; return { header: hd ? hd.textContent : '(no header)', grid: document.querySelectorAll('.ppt-grid').length, body: String(body || '').replace(/\s+/g, ' ').slice(0, 400) }; });
      console.log('    [debug] 分区④：' + JSON.stringify(dbg));
    }
    ok(thumbs === 8, `课件总览显示种子课件 8 页缩略图（实际 ${thumbs}）`);
    await noHScroll('课件总览');
    if (thumbs) await page.locator('.ppt-grid').scrollIntoViewIfNeeded();
    await shot('seeded-D-ppt-overview.png');
    if (thumbs) {
      await page.locator('.ppt-thumb-card').first().click();
      await page.waitForSelector('.ppt-editor-preview > div:first-child', { timeout: 15000 });
      await page.waitForTimeout(300);
      const box = await page.locator('.ppt-editor-preview > div:first-child').boundingBox();
      const ratio = box ? box.width / box.height : 0;
      if (!(ratio > 1.70 && ratio < 1.86)) {
        const dom = await page.evaluate(() => { const c = document.querySelector('.ppt-editor-preview'); if (!c) return null; const kids = Array.from(c.children).map((k) => ({ tag: k.tagName, cls: k.className, style: (k.getAttribute('style') || '').slice(0, 160), w: k.getBoundingClientRect().width, h: k.getBoundingClientRect().height })); const cs = getComputedStyle(c.children[0] || c); return { container: { w: c.clientWidth, h: c.clientHeight, display: getComputedStyle(c).display }, first: { height: cs.height, aspect: cs.aspectRatio, width: cs.width }, kids }; });
        console.log('    [debug] 精修预览 DOM：' + JSON.stringify(dom).slice(0, 900));
      }
      ok(box && ratio > 1.70 && ratio < 1.86, `精修预览卡片宽高比 ≈ 16:9（实际 ${ratio.toFixed(2)}，${Math.round(box ? box.width : 0)}×${Math.round(box ? box.height : 0)}）——F106 真行为`);
      await noHScroll('课件精修');
      await shot('seeded-E-ppt-editor.png');
    }

    // 讲稿页
    await page.click('[data-testid="v48-st-lecture"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="v48-stage-header"]')?.getAttribute('data-stage') === 'lecture', null, { timeout: 15000 });
    await page.waitForTimeout(800);
    const lecText = await page.textContent('.v2-main');
    ok(new RegExp(TOPIC).test(lecText || ''), '讲稿页能看到种子讲稿的节次主题');
    await noHScroll('讲稿');
    await shot('seeded-F-lecture.png');

    // 目标弹窗：上游全已有 → 直接去
    await page.click('[data-testid="v48-rail-goal"]');
    await page.waitForSelector('[data-testid="v48-goal"]', { timeout: 10000 });
    await page.click('.v48-goal-card[data-goal="lecture"]');
    await page.waitForFunction(() => /课堂讲稿/.test(document.querySelector('[data-testid="v48-goal-go"]')?.textContent || ''), null, { timeout: 15000 }).catch(async () => { console.log('    [debug] 目标弹窗路径文本：' + String(await page.textContent('[data-testid="v48-goal-path"]')).replace(/\s+/g, ' ').slice(0, 300)); });
    // 进度表 2 次课、只种了第 1 节 → 计划应数出"设计缺 1 节、课件缺 1 节"，且无阻塞可启动（这里不真启动，会烧 AI）
    const pathText = await page.textContent('[data-testid="v48-goal-path"]');
    ok(/✓ 教学进度表/.test(pathText) && /教学设计（缺 1 节）/.test(pathText) && /教学课件（缺 1 节）/.test(pathText), `目标=讲稿：计划按节数得对（进度表已有 ✓，设计/课件各缺第 2 节）`);
    ok(!(await page.locator('[data-testid="v48-goal-go"]').isDisabled()) && /就这样开始/.test(await page.textContent('[data-testid="v48-goal-go"]')), '学时齐全、无阻塞 → "就这样开始"可点');
    await shot('seeded-G-goal-alldone.png');
    await page.click('[data-testid="v48-goal"] .v2-btn-xs');   // 关闭
    await page.waitForSelector('[data-testid="v48-goal"]', { state: 'detached', timeout: 5000 });

    // 失效传播：重新确认进度表 → 下游需重看
    await ipc('v2:confirmSchedule', { notebookId: nbId, artifactId: seedInfo.scheduleArtifactId }, cookie);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="v48-rail"]', { timeout: 30000 });
    await page.waitForSelector('.yk-splash', { state: 'detached', timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(600);
    const designRail = await page.textContent('[data-testid="v48-st-design"]');
    ok(/需重看/.test(designRail || ''), `重新确认进度表后，左栏教学设计显示"需重看"（${(designRail || '').replace(/\s+/g, ' ').trim()}）`);
    await page.click('[data-testid="v48-st-design"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="v48-stage-header"]')?.getAttribute('data-stage') === 'design', null, { timeout: 15000 });
    ok(await page.locator('[data-testid="v48-dirty-banner"]').count() === 1 && /进度表重新确认了/.test(await page.textContent('[data-testid="v48-dirty-banner"]')), '教学设计环节头出现"上游改过·需重看"横幅，原因人话');
    await noHScroll('教学设计');
    await shot('seeded-H-design-dirty.png');

    // 测验页（解锁但空）
    await page.click('[data-testid="v48-st-quiz"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="v48-stage-header"]')?.getAttribute('data-stage') === 'quiz', null, { timeout: 15000 });
    await noHScroll('在线测验');
    await shot('seeded-I-quiz.png');

    ok(errors.length === 0, `全程无未捕获 JS 错误${errors.length ? '（' + errors.slice(0, 3).join(' | ') + '）' : ''}`);
    await ctx.close();
  } catch (e) {
    fail++;
    console.log('  ✗ 门禁自身异常：' + (e && e.message || e));
    console.log(logs.slice(-1500));
  } finally {
    if (browser) await browser.close().catch(() => {});
    child.kill();
  }
  console.log(`\n[verify-ui-seeded-v48] ${pass} 过 / ${fail} 败 · 截图：${OUT}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
