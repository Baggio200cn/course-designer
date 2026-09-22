#!/usr/bin/env node
'use strict';
/** fetch_zip.js — 用已登录的录制浏览器把演示课「只下载课件 zip」的下载地址截下来，再用同一登录态直接请求保存（不走页面跳转）。
 *  用法：node fetch_zip.js <课程名关键词> <保存路径> [ppt|all] */
const fs = require('fs');
const C = require('./common'); const { R, id } = C; const { sleep } = R;
(async () => {
  const [key, out, kind = 'ppt'] = process.argv.slice(2);
  const { context, page } = await R.openBrowser({ headless: true, mask: false });
  await C.toHome(page);
  await page.locator('.yk-wall > *', { hasText: key }).first().click(); await sleep(5000); await C.closeDrawer(page);
  try { const x = id(page, 'v48-goal-close'); if (await x.isVisible({ timeout: 1000 })) await x.click(); } catch (_) { /* 无 */ }
  page.on('dialog', (d) => d.accept().catch(() => {}));
  let url = '';
  page.on('request', (r) => { const u = r.url(); if (/zip|download|export/i.test(u) && !url) url = u; });
  context.on('page', (p) => { const u = p.url(); if (/zip|download|export/i.test(u) && !url) url = u; });
  await id(page, 'v48-drawer-toggle').click(); await sleep(2000);
  const btn = kind === 'ppt' ? id(page, 'zip-ppt-only') : page.getByRole('button', { name: /下载整个课程库/ }).first();
  const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await btn.click().catch(() => {});
  const d = await dl;
  if (d) { console.log('download 事件：' + d.url()); try { await d.saveAs(out); console.log('已保存（download）：' + out); await context.close().catch(() => {}); process.exit(0); } catch (e) { url = url || d.url(); console.log('saveAs 失败，改走请求：' + e.message.slice(0, 80)); } }
  await sleep(1500);
  if (!url) throw new Error('没截到下载地址');
  console.log('下载地址：' + url);
  const resp = await context.request.get(url, { timeout: 300000 });
  if (!resp.ok()) throw new Error('HTTP ' + resp.status());
  fs.writeFileSync(out, await resp.body()); console.log('已保存（请求）：%s（%d KB）', out, Math.round(fs.statSync(out).size / 1024));
  await context.close().catch(() => {}); process.exit(0);
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
