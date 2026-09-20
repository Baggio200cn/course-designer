#!/usr/bin/env node
'use strict';
/**
 * login.js — 打开录制专用的浏览器窗口，停在驭课登录页，等老师**亲手**输入邀请码登录。
 *   本脚本不读、不写、不显示邀请码；只轮询"登录 cookie 是否出现"，出现即保存登录态并关闭窗口。
 *   登录态存在仓库之外的专用资料目录（recorder.PROFILE），全部录完后删除该目录即可。
 * 用法：node scripts/tutorial/login.js
 */
const { openBrowser, isLoggedIn, BASE, PROFILE, sleep } = require('./recorder');

(async () => {
  const { context, page } = await openBrowser({ headless: false, mask: false });
  if (await isLoggedIn(context)) { console.log('已有登录态，无需再登录。'); await context.close(); return; }
  await page.goto(`${BASE}/login.html`, { waitUntil: 'domcontentloaded' });
  console.log('已打开登录页——请在弹出的浏览器窗口里输入邀请码并点「进入」（10 分钟内）。');
  const deadline = Date.now() + 10 * 60000;
  while (Date.now() < deadline) {
    if (await isLoggedIn(context)) {
      await sleep(1500);
      console.log('✓ 登录态已保存到专用资料目录：' + PROFILE);
      await context.close();
      return;
    }
    await sleep(1000);
  }
  console.log('✗ 10 分钟内没有检测到登录，窗口关闭。需要时重新运行本脚本。');
  await context.close();
  process.exitCode = 1;
})().catch((e) => { console.error('✗ ' + (e && e.message || e)); process.exit(1); });
