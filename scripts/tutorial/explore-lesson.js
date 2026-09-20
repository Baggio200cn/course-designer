#!/usr/bin/env node
'use strict';
/** explore-lesson.js — 只看不动：进演示课「课次 → 第 N 节 → 某产物页签」，分段截图，列出按钮 / 输入框 / 「生成」菜单项。
 *  用法：node scripts/tutorial/explore-lesson.js [节号=1] [产物=design] */
const fs = require('fs'); const path = require('path');
const { openBrowser, BASE, sleep } = require('./recorder');
const SHOTS = process.env.YUKE_TUTORIAL_SCRATCH || path.join(require('os').tmpdir(), 'yuke-tutorial-explore');
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
const N = process.argv[2] || '1'; const PRODUCT = process.argv[3] || 'design';
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { context, page } = await openBrowser({ headless: true, mask: false });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-lesson').click(); await sleep(1500);
  await id(page, `wb-lesson-${N}`).click(); await sleep(2500);
  await id(page, `wb-product-${PRODUCT}`).click(); await sleep(3500);
  const host = id(page, 'wb-host');
  const heads = await host.locator('h2, h3, h4, summary').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50)).filter(Boolean));
  console.log('区块标题：' + [...new Set(heads)].join(' | '));
  const btns = await host.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => ((e.disabled ? '⊘' : '') + (e.innerText || '').trim().replace(/\s+/g, ' ')).slice(0, 34)).filter(Boolean));
  console.log('按钮：' + [...new Set(btns)].join(' | '));
  const fields = await host.locator('input:not([type=file]), textarea, select').evaluateAll((els) => els.filter((e) => e.offsetParent).slice(0, 40).map((e) => {
    const prev = e.previousElementSibling; const wrap = e.closest('label') || e.parentElement;
    return `${((prev && prev.innerText) || (wrap && wrap.innerText) || '').replace(/\s+/g, ' ').slice(0, 18)}〔${e.tagName.toLowerCase()}${e.type ? ':' + e.type : ''}〕=「${String(e.value || '').slice(0, 30)}」 ph=「${(e.placeholder || '').slice(0, 24)}」`;
  }));
  console.log('字段：\n  ' + fields.join('\n  '));
  const foot = await page.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent && e.getBoundingClientRect().top > 800 && e.getBoundingClientRect().top < 870).map((e) => (e.disabled ? '⊘' : '') + (e.innerText || '').trim()));
  console.log('底栏按钮：' + foot.join(' | '));
  const box = await host.boundingBox();
  for (let i = 0; i < 4; i += 1) { await page.screenshot({ path: path.join(SHOTS, `30-${PRODUCT}${N}-${i}.png`) }); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, 600); await sleep(700); }
  await id(page, 'wb-generate').click(); await sleep(1500);
  const items = await page.locator('[role="menuitem"], [role="menu"] button, .wb-gen-menu *').evaluateAll((els) => els.filter((e) => e.offsetParent && e.children.length <= 2).map((e) => ((e.disabled || e.getAttribute('aria-disabled') === 'true' ? '⊘' : '') + (e.innerText || '').trim().replace(/\s+/g, ' ')).slice(0, 60)).filter(Boolean));
  console.log('「生成」菜单：\n  ' + [...new Set(items)].join('\n  '));
  await page.screenshot({ path: path.join(SHOTS, `30-${PRODUCT}${N}-menu.png`) });
  await page.keyboard.press('Escape');
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
