#!/usr/bin/env node
'use strict';
/**
 * ep06.js — 第 06 集 · 批量生成课件与配图
 *   P1 clip-00a 教学设计页 →「生成 ▾ → 生成全部节的教学设计」→ 批量面板 →「只选未做」→ 🚀 开始批量
 *   P2 （不录）等 5 节设计跑完
 *   P3 clip-00b 批量复核：✅⚠❌ → 「✅ 全部确认」→ 左栏第一个圆点全绿
 *   A  clip-01 课件页 →「生成全部节的教学课件」→ 开始批量 → 任务台每节一行 → 关掉页面再打开，任务还在
 *   B  （不录）等 6 节课件跑完（页面必须开着；关过页面要回面板续跑）
 *   C  clip-02 看第 1 节课件：三个视图 → 点一页进精修 → 改副标题 → 保存 → 返回总览
 *   D  clip-03 本节批量配图 → 配图提示词预检 → 改一页 → 保存并开始生成；（不录）等出图
 *   F  clip-04 视觉预览看图 → 三个配图按钮 → 全部节补缺配图；（不录）等出图
 * 用法：node scripts/tutorial/ep06.js [P1,P2,P3,A,B]
 */
const path = require('path');
const R = require('./recorder');
const { sleep, click, moveTo, scrollBy } = R;
const EP = '06-批量生成课件与配图';
const COURSE = '现代都市漫剧创作与数字视听全流程实训·演示';
const MASK = { accountName: '演示老师', onlyCourses: [COURSE], hideText: '\\s*·\\s*不限额' };
const SCRATCH = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const btn = (page, re) => page.getByRole('button', { name: re }).first();
const stages = new Set((process.argv[2] || 'P1,P2,P3').split(',').map((s) => s.trim().toUpperCase()));
const snap = (page, n) => page.screenshot({ path: path.join(SCRATCH, `ep06-${n}.png`) }).catch(() => {});

