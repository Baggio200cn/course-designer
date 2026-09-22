#!/usr/bin/env node
'use strict';
/** ep00-splash.js — 录应用自带的完整版开屏动画（标识描线 → 字样升起），作第 00 集 5 秒片头。
 *  完整版只在"该版本第一次进入"时播：录前清掉 localStorage 里的 yk:splashVer。隐藏「点击任意处跳过」。 */
const R = require('./recorder');
const { sleep } = R;
(async () => {
  // 隐藏「跳过」提示与右下角「晨报」浮标（它没有 id，按 title 前缀选）
  const { context, page } = await R.openBrowser({ headless: true, mask: { hideSelectors: ['.yk-splash-skip', 'div[title^="最新："]'] } });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');
  await context.addInitScript(() => { try { localStorage.removeItem('yk:splashVer'); } catch (_) { /* ignore */ } });
  await page.goto('about:blank');
  const clip = await R.startClip(page, '00-总览', 'clip-00-开屏动画');
  clip.shot(0, '开屏动画：标识描线 → 圆点 → 「驭课 Agent」升起 → 副标（完整版，约 9 秒后自动淡出）');
  await page.goto(`${R.BASE}/`, { waitUntil: 'domcontentloaded' });
  await sleep(11500);
  clip.shot(0, '淡出后进入「我的课程」');
  await sleep(1500);
  await clip.stop();
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
