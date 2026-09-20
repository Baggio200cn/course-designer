#!/usr/bin/env node
'use strict';
/** explore-create.js — 不录像、不提交：打开「新建课程」表单，列出输入框与按钮，截图。 */
const fs = require('fs'); const path = require('path');
const { openBrowser, BASE, sleep } = require('./recorder');
const SHOTS = process.env.YUKE_TUTORIAL_SCRATCH || path.join(require('os').tmpdir(), 'yuke-tutorial-explore');
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const { context, page } = await openBrowser({ headless: true, mask: false });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 已在首页 */ }
  await page.getByRole('button', { name: /新建课程/ }).first().click(); await sleep(2500);
  await page.screenshot({ path: path.join(SHOTS, '10-create-form.png'), fullPage: false });
  const fields = await page.locator('input, textarea, select').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => ({ tag: e.tagName, type: e.type || '', name: e.name || '', ph: e.placeholder || '', id: e.id || '', label: (e.closest('label') && e.closest('label').innerText || (e.previousElementSibling && e.previousElementSibling.innerText) || '').replace(/\s+/g, ' ').slice(0, 30), value: String(e.value || '').slice(0, 20) })));
  console.log('表单字段：'); fields.forEach((f, i) => console.log(`  ${i}. <${f.tag} ${f.type}> label=「${f.label}」 ph=「${f.ph}」 value=「${f.value}」`));
  const btns = await page.locator('button').evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean));
  console.log('可见按钮：' + [...new Set(btns)].join(' | '));
  const files = await page.locator('input[type=file]').count(); console.log('file input 数：' + files);
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
