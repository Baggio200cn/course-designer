#!/usr/bin/env node
'use strict';
/** inspect-jobs.js — 只读：看演示课任务台前 N 行、/api/jobs 的队列状态、/healthz。不调用任何 /api/admin/*。 */
const path = require('path');
const { openBrowser, BASE, sleep } = require('./recorder');
const SHOTS = process.env.YUKE_TUTORIAL_SCRATCH || require('os').tmpdir();
const id = (page, t) => page.locator(`[data-testid="${t}"]`).first();
(async () => {
  const { context, page } = await openBrowser({ headless: true, mask: false });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' }); await sleep(2500);
  try { const back = page.locator('button.yk-back').first(); if (await back.isVisible({ timeout: 1500 })) { await back.click(); await sleep(2500); } } catch (_) { /* 首页 */ }
  const hz = await page.evaluate(async (b) => { try { const r = await fetch(b + '/healthz'); return await r.text(); } catch (e) { return 'ERR ' + e.message; } }, BASE);
  console.log('healthz：' + hz.slice(0, 600));
  const jobs = await page.evaluate(async (b) => { try { const r = await fetch(b + '/api/jobs?limit=40'); return await r.json(); } catch (e) { return { err: e.message }; } }, BASE);
  console.log('queue：' + JSON.stringify(jobs.queue || jobs.err || null));
  const list = (jobs.jobs || jobs.data || []).slice(0, 40);
  for (const j of list) console.log(`  #${j.id} ${j.channel || j.title || ''} ${j.status} ${j.progress_text || j.stage || ''} ${String(j.error || '').slice(0, 90)} ${j.updated_at || j.finished_at || ''}`.replace(/\s+/g, ' '));
  await page.locator('.yk-wall > *', { hasText: '·演示' }).first().click(); await sleep(6000);
  const rows = (await page.locator('[data-testid="wb-job"]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').slice(0, 110));
  console.log('任务台：\n  ' + rows.slice(0, 12).join('\n  '));
  console.log('live：' + (await id(page, 'wb-console-live').innerText().catch(() => '')));
  await page.screenshot({ path: path.join(SHOTS, 'inspect-jobs.png') });
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
