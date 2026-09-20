#!/usr/bin/env node
'use strict';
/** inspect-build.js — 只读：线上构建号（顶栏）+ healthz 队列 / Worker 状态。不调用任何 /api/admin/*。 */
const { openBrowser, BASE, sleep } = require('./recorder');
(async () => {
  const { context, page } = await openBrowser({ headless: true, mask: false });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' }); await sleep(3000);
  const top = await page.locator('[data-testid="v48-topbar"]').first().innerText().catch(() => '');
  const m = top.replace(/\s+/g, ' ').match(/构建[^·]*·\s*([0-9a-f]{7})/);
  console.log('顶栏：' + (m ? m[0] : top.replace(/\s+/g, ' ').slice(0, 120)));
  const hz = await page.evaluate(async (b) => { try { const r = await fetch(b + '/healthz'); return await r.json(); } catch (e) { return { err: e.message }; } }, BASE);
  console.log('healthz：ok=' + hz.ok + ' commit=' + (hz.commit || hz.build || hz.version || '?') + ' jobs=' + JSON.stringify(hz.jobs ? { queued: hz.jobs.queued, running: hz.jobs.running, stalled: hz.jobs.stalled, workersAlive: hz.jobs.workersAlive } : hz));
  const hasGuard = await page.evaluate(async () => { const srcs = [...document.querySelectorAll('script[src]')].map((s) => s.src); for (const u of srcs) { try { const t = await (await fetch(u)).text(); if (t.includes('yuke:batch-pending:')) return u.split('/').pop(); } catch (_) { /* ignore */ } } return ''; });
  console.log('前端包含批量守护：' + (hasGuard || '否'));
  await context.close();
})().catch((e) => { console.error('✗ ' + (e && e.stack || e)); process.exit(1); });
