#!/usr/bin/env node
'use strict';
/**
 * ep02.js — 第 02 集 · 新建课程与上传素材（按真实界面：新建只填课程名；学时等在备课资料页填）
 *   A clip-01 新建课程 → 进入备课空间 → 上传两份素材
 *   B clip-02 「让 AI 从素材读取并填表」→ 补任课教师 → 保存基本信息
 *   C clip-03 点「从文件提取」→ 看任务台（前 25 秒）
 *   D （不录）等提取完成
 *   E clip-04 浏览档案 → 指向待补充项 → 保存校对结果 → 确认
 * 用法：node scripts/tutorial/ep02.js [A,B,C,D,E]   不带参数 = 全部。中途失败可只跑剩下的阶段。
 */
const path = require('path');
const R = require('./recorder');
const { sleep, click, moveTo, scrollBy } = R;
const EP = '02-新建课程与上传素材';
const COURSE = '现代都市漫剧创作与数字视听全流程实训·演示';
const MAT = path.join(R.OUT_ROOT, '_素材');
const FILES = [path.join(MAT, '01-课程大纲与教案.md'), path.join(MAT, '02-教学剧本节选-第1-2章.md')];
const MASK = { accountName: '演示老师', onlyCourses: [COURSE], hideText: '\\s*·\\s*不限额' };
const SCRATCH = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const btn = (page, re) => page.getByRole('button', { name: re }).first();
const stages = new Set((process.argv[2] || 'A,B,C,D,E').split(',').map((s) => s.trim().toUpperCase()));
const snap = (page, n) => page.screenshot({ path: path.join(SCRATCH, `ep02-${n}.png`) }).catch(() => {});

