#!/usr/bin/env node
'use strict';
/**
 * ep09.js — 第 09 集 · 最省事的做法：目标直达（老师 2026-09-22 同意为这一集再新建一门小课）
 *   P （不录）新建《漫剧分镜入门·演示》（4 学时 / 2 节）→ 传两份素材 → 填基本信息 → 提取并确认语境档案 → 知识层三步。进度表不做。
 *   A clip-01 空的工作台 →「生成 ▾」→ 第三组「只要课件 / 讲稿…」→ 选「只要课件」→ 看路径与预估 →「就这样开始」→ 看铺路进度 → 关闭（后台继续）
 *   B （不录）等铺路跑完（服务器端的一张单，关窗不影响；这里仍保持页面打开以便观察）
 *   C clip-02 左栏节次出现、设计圆点已是绿色（铺路产物按质检尺子自动确认）→ 任务台「问题」里的复核提醒 →「打开」读一遍 → 去「课件」页签接着做目标环节
 * 用法：node scripts/tutorial/ep09.js <P,A,B,C>
 */
const path = require('path');
const C = require('./common');
const { R, id, btn, toHome, closeDrawer, hoverHost, bringIntoView, jobRows, waitIdle } = C;
const { sleep, click, moveTo, scrollBy } = R;
const EP = '09-目标直达';
const NEW = '漫剧分镜入门·演示';
const MASK = { ...C.MASK, onlyCourses: [NEW], hideJobText: '学时分钟数' };
const MAT = path.join(R.OUT_ROOT, '_素材');
const FILES = [path.join(MAT, '01-课程大纲与教案.md'), path.join(MAT, '02-教学剧本节选-第1-2章.md')];
const snap = C.snapper('ep09');
const stages = new Set((process.argv[2] || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean));

