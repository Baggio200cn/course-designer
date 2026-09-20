#!/usr/bin/env node
'use strict';
/** test-clip.js — 录制管线自检：不需要登录，录一段登录页（鼠标移动 + 点击波纹），检查清晰度 / 帧率 / 分辨率。 */
const { openBrowser, startClip, moveTo, click, sleep, BASE } = require('./recorder');

(async () => {
  const { context, page } = await openBrowser({ headless: true, mask: {} });
  await page.goto(`${BASE}/login.html`, { waitUntil: 'networkidle' });
  const clip = await startClip(page, '_自检', 'test-登录页');
  clip.shot(0, '登录页静止');
  await sleep(1500);
  clip.shot(1, '鼠标移向输入框');
  await moveTo(page, page.locator('#code'), { settle: 900 });
  clip.shot(2, '鼠标移向「进入」并点击（空码，不会登录）');
  await click(page, page.locator('#go'), { before: 700, after: 1500 });
  await clip.stop();
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
