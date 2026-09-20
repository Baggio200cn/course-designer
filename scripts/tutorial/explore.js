#!/usr/bin/env node
'use strict';
/** explore.js — 不录像，只摸界面：列出课程卡片、关键按钮的 testid / 文本，截图存到临时目录供写分镜脚本用。 */
const fs = require('fs');
const path = require('path');
const { openBrowser, isLoggedIn, BASE, sleep } = require('./recorder');
const SHOTS = process.env.YUKE_TUTORIAL_SCRATCH || path.join(require('os').tmpdir(), 'yuke-tutorial-explore');

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { context, page } = await openBrowser({ headless: true, mask: false });
  if (!(await isLoggedIn(context))) { console.log('✗ 没有登录态，先跑 login.js'); await context.close(); process.exit(1); }
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await sleep(2500);
  // 开屏动画：点一下跳过
  try { const sp = page.locator('.yk-splash, .yk-splash-skip').first(); if (await sp.isVisible({ timeout: 1500 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 没有开屏 */ }
  // 上次停在某门课的工作台 → 先回「我的课程」
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 已在首页 */ }
  await page.screenshot({ path: path.join(SHOTS, '01-home.png') });
  const cards = await page.locator('.yk-wall > *').evaluateAll((els) => els.map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 90)));
  console.log('课程卡片：'); cards.forEach((c, i) => console.log(`  ${i + 1}. ${c}`));
  const btns = await page.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().slice(0, 24)).filter(Boolean));
  console.log('首页可见按钮：' + [...new Set(btns)].join(' | '));
  const target = process.argv[2];
  if (target) {
    const card = page.locator('.yk-wall > *', { hasText: target }).first();
    await card.click(); await sleep(6000);
    await page.screenshot({ path: path.join(SHOTS, '02-workbench.png') });
    try { await page.locator('[data-testid="wb-tab-lesson"]').click(); await sleep(3000); await page.screenshot({ path: path.join(SHOTS, '03-lessons.png') }); } catch (e) { console.log('切课次失败：' + e.message); }
    const ids = await page.locator('[data-testid]').evaluateAll((els) => [...new Set(els.filter((e) => e.offsetParent).map((e) => e.getAttribute('data-testid')))]);
    console.log('工作台 testid：' + ids.join(', '));
    const b2 = await page.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 26)).filter(Boolean));
    console.log('工作台可见按钮：' + [...new Set(b2)].join(' | '));
  }
  console.log('截图目录：' + SHOTS);
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
