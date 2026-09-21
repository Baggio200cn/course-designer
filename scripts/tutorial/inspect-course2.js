#!/usr/bin/env node
'use strict';
/** inspect-course2.js — 只读：第 09 集小课的左栏圆点、问题页签、各节教学设计的确认状态。 */
const C = require('./common'); const { R, id } = C; const { sleep } = R;
(async () => {
  const { context, page } = await R.openBrowser({ headless: true, mask: false });
  await C.toHome(page);
  await page.locator('.yk-wall > *', { hasText: '漫剧分镜入门·演示' }).first().click(); await sleep(5000); await C.closeDrawer(page);
  try { const x = id(page, 'v48-goal-close'); if (await x.isVisible({ timeout: 1200 })) { await x.click(); await sleep(900); } } catch (_) { /* 没弹 */ }
  await id(page, 'wb-tab-lesson').click(); await sleep(2500);
  await id(page, 'wb-console-issues').click(); await sleep(1500);
  console.log('问题：\n  ' + (await page.locator('[data-testid="wb-issue"]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').slice(0, 130)).join('\n  '));
  for (const n of [1, 2]) { await id(page, `wb-lesson-${n}`).click(); await sleep(1500); await id(page, 'wb-product-design').click(); await sleep(3000);
    console.log(`第 ${n} 节：状态=「${(await id(page, 'wb-state').innerText().catch(() => '?')).trim()}」 右下=「${(await id(page, 'wb-confirm').innerText().catch(() => '?')).trim()}」 AI草稿标记=${await page.locator('text=/AI 草稿|未复核/').count()}`); }
  await page.screenshot({ path: require('path').join(C.SCRATCH, 'inspect-course2.png') });
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
