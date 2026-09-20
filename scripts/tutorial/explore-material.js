#!/usr/bin/env node
'use strict';
/** explore-material.js — 只看不动：进已有课程的「课程 → 备课资料 / 教学进度表」，分段截图，列出 file input 与区块标题。 */
const fs = require('fs'); const path = require('path');
const { openBrowser, BASE, sleep } = require('./recorder');
const SHOTS = process.env.YUKE_TUTORIAL_SCRATCH || path.join(require('os').tmpdir(), 'yuke-tutorial-explore');
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { context, page } = await openBrowser({ headless: true, mask: false });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
  await page.locator('.yk-wall > *', { hasText: process.argv[2] || '现代都市漫剧' }).first().click(); await sleep(5000);
  await id(page, 'wb-tab-course').click(); await sleep(1500);
  const pages = (process.argv[3] || 'material,schedule').split(',').map((t) => [`wb-course-${t}`, t]);   // 第二个参数：课程级页面，如 pptRefs
  for (const [tid, tag] of pages) {
    await id(page, tid).click(); await sleep(3500);
    const host = id(page, 'wb-host');
    const info = await host.evaluate((el) => { const sc = [el, ...el.querySelectorAll('*')].find((n) => n.scrollHeight > n.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(n).overflowY)); return { sh: sc ? sc.scrollHeight : 0, ch: sc ? sc.clientHeight : 0, cls: sc ? sc.className : '' }; });
    console.log(`[${tag}] 滚动容器 class=「${info.cls}」 scrollHeight=${info.sh} clientHeight=${info.ch}`);
    const heads = await host.locator('h2, h3, h4, strong').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40)).filter(Boolean));
    console.log(`[${tag}] 区块标题：` + [...new Set(heads)].slice(0, 40).join(' | '));
    const fi = await page.locator('input[type=file]').evaluateAll((els) => els.map((e) => ({ accept: e.accept, multiple: e.multiple, dir: e.hasAttribute('webkitdirectory') })));
    console.log(`[${tag}] file input：` + JSON.stringify(fi));
    const box = await host.boundingBox();
    for (let i = 0; i < 5; i++) { await page.screenshot({ path: path.join(SHOTS, `20-${tag}-${i}.png`) }); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, 620); await sleep(700); }
    const btns = await host.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 28)).filter(Boolean));
    console.log(`[${tag}] 按钮：` + [...new Set(btns)].join(' | '));
  }
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
