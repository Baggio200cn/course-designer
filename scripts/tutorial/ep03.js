#!/usr/bin/env node
'use strict';
/**
 * ep03.js — 第 03 集 · 教学进度表
 *   A clip-01 课程 → 教学进度表：看自动带过来的表头 → 点「✨ 生成进度表」→ 看任务台（前 20 秒）
 *   B （不录）等生成完成
 *   R （不录）重新生成一份干净的进度表（重录 clip-02 前用；会覆盖当前进度表，只用于演示课）
 *   C clip-02 浏览预览文档 → 切「✏ 编辑」→ 改一格教学内容 → 「💾 保存并确认」→ 回「课次」页签看 6 次课
 * 用法：node scripts/tutorial/ep03.js [A,B,C]
 */
const path = require('path');
const R = require('./recorder');
const { sleep, click, moveTo, scrollBy } = R;
const EP = '03-教学进度表';
const COURSE = '现代都市漫剧创作与数字视听全流程实训·演示';
const MASK = { accountName: '演示老师', onlyCourses: [COURSE], hideText: '\\s*·\\s*不限额' };
const SCRATCH = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const btn = (page, re) => page.getByRole('button', { name: re }).first();
const stages = new Set((process.argv[2] || 'A,B,C').split(',').map((s) => s.trim().toUpperCase()));
const snap = (page, n) => page.screenshot({ path: path.join(SCRATCH, `ep03-${n}.png`) }).catch(() => {});

async function toHome(page) {
  await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const sp = page.locator('.yk-splash').first(); if (await sp.isVisible({ timeout: 1200 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 无开屏 */ }
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
}
async function enterCourse(page) {
  await toHome(page);
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-course').click(); await sleep(1500);
}
async function hoverHost(page) { const b = await id(page, 'wb-host').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 }); }
async function bringIntoView(page, locator) { await locator.scrollIntoViewIfNeeded(); await sleep(900); }

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  const gen = () => btn(page, /生成进度表/);

  if (stages.has('A')) {
    await enterCourse(page); await page.mouse.move(900, 500);
    const clip = await R.startClip(page, EP, 'clip-01-生成进度表');
    clip.shot(1, '「课程」页签 → 左栏点「教学进度表」'); await sleep(1500);
    await click(page, id(page, 'wb-course-schedule'), { before: 900, after: 3500 });
    clip.shot(2, '表头已从基本信息带过来：总学时 12、每次课 2 学时（不用再填一遍）'); await hoverHost(page); await sleep(3000);
    await snap(page, 'A1');
    const g = gen(); await bringIntoView(page, g);
    if (/重新生成/.test(await g.innerText())) throw new Error('进度表已存在——本脚本不覆盖，先人工确认');
    clip.shot(3, '点「✨ 生成进度表」'); await click(page, g, { before: 1000, after: 3000 });
    clip.shot(4, '底部任务台：这一行在跑；可以去忙别的，刷新不丢');
    try { await moveTo(page, id(page, 'wb-job'), { settle: 2500 }); } catch (_) { /* 还没出现 */ }
    await sleep(14000);
    await snap(page, 'A2');
    await clip.stop();
  }

  if (stages.has('B')) {
    if (!stages.has('A')) { await enterCourse(page); await id(page, 'wb-course-schedule').click(); await sleep(3500); }
    const t0 = Date.now(); let done = false;
    while (Date.now() - t0 < 12 * 60000) {
      const txt = await gen().innerText().catch(() => ''); const dis = await gen().isDisabled().catch(() => true);
      if (/重新生成/.test(txt) && !dis) { done = true; break; }
      await sleep(5000);
    }
    console.log(`  （不录）等生成：${done ? '完成' : '超时'}，${Math.round((Date.now() - t0) / 1000)} 秒`);
    await snap(page, 'B1');
    if (!done) throw new Error('进度表 12 分钟未生成，先排查');
  }

  if (stages.has('R')) {
    await enterCourse(page); await id(page, 'wb-course-schedule').click(); await sleep(3500);
    const g = gen(); await bringIntoView(page, g);
    if (!/重新生成/.test(await g.innerText())) throw new Error('还没有进度表，用 A 阶段');
    page.once('dialog', (d) => d.accept());
    await g.click(); await sleep(8000);
    const t0 = Date.now(); let done = false;
    while (Date.now() - t0 < 12 * 60000) { if (await gen().isEnabled().catch(() => false)) { done = true; break; } await sleep(5000); }
    console.log(`  （不录）重新生成：${done ? '完成' : '超时'}，${Math.round((Date.now() - t0) / 1000) + 8} 秒；按钮=「${(await btn(page, /保存并/).innerText().catch(() => '?')).trim()}」`);
    await snap(page, 'R1');
    if (!done) throw new Error('重新生成超时');
  }

  if (stages.has('C')) {
    if (!stages.has('B')) { await enterCourse(page); await id(page, 'wb-course-schedule').click(); await sleep(3500); }
    const preview = btn(page, /👁 预览/);
    await hoverHost(page);
    const clip = await R.startClip(page, EP, 'clip-02-校对保存并确认');
    const guard = page.locator('text=/反编造保护已生效/').first();
    if (await guard.count()) { await bringIntoView(page, guard); clip.shot('4a', '绿框「反编造保护」：AI 想自己填的学时数，被系统强制改回你填的值'); await moveTo(page, guard, { settle: 3500 }); }
    await bringIntoView(page, preview); await hoverHost(page);
    clip.shot(5,'生成完成：预览文档——课程信息、教学目的、6 次课的进度表，慢慢往下看'); await sleep(2500);
    for (let i = 0; i < 4; i += 1) { await scrollBy(page, 520, { steps: 14, pause: 120 }); await sleep(2200); }
    await snap(page, 'C1');
    const edit = btn(page, /✏ 编辑/);
    await bringIntoView(page, edit);
    clip.shot(6, '要改？点「✏ 编辑」，表格直接可改'); await click(page, edit, { before: 900, after: 2500 });
    const cell = page.locator('textarea[placeholder="教学内容"]').first();
    await bringIntoView(page, cell);
    clip.shot(7, '改第 1 次课的「教学内容」——这一列就是课次标题，改了左栏跟着变'); await click(page, cell, { before: 800, after: 400 });
    await page.keyboard.press('Control+End'); await cell.pressSequentially('（含往届案例赏析）', { delay: 110 }); await sleep(1500);
    await snap(page, 'C2');
    const save = btn(page, /💾 保存并确认|💾 保存并复检标题/);
    await bringIntoView(page, save);
    clip.shot(8, `点「${(await save.innerText()).trim()}」`); await click(page, save, { before: 900, after: 5000 });
    clip.shot(9, '保存成功后自动跳到「课次」页签：左栏出现 6 次课，教学设计已解锁（停 3 秒）'); await sleep(3000);
    await snap(page, 'C3');
    if (!(await id(page, 'wb-lesson-1').isVisible().catch(() => false))) await click(page, id(page, 'wb-tab-lesson'), { before: 900, after: 3500 });
    try { await moveTo(page, id(page, 'wb-lesson-1'), { settle: 1500 }); await moveTo(page, id(page, 'wb-lesson-6'), { settle: 2000 }); } catch (_) { /* 课次数不符，录后检查 */ }
    await snap(page, 'C4');
    await clip.stop();
    const n = await page.locator('[data-testid^="wb-lesson-"]').count();
    console.log(`  课次数：${n}`);
  }

  await context.close();
})().catch(async (e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