async function toHome(page) {
  await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const sp = page.locator('.yk-splash').first(); if (await sp.isVisible({ timeout: 1200 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 无开屏 */ }
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
}
async function enterCourseMaterial(page) {
  await toHome(page);
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-course').click(); await sleep(1200);
  await id(page, 'wb-course-material').click(); await sleep(3000);
}
const hostBox = async (page) => id(page, 'wb-host').boundingBox();
async function hoverHost(page) { const b = await hostBox(page); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
async function bringIntoView(page, locator) { await locator.scrollIntoViewIfNeeded(); await sleep(900); }

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');

  if (stages.has('A')) {
    await toHome(page); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-01-新建课程与上传素材');
    clip.shot(1, '我的课程：点「＋ 新建课程」'); await sleep(1800);
    await click(page, btn(page, /^＋ 新建课程$/), { before: 900, after: 1800 });
    clip.shot(1, '弹窗里只填课程名');
    const nameInput = page.locator('input[placeholder*="服装产品传播"]').first();
    await click(page, nameInput, { before: 600, after: 500 });
    await nameInput.pressSequentially(COURSE, { delay: 70 }); await sleep(1500);
    clip.shot(1, '点「创建并进入备课空间」'); await click(page, btn(page, /创建并进入备课空间/), { before: 900, after: 5000 });
    clip.shot(2, '进入工作台，当前就是「课程 → 备课资料」（停 3 秒）'); await sleep(3000);
    await snap(page, 'A1');
    clip.shot(3, '上传区：选两份素材（大纲 + 剧本节选）');
    const upload = page.locator('input[type=file]').first();
    try { const zone = page.locator('text=/拖|点击选择|上传/').first(); await moveTo(page, zone, { settle: 1500 }); } catch (_) { await hoverHost(page); }
    await upload.setInputFiles(FILES); await sleep(5000);
    clip.shot(4, '文件出现在素材池（停 4 秒）'); await hoverHost(page); await scrollBy(page, 380); await sleep(4000);
    await snap(page, 'A2');
    await clip.stop();
  }

  if (stages.has('B')) {
    await enterCourseMaterial(page);
    const host = id(page, 'wb-host');
    // 定位一律走结构：素材行 = 素材池里第 N 个 <select>（文件名文字在「体检」面板里也出现，按文字找会撞车——09-20 首录点错了行）
    const rowSel = (n) => host.locator('select').nth(n);
    const chipOf = (n, label) => rowSel(n).locator(`xpath=following::button[contains(normalize-space(.),"${label}")][1]`);
    const field = (label) => host.locator(`xpath=.//input[preceding-sibling::*[1][starts-with(normalize-space(.),"${label}")]] | .//textarea[preceding-sibling::*[1][starts-with(normalize-space(.),"${label}")]]`).first();
    const retype = async (loc, text, delay = 90) => { await click(page, loc, { before: 700, after: 300 }); await page.keyboard.press('Control+A'); await page.keyboard.press('Delete'); await loc.pressSequentially(text, { delay }); await sleep(1000); };
    // （不录）复位：第一份素材只留「定边界」；把上次 AI 填过的几项清空（只改页面状态，不保存），镜头里才看得到"空 → 填上"
    for (const label of ['讲内容', '举例子']) { const c = chipOf(0, label); if (/✓/.test(await c.innerText())) { await c.click(); await sleep(900); } }
    for (const label of ['总学时', '课程描述', '行业应用场景']) { try { await field(label).fill(''); } catch (_) { /* 没有该项 */ } }
    const fill = btn(page, /让 AI 从上方素材读取并填表/);
    await bringIntoView(page, rowSel(1)); await page.mouse.move(1000, 480);
    const clip = await R.startClip(page, EP, 'clip-02-AI读素材填基本信息');
    clip.shot('4a', '给第二份素材（剧本节选）标用途：讲内容 + 举例子（系统按用途决定哪个环节用它）'); await sleep(1500);
    for (const label of ['讲内容', '举例子']) {
      try { const c = chipOf(1, label); if (!/✓/.test(await c.innerText())) await click(page, c, { before: 800, after: 1200 }); } catch (e) { clip.shot('4a', `（没点到「${label}」：${String(e.message).slice(0, 40)}）`); }
    }
    await bringIntoView(page, fill);
    clip.shot('4b', '「课程基本信息」：点「让 AI 从上方素材读取并填表」'); await sleep(1500);
    await click(page, fill, { before: 1000, after: 1500 });
    const hours = field('总学时'); const per = field('每次课学时');
    const t0 = Date.now();
    while (Date.now() - t0 < 180000) { const v = await hours.inputValue().catch(() => ''); if (String(v).trim()) break; await sleep(1500); }
    clip.shot('4b', `AI 填完（等了 ${Math.round((Date.now() - t0) / 1000)} 秒，后期可快进）：看总学时`); await sleep(1500);
    await bringIntoView(page, hours); await moveTo(page, hours, { settle: 2000 });
    clip.shot('4c', 'AI 填的要校对：大纲是每次 2 学时、共 6 次课——把「每次课学时」改成 2');
    if (!String(await hours.inputValue()).trim()) await retype(hours, '12', 120);
    await retype(per, '2', 120);
    try { await moveTo(page, host.locator('text=/将生成\\s*\\d+\\s*次课/').first(), { settle: 2200 }); } catch (_) { /* 无提示 */ }
    await snap(page, 'B1');
    clip.shot('4d', '必填的「任课教师」「授课班级」素材里没有，AI 不编——手动补上');
    const teacher = field('任课教师'); const klass = field('授课班级');
    await bringIntoView(page, teacher);
    await retype(teacher, '演示老师'); await retype(klass, '2025级数字媒体艺术1班', 70);
    const save = btn(page, /保存基本信息/);
    await bringIntoView(page, save);
    clip.shot('4e', '点「保存基本信息」'); await click(page, save, { before: 900, after: 3500 });
    await snap(page, 'B2');
    await clip.stop();
    console.log('  保存后：' + JSON.stringify({ teacher: await teacher.inputValue(), klass: await klass.inputValue(), total: await hours.inputValue(), per: await per.inputValue() }));
  }

  if (stages.has('C')) {
    if (!stages.has('B')) await enterCourseMaterial(page);
    const extract = btn(page, /从文件提取/);
    await bringIntoView(page, extract); await page.mouse.move(1000, 480);
    const clip = await R.startClip(page, EP, 'clip-03-点提取并看任务台');
    clip.shot(5, '「提取课程语境档案」：点「🔍 从文件提取」'); await sleep(1500);
    await click(page, extract, { before: 1000, after: 3000 });
    clip.shot(6, '看底部任务台：这一行在跑（或排队中）');
    await click(page, id(page, 'wb-console-jobs'), { before: 800, after: 1200 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 2500 }); } catch (_) { /* 还没出现 */ }
    await sleep(15000);
    await snap(page, 'C1');
    await clip.stop();
  }

  if (stages.has('D')) {
    if (!stages.has('C')) await enterCourseMaterial(page);
    const t0 = Date.now(); let done = false;
    while (Date.now() - t0 < 15 * 60000) {
      const busy = await page.getByRole('button', { name: /正在提取/ }).count();
      const ready = await btn(page, /确认并用于后续阶段/).count();
      if (!busy && ready) { done = true; break; }
      await sleep(5000);
    }
    console.log(`  （不录）等提取：${done ? '完成' : '超时'}，${Math.round((Date.now() - t0) / 1000)} 秒`);
    await snap(page, 'D1');
    if (!done) throw new Error('提取 15 分钟未完成，先排查');
  }

  if (stages.has('E')) {
    if (!stages.has('D')) await enterCourseMaterial(page);
    const head = page.locator('text=/校对章节骨架/').first();
    await bringIntoView(page, head); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-04-校对并确认');
    clip.shot(7, '提取完成：章节骨架、专业定位，慢慢往下看'); await sleep(2500);
    await scrollBy(page, 500, { steps: 14, pause: 120 }); await sleep(2500);
    await scrollBy(page, 500, { steps: 14, pause: 120 }); await sleep(2500);
    const need = page.locator('text=/需要你补充/').first();
    try { await bringIntoView(page, need); clip.shot(8, '「需要你补充」：文件里没写的，它留空不编'); await moveTo(page, need, { settle: 3500 }); } catch (_) { clip.shot(8, '（本次没有待补充项）'); }
    // 「保存校对结果」只有改过东西才可点——补两项素材里没写的：及格线 60 / 优秀线 85
    for (const [label, val] of [['及格线', '60'], ['优秀线', '85']]) {
      const inp = page.locator(`xpath=//label[starts-with(normalize-space(.),"${label}")]/following::input[1]`).first();
      try {
        if (String(await inp.inputValue()).trim()) continue;
        await bringIntoView(page, inp); clip.shot('8a', `补「${label}」= ${val}（你填的值会用于后续全部环节）`);
        await click(page, inp, { before: 700, after: 300 }); await inp.pressSequentially(val, { delay: 140 }); await sleep(1000);
      } catch (e) { clip.shot('8a', `（没找到「${label}」输入框）`); }
    }
    const saveFix = btn(page, /保存校对结果/);
    await bringIntoView(page, saveFix);
    if (await saveFix.isEnabled()) { clip.shot(9, '点「保存校对结果」'); await click(page, saveFix, { before: 900, after: 3000 }); }
    else clip.shot(9, '（没有改动，「保存校对结果」不可点——直接确认）');
    const confirm = btn(page, /确认并用于后续阶段/);
    await bringIntoView(page, confirm);
    clip.shot(9, '点「确认并用于后续阶段」'); await click(page, confirm, { before: 900, after: 4000 });
    clip.shot(10, '确认后的状态（停 3 秒）'); await sleep(3000);
    await snap(page, 'E1');
    await clip.stop();
  }

  // F：知识层三步（确认档案后页面就地引导做这一步——09-19 分镜稿漏了，按真实界面补录）
  if (stages.has('F')) {
    if (!stages.has('E')) await enterCourseMaterial(page);
    const panel = page.locator('.v2-panel', { hasText: '知识层（一次性准备' }).last();
    const pbtn = (re) => panel.getByRole('button', { name: re }).first();
    await bringIntoView(page, panel.locator('h3').first()); await hoverHost(page);
    let clip = await R.startClip(page, EP, 'clip-05-知识层-标注与术语表');
    clip.shot(11, '档案确认后，页面提示先做「知识层」三步（一门课只做一次）'); await moveTo(page, panel.locator('h3').first(), { settle: 2500 });
    clip.shot(12, '第 ① 步：点「标注素材库」——零 AI，几秒'); await click(page, pbtn(/① 标注素材库/), { before: 900, after: 1500 });
    const t1 = Date.now(); while (Date.now() - t1 < 90000) { if (await panel.locator('summary', { hasText: '② 术语表确认' }).count()) break; await sleep(1000); }
    await sleep(2000); await snap(page, 'F1');
    const sum2 = panel.locator('summary', { hasText: '② 术语表确认' }).first();
    await bringIntoView(page, sum2);
    clip.shot(13, `第 ② 步：术语表候选出来了（等了 ${Math.round((Date.now() - t1) / 1000)} 秒）——正式名可改、可合并、可删`); await moveTo(page, sum2, { settle: 2000 });
    const firstName = panel.locator('table input').first();
    try { await moveTo(page, firstName, { settle: 1500 }); await moveTo(page, panel.getByRole('button', { name: /✓ 接受/ }).first(), { settle: 1500 }); } catch (_) { /* 表为空 */ }
    const tbl = panel.locator('table').first(); const tb = await tbl.boundingBox();
    if (tb) { await page.mouse.move(tb.x + tb.width / 2, tb.y + Math.min(tb.height, 300) / 2, { steps: 10 }); await scrollBy(page, 400, { steps: 12, pause: 120 }); await sleep(1800); }
    const acceptAll = pbtn(/全部接受主候选/); await bringIntoView(page, acceptAll);
    clip.shot(14, '点「全部接受主候选」→「💾 保存术语表」'); await click(page, acceptAll, { before: 900, after: 1800 });
    await click(page, pbtn(/💾 保存术语表/), { before: 900, after: 4000 });
    await snap(page, 'F2');
    const draft = pbtn(/生成草稿/); await bringIntoView(page, draft);
    clip.shot(15, '第 ③ 步：课程级事实——点「生成草稿」（这一步调用 AI）'); await click(page, draft, { before: 1000, after: 8000 });
    await clip.stop();
    const confirmFacts = pbtn(/确认课程级事实/);
    const t2 = Date.now(); let ok = false;
    while (Date.now() - t2 < 8 * 60000) { if (await confirmFacts.count() && await confirmFacts.isVisible().catch(() => false) && await draft.isEnabled().catch(() => false)) { ok = true; break; } await sleep(3000); }
    console.log(`  （不录）等课程级事实草稿：${ok ? '完成' : '超时'}，${Math.round((Date.now() - t2) / 1000)} 秒`);
    await snap(page, 'F3');
    if (!ok) throw new Error('课程级事实草稿 8 分钟未出，先排查');
    await bringIntoView(page, draft); await hoverHost(page);
    clip = await R.startClip(page, EP, 'clip-06-知识层-课程级事实');
    clip.shot(16, '草稿出来了：平台 / 身份 / 考核构成——只抽素材里明确写的，抽不到留空'); await sleep(2500);
    await scrollBy(page, 380, { steps: 12, pause: 120 }); await sleep(3000);
    await bringIntoView(page, confirmFacts);
    clip.shot(17, '核对无误，点「✅ 确认课程级事实」'); await click(page, confirmFacts, { before: 1000, after: 5000 });
    const next = pbtn(/进入下一阶段：教学进度表/);
    try { await bringIntoView(page, next); clip.shot(18, '「知识层就绪」：出现「进入下一阶段：教学进度表 →」（下一集从这里接）'); await moveTo(page, next, { settle: 3000 }); } catch (_) { clip.shot(18, '（没出现「进入下一阶段」按钮，录后检查）'); await sleep(2000); }
    await snap(page, 'F4');
    await clip.stop();
  }

  await context.close();
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