async function toHome(page) {
  await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const sp = page.locator('.yk-splash').first(); if (await sp.isVisible({ timeout: 1200 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 无开屏 */ }
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
}
async function enterLesson(page, n, product) {
  await toHome(page);
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-lesson').click(); await sleep(1500);
  await id(page, `wb-lesson-${n}`).click(); await sleep(2000);
  await id(page, `wb-product-${product}`).click(); await sleep(3000);
}
async function hoverHost(page) { const b = await id(page, 'wb-host').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
async function bringIntoView(page, locator) { await locator.scrollIntoViewIfNeeded(); await sleep(900); }
const jobRows = async (page) => (await page.locator('[data-testid="wb-job"]').allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' '));
/** 等任务台里没有「生成中 / 排队中」的行；连续两次空闲才算完（批量是一张张登记的，中间会有空档） */
async function waitIdle(page, maxMin, label) {
  const t0 = Date.now(); let calm = 0; let last = '';
  while (Date.now() - t0 < maxMin * 60000) {
    // 在跑 = 不是终态的行（课件的状态文字是「规划提纲… / 写第 N 页…」，不含"生成中"——09-20 首录因此误判为跑完）
    const rows = await jobRows(page); const busy = rows.filter((t) => !/完成|失败|已取消|已停止/.test(t));
    const panelBusy = await page.locator('text=/并行生成第|正在生成第/').count().catch(() => 0);
    if (panelBusy && !busy.length) busy.push('（批量面板仍在编排）');
    const line = `${busy.length} 张在跑`; if (line !== last) { console.log(`  [${Math.round((Date.now() - t0) / 1000)}s] ${line}${busy[0] ? '：' + busy[0].slice(0, 50) : ''}`); last = line; }
    calm = busy.length ? 0 : calm + 1; if (calm >= 12) return Math.round((Date.now() - t0) / 1000);
    await sleep(5000);
  }
  throw new Error(`${label}：${maxMin} 分钟没跑完`);
}

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  page.on('dialog', async (d) => { console.log('  [弹窗] ' + d.message().replace(/\s+/g, ' ').slice(0, 160)); await d.accept().catch(() => {}); });

  async function openBatch(clip, product, n1, n2, label) {
    clip.shot(n1, `右上角「生成 ▾」→「生成全部节的${label}」`); await click(page, id(page, 'wb-generate'), { before: 1000, after: 1600 });
    await moveTo(page, id(page, 'wb-gen-one'), { settle: 900 }); await click(page, id(page, 'wb-gen-batch'), { before: 1200, after: 3000 });
    clip.shot(n2, '批量面板打开了——它平时是收起的，批量入口就在「生成 ▾」里'); await hoverHost(page); await sleep(2500);
  }

  if (stages.has('P1')) {
    await enterLesson(page, 1, 'design'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-00a-批量生成其余节教学设计');
    clip.shot('0a', '第 1 节的设计确认了，其余 5 节用批量一次做完'); await moveTo(page, id(page, 'wb-lessons'), { settle: 2000 });
    await openBatch(clip, 'design', '0b', '0c', '教学设计');
    await snap(page, 'P1a');
    const pending = btn(page, /^只选未做$/); await bringIntoView(page, pending);
    clip.shot('0d', '点「只选未做」：已经做过的第 1 节不会重跑'); await click(page, pending, { before: 1000, after: 1800 });
    const start = btn(page, /🚀 开始批量/); await bringIntoView(page, start);
    clip.shot('0e', `点「${(await start.innerText()).trim()}」`); await click(page, start, { before: 1200, after: 4000 });
    clip.shot('0f', '几节同时做，任务台里每节一行'); await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 800 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 2500 }); } catch (_) { /* 还没出现 */ }
    await sleep(12000); await snap(page, 'P1b');
    await clip.stop();
    console.log('  任务台：' + (await jobRows(page)).slice(0, 6).join(' ‖ '));
  }

  if (stages.has('P2')) {
    if (!stages.has('P1')) await enterLesson(page, 1, 'design');
    const sec = await waitIdle(page, 30, '批量教学设计'); console.log(`  （不录）批量设计跑完：${sec} 秒`);
    await sleep(3000); await snap(page, 'P2');
  }

  if (stages.has('P3')) {
    await enterLesson(page, 1, 'design');
    await click(page, id(page, 'wb-generate'), { before: 300, after: 800 }); await id(page, 'wb-gen-batch').click(); await sleep(3500);
    const sum = page.locator('text=/✅ 通过 \\d+/').first();
    await bringIntoView(page, sum); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-00b-批量复核并全部确认');
    clip.shot('0g', '跑完了（实际约几分钟）。面板下面的「批量复核」：系统逐份检查过，✅ 通过 / ⚠ 待看 / ❌ 有问题'); await moveTo(page, sum, { settle: 3500 });
    await scrollBy(page, 420, { steps: 12, pause: 120 }); await sleep(2500);
    await snap(page, 'P3a');
    const all = btn(page, /全部确认（通过的/);
    await bringIntoView(page, all);
    clip.shot('0h', `点「${(await all.innerText()).trim().slice(0, 30)}」——只确认 ✅ 的，⚠/❌ 会留下来让你逐份看`); await click(page, all, { before: 1200, after: 5000 });
    await snap(page, 'P3b');
    if (!(await id(page, 'wb-lesson-1').isVisible().catch(() => false))) await id(page, 'wb-tab-lesson').click();
    clip.shot('0i', '左栏：每一节的第一个圆点都绿了'); await moveTo(page, id(page, 'wb-lesson-1'), { settle: 1200 }); await moveTo(page, id(page, 'wb-lesson-6'), { settle: 2500 });
    await snap(page, 'P3c');
    await clip.stop();
  }

  if (stages.has('A')) {
    await enterLesson(page, 1, 'design'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-01-批量生成课件');
    clip.shot(1, '六节课的教学设计都确认了。现在一次把六节课件做出来：点「课件」页签'); await moveTo(page, id(page, 'wb-lessons'), { settle: 1800 });
    await click(page, id(page, 'wb-product-ppt'), { before: 900, after: 3000 });
    await openBatch(clip, 'ppt', 2, 3, '教学课件');
    await snap(page, 'A1');
    const start = btn(page, /🚀 开始批量/); await bringIntoView(page, start);
    clip.shot(4, `六节默认都勾上了，点「${(await start.innerText()).trim()}」`); await click(page, start, { before: 1500, after: 5000 });
    await snap(page, 'A2');
    clip.shot(5, '几节同时做，任务台里每节一行，进度看得见'); await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 800 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 3000 }); } catch (_) { /* 还没出现 */ }
    await sleep(8000);
    clip.shot(6, '【全片最重要的一个镜头，不要剪】现在把页面关掉……'); await sleep(1500);
    await page.goto('about:blank'); await sleep(3500);
    clip.shot(6, '……再打开：回到课程，任务还在跑，进度也还在。点完「开始」，你可以去上课、去开会');
    await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(3000);
    try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await click(page, back, { before: 600, after: 2500 }); } } catch (_) { /* 首页 */ }
    await click(page, page.locator('.yk-wall > *', { hasText: '·演示' }).first(), { before: 1000, after: 5000 });
    await click(page, id(page, 'wb-console-jobs'), { before: 800, after: 1000 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 4000 }); } catch (_) { /* 无任务行 */ }
    await snap(page, 'A3');
    await clip.stop();
    console.log('  任务台：' + (await jobRows(page)).slice(0, 8).join(' ‖ '));
  }

  if (stages.has('B')) {
    // 批量由页面端一节节登记：页面关过（A 段的"关掉再打开"）之后，没登记的节要回到批量面板续跑，且等待期间页面必须开着
    await enterLesson(page, 1, 'ppt');
    await id(page, 'wb-generate').click(); await sleep(800); await id(page, 'wb-gen-batch').click(); await sleep(4000);
    await snap(page, 'B0');
    const names = await id(page, 'wb-host').locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.disabled ? '⊘' : '') + (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean));
    console.log('  批量面板按钮：' + names.join(' | '));
    await waitIdle(page, 30, '已登记的两节');   // 先等已在跑的收尾，避免同一节被重复登记
    const resume = btn(page, /继续/);
    if (await resume.count() && await resume.isEnabled().catch(() => false)) { console.log('  点：' + (await resume.innerText()).trim()); await resume.click(); }
    else { await btn(page, /^只选未做$/).click(); await sleep(1500); const st = btn(page, /🚀 开始批量/); console.log('  点：' + (await st.innerText()).trim()); await st.click(); }
    await sleep(8000);
    const sec = await waitIdle(page, 120, '批量课件'); console.log(`  （不录）批量课件跑完：${sec} 秒`);
    await sleep(3000); await snap(page, 'B1');
  }

  if (stages.has('C')) {
    await enterLesson(page, 1, 'ppt'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-02-看课件与单页精修');
    clip.shot(8, '点开第 1 节课件：13 页，每页有标题、要点，右上角标着「待配图」。页数不固定，由这节课的内容量决定'); await sleep(2500);
    await scrollBy(page, 420, { steps: 12, pause: 120 }); await sleep(2500); await scrollBy(page, -420, { steps: 10, pause: 100 });
    clip.shot(8, '三个视图：信息卡片 / 列表表格 / 视觉预览');
    await click(page, btn(page, /📊 列表表格/), { before: 900, after: 3000 });
    await click(page, btn(page, /🖼 视觉预览/), { before: 900, after: 3500 });
    await click(page, btn(page, /📋 信息卡片/), { before: 900, after: 2000 });
    clip.shot(8, '文字不满意：点任意一页进入精修（这里点 P4）'); await click(page, btn(page, /^P4 /), { before: 1000, after: 3500 });
    const flow = page.locator('text=/本页编辑流程/').first();
    try { await moveTo(page, flow, { settle: 3000 }); } catch (_) { /* 无流程提示 */ }
    const sub = page.locator('xpath=//*[normalize-space(text())="副标题"]/following::input[1]').first();
    try { await click(page, sub, { before: 800, after: 300 }); await page.keyboard.press('End'); await sub.pressSequentially('（对照往届样例）', { delay: 110 }); await sleep(1200); } catch (_) { clip.shot(8, '（没找到副标题输入框）'); }
    await snap(page, 'C1');
    const save = btn(page, /^💾 保存$/);
    try { await bringIntoView(page, save); clip.shot(8, '改完点「💾 保存」——不保存，切到别的页修改会丢'); await click(page, save, { before: 900, after: 2500 }); } catch (_) { /* 无保存 */ }
    await click(page, btn(page, /← 返回总览/), { before: 900, after: 2500 });
    await snap(page, 'C2');
    await clip.stop();
  }

  if (stages.has('D')) {
    await enterLesson(page, 1, 'ppt'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-03-配图预检并开始出图');
    const one = btn(page, /本节批量配图/);
    clip.shot(9, '文字定稿之后再配图——先改字后配图，不然图白配了'); await moveTo(page, one, { settle: 2500 });
    clip.shot(10, '点「🖼 本节批量配图」：先弹出「配图提示词预检」，每页打算画什么都列在这里'); await click(page, one, { before: 800, after: 1500 });
    const modalTitle = page.locator('text=/配图提示词预检/').first();
    await modalTitle.waitFor({ timeout: 120000 }); await sleep(2500);
    const first = page.locator('textarea').filter({ hasText: /画面无任何文字|无任何文字/ }).first();
    await moveTo(page, first, { settle: 2000 });
    const box = await first.boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height + 60, { steps: 8 }); await scrollBy(page, 600, { steps: 14, pause: 130 }); await sleep(2200); await scrollBy(page, -600, { steps: 10, pause: 90 });
    clip.shot(11, '可以直接改某一页的描述：在 P1 末尾加一句'); await click(page, first, { before: 800, after: 300 });
    await page.keyboard.press('Control+End'); await first.pressSequentially('，桌角立着一块写有场次号的小场记板', { delay: 90 }); await sleep(1500);
    clip.shot(11, '右上角「AI 重排意象（仅提示词）」：改过锚点库之后用，让它按新的重写一遍——不出图、不花出图额度（这里不点）'); await moveTo(page, btn(page, /AI 重排意象/), { settle: 3000 });
    await snap(page, 'D1');
    const go = btn(page, /保存并开始生成/);
    clip.shot(11, `满意了，点「${(await go.innerText()).trim()}」`); await click(page, go, { before: 1200, after: 5000 });
    clip.shot(12, '任务台里出现配图任务，逐页出图'); await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 800 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 3000 }); } catch (_) { /* 还没出现 */ }
    await sleep(12000); await snap(page, 'D2');
    await clip.stop();
    console.log('  任务台：' + (await jobRows(page)).slice(0, 4).join(' ‖ '));
    const sec = await waitIdle(page, 40, '第 1 节配图'); console.log(`  （不录）第 1 节配图跑完：${sec} 秒`);
    await sleep(3000); await snap(page, 'D3');
  }

  if (stages.has('D2')) {   // （不录）第 1 节补缺重试：上游繁忙导致部分页失败时用
    await enterLesson(page, 1, 'ppt');
    const one = btn(page, /本节批量配图/); await one.scrollIntoViewIfNeeded(); await one.click();
    await page.locator('text=/配图提示词预检/').first().waitFor({ timeout: 120000 }); await sleep(2500);
    const go = btn(page, /保存并开始生成/); console.log('  点：' + (await go.innerText()).trim()); await go.click(); await sleep(8000);
    const sec = await waitIdle(page, 40, '第 1 节补缺'); console.log(`  （不录）第 1 节补缺跑完：${sec} 秒`);
    await sleep(3000); await snap(page, 'D4');
    console.log('  任务台：' + (await jobRows(page)).slice(0, 8).map((t) => t.slice(0, 40)).join(' ‖ '));
  }

  if (stages.has('F')) {
    await enterLesson(page, 1, 'ppt'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-04-看配图与三个配图按钮');
    clip.shot(12, '第 1 节的图出齐了：切到「🖼 视觉预览」逐页看——画面里是分镜稿、场记板、数位板，是这门课的东西'); await click(page, btn(page, /🖼 视觉预览/), { before: 1000, after: 4000 });
    for (let i = 0; i < 5; i += 1) { await scrollBy(page, 520, { steps: 14, pause: 120 }); await sleep(2600); }
    await snap(page, 'F1');
    await id(page, 'wb-host').evaluate((el) => { const sc = [el, ...el.querySelectorAll('*')].find((n) => n.scrollHeight > n.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(n).overflowY)); if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' }); }); await sleep(1800);
    clip.shot(13, '以后要换图，认准这三个按钮：①本节批量配图——只配这一节');
    await moveTo(page, btn(page, /本节批量配图/), { settle: 2600 });
    clip.shot(13, '②全部节补缺配图——只给还没图的页配'); await moveTo(page, btn(page, /全部节补缺配图/), { settle: 2600 });
    clip.shot(13, '③全部节重新配图——把已有的图全换掉，改了锚点库之后才用'); await moveTo(page, btn(page, /全部节重新配图/), { settle: 2600 });
    const fill = btn(page, /全部节补缺配图/);
    clip.shot(14, `其余 5 节一次配完：点「${(await fill.innerText()).trim()}」→ 预检 → 保存并开始生成`); await click(page, fill, { before: 900, after: 1500 });
    await page.locator('text=/配图提示词预检/').first().waitFor({ timeout: 180000 }); await sleep(3000);
    await snap(page, 'F2');
    const go = btn(page, /保存并开始生成/);
    await click(page, go, { before: 2000, after: 6000 });
    await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 800 }); await sleep(8000);
    await snap(page, 'F3');
    await clip.stop();
    const sec = await waitIdle(page, 120, '全部节补缺配图'); console.log(`  （不录）全部节补缺配图跑完：${sec} 秒`);
    await sleep(3000); await snap(page, 'F4');
  }

  // G：部署 215ca45（批量守护）后的新关键镜头——批量中断与一键续跑。替代 clip-01 后半段"关掉页面任务还在"的旧说法
  if (stages.has('G')) {
    await enterLesson(page, 1, 'ppt'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-05-批量中断与一键续跑');
    const fill = btn(page, /全部节补缺配图/);
    clip.shot(15, `其余几节还缺图：点「${(await fill.innerText()).trim()}」→ 预检 → 保存并开始生成`); await click(page, fill, { before: 1200, after: 1500 });
    await page.locator('text=/配图提示词预检/').first().waitFor({ timeout: 180000 }); await sleep(3000);
    await click(page, btn(page, /保存并开始生成/), { before: 1500, after: 5000 });
    clip.shot(16, '状态栏如实提示：批量进行中请保持本页打开、电脑不要合盖（系统已自动申请屏幕常亮）');
    try { await moveTo(page, id(page, 'wb-status-line'), { settle: 3500 }); } catch (_) { /* 无状态栏 */ }
    await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 800 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 2500 }); } catch (_) { /* 还没出现 */ }
    await sleep(40000);
    await snap(page, 'G1');
    clip.shot(17, '【关键镜头】万一页面被关了（或电脑睡着了）：关页面前浏览器会先弹提醒（原生提示框，录屏里看不到，后期加字幕）'); await sleep(1500);
    await page.goto('about:blank'); await sleep(6000);
    clip.shot(18, '重新打开，回到这门课的课件页');
    await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(3000);
    try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await click(page, back, { before: 600, after: 2500 }); } } catch (_) { /* 首页 */ }
    await click(page, page.locator('.yk-wall > *', { hasText: '·演示' }).first(), { before: 1000, after: 5000 });
    if (!(await id(page, 'wb-lesson-1').isVisible().catch(() => false))) await click(page, id(page, 'wb-tab-lesson'), { before: 600, after: 1500 });
    await click(page, id(page, 'wb-lesson-1'), { before: 600, after: 1500 }); await click(page, id(page, 'wb-product-ppt'), { before: 800, after: 4000 });
    const banner = id(page, 'ppt-images-interrupted');
    const seen = await banner.isVisible().catch(() => false);
    console.log('  续跑横幅：' + (seen ? (await banner.innerText()).replace(/\s+/g, ' ').slice(0, 120) : '【没出现】'));
    await snap(page, 'G2');
    if (seen) {
      await bringIntoView(page, banner);
      clip.shot(19, '橙色横幅：上次批量配图中途停了，还有 N 页没图；已经出好的图都在，不会重做'); await moveTo(page, banner, { settle: 4000 });
      const go = banner.getByRole('button', { name: /继续配图/ }).first();
      clip.shot(20, `点「${(await go.innerText()).trim()}」→ 预检 → 保存并开始生成，接着跑`); await click(page, go, { before: 1200, after: 1500 });
      await page.locator('text=/配图提示词预检/').first().waitFor({ timeout: 180000 }); await sleep(2500);
      await click(page, btn(page, /保存并开始生成/), { before: 1500, after: 6000 });
      await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 800 });
      try { await moveTo(page, id(page, 'wb-job'), { settle: 3000 }); } catch (_) { /* 还没出现 */ }
      await sleep(10000);
    } else clip.shot(19, '（续跑横幅没出现——录后排查）');
    await snap(page, 'G3');
    await clip.stop();
    if (!seen) throw new Error('续跑横幅没出现');
    const sec = await waitIdle(page, 90, '续跑补缺配图'); console.log(`  （不录）续跑补缺配图跑完：${sec} 秒`);
    await sleep(3000); await snap(page, 'G4');
    const left = await btn(page, /全部节补缺配图/).innerText().catch(() => '');
    console.log('  跑完后按钮：' + left.trim());
  }

  await context.close();
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
