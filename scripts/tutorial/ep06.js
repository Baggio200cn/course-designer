#!/usr/bin/env node
'use strict';
/**
 * ep06.js — 第 06 集 · 批量生成课件与配图
 *   P1 clip-00a 教学设计页 →「生成 ▾ → 生成全部节的教学设计」→ 批量面板 →「只选未做」→ 🚀 开始批量
 *   P2 （不录）等 5 节设计跑完
 *   P3 clip-00b 批量复核：✅⚠❌ → 「✅ 全部确认」→ 左栏第一个圆点全绿
 *   A  clip-01 课件页 →「生成全部节的教学课件」→ 开始批量 → 任务台每节一行 → 关掉页面再打开，任务还在
 *   B  （不录）等 6 节课件跑完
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

  await context.close();
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
