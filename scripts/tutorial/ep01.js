#!/usr/bin/env node
'use strict';
/**
 * ep01.js — 第 01 集 · 登录与认识工作台
 *   clip-01 登录页（只展示，不输入邀请码）
 *   clip-02 我的课程 → 进入课程 → 工作台四块导览（页签 / 左栏圆点 / 六个产物页签 / 任务台 / 课程信息抽屉 / 生成菜单）
 * 用账号里已做好的《现代都市漫剧…》课展示"有内容的工作台"，只看不改。
 */
const R = require('./recorder');
const { sleep, click, moveTo, sweep } = R;
const EP = '01-登录与认识工作台';
const COURSE = '现代都市漫剧';
const MASK = { accountName: '演示老师', onlyCourses: [COURSE], hideText: '\\s*·\\s*不限额' };
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();

async function toHome(page) {
  await page.goto(`${R.BASE}/`, { waitUntil: 'networkidle' });
  await sleep(2500);
  try { const sp = page.locator('.yk-splash').first(); if (await sp.isVisible({ timeout: 1200 })) { await sp.click(); await sleep(1200); } } catch (_) { /* 无开屏 */ }
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 已在首页 */ }
}

(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: MASK });
  if (!(await R.isLoggedIn(context))) throw new Error('没有登录态，先运行 login.js');

  // ── clip-01：登录页 ──
  await page.goto(`${R.BASE}/login.html`, { waitUntil: 'networkidle' });
  await sleep(800);
  let clip = await R.startClip(page, EP, 'clip-01-登录页');
  clip.shot(2, '登录页全貌（停 2 秒）'); await sleep(2200);
  clip.shot(2, '鼠标指向邀请码输入框'); await moveTo(page, page.locator('#code'), { settle: 1800 });
  clip.shot(2, '鼠标指向「进入」按钮（不点击；真实输入由后期字幕带过）'); await moveTo(page, page.locator('#go'), { settle: 2000 });
  await clip.stop();

  // ── clip-02：工作台导览 ──
  await toHome(page);
  await page.mouse.move(800, 450);
  clip = await R.startClip(page, EP, 'clip-02-工作台导览');
  clip.shot(3, '「我的课程」列表（停 2.5 秒）'); await sleep(2500);
  const card = page.locator('.yk-wall > *', { hasText: COURSE }).first();
  clip.shot(3, '点课程卡片进入'); await click(page, card, { before: 900, after: 4500 });
  clip.shot(4, '工作台全景（停 3 秒）'); await sleep(3000);

  clip.shot(5, '顶部两个页签：课次 ↔ 课程');
  await click(page, id(page, 'wb-tab-course'), { before: 900, after: 2600 });
  await sweep(page, [id(page, 'wb-course-material'), id(page, 'wb-course-schedule'), id(page, 'wb-course-pptRefs'), id(page, 'wb-course-report')], { dwell: 1000 });
  await click(page, id(page, 'wb-tab-lesson'), { before: 700, after: 2600 });

  clip.shot(6, '左栏：第 1 节的六个圆点逐个划过');
  const l1 = id(page, 'wb-lesson-1');
  await moveTo(page, l1, { settle: 900 });
  const dots = await l1.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => { const r = n.getBoundingClientRect(); return r.width >= 6 && r.width <= 22 && Math.abs(r.width - r.height) < 3 && n.children.length === 0; }).map((n) => { const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }).sort((a, b) => a.x - b.x).slice(0, 6));
  for (const d of dots) { await page.mouse.move(d.x, d.y + 1, { steps: 14 }); await sleep(1100); }
  clip.shot(6, `（划过了 ${dots.length} 个圆点）`);

  clip.shot(7, '点第 2 节 → 中间切换；再点「课件」「讲稿」页签');
  await click(page, id(page, 'wb-lesson-2'), { before: 800, after: 3000 });
  await click(page, id(page, 'wb-product-ppt'), { before: 800, after: 3500 });
  await click(page, id(page, 'wb-product-lecture'), { before: 800, after: 3000 });
  await click(page, id(page, 'wb-product-design'), { before: 600, after: 2200 });

  clip.shot(8, '底部任务台：过程 → 问题');
  await click(page, id(page, 'wb-console-jobs'), { before: 900, after: 2200 });
  await click(page, id(page, 'wb-console-issues'), { before: 800, after: 3000 });
  await click(page, id(page, 'wb-console-jobs'), { before: 600, after: 1500 });

  clip.shot(9, '右上角「课程信息」抽屉：打开 → 浏览 → 收起');
  await click(page, id(page, 'v48-drawer-toggle'), { before: 900, after: 2800 });
  try { await moveTo(page, id(page, 'source-mode-ctl'), { settle: 1500 }); } catch (_) { /* 抽屉里没有该控件则跳过 */ }
  try { await moveTo(page, id(page, 'zip-ppt-only'), { settle: 1500 }); } catch (_) { /* 同上 */ }
  await click(page, id(page, 'v48-drawer-close'), { before: 700, after: 1800 });

  clip.shot(10, '橙色「生成 ▾」：展开菜单，逐项划过，不点选');
  await click(page, id(page, 'wb-generate'), { before: 1000, after: 1800 });
  const items = await page.locator('[role="menuitem"], .wb-gen-menu button, .wb-menu button').all();
  if (items.length) await sweep(page, items.slice(0, 8), { dwell: 900 }); else await sleep(2500);
  clip.shot(10, `（菜单项 ${items.length} 个）`);
  await page.keyboard.press('Escape'); await sleep(600);
  await page.mouse.click(900, 520); await sleep(1500);
  await clip.stop();

  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
