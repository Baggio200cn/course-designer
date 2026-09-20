#!/usr/bin/env node
'use strict';
/**
 * ep08.js — 第 08 集 · 复核、确认与下载成品
 *   A clip-01 讲稿批量复核：✅⚠❌ → 点开一条 ⚠ 看原因 →「预览/去修」跳到那一节 → 对一条 ✅ 点「不满意」看原因面板（只看不提交）
 *   B clip-02 处理 ⚠：第 3 节讲稿看过后点右下角「确认」；（不录）第 5 节同样确认
 *   Z （不录）第 3、5 节测验补做并确认
 *   C clip-03 任务台「问题」页签 → 点一条「打开」
 *   D clip-04 「▤ 课程信息」→ 课程库 →「📦 只下载课件 zip」→ 指「下载整个课程库 zip」；回批量复核指「📁 全部导出」
 * 用法：node scripts/tutorial/ep08.js <阶段,阶段>
 */
const fs = require('fs'); const path = require('path');
const C = require('./common');
const { R, id, btn, enterLesson, hoverHost, bringIntoView, jobRows, waitIdle, openBatch, openBatchQuiet } = C;
const { sleep, click, moveTo, scrollBy } = R;
const EP = '08-复核确认与下载';
const snap = C.snapper('ep08');
const stages = new Set((process.argv[2] || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: C.MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  C.attachDialogLog(page);

  if (stages.has('A')) {
    await enterLesson(page, 1, 'lecture'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-01-批量复核怎么看');
    await openBatch(page, clip, 1, '1a', '课堂讲稿');
    const sum = page.locator('text=/✅ 通过 \\d+/').first(); await bringIntoView(page, sum);
    clip.shot(1, '每次批量跑完，面板下面有一段「批量复核」。系统对每一份做了检查，分三种：✅ 通过 / ⚠ 待看 / ❌ 有问题'); await moveTo(page, sum, { settle: 4000 });
    console.log('  复核汇总：' + (await sum.locator('xpath=..').innerText()).replace(/\s+/g, ' ').slice(0, 120));
    const warnRow = page.locator('li', { hasText: '⚠ 待看' }).first();
    if (await warnRow.count()) {
      await bringIntoView(page, warnRow);
      const probs = warnRow.getByRole('button', { name: /\d+ 个问题/ }).first();
      clip.shot(2, '先看打叉和感叹号的（它们排在最前面）。点「N 个问题」能看到原因：哪些标着「🔧可自动修」，哪些「👤需老师定」'); await click(page, probs, { before: 1200, after: 2500 });
      await moveTo(page, warnRow.locator('ul li').first(), { settle: 4000 });
      await snap(page, 'A1');
      clip.shot(2, '点「预览/去修」：直接把这一节载入下面的精修区，在那里读、手改，或让 AI 改'); await click(page, warnRow.getByRole('button', { name: /预览\/去修/ }).first(), { before: 1200, after: 4500 });
      await snap(page, 'A2');
      await sleep(2500);
    } else clip.shot(2, '（本次没有 ⚠ / ❌ 的节）');
    const okRow = page.locator('li', { hasText: '✅ 通过' }).first();
    await bringIntoView(page, okRow);
    clip.shot(3, '打勾的抽查就行。但机器说通过，不等于你满意——哪一份你觉得不行，点「不满意」'); await click(page, okRow.getByRole('button', { name: /^不满意$/ }).first(), { before: 1500, after: 2500 });
    const modal = page.locator('.v2-modal').first();
    clip.shot(3, '点选原因就行，不用写字：同一类毛病累计 2 次进评分卡、3 次成为永久考题，以后它会自己拦（演示里只看不提交）'); await moveTo(page, modal.locator('label').first(), { settle: 1800 });
    try { await moveTo(page, modal.locator('label').nth(3), { settle: 1800 }); await moveTo(page, modal.getByRole('button', { name: /记录不满意/ }), { settle: 2500 }); } catch (_) { /* 原因项不足 */ }
    await snap(page, 'A3');
    await click(page, modal.getByRole('button', { name: /^关闭$/ }), { before: 1000, after: 1500 });
    await clip.stop();
  }

  if (stages.has('B')) {
    await enterLesson(page, 3, 'lecture'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-02-待看的节看过后确认');
    clip.shot(4, '⚠ 的节不会被「全部确认」带过去——要你自己看过。第 3 节：读一遍，该改的改'); await hoverHost(page); await sleep(2000);
    const ta = page.locator('textarea').filter({ hasText: /课堂讲稿|教师讲述/ }).first();
    try { await bringIntoView(page, ta); const tb = await ta.boundingBox(); await page.mouse.move(tb.x + tb.width / 2, tb.y + 200, { steps: 8 }); await scrollBy(page, 700, { steps: 16, pause: 120 }); await sleep(3000); } catch (_) { /* 无正式稿 */ }
    const confirm = id(page, 'wb-confirm');
    clip.shot(4, `没问题了，点右下角「${(await confirm.innerText()).trim()}」（有未解决的提示时会再问你一次，这是留痕，不是拦你——最终判断权在老师）`); await click(page, confirm, { before: 1300, after: 5000 });
    await moveTo(page, id(page, 'wb-lesson-3'), { settle: 2500 });
    await snap(page, 'B1');
    await clip.stop();
    await enterLesson(page, 5, 'lecture'); const c5 = id(page, 'wb-confirm');
    if (/^确认/.test((await c5.innerText()).trim())) { await c5.click(); await sleep(5000); console.log('  （不录）第 5 节讲稿：已确认 →「' + (await id(page, 'wb-confirm').innerText()).trim() + '」'); }
  }

  if (stages.has('Z')) {
    await enterLesson(page, 3, 'quiz'); await openBatchQuiet(page);
    await btn(page, /^只选未做$/).click(); await sleep(1500);
    const st = btn(page, /🚀 开始批量/); console.log('  点：' + (await st.innerText()).trim()); await st.click(); await sleep(8000);
    const sec = await waitIdle(page, 60, '补做测验'); console.log(`  （不录）补做测验跑完：${sec} 秒`);
    await enterLesson(page, 3, 'quiz'); await openBatchQuiet(page);
    const all = btn(page, /全部确认（通过的/);
    if (await all.count() && await all.isEnabled().catch(() => false)) { console.log('  点：' + (await all.innerText()).trim().slice(0, 40)); await all.click(); await sleep(7000); }
  }

  if (stages.has('C')) {
    await enterLesson(page, 1, 'ppt'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-03-任务台的问题页签');
    clip.shot(6, '还有一个地方要看：底部任务台的「问题」页签——生成失败的、AI 自动铺路生成的草稿，都会在这里提醒你'); await click(page, id(page, 'wb-console-issues'), { before: 1200, after: 2500 });
    const n = await page.locator('[data-testid="wb-issue"]').count(); console.log('  问题条数：' + n);
    if (n) {
      const first = id(page, 'wb-issue'); await moveTo(page, first, { settle: 3000 });
      console.log('  第一条：' + (await first.innerText()).replace(/\s+/g, ' ').slice(0, 140));
      const open = first.getByRole('button', { name: /打开/ }).first();
      if (await open.count()) { clip.shot(6, '点「打开」，直接带你到出问题的那一节'); await click(page, open, { before: 1200, after: 4000 }); }
    } else clip.shot(6, '（当前没有待处理的问题）');
    await snap(page, 'C1');
    await click(page, id(page, 'wb-console-jobs'), { before: 800, after: 1200 });
    await clip.stop();
  }

  if (stages.has('D')) {
    await enterLesson(page, 1, 'ppt'); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-04-课程库与下载');
    try {
      clip.shot(7, '成品在哪里拿？右上角「▤ 课程信息」'); await click(page, id(page, 'v48-drawer-toggle'), { before: 1200, after: 2800 });
      const zipPpt = id(page, 'zip-ppt-only'); await bringIntoView(page, zipPpt);
      clip.shot(7, '往下到「课程库」：确认过的材料已经自动归档在这里了'); await moveTo(page, zipPpt, { settle: 3000 });
      await snap(page, 'D1');
      const full = page.getByRole('button', { name: /下载整个课程库/ }).first();
      if (await full.count()) { clip.shot(9, '两个下载按钮。要全套交付，点「📦 下载整个课程库 zip」：包含全部环节和配图原图，会大很多，点之前系统会告诉你有多少文件、多大、要下多久（这里不点）'); await bringIntoView(page, full); await moveTo(page, full, { settle: 4000 }); }
      // 点下载放在最后：应用用"当前页跳转到 zip 地址"的方式下载，无头浏览器里这一跳会把页面带走（09-21 两次首录都断在这里）
      clip.shot(8, '只要课件，点「📦 只下载课件 zip」——包小、下载快。会先弹一个提示：「课程库共 6 个文件、约 44 MB，预计下载 1-2 分钟，开始下载？」（原生提示框，录屏里看不到，后期加字幕），点确定就开始下载');
      await moveTo(page, zipPpt, { settle: 1500 });
      page.waitForEvent('download', { timeout: 60000 }).then((dl) => { console.log('  已触发下载：' + dl.suggestedFilename()); return dl.cancel(); }).catch(() => {});
      await zipPpt.click().catch(() => {}); await sleep(4000);
    } catch (e) { console.log('  （片段内异常：' + String(e.message).slice(0, 80) + '）'); }
    await clip.stop().catch(() => {});
  }

  if (stages.has('E')) {
    await enterLesson(page, 1, 'ppt'); await openBatchQuiet(page);
    const expAll = btn(page, /📁 全部导出/); await bringIntoView(page, expAll); await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-05-重新配图后先全部导出');
    clip.shot(11, '最后一个提醒：如果你刚重新配过图，先到课件的批量复核这里点一次「📁 全部导出」，再去下载，拿到的才是带新图的版本'); await moveTo(page, expAll, { settle: 5000 });
    await snap(page, 'E1');
    await clip.stop();
  }

  await Promise.race([context.close().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  process.exit(0);
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
