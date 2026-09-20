#!/usr/bin/env node
'use strict';
/** explore-ppt.js — 不录像、不出图：①点一页卡片看「精修」长什么样 ②点「本节批量配图」看「配图提示词预检」弹窗（只看不点开始）。 */
const fs = require('fs'); const path = require('path');
const { openBrowser, BASE, sleep } = require('./recorder');
const SHOTS = process.env.YUKE_TUTORIAL_SCRATCH || path.join(require('os').tmpdir(), 'yuke-tutorial-explore');
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const dump = async (page, tag) => {
  const btns = await page.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return { t: ((e.disabled ? '⊘' : '') + (e.innerText || '').trim().replace(/\s+/g, ' ')).slice(0, 26), tid: e.getAttribute('data-testid') || '', z: Math.round(r.top) }; }).filter((b) => b.t));
  console.log(`[${tag}] 按钮：` + btns.map((b) => `${b.t}${b.tid ? '〈' + b.tid + '〉' : ''}`).join(' | ').slice(0, 1800));
  const tids = await page.locator('[data-testid]').evaluateAll((els) => [...new Set(els.filter((e) => e.offsetParent).map((e) => e.getAttribute('data-testid')))].filter((t) => !/^wb-/.test(t)));
  console.log(`[${tag}] testid：` + tids.join(', ').slice(0, 900));
};
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { context, page } = await openBrowser({ headless: true, mask: false });
  page.on('dialog', async (d) => { console.log('  [弹窗] ' + d.message().replace(/\s+/g, ' ').slice(0, 200)); await d.dismiss().catch(() => {}); });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-lesson').click(); await sleep(1500);
  await id(page, 'wb-lesson-1').click(); await sleep(2000);
  await id(page, 'wb-product-ppt').click(); await sleep(4000);
  // ① 点 P4 卡片
  await page.getByRole('button', { name: /^P4 / }).first().click(); await sleep(3500);
  await page.screenshot({ path: path.join(SHOTS, '40-ppt-refine.png') }); await dump(page, '精修');
  await page.getByRole('button', { name: /返回总览/ }).first().click(); await sleep(2500);
  await page.screenshot({ path: path.join(SHOTS, '41-ppt-after-esc.png') });
  // ② 配图预检
  const img = page.getByRole('button', { name: /本节批量配图/ }).first();
  await img.scrollIntoViewIfNeeded(); await img.click(); await sleep(9000);
  await page.screenshot({ path: path.join(SHOTS, '42-ppt-precheck.png') }); await dump(page, '预检');
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
