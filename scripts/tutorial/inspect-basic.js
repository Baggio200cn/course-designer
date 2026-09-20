#!/usr/bin/env node
'use strict';
/** inspect-basic.js — 只看不动：进演示课「课程 → 备课资料」，打印基本信息各字段的当前值 + 提取区按钮状态。 */
const path = require('path');
const { openBrowser, BASE, sleep } = require('./recorder');
const SHOTS = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
(async () => {
  const { context, page } = await openBrowser({ headless: true, mask: false });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-course').click(); await sleep(1200);
  await id(page, 'wb-course-material').click(); await sleep(3500);
  const host = id(page, 'wb-host');
  const fields = await host.locator('input:not([type=file]), textarea, select').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => {
    const wrap = e.closest('label') || e.parentElement; const prev = e.previousElementSibling;
    const label = ((prev && prev.innerText) || (wrap && wrap.innerText) || '').replace(/\s+/g, ' ').slice(0, 16);
    return `${label} = 「${String(e.value || '').slice(0, 40)}」`;
  }));
  console.log('字段：\n  ' + fields.join('\n  '));
  const btns = await host.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 28)).filter(Boolean));
  console.log('按钮：' + [...new Set(btns)].join(' | '));
  const hint = await host.locator('text=/将生成\\s*\\d+\\s*次课/').first().innerText().catch(() => '');
  console.log('课次提示：' + hint);
  await page.screenshot({ path: path.join(SHOTS, 'inspect-basic.png') });
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