async function enterNew(page) {
  await toHome(page);
  await page.locator('.yk-wall > *', { hasText: NEW }).first().click(); await sleep(5000);
  await closeDrawer(page);
  try { const x = id(page, 'v48-goal-close'); if (await x.isVisible({ timeout: 1200 })) { await x.click(); await sleep(900); } } catch (_) { /* 没弹 */ }
}

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  C.attachDialogLog(page);
  const host = id(page, 'wb-host');
  const field = (label) => host.locator(`xpath=.//input[preceding-sibling::*[1][starts-with(normalize-space(.),"${label}")]] | .//textarea[preceding-sibling::*[1][starts-with(normalize-space(.),"${label}")]]`).first();
  const setField = async (label, v) => { const f = field(label); await f.scrollIntoViewIfNeeded(); await f.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Delete'); await f.pressSequentially(v, { delay: 30 }); await sleep(300); };

  if (stages.has('P')) {
    await toHome(page);
    if (await page.locator('.yk-wall > *', { hasText: NEW }).count()) console.log('  课程已存在，跳过新建');
    else {
      await btn(page, /^＋ 新建课程$/).click(); await sleep(1500);
      const nameInput = page.locator('input[placeholder*="服装产品传播"]').first(); await nameInput.click(); await nameInput.pressSequentially(NEW, { delay: 30 }); await sleep(500);
      await btn(page, /创建并进入备课空间/).click(); await sleep(6000);
      try { const x = id(page, 'v48-goal-close'); if (await x.isVisible({ timeout: 1200 })) { await x.click(); await sleep(900); } } catch (_) { /* 没弹 */ }
      await page.locator('input[type=file]').first().setInputFiles(FILES); await sleep(9000);
      console.log('  已新建并上传素材');
    }
    await enterNew(page); await id(page, 'wb-tab-course').click(); await sleep(1200); await id(page, 'wb-course-material').click(); await sleep(3500);
    // 用途：第二份素材点亮「讲内容」「举例子」
    for (const label of ['讲内容', '举例子']) { const c = host.locator('select').nth(1).locator(`xpath=following::button[contains(normalize-space(.),"${label}")][1]`); if (!/✓/.test(await c.innerText().catch(() => '✓'))) { await c.click(); await sleep(900); } }
    await setField('任课教师', '演示老师'); await setField('授课班级', '2025级数字媒体艺术1班'); await setField('总学时', '4'); await setField('每次课学时', '2'); await setField('每学时分钟数', '45');   // 漏填它：保存不拦、目标直达预检也不拦，开跑后才报「缺少 1 学时分钟数」（09-22 首录）
    await btn(page, /保存基本信息/).click(); await sleep(3500);
    console.log('  基本信息：' + (await host.locator('text=/将生成\\s*\\d+\\s*次课/').first().innerText().catch(() => '?')));
    const confirmCtx = btn(page, /确认并用于后续阶段/);
    if (!(await btn(page, /^✅ 已确认$/).count())) {
      if (!(await confirmCtx.count())) { await btn(page, /从文件提取/).click(); const t0 = Date.now(); while (Date.now() - t0 < 12 * 60000) { if (!(await page.getByRole('button', { name: /正在提取/ }).count()) && await confirmCtx.count()) break; await sleep(4000); } console.log(`  语境档案提取：${Math.round((Date.now() - t0) / 1000)} 秒`); }
      await confirmCtx.scrollIntoViewIfNeeded(); await confirmCtx.click(); await sleep(4000);
      try { const x = id(page, 'v48-goal-close'); if (await x.isVisible({ timeout: 2500 })) { console.log('  档案确认后自动弹出了「这次要做什么」，先关掉（正片里从「生成 ▾」进）'); await x.click(); await sleep(900); } } catch (_) { /* 没弹 */ }
    }
    // 知识层三步
    const kp = page.locator('.v2-panel', { hasText: '知识层（一次性准备' }).last(); const kb = (re) => kp.getByRole('button', { name: re }).first();
    if (!(await kp.locator('text=/知识层就绪/').count())) {
      await kb(/① 标注素材库/).scrollIntoViewIfNeeded(); await kb(/① 标注素材库/).click();
      const t1 = Date.now(); while (Date.now() - t1 < 90000) { if (await kp.locator('summary', { hasText: '② 术语表确认' }).count()) break; await sleep(1000); }
      await kb(/全部接受主候选/).click(); await sleep(800); await kb(/💾 保存术语表/).click(); await sleep(4000);
      await kb(/生成草稿/).click(); const t2 = Date.now(); while (Date.now() - t2 < 8 * 60000) { if (await kb(/确认课程级事实/).isVisible().catch(() => false) && await kb(/生成草稿/).isEnabled().catch(() => false)) break; await sleep(3000); }
      await kb(/确认课程级事实/).click(); await sleep(5000);
    }
    console.log('  知识层：' + ((await kp.locator('text=/知识层就绪[^。]*/').first().innerText().catch(() => '未就绪')).slice(0, 60)));
    await snap(page, 'P1');
  }

  if (stages.has('A')) {
    await enterNew(page); await id(page, 'wb-tab-lesson').click(); await sleep(2500); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-01-只要课件');
    clip.shot(1, '前面几集是一步一步做的。这门新课只做完了备课资料：「课次」页签左栏是空的，进度表都还没有'); await moveTo(page, id(page, 'wb-lessons'), { settle: 3500 });
    clip.shot(2, '点「生成 ▾」，看最下面这一组：只要课件 / 讲稿 / 测验作业 / 微课…——这叫「目标直达」'); await click(page, id(page, 'wb-generate'), { before: 1200, after: 1800 });
    await moveTo(page, id(page, 'wb-gen-goal'), { settle: 3000 }); await id(page, 'wb-gen-goal').click(); await sleep(3000);
    const dlg = id(page, 'v48-goal');
    clip.shot(3, '弹出「这次要做什么」：五个目标'); await R.sweep(page, await dlg.locator('.v48-goal-card').all(), { dwell: 900 });
    clip.shot(3, '我选「📑 只要课件」'); await click(page, dlg.locator('[data-goal="ppt"]'), { before: 900, after: 3500 });
    const pathBox = id(page, 'v48-goal-path');
    console.log('  路径：' + (await pathBox.innerText()).replace(/\s+/g, ' ').slice(0, 300));
    clip.shot(4, '它把路算出来了：🤖 进度表 → 🤖 教学设计 → 👩‍🏫 课件（你来做），下面是预计调用次数和时间（粗估）'); await moveTo(page, pathBox, { settle: 5000 });
    await snap(page, 'A1');
    const go = id(page, 'v48-goal-go');
    clip.shot(4, `点「${(await go.innerText()).trim()}」`); await click(page, go, { before: 1300, after: 4000 });
    clip.shot(5, 'AI 正在铺路：整条路常驻显示，正在做的那一环在转圈。中间不用你守着'); await moveTo(page, id(page, 'v48-goal-progress'), { settle: 3000 }); await sleep(16000);
    await snap(page, 'A2');
    const close = id(page, 'v48-goal-close');
    clip.shot(5, `这一张是服务器上的单——点「${(await close.innerText()).trim()}」，甚至关掉页面都行，它照跑，回来自动接上`); await click(page, close, { before: 1500, after: 2500 });
    await click(page, id(page, 'wb-console-jobs'), { before: 700, after: 900 });
    try { await moveTo(page, id(page, 'wb-job'), { settle: 3500 }); } catch (_) { /* 还没出现 */ }
    await snap(page, 'A3');
    await clip.stop();
    console.log('  任务台：' + (await jobRows(page)).slice(0, 4).map((t) => t.slice(0, 60)).join(' ‖ '));
  }

  if (stages.has('B')) {
    if (!stages.has('A')) { await enterNew(page); await id(page, 'wb-tab-lesson').click(); await sleep(2500); }
    const sec = await waitIdle(page, 120, '目标直达铺路'); console.log(`  （不录）铺路跑完：${sec} 秒`);
    await sleep(3000); await snap(page, 'B1');
    console.log('  任务台：' + (await jobRows(page)).slice(0, 8).map((t) => t.slice(0, 60)).join(' ‖ '));
  }

  if (stages.has('C')) {
    // 09-22 实测改写：AI 铺路的教学设计是按质检尺子**自动确认**的（圆点绿色、右下角「已确认」），不是分镜稿 v1 写的"橙色待确认"；
    //   「问题」页签有一条"AI 铺路的草稿还没复核"的提醒，但没有"标记已复核"的操作（台账 B13）。解说照实讲。
    await enterNew(page); await id(page, 'wb-tab-lesson').click(); await sleep(3000); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-02-铺好的路与复核提醒');
    const n = await page.locator('[data-testid^="wb-lesson-"]').count();
    clip.shot(6, `三分钟，路铺好了：左栏出现了 ${n} 节，教学设计那个圆点已经是绿的——系统按和手动流程同一把质检尺子检查过、替你确认了`); await moveTo(page, id(page, 'wb-lesson-1'), { settle: 2500 }); await moveTo(page, id(page, 'wb-lesson-2'), { settle: 2500 });
    clip.shot(7, '但任务台「问题」页签里有一条提醒：AI 铺路的草稿还没复核'); await click(page, id(page, 'wb-console-issues'), { before: 1200, after: 2500 });
    const issue = page.locator('[data-testid="wb-issue"]:visible').first();
    if (await issue.count()) { await moveTo(page, issue, { settle: 3500 }); const open = issue.getByRole('button', { name: /打开/ }).first(); if (await open.count()) { clip.shot(8, '意思是：路它替你铺了，但读没读过，它替不了你。点「打开」，直接到那一节'); await click(page, open, { before: 1200, after: 4500 }); } }
    const head = page.locator('.v2-panel', { hasText: '教学设计内容' }).last().locator('h3', { hasText: '教学设计内容' }).first();
    try { await bringIntoView(page, head); await hoverHost(page); clip.shot(8, '读一遍：目标、重点难点、五段法……哪里不合适点「✏️ 编辑」直接改'); for (let k = 0; k < 3; k += 1) { await scrollBy(page, 560, { steps: 14, pause: 110 }); await sleep(2200); } } catch (_) { /* 无内容面板 */ }
    await snap(page, 'C1');
    clip.shot(9, '上游铺好了，目标环节是你来做的：点「课件」页签 →「生成 ▾」→「生成全部节的教学课件」，后面就和第 06 集一样'); await click(page, id(page, 'wb-product-ppt'), { before: 1200, after: 3500 });
    await click(page, id(page, 'wb-generate'), { before: 1200, after: 1800 }); await moveTo(page, id(page, 'wb-gen-batch'), { settle: 3500 });
    await snap(page, 'C2');
    await page.keyboard.press('Escape'); await sleep(500); await click(page, id(page, 'wb-generate'), { before: 300, after: 800 }).catch(() => {});
    clip.shot(9, '新课从零开始，用目标直达最省事；想每一步都自己把关，就用前面几集的做法。两种可以混着用'); await click(page, id(page, 'wb-console-jobs'), { before: 800, after: 2500 });
    await clip.stop();
  }

  await Promise.race([context.close().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
  process.exit(0);
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
